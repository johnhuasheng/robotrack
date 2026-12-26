"""启动并监控用户代码进程：逐步超时、内存上限、异常回传。"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
import tempfile
import threading
import time

import psutil

LOAD_TIMEOUT = 10.0
STEP_TIMEOUT = 0.5
MEM_LIMIT = 512 * 1024 * 1024


def runner_cmd() -> list[str]:
    if getattr(sys, "frozen", False):       # PyInstaller 打包后由主程序自身充当解释器
        return [sys.executable, "--runner"]
    return [sys.executable, "-I", "-X", "utf8", "-u", os.path.join(os.path.dirname(__file__), "runner.py")]


class Sandbox:
    def __init__(self) -> None:
        self.proc: subprocess.Popen | None = None
        self.q: asyncio.Queue = asyncio.Queue()
        self.why = ""

    def start(self, code: str) -> None:
        loop = asyncio.get_running_loop()
        env = {k: v for k, v in os.environ.items() if k.upper() in ("SYSTEMROOT", "PATH", "TEMP", "TMP", "LD_LIBRARY_PATH")}
        env.update(PYTHONIOENCODING="utf-8", PYTHONUTF8="1", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
        flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
        self.proc = subprocess.Popen(runner_cmd(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=tempfile.gettempdir(), env=env, creationflags=flags)

        def put(m):
            try:
                loop.call_soon_threadsafe(self.q.put_nowait, m)
            except RuntimeError:            # 事件循环已关闭
                pass

        def read(p: subprocess.Popen):
            for ln in p.stdout:
                try:
                    put(json.loads(ln))
                except ValueError:
                    pass
            put({"type": "error", "error": self.why or "控制程序进程已退出"})

        def watch(p: subprocess.Popen):
            try:
                ps = psutil.Process(p.pid)
                while p.poll() is None:
                    if ps.memory_info().rss > MEM_LIMIT:
                        self.why = f"控制程序占用内存超过 {MEM_LIMIT // 1048576} MB，已终止"
                        p.kill()
                    time.sleep(0.2)
            except psutil.Error:
                pass

        threading.Thread(target=read, args=(self.proc,), daemon=True).start()
        threading.Thread(target=watch, args=(self.proc,), daemon=True).start()
        self.write({"type": "load", "code": code})

    def write(self, m: dict) -> None:
        try:
            self.proc.stdin.write((json.dumps(m) + "\n").encode())
            self.proc.stdin.flush()
        except (BrokenPipeError, OSError):
            pass

    async def reply(self, timeout: float) -> dict:
        try:
            return await asyncio.wait_for(self.q.get(), timeout)
        except asyncio.TimeoutError:
            self.close()
            return {"type": "error", "error": f"执行超时（超过 {timeout:g} 秒），已终止。请检查是否有死循环"}

    def close(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
        if self.proc:
            self.proc.wait()
