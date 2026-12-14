@echo off
setlocal

set "http_proxy="
set "https_proxy="
set "HTTP_PROXY="
set "HTTPS_PROXY="

echo Stopping sEMG Hardware Bridge [Port 8000] and Web App [Port 3000]...

REM Gracefully ask emg_bridge.py to shut down first (if running)
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'http://127.0.0.1:8000/control/shutdown' -TimeoutSec 2 | Out-Null; Write-Host '[OK] Bridge shutdown signal sent.' } catch {}"

REM Close any remaining listeners on ports 3000 and 8000
for %%P in (3000 8000) do (
  for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R ":%%P .*LISTENING"') do (
    if not "%%A"=="0" (
      echo [STOP] Terminating PID %%A on port %%P...
      taskkill /PID %%A /F >nul 2>&1
    )
  )
)

echo Done.
endlocal
