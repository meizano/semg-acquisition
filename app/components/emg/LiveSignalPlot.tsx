'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Activity, AlertTriangle, Pause, Play, Radio, WifiOff, ChevronDown, ChevronUp } from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import type { SignalAlertType } from '@/app/lib/signal-quality'

export const EMG_CHANNEL_COLORS = [
  '#38bdf8', // CH1 (A0) sky
  '#fb923c', // CH2 (A1) orange
  '#34d399', // CH3 (A2) emerald
  '#c084fc', // CH4 (A3) purple
  '#fb7185', // CH5 (A4) rose
  '#2dd4bf', // CH6 (A5) teal
] as const

export interface LiveChannelStat {
  ch: number
  pin: string
  enabled?: boolean
  min: number
  mean: number
  max: number
  rms: number
  active: boolean
  clipped: boolean
}

export interface LiveTelemetry {
  ok: boolean
  bridgeOnline: boolean
  serialConnected: boolean
  isStreaming: boolean
  transport?: 'usb' | 'ble' | 'sim' | 'disconnected'
  channels?: string
  enabledChannels?: number[]
  expectedSampleRateHz?: number
  lastSampleAgoSec: number | null
  sampleRateHz: number | null
  droppedSamples: number
  sessionDroppedSamples: number
  framesOk: number
  crcErrors: number
  port: string
  baudrate: number
  sessionId: string | null
  currentPhase: string | null
  channelStats: LiveChannelStat[]
}

interface LiveApiResponse {
  ok: boolean
  serialConnected: boolean
  isStreaming: boolean
  transport?: 'usb' | 'ble' | 'sim' | 'disconnected'
  channels?: string
  enabledChannels?: number[]
  expectedSampleRateHz?: number
  lastSampleAgoSec: number | null
  sampleRateHz: number | null
  droppedSamples: number
  sessionDroppedSamples: number
  framesOk: number
  crcErrors: number
  port: string
  baudrate: number
  sessionId: string | null
  currentPhase: string | null
  sampleRateLiveHz: number
  latestIdx: number
  channelStats: LiveChannelStat[]
  points: number[][] // [idx, r1..r6, a1..a6]
}

interface LiveSignalPlotProps {
  mode?: 'full' | 'compact' | 'sidebar'
  defaultView?: 'amp' | 'raw'
  defaultWindowSec?: 5 | 10
  title?: string
  collapsible?: boolean
  defaultCollapsed?: boolean
  onTelemetry?: (t: LiveTelemetry) => void
  alertLevel?: SignalAlertType
  alertBadgeText?: string | null
  className?: string
}

const LIVE_HZ = 100
const MAX_POINTS = 1000 // 10 s @ 100 Hz
const PAD_L = 56
const AXIS_H = 22

