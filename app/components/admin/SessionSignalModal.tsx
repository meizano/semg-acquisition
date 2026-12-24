'use client'

import { useEffect, useId, useRef, useState, useCallback } from 'react'
import {
  Activity,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Loader2,
  Layers,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react'
import { EMG_CHANNEL_COLORS } from '@/app/components/emg/LiveSignalPlot'
import type { SignalAlertType } from '@/app/lib/signal-quality'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import { useI18n } from '@/app/components/i18n/I18nProvider'

interface SignalPoint {
  tMs: number
  phase: 'PREPARATION' | 'ACTION' | 'REST'
  isTransition: boolean
  rMin: number[]
  rAvg: number[]
  rMax: number[]
  pMin: number[]
  pAvg: number[]
  pMax: number[]
}

interface PhaseSegment {
  phase: 'PREPARATION' | 'ACTION' | 'REST'
  startMs: number
  endMs: number
  sampleCount: number
  avgRms?: number | null
  clippedPct?: number
  warning?: SignalAlertType
  ratio?: number | null
}

interface ChannelSummary {
  ch: number
  pin: string
  rawMin: number
  rawMean: number
  rawMax: number
  procMean: number
  procMax: number
}

interface SessionSignalResponse {
  session: {
    id: string
    status: string
    participantId: string | null
    participantName: string | null
    gesture: { name: string; label: string; orderIndex: number }
    config: {
      preparationDuration: number
      actionDuration: number
      restDuration: number
      repetitionCount: number
    }
  }
  summary: {
    totalSamples: number
    missingSamples: number
    msMin: number
    msMax: number
    durationMs: number
    estimatedRateHz: number
    restBaselineRms?: number | null
    flaggedActionSegments?: number
    phaseCounts: {
      PREPARATION: number
      ACTION: number
      REST: number
      transition: number
    }
    channelSummary: ChannelSummary[]
  }
  phaseSegments: PhaseSegment[]
  window: {
    startMs: number
    endMs: number
    totalInWindow: number
    resolution: 'full' | 'bucketed'
    pointCount: number
  }
  points: SignalPoint[]
}

interface SessionSignalModalProps {
  sessionId: string | null
  gestureLabel?: string
  defaultShowActionWarnings?: boolean
  onClose: () => void
}

const PHASE_BG: Record<'PREPARATION' | 'ACTION' | 'REST', string> = {
  PREPARATION: 'rgba(37, 99, 235, 0.22)',
  ACTION: 'rgba(16, 185, 129, 0.20)',
  REST: 'rgba(245, 158, 11, 0.16)',
}

const PHASE_SOLID: Record<'PREPARATION' | 'ACTION' | 'REST', string> = {
  PREPARATION: '#2563eb',
  ACTION: '#10b981',
  REST: '#f59e0b',
}

interface LabeledSegment extends PhaseSegment {
  label: string
  shortLabel: string
  repNum: number | null
}

function labelPhaseSegments(segments: PhaseSegment[]): LabeledSegment[] {
  // Ignore sub-100ms micro-glitches (e.g. interleaved/anomalous sessions) so windowing stays readable & fast
  const meaningful =
    segments.length > 60
      ? segments.filter((seg) => seg.endMs - seg.startMs >= 250).slice(0, 60)
      : segments.filter((seg) => seg.endMs - seg.startMs >= 50 || segments.length <= 30)

  let act = 0
  let rst = 0
  let prep = 0
  return meaningful.map((seg) => {
    if (seg.phase === 'ACTION') {
      act += 1
      return { ...seg, label: `ACTION #${act}`, shortLabel: `ACT #${act}`, repNum: act }
    }
    if (seg.phase === 'REST') {
      rst += 1
      return { ...seg, label: `REST #${rst}`, shortLabel: `REST #${rst}`, repNum: rst }
    }
    prep += 1
    return {
      ...seg,
      label: prep > 1 ? `PREP #${prep}` : 'PREP',
      shortLabel: prep > 1 ? `PREP #${prep}` : 'PREP',
      repNum: prep,
    }
  })
}

const PAD_L = 58
const PAD_R = 14
const AXIS_H = 26

function formatSec(ms: number): string {
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const m = Math.floor(sec / 60)
  const s = (sec % 60).toFixed(1).padStart(4, '0')
  return `${m}:${s}`
}

export default function SessionSignalModal({
  sessionId,
  gestureLabel,
  defaultShowActionWarnings = true,
  onClose,
}: SessionSignalModalProps) {
  const { t, locale, getGestureLabel } = useI18n()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const titleId = useId()

  const [data, setData] = useState<SessionSignalResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [signalType, setSignalType] = useState<'proc' | 'raw'>('proc')
  const [selectedChannels, setSelectedChannels] = useState<boolean[]>([true, true, true, true, true, true])
  const [showWindowing, setShowWindowing] = useState(true)
  const [showActionWarnings, setShowActionWarnings] = useState(defaultShowActionWarnings)
  useEffect(() => {
    setShowActionWarnings(defaultShowActionWarnings)
  }, [defaultShowActionWarnings])
  const [viewRange, setViewRange] = useState<{ startMs: number; endMs: number } | null>(null)
  const [hoverInfo, setHoverInfo] = useState<{
    tMs: number
    phase: string
    isTransition: boolean
    values: number[]
    xPct: number
  } | null>(null)

  // Drag-to-zoom state
  const dragRef = useRef<{ active: boolean; startX: number; currentX: number }>({
    active: false,
    startX: 0,
    currentX: 0,
  })
  const [dragOverlay, setDragOverlay] = useState<{ left: number; width: number } | null>(null)

  const fetchSignal = useCallback(
    async (sid: string, range?: { startMs: number; endMs: number } | null) => {
      setLoading(true)
      setError(null)
      try {
        const qs = new URLSearchParams({ maxPoints: '2200' })
        if (range) {
          qs.set('startMs', String(Math.round(range.startMs)))
          qs.set('endMs', String(Math.round(range.endMs)))
        }
        const res = await fetch(`/api/sessions/${encodeURIComponent(sid)}/signal?${qs.toString()}`, {
          cache: 'no-store',
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
        setData(json as SessionSignalResponse)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat sinyal sesi')
      } finally {
        setLoading(false)
      }
    },
    []
  )

  // Open / close native <dialog> via showModal()
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (sessionId) {
      setData(null)
      setViewRange(null)
      setHoverInfo(null)
      if (!dialog.open) {
        dialog.showModal()
      }
      fetchSignal(sessionId, null)
    } else if (dialog.open) {
      dialog.close()
    }
  }, [sessionId, fetchSignal])

  // Sync native close event (Esc / closedby="any" / form submit) with React state
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ''
      onClose()
    }
    dialog.addEventListener('close', handleClose)

    // Mandatory fallback for browsers without native closedby="any" support
    let cleanupFallback = () => {}
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect()
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
      }
      let pressedOutside = false
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e)
      }
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close()
      }
      dialog.addEventListener('pointerdown', onDown)
      dialog.addEventListener('pointerup', onUp)
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onDown)
        dialog.removeEventListener('pointerup', onUp)
      }
    }

    return () => {
      dialog.removeEventListener('close', handleClose)
      cleanupFallback()
    }
  }, [onClose])

  // Re-fetch when zoom range changes
  const applyRange = useCallback(
    (next: { startMs: number; endMs: number } | null) => {
      if (!sessionId) return
      setViewRange(next)
      fetchSignal(sessionId, next)
    },
    [sessionId, fetchSignal]
  )

  // Draw full-session waveform canvas
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv || !data || data.points.length === 0) return

    const render = () => {
      const ctx = cv.getContext('2d')
      if (!ctx) return
      const dpr = window.devicePixelRatio || 1
      const W = cv.clientWidth
      const H = cv.clientHeight
      if (W <= 0 || H <= 0) return

      const tw = Math.round(W * dpr)
      const th = Math.round(H * dpr)
      if (cv.width !== tw || cv.height !== th) {
        cv.width = tw
        cv.height = th
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, W, H)

      const shown: number[] = []
      for (let c = 0; c < 6; c++) if (selectedChannels[c]) shown.push(c)
      const nShow = shown.length
      const plotW = Math.max(20, W - PAD_L - PAD_R)
      const plotH = Math.max(60, H - AXIS_H)
      const laneH = nShow > 0 ? plotH / nShow : plotH

      const winStart = data.window.startMs
      const winEnd = Math.max(winStart + 1, data.window.endMs)
      const span = winEnd - winStart
      const xOf = (tMs: number) => PAD_L + ((tMs - winStart) / span) * plotW

      // 1. Toggleable Gesture / Rest Windowing overlay + Action Signal Warning highlights
      const labeledSegments = labelPhaseSegments(data.phaseSegments)
      if (showWindowing || showActionWarnings) {
        for (const seg of labeledSegments) {
          if (seg.endMs < winStart || seg.startMs > winEnd) continue
          const x1 = Math.max(PAD_L, xOf(seg.startMs))
          const x2 = Math.min(PAD_L + plotW, xOf(seg.endMs))
          const segW = x2 - x1
          if (segW <= 0) continue

          const segWarn = showActionWarnings && seg.phase === 'ACTION' && seg.warning && seg.warning !== 'NONE'
            ? seg.warning
            : null
          const isWarnCritical = segWarn === 'SENSOR_CONTACT' || segWarn === 'NO_DATA'
          const accentColor = segWarn
            ? isWarnCritical
              ? '#f43f5e'
              : '#f97316'
            : PHASE_SOLID[seg.phase]
          const bgColor = segWarn
            ? isWarnCritical
              ? 'rgba(244, 63, 94, 0.24)'
              : 'rgba(249, 115, 22, 0.22)'
            : PHASE_BG[seg.phase]

          if (showWindowing || segWarn) {
            // Shaded region
            ctx.fillStyle = bgColor
            ctx.fillRect(x1, 0, segW, plotH)

            // Diagonal warning hatch lines on flagged ACTION windows so they stand out immediately
            if (segWarn) {
              ctx.save()
              ctx.beginPath()
              ctx.rect(x1, 0, segW, plotH)
              ctx.clip()
              ctx.strokeStyle = isWarnCritical
                ? 'rgba(244, 63, 94, 0.28)'
                : 'rgba(249, 115, 22, 0.28)'
              ctx.lineWidth = 1.2
              const step = 14
              for (let sx = x1 - plotH; sx < x2 + plotH; sx += step) {
                ctx.beginPath()
                ctx.moveTo(sx, plotH)
                ctx.lineTo(sx + plotH, 0)
                ctx.stroke()
              }
              ctx.restore()
            }

            // Top solid color accent strip
            ctx.fillStyle = accentColor
            ctx.fillRect(x1, 0, segW, segWarn ? 4 : 3)

            // Dashed vertical boundary line at segment start
            if (seg.startMs > winStart && x1 > PAD_L + 1) {
              ctx.save()
              ctx.strokeStyle = accentColor
              ctx.globalAlpha = segWarn ? 0.85 : 0.65
              ctx.lineWidth = segWarn ? 1.5 : 1
              ctx.setLineDash([4, 3])
              ctx.beginPath()
              ctx.moveTo(Math.round(x1) + 0.5, 0)
              ctx.lineTo(Math.round(x1) + 0.5, plotH)
              ctx.stroke()
              ctx.restore()
            }

            // Label header pill at top of window when wide enough
            if (segW >= 34) {
              ctx.save()
              ctx.font = 'bold 10px ui-monospace, monospace'
              const warnSuffix =
                segWarn === 'POSSIBLY_REST'
                  ? ' ≈REST'
                  : segWarn === 'SENSOR_CONTACT'
                  ? ' FAULT'
                  : segWarn === 'NO_DATA'
                  ? ' NO DATA'
                  : ''
              const baseTxt = segW >= 68 ? seg.label : seg.shortLabel
              const txt = segWarn ? `⚠ ${segW >= 95 ? `${seg.shortLabel}${warnSuffix}` : seg.shortLabel}` : baseTxt
              const tw = ctx.measureText(txt).width
              const pillW = Math.min(segW - 4, tw + 10)
              const pillX = x1 + (segW - pillW) / 2
              ctx.fillStyle = segWarn ? 'rgba(24, 10, 6, 0.9)' : 'rgba(2, 6, 23, 0.78)'
              ctx.fillRect(pillX, 5, pillW, 15)
              ctx.strokeStyle = accentColor
              ctx.lineWidth = 1
              ctx.strokeRect(pillX + 0.5, 5.5, pillW - 1, 14)
              ctx.fillStyle = accentColor
              ctx.textAlign = 'center'
              ctx.fillText(txt, x1 + segW / 2, 16)
              ctx.restore()
            }
          }
        }
      }

      // 2. Vertical time grid lines (6–8 ticks)
      const tickCount = 8
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'
      ctx.lineWidth = 1
      for (let i = 0; i <= tickCount; i++) {
        const x = PAD_L + (plotW * i) / tickCount
        ctx.beginPath()
        ctx.moveTo(Math.round(x) + 0.5, 0)
        ctx.lineTo(Math.round(x) + 0.5, plotH)
        ctx.stroke()
      }

      // 3. Draw each selected channel lane
      const pts = data.points
      const isRaw = signalType === 'raw'
      const isBucketed = data.window.resolution === 'bucketed'
      ctx.font = '11px ui-monospace, monospace'

      for (let k = 0; k < nShow; k++) {
        const c = shown[k]
        const y0 = k * laneH

        // Compute min/max over visible points for this channel
        let lo = Infinity
        let hi = -Infinity
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i]
          const vMin = isRaw ? p.rMin[c] : p.pMin[c]
          const vMax = isRaw ? p.rMax[c] : p.pMax[c]
          if (vMin < lo) lo = vMin
          if (vMax > hi) hi = vMax
        }
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
          lo = 0
          hi = isRaw ? 4095 : 100
        }
        if (!isRaw) lo = Math.min(0, lo)
        if (hi - lo < 1) hi = lo + 1

        // Lane divider
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)'
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(PAD_L, Math.round(y0 + laneH) - 0.5)
        ctx.lineTo(W - PAD_R, Math.round(y0 + laneH) - 0.5)
        ctx.stroke()

        // Channel label + min/max scale
        ctx.fillStyle = EMG_CHANNEL_COLORS[c]
        ctx.fillText(`CH${c + 1}`, 6, y0 + 13)
        ctx.fillStyle = 'rgba(148, 163, 184, 0.75)'
        ctx.fillText(String(Math.round(hi)), 6, y0 + 26)
        if (laneH >= 42) {
          ctx.fillText(String(Math.round(lo)), 6, y0 + laneH - 5)
        }

        const yOf = (val: number) => y0 + 5 + (laneH - 10) * (1 - (val - lo) / (hi - lo))

        // Min-max envelope vertical bars when downsampled (never hides spikes!)
        if (isBucketed) {
          ctx.strokeStyle = EMG_CHANNEL_COLORS[c]
          ctx.globalAlpha = 0.35
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let i = 0; i < pts.length; i++) {
            const p = pts[i]
            const x = xOf(p.tMs)
            const yTop = yOf(isRaw ? p.rMax[c] : p.pMax[c])
            const yBot = yOf(isRaw ? p.rMin[c] : p.pMin[c])
            ctx.moveTo(x, yTop)
            ctx.lineTo(x, yBot)
          }
          ctx.stroke()
          ctx.globalAlpha = 1
        }

        // Mean / exact trace
        ctx.strokeStyle = EMG_CHANNEL_COLORS[c]
        ctx.lineWidth = isBucketed ? 1.2 : 1.5
        ctx.beginPath()
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i]
          const x = xOf(p.tMs)
          const y = yOf(isRaw ? p.rAvg[c] : p.pAvg[c])
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }

      // 4. Time axis
      const axisY = plotH + 0.5
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(PAD_L, axisY)
      ctx.lineTo(PAD_L + plotW, axisY)
      ctx.stroke()

      ctx.fillStyle = 'rgba(203, 213, 225, 0.85)'
      ctx.textAlign = 'center'
      for (let i = 0; i <= tickCount; i++) {
        const x = PAD_L + (plotW * i) / tickCount
        const tMs = winStart + (span * i) / tickCount
        ctx.beginPath()
        ctx.moveTo(x, axisY)
        ctx.lineTo(x, axisY + 4)
        ctx.stroke()
        ctx.fillText(formatSec(tMs), Math.min(Math.max(x, PAD_L + 18), W - PAD_R - 18), axisY + 17)
      }
      ctx.textAlign = 'left'
    }

    render()
    const onResize = () => render()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [data, signalType, selectedChannels, showWindowing, showActionWarnings])

  const handleZoom = (factor: number) => {
    if (!data) return
    const curStart = data.window.startMs
    const curEnd = data.window.endMs
    const curSpan = Math.max(200, curEnd - curStart)
    const center = (curStart + curEnd) / 2
    const nextSpan = Math.max(500, Math.min(data.summary.durationMs, curSpan * factor))
    let nextStart = Math.max(data.summary.msMin, center - nextSpan / 2)
    let nextEnd = Math.min(data.summary.msMax, nextStart + nextSpan)
    nextStart = Math.max(data.summary.msMin, nextEnd - nextSpan)
    if (nextSpan >= data.summary.durationMs * 0.99) {
      applyRange(null)
    } else {
      applyRange({ startMs: nextStart, endMs: nextEnd })
    }
  }

  const handlePan = (dir: -1 | 1) => {
    if (!data) return
    const curStart = data.window.startMs
    const curEnd = data.window.endMs
    const span = curEnd - curStart
    const shift = span * 0.4 * dir
    let nextStart = curStart + shift
    let nextEnd = curEnd + shift
    if (nextStart < data.summary.msMin) {
      nextStart = data.summary.msMin
      nextEnd = Math.min(data.summary.msMax, nextStart + span)
    }
    if (nextEnd > data.summary.msMax) {
      nextEnd = data.summary.msMax
      nextStart = Math.max(data.summary.msMin, nextEnd - span)
    }
    applyRange({ startMs: nextStart, endMs: nextEnd })
  }

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current
    if (!cv || !data) return
    const rect = cv.getBoundingClientRect()
    const x = e.clientX - rect.left
    if (x < PAD_L || x > rect.width - PAD_R) return
    dragRef.current = { active: true, startX: x, currentX: x }
    setDragOverlay({ left: x, width: 0 })
  }

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cv = canvasRef.current
    if (!cv || !data || data.points.length === 0) return
    const rect = cv.getBoundingClientRect()
    const x = e.clientX - rect.left
    const plotW = Math.max(1, rect.width - PAD_L - PAD_R)

    if (dragRef.current.active) {
      const clampedX = Math.max(PAD_L, Math.min(rect.width - PAD_R, x))
      dragRef.current.currentX = clampedX
      const left = Math.min(dragRef.current.startX, clampedX)
      const width = Math.abs(clampedX - dragRef.current.startX)
      setDragOverlay({ left, width })
      return
    }

    if (x < PAD_L || x > rect.width - PAD_R) {
      setHoverInfo(null)
      return
    }
    const frac = (x - PAD_L) / plotW
    const targetMs = data.window.startMs + frac * (data.window.endMs - data.window.startMs)
    // Binary search nearest point
    const pts = data.points
    let lo = 0
    let hi = pts.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (pts[mid].tMs < targetMs) lo = mid + 1
      else hi = mid
    }
    const pt = pts[lo]
    if (pt) {
      setHoverInfo({
        tMs: pt.tMs,
        phase: pt.phase,
        isTransition: pt.isTransition,
        values: signalType === 'raw' ? pt.rAvg : pt.pAvg,
        xPct: ((x - PAD_L) / plotW) * 100,
      })
    }
  }

  const handleCanvasPointerUp = () => {
    if (!dragRef.current.active || !canvasRef.current || !data) {
      dragRef.current.active = false
      setDragOverlay(null)
      return
    }
    const rect = canvasRef.current.getBoundingClientRect()
    const plotW = Math.max(1, rect.width - PAD_L - PAD_R)
    const x1 = Math.min(dragRef.current.startX, dragRef.current.currentX)
    const x2 = Math.max(dragRef.current.startX, dragRef.current.currentX)
    dragRef.current.active = false
    setDragOverlay(null)

    if (x2 - x1 >= 14) {
      const span = data.window.endMs - data.window.startMs
      const startMs = data.window.startMs + ((x1 - PAD_L) / plotW) * span
      const endMs = data.window.startMs + ((x2 - PAD_L) / plotW) * span
      if (endMs - startMs >= 200) {
        applyRange({ startMs, endMs })
      }
    }
  }

  const handleOverviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!data || !viewRange) return
    const rect = e.currentTarget.getBoundingClientRect()
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const center = data.summary.msMin + frac * data.summary.durationMs
    const span = viewRange.endMs - viewRange.startMs
    let startMs = Math.max(data.summary.msMin, center - span / 2)
    let endMs = Math.min(data.summary.msMax, startMs + span)
    startMs = Math.max(data.summary.msMin, endMs - span)
    applyRange({ startMs, endMs })
  }

  const isZoomed = viewRange !== null
  const viewportLeftPct =
    data && data.summary.durationMs > 0
      ? ((data.window.startMs - data.summary.msMin) / data.summary.durationMs) * 100
      : 0
  const viewportWidthPct =
    data && data.summary.durationMs > 0
      ? Math.max(1.5, ((data.window.endMs - data.window.startMs) / data.summary.durationMs) * 100)
      : 100

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-[96vw] max-w-6xl max-h-[92vh] rounded-2xl border border-teal-500/40 bg-slate-950 text-white p-0 shadow-2xl overflow-hidden"
    >
      <div className="flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 bg-slate-900/90 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300 shrink-0">
              <Activity className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 id={titleId} className="text-lg font-black text-white truncate">
                {t('signalModal.title', {
                  gesture: data
                    ? getGestureLabel(data.session.gesture.name, data.session.gesture.label)
                    : gestureLabel || '...',
                })}
              </h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-white/65 font-mono mt-0.5">
                <span>ID: {sessionId}</span>
                {data && (
                  <>
                    <span>·</span>
                    <span>{data.summary.totalSamples.toLocaleString(locale)} {t('signalModal.samples')}</span>
                    <span>·</span>
                    <span>{t('signalModal.duration')} {formatSec(data.summary.durationMs)} (~{data.summary.estimatedRateHz} Hz)</span>
                    <span>·</span>
                    <span className={data.summary.missingSamples === 0 ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                      {data.summary.missingSamples === 0
                        ? t('signalModal.continuous')
                        : t('signalModal.gaps', { count: data.summary.missingSamples.toLocaleString(locale) })}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="btn btn-ghost text-xs px-3 py-2 border border-white/15 hover:border-white/30 text-white/80 hover:text-white flex items-center gap-1.5 shrink-0"
            aria-label={t('signalModal.close')}
          >
            <X className="w-4 h-4" />
            <span>{t('signalModal.close')}</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {loading && !data && (
            <div className="py-20 text-center space-y-3">
              <Loader2 className="w-10 h-10 text-teal-400 animate-spin mx-auto" />
              <p className="text-sm font-bold text-white/80">
                {t('signalModal.loading')}
              </p>
            </div>
          )}

          {error && (
            <div className="p-6 rounded-xl bg-rose-500/10 border border-rose-500/40 text-center space-y-2">
              <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto" />
              <p className="text-sm font-bold text-rose-200">{error}</p>
            </div>
          )}

          {data && data.summary.totalSamples === 0 && (
            <div className="p-10 rounded-xl bg-white/5 border border-white/10 text-center space-y-2">
              <AlertTriangle className="w-9 h-9 text-amber-400 mx-auto" />
              <p className="text-base font-bold text-white">{t('signalModal.noRecords')}</p>
              <p className="text-xs text-white/60">
                {t('signalModal.noRecordsHint')}
              </p>
            </div>
          )}

          {data && data.summary.totalSamples > 0 && (
            <>
              {/* Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/70 p-3 rounded-xl border border-white/10">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex rounded-lg bg-black/50 p-0.5 border border-white/10 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setSignalType('proc')}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        signalType === 'proc' ? 'bg-teal-500/30 text-teal-200' : 'text-white/60 hover:text-white'
                      }`}
                    >
                      {t('signalModal.envelopeBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignalType('raw')}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        signalType === 'raw' ? 'bg-teal-500/30 text-teal-200' : 'text-white/60 hover:text-white'
                      }`}
                    >
                      {t('signalModal.rawBtn')}
                    </button>
                  </div>

                  {/* Gesture / Rest Phase Windowing Toggle */}
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowWindowing((w) => !w)}
                      aria-pressed={showWindowing}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors ${
                        showWindowing
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                          : 'bg-black/40 border-white/15 text-white/55 hover:text-white'
                      }`}
                      title={t('signalModal.windowingTooltip')}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>
                        {t('signalModal.windowingToggle')}: {showWindowing ? t('common.on') : t('common.off')}
                      </span>
                    </button>
                    <HelpTooltip
                      title={t('signalModal.windowingToggle')}
                      text={t('tooltip.signalWindowing')}
                      doc="manual"
                      section={8}
                      size={13}
                    />
                  </div>

                  {/* Action ≈ Rest / Sensor Fault Highlight Toggle */}
                  <button
                    type="button"
                    onClick={() => setShowActionWarnings((v) => !v)}
                    aria-pressed={showActionWarnings}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                      showActionWarnings
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                        : 'bg-black/40 border-white/15 text-white/55 hover:text-white'
                    }`}
                    title={t('signalGuard.toggleTooltip')}
                  >
                    {showActionWarnings ? (
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-300" />
                    ) : (
                      <ShieldOff className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {t('signalGuard.shortLabel')}: {showActionWarnings ? t('common.on') : t('common.off')}
                    </span>
                  </button>

                  {/* Channel toggles */}
                  <div className="flex items-center gap-1 flex-wrap">
                    {[0, 1, 2, 3, 4, 5].map((c) => {
                      const on = selectedChannels[c]
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() =>
                            setSelectedChannels((prev) => prev.map((v, i) => (i === c ? !v : v)))
                          }
                          className={`px-2 py-1 rounded-md border text-[11px] font-mono font-bold flex items-center gap-1 ${
                            on
                              ? 'bg-white/10 border-white/25 text-white'
                              : 'bg-transparent border-white/10 text-white/35'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ background: on ? EMG_CHANNEL_COLORS[c] : 'rgba(148,163,184,0.3)' }}
                          />
                          CH{c + 1}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Zoom & Pan Controls */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handlePan(-1)}
                    disabled={!isZoomed || loading}
                    className="btn btn-ghost text-xs p-1.5 border border-white/10 disabled:opacity-35"
                    aria-label={t('a11y.panLeft')}
                    title={t('a11y.panLeft')}
                  >
                    <ChevronLeft aria-hidden="true" className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleZoom(0.45)}
                    disabled={loading}
                    className="btn btn-ghost text-xs px-2 py-1.5 border border-white/10 flex items-center gap-1"
                    title={t('signalModal.zoomIn')}
                  >
                    <ZoomIn aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>{t('signalModal.zoomIn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleZoom(2.2)}
                    disabled={!isZoomed || loading}
                    className="btn btn-ghost text-xs px-2 py-1.5 border border-white/10 flex items-center gap-1 disabled:opacity-35"
                    title={t('signalModal.zoomOut')}
                  >
                    <ZoomOut aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>{t('signalModal.zoomOut')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePan(1)}
                    disabled={!isZoomed || loading}
                    className="btn btn-ghost text-xs p-1.5 border border-white/10 disabled:opacity-35"
                    aria-label={t('a11y.panRight')}
                    title={t('a11y.panRight')}
                  >
                    <ChevronRight aria-hidden="true" className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRange(null)}
                    disabled={!isZoomed || loading}
                    className="btn btn-secondary text-xs px-2.5 py-1.5 border border-teal-500/30 text-teal-300 flex items-center gap-1 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t('signalModal.fullSession')}</span>
                  </button>
                </div>
              </div>

              {/* Full-Session Phase Timeline Minimap */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-white/75">{t('signalModal.timelineLabel')}</span>
                    <span className="flex items-center gap-1 text-cyan-300">
                      <span className="w-2.5 h-2.5 rounded-sm bg-cyan-500" />
                      PREPARATION ({data.summary.phaseCounts.PREPARATION.toLocaleString(locale)})
                    </span>
                    <span className="flex items-center gap-1 text-emerald-300">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                      ACTION ({data.summary.phaseCounts.ACTION.toLocaleString(locale)})
                    </span>
                    <span className="flex items-center gap-1 text-amber-300">
                      <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                      REST ({data.summary.phaseCounts.REST.toLocaleString(locale)})
                    </span>
                  </div>
                  <span className="font-mono text-white/60 flex items-center gap-1.5">
                    {loading && <Loader2 className="w-3 h-3 animate-spin text-teal-400" />}
                    {data.window.resolution === 'full'
                      ? t('signalModal.fullRes', { count: data.window.pointCount.toLocaleString(locale) })
                      : t('signalModal.bucketRes', {
                          bins: data.window.pointCount.toLocaleString(locale),
                          total: data.window.totalInWindow.toLocaleString(locale),
                        })}
                    {' · '}
                    {t('signalModal.dragHint')}
                  </span>
                </div>

                <div
                  onClick={handleOverviewClick}
                  className="relative h-5 w-full rounded-lg overflow-hidden bg-black/50 border border-white/15 cursor-pointer"
                  title="Linimasa seluruh sesi (klik untuk menggeser saat zoom aktif)"
                >
                  {labelPhaseSegments(data.phaseSegments).map((seg, i) => {
                    const leftPct =
                      data.summary.durationMs > 0
                        ? ((seg.startMs - data.summary.msMin) / data.summary.durationMs) * 100
                        : 0
                    const widthPct =
                      data.summary.durationMs > 0
                        ? Math.max(0.3, ((seg.endMs - seg.startMs) / data.summary.durationMs) * 100)
                        : 100
                    const segWarn = showActionWarnings && seg.phase === 'ACTION' && seg.warning && seg.warning !== 'NONE'
                      ? seg.warning
                      : null
                    const barColor = segWarn
                      ? segWarn === 'POSSIBLY_REST'
                        ? '#f97316'
                        : '#f43f5e'
                      : PHASE_SOLID[seg.phase]
                    return (
                      <div
                        key={i}
                        className="absolute top-0 bottom-0 opacity-80"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          background: barColor,
                        }}
                      />
                    )
                  })}
                  {/* Viewport indicator */}
                  <div
                    className="absolute top-0 bottom-0 border-2 border-white bg-white/15 pointer-events-none"
                    style={{
                      left: `${viewportLeftPct}%`,
                      width: `${viewportWidthPct}%`,
                    }}
                  />
                </div>

                {/* Action Warning Summary Banner */}
                {showActionWarnings && (data.summary.flaggedActionSegments ?? 0) > 0 && (() => {
                  const labeled = labelPhaseSegments(data.phaseSegments)
                  const totalAct = labeled.filter((s) => s.phase === 'ACTION').length
                  const flaggedAct = labeled.filter((s) => s.phase === 'ACTION' && s.warning && s.warning !== 'NONE')
                  const restLikeCount = flaggedAct.filter((s) => s.warning === 'POSSIBLY_REST').length
                  const faultCount = flaggedAct.length - restLikeCount
                  return (
                    <div className="rounded-xl px-3.5 py-2.5 bg-amber-500/15 border border-amber-400/45 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-amber-200 font-bold">
                        <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                        <span>
                          {t('signalGuard.modalSummary', {
                            flagged: String(flaggedAct.length),
                            total: String(Math.max(totalAct, flaggedAct.length)),
                          })}
                          {restLikeCount > 0 ? ` (${restLikeCount} ≈ REST` : ''}
                          {restLikeCount > 0 && faultCount > 0 ? `, ${faultCount} contact/clip)` : restLikeCount > 0 ? ')' : faultCount > 0 ? ` (${faultCount} contact/clip)` : ''}
                        </span>
                      </div>
                      {data.summary.restBaselineRms !== null && data.summary.restBaselineRms !== undefined && (
                        <span className="font-mono text-[11px] text-amber-100/85">
                          REST baseline: {data.summary.restBaselineRms.toFixed(1)} RMS
                        </span>
                      )}
                    </div>
                  )
                })()}

                {/* Clickable Gesture / Rest Window Jump Chips (when Windowing is enabled) */}
                {showWindowing && data.phaseSegments.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    {labelPhaseSegments(data.phaseSegments).map((seg, i) => {
                      const isActiveWin =
                        isZoomed &&
                        Math.abs(data.window.startMs - seg.startMs) < 350 &&
                        Math.abs(data.window.endMs - seg.endMs) < 350
                      const segWarn = showActionWarnings && seg.phase === 'ACTION' && seg.warning && seg.warning !== 'NONE'
                        ? seg.warning
                        : null
                      const chipSolid = segWarn
                        ? segWarn === 'POSSIBLY_REST'
                          ? '#f97316'
                          : '#f43f5e'
                        : PHASE_SOLID[seg.phase]
                      const chipBg = segWarn
                        ? segWarn === 'POSSIBLY_REST'
                          ? 'rgba(249, 115, 22, 0.22)'
                          : 'rgba(244, 63, 94, 0.24)'
                        : PHASE_BG[seg.phase]
                      const rmsHint =
                        seg.avgRms !== null && seg.avgRms !== undefined
                          ? ` · RMS ${seg.avgRms.toFixed(1)}${seg.ratio !== null && seg.ratio !== undefined ? ` (${seg.ratio.toFixed(2)}× REST)` : ''}`
                          : ''
                      return (
                        <button
                          key={`${seg.phase}-${seg.startMs}-${i}`}
                          type="button"
                          onClick={() => {
                            const pad = Math.min(400, Math.round((seg.endMs - seg.startMs) * 0.1))
                            applyRange({
                              startMs: Math.max(data.summary.msMin, seg.startMs - pad),
                              endMs: Math.min(data.summary.msMax, seg.endMs + pad),
                            })
                          }}
                          className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-all cursor-pointer"
                          style={{
                            background: isActiveWin ? chipSolid : chipBg,
                            color: isActiveWin ? '#ffffff' : chipSolid,
                            border: `1px solid ${chipSolid}`,
                          }}
                          title={`${seg.label}: ${formatSec(seg.startMs)} – ${formatSec(seg.endMs)} (${seg.sampleCount.toLocaleString(locale)} ${t('signalModal.samples')})${rmsHint}`}
                        >
                          {segWarn ? `⚠ ${seg.shortLabel}` : seg.shortLabel}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Interactive 6-Channel Canvas */}
              <div className="emg-plot-surface relative rounded-xl border border-white/15 bg-black/60 p-2 select-none">
                <canvas
                  ref={canvasRef}
                  role="img"
                  aria-label={t('a11y.sessionChartLabel', {
                    samples: data.summary.totalSamples.toLocaleString(locale),
                    rate: String(data.summary.estimatedRateHz),
                    flagged: String(data.summary.flaggedActionSegments ?? 0),
                  })}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerLeave={() => {
                    if (dragRef.current.active) handleCanvasPointerUp()
                    setHoverInfo(null)
                  }}
                  className="w-full block cursor-crosshair"
                  style={{ height: 430 }}
                />

                {/* Drag-to-zoom selection highlight */}
                {dragOverlay && dragOverlay.width > 4 && (
                  <div
                    className="absolute top-2 bottom-8 bg-teal-400/20 border-x border-teal-300 pointer-events-none"
                    style={{
                      left: dragOverlay.left + 8,
                      width: dragOverlay.width,
                    }}
                  />
                )}

                {/* Hover readout strip */}
                <div className="mt-2 pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 px-2 text-[11px] font-mono">
                  {hoverInfo ? (
                    <>
                      <div className="flex items-center gap-2">
                        <span className="text-white font-bold">t = {formatSec(hoverInfo.tMs)}</span>
                        <span
                          className="px-1.5 py-0.5 rounded font-bold text-[10px]"
                          style={{
                            background: PHASE_BG[hoverInfo.phase as keyof typeof PHASE_BG] || 'rgba(255,255,255,0.1)',
                            color: PHASE_SOLID[hoverInfo.phase as keyof typeof PHASE_SOLID] || '#fff',
                          }}
                        >
                          {hoverInfo.phase}
                        </span>
                        {hoverInfo.isTransition && (
                          <span className="text-amber-300 text-[10px]">{t('signalModal.transition')}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        {hoverInfo.values.map((v, idx) => (
                          <span key={idx} style={{ color: EMG_CHANNEL_COLORS[idx] }}>
                            CH{idx + 1}: <strong>{Math.round(v * 10) / 10}</strong>
                          </span>
                        ))}
                      </div>
                    </>
                  ) : (
                    <span className="text-white/45">
                      {t('signalModal.hoverHint')}
                    </span>
                  )}
                </div>
              </div>

              {/* Per-Channel Global Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {data.summary.channelSummary.map((ch, idx) => (
                  <div
                    key={ch.ch}
                    className="rounded-xl bg-slate-900/70 border border-white/10 p-2.5 text-[11px] font-mono"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-black" style={{ color: EMG_CHANNEL_COLORS[idx] }}>
                        CH{ch.ch} ({ch.pin})
                      </span>
                    </div>
                    <div className="text-white/70 space-y-0.5 text-[10px]">
                      <div>
                        Raw: <span className="text-white">{ch.rawMin}–{ch.rawMax}</span>
                      </div>
                      <div>
                        Mean: <span className="text-teal-300">{ch.rawMean}</span>
                      </div>
                      <div>
                        Env max: <span className="text-emerald-300">{ch.procMax}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
