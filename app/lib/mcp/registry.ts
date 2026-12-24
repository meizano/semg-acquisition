import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { prisma } from '@/app/lib/prisma'
import {
  clearControlledSession,
  getControlledSessionId,
  getParticipantLiveState,
  setControlledSession,
} from '@/app/lib/active-session'
import {
  discoverLanguages,
  readAppSettings,
  readGestureLabels,
  writeAppSettings,
} from '@/app/lib/i18n-server'
import { VALID_COLOR_MODES, VALID_THEMES, type ColorMode, type ThemePresetId } from '@/app/lib/theme-shared'
import { evaluateRecordedActionQuality } from '@/app/lib/signal-quality'

const BRIDGE_BASE_URL = (process.env.EMG_BRIDGE_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')
const BATCH_WINDOW_MS = 3 * 60 * 1000

const DOC_FILES: Record<'manual' | 'software', Record<'en' | 'ms' | 'id', string>> = {
  manual: {
    en: 'USER_MANUAL.md',
    ms: 'MANUAL_PENGGUNA_MS.md',
    id: 'MANUAL_PENGGUNA.md',
  },
  software: {
    en: 'SOFTWARE_DESCRIPTION.md',
    ms: 'PENERANGAN_PERISIAN.md',
    id: 'DESKRIPSI_PERANGKAT_LUNAK.md',
  },
}

function jsonText(payload: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  }
}

function errorResult(message: string, details?: unknown) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ ok: false, error: message, ...(details ? { details } : {}) }, null, 2),
      },
    ],
  }
}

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
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : String(err),
    }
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

async function buildLiveStatusSnapshot() {
  const [healthRes, liveRes] = await Promise.all([
    fetchBridgeJson('/health', undefined, 2000),
    fetchBridgeJson('/live?limit=1', undefined, 2000),
  ])

  const controlledId = getControlledSessionId()
  let activeSession = null
  if (controlledId) {
    activeSession = await prisma.session.findUnique({
      where: { id: controlledId },
      include: { gesture: true, config: true },
    })
  }
  if (!activeSession) {
    activeSession = await prisma.session.findFirst({
      where: { status: { in: ['running', 'paused', 'pending'] } },
      orderBy: { createdAt: 'desc' },
      include: { gesture: true, config: true },
    })
  }

  const participantState = activeSession ? getParticipantLiveState(activeSession.id) : null
  const settings = readAppSettings()

  return {
    bridgeOnline: Boolean(healthRes.ok && healthRes.data?.bridgeRunning),
    bridge: healthRes.data ?? null,
    channelStats: liveRes.ok && Array.isArray(liveRes.data?.channelStats) ? liveRes.data.channelStats : [],
    controlledSessionId: controlledId,
    activeSession: activeSession
      ? {
          id: activeSession.id,
          status: activeSession.status,
          participantId: activeSession.participantId,
          participantName: activeSession.participantName,
          gestureName: activeSession.gesture.name,
          gestureLabel: activeSession.gesture.label,
          configName: activeSession.config.name,
          startedAt: activeSession.startedAt,
        }
      : null,
    participantScreen: participantState,
    actionSignalGuard: settings.actionSignalGuard,
    xrAccessibleMode: settings.xrAccessibleMode,
  }
}

