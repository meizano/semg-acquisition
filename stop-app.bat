@echo off
setlocal

set "http_proxy="
set "https_proxy="
set "HTTP_PROXY="
set "HTTPS_PROXY="

echo Stopping sEMG Hardware Bridge [Port 8000] and Web App [Port 3000]...

REM 1. Gracefully ask emg_bridge.py to shut down first (if running)
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri 'http://127.0.0.1:8000/control/shutdown' -TimeoutSec 2 | Out-Null; Write-Host '[OK] Bridge shutdown signal sent.' } catch {}"

REM 2. Stop ONLY processes listening strictly on LocalPort 3000 or 8000
powershell -NoProfile -Command "$pids = Get-NetTCPConnection -LocalPort 3000,8000 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique; foreach ($p in $pids) { if ($p -gt 0) { Write-Host ('[STOP] Terminating PID ' + $p); Stop-Process -Id $p -Force -ErrorAction SilentlyContinue } }"

echo Done.
endlocal
