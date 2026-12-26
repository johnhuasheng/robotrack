"""用户控制代码的隔离执行进程。

由 sandbox.py 以独立进程启动，通过标准输入输出逐行交换 JSON。
限制：受限内建函数、模块白名单、审计钩子拦截文件写入/网络/子进程；
超时与内存上限由父进程监控并强制结束本进程。
这些措施用于防止误操作与死循环，不等同于对抗恶意代码的安全沙箱。
"""
import builtins
import json
import sys
import traceback

ALLOWED = {"math", "cmath", "random", "statistics", "collections", "itertools", "functools", "dataclasses", "enum", "typing", "heapq", "bisect", "copy", "time", "numpy", "__future__", "operator", "abc", "fractions", "decimal", "array", "string", "re"}
BLOCK = ("socket.", "subprocess.", "os.", "shutil.", "ctypes.", "winreg.", "ftplib.", "http.", "urllib.", "webbrowser.", "tempfile.", "pty.", "sqlite3.", "glob.", "msvcrt.", "signal.")


class Sensor:
    """传感器读数。未启用的传感器在读取时给出明确错误。"""

    _names = ("analog digital line_error line_state line_dark fork_hint encoder_left encoder_right encoder_counts speed distance ax ay az gyro_z yaw roll pitch front left right "
              "vision_ok vision_error vision_heading vision_curvature vision_confidence x y pose_yaw t").split()

    def __init__(self, d):
        self.__dict__.update(d)

    def __getattr__(self, k):
        if k in Sensor._names:
            raise AttributeError(f"传感器数据 {k} 不可用：该传感器未启用，或未在“数据来源”中勾选")
        raise AttributeError(f"sensor 没有属性 {k}")


class Track:
    def __init__(self, d):
        self.__dict__.update(d)


def main():
    out = sys.stdout
    inp = sys.stdin
    logs = []

    def send(m):
        out.write(json.dumps(m, ensure_ascii=False) + "\n")
        out.flush()

    def user_print(*a, sep=" ", end="\n", **_):
        if len(logs) < 20:
            logs.append(sep.join(str(q) for q in a)[:500])

    real_import = builtins.__import__

    def guarded(name, g=None, l=None, fromlist=(), level=0):
        if level == 0 and g is not None and g.get("__name__") == "control_program" and name.split(".")[0] not in ALLOWED:
            raise ImportError(f"不允许导入模块 {name}。可用模块：{'、'.join(sorted(ALLOWED - {'__future__'}))}")
        return real_import(name, g, l, fromlist, level)

    safe = {k: getattr(builtins, k) for k in dir(builtins) if k not in {"open", "exec", "eval", "compile", "input", "breakpoint", "exit", "quit", "help", "__import__", "globals", "memoryview", "copyright", "credits", "license"}}
    safe["print"] = user_print
    safe["__import__"] = guarded
    for m in sorted(ALLOWED):
        try:
            real_import(m)
        except ImportError:
            pass
    import linecache  # noqa: F401  提前载入回溯所需模块

    watched = {}
    ns = {"__name__": "control_program", "__builtins__": safe, "watch": lambda name, value: watched.__setitem__(str(name), value), "params": {}}
    roots = tuple({sys.prefix, sys.base_prefix, sys.exec_prefix})

    def audit(ev, args):
        if ev == "open":
            path, mode = args[0], args[1]
            if isinstance(path, int):
                return
            if (mode is None or set(str(mode)) <= set("rbtU")) and str(path).startswith(roots):
                return
            raise PermissionError("控制程序不能访问文件")
        if ev.startswith(BLOCK) and ev not in ("os.listdir", "os.scandir"):
            raise PermissionError(f"控制程序不能执行该操作：{ev}")

    def err(e):
        tb = traceback.extract_tb(e.__traceback__)
        ln = next((f.lineno for f in reversed(tb) if f.filename == "<控制程序>"), getattr(e, "lineno", None))
        return {"type": "error", "error": (f"第 {ln} 行，" if ln else "") + f"{type(e).__name__}: {e}", "line": ln, "logs": logs}

    first = json.loads(inp.readline())
    try:
        code = compile(first["code"], "<控制程序>", "exec")
        sys.addaudithook(audit)
        exec(code, ns)
        if not callable(ns.get("control")):
            raise NameError("没有找到 control(sensor, dt) 函数")
    except BaseException as e:  # noqa: BLE001  用户代码可能抛出任意异常
        send(err(e))
        return
    send({"type": "ready", "logs": logs})
    logs.clear()

    def show(v):
        if isinstance(v, bool) or v is None or isinstance(v, (int, str)):
            return v if not isinstance(v, str) else v[:80]
        if isinstance(v, float):
            return round(v, 5) if v == v and abs(v) != float("inf") else str(v)
        if isinstance(v, (list, tuple)) and len(v) <= 32:
            return [show(q) for q in v]
        return None

    hidden = {"watch", "params"}
    for line in inp:
        m = json.loads(line)
        if m["type"] == "params":
            ns["params"].update(m["params"])
            continue
        try:
            if "map" in m:
                ns["track"] = Track(m["map"])
                hidden.add("track")
            r = ns["control"](Sensor(m["sensor"]), m["dt"])
            vy = 0.0
            if not isinstance(r, (tuple, list)) or len(r) not in (2, 3):
                raise ValueError("control 必须返回 (左轮速度, 右轮速度)，麦轮可再返回横向速度")
            left, right = float(r[0]), float(r[1])
            if len(r) == 3:
                vy = float(r[2])
            if any(q != q or abs(q) == float("inf") for q in (left, right, vy)):
                raise ValueError("control 返回了无效数值（NaN 或无穷大）")
            vs = {k: show(v) for k, v in ns.items() if not k.startswith("_") and k not in hidden and not callable(v) and isinstance(v, (int, float, str, bool, list, tuple))}
            vs.update({k: show(v) for k, v in watched.items()})
            send({"type": "out", "left": left, "right": right, "vy": vy, "vars": dict(list(vs.items())[:40]), "logs": logs})
            logs.clear()
        except BaseException as e:  # noqa: BLE001
            send(err(e))
            return


if __name__ == "__main__":
    main()
