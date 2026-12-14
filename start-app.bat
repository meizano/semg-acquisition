@echo off
setlocal EnableExtensions EnableDelayedExpansion

REM ============================================================================
REM  sEMG Acquisition System — One-Click Windows Launcher
REM  Usage:
REM    start-app.bat                 Start Bridge (Auto USB) + Production App
REM    start-app.bat --rebuild       Force fresh `npm run build` then start
REM    start-app.bat --dev           Start Next.js in development mode
REM    start-app.bat --sim           Start Bridge in 1000 Hz Simulator mode
REM    start-app.bat --ble           Start Bridge in Bluetooth LE mode
REM    start-app.bat --no-bridge     Start Web App only (skip emg_bridge.py)
REM    start-app.bat --no-browser    Do not auto-open browser
REM ============================================================================

cd /d "%~dp0"

set "MODE=prod"
set "REBUILD=0"
set "START_BRIDGE=1"
set "OPEN_BROWSER=1"
set "BRIDGE_TRANSPORT=auto"

:parse_args
if "%~1"=="" goto args_done
if /I "%~1"=="--dev" set "MODE=dev"
if /I "%~1"=="--rebuild" set "REBUILD=1"
if /I "%~1"=="--no-bridge" set "START_BRIDGE=0"
if /I "%~1"=="--no-browser" set "OPEN_BROWSER=0"
if /I "%~1"=="--sim" set "BRIDGE_TRANSPORT=sim"
if /I "%~1"=="--ble" set "BRIDGE_TRANSPORT=ble"
if /I "%~1"=="--usb" set "BRIDGE_TRANSPORT=usb"
shift
goto parse_args
:args_done

REM Clear proxy env vars so localhost (:3000 <-> :8000) & Google Fonts work cleanly
set "http_proxy="
set "https_proxy="
set "HTTP_PROXY="
set "HTTPS_PROXY="

echo ============================================================================
echo   sEMG Acquisition System Launcher
echo   Directory : %CD%
echo   Web Mode  : %MODE% (Port 3000)
if "%START_BRIDGE%"=="1" (
  echo   Bridge    : emg_bridge.py --transport %BRIDGE_TRANSPORT% (Port 8000)
) else (
  echo   Bridge    : Skipped (--no-bridge)
)
echo ============================================================================
echo.

REM 1. Basic prerequisite checks
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo         Install Node.js 20+ from https://nodejs.org and try again.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [WARN] .env file not found in %CD%.
  echo        Create .env with DATABASE_URL and JWT_SECRET before using the app.
  echo.
)

if not exist "node_modules" (
  echo [SETUP] node_modules not found. Running npm install...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "app\generated\prisma" (
  echo [SETUP] Prisma client not generated yet. Running npx prisma generate...
  call npx prisma generate
  if errorlevel 1 (
    echo [ERROR] npx prisma generate failed.
    pause
    exit /b 1
  )
)

REM 2. Production build check
if /I "%MODE%"=="prod" (
  if "%REBUILD%"=="1" (
    echo [BUILD] Rebuilding Next.js production bundle...
    call npm run build
    if errorlevel 1 (
      echo [ERROR] Production build failed.
      pause
      exit /b 1
    )
  ) else if not exist ".next\BUILD_ID" (
    echo [BUILD] Production build not found. Running npm run build...
    call npm run build
    if errorlevel 1 (
      echo [ERROR] Production build failed.
      pause
      exit /b 1
    )
  )
)

REM 3. Launch standalone Python Hardware Bridge (if enabled)
if "%START_BRIDGE%"=="1" (
  set "PY_EXE="
  if exist ".venv\Scripts\python.exe" (
    set "PY_EXE=%CD%\.venv\Scripts\python.exe"
  ) else (
    where python >nul 2>&1
    if not errorlevel 1 set "PY_EXE=python"
  )

  if "!PY_EXE!"=="" (
    echo [WARN] Python not found (.venv\Scripts\python.exe or system python).
    echo        Skipping Hardware Bridge. You can still start it later from /admin/device.
  ) else (
    echo [START] Launching sEMG Hardware Bridge (:8000, transport=%BRIDGE_TRANSPORT%)...
    start "sEMG Hardware Bridge (:8000)" cmd /k "cd /d "%CD%" && set http_proxy=&& set https_proxy=&& set HTTP_PROXY=&& set HTTPS_PROXY=&& "!PY_EXE!" -u emg_bridge.py --transport %BRIDGE_TRANSPORT%"
  )
)

REM 4. Launch Next.js Web App
if /I "%MODE%"=="dev" (
  echo [START] Launching Next.js Dev Server (:3000)...
  start "sEMG Web App DEV (:3000)" cmd /k "cd /d "%CD%" && set http_proxy=&& set https_proxy=&& set HTTP_PROXY=&& set HTTPS_PROXY=&& npm run dev"
) else (
  echo [START] Launching Next.js Production Server (:3000)...
  start "sEMG Web App (:3000)" cmd /k "cd /d "%CD%" && set http_proxy=&& set https_proxy=&& set HTTP_PROXY=&& set HTTPS_PROXY=&& npm run start"
)

REM 5. Wait briefly and open Admin Dashboard in browser
if "%OPEN_BROWSER%"=="1" (
  echo [WAIT] Waiting for web server on http://localhost:3000 ...
  timeout /t 3 /nobreak >nul
  start "" "http://localhost:3000/admin"
)

echo.
echo [READY] sEMG Acquisition System started!
echo   - Admin Dashboard    : http://localhost:3000/admin
echo   - Participant Screen : http://localhost:3000/session
echo   - Bridge Health API  : http://127.0.0.1:8000/health
echo   - To stop both       : run stop-app.bat or close the two terminal windows
echo.
endlocal