async function buildParticipantAudit(queryId: string) {
  let sessions = await prisma.session.findMany({
    where: {
      OR: [{ participantId: queryId }, { participantName: queryId }, { id: queryId }],
    },
    include: { gesture: true, config: true },
    orderBy: { createdAt: 'desc' },
  })

  if (sessions.length > 0 && sessions[0].id === queryId) {
    const primary = sessions[0]
    sessions = await prisma.session.findMany({
      where: {
        ...(primary.participantId
          ? { participantId: primary.participantId }
          : primary.participantName
          ? { participantName: primary.participantName }
          : { id: primary.id }),
        createdAt: {
          gte: new Date(primary.createdAt.getTime() - 24 * 60 * 60 * 1000),
          lte: new Date(primary.createdAt.getTime() + 24 * 60 * 60 * 1000),
        },
      },
      include: { gesture: true, config: true },
      orderBy: { createdAt: 'desc' },
    })
  }

  if (sessions.length === 0) return null

  const allGestures = await prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } })
  const selectedByGesture = new Map<string, (typeof sessions)[number]>()
  for (const g of allGestures) {
    const matching = sessions.filter((s) => s.gestureId === g.id)
    const best = matching.find((s) => s.status === 'completed') || matching[0] || null
    if (best) selectedByGesture.set(g.id, best)
  }

  const targetSessionIds = Array.from(new Set(Array.from(selectedByGesture.values()).map((s) => s.id)))
  const aggMap = new Map<
    string,
    {
      actualActionSamples: number
      activeSamples: number
      actionAvgRms: number | null
      restAvgRms: number | null
      clippedActionSamples: number
      flatActionSamples: number
    }
  >()
  const rateMap = new Map<string, { totalSamples: number; spanMs: number }>()

  if (targetSessionIds.length > 0) {
    const [aggRows, rateRows] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          sessionId: string
          actualActionSamples: number
          activeSamples: number
          actionAvgRms: number | null
          restAvgRms: number | null
          clippedActionSamples: number
          flatActionSamples: number
        }>
      >`
        SELECT
          "sessionId",
          COUNT(*) FILTER (WHERE phase = 'ACTION')::int AS "actualActionSamples",
          COUNT(*) FILTER (WHERE phase = 'ACTION' AND (p1 > 10 OR p2 > 10 OR p3 > 10 OR p4 > 10 OR p5 > 10 OR p6 > 10))::int AS "activeSamples",
          AVG(SQRT(GREATEST(0.0, p1, p2, p3, p4, p5, p6))) FILTER (WHERE phase = 'ACTION')::double precision AS "actionAvgRms",
          AVG(SQRT(GREATEST(0.0, p1, p2, p3, p4, p5, p6))) FILTER (WHERE phase = 'REST')::double precision AS "restAvgRms",
          COUNT(*) FILTER (
            WHERE phase = 'ACTION' AND (
              r1 >= 4090 OR (r1 > 0 AND r1 <= 5) OR
              r2 >= 4090 OR (r2 > 0 AND r2 <= 5) OR
              r3 >= 4090 OR (r3 > 0 AND r3 <= 5) OR
              r4 >= 4090 OR (r4 > 0 AND r4 <= 5) OR
              r5 >= 4090 OR (r5 > 0 AND r5 <= 5) OR
              r6 >= 4090 OR (r6 > 0 AND r6 <= 5)
            )
          )::int AS "clippedActionSamples",
          COUNT(*) FILTER (
            WHERE phase = 'ACTION' AND GREATEST(p1, p2, p3, p4, p5, p6) < 4.0
          )::int AS "flatActionSamples"
        FROM "EmgRecord"
        WHERE "sessionId" = ANY(${targetSessionIds}::text[])
          AND phase IN ('ACTION', 'REST')
        GROUP BY "sessionId"
      `,
      prisma.$queryRaw<
        Array<{
          sessionId: string
          totalSamples: number
          minMs: number
          maxMs: number
        }>
      >`
        SELECT
          "sessionId",
          COUNT(*)::int AS "totalSamples",
          COALESCE(MIN("elapsedMs"), 0)::int AS "minMs",
          COALESCE(MAX("elapsedMs"), 0)::int AS "maxMs"
        FROM "EmgRecord"
        WHERE "sessionId" = ANY(${targetSessionIds}::text[])
        GROUP BY "sessionId"
      `,
    ])

    for (const r of aggRows) {
      aggMap.set(r.sessionId, {
        actualActionSamples: Number(r.actualActionSamples),
        activeSamples: Number(r.activeSamples),
        actionAvgRms: r.actionAvgRms !== null ? Math.round(Number(r.actionAvgRms) * 10) / 10 : null,
        restAvgRms: r.restAvgRms !== null ? Math.round(Number(r.restAvgRms) * 10) / 10 : null,
        clippedActionSamples: Number(r.clippedActionSamples),
        flatActionSamples: Number(r.flatActionSamples),
      })
    }
    for (const r of rateRows) {
      rateMap.set(r.sessionId, {
        totalSamples: Number(r.totalSamples),
        spanMs: Math.max(0, Number(r.maxMs) - Number(r.minMs)),
      })
    }
  }

  const gestures = allGestures.map((g) => {
    const s = selectedByGesture.get(g.id)
    if (!s) {
      return {
        orderIndex: g.orderIndex,
        gestureId: g.id,
        gestureName: g.name,
        gestureLabel: g.label,
        status: 'NOT_RECORDED',
        sessionId: null,
        completenessPct: 0,
        measuredSampleRateHz: null,
        signalWarning: 'NONE',
        actionRestRatio: null,
      }
    }

    const agg = aggMap.get(s.id)
    const rate = rateMap.get(s.id)
    const measuredHz =
      rate && rate.totalSamples > 10 && rate.spanMs > 200
        ? Math.round((rate.totalSamples / (rate.spanMs / 1000)) * 10) / 10
        : null
    const nominalHz = measuredHz !== null ? (measuredHz >= 600 ? 1000 : measuredHz >= 120 ? 200 : 100) : 1000
    const targetSec = (s.config?.actionDuration ?? 5) * (s.config?.repetitionCount ?? 10)
    const targetSamples = targetSec * nominalHz
    const actualActionSamples = agg?.actualActionSamples ?? 0
    const activeSamples = agg?.activeSamples ?? 0
    const completenessPct =
      targetSamples > 0 ? Math.min(100, Math.round((activeSamples / targetSamples) * 1000) / 10) : 0
    const clippedPct =
      actualActionSamples > 0 ? Math.round(((agg?.clippedActionSamples ?? 0) / actualActionSamples) * 1000) / 10 : 0
    const flatPct =
      actualActionSamples > 0 ? Math.round(((agg?.flatActionSamples ?? 0) / actualActionSamples) * 1000) / 10 : 0
    const sigEval = evaluateRecordedActionQuality({
      actionSamples: actualActionSamples,
      actionAvgRms: agg?.actionAvgRms ?? null,
      restAvgRms: agg?.restAvgRms ?? null,
      clippedPct,
      flatPct,
    })

    return {
      orderIndex: g.orderIndex,
      gestureId: g.id,
      gestureName: g.name,
      gestureLabel: g.label,
      status: s.status,
      sessionId: s.id,
      nominalSampleRateHz: nominalHz,
      measuredSampleRateHz: measuredHz,
      targetSamples,
      actualActionSamples,
      activeSamples,
      completenessPct,
      actionAvgRms: agg?.actionAvgRms ?? null,
      restAvgRms: agg?.restAvgRms ?? null,
      actionRestRatio: sigEval.ratio,
      clippedActionPct: clippedPct,
      signalWarning: sigEval.warning,
    }
  })

  const primary = sessions[0]
  return {
    participant: {
      participantId: primary.participantId,
      participantName: primary.participantName,
      age: primary.age,
      gender: primary.gender,
      dominantHand: primary.dominantHand,
      condition: primary.condition,
      totalSessionsCount: sessions.length,
    },
    summary: {
      totalGestures: allGestures.length,
      recordedGestures: gestures.filter((g) => g.sessionId !== null).length,
      completedGoodGestures: gestures.filter(
        (g) => g.status === 'completed' && g.completenessPct >= 75 && g.signalWarning === 'NONE',
      ).length,
      flaggedSignalWarnings: gestures.filter((g) => g.signalWarning !== 'NONE').length,
    },
    gestures,
  }
}

