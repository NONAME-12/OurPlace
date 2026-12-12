@echo off
setlocal
cd /d "%~dp0"
if exist ".local\toolchain\node_modules\node\bin\node.exe" set "PATH=%CD%\.local\toolchain\node_modules\node\bin;%PATH%"
node scripts\local.mjs
if errorlevel 1 pause
