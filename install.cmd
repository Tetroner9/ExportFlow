@echo off
rem Double-click to install the ExportFlow panel into After Effects.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
