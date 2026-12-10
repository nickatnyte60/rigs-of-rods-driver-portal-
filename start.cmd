@echo off
rem Double-click to start the Driver Portal and open it in your browser.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Open
pause
