"""后端测试：在 backend 目录运行 python -m pytest"""
import asyncio
import io
import json
import math
import struct
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1]))
from robotrack import report  # noqa: E402
from robotrack.app import create_app  # noqa: E402
from robotrack.db import DB  # noqa: E402
from robotrack.lint import lint  # noqa: E402
from robotrack.vision import LineVision, ground_to_pixel  # noqa: E402

CAM = dict(fov=62, height=0.15, pitch=38, forward=0.07)
FIELDS = "t x y yaw steer v vTarget vL vR dev err u p i d batt current slip prog ax ay gz roll pitch encL encR sF sL sR wa0 wa1 wa2 wa3".split()


@pytest.fixture
def api(tmp_path):
    return TestClient(create_app(DB(str(tmp_path / "t.db"))))


def run_record(n_cars=1, status="finished"):
    cars, recs = [], []
    for k in range(n_cars):
        cars.append(dict(id=f"c{k}", name=f"{k + 1}号车", algo="pid", params=dict(kp=0.5, speed=0.6), vehicle=dict(name="两轮差速小车", type="diff2", length=0.2, width=0.15, mass=0.85, wheelRadius=0.0325, trackWidth=0.145, wheelBase=0.11, motorRpm=9000, motorTorque=0.02, gearRatio=15, mu=0.95), sensors=dict(gray=dict(count=2, pitch=0.012))))
        rows = []
        for i in range(-20, 200):
            t = i * 0.02
            rows += [t, t * 0.5, math.sin(t), *[0.1 * j for j in range(len(FIELDS) - 3)], 0.9, 0.1]
        recs.append(dict(id=f"c{k}", status=status, sectors=[1.0], lapTimes=[4.0], stride=len(FIELDS) + 2, gray=2, rows=rows, metrics=dict(time=4.0 + k, penalty=0.5, distance=2, avgSpeed=0.5, maxSpeed=0.7, mae=0.004, rmse=0.005, maxDev=0.02, offTrack=1, collisions=0, energy=10, oscillation=1, finished=status == "finished", progress=2)))
    track = dict(id="oval", name="椭圆", category="基础", difficulty=1, board=dict(w=4, h=3), lineWidth=0.02, invert=False, obstacles=[], paths=[])
    return dict(name="测试实验", config=dict(track=track, env=dict(groundMu=0.9, ideal=False, seed=1), race=dict(mode="time", laps=1, countdown=0), cars=cars), events=[dict(t=1.0, car="c0", kind="offtrack", msg="脱离赛道", x=0.5, y=0.2)], rank=["c0"], cars=recs, fields=FIELDS)


# ------------------------------------------------ 视觉
def render(line, w=320, h=240, noise=0.0, base=235, dark=25, seed=0):
    """把地面上的线函数 line(X, Y)->bool 按针孔模型投影为图像"""
    m = np.linalg.inv(ground_to_pixel(CAM, w, h))
    u, v = np.meshgrid(np.arange(w) + 0.5, np.arange(h) + 0.5)
    q = np.einsum("ij,jkl->ikl", m, np.stack([u, v, np.ones_like(u)]))
    x, y = q[0] / q[2], q[1] / q[2]
    im = np.where(line(x, y), dark, base).astype(float) + np.random.default_rng(seed).normal(0, noise * 255, (h, w))
    return np.repeat(np.clip(im, 0, 255).astype(np.uint8)[:, :, None], 3, 2)


@pytest.mark.parametrize("off", [-0.06, -0.03, 0.0, 0.03, 0.06])
def test_vision_offset(off):
    # 线在左侧（Y 为正）时偏差应为负
    r = LineVision().process(render(lambda x, y: abs(y - off) < 0.01, noise=0.02), {}, CAM)
    assert r["ok"] and r["junction"] == "直线"
    assert r["error"] == pytest.approx(-off / 0.1, abs=0.05)
    assert abs(r["heading"]) < 0.06


@pytest.mark.parametrize("method", ["fixed", "otsu", "adaptive"])
def test_vision_threshold_methods(method):
    r = LineVision().process(render(lambda x, y: abs(y) < 0.01), dict(method=method, threshold=120), CAM)
    assert r["ok"] and abs(r["error"]) < 0.05


