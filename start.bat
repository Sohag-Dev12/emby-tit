@echo off
setlocal
cd /d "%~dp0"

set "PORT=8765"
set "APP_VERSION=1.3.1"
title Emby Missing TMDb ^& IMDb Finder v%APP_VERSION%

echo Stopping any old server on port %PORT%...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "127.0.0.1:%PORT% " ^| findstr "LISTENING"') do (
    taskkill /F /PID %%a >nul 2>&1
)

where py >nul 2>&1
if %errorlevel%==0 (
    echo Starting Emby Metadata ^& Image Helper v%APP_VERSION% on http://127.0.0.1:%PORT%/index.html
    echo Press Ctrl+C in this window to stop the server.
    start "" "http://127.0.0.1:%PORT%/index.html"
    py server.py
    goto :eof
)

where python >nul 2>&1
if %errorlevel%==0 (
    echo Starting Emby Metadata ^& Image Helper v%APP_VERSION% on http://127.0.0.1:%PORT%/index.html
    echo Press Ctrl+C in this window to stop the server.
    start "" "http://127.0.0.1:%PORT%/index.html"
    python server.py
    goto :eof
)

echo Python not found. Opening index.html directly in your browser...
start "" "%~dp0index.html"
