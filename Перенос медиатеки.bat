@echo off
cd /d "%~dp0"
if exist "JIRSQUADPlayer.exe" (
  start "" "JIRSQUADPlayer.exe" --export-library
) else (
  python server.py --export-library
  if errorlevel 1 pause
)
