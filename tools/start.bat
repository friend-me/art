@echo off
rem Double-click launcher: starts a tiny local static server and opens the game in the default browser.
cd /d "%~dp0.."
start "Walking Street Server" powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port 8765
timeout /t 2 /nobreak >nul
start "" http://localhost:8765/