def test_vision_inverted():
    r = LineVision().process(render(lambda x, y: abs(y + 0.03) < 0.01, base=25, dark=235), dict(invertLine=True), CAM)
    assert r["ok"] and r["error"] == pytest.approx(0.3, abs=0.05)


@pytest.mark.parametrize("sign", [1, -1])
def test_vision_curve(sign):
    R = 0.35
    r = LineVision().process(render(lambda x, y: abs(np.hypot(x, y - sign * R) - R) < 0.01), dict(lookahead=0.3), CAM)
    assert r["ok"]
    assert math.copysign(1, r["error"]) == -sign and math.copysign(1, r["curvature"]) == -sign
    assert abs(r["curvature"]) == pytest.approx(1 / R, rel=0.3)


@pytest.mark.parametrize("side,name", [(1, "左直角"), (-1, "右直角")])
def test_vision_corner(side, name):
    im = render(lambda x, y: ((abs(y) < 0.01) & (x < 0.3)) | ((abs(x - 0.29) < 0.01) & (y * side > -0.01)))
    r = LineVision().process(im, {}, CAM)
    assert r["junction"] == name


def test_vision_cross_and_gap():
    v = LineVision()
    assert v.process(render(lambda x, y: (abs(y) < 0.01) | (abs(x - 0.28) < 0.01)), {}, CAM)["junction"] == "十字路口"
    r = v.process(render(lambda x, y: (abs(y) < 0.01) & ((x < 0.2) | (x > 0.27))), {}, CAM)
    assert r["ok"] and r["junction"] == "断线" and abs(r["error"]) < 0.08


@pytest.mark.parametrize("side", [1, -1])
def test_vision_gap_beside_checker(side):
    """断线处旁边印有起终点方格时，应认前方连续的线，不能把方格当成线"""
    v = LineVision()
    v.process(render(lambda x, y: abs(y) < 0.01), {}, CAM)
    checker = lambda x, y: (x > 0.05) & (x < 0.12) & (y * side > 0.07) & ((np.floor(x / 0.015) + np.floor(y / 0.015)) % 2 == 0)
    r = v.process(render(lambda x, y: ((abs(y) < 0.01) & (x > 0.17)) | checker(x, y)), {}, CAM)
    assert r["ok"] and abs(r["error"]) < 0.1


def test_vision_reacquires_displaced_line():
    """画面里只有一条偏离上次位置的线时，仍应重新认线"""
    v = LineVision()
    v.process(render(lambda x, y: abs(y) < 0.01), {}, CAM)
    r = v.process(render(lambda x, y: abs(y - 0.09) < 0.01), {}, CAM)
    assert r["ok"] and r["error"] == pytest.approx(-0.9, abs=0.15)


def test_vision_blank_is_lost():
    r = LineVision().process(render(lambda x, y: np.zeros_like(x, bool), noise=0.03), {}, CAM)
    assert not r["ok"] and r["junction"] == "丢线"


def test_vision_ws(api):
    im = render(lambda x, y: abs(y - 0.03) < 0.01)
    px = np.dstack([im, np.full(im.shape[:2], 255, np.uint8)]).tobytes()
    head = json.dumps(dict(id=7, w=320, h=240, debug=True, params={}, cam=CAM, car="c", line_width=0.02)).encode()
    with api.websocket_connect("/ws/vision") as ws:
        ws.send_bytes(struct.pack("<I", len(head)) + head + px)
        r = json.loads(ws.receive_text())
        assert r["id"] == 7 and r["error"] < -0.2 and set(r["stages"]) == {"raw", "gray", "binary", "edges", "bird", "result"}
        ws.send_bytes(struct.pack("<I", len(head)) + head + px[:100])      # 数据不完整时返回错误而不是断开
        assert "err" in json.loads(ws.receive_text())


# ------------------------------------------------ Python 隔离执行
def step(ws, sensor=None, dt=0.01):
    ws.send_text(json.dumps(dict(type="step", sensor=sensor or {}, dt=dt)))
    return json.loads(ws.receive_text())


def load(ws, code):
    ws.send_text(json.dumps(dict(type="load", code=code)))
    return json.loads(ws.receive_text())


def test_python_run(api):
    with api.websocket_connect("/ws/python") as ws:
        assert load(ws, "n = 0\ndef control(sensor, dt):\n    global n\n    n += 1\n    print('步', n)\n    watch('误差', sensor.line_error)\n    return 0.1 * n, sensor.line_error")["type"] == "ready"
        r = step(ws, dict(line_error=0.5))
        assert (r["left"], r["right"]) == (0.1, 0.5) and r["logs"] == ["步 1"] and r["vars"] == {"n": 1, "误差": 0.5}
        assert step(ws, dict(line_error=0.5))["left"] == 0.2


