@echo off
setlocal
cd /d "%~dp0.."

set "PORT=8765"
set "APP_VERSION=1.6.2"
title emby-tit PC Helper Backend v%APP_VERSION% (for GitHub Pages Global Mode)

echo Stopping any old server on port %PORT%...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "127.0.0.1:%PORT% " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

echo.
echo Starting local helper backend at http://127.0.0.1:%PORT%
echo You can now use https://sohag-dev12.github.io/emby-tit/ with full Bing/IMDb/Image upload!
echo.

where py >nul 2>&1
if %errorlevel%==0 (
    py server.py
    goto :eof
)

where python >nul 2>&1
if %errorlevel%==0 (
    python server.py
    goto :eof
)

echo Python 3 is required to run the PC helper backend.
pause
