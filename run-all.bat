@echo off
REM Double-click to run Sniffy locally (model + backend + simulator)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-all.ps1" %*
echo.
pause
