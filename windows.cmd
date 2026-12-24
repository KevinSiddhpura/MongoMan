@echo off
title MongoMan
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=24)?0:1)"
if errorlevel 1 goto oldnode
rem An update that was cut off at the worst moment is put right here, and by src\start.js.
if not exist src\start.js if exist .update\old\src move .update\old\src src >nul
if not exist node_modules\mongodb (
  echo Setting up for the first time. This takes a minute...
  call npm ci --omit=dev --no-fund --no-audit
  if errorlevel 1 goto failed
)
rem Windows reads this file while it runs, and an update may replace it, so the rest is read in one go.
(
  node src\start.js
  if errorlevel 1 pause
  exit /b
)

:nonode
echo.
echo MongoMan needs Node.js, which isn't installed yet.
echo Your browser will open the download page. Install the LTS version,
echo then double-click this file again.
echo.
pause
start "" https://nodejs.org/en/download
exit /b 1

:oldnode
echo.
echo Your version of Node.js is too old. Your browser will open the download page.
echo Install the LTS version, then double-click this file again.
echo.
pause
start "" https://nodejs.org/en/download
exit /b 1

:failed
echo.
echo Setup didn't finish. Check your internet connection and try again.
pause
exit /b 1
