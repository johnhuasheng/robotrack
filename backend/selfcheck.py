"""安装自检：依赖、视觉、隔离进程、数据库与报告是否可用"""
import asyncio
import json
import sys
import tempfile
from pathlib import Path


def check(name, f):
    try:
        r = f()
        print(f"[通过] {name}{'：' + r if r else ''}")
        return True
    except Exception as e:  # noqa: BLE001
        print(f"[失败] {name}：{type(e).__name__}: {e}")
        return False


def deps():
    import cv2, docx, fastapi, matplotlib, numpy, openpyxl, psutil, reportlab, uvicorn  # noqa: E401, F401
    return f"Python {sys.version.split()[0]}，OpenCV {cv2.__version__}，NumPy {numpy.__version__}"


def vision():
    import numpy as np
    from robotrack.vision import LineVision
    im = np.full((240, 320, 3), 230, np.uint8)
    im[:, 150:170] = 20
    r = LineVision().process(im, {}, dict(fov=62, height=0.15, pitch=38, forward=0.07))
    assert r["ok"] and abs(r["error"]) < 0.2, r


def sandbox():
    from robotrack.sandbox import Sandbox

    async def go():
        s = Sandbox()
        s.start("import math\ndef control(sensor, dt):\n    return 0.5 + sensor.line_error, 0.5")
        a = await s.reply(20)
        s.write(dict(type="step", sensor=dict(line_error=0.25), dt=0.01))
        b = await s.reply(2)
        s.close()
        assert a["type"] == "ready" and b["left"] == 0.75, (a, b)
    asyncio.run(go())


def database():
    from robotrack.db import DB
    with tempfile.TemporaryDirectory() as d:
        db = DB(str(Path(d) / "t.db"))
        db.run("insert into presets(name,algo,params,note) values(?,?,?,?)", "测试", "pid", json.dumps({}), "")
        assert db.one("select name from presets")["name"] == "测试"
        db.con.close()


def font():
    from robotrack.report import cjk_font
    p, _ = cjk_font()
    return p or "没有找到中文字体，PDF 将使用阅读器内置字体，曲线图中的中文可能无法显示"


if __name__ == "__main__":
    ok = [check(*q) for q in (("依赖", deps), ("机器视觉", vision), ("Python 隔离进程", sandbox), ("数据库", database), ("中文字体", font))]
    ok.append(check("界面文件", lambda: None if (Path(__file__).parents[1] / "frontend/dist/index.html").exists() else (_ for _ in ()).throw(FileNotFoundError("frontend/dist"))))
    sys.exit(0 if all(ok) else 1)
