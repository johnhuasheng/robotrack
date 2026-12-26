#!/bin/bash
# 生成 Windows 免安装包：scripts/build_release.sh [输出目录]
# 需要 node、uv、unzip、python3。Windows 版 Python 来自 NuGet 官方包，依赖来自 PyPI 的 win_amd64 轮子。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mkdir -p "${1:-$ROOT/release}" && cd "${1:-$ROOT/release}" && pwd)"
CACHE="${CACHE:-/tmp/robotrack-build}"
PYV="${PYV:-3.13.17}"
APP="$CACHE/RoboTrack"
mkdir -p "$CACHE"
(cd "$ROOT/frontend" && npm run build)
[ -f "$CACHE/py.nupkg" ] || curl -fsSL -o "$CACHE/py.nupkg" "https://api.nuget.org/v3-flatcontainer/python/$PYV/python.$PYV.nupkg"
rm -rf "$APP" "$CACHE/nuget"
mkdir -p "$APP" "$CACHE/nuget"
unzip -qo "$CACHE/py.nupkg" -d "$CACHE/nuget"
mv "$CACHE/nuget/tools" "$APP/runtime"
rm -rf "$APP/runtime"/{include,libs} "$APP/runtime/Lib"/{test,idlelib,tkinter,ensurepip,turtledemo} "$APP/runtime/Lib/site-packages"
uv pip install -q --python-platform x86_64-pc-windows-msvc --python-version "${PYV%.*}" --only-binary :all: --target "$APP/runtime/Lib/site-packages" -r "$ROOT/backend/requirements-lock.txt"
rm -f "$APP/runtime/Lib/site-packages"/cv2/opencv_videoio_ffmpeg*.dll      # 本项目不读写视频文件
find "$APP/runtime/Lib/site-packages" -type d \( -name tests -o -name __pycache__ \) -prune -exec rm -rf {} +
mkdir -p "$APP/frontend" "$APP/backend"
cp -r "$ROOT/frontend/dist" "$APP/frontend/"
cp -r "$ROOT/backend"/{main.py,selfcheck.py,requirements.txt,requirements-lock.txt,robotrack} "$APP/backend/"
find "$APP/backend" -name __pycache__ -prune -exec rm -rf {} +
cp -r "$ROOT"/{examples,docs,start.bat,install.bat,README.md,ARCHITECTURE.md,TEST_REPORT.md,PROGRESS.md,TODO.md} "$APP/"
# 用 Python 打包：zip 命令不给中文文件名写 UTF-8 标记，Windows 自带解压会乱码或报错
rm -f "$CACHE/RoboTrack-win64.zip"
python3 -I - "$CACHE" <<'PY'
import pathlib, sys, zipfile
root = pathlib.Path(sys.argv[1])
with zipfile.ZipFile(root / "RoboTrack-win64.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for f in sorted((root / "RoboTrack").rglob("*")):
        if f.is_file():
            z.write(f, f.relative_to(root).as_posix())
with zipfile.ZipFile(root / "RoboTrack-win64.zip") as z:
    bad = [i.filename for i in z.infolist() if not i.filename.isascii() and not i.flag_bits & 0x800]
    assert not bad and z.testzip() is None, bad
PY
cp "$CACHE/RoboTrack-win64.zip" "$OUT/"
ls -la "$OUT/RoboTrack-win64.zip"