@pytest.mark.parametrize("code,text", [
    ("def control(sensor, dt):\n    return 1/0, 0", "第 2 行，ZeroDivisionError"),
    ("def control(sensor, dt):\n    return sensor.x, 0", "传感器数据 x 不可用"),
    ("def control(sensor, dt):\n    return float('nan'), 0", "无效数值"),
    ("def control(sensor, dt):\n    return 1", "必须返回"),
    ("def control(sensor, dt):\n    import numpy as np\n    np.save('/tmp/robotrack_x', np.zeros(3))\n    return 0, 0", "不能访问文件"),
])
def test_python_runtime_errors(api, code, text):
    with api.websocket_connect("/ws/python") as ws:
        assert load(ws, code)["type"] == "ready"
        r = step(ws)
        assert r["type"] == "error" and text in r["error"]


@pytest.mark.parametrize("code,text", [
    ("import os\ndef control(s, d): return 0, 0", "不允许导入模块 os"),
    ("import subprocess\ndef control(s, d): return 0, 0", "不允许导入模块"),
    ("open('/etc/passwd')\ndef control(s, d): return 0, 0", "NameError"),
    ("x = 1", "没有找到 control"),
    ("def control(:\n", "SyntaxError"),
])
def test_python_load_errors(api, code, text):
    with api.websocket_connect("/ws/python") as ws:
        r = load(ws, code)
        assert r["type"] == "error" and text in r["error"]


def test_python_infinite_loop_is_killed(api):
    with api.websocket_connect("/ws/python") as ws:
        load(ws, "def control(sensor, dt):\n    while True: pass")
        t = time.time()
        r = step(ws)
        assert r["type"] == "error" and "执行超时" in r["error"] and time.time() - t < 3


def test_python_memory_limit():
    from robotrack.sandbox import Sandbox

    async def go():
        s = Sandbox()
        s.start("b = []\ndef control(sensor, dt):\n    for _ in range(100):\n        b.append(bytearray(20_000_000))\n    while True: pass")
        await s.reply(10)
        s.write(dict(type="step", sensor={}, dt=0.01))
        r = await s.reply(8)
        s.close()
        return r
    assert "内存超过" in asyncio.run(go())["error"]


def test_lint():
    assert lint("def control(sensor, dt):\n    return 0, 0") == []
    assert lint("def control(sensor, dt)\n    return 0, 0")[0]["message"].startswith("语法错误")
    m = [q["message"] for q in lint("import os\ndef control(a):\n    while True:\n        pass")]
    assert any("os" in q for q in m) and any("两个参数" in q for q in m) and any("不会结束" in q for q in m) and any("没有返回" in q for q in m)


@pytest.mark.parametrize("f", sorted((Path(__file__).parents[2] / "examples/algorithms").glob("*.py")), ids=lambda p: p.stem)
def test_examples_lint(f):
    assert lint(f.read_text(encoding="utf-8")) == []


# ------------------------------------------------ 数据与排行榜
def test_runs_and_scores(api):
    i = api.post("/api/runs", json=run_record(2)).json()["id"]
    assert api.get("/api/runs").json()[0]["summary"][1]["metrics"]["time"] == 5
    assert api.get(f"/api/runs/{i}").json()["cars"][0]["rows"][:2] == [-0.4, -0.2]
    assert api.post("/api/scores", json=dict(run_id=i)).json()["added"] == 2
    s = api.get("/api/scores?track=oval&laps=1").json()
    assert [q["total"] for q in s] == [4.5, 5.5]
    j = api.post("/api/runs", json=run_record(1, "dnf")).json()["id"]
    assert api.post("/api/scores", json=dict(run_id=j)).json()["added"] == 0      # 未完赛不进榜
    api.delete(f"/api/runs/{i}")
    assert api.get(f"/api/runs/{i}").status_code == 404
    assert api.get("/api/scores?track=oval").json()[0]["run_id"] is None


