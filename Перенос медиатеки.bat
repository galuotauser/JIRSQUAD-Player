@echo off
cd /d "%~dp0"
if exist "MACLOURIER.exe" (
  start "" "MACLOURIER.exe" --export-library
) else (
  python server.py --export-library
  if errorlevel 1 pause
)
