#!/bin/sh
# 打包源码（不含依赖与数据）：scripts/save.sh 目标目录 [with-dist]
set -e
cd "$(dirname "$0")/.."
D="$1"; mkdir -p "$D"
X="--exclude=node_modules --exclude=.venv --exclude=data --exclude=__pycache__ --exclude=.pytest_cache --exclude=shots --exclude=release --exclude=build"
tar czf /tmp/rt-src.tgz $X -C .. "$(basename "$PWD")"
cp /tmp/rt-src.tgz "$D/robotrack-src.tar.gz"
