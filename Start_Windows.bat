@echo off
cd /d "%~dp0"

echo ==============================================
echo   BlueSky 3D Flight Simulator
echo ==============================================

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo Error: Node.js is not installed. Download it from https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies (first run only)...
  call npm install
)

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:5173/"
echo Starting simulator at http://127.0.0.1:5173/ (close this window to stop)
call npm run dev -- --port 5173 --host 127.0.0.1
