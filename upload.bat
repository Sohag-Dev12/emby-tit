@echo off
setlocal enabledelayedexpansion
title GitHub Auto Uploader ^& Release Publisher - emby-tit

echo ===================================================
echo     emby-tit - GitHub Uploader ^& Auto Release
echo     Target: https://github.com/Sohag-Dev12/emby-tit
echo ===================================================
echo.

if not exist .git (
    echo [*] Initializing Git repository...
    git init
    git branch -M main
)

git remote set-url origin https://github.com/Sohag-Dev12/emby-tit.git 2>nul
if %ERRORLEVEL% neq 0 (
    git remote add origin https://github.com/Sohag-Dev12/emby-tit.git
)

echo [1/5] Checking Git Status...
git status -s
echo.

set "commit_msg="
set /p commit_msg="Enter commit message (Press Enter for default): "
if "%commit_msg%"=="" (
    set "commit_msg=Update emby-tit metadata & image helper"
)

echo.
echo ---------------------------------------------------
echo  [Optional] Custom Release Tag
echo  - Pushing to main will ALREADY auto-package and
echo    publish a release using APP_VERSION from server.py.
echo  - Or enter a specific tag (e.g. v1.3.1) here:
echo ---------------------------------------------------
set "release_tag="
set /p release_tag="Release Tag (e.g. v1.3.1 or Enter to use auto on main): "

echo.
echo [2/5] Staging all files (git add .)...
git add .

echo.
echo [3/5] Committing changes...
git commit -m "%commit_msg%"

echo.
echo [4/5] Pushing to GitHub main branch...
git branch -M main
git push -u origin main

if %ERRORLEVEL% neq 0 (
    echo.
    echo Remote has newer commits. Pulling remote changes (git pull origin main --rebase)...
    git pull origin main --rebase
    echo Retrying push to GitHub...
    git push -u origin main
)

if not "%release_tag%"=="" (
    echo.
    echo [5/5] Creating and pushing release tag %release_tag%...
    git tag -fa %release_tag% -m "Release %release_tag%: %commit_msg%"
    git push origin %release_tag% --force
    if !ERRORLEVEL! equ 0 (
        echo.
        echo [TAG PUSHED] Tag %release_tag% sent to GitHub!
        echo Release URL: https://github.com/Sohag-Dev12/emby-tit/releases/tag/%release_tag%
    ) else (
        echo [TAG WARNING] Failed to push tag. Check network or credentials.
    )
) else (
    echo [5/5] Pushed to main. GitHub Actions will auto-package and publish the release!
)

if %ERRORLEVEL% equ 0 (
    echo.
    echo ===================================================
    echo  [SUCCESS] Successfully pushed to GitHub!
    echo  Repository: https://github.com/Sohag-Dev12/emby-tit
    echo  Releases:   https://github.com/Sohag-Dev12/emby-tit/releases
    echo ===================================================
) else (
    echo.
    echo ===================================================
    echo  [NOTICE] Push encountered an issue.
    echo  - Check your internet connection or git login credentials.
    echo  - Repository: https://github.com/Sohag-Dev12/emby-tit
    echo ===================================================
)

echo.
pause
