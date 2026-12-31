@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22 or newer from https://nodejs.org/
  pause
  exit /b 1
)
echo WarLogic: local game data + visible War Thunder minimap when needed.
node.exe server.mjs --open --minimap
if errorlevel 1 pause
