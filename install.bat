@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if exist "runtime\python.exe" (
  echo 本版本自带运行环境，不需要安装 Python 或 Node.js。
  goto check
)
set "BASE="
for %%V in (3.13 3.12 3.11 3.10) do if not defined BASE (
  py -%%V -c "import sys" >nul 2>nul && set "BASE=py -%%V"
)
if not defined BASE (
  python -c "import sys;sys.exit(0 if sys.version_info[:2]>=(3,10) else 1)" >nul 2>nul && set "BASE=python"
)
if not defined BASE (
  echo 没有找到 Python 3.10 或更高版本。
  echo 请从 https://www.python.org/downloads/ 安装，安装时勾选 "Add python.exe to PATH"，然后重新运行本文件。
  pause
  exit /b 1
)
echo 使用 %BASE% 创建运行环境。
if not exist ".venv\Scripts\python.exe" %BASE% -m venv .venv
if errorlevel 1 goto fail
echo 正在安装依赖，约需下载 150 MB。
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r backend\requirements.txt
if errorlevel 1 (
  echo 默认下载源失败，改用清华镜像重试。
  ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -i https://pypi.tuna.tsinghua.edu.cn/simple -r backend\requirements.txt
)
if errorlevel 1 goto fail
:check
set "PY=.venv\Scripts\python.exe"
if exist "runtime\python.exe" set "PY=runtime\python.exe"
"%PY%" -X utf8 backend\selfcheck.py
if errorlevel 1 goto fail
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'),'RoboTrack.lnk'));$s.TargetPath='%~dp0start.bat';$s.WorkingDirectory='%~dp0';$s.Save()" >nul 2>nul && echo 已在桌面创建快捷方式 RoboTrack。
echo 安装完成。双击 start.bat 或桌面快捷方式启动。
if /i not "%~1"=="/quiet" pause
exit /b 0
:fail
echo 安装没有完成，请查看上面的错误信息。
pause
exit /b 1
