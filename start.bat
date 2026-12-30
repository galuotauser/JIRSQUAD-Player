@echo off
setlocal
set "check="
if "%~1"=="--startup-check" set "check=--startup-check"
cd /d "%~dp0"
rem The native host restores the running instance when the launcher is reopened.
if exist "dist\JIRSQUADPlayer-Personal-5.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-Personal-5.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-Personal-4.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-Personal-4.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-Personal-3.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-Personal-3.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-Personal-2.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-Personal-2.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-Personal.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-Personal.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-Portable.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-Portable.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-motion.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-motion.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-corners.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-corners.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-wave.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-wave.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-stage.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-stage.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-smooth.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-smooth.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-lyrics.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-lyrics.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2-glass.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2-glass.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.2.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.2.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.1.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.1.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.2.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.2.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.1.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.1.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-4.0.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-4.0.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-3.5.1.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-3.5.1.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer-3.5.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer-3.5.exe" --app %check%
) else if exist "dist\JIRSQUADPlayer.exe" (
  start "" "%~dp0dist\JIRSQUADPlayer.exe" --app %check%
) else (
  start "" pythonw.exe "%~dp0server.py" --app %check%
)
