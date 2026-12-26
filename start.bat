@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title RoboTrack 智能小车竞赛仿真实验室
set "PY="
if exist "runtime\python.exe" set "PY=runtime\python.exe"
if not defined PY if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if not defined PY (
  echo 首次运行，先安装依赖。
  call "%~dp0install.bat" /quiet
  if errorlevel 1 exit /b 1
  set "PY=.venv\Scripts\python.exe"
)
if not exist "frontend\dist\index.html" (
  echo 缺少界面文件 frontend\dist，请重新解压完整安装包，或安装 Node.js 后在 frontend 目录运行 npm install 和 npm run build。
  pause
  exit /b 1
)
echo 正在启动，请稍候。首次启动可能需要十几秒。
"%PY%" -X utf8 backend\main.py %*
if errorlevel 1 (
  echo.
  echo 启动失败。请保留本窗口的内容以便排查。
  pause
)
endlocal
