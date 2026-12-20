@echo off
rem Double-click to remove the ExportFlow panel from After Effects.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1" %*
echo.
pause
