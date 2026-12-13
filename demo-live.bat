@echo off
REM Double-click: live demo against the deployed backend on Railway
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0demo-live.ps1" %*
echo.
pause
