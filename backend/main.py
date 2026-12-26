"""启动入口：python main.py [--port 8765] [--no-browser]"""
import argparse
import multiprocessing
import socket
import sys
import threading
import time
import webbrowser


def open_when_ready(url: str, port: int) -> None:
    """服务开始监听后再打开浏览器"""
    for _ in range(300):
        try:
            socket.create_connection(("127.0.0.1", port), 0.3).close()
            break
        except OSError:
            time.sleep(0.2)
    webbrowser.open(url)


def main() -> None:
    if "--runner" in sys.argv:              # 打包版中作为用户代码隔离进程运行
        from robotrack.runner import main as run
        run()
        return
    import uvicorn
    from robotrack.app import create_app
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()
    port = a.port
    for port in range(a.port, a.port + 20):
        with socket.socket() as s:
            if sys.platform != "win32":     # Linux/macOS 上允许重用刚关闭的端口；Windows 上该选项会掩盖占用
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                break
            except OSError:
                continue
    else:
        sys.exit(f"端口 {a.port} 至 {a.port + 19} 均被占用，请用 --port 指定其他端口")
    url = f"http://127.0.0.1:{port}"
    print(f"RoboTrack 已启动：{url}\n关闭本窗口即可退出。", flush=True)
    if not a.no_browser:
        threading.Thread(target=open_when_ready, args=(url, port), daemon=True).start()
    uvicorn.run(create_app(), host="127.0.0.1", port=port, log_level="warning", ws_max_size=32 * 1024 * 1024)


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
