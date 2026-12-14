import { NextRequest, NextResponse } from 'next/server'
import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'

export const dynamic = 'force-dynamic'

const BRIDGE_BASE_URL = (process.env.EMG_BRIDGE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')

async function fetchBridgeJson(endpoint: string, init?: RequestInit, timeoutMs = 3000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${BRIDGE_BASE_URL}${endpoint}`, {
      cache: 'no-store',
      ...init,
      signal: ctrl.signal,
    })
    const data = await res.json().catch(() => null)
    return { ok: res.ok, status: res.status, data }
  } finally {
    clearTimeout(timer)
  }
}

function resolvePythonExecutable(cwd: string): string {
  const candidates =
    process.platform === 'win32'
      ? [path.join(cwd, '.venv', 'Scripts', 'python.exe'), 'python']
      : [path.join(cwd, '.venv', 'bin', 'python'), 'python3', 'python']
  for (const c of candidates) {
    if (c.includes(path.sep)) {
      if (fs.existsSync(c)) return c
    } else {
      return c
    }
  }
  return 'python'
}

export async function GET(req: NextRequest) {
  const scanBle = req.nextUrl.searchParams.get('scan_ble') === '1'
  try {
    const healthRes = await fetchBridgeJson('/health', undefined, 2000)
    if (!healthRes.ok || !healthRes.data) {
      return NextResponse.json({
        bridgeOnline: false,
        health: null,
        devices: { usbPorts: [], bleDevices: [], bleAvailable: false },
      })
    }

    const devRes = await fetchBridgeJson(
      `/devices?scan_ble=${scanBle ? 1 : 0}`,
      undefined,
      scanBle ? 9000 : 2500,
    ).catch(() => ({ ok: false, data: null }))

    return NextResponse.json({
      bridgeOnline: true,
      health: healthRes.data,
      devices: devRes.ok && devRes.data
        ? devRes.data
        : { usbPorts: [], bleDevices: [], bleAvailable: !!healthRes.data.bleAvailable },
    })
  } catch {
    return NextResponse.json({
      bridgeOnline: false,
      health: null,
      devices: { usbPorts: [], bleDevices: [], bleAvailable: false },
    })
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 })
  }

  const action = String(body.action || '')

  // ── 1. Start standalone emg_bridge.py process from dashboard ───────────────
  if (action === 'start_bridge') {
    try {
      const existing = await fetchBridgeJson('/health', undefined, 1000)
      if (existing.ok && existing.data?.bridgeRunning) {
        return NextResponse.json({ ok: true, alreadyRunning: true, health: existing.data })
      }
    } catch {
      // Not running yet — launch it below
    }

    const cwd = process.cwd()
    const scriptPath = path.join(cwd, 'emg_bridge.py')
    if (!fs.existsSync(scriptPath)) {
      return NextResponse.json({ ok: false, error: 'emg_bridge.py not found in workspace' }, { status: 404 })
    }

    const pythonExe = resolvePythonExecutable(cwd)
    const args = ['-u', scriptPath]
    if (typeof body.transport === 'string' && body.transport) {
      args.push('--transport', body.transport)
    }
    if (typeof body.port === 'string' && body.port) {
      args.push('--serial-port', body.port)
    }
    if (typeof body.channels === 'string' && body.channels) {
      args.push('--channels', body.channels)
    }

    const cleanEnv = { ...process.env }
    delete cleanEnv.http_proxy
    delete cleanEnv.https_proxy
    delete cleanEnv.HTTP_PROXY
    delete cleanEnv.HTTPS_PROXY

    try {
      const child = spawn(pythonExe, args, {
        cwd,
        env: cleanEnv,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref()
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Failed to spawn emg_bridge.py' },
        { status: 500 },
      )
    }

    // Wait up to 4.5s for FastAPI /health to come online
    for (let i = 0; i < 18; i++) {
      await new Promise((r) => setTimeout(r, 250))
      try {
        const h = await fetchBridgeJson('/health', undefined, 1000)
        if (h.ok && h.data?.bridgeRunning) {
          return NextResponse.json({ ok: true, started: true, health: h.data })
        }
      } catch {
        // keep waiting
      }
    }

    return NextResponse.json(
      { ok: false, error: 'Bridge process launched but did not respond on :8000 in time.' },
      { status: 504 },
    )
  }

  // ── 2. Stop standalone bridge gracefully ───────────────────────────────────
  if (action === 'stop_bridge') {
    try {
      await fetchBridgeJson('/control/shutdown', { method: 'POST' }, 2500)
      return NextResponse.json({ ok: true, stopped: true })
    } catch {
      return NextResponse.json({ ok: true, stopped: true })
    }
  }

  // ── 3. Connect / switch transport (USB / BLE / Sim / Auto) ─────────────────
  if (action === 'connect') {
    try {
      const res = await fetchBridgeJson(
        '/control/connect',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transport: body.transport ?? 'auto',
            port: body.port ?? undefined,
            baudrate: body.baudrate ?? undefined,
            bleAddress: body.bleAddress ?? undefined,
            bleName: body.bleName ?? undefined,
          }),
        },
        3000,
      )
      return NextResponse.json(res.data ?? { ok: res.ok }, { status: res.ok ? 200 : 502 })
    } catch {
      return NextResponse.json({ ok: false, error: 'Bridge offline (:8000)' }, { status: 503 })
    }
  }

  // ── 4. Disconnect current device (keep bridge running in standby) ──────────
  if (action === 'disconnect') {
    try {
      const res = await fetchBridgeJson('/control/disconnect', { method: 'POST' }, 2500)
      return NextResponse.json(res.data ?? { ok: res.ok }, { status: res.ok ? 200 : 502 })
    } catch {
      return NextResponse.json({ ok: false, error: 'Bridge offline (:8000)' }, { status: 503 })
    }
  }

  // ── 5. Set channel mask (all | auto | none | 1,2,3) ────────────────────────
  if (action === 'set_channels') {
    try {
      const res = await fetchBridgeJson(
        '/control/channels',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channels: String(body.channels ?? 'all') }),
        },
        2500,
      )
      return NextResponse.json(res.data ?? { ok: res.ok }, { status: res.ok ? 200 : 502 })
    } catch {
      return NextResponse.json({ ok: false, error: 'Bridge offline (:8000)' }, { status: 503 })
    }
  }

  // ── 6. Send diagnostic/HID command (STAT | GES n) ──────────────────────────
  if (action === 'command') {
    try {
      const res = await fetchBridgeJson(
        '/control/command',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            command: body.command,
            gestureNum: body.gestureNum,
          }),
        },
        2500,
      )
      return NextResponse.json(res.data ?? { ok: res.ok }, { status: res.ok ? 200 : 502 })
    } catch {
      return NextResponse.json({ ok: false, error: 'Bridge offline (:8000)' }, { status: 503 })
    }
  }

  return NextResponse.json({ ok: false, error: `Unknown action: ${action}` }, { status: 400 })
}
