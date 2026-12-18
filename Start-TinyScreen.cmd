@echo off
setlocal
set "mode=-Recover"
if /i "%~1"=="--restart" set "mode=-Restart"
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0tools\Start-TinyScreen.ps1" %mode%
if errorlevel 1 (
  echo TinyScreen recovery failed. No other application was stopped.
  pause
  exit /b 1
)
exit /b 0
