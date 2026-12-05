@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo [LOI] Can cai Node.js 18 tro len: https://nodejs.org/ & pause & exit /b 1)
if not exist node_modules (
  echo Dang cai cac goi phu thuoc AwayFL va parser...
  call npm install
  if errorlevel 1 (echo [LOI] npm install that bai.& pause & exit /b 1)
)
echo Mo SWF Variable Lab tai http://localhost:5173
echo Nhan Ctrl+C de dung may chu.
call npm run dev -- --open
