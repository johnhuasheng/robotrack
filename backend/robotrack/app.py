"""FastAPI 应用：静态页面、REST 接口、视觉与 Python 控制器的 WebSocket"""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

import anyio
import numpy as np
from fastapi import Body, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles

from . import report
from .db import DB
from .lint import lint
from .sandbox import LOAD_TIMEOUT, STEP_TIMEOUT, Sandbox
from .vision import LineVision

LOCAL = ("127.0.0.1", "localhost", "[::1]", "testserver")


def origin_ok(ws: WebSocket) -> bool:
    """只接受本机页面发起的连接，防止其他网站借浏览器执行本地代码"""
    o = ws.headers.get("origin")
    if not o:
        return True
    host = o.split("://", 1)[-1]
    return host.rsplit(":", 1)[0] in LOCAL or host in LOCAL


def create_app(db: DB | None = None) -> FastAPI:
    app = FastAPI(title="RoboTrack", docs_url=None, redoc_url=None)
    db = db or DB()

    @app.middleware("http")
    async def guard(req, call_next):
        host = (req.headers.get("host") or "").rsplit(":", 1)[0]
        o = req.headers.get("origin")
        if host not in LOCAL or (o and o.split("://", 1)[-1].rsplit(":", 1)[0] not in LOCAL):
            return Response("仅允许本机访问", 403)
        r = await call_next(req)
        if req.url.path == "/":
            r.headers["Cache-Control"] = "no-cache"
        return r

    @app.get("/api/health")
    def health():
        return dict(ok=True, version="1.0.0")

    # ------------------------------------------------ 实验
    @app.get("/api/runs")
    def runs():
        rs = db.all("select id,name,created,track,summary from runs order by id desc limit 300")
        for r in rs:
            r["summary"] = json.loads(r["summary"])
        return rs

    @app.post("/api/runs")
    def add_run(rec: dict = Body(...)):
        return dict(id=db.add_run(rec))

    def need(i: int) -> dict:
        r = db.get_run(i)
        if not r:
            raise HTTPException(404, "实验不存在")
        return r

    @app.get("/api/runs/{i}")
    def run(i: int):
        return need(i)

    @app.delete("/api/runs/{i}")
    def del_run(i: int):
        db.run("update scores set run_id=null where run_id=?", i)
        db.run("delete from runs where id=?", i)
        return dict(ok=True)

    @app.get("/api/runs/{i}/export/{fmt}")
    def export(i: int, fmt: str, compare: str = "", page: int = 0):
        rec = need(i)
        others = [r for r in (db.get_run(int(k)) for k in compare.split(",") if k.strip().isdigit() and int(k) != i) if r]
        try:
            name, mime, data = report.export(rec, fmt, others)
        except KeyError:
            raise HTTPException(400, "不支持的导出格式")
        from urllib.parse import quote
        if page:    # 供界面读取后自行保存。IDM 等下载软件会截走 PDF 和 ZIP 响应，因此不声明为附件，也不使用原类型
            return Response(data, media_type="application/x-robotrack-export", headers={"X-File-Name": quote(name), "Cache-Control": "no-store"})
        return Response(data, media_type=mime, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})

    # ------------------------------------------------ 赛道
    @app.get("/api/tracks")
    def tracks():
        return [dict(id=r["id"], updated=r["updated"], data=json.loads(r["data"])) for r in db.all("select * from tracks order by updated desc")]

    @app.post("/api/tracks")
    def save_track(t: dict = Body(...)):
        db.run("insert into tracks(id,name,data) values(?,?,?) on conflict(id) do update set name=excluded.name,data=excluded.data,updated=datetime('now','localtime')", t["id"], t["name"], json.dumps(t, ensure_ascii=False))
        return dict(ok=True)

    @app.delete("/api/tracks/{i}")
    def del_track(i: str):
        db.run("delete from tracks where id=?", i)
        return dict(ok=True)

    # ------------------------------------------------ 算法与版本
    @app.post("/api/lint")
    def do_lint(b: dict = Body(...)):
        return lint(b.get("code", ""))

    @app.get("/api/algos")
    def algos():
        return db.all("select a.id,a.name,a.created,count(v.id) versions,max(v.created) updated from algos a left join versions v on v.algo_id=a.id group by a.id order by updated desc")

    @app.post("/api/algos")
    def save_algo(b: dict = Body(...)):
        name = b["name"].strip()
        if not name:
            raise HTTPException(400, "请填写算法名称")
        a = db.one("select id from algos where name=?", name)
        aid = a["id"] if a else db.run("insert into algos(name) values(?)", name)
        last = db.one("select id,code,caps from versions where algo_id=? order by id desc limit 1", aid)
        caps = json.dumps(b.get("caps", []))
        if last and last["code"] == b["code"] and last["caps"] == caps:
            return dict(id=aid, version=last["id"], unchanged=True)
        return dict(id=aid, version=db.run("insert into versions(algo_id,code,caps,note) values(?,?,?,?)", aid, b["code"], caps, b.get("note", "")))

    @app.get("/api/algos/{i}/versions")
    def versions(i: int):
        rs = db.all("select id,code,caps,note,created from versions where algo_id=? order by id desc", i)
        for r in rs:
            r["caps"] = json.loads(r["caps"])
        return rs

    @app.delete("/api/algos/{i}")
    def del_algo(i: int):
        db.run("delete from algos where id=?", i)
        return dict(ok=True)

    # ------------------------------------------------ 参数方案
    @app.get("/api/presets")
    def presets():
        rs = db.all("select * from presets order by id desc")
        for r in rs:
            r["params"] = json.loads(r["params"])
        return rs

    @app.post("/api/presets")
    def save_preset(b: dict = Body(...)):
        return dict(id=db.run("insert into presets(name,algo,params,note) values(?,?,?,?)", b["name"], b["algo"], json.dumps(b["params"]), b.get("note", "")))

    @app.delete("/api/presets/{i}")
    def del_preset(i: int):
        db.run("delete from presets where id=?", i)
        return dict(ok=True)

    # ------------------------------------------------ 排行榜
    @app.get("/api/scores")
    def scores(track: str = "", laps: int = 0):
        q, a = "select * from scores where 1=1", []
        if track:
            q += " and track_id=?"
            a.append(track)
        if laps:
            q += " and laps=?"
            a.append(laps)
        return db.all(q + " order by total limit 200", *a)

    @app.post("/api/scores")
    def add_scores(b: dict = Body(...)):
        """成绩取自已保存的实验记录，不接受客户端直接上报的时间"""
        rec = need(int(b["run_id"]))
        cfg = rec["config"]
        cars = {c["id"]: c for c in cfg["cars"]}
        n = 0
        for c in rec["cars"]:
            if c["status"] != "finished":
                continue
            m = c["metrics"]
            db.run("insert into scores(track_id,track,car,algo,mode,laps,time,penalty,total,run_id,car_id) values(?,?,?,?,?,?,?,?,?,?,?)", cfg["track"]["id"], cfg["track"]["name"], cars[c["id"]]["name"], cars[c["id"]]["algo"], cfg["race"]["mode"], cfg["race"]["laps"], m["time"], m["penalty"], m["time"] + m["penalty"], rec["id"], c["id"])
            n += 1
        return dict(added=n)

    @app.delete("/api/scores/{i}")
    def del_score(i: int):
        db.run("delete from scores where id=?", i)
        return dict(ok=True)

    # ------------------------------------------------ WebSocket
    @app.websocket("/ws/vision")
    async def ws_vision(ws: WebSocket):
        if not origin_ok(ws):
            await ws.close(4403)
            return
        await ws.accept()
        cars: dict[str, LineVision] = {}
        try:
            while True:
                b = await ws.receive_bytes()
                n = struct.unpack_from("<I", b)[0]
                m = json.loads(b[4:4 + n])
                try:
                    px = np.frombuffer(b, np.uint8, m["w"] * m["h"] * 4, 4 + n).reshape(m["h"], m["w"], 4)
                    v = cars.setdefault(m["car"], LineVision())
                    if m.get("reset"):
                        v.reset()
                    r = await anyio.to_thread.run_sync(lambda: v.process(px[:, :, :3].copy(), m["params"], m["cam"], m.get("line_width", 0.02), m.get("debug", False)))
                except Exception as e:  # noqa: BLE001  单帧失败应回传而不是断开连接
                    r = dict(err=f"{type(e).__name__}: {e}")
                r["id"] = m["id"]
                await ws.send_text(json.dumps(r, ensure_ascii=False))
        except WebSocketDisconnect:
            pass

    @app.websocket("/ws/python")
    async def ws_python(ws: WebSocket):
        if not origin_ok(ws):
            await ws.close(4403)
            return
        await ws.accept()
        sb = Sandbox()
        try:
            m = json.loads(await ws.receive_text())
            sb.start(m["code"])
            r = await sb.reply(LOAD_TIMEOUT)
            await ws.send_text(json.dumps(r, ensure_ascii=False))
            while r["type"] != "error":
                t = await ws.receive_text()
                sb.write(json.loads(t))
                if '"type":"params"' in t[:40]:
                    continue
                r = await sb.reply(STEP_TIMEOUT)
                await ws.send_text(json.dumps(r, ensure_ascii=False))
            await ws.close()                # 正常握手关闭，保证最后一条错误信息送达
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            await anyio.to_thread.run_sync(sb.close)

    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[2]))
    dist = base / "frontend" / "dist"
    if dist.exists():
        app.mount("/", StaticFiles(directory=dist, html=True), name="web")
    return app
