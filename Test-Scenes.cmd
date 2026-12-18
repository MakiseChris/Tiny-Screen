@echo off
setlocal
cd /d "%~dp0"
call Start-TinyScreen.cmd
if errorlevel 1 exit /b 1
node tools\test-scenes.js
if errorlevel 1 pause
