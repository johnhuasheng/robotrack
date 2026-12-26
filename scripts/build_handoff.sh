#!/bin/bash
# 生成交给 Windows 上 Claude Code 的完整项目包：scripts/build_handoff.sh 输出目录
# 先运行 build_release.sh 准备 runtime。包内含源码、git 历史、Python、Node.js 和构建好的界面。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"
CACHE="${CACHE:-/tmp/robotrack-build}"
NODEV="${NODEV:-v22.24.0}"
H="$CACHE/handoff"
rm -rf "$H" && mkdir -p "$H"
git clone -q --no-hardlinks "$ROOT" "$H/RoboTrack"
P="$H/RoboTrack"
git -C "$P" remote remove origin
git -C "$P" config core.autocrlf false
git -C "$P" config core.filemode false
git -C "$P" config core.quotepath false
cp -r "$CACHE/RoboTrack/runtime" "$P/runtime"
uv pip install -q --python-platform x86_64-pc-windows-msvc --python-version 3.13 --only-binary :all: --target "$P/runtime/Lib/site-packages" pytest==9.2.0 httpx==0.29.0 colorama
find "$P/runtime" -name __pycache__ -prune -exec rm -rf {} +
cp -r "$ROOT/frontend/dist" "$P/frontend/dist"
N="node-$NODEV-win-x64"
[ -f "$CACHE/$N.zip" ] || curl -fsSL -o "$CACHE/$N.zip" "https://nodejs.org/dist/$NODEV/$N.zip"
(cd "$CACHE" && curl -fsSL "https://nodejs.org/dist/$NODEV/SHASUMS256.txt" | grep " $N.zip$" | sha256sum -c -)
unzip -q "$CACHE/$N.zip" -d "$H" && mv "$H/$N" "$P/node"
python3 -I - "$H" "$OUT/RoboTrack-ClaudeCode.zip" <<'PY'
import pathlib, sys, zipfile
root = pathlib.Path(sys.argv[1])
with zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted((root / "RoboTrack").rglob("*")):
        if f.is_file():
            z.write(f, f.relative_to(root).as_posix())
with zipfile.ZipFile(sys.argv[2]) as z:
    n = z.namelist()
    assert z.testzip() is None and all(i.filename.isascii() or i.flag_bits & 0x800 for i in z.infolist())
    print(len(n), "个文件，最长路径", max(map(len, n)))
PY
ls -la "$OUT/RoboTrack-ClaudeCode.zip"
