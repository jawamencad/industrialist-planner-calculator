@echo off
title Industrialist Planner
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages, only needed once...
  call npm ci --no-fund --no-audit || (pause & exit /b 1)
)
if not exist dist\index.html (
  echo Building the planner, only needed once...
  call npm run build || (pause & exit /b 1)
)
node server.mjs %*
if errorlevel 1 pause