def test_algo_versions(api):
    a = api.post("/api/algos", json=dict(name="甲", code="a", caps=["gray"])).json()
    assert api.post("/api/algos", json=dict(name="甲", code="a", caps=["gray"])).json()["unchanged"]
    api.post("/api/algos", json=dict(name="甲", code="b", caps=["gray"], note="改"))
    assert [v["code"] for v in api.get(f"/api/algos/{a['id']}/versions").json()] == ["b", "a"]
    api.delete(f"/api/algos/{a['id']}")
    assert api.get(f"/api/algos/{a['id']}/versions").json() == []


def test_tracks_and_presets(api):
    api.post("/api/tracks", json=dict(id="my-1", name="甲"))
    api.post("/api/tracks", json=dict(id="my-1", name="乙"))
    assert [t["data"]["name"] for t in api.get("/api/tracks").json()] == ["乙"]
    p = api.post("/api/presets", json=dict(name="p", algo="pid", params=dict(kp=1))).json()["id"]
    assert api.get("/api/presets").json()[0]["params"] == {"kp": 1}
    api.delete(f"/api/presets/{p}")
    assert api.get("/api/presets").json() == []


def test_foreign_origin_rejected(api):
    assert api.get("/api/health", headers=dict(origin="http://evil.example")).status_code == 403
    assert api.get("/api/health", headers=dict(host="evil.example")).status_code == 403
    assert api.get("/api/health", headers=dict(origin="http://127.0.0.1:8765")).status_code == 200


# ------------------------------------------------ 报告
@pytest.mark.parametrize("fmt", ["pdf", "docx", "xlsx", "csv", "png", "json"])
def test_export(api, fmt):
    a = api.post("/api/runs", json=run_record(1)).json()["id"]
    b = api.post("/api/runs", json=run_record(2)).json()["id"]
    r = api.get(f"/api/runs/{a}/export/{fmt}?compare={b}")
    assert r.status_code == 200
    d = r.content
    # 界面使用的形式不能带附件标记和原类型，否则会被下载软件截走
    q = api.get(f"/api/runs/{a}/export/{fmt}?page=1&compare={b}")
    assert q.status_code == 200 and len(q.content) > 500 and "content-disposition" not in q.headers
    assert q.headers["content-type"] == "application/x-robotrack-export" and "." in q.headers["x-file-name"]
    if fmt == "pdf":
        assert d.startswith(b"%PDF")
    elif fmt == "docx":
        from docx import Document
        doc = Document(io.BytesIO(d))
        cells = [c.text for t in doc.tables for row in t.rows for c in row.cells]
        assert "4.000 s" in cells and len(doc.inline_shapes) >= 5
    elif fmt == "xlsx":
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(d))
        ws = wb[wb.sheetnames[-1]]
        assert ws.max_row == 201 and ws.cell(2, 1).value == 0      # 倒计时阶段不计入
    elif fmt == "csv":
        assert d.decode("utf-8-sig").splitlines()[0].startswith("时间 s,x m") and len(d.splitlines()) == 201
    elif fmt == "png":
        z = zipfile.ZipFile(io.BytesIO(d))
        assert "行驶轨迹.png" in z.namelist() and z.read("行驶轨迹.png").startswith(b"\x89PNG")
    else:
        assert json.loads(d)["cars"][0]["params"]["kp"] == 0.5


def test_export_unknown(api):
    a = api.post("/api/runs", json=run_record(1)).json()["id"]
    assert api.get(f"/api/runs/{a}/export/exe").status_code == 400


def test_param_labels_cover_algorithms():
    src = (Path(__file__).parents[2] / "frontend/src/core/algorithms.ts").read_text(encoding="utf-8")
    import re
    keys = set(re.findall(r"P\('(\w+)', '", src))
    assert keys <= set(report.PARAM)


def test_vision_stop_bar():
    p = dict(stopBar=True)
    im = render(lambda x, y: ((abs(y) < 0.01) & (x < 0.35)) | ((x > 0.30) & (x < 0.39) & (abs(y) < 0.08)))
    r = LineVision().process(im, p, CAM, 0.02)
    assert r["junction"] == "停止带" and r["stop"] == pytest.approx(0.30, abs=0.015) and abs(r["error"]) < 0.15
    assert "stop" not in LineVision().process(im, {}, CAM, 0.02)
    cross = render(lambda x, y: (abs(y) < 0.01) | (abs(x - 0.3) < 0.01))
    assert "stop" not in LineVision().process(cross, p, CAM, 0.02)
