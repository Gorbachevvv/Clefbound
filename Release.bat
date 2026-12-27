@echo off
setlocal
pushd "%~dp0" || exit /b 1
chcp 65001 >nul
set "PYTHONUTF8=1"
py.exe -3 -u scripts\release.py %*
set "result=%errorlevel%"
popd
if "%~1"=="" pause
exit /b %result%