export default function LiveSignalPlot({
  mode = 'full',
  defaultView = 'amp',
  defaultWindowSec = 5,
  title,
  collapsible = false,
  defaultCollapsed = false,
  onTelemetry,
  alertLevel = 'NONE',
  alertBadgeText = null,
  className = '',
}: LiveSignalPlotProps) {
  const { t } = useI18n()
  const tRef = useRef(t)
  useEffect(() => { tRef.current = t }, [t])
  const [viewMode, setViewMode] = useState<'amp' | 'raw'>(defaultView)
  const [windowSec, setWindowSec] = useState<5 | 10>(defaultWindowSec)
  const [selectedChannels, setSelectedChannels] = useState<boolean[]>([true, true, true, true, true, true])
  const [paused, setPaused] = useState(false)
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const chartDescId = useId()
  const [telemetry, setTelemetry] = useState<LiveTelemetry>({
    ok: false,
    bridgeOnline: false,
    serialConnected: false,
    isStreaming: false,
    lastSampleAgoSec: null,
    sampleRateHz: null,
    droppedSamples: 0,
    sessionDroppedSamples: 0,
    framesOk: 0,
    crcErrors: 0,
    port: '-',
    baudrate: 2000000,
    sessionId: null,
    currentPhase: null,
    channelStats: [],
  })

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pausedRef = useRef(paused)
  const viewModeRef = useRef(viewMode)
  const windowSecRef = useRef(windowSec)
  const selectedRef = useRef(selectedChannels)
  const onTelemetryRef = useRef(onTelemetry)

  // Ring buffers stored in refs so 60fps drawing causes 0 React re-renders
  const rawRingRef = useRef<Float32Array[]>(Array.from({ length: 6 }, () => new Float32Array(MAX_POINTS).fill(NaN)))
  const ampRingRef = useRef<Float32Array[]>(Array.from({ length: 6 }, () => new Float32Array(MAX_POINTS).fill(NaN)))
  const writePosRef = useRef(0)
  const lastIdxRef = useRef(0)
  const hasDataRef = useRef(false)
  const streamingRef = useRef(false)

  useEffect(() => { pausedRef.current = paused }, [paused])
  useEffect(() => { viewModeRef.current = viewMode }, [viewMode])
  useEffect(() => { windowSecRef.current = windowSec }, [windowSec])
  useEffect(() => { selectedRef.current = selectedChannels }, [selectedChannels])
  useEffect(() => { onTelemetryRef.current = onTelemetry }, [onTelemetry])

  // Poll bridge GET /live at ~12 Hz (every 80ms)
  useEffect(() => {
    let alive = true
    let inFlight = false
    let lastUiUpdate = 0
    const bridgeBase =
      typeof window !== 'undefined'
        ? `http://${window.location.hostname}:8000`
        : 'http://127.0.0.1:8000'

    const poll = async () => {
      if (!alive || inFlight) return
      inFlight = true
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 1500)
      try {
        const since = lastIdxRef.current
        const limit = since > 0 ? 250 : windowSecRef.current * LIVE_HZ
        const res = await fetch(`${bridgeBase}/live?since=${since}&limit=${limit}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        clearTimeout(timeout)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as LiveApiResponse

        if (!alive) return

        // Handle bridge restart (idx reset)
        if (data.latestIdx < lastIdxRef.current) {
          lastIdxRef.current = 0
        }

        if (!pausedRef.current && Array.isArray(data.points) && data.points.length > 0) {
          const rawRing = rawRingRef.current
          const ampRing = ampRingRef.current
          let pos = writePosRef.current
          for (const pt of data.points) {
            if (pt.length < 13) continue
            for (let c = 0; c < 6; c++) {
              rawRing[c][pos] = pt[1 + c]
              ampRing[c][pos] = pt[7 + c]
            }
            pos = (pos + 1) % MAX_POINTS
            lastIdxRef.current = pt[0]
          }
          writePosRef.current = pos
          hasDataRef.current = true
        } else if (data.latestIdx > lastIdxRef.current) {
          lastIdxRef.current = data.latestIdx
        }

        streamingRef.current = !!data.isStreaming

        const now = performance.now()
        if (now - lastUiUpdate >= 350) {
          lastUiUpdate = now
          const nextTel: LiveTelemetry = {
            ok: !!data.ok,
            bridgeOnline: true,
            serialConnected: !!data.serialConnected,
            isStreaming: !!data.isStreaming,
            transport: data.transport ?? 'disconnected',
            channels: data.channels ?? 'all',
            enabledChannels: data.enabledChannels ?? [1, 2, 3, 4, 5, 6],
            expectedSampleRateHz: data.expectedSampleRateHz ?? 1000,
            lastSampleAgoSec: data.lastSampleAgoSec,
            sampleRateHz: data.sampleRateHz,
            droppedSamples: data.droppedSamples ?? 0,
            sessionDroppedSamples: data.sessionDroppedSamples ?? 0,
            framesOk: data.framesOk ?? 0,
            crcErrors: data.crcErrors ?? 0,
            port: data.port ?? '-',
            baudrate: data.baudrate ?? 2000000,
            sessionId: data.sessionId ?? null,
            currentPhase: data.currentPhase ?? null,
            channelStats: data.channelStats ?? [],
          }
          setTelemetry(nextTel)
          onTelemetryRef.current?.(nextTel)
        }
      } catch {
        clearTimeout(timeout)
        streamingRef.current = false
        const now = performance.now()
        if (alive && now - lastUiUpdate >= 800) {
          lastUiUpdate = now
          const offlineTel: LiveTelemetry = {
            ok: false,
            bridgeOnline: false,
            serialConnected: false,
            isStreaming: false,
            lastSampleAgoSec: null,
            sampleRateHz: null,
            droppedSamples: 0,
            sessionDroppedSamples: 0,
            framesOk: 0,
            crcErrors: 0,
            port: '-',
            baudrate: 2000000,
            sessionId: null,
            currentPhase: null,
            channelStats: [],
          }
          setTelemetry(offlineTel)
          onTelemetryRef.current?.(offlineTel)
        }
      } finally {
        inFlight = false
      }
    }

    poll()
    const pollMs = mode === 'full' ? 80 : 160
    const timer = setInterval(poll, pollMs)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [mode])

  // Throttled canvas rendering loop with ResizeObserver (zero forced layout reflows!)
  useEffect(() => {
    if (collapsed) return
    let rafId = 0
    let lastDrawTs = 0
    const minFrameMs = mode === 'sidebar' ? 66 : mode === 'compact' ? 50 : 33 // ~15 / 20 / 30 fps
    const size = { W: 0, H: 0 }

    const cvEl = canvasRef.current
    if (cvEl) {
      size.W = cvEl.clientWidth
      size.H = cvEl.clientHeight
    }
    const ro =
      typeof ResizeObserver !== 'undefined' && cvEl
        ? new ResizeObserver((entries) => {
            const entry = entries[0]
            if (entry) {
              size.W = entry.contentRect.width
              size.H = entry.contentRect.height
            }
          })
        : null
    if (ro && cvEl) ro.observe(cvEl)

    const draw = (ts: number) => {
      rafId = requestAnimationFrame(draw)
      if (ts - lastDrawTs < minFrameMs) return
      lastDrawTs = ts

      const cv = canvasRef.current
      if (cv) {
        const ctx = cv.getContext('2d')
        if (ctx) {
          const dpr = mode === 'sidebar' ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
          const W = size.W || cv.clientWidth
          const H = size.H || cv.clientHeight
          if (W > 0 && H > 0) {
            const targetW = Math.round(W * dpr)
            const targetH = Math.round(H * dpr)
            if (cv.width !== targetW || cv.height !== targetH) {
              cv.width = targetW
              cv.height = targetH
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
            ctx.clearRect(0, 0, W, H)

            const shown: number[] = []
            const sel = selectedRef.current
            for (let c = 0; c < 6; c++) if (sel[c]) shown.push(c)

            const nShow = shown.length
            const plotH = Math.max(40, H - AXIS_H)
            const laneH = nShow > 0 ? plotH / nShow : plotH
            const useRaw = viewModeRef.current === 'raw'
            const winSec = windowSecRef.current
            const nPts = winSec * LIVE_HZ
            const pos = writePosRef.current
            const ring = useRaw ? rawRingRef.current : ampRingRef.current

            // Vertical 1-second grid lines
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)'
            ctx.lineWidth = 1
            for (let s = -winSec; s <= 0; s++) {
              const x = PAD_L + ((W - PAD_L) * (s + winSec)) / winSec
              ctx.beginPath()
              ctx.moveTo(Math.round(x) + 0.5, 0)
              ctx.lineTo(Math.round(x) + 0.5, plotH)
              ctx.stroke()
            }

            ctx.font = mode === 'compact' ? '10px ui-monospace, monospace' : '11px ui-monospace, monospace'

            for (let k = 0; k < nShow; k++) {
              const c = shown[k]
              const y0 = k * laneH
              const data = ring[c]

              let lo = Infinity
              let hi = -Infinity
              const startIdx = (pos - nPts + MAX_POINTS) % MAX_POINTS
              for (let i = 0; i < nPts; i++) {
                const v = data[(startIdx + i) % MAX_POINTS]
                if (Number.isFinite(v)) {
                  if (v < lo) lo = v
                  if (v > hi) hi = v
                }
              }

              if (!Number.isFinite(lo)) {
                lo = 0
                hi = useRaw ? 4095 : 50
              } else if (!useRaw) {
                lo = 0
                if (hi < 25) hi = 25
              } else {
                const span = Math.max(40, hi - lo)
                const mid = (hi + lo) / 2
                lo = Math.max(0, mid - span * 0.6)
                hi = Math.min(4095, mid + span * 0.6)
              }
              if (hi - lo < 1) hi = lo + 1

              // Lane divider
              ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)'
              ctx.lineWidth = 1
              ctx.beginPath()
              ctx.moveTo(PAD_L, Math.round(y0 + laneH) - 0.5)
              ctx.lineTo(W, Math.round(y0 + laneH) - 0.5)
              ctx.stroke()

              // Channel label & scale
              ctx.fillStyle = EMG_CHANNEL_COLORS[c]
              ctx.fillText(`CH${c + 1}`, 6, y0 + (mode === 'compact' ? 12 : 14))
              if (mode === 'full' || laneH >= 34) {
                ctx.fillStyle = 'rgba(148, 163, 184, 0.7)'
                ctx.fillText(String(Math.round(hi)), 6, y0 + (mode === 'compact' ? 23 : 27))
                if (laneH >= 44) {
                  ctx.fillText(String(Math.round(lo)), 6, y0 + laneH - 5)
                }
              }

              // Waveform trace
              ctx.strokeStyle = EMG_CHANNEL_COLORS[c]
              ctx.lineWidth = mode === 'compact' ? 1.3 : 1.6
              ctx.beginPath()
              let started = false
              for (let i = 0; i < nPts; i++) {
                const v = data[(startIdx + i) % MAX_POINTS]
                if (!Number.isFinite(v)) {
                  started = false
                  continue
                }
                const x = PAD_L + ((W - PAD_L - 4) * i) / (nPts - 1)
                const padY = mode === 'compact' ? 3 : 6
                const y = y0 + padY + (laneH - padY * 2) * (1 - (v - lo) / (hi - lo))
                if (!started) {
                  ctx.moveTo(x, y)
                  started = true
                } else {
                  ctx.lineTo(x, y)
                }
              }
              ctx.stroke()
            }

            // Time axis
            const axisY = plotH + 0.5
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(PAD_L, axisY)
            ctx.lineTo(W, axisY)
            ctx.stroke()

            ctx.fillStyle = 'rgba(148, 163, 184, 0.85)'
            ctx.textAlign = 'center'
            const stepSec = winSec === 10 ? 2 : 1
            for (let s = -winSec; s <= 0; s += stepSec) {
              const x = PAD_L + ((W - PAD_L - 4) * (s + winSec)) / winSec
              ctx.beginPath()
              ctx.moveTo(x, axisY)
              ctx.lineTo(x, axisY + 4)
              ctx.stroke()
              const label = s === 0 ? tRef.current('live.now') : `${s}s`
              ctx.fillText(label, Math.min(Math.max(x, PAD_L + 16), W - 26), axisY + 15)
            }
            ctx.textAlign = 'left'

            // Empty / offline overlay message
            if (!hasDataRef.current || !nShow) {
              ctx.fillStyle = 'rgba(148, 163, 184, 0.85)'
              ctx.font = '13px system-ui, sans-serif'
              const msg = !nShow
                ? tRef.current('live.selectChannelHint')
                : streamingRef.current
                ? tRef.current('live.waitingBuffer')
                : tRef.current('live.noDataHint')
              ctx.fillText(msg, PAD_L + 16, plotH / 2)
            }
          }
        }
      }
    }

    rafId = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(rafId)
      ro?.disconnect()
    }
  }, [collapsed, mode])

  const toggleChannel = (idx: number) => {
    setSelectedChannels((prev) => prev.map((v, i) => (i === idx ? !v : v)))
  }

  const selectAllChannels = () => setSelectedChannels([true, true, true, true, true, true])
  const selectActiveChannels = () => {
    if (telemetry.channelStats.length !== 6) return
    const next = telemetry.channelStats.map((s) => s.active)
    if (next.some(Boolean)) setSelectedChannels(next)
  }

  const activeCount = telemetry.channelStats.filter((c) => c.active).length
  const hasCriticalAlert = alertLevel === 'NO_DATA' || alertLevel === 'SENSOR_CONTACT'
  const hasRestAlert = alertLevel === 'POSSIBLY_REST'

  return (
    <div
      className={`emg-plot-surface rounded-2xl border overflow-hidden transition-colors duration-200 ${
        hasCriticalAlert
          ? 'border-rose-500 ring-2 ring-rose-500/45 bg-slate-950/85'
          : hasRestAlert
          ? 'border-amber-400 ring-2 ring-amber-400/45 bg-slate-950/85'
          : telemetry.isStreaming
          ? 'border-emerald-500/30 bg-slate-950/75'
          : 'border-rose-500/40 bg-slate-950/80'
      } ${className}`}
    >
      {/* Header bar */}
      <div className="px-3.5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-black/30">
        <div className="flex items-center gap-2 min-w-0">
          {telemetry.isStreaming ? (
            <Radio className="w-4 h-4 text-emerald-400 animate-pulse shrink-0" />
          ) : (
            <WifiOff className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span className="text-xs font-extrabold uppercase tracking-wider text-white truncate">
            {title || t('live.defaultTitle')}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono border ${
              telemetry.isStreaming
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : telemetry.bridgeOnline
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
            }`}
          >
            {telemetry.isStreaming
              ? t('live.activeRate', { rate: telemetry.sampleRateHz ?? 1000, active: activeCount })
              : telemetry.bridgeOnline
              ? t('live.noSignal')
              : t('live.bridgeOffline')}
          </span>
          {(hasCriticalAlert || hasRestAlert) && alertBadgeText && (
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black border flex items-center gap-1 animate-pulse ${
                hasCriticalAlert
                  ? 'bg-rose-500/25 text-rose-200 border-rose-400/60'
                  : 'bg-amber-500/25 text-amber-200 border-amber-400/60'
              }`}
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>{alertBadgeText}</span>
            </span>
          )}
        </div>

        {/* Controls */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="inline-flex rounded-lg bg-black/50 p-0.5 border border-white/10 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setViewMode('amp')}
              className={`px-2 py-0.5 rounded-md transition-colors ${
                viewMode === 'amp' ? 'bg-teal-500/30 text-teal-200' : 'text-white/60 hover:text-white'
              }`}
            >
              {t('live.rms')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`px-2 py-0.5 rounded-md transition-colors ${
                viewMode === 'raw' ? 'bg-teal-500/30 text-teal-200' : 'text-white/60 hover:text-white'
              }`}
            >
              {t('live.rawAdc')}
            </button>
          </div>

          {mode === 'full' && (
            <div className="inline-flex rounded-lg bg-black/50 p-0.5 border border-white/10 text-[11px] font-bold">
              {([5, 10] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setWindowSec(sec)}
                  className={`px-2 py-0.5 rounded-md transition-colors ${
                    windowSec === sec ? 'bg-cyan-500/30 text-cyan-200' : 'text-white/60 hover:text-white'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className={`px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 transition-colors ${
              paused
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-black/40 border-white/10 text-white/75 hover:text-white'
            }`}
            title={paused ? t('live.resume') : t('live.pause')}
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
            {mode === 'full' && <span>{paused ? t('live.resume') : t('live.pause')}</span>}
          </button>

          {collapsible && (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="px-2 py-1 rounded-lg border border-white/10 bg-black/40 text-white/70 hover:text-white text-[11px] font-bold flex items-center gap-1"
              aria-expanded={!collapsed}
              title={collapsed ? 'Tampilkan grafik sinyal' : 'Sembunyikan grafik sinyal'}
            >
              {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Channel selector strip (full mode) */}
      {!collapsed && mode === 'full' && (
        <div className="px-3.5 py-2 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-black/20 text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[0, 1, 2, 3, 4, 5].map((c) => {
              const stat = telemetry.channelStats[c]
              const on = selectedChannels[c]
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleChannel(c)}
                  className={`px-2 py-0.5 rounded-md border font-mono font-bold flex items-center gap-1.5 transition-all ${
                    on
                      ? 'bg-white/10 border-white/25 text-white'
                      : 'bg-transparent border-white/10 text-white/35'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ background: on ? EMG_CHANNEL_COLORS[c] : 'rgba(148,163,184,0.3)' }}
                  />
                  CH{c + 1} (A{c})
                  {stat && (
                    <span className="text-[10px] text-white/60">
                      {viewMode === 'raw' ? Math.round(stat.mean) : stat.rms.toFixed(1)}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={selectAllChannels}
              className="px-2 py-0.5 rounded border border-white/10 text-white/70 hover:text-white hover:bg-white/10 font-bold"
            >
              {t('live.all')}
            </button>
            <button
              type="button"
              onClick={selectActiveChannels}
              className="px-2 py-0.5 rounded border border-white/10 text-white/70 hover:text-white hover:bg-white/10 font-bold"
            >
              {t('live.activeOnly')}
            </button>
          </div>
        </div>
      )}

      {/* Canvas area + accessible text alternative for screen readers & XR */}
      {!collapsed && (
        <div className="p-2">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={t('a11y.liveChartLabel', {
              status: telemetry.isStreaming ? `${telemetry.sampleRateHz ?? 1000} Hz` : t('live.noSignal'),
              active: String(activeCount),
            })}
            aria-describedby={chartDescId}
            className="w-full block rounded-lg"
            style={{ height: mode === 'full' ? 420 : mode === 'sidebar' ? 270 : 176 }}
          />
          <p id={chartDescId} className="visually-hidden">
            {telemetry.channelStats.length === 6
              ? telemetry.channelStats
                  .map((st) => `CH${st.ch} ${st.pin}: RMS ${st.rms.toFixed(1)}, ${st.clipped ? 'clipped' : st.active ? 'active' : 'flat'}`)
                  .join('; ')
              : t('live.noDataHint')}
          </p>
        </div>
      )}

      {/* Compact / Sidebar live channel meter strip */}
      {!collapsed && (mode === 'compact' || mode === 'sidebar') && telemetry.channelStats.length === 6 && (
        <div
          className={`px-2.5 pb-2.5 grid gap-1.5 ${
            mode === 'sidebar' ? 'grid-cols-2' : 'grid-cols-3 sm:grid-cols-6'
          }`}
        >
          {telemetry.channelStats.map((st, idx) => (
            <div
              key={st.ch}
              className="px-2 py-1 rounded-lg bg-black/40 border border-white/10 flex items-center justify-between text-[10px] font-mono"
            >
              <span className="font-bold flex items-center gap-1" style={{ color: EMG_CHANNEL_COLORS[idx] }}>
                <Activity className="w-2.5 h-2.5" />
                A{idx}
              </span>
              <span className={st.clipped ? 'text-rose-400 font-black' : st.active ? 'text-emerald-300 font-bold' : 'text-white/40'}>
                {viewMode === 'raw' ? Math.round(st.mean) : st.rms.toFixed(0)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