export function createSemgMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: 'semg-acquisition',
      version: '1.0.0',
    },
    {
      instructions:
        'Controls and audits the sEMG Acquisition System (6-channel 1000 Hz finger-palm sEMG recording, hardware bridge, session protocol, quality audit, and PhysioNet WFDB readiness). Always check get_hardware_status before starting recordings, and confirm destructive operations with the user before passing confirm=true.',
    },
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // HARDWARE & BRIDGE TOOLS
  // ═══════════════════════════════════════════════════════════════════════════

  server.registerTool(
    'get_hardware_status',
    {
      title: 'Get Hardware & Live Status',
      description:
        'Returns current emg_bridge.py status (online, transport, port, sampleRateHz, CRC/drop counters, per-channel RMS/clipping health), active controlled session, and live Participant Screen phase/signalAlert.',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => jsonText(await buildLiveStatusSnapshot()),
  )

  server.registerTool(
    'list_bridge_devices',
    {
      title: 'List USB & Bluetooth EMG Devices',
      description:
        'Scans available USB serial ports and (optionally) Bluetooth LE XIAO-sEMG devices via emg_bridge.py.',
      inputSchema: {
        scanBle: z.boolean().optional().default(false).describe('Set true to run a BLE scan (~4-6s).'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ scanBle }) => {
      const res = await fetchBridgeJson(`/devices?scan_ble=${scanBle ? 1 : 0}`, undefined, scanBle ? 9500 : 2500)
      if (!res.ok) return errorResult('Bridge offline or unreachable on :8000', res.error)
      return jsonText(res.data)
    },
  )

  server.registerTool(
    'start_stop_bridge',
    {
      title: 'Start or Stop Python EMG Bridge',
      description:
        'Starts standalone emg_bridge.py in the background or gracefully stops the running bridge process.',
      inputSchema: {
        action: z.enum(['start', 'stop']),
        transport: z.enum(['auto', 'usb', 'ble', 'sim']).optional().describe('Initial transport when starting.'),
        port: z.string().optional().describe('Optional COM/serial port override (e.g., COM19).'),
        channels: z.string().optional().describe('Channel mask: all | auto | none | 1,2,3'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ action, transport, port, channels }) => {
      if (action === 'stop') {
        await fetchBridgeJson('/control/shutdown', { method: 'POST' }, 2500)
        return jsonText({ ok: true, stopped: true })
      }

      const existing = await fetchBridgeJson('/health', undefined, 1000)
      if (existing.ok && existing.data?.bridgeRunning) {
        return jsonText({ ok: true, alreadyRunning: true, health: existing.data })
      }

      const cwd = process.cwd()
      const scriptPath = path.join(cwd, 'emg_bridge.py')
      if (!fs.existsSync(scriptPath)) {
        return errorResult('emg_bridge.py not found in workspace')
      }

      const args = ['-u', scriptPath]
      if (transport) args.push('--transport', transport)
      if (port) args.push('--serial-port', port)
      if (channels) args.push('--channels', channels)

      const cleanEnv = { ...process.env }
      delete cleanEnv.http_proxy
      delete cleanEnv.https_proxy
      delete cleanEnv.HTTP_PROXY
      delete cleanEnv.HTTPS_PROXY

      const child = spawn(resolvePythonExecutable(cwd), args, {
        cwd,
        env: cleanEnv,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref()

      for (let i = 0; i < 18; i++) {
        await new Promise((r) => setTimeout(r, 250))
        const h = await fetchBridgeJson('/health', undefined, 1000)
        if (h.ok && h.data?.bridgeRunning) {
          return jsonText({ ok: true, started: true, health: h.data })
        }
      }
      return errorResult('Bridge launched but did not respond on :8000 within 4.5s')
    },
  )

  server.registerTool(
    'connect_bridge',
    {
      title: 'Connect / Switch Bridge Transport',
      description: 'Connects emg_bridge.py to USB, Bluetooth LE (XIAO-sEMG), Simulator (1000 Hz), or Auto.',
      inputSchema: {
        transport: z.enum(['auto', 'usb', 'ble', 'sim']),
        port: z.string().optional().describe('Serial port (e.g. COM19) for USB transport.'),
        bleAddress: z.string().optional().describe('BLE MAC/UUID address if known.'),
        bleName: z.string().optional().describe('BLE device name (default: XIAO-sEMG).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ transport, port, bleAddress, bleName }) => {
      const res = await fetchBridgeJson(
        '/control/connect',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transport, port, bleAddress, bleName }),
        },
        3500,
      )
      if (!res.ok) return errorResult('Failed to connect bridge transport (is emg_bridge.py running?)', res.data ?? res.error)
      return jsonText(res.data)
    },
  )

  server.registerTool(
    'disconnect_bridge',
    {
      title: 'Disconnect Bridge Device (Standby)',
      description: 'Disconnects the active USB/BLE/Simulator device while keeping emg_bridge.py running in standby.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const res = await fetchBridgeJson('/control/disconnect', { method: 'POST' }, 2500)
      if (!res.ok) return errorResult('Bridge offline (:8000)', res.error)
      return jsonText(res.data)
    },
  )

  server.registerTool(
    'set_bridge_channels',
    {
      title: 'Set Enabled EMG Channels',
      description: 'Sets which sEMG channels (1..6) emg_bridge.py reads and records (e.g., "all", "auto", "none", or "1,2,3,4").',
      inputSchema: {
        channels: z.string().min(1).describe('Channel spec: "all", "auto", "none", or comma-separated 1-6 (e.g. "1,2,3").'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ channels }) => {
      const res = await fetchBridgeJson(
        '/control/channels',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channels }),
        },
        2500,
      )
      if (!res.ok) return errorResult('Failed to set bridge channels', res.data ?? res.error)
      return jsonText(res.data)
    },
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // GESTURES, PROTOCOL CONFIGS & APP SETTINGS
  // ═══════════════════════════════════════════════════════════════════════════

  server.registerTool(
    'list_gestures',
    {
      title: 'List Registered Gestures',
      description: 'Lists all gestures in orderIndex sequence with canonical names, display labels, multilingual overrides, and media URLs.',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const [gestures, labels] = await Promise.all([
        prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } }),
        Promise.resolve(readGestureLabels()),
      ])
      return jsonText({
        total: gestures.length,
        gestures: gestures.map((g) => ({
          id: g.id,
          orderIndex: g.orderIndex,
          name: g.name,
          label: g.label,
          localizedLabels: labels[g.name] ?? {},
          description: g.description,
          videoUrl: g.videoUrl,
        })),
      })
    },
  )

  server.registerTool(
    'list_configs',
    {
      title: 'List Session Protocol Configs',
      description: 'Lists all timing protocol configurations (preparation, action, rest seconds, repetitions, active flag).',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const configs = await prisma.sessionConfig.findMany({ orderBy: { createdAt: 'asc' } })
      return jsonText({ total: configs.length, configs })
    },
  )

  server.registerTool(
    'set_active_config',
    {
      title: 'Activate Protocol Configuration',
      description: 'Marks a specific SessionConfig (by id or exact name) as the active protocol configuration for new sessions.',
      inputSchema: {
        configId: z.string().optional().describe('SessionConfig ID.'),
        configName: z.string().optional().describe('Exact SessionConfig name if configId is omitted.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ configId, configName }) => {
      if (!configId && !configName) return errorResult('Provide either configId or configName')
      const target = configId
        ? await prisma.sessionConfig.findUnique({ where: { id: configId } })
        : await prisma.sessionConfig.findFirst({ where: { name: configName } })
      if (!target) return errorResult('SessionConfig not found')

      await prisma.$transaction([
        prisma.sessionConfig.updateMany({ where: { isActive: true }, data: { isActive: false } }),
        prisma.sessionConfig.update({ where: { id: target.id }, data: { isActive: true } }),
      ])
      return jsonText({ ok: true, activeConfig: { ...target, isActive: true } })
    },
  )

  server.registerTool(
    'get_app_settings',
    {
      title: 'Get App Settings & Languages',
      description: 'Returns persisted settings (language, theme, colorMode, darkPlots, restMediaUrl, actionSignalGuard, xrAccessibleMode) and available UI languages.',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const settings = readAppSettings()
      const { languages } = discoverLanguages()
      return jsonText({ settings, availableLanguages: languages })
    },
  )

  server.registerTool(
    'update_app_settings',
    {
      title: 'Update App Settings',
      description:
        'Updates persisted settings such as language (en/ms/id), theme preset, colorMode (dark/light/system), darkPlots, actionSignalGuard (on/off), or xrAccessibleMode (large gaze/touch hit targets & enhanced focus).',
      inputSchema: {
        language: z.string().optional(),
        colorMode: z.enum(['dark', 'light', 'system']).optional(),
        theme: z
          .enum([
            'bio-teal',
            'clinical-blue',
            'emerald-scope',
            'indigo-academic',
            'monokai-soda',
            'crimson-pulse',
            'solar-amber',
            'sunset-copper',
            'high-contrast',
          ])
          .optional(),
        darkPlots: z.boolean().optional(),
        actionSignalGuard: z.boolean().optional(),
        xrAccessibleMode: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const patch: Parameters<typeof writeAppSettings>[0] = {}
      if (args.language !== undefined) patch.language = args.language
      if (args.colorMode !== undefined && VALID_COLOR_MODES.has(args.colorMode as ColorMode)) {
        patch.colorMode = args.colorMode as ColorMode
      }
      if (args.theme !== undefined && VALID_THEMES.has(args.theme as ThemePresetId)) {
        patch.theme = args.theme as ThemePresetId
      }
      if (args.darkPlots !== undefined) patch.darkPlots = args.darkPlots
      if (args.actionSignalGuard !== undefined) patch.actionSignalGuard = args.actionSignalGuard
      if (args.xrAccessibleMode !== undefined) patch.xrAccessibleMode = args.xrAccessibleMode

      const updated = writeAppSettings(patch)
      return jsonText({ ok: true, settings: updated })
    },
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // SESSION CREATION & RECORDING CONTROL
  // ═══════════════════════════════════════════════════════════════════════════

  server.registerTool(
    'get_active_session',
    {
      title: 'Get Active Session & Live Participant State',
      description: 'Returns the currently controlled or active session plus live Participant Screen phase, countdown, repetition, and signalAlert.',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const controlledId = getControlledSessionId()
      const session = controlledId
        ? await prisma.session.findUnique({ where: { id: controlledId }, include: { gesture: true, config: true } })
        : await prisma.session.findFirst({
            where: { status: { in: ['running', 'paused', 'pending'] } },
            orderBy: { createdAt: 'desc' },
            include: { gesture: true, config: true },
          })
      if (!session) return jsonText({ active: false, session: null, participantState: null })
      return jsonText({
        active: true,
        controlledSessionId: controlledId,
        session: {
          id: session.id,
          status: session.status,
          participantId: session.participantId,
          participantName: session.participantName,
          gesture: { id: session.gesture.id, name: session.gesture.name, label: session.gesture.label },
          config: {
            name: session.config.name,
            preparationDuration: session.config.preparationDuration,
            actionDuration: session.config.actionDuration,
            restDuration: session.config.restDuration,
            repetitionCount: session.config.repetitionCount,
          },
          startedAt: session.startedAt,
          completedAt: session.completedAt,
          controllerUrl: `/admin/sessions/${session.id}`,
          participantUrl: `/session/${session.id}`,
        },
        participantState: getParticipantLiveState(session.id),
      })
    },
  )

  server.registerTool(
    'list_sessions',
    {
      title: 'List Recorded & Pending Sessions',
      description: 'Lists recent sessions with optional filtering by participantId or status.',
      inputSchema: {
        participantId: z.string().optional(),
        status: z.enum(['pending', 'running', 'paused', 'completed', 'aborted']).optional(),
        limit: z.number().int().min(1).max(100).optional().default(25),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ participantId, status, limit }) => {
      const sessions = await prisma.session.findMany({
        where: {
          ...(participantId ? { participantId } : {}),
          ...(status ? { status } : {}),
        },
        include: { gesture: true, config: true },
        orderBy: { createdAt: 'desc' },
        take: limit,
      })

      const ids = sessions.map((s) => s.id)
      const countMap = new Map<string, number>()
      if (ids.length > 0) {
        const rows = await prisma.$queryRaw<Array<{ sessionId: string; cnt: number }>>`
          SELECT "sessionId", COUNT(*)::int AS cnt
          FROM "EmgRecord"
          WHERE "sessionId" = ANY(${ids}::text[])
          GROUP BY "sessionId"
        `
        for (const r of rows) countMap.set(r.sessionId, Number(r.cnt))
      }

      return jsonText({
        count: sessions.length,
        sessions: sessions.map((s) => ({
          id: s.id,
          participantId: s.participantId,
          participantName: s.participantName,
          gestureName: s.gesture.name,
          gestureLabel: s.gesture.label,
          status: s.status,
          emgSamples: countMap.get(s.id) ?? 0,
          sessionTime: s.sessionTime,
          createdAt: s.createdAt,
        })),
      })
    },
  )

  server.registerTool(
    'create_session_batch',
    {
      title: 'Create New Recording Session Batch',
      description:
        'Creates one or more ordered gesture sessions for a participant using the active SessionConfig, and sets the first session as actively controlled so the Participant Screen auto-connects.',
      inputSchema: {
        participantId: z.string().min(1).describe('Mandatory participant identifier (e.g. P001).'),
        participantName: z.string().optional(),
        age: z.number().int().min(10).max(120),
        gender: z.enum(['L', 'P', 'M', 'F']).describe('L/M for Male, P/F for Female.'),
        dominantHand: z.enum(['Kanan', 'Kiri', 'Right', 'Left']),
        condition: z.string().optional(),
        sessionTime: z.enum(['PAGI', 'SORE']).optional(),
        gestureIds: z
          .array(z.string())
          .optional()
          .describe('Ordered list of Gesture IDs. Omit to include all 12 gestures in orderIndex order.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      let config = await prisma.sessionConfig.findFirst({ where: { isActive: true } })
      if (!config) {
        config = await prisma.sessionConfig.create({
          data: {
            name: 'Default',
            preparationDuration: 3,
            actionDuration: 5,
            restDuration: 3,
            repetitionCount: 10,
            isActive: true,
          },
        })
      }

      const allGestures = await prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } })
      const byId = new Map(allGestures.map((g) => [g.id, g]))
      const targetGestures =
        args.gestureIds && args.gestureIds.length > 0
          ? args.gestureIds.map((id) => byId.get(id)).filter((g): g is NonNullable<typeof g> => Boolean(g))
          : allGestures

      if (targetGestures.length === 0) {
        return errorResult('No matching gestures found for provided gestureIds')
      }

      const normGender = args.gender === 'M' ? 'L' : args.gender === 'F' ? 'P' : args.gender
      const normHand = args.dominantHand === 'Right' ? 'Kanan' : args.dominantHand === 'Left' ? 'Kiri' : args.dominantHand
      const currentWibHour = (new Date().getUTCHours() + 7) % 24
      const determinedSessionTime =
        args.sessionTime ?? (currentWibHour < (config.morningCutoffHour ?? 12) ? 'PAGI' : 'SORE')

      const baseNow = Date.now()
      const created = []
      for (let i = 0; i < targetGestures.length; i++) {
        const g = targetGestures[i]
        const s = await prisma.session.create({
          data: {
            configId: config.id,
            gestureId: g.id,
            participantId: args.participantId,
            participantName: args.participantName ?? null,
            age: args.age,
            gender: normGender,
            dominantHand: normHand,
            condition: args.condition ?? null,
            sessionTime: determinedSessionTime,
            createdAt: new Date(baseNow + i * 100),
          },
          include: { gesture: true },
        })
        created.push(s)
      }

      const first = created[0]
      setControlledSession(first.id)

      return jsonText({
        ok: true,
        totalCreated: created.length,
        firstSessionId: first.id,
        controllerUrl: `/admin/sessions/${first.id}`,
        participantUrl: `/session/${first.id}`,
        sessions: created.map((s, idx) => ({
          order: idx + 1,
          id: s.id,
          gestureId: s.gestureId,
          gestureName: s.gesture.name,
          gestureLabel: s.gesture.label,
          status: s.status,
        })),
      })
    },
  )

  server.registerTool(
    'control_session',
    {
      title: 'Control Recording Session (Start / Pause / Resume / Abort / Restart / Focus)',
      description:
        'Controls a session: start (pending->running), pause (running->paused), resume (paused->running), abort (stop recording), restart (clears ONLY this gesture samples and resets to pending/running — requires confirm=true), or focus (switches Researcher/Participant target to this gesture).',
      inputSchema: {
        sessionId: z.string().min(1),
        action: z.enum(['start', 'pause', 'resume', 'abort', 'restart', 'focus']),
        autoStart: z.boolean().optional().default(false).describe('For restart: immediately start recording again.'),
        confirm: z.boolean().optional().default(false).describe('Required (true) when action is "restart" because it clears existing samples for this gesture.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ sessionId, action, autoStart, confirm }) => {
      const existing = await prisma.session.findUnique({ where: { id: sessionId }, include: { gesture: true } })
      if (!existing) return errorResult(`Session ${sessionId} not found`)

      if (action === 'focus') {
        setControlledSession(existing.id)
        return jsonText({
          ok: true,
          action,
          sessionId: existing.id,
          status: existing.status,
          gestureLabel: existing.gesture.label,
        })
      }

      if (action === 'restart') {
        if (!confirm) {
          return errorResult('Restarting a session deletes existing EmgRecord rows for this gesture. Re-call with confirm: true after verifying with the user.')
        }
        await fetchBridgeJson('/session/end', { method: 'POST' }, 1500)
        await prisma.$transaction([
          prisma.emgRecord.deleteMany({ where: { sessionId } }),
          prisma.eventLog.deleteMany({ where: { sessionId } }),
        ])
        const nextStatus = autoStart ? 'running' : 'pending'
        const updated = await prisma.session.update({
          where: { id: sessionId },
          data: {
            status: nextStatus,
            startedAt: autoStart ? new Date() : null,
            completedAt: null,
          },
        })
        setControlledSession(updated.id)
        return jsonText({ ok: true, action, sessionId: updated.id, status: updated.status })
      }

      const statusMap: Record<'start' | 'pause' | 'resume' | 'abort', string> = {
        start: 'running',
        pause: 'paused',
        resume: 'running',
        abort: 'aborted',
      }
      const nextStatus = statusMap[action]
      const data: Record<string, unknown> = { status: nextStatus }
      if (nextStatus === 'running') {
        if (!existing.startedAt) data.startedAt = new Date()
        data.completedAt = null
      }
      if (nextStatus === 'aborted') {
        data.completedAt = new Date()
      }

      const updated = await prisma.session.update({
        where: { id: sessionId },
        data,
      })
      if (nextStatus === 'running' || nextStatus === 'paused') {
        setControlledSession(updated.id)
      }
      return jsonText({
        ok: true,
        action,
        sessionId: updated.id,
        status: updated.status,
        gestureLabel: existing.gesture.label,
      })
    },
  )

  server.registerTool(
    'cancel_session',
    {
      title: 'Cancel Unstarted/Running Session Batch',
      description:
        'Removes the target unstarted/running session (and remaining unstarted sessions in the same sequence batch) while strictly preserving completed gesture sessions. Destructive — requires confirm: true.',
      inputSchema: {
        sessionId: z.string().min(1),
        confirm: z.boolean().describe('Must be true to execute cancellation.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ sessionId, confirm }) => {
      if (!confirm) {
        return errorResult('cancel_session is destructive. Re-call with confirm: true after user confirmation.')
      }
      const session = await prisma.session.findUnique({ where: { id: sessionId } })
      if (!session) return errorResult(`Session ${sessionId} not found`)
      if (session.status === 'completed') {
        return errorResult('Completed sessions cannot be cancelled.')
      }

      await fetchBridgeJson('/session/end', { method: 'POST' }, 1500)
      const batchSessions = await prisma.session.findMany({
        where: {
          ...(session.participantId
            ? { participantId: session.participantId }
            : session.participantName
            ? { participantName: session.participantName }
            : { id: session.id }),
          createdAt: {
            gte: new Date(session.createdAt.getTime() - BATCH_WINDOW_MS),
            lte: new Date(session.createdAt.getTime() + BATCH_WINDOW_MS),
          },
        },
        select: { id: true, status: true },
      })

      const preservedCompleted = batchSessions.filter((s) => s.status === 'completed')
      const toRemoveIds = batchSessions
        .filter((s) => s.id === session.id || s.status === 'pending' || s.status === 'running' || s.status === 'paused')
        .map((s) => s.id)
      if (!toRemoveIds.includes(session.id)) toRemoveIds.push(session.id)

      await prisma.session.deleteMany({
        where: { id: { in: toRemoveIds }, status: { not: 'completed' } },
      })
      for (const rid of toRemoveIds) clearControlledSession(rid)

      return jsonText({
        ok: true,
        removedCount: toRemoveIds.length,
        preservedCompletedCount: preservedCompleted.length,
        removedIds: toRemoveIds,
      })
    },
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // AUDIT, SIGNAL INSPECTION, MERGE & PHYSIONET READINESS
  // ═══════════════════════════════════════════════════════════════════════════

  server.registerTool(
    'audit_participant',
    {
      title: 'Audit Participant Completeness & Signal Quality',
      description:
        'Audits all 12 gestures for a participantId, participantName, or sessionId — including sample rate, active completeness %, ACTION vs REST RMS ratio, and POSSIBLY_REST / SENSOR_CONTACT warnings.',
      inputSchema: {
        queryId: z.string().min(1).describe('Participant ID, participant name, or session ID.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ queryId }) => {
      const audit = await buildParticipantAudit(queryId)
      if (!audit) return errorResult(`No sessions found for "${queryId}"`)
      return jsonText(audit)
    },
  )

  server.registerTool(
    'get_session_signal_summary',
    {
      title: 'Get Recorded Session Signal & Window Summary',
      description:
        'Summarizes a recorded session: sample count, duration, gaps, per-channel min/mean/max/RMS, and per-window ACTION vs REST quality flags.',
      inputSchema: {
        sessionId: z.string().min(1),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ sessionId }) => {
      const [session, segRows] = await Promise.all([
        prisma.session.findUnique({
          where: { id: sessionId },
          include: { gesture: true, config: true },
        }),
        prisma.$queryRaw<
          Array<{
            phase: 'PREPARATION' | 'ACTION' | 'REST'
            start_ms: number
            end_ms: number
            sample_count: number
            avg_rms: number | null
            clipped_count: number
            flat_count: number
          }>
        >`
          WITH ordered AS (
            SELECT
              "sampleIndex",
              "elapsedMs",
              phase,
              SQRT(GREATEST(0.0, p1, p2, p3, p4, p5, p6)) AS peak_rms,
              (
                r1 >= 4090 OR (r1 > 0 AND r1 <= 5) OR
                r2 >= 4090 OR (r2 > 0 AND r2 <= 5) OR
                r3 >= 4090 OR (r3 > 0 AND r3 <= 5) OR
                r4 >= 4090 OR (r4 > 0 AND r4 <= 5) OR
                r5 >= 4090 OR (r5 > 0 AND r5 <= 5) OR
                r6 >= 4090 OR (r6 > 0 AND r6 <= 5)
              ) AS is_clipped,
              (GREATEST(p1, p2, p3, p4, p5, p6) < 4.0) AS is_flat,
              CASE WHEN LAG(phase) OVER (ORDER BY "sampleIndex") IS DISTINCT FROM phase THEN 1 ELSE 0 END AS is_new
            FROM "EmgRecord"
            WHERE "sessionId" = ${sessionId}
          ),
          grouped AS (
            SELECT "elapsedMs", phase, peak_rms, is_clipped, is_flat, SUM(is_new) OVER (ORDER BY "sampleIndex") AS grp
            FROM ordered
          )
          SELECT
            phase,
            MIN("elapsedMs")::int AS start_ms,
            MAX("elapsedMs")::int AS end_ms,
            COUNT(*)::int AS sample_count,
            AVG(peak_rms)::double precision AS avg_rms,
            COUNT(*) FILTER (WHERE is_clipped)::int AS clipped_count,
            COUNT(*) FILTER (WHERE is_flat)::int AS flat_count
          FROM grouped
          GROUP BY grp, phase
          ORDER BY start_ms ASC
        `,
      ])

      if (!session) return errorResult(`Session ${sessionId} not found`)

      const restSegs = segRows.filter((s) => s.phase === 'REST' && s.sample_count >= 50 && s.avg_rms !== null)
      const restWeight = restSegs.reduce((a, b) => a + b.sample_count, 0)
      const restBaselineRms =
        restWeight > 0
          ? Math.round((restSegs.reduce((a, b) => a + (b.avg_rms ?? 0) * b.sample_count, 0) / restWeight) * 10) / 10
          : null

      const windows = segRows
        .filter((s) => s.end_ms - s.start_ms >= 200)
        .map((seg) => {
          const avgRms = seg.avg_rms !== null ? Math.round(seg.avg_rms * 10) / 10 : null
          const clippedPct = seg.sample_count > 0 ? Math.round((seg.clipped_count / seg.sample_count) * 1000) / 10 : 0
          const flatPct = seg.sample_count > 0 ? Math.round((seg.flat_count / seg.sample_count) * 1000) / 10 : 0
          const ev =
            seg.phase === 'ACTION'
              ? evaluateRecordedActionQuality({
                  actionSamples: seg.sample_count,
                  actionAvgRms: avgRms,
                  restAvgRms: restBaselineRms,
                  clippedPct,
                  flatPct,
                })
              : { warning: 'NONE' as const, ratio: null }
          return {
            phase: seg.phase,
            startMs: seg.start_ms,
            endMs: seg.end_ms,
            sampleCount: seg.sample_count,
            avgRms,
            clippedPct,
            warning: ev.warning,
            actionRestRatio: ev.ratio,
          }
        })

      return jsonText({
        sessionId: session.id,
        status: session.status,
        participantId: session.participantId,
        gestureName: session.gesture.name,
        gestureLabel: session.gesture.label,
        totalSamples: segRows.reduce((a, b) => a + b.sample_count, 0),
        restBaselineRms,
        flaggedActionWindows: windows.filter((w) => w.phase === 'ACTION' && w.warning !== 'NONE').length,
        windows,
      })
    },
  )

  server.registerTool(
    'preview_physionet_export',
    {
      title: 'Preview PhysioNet / GRABMyo Dataset Readiness',
      description: 'Summarizes participants and completed sessions eligible for PhysioNet WFDB Format-16 export.',
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const completed = await prisma.session.findMany({
        where: { status: 'completed' },
        select: { id: true, participantId: true, participantName: true, gestureId: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      })
      const participants = new Set(completed.map((s) => s.participantId || s.participantName || s.id))
      return jsonText({
        completedSessions: completed.length,
        uniqueParticipants: participants.size,
        exportPageUrl: '/admin/dataset',
        apiEndpoint: '/api/dataset/export?preview=1',
      })
    },
  )

  server.registerTool(
    'merge_participants',
    {
      title: 'Merge Two Participant IDs',
      description:
        'Moves all sessions from sourceParticipantId into targetParticipantId. Supports dryRun=true preview; actual merge requires confirm=true.',
      inputSchema: {
        sourceParticipantId: z.string().min(1),
        targetParticipantId: z.string().min(1),
        dryRun: z.boolean().optional().default(true),
        confirm: z.boolean().optional().default(false),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ sourceParticipantId, targetParticipantId, dryRun, confirm }) => {
      if (sourceParticipantId === targetParticipantId) {
        return errorResult('sourceParticipantId and targetParticipantId must differ')
      }
      const [sourceCount, targetCount] = await Promise.all([
        prisma.session.count({ where: { participantId: sourceParticipantId } }),
        prisma.session.count({ where: { participantId: targetParticipantId } }),
      ])
      if (sourceCount === 0) return errorResult(`No sessions found for source participant "${sourceParticipantId}"`)

      if (dryRun || !confirm) {
        return jsonText({
          dryRun: true,
          sourceParticipantId,
          targetParticipantId,
          sessionsToMove: sourceCount,
          existingTargetSessions: targetCount,
          hint: 'Re-call with dryRun: false and confirm: true after user approval to execute merge.',
        })
      }

      const res = await prisma.session.updateMany({
        where: { participantId: sourceParticipantId },
        data: { participantId: targetParticipantId },
      })
      return jsonText({
        ok: true,
        mergedSessions: res.count,
        sourceParticipantId,
        targetParticipantId,
      })
    },
  )

  server.registerTool(
    'read_documentation',
    {
      title: 'Read Multilingual System Documentation',
      description: 'Reads the built-in User Manual or Software Description in English (en), Bahasa Malaysia (ms), or Bahasa Indonesia (id).',
      inputSchema: {
        doc: z.enum(['manual', 'software']).default('manual'),
        lang: z.enum(['en', 'ms', 'id']).default('en'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ doc, lang }) => {
      const filename = DOC_FILES[doc][lang]
      const filePath = path.join(process.cwd(), 'docs', filename)
      if (!fs.existsSync(filePath)) return errorResult(`Document not found: ${filename}`)
      const content = fs.readFileSync(filePath, 'utf-8')
      return { content: [{ type: 'text' as const, text: content }] }
    },
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // MCP RESOURCES (Read-Only URIs)
  // ═══════════════════════════════════════════════════════════════════════════

  server.registerResource(
    'live-status',
    'semg://status/live',
    {
      title: 'Live sEMG System Status',
      description: 'Real-time bridge status, channel RMS/clipping health, active session, and participant screen telemetry.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(await buildLiveStatusSnapshot(), null, 2) }],
    }),
  )

  server.registerResource(
    'gestures',
    'semg://gestures',
    {
      title: '12 Canonical Finger-Palm Gestures',
      description: 'Registered gestures in orderIndex order with multilingual labels.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const gestures = await prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } })
      return {
        contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify({ gestures, labels: readGestureLabels() }, null, 2) }],
      }
    },
  )

  server.registerResource(
    'configs',
    'semg://configs',
    {
      title: 'Protocol Timing Configurations',
      description: 'Saved and active preparation/action/rest/repetition configurations.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const configs = await prisma.sessionConfig.findMany({ orderBy: { createdAt: 'asc' } })
      return {
        contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(configs, null, 2) }],
      }
    },
  )

  server.registerResource(
    'settings',
    'semg://settings',
    {
      title: 'App Settings (Language, Theme, Signal Guard, XR Mode)',
      description: 'Current persisted settings from settings.json.',
      mimeType: 'application/json',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(readAppSettings(), null, 2) }],
    }),
  )

  server.registerResource(
    'docs',
    new ResourceTemplate('semg://docs/{lang}/{doc}', {
      list: async () => ({
        resources: (['en', 'ms', 'id'] as const).flatMap((lang) =>
          (['manual', 'software'] as const).map((doc) => ({
            uri: `semg://docs/${lang}/${doc}`,
            name: `${doc}-${lang}`,
            title: `${doc === 'manual' ? 'User Manual' : 'Software Description'} (${lang.toUpperCase()})`,
            mimeType: 'text/markdown',
          })),
        ),
      }),
    }),
    {
      title: 'Trilingual System Documentation',
      description: 'Read manual or software architecture docs in en, ms, or id.',
      mimeType: 'text/markdown',
    },
    async (uri, vars) => {
      const lang = vars.lang === 'ms' || vars.lang === 'id' ? vars.lang : 'en'
      const doc = vars.doc === 'software' ? 'software' : 'manual'
      const filePath = path.join(process.cwd(), 'docs', DOC_FILES[doc][lang])
      const text = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : 'Document not found.'
      return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text }] }
    },
  )

  // ═══════════════════════════════════════════════════════════════════════════
  // MCP PROMPTS (Reusable Guided Workflows)
  // ═══════════════════════════════════════════════════════════════════════════

  server.registerPrompt(
    'preflight_recording_check',
    {
      title: 'Pre-Recording Hardware & Protocol Preflight',
      description: 'Guides the LLM through verifying bridge, 1000 Hz sample rate, electrode contact, active config, and Action Signal Guard before starting a participant recording.',
    },
    async () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              'Run a pre-recording preflight check on the sEMG Acquisition System:\n' +
              '1. Call get_hardware_status and verify bridgeOnline=true, isStreaming=true, sampleRateHz is ~1000 Hz (USB) or ~100 Hz (BLE), crcErrors=0, droppedSamples=0, and no enabled channels are clipped or flatlined.\n' +
              '2. Call list_configs and confirm which protocol config is active (prep/action/rest seconds and reps).\n' +
              '3. Call get_app_settings and confirm actionSignalGuard=true.\n' +
              '4. Summarize PASS/WARN/FAIL status and any action needed before starting.',
          },
        },
      ],
    }),
  )

  server.registerPrompt(
    'audit_participant_quality',
    {
      title: 'Audit Participant Recording Quality & Retake Plan',
      description: 'Audits all 12 gestures for a participant and identifies any missing, low-completeness, clipped, or ACTION≈REST recordings to retake.',
      argsSchema: {
        participantId: z.string().describe('Participant ID to audit (e.g., P001).'),
      },
    },
    async ({ participantId }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              `Audit participant "${participantId}" using audit_participant.\n` +
              '1. Report overall progress (completed good gestures out of 12).\n' +
              '2. Highlight any gesture flagged with POSSIBLY_REST (ACTION RMS < 1.25× REST baseline), SENSOR_CONTACT (clipping/flatline), or completeness < 75%.\n' +
              '3. For any flagged gesture, call get_session_signal_summary to identify which specific repetitions failed.\n' +
              '4. Provide a concise ordered retake list.',
          },
        },
      ],
    }),
  )

  return server
}
