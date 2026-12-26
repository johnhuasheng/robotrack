"""在 Windows 上打包可分发的程序：runtime\\python.exe scripts\\pack.py [输出目录]
打包前先在 frontend 目录运行 npm run build。结果为 RoboTrack-win64.zip，解压后双击 start.bat。"""
import pathlib
import sys
import zipfile

root = pathlib.Path(__file__).resolve().parents[1]
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else root / "release").resolve()
need = ["runtime/python.exe", "frontend/dist/index.html"]
if miss := [n for n in need if not (root / n).exists()]:
    sys.exit(f"缺少 {'、'.join(miss)}，无法打包")
items = ["runtime", "frontend/dist", "backend/robotrack", "backend/main.py", "backend/selfcheck.py", "backend/requirements.txt", "backend/requirements-lock.txt",
         "examples", "docs/images", "docs/使用教程.md", "start.bat", "install.bat", "README.md", "ARCHITECTURE.md", "TEST_REPORT.md", "PROGRESS.md", "TODO.md"]
out.mkdir(parents=True, exist_ok=True)
dst = out / "RoboTrack-win64.zip"
n = 0
with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:
    for it in items:
        p = root / it
        for f in sorted(p.rglob("*")) if p.is_dir() else [p]:
            if f.is_file() and "__pycache__" not in f.parts:
                z.write(f, "RoboTrack/" + f.relative_to(root).as_posix())
                n += 1
print(f"已生成 {dst}，{n} 个文件，{dst.stat().st_size / 1e6:.0f} MB")
