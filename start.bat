@echo off
setlocal
set "check="
if "%~1"=="--startup-check" set "check=--startup-check"
cd /d "%~dp0"
rem The native host restores the running instance when the launcher is reopened.
if exist "dist\MACLOURIER.exe" (
  start "" "%~dp0dist\MACLOURIER.exe" --app %check%
) else if exist "dist\MACLOURIER-4.2.3-Portable.exe" (
  start "" "%~dp0dist\MACLOURIER-4.2.3-Portable.exe" --app %check%
) else (
  start "" pythonw.exe "%~dp0server.py" --app %check%
)
