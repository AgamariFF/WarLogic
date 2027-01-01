@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if not errorlevel 1 node.exe import-limits.mjs --ensure
call "%~dp0WarLogic.cmd"
