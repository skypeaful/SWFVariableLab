@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo [LOI] Can cai Node.js 18 tro len: https://nodejs.org/ & pause & exit /b 1)
call npm install
if errorlevel 1 (echo [LOI] npm install that bai.& pause & exit /b 1)
call npm run build
if errorlevel 1 (echo [LOI] Build that bai.& pause & exit /b 1)
echo Build hoan tat. Mo thu muc dist va host bang web server tinh.
pause
