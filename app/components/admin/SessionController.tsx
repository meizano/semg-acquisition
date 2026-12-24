'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Wifi,
  WifiOff,
  Monitor,
  Copy,
  Check,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Ban,
  Activity,
  ListChecks,
  ExternalLink,
  Layers,
  Eye,
  Film,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react'
import type { SessionStatus } from '@/app/lib/types'
import type { ParticipantLiveState } from '@/app/lib/active-session'
import LiveSignalPlot, { type LiveTelemetry } from '@/app/components/emg/LiveSignalPlot'
import {
  evaluateLiveSignal,
  createBaselineTracker,
  type SignalAlertSnapshot,
  type SignalAlertType,
} from '@/app/lib/signal-quality'
import SessionSignalModal from '@/app/components/admin/SessionSignalModal'
import VideoMidThumbnail from '@/app/components/session/VideoMidThumbnail'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import { useI18n } from '@/app/components/i18n/I18nProvider'

// ─── Types ────────────────────────────────────────────────────────────────────

interface SequenceItem {
  id: string
  order: number
  gestureId: string
  gestureName: string
  gestureLabel: string
  status: SessionStatus
  emgCount: number
}

interface AuditGestureRow {
  gestureId: string
  orderIndex: number
  gestureName: string
  gestureLabel: string
  status: string
  sessionId: string | null
  targetActionDurationSec: number
  targetSamples: number
  actualActionSamples: number
  activeSamples: number
  idleSamples: number
  completenessPct: number
  activeSecondsCovered: number
  rating: 'EXCELLENT' | 'GOOD' | 'NEEDS_RETAKE' | 'MISSING'
  ratingLabel: string
  recommendation: string
  signalWarning?: SignalAlertType
  actionRestRatio?: number | null
}

interface AuditPayload {
  summary: {
    completedCount: number
    totalGestures: number
    gestureProgressPct: number
    averageActionCompletenessPct: number
    lossPattern: {
      type: string
      title: string
      description: string
    }
  }
  gestures: AuditGestureRow[]
}

interface SessionControllerProps {
  /** The session ID to control. */
  sessionId: string
  initialStatus?: SessionStatus
  initialActionSignalGuard?: boolean
  gestureId: string
  /** Display-only metadata passed from the parent server component. */
  gestureName: string
  gestureLabel: string
  gestureVideoUrl?: string | null
  participantId?: string | null
  participantName: string | null
  config: {
    preparationDuration: number
    actionDuration: number
    restDuration: number
    repetitionCount: number
  }
  sequence?: {
    currentGestureIndex: number
    totalGestures: number
    completedGestures: number
    nextSessionId: string | null
    prevSessionId: string | null
    items: SequenceItem[]
  }
}

// ─── Status helpers ───────────────────────────────────────────────────────────

const STATUS_META: Record<
  SessionStatus,
  { badgeClass: string; Icon: React.ElementType; dotColor: string }
> = {
  pending:   { badgeClass: 'badge badge-warning', Icon: Clock,        dotColor: '#f59e0b' },
  running:   { badgeClass: 'badge badge-success', Icon: RefreshCw,    dotColor: '#10b981' },
  paused:    { badgeClass: 'badge badge-warning', Icon: Pause,        dotColor: '#f59e0b' },
  completed: { badgeClass: 'badge badge-info',    Icon: CheckCircle2, dotColor: '#14b8a6' },
  aborted:   { badgeClass: 'badge badge-danger',  Icon: XCircle,      dotColor: '#ef4444' },
}

const POLL_INTERVAL_MS = 1_500

// ─────────────────────────────────────────────────────────────────────────────
// SessionController — Admin / Researcher View
// ─────────────────────────────────────────────────────────────────────────────

export default function SessionController({
  sessionId,
  initialStatus = 'pending',
  initialActionSignalGuard = true,
  gestureId,
  gestureName,
  gestureLabel,
  gestureVideoUrl = null,
  participantId,
  participantName,
  config,
  sequence,
}: SessionControllerProps) {
  const router = useRouter()
  const { t, getGestureLabel } = useI18n()
  const displayGestureLabel = getGestureLabel(gestureName, gestureLabel)

  const [status, setStatus]             = useState<SessionStatus>(initialStatus)
  const [counts, setCounts]             = useState<{ emgRecords: number; events: number }>({ emgRecords: 0, events: 0 })
  const [participantState, setParticipantState] = useState<ParticipantLiveState | null>(null)
  const [loading, setLoading]           = useState<'start' | 'pause' | 'resume' | 'abort' | 'restart' | 'cancel' | null>(null)
  const [error, setError]               = useState<string | null>(null)
  const [pollOk, setPollOk]             = useState(true)
  const [confirmAbort, setConfirmAbort] = useState(false)
  const [cancelOpen, setCancelOpen]     = useState(false)
  const [restartOpen, setRestartOpen]   = useState(false)
  const [selectorOpen, setSelectorOpen] = useState(false)
  const [auditOpen, setAuditOpen]       = useState(true)
  const [auditData, setAuditData]       = useState<AuditPayload | null>(null)
  const [auditLoading, setAuditLoading] = useState(false)
  const [signalModal, setSignalModal]   = useState<{ sessionId: string; label: string } | null>(null)
  const [copied, setCopied]             = useState(false)
  const [actionSignalGuard, setActionSignalGuard] = useState(initialActionSignalGuard)
  const [localAlert, setLocalAlert] = useState<SignalAlertSnapshot | null>(null)
  const localBaselineRef = useRef(createBaselineTracker())

  const toggleActionSignalGuard = useCallback(async () => {
    const next = !actionSignalGuard
    setActionSignalGuard(next)
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionSignalGuard: next }),
      })
    } catch {
      // keep optimistic local state
    }
  }, [actionSignalGuard])

  const handleAdminTelemetry = useCallback((tel: LiveTelemetry) => {
    const ev = evaluateLiveSignal({
      telemetry: tel,
      phase: null,
      phaseElapsedMs: 0,
      baseline: localBaselineRef.current,
      flaggedReps: [],
    })
    setLocalAlert((prev) => {
      if (
        prev &&
        prev.type === ev.type &&
        prev.affectedPins.join(',') === ev.affectedPins.join(',') &&
        prev.actionRms === ev.actionRms
      ) {
        return prev
      }
      return ev
    })
  }, [])

  const confirmTimerRef                 = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelDialogRef                 = useRef<HTMLDialogElement | null>(null)
  const restartDialogRef                = useRef<HTMLDialogElement | null>(null)

  const participantUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/session/${sessionId}`
    : `/session/${sessionId}`

  // ── Poll current status & live record counts ───────────────────────────────

  const fetchStatus = useCallback(async (withCounts = false) => {
    try {
      const qs = withCounts ? '?controller=1&counts=1' : '?controller=1&lite=1'
      const res = await fetch(`/api/sessions/${sessionId}${qs}`, { cache: 'no-store' })
      if (!res.ok) { setPollOk(false); return }
      const data = (await res.json()) as {
        status: SessionStatus
        _count?: { emgRecords: number; events: number }
        participantState?: ParticipantLiveState | null
        actionSignalGuard?: boolean
      }
      setStatus(data.status)
      if (data._count) setCounts(data._count)
      setParticipantState(data.participantState ?? null)
      if (typeof data.actionSignalGuard === 'boolean') {
        setActionSignalGuard((prev) => (prev === data.actionSignalGuard ? prev : data.actionSignalGuard!))
      }
      setPollOk(true)
    } catch {
      setPollOk(false)
    }
  }, [sessionId])

  useEffect(() => {
    fetchStatus()
    const intervalMs = status === 'running' ? 750 : POLL_INTERVAL_MS
    const id = setInterval(fetchStatus, intervalMs)
    return () => clearInterval(id)
  }, [fetchStatus, status])

  // ── Fetch Direct Audit when session ends (completed or aborted) ────────────

  const fetchAudit = useCallback(async () => {
    setAuditLoading(true)
    try {
      const target = participantId || sessionId
      const res = await fetch(`/api/audit/${encodeURIComponent(target)}`, { cache: 'no-store' })
      if (res.ok) {
        const data = (await res.json()) as AuditPayload
        setAuditData(data)
      }
    } catch {
      // ignore transient errors
    } finally {
      setAuditLoading(false)
    }
  }, [participantId, sessionId])

  const isTerminal = status === 'completed' || status === 'aborted'

  useEffect(() => {
    if (!isTerminal) return
    // Wait briefly for emg_bridge.py to flush the final batch into PostgreSQL
    const timer = setTimeout(() => {
      fetchStatus(true)
      fetchAudit()
    }, 650)
    return () => clearTimeout(timer)
  }, [isTerminal, fetchAudit, fetchStatus])

  // Sync native <dialog> elements
  useEffect(() => {
    const dlg = cancelDialogRef.current
    if (!dlg) return
    if (cancelOpen) {
      if (!dlg.open) dlg.showModal()
    } else if (dlg.open) {
      dlg.close()
    }
  }, [cancelOpen])

  useEffect(() => {
    const dlg = restartDialogRef.current
    if (!dlg) return
    if (restartOpen) {
      if (!dlg.open) dlg.showModal()
    } else if (dlg.open) {
      dlg.close()
    }
  }, [restartOpen])

  // ── Action Handlers ────────────────────────────────────────────────────────

  async function patchStatus(next: SessionStatus, actionKey: 'start' | 'pause' | 'resume' | 'abort') {
    setLoading(actionKey)
    setError(null)
    try {
      const res = await fetch(`/api/sessions/${sessionId}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ status: next }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`)
      }
      const data = (await res.json()) as { status: SessionStatus }
      setStatus(data.status)
      if (data.status === 'aborted' || data.status === 'completed') {
        router.refresh()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('controller.genericError'))
    } finally {
      setLoading(null)
    }
  }

  function handleStart() {
    patchStatus('running', 'start')
  }

  function handlePause() {
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
    setConfirmAbort(false)
    patchStatus('paused', 'pause')
  }

  function handleContinue() {
    patchStatus('running', 'resume')
  }

  function handleAbortClick() {
    if (!confirmAbort) {
      setConfirmAbort(true)
      confirmTimerRef.current = setTimeout(() => setConfirmAbort(false), 4_000)
      return
    }
    if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
    setConfirmAbort(false)
    patchStatus('aborted', 'abort')
  }

  async function handleConfirmRestart(autoStart: boolean) {
    setLoading('restart')
    setError(null)
    try {
      const res = await fetch(`/api/sessions/${sessionId}/restart`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoStart }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`)
      }
      const data = (await res.json()) as { session: { status: SessionStatus } }
      setStatus(data.session.status)
      setCounts({ emgRecords: 0, events: 0 })
      setAuditData(null)
      setRestartOpen(false)
      router.refresh()
    } catch (err) {
      setRestartOpen(false)
      setError(err instanceof Error ? err.message : t('controller.restartFailed'))
    } finally {
      setLoading(null)
    }
  }

  async function handleConfirmCancelSession() {
    setLoading('cancel')
    setError(null)
    try {
      const res = await fetch(`/api/sessions/${sessionId}/cancel`, {
        method: 'POST',
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`)
      }
      setCancelOpen(false)
      router.push('/admin/sessions')
      router.refresh()
    } catch (err) {
      setCancelOpen(false)
      setError(err instanceof Error ? err.message : t('controller.cancelFailed'))
      setLoading(null)
    }
  }

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(participantUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore clipboard errors
    }
  }

  function openParticipantScreen() {
    window.open(`/session/${sessionId}`, '_blank', 'noopener,noreferrer')
  }

  // ── Derived ───────────────────────────────────────────────────────────────

  const meta         = STATUS_META[status] ?? STATUS_META.pending
  const canStart     = status === 'pending'
  const isRunning    = status === 'running'
  const isPaused     = status === 'paused'
  const canAbort     = isRunning || isPaused
  const canRestart   = status !== 'pending'
  const canCancel    = status !== 'completed'

  const totalSeconds =
    (config.preparationDuration + config.actionDuration + config.restDuration) *
    config.repetitionCount

  // Prefer live alert reported by the running Participant Screen; fall back to local Admin plot sensor check
  const effectiveLiveAlert: SignalAlertSnapshot | null =
    participantState?.signalAlert && (participantState.screenState === 'running' || participantState.signalAlert.type !== 'NONE')
      ? participantState.signalAlert
      : localAlert
  const activeAlertType: SignalAlertType =
    actionSignalGuard && !isTerminal && effectiveLiveAlert
      ? effectiveLiveAlert.type
      : 'NONE'
  const activeAlertBadgeText: string | null =
    activeAlertType === 'POSSIBLY_REST'
      ? t('signalGuard.badgePossiblyRest')
      : activeAlertType === 'SENSOR_CONTACT'
      ? t('signalGuard.badgeContact')
      : activeAlertType === 'NO_DATA'
      ? t('signalGuard.badgeNoData')
      : null

  // Map audit rows to either the current sequence items (if multi-gesture) or full 12-gesture audit
  const currentGestureAudit = auditData?.gestures.find(
    (g) => g.sessionId === sessionId || g.gestureId === gestureId || g.gestureName === gestureName
  )

  const auditRowsToDisplay = (() => {
    if (!auditData) return []
    if (sequence && sequence.items.length > 0) {
      // Show every gesture in this sequence in its exact dragged execution order
      return sequence.items.map((item) => {
        const matched = auditData.gestures.find(
          (g) => g.sessionId === item.id || g.gestureId === item.gestureId
        )
        const liveStatus = item.id === sessionId ? status : item.status
        const pct = matched?.completenessPct ?? 0
        const isComplete = liveStatus === 'completed' && (matched ? matched.rating !== 'NEEDS_RETAKE' : item.emgCount > 0)
        return {
          order: item.order,
          sessionId: item.id,
          gestureName: item.gestureName,
          gestureLabel: item.gestureLabel,
          status: liveStatus,
          actualActionSamples: matched?.actualActionSamples ?? 0,
          activeSamples: matched?.activeSamples ?? 0,
          targetSamples: matched?.targetSamples ?? 0,
          completenessPct: pct,
          rating: matched?.rating ?? (liveStatus === 'pending' ? 'MISSING' : 'NEEDS_RETAKE'),
          signalWarning: matched?.signalWarning ?? 'NONE',
          actionRestRatio: matched?.actionRestRatio ?? null,
          isComplete,
          isCurrent: item.id === sessionId,
        }
      })
    }
    return auditData.gestures.map((g) => ({
      order: g.orderIndex,
      sessionId: g.sessionId,
      gestureName: g.gestureName,
      gestureLabel: g.gestureLabel,
      status: g.status,
      actualActionSamples: g.actualActionSamples,
      activeSamples: g.activeSamples,
      targetSamples: g.targetSamples,
      completenessPct: g.completenessPct,
      rating: g.rating,
      signalWarning: g.signalWarning ?? 'NONE',
      actionRestRatio: g.actionRestRatio ?? null,
      isComplete: g.status === 'completed' && g.rating !== 'NEEDS_RETAKE',
      isCurrent: g.sessionId === sessionId || g.gestureId === gestureId,
    }))
  })()

  const sequenceCompletedAuditCount = auditRowsToDisplay.filter((r) => r.isComplete).length
  const sequenceIncompleteAuditCount = auditRowsToDisplay.filter((r) => !r.isComplete).length

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="glass-card p-6 max-w-4xl w-full animate-fade-in space-y-6">

      {/* ── Header (with Middle-Frame Gesture Thumbnail) ─────────────────── */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          {gestureVideoUrl && (
            <div
              className="w-28 h-16 sm:w-32 sm:h-20 rounded-xl overflow-hidden shrink-0 shadow-md"
              style={{ border: '1.5px solid var(--border-default)', background: '#000' }}
            >
              <VideoMidThumbnail
                videoUrl={gestureVideoUrl}
                alt={displayGestureLabel}
                objectFit="cover"
                bare
              />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-widest mb-1" style={{ color: 'var(--text-muted)' }}>
              {t('controller.eyebrow')}
            </p>
            <h2 className="text-xl font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {displayGestureLabel}
            </h2>
            {(participantName || participantId) && (
              <div className="flex items-center gap-2 flex-wrap mt-1">
                <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                  {t('controller.participant')}:{' '}
                  <span className="font-semibold" style={{ color: 'var(--color-accent)' }}>
                    {participantName || t('runner.noName')}
                  </span>
                </p>
                {participantId && (
                  <span
                    className="font-mono text-xs font-bold px-2 py-0.5 rounded-md"
                    style={{
                      background: 'var(--bg-primary)',
                      border: '1px solid var(--border-default)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {participantId}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Status badge & Top Cancel Session button */}
        <div className="flex items-start gap-3">
          {canCancel && (
            <button
              id="btn-cancel-session-top"
              type="button"
              onClick={() => setCancelOpen(true)}
              disabled={loading !== null}
              className="btn text-xs font-bold px-3 py-2 flex items-center gap-1.5 transition-all"
              style={{
                background: 'rgba(239, 68, 68, 0.1)',
                color: '#ef4444',
                border: '1px solid rgba(239, 68, 68, 0.35)',
              }}
              title={t('controller.cancelSessionTooltip')}
            >
              <Ban className="w-3.5 h-3.5" />
              {t('controller.cancelSessionBtn')}
            </button>
          )}

          <div className="flex flex-col items-end gap-1">
            <span className={meta.badgeClass}>
              <meta.Icon className={`w-3 h-3 mr-1 ${isRunning ? 'animate-spin' : ''}`} />
              {t(`status.${status}`)}
            </span>
            <span className="flex items-center gap-1 text-xs" style={{ color: pollOk ? 'var(--text-muted)' : 'var(--color-danger)' }}>
              {pollOk ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {pollOk ? t('controller.connected') : t('controller.disconnected')}
            </span>
          </div>
        </div>
      </div>

      {/* ── Sequence Navigation & Direct Gesture Switcher ─────────────────── */}
      {sequence && sequence.totalGestures > 1 && (
        <div
          className="rounded-xl overflow-hidden"
          style={{
            background: 'rgba(20, 184, 166, 0.08)',
            border: '1px solid rgba(20, 184, 166, 0.28)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs uppercase tracking-wider font-bold" style={{ color: 'var(--color-accent)' }}>
                {t('controller.sequence')}
              </span>
              <span className="text-sm font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {t('controller.gestureOf', { current: sequence.currentGestureIndex, total: sequence.totalGestures })}
              </span>
              <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                {t('controller.completedCount', { count: sequence.completedGestures })}
              </span>
              <HelpTooltip
                title={t('controller.eyebrow')}
                text={t('tooltip.sessionControls')}
                doc="manual"
                section={7}
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {sequence.prevSessionId && (
                <Link
                  href={`/admin/sessions/${sequence.prevSessionId}`}
                  className="btn btn-secondary text-xs py-1.5 px-2.5 flex items-center gap-1"
                >
                  <ChevronLeft size={14} />
                  {t('controller.prev')}
                </Link>
              )}
              {sequence.nextSessionId && (
                <Link
                  href={`/admin/sessions/${sequence.nextSessionId}`}
                  className="btn btn-secondary text-xs py-1.5 px-2.5 flex items-center gap-1"
                  style={{ color: 'var(--color-accent)', borderColor: 'rgba(20, 184, 166, 0.4)' }}
                >
                  {t('controller.next')}
                  <ChevronRight size={14} />
                </Link>
              )}
              <button
                type="button"
                onClick={() => setSelectorOpen((o) => !o)}
                className="btn btn-secondary text-xs py-1.5 px-2.5 flex items-center gap-1"
                aria-expanded={selectorOpen}
              >
                <Layers size={13} />
                {t('controller.selectGestureBtn')}
                {selectorOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </div>
          </div>

          {/* Expandable Gesture Picker Grid */}
          {selectorOpen && sequence.items.length > 0 && (
            <div
              className="px-3.5 pb-3.5 pt-2 border-t grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2"
              style={{ borderColor: 'rgba(20, 184, 166, 0.2)' }}
            >
              {sequence.items.map((item) => {
                const isCurrent = item.id === sessionId
                const itemStatus = isCurrent ? status : item.status
                const itemMeta = STATUS_META[itemStatus] ?? STATUS_META.pending
                const itemLabel = getGestureLabel(item.gestureName, item.gestureLabel)
                return (
                  <Link
                    key={item.id}
                    href={`/admin/sessions/${item.id}`}
                    className="rounded-lg px-2.5 py-2 text-left transition-all flex items-center gap-2"
                    style={{
                      background: isCurrent ? 'var(--bg-card)' : 'var(--bg-primary)',
                      border: isCurrent
                        ? '1.5px solid var(--color-accent)'
                        : '1px solid var(--border-default)',
                    }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: itemMeta.dotColor }}
                      title={t(`status.${itemStatus}`)}
                    />
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-xs font-bold truncate"
                        style={{ color: isCurrent ? 'var(--color-accent)' : 'var(--text-primary)' }}
                      >
                        #{item.order} {itemLabel}
                      </p>
                      <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {t(`status.${itemStatus}`)}
                      </p>
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Live Participant Screen Mirror / Status Monitor ──────────────── */}
      <div
        className="rounded-xl p-4 space-y-3"
        style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
            <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
              {t('controller.participantMonitorTitle')}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Action Signal Quality Warning Toggle (syncs live to Participant Screen) */}
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={toggleActionSignalGuard}
                aria-pressed={actionSignalGuard}
                title={t('signalGuard.toggleTooltip')}
                className="px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer border"
                style={
                  actionSignalGuard
                    ? {
                        background: 'rgba(245, 158, 11, 0.16)',
                        color: '#f59e0b',
                        borderColor: 'rgba(245, 158, 11, 0.45)',
                      }
                    : {
                        background: 'var(--bg-card)',
                        color: 'var(--text-muted)',
                        borderColor: 'var(--border-default)',
                      }
                }
              >
                {actionSignalGuard ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ShieldOff className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {t('signalGuard.label')}: {actionSignalGuard ? t('common.on') : t('common.off')}
                </span>
              </button>
              <HelpTooltip
                title={t('signalGuard.label')}
                text={t('tooltip.actionSignalGuard')}
                doc="manual"
                section={7}
                size={12}
              />
            </div>

            <span
              className="px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1.5"
              style={
                participantState
                  ? { background: 'rgba(16, 185, 129, 0.14)', color: '#10b981' }
                  : { background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }
              }
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${participantState ? 'animate-ping' : ''}`}
                style={{ background: participantState ? '#10b981' : '#f59e0b' }}
              />
              {participantState
                ? t('controller.participantScreenOnline')
                : t('controller.participantScreenOffline')}
            </span>
          </div>
        </div>

        {participantState ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Current Screen / Phase Pill */}
              <div className="flex items-center gap-2 flex-wrap">
                {participantState.screenState === 'waiting' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-bold bg-cyan-500/15 text-cyan-400 border border-cyan-500/30">
                    ⏳ {t('controller.participantWaiting')}
                  </span>
                )}
                {participantState.screenState === 'countdown' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-black bg-indigo-500/20 text-indigo-400 border border-indigo-500/40">
                    ⏱{' '}
                    {participantState.countdownKind === 'action'
                      ? t('runner.actionStarts')
                      : t('runner.getReady')}{' '}
                    ({participantState.countdownValue ?? '...'})
                  </span>
                )}
                {participantState.screenState === 'paused' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-black bg-amber-500/20 text-amber-500 border border-amber-500/40">
                    ⏸ {t('runner.pausedTitle')}
                  </span>
                )}
                {participantState.screenState === 'running' && participantState.phase === 'PREPARATION' && (
                  <span
                    className="px-3 py-1 rounded-lg text-xs font-black text-white"
                    style={{ background: '#2563eb' }}
                  >
                    {t('phase.bannerPrep')} · {t('runner.exampleActionOverlay')}
                  </span>
                )}
                {participantState.screenState === 'running' && participantState.phase === 'ACTION' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-black bg-emerald-600 text-white">
                    {t('phase.bannerAction')}
                  </span>
                )}
                {participantState.screenState === 'running' && participantState.phase === 'REST' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-black bg-amber-500 text-white">
                    {t('phase.bannerRest')}
                  </span>
                )}
                {participantState.screenState === 'finished' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                    ✓ {t('runner.finishedTitle')}
                  </span>
                )}
                {participantState.screenState === 'aborted-remote' && (
                  <span className="px-3 py-1 rounded-lg text-xs font-bold bg-rose-500/15 text-rose-500 border border-rose-500/30">
                    🛑 {t('runner.abortedTitle')}
                  </span>
                )}

                {/* Video Playback Indicator */}
                {participantState.screenState === 'running' && (
                  <span
                    className="px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1"
                    style={{
                      background: participantState.videoPlaying
                        ? 'rgba(16, 185, 129, 0.14)'
                        : 'rgba(245, 158, 11, 0.14)',
                      color: participantState.videoPlaying ? '#10b981' : '#f59e0b',
                    }}
                  >
                    <Film className="w-3 h-3" />
                    {participantState.videoPlaying
                      ? t('controller.videoPlaying')
                      : t('controller.videoBuffering')}
                  </span>
                )}
              </div>

              {/* Rep + Timer readout */}
              {(participantState.screenState === 'running' ||
                participantState.screenState === 'paused' ||
                participantState.screenState === 'countdown') && (
                <div className="flex items-center gap-3 font-mono text-xs font-bold">
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {t('phase.repetitions')}:{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {participantState.repetition}/{participantState.totalRepetitions}
                    </strong>
                  </span>
                  <span className="text-sm font-black" style={{ color: 'var(--color-accent)' }}>
                    {participantState.timeRemainingSec.toFixed(1)}s
                  </span>
                </div>
              )}
            </div>

            {/* Live Phase Progress Bar */}
            {participantState.screenState === 'running' && participantState.phaseDurationSec > 0 && (
              <div className="w-full h-2 rounded-full overflow-hidden" style={{ background: 'var(--bg-card)' }}>
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        0,
                        ((participantState.phaseDurationSec - participantState.timeRemainingSec) /
                          participantState.phaseDurationSec) *
                          100,
                      ),
                    )}%`,
                    background:
                      participantState.phase === 'PREPARATION'
                        ? '#2563eb'
                        : participantState.phase === 'ACTION'
                        ? '#10b981'
                        : '#f59e0b',
                  }}
                />
              </div>
            )}

            {/* Flagged ACTION repetitions summary (even between reps) */}
            {actionSignalGuard &&
              effectiveLiveAlert &&
              effectiveLiveAlert.flaggedReps.length > 0 && (
                <div
                  className="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold"
                  style={{
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.35)',
                    color: '#f59e0b',
                  }}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {t('signalGuard.flaggedRepsLabel', {
                      reps: effectiveLiveAlert.flaggedReps.map((r) => `#${r}`).join(', '),
                    })}
                  </span>
                </div>
              )}
          </div>
        ) : (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {t('controller.participantScreenHintOffline')}
          </p>
        )}

        {/* Active Live Signal Quality Warning Banner (Admin Control Panel) */}
        {actionSignalGuard && activeAlertType !== 'NONE' && effectiveLiveAlert && (
          <div
            role="alert"
            className="rounded-xl px-4 py-3 flex items-start gap-3 text-xs animate-fade-in"
            style={
              activeAlertType === 'POSSIBLY_REST'
                ? {
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1.5px solid rgba(245, 158, 11, 0.6)',
                    color: '#f59e0b',
                  }
                : {
                    background: 'rgba(239, 68, 68, 0.14)',
                    border: '1.5px solid rgba(239, 68, 68, 0.6)',
                    color: '#ef4444',
                  }
            }
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 animate-pulse" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-extrabold uppercase tracking-wider">
                {activeAlertType === 'POSSIBLY_REST'
                  ? t('signalGuard.possiblyRestTitle')
                  : activeAlertType === 'SENSOR_CONTACT'
                  ? t('signalGuard.contactFaultTitle', {
                      pins: effectiveLiveAlert.affectedPins.join(', ') || 'A0–A5',
                    })
                  : participantState?.phase === 'ACTION'
                  ? t('signalGuard.noDataActionTitle')
                  : t('runner.hwWarningTitle')}
              </p>
              <p style={{ color: 'var(--text-secondary)' }}>
                {activeAlertType === 'POSSIBLY_REST'
                  ? t('signalGuard.possiblyRestDesc')
                  : activeAlertType === 'SENSOR_CONTACT'
                  ? t('signalGuard.contactFaultDesc')
                  : t('signalGuard.noDataDesc')}
              </p>
              {effectiveLiveAlert.actionRms !== null && (
                <p className="font-mono text-[11px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  {effectiveLiveAlert.restBaselineRms !== null && effectiveLiveAlert.ratio !== null
                    ? t('signalGuard.rmsComparison', {
                        action: effectiveLiveAlert.actionRms.toFixed(1),
                        rest: effectiveLiveAlert.restBaselineRms.toFixed(1),
                        ratio: effectiveLiveAlert.ratio.toFixed(2),
                      })
                    : t('signalGuard.rmsOnly', {
                        action: effectiveLiveAlert.actionRms.toFixed(1),
                      })}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Participant screen link ────────────────────────────────────────── */}
      <div
        className="rounded-xl p-4 space-y-3"
        style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
      >
        <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          {t('controller.participantScreen')}
        </p>
        <div className="flex items-center gap-2">
          <code
            className="flex-1 text-xs font-mono px-3 py-2 rounded-lg truncate"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', color: 'var(--color-accent)' }}
          >
            /session/{sessionId}
          </code>
          <button
            className="btn btn-ghost text-xs px-2 py-1.5 shrink-0"
            onClick={handleCopyUrl}
          >
            {copied ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
          </button>
          <button
            className="btn btn-ghost text-xs px-2 py-1.5 shrink-0 flex items-center gap-1"
            onClick={openParticipantScreen}
          >
            <Monitor className="w-4 h-4" />
            <span className="hidden sm:inline">{t('controller.open')}</span>
          </button>
        </div>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {t('controller.screenHint')}
        </p>
        <div className="flex items-center gap-2 pt-1">
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Session ID:</span>
          <span
            className="font-mono text-xs px-2 py-1 rounded select-all"
            style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', color: 'var(--text-primary)' }}
          >
            {sessionId}
          </span>
        </div>
      </div>

      {/* ── Config summary ────────────────────────────────────────────────── */}
      <div
        className="grid grid-cols-4 gap-2 rounded-xl p-4"
        style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
      >
        {[
          { label: t('phase.preparation'), value: `${config.preparationDuration}s`, color: 'var(--color-preparation)' },
          { label: t('phase.action'),      value: `${config.actionDuration}s`,      color: 'var(--color-action)' },
          { label: t('phase.rest'),        value: `${config.restDuration}s`,        color: 'var(--color-rest)' },
          { label: t('phase.repetitions'), value: `${config.repetitionCount}×`,     color: 'var(--color-accent)' },
        ].map(({ label, value, color }) => (
          <div key={label} className="text-center">
            <p className="text-xs mb-0.5" style={{ color: 'var(--text-muted)' }}>{label}</p>
            <p className="text-lg font-bold" style={{ color }}>{value}</p>
          </div>
        ))}
      </div>

      {/* ── Estimated total time ──────────────────────────────────────────── */}
      <p className="text-xs text-center" style={{ color: 'var(--text-muted)' }}>
        {t('controller.estDuration')}{' '}
        <span style={{ color: 'var(--text-secondary)' }}>
          ~{Math.ceil(totalSeconds / 60)} {t('controller.minutes')} ({totalSeconds}s)
        </span>
        {' · '}
        {t('dashboard.colGesture')}:{' '}
        <span style={{ color: 'var(--text-secondary)' }}>{gestureName}</span>
      </p>

      {/* ── Live 6-Channel EMG Signal Monitor (Admin) ─────────────────────── */}
      {!isTerminal && (
        <LiveSignalPlot
          mode="compact"
          defaultView="amp"
          title={
            isRunning
              ? t('controller.liveRunningTitle')
              : isPaused
              ? t('controller.livePausedTitle')
              : t('controller.livePendingTitle')
          }
          collapsible
          onTelemetry={handleAdminTelemetry}
          alertLevel={activeAlertType}
          alertBadgeText={activeAlertBadgeText}
        />
      )}

      {/* ── Error banner ──────────────────────────────────────────────────── */}
      {error && (
        <div
          className="flex items-center gap-2 rounded-xl px-4 py-3 text-sm"
          style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444' }}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* ── Control buttons ───────────────────────────────────────────────── */}
      {isTerminal ? (
        <div className="space-y-3">
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-sm"
            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
          >
            <div className="flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
              <meta.Icon className="w-4 h-4" />
              <span>{t('controller.sessionEnded', { status: t(`status.${status}`).toLowerCase() })}</span>
            </div>

            <div className="flex items-center gap-2">
              {sequence?.prevSessionId && (
                <Link
                  href={`/admin/sessions/${sequence.prevSessionId}`}
                  className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  {t('controller.backPrevGesture')}
                </Link>
              )}
              <button
                id="btn-restart-session-terminal"
                type="button"
                onClick={() => setRestartOpen(true)}
                disabled={loading !== null}
                className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
                style={{ color: 'var(--color-accent)', borderColor: 'rgba(20, 184, 166, 0.4)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('controller.restartBtn')}
              </button>
            </div>
          </div>

          {sequence?.nextSessionId && (
            <Link
              href={`/admin/sessions/${sequence.nextSessionId}`}
              className="btn btn-primary w-full py-3.5 text-sm font-bold flex items-center justify-center gap-2 shadow-lg transition-all"
            >
              {t('controller.nextGestureBtn', { next: sequence.currentGestureIndex + 1, total: sequence.totalGestures })}
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2.5">
            {/* Start (when pending) OR Pause (when running) OR Continue (when paused) */}
            {canStart && (
              <button
                id="btn-start-session"
                className="btn btn-primary flex-1 min-w-[160px] text-base py-3"
                onClick={handleStart}
                disabled={loading !== null}
                aria-label={t('controller.startBtn')}
              >
                {loading === 'start' ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                {loading === 'start' ? t('controller.starting') : t('controller.startBtn')}
              </button>
            )}

            {isRunning && (
              <button
                id="btn-pause-session"
                type="button"
                className="btn flex-1 min-w-[140px] text-base py-3 font-bold transition-all"
                onClick={handlePause}
                disabled={loading !== null}
                style={{
                  background: 'rgba(245, 158, 11, 0.14)',
                  color: '#f59e0b',
                  border: '1px solid rgba(245, 158, 11, 0.45)',
                }}
              >
                {loading === 'pause' ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Pause className="w-4 h-4" />
                )}
                {loading === 'pause' ? t('controller.pausing') : t('controller.pauseBtn')}
              </button>
            )}

            {isPaused && (
              <button
                id="btn-continue-session"
                type="button"
                className="btn btn-primary flex-1 min-w-[140px] text-base py-3 font-bold"
                onClick={handleContinue}
                disabled={loading !== null}
              >
                {loading === 'resume' ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                {loading === 'resume' ? t('controller.continuing') : t('controller.continueBtn')}
              </button>
            )}

            {/* Restart (when running or paused) */}
            {canRestart && (
              <button
                id="btn-restart-session"
                type="button"
                className="btn btn-secondary text-sm py-3 px-4 font-semibold flex items-center justify-center gap-1.5"
                onClick={() => setRestartOpen(true)}
                disabled={loading !== null}
              >
                <RotateCcw className="w-4 h-4" />
                {t('controller.restartBtn')}
              </button>
            )}

            {/* Stop / Abort */}
            <button
              id="btn-abort-session"
              className="btn flex-1 min-w-[140px] text-base py-3 transition-all duration-200"
              onClick={handleAbortClick}
              disabled={!canAbort || loading !== null}
              aria-label={confirmAbort ? t('controller.confirmAbortBtn') : t('controller.abortBtn')}
              style={
                confirmAbort
                  ? { background: 'rgba(239,68,68,0.25)', color: '#ef4444', borderColor: '#ef4444' }
                  : { background: 'rgba(239,68,68,0.08)', color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }
              }
            >
              {loading === 'abort' ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Square className="w-4 h-4" />
              )}
              {loading === 'abort'
                ? t('controller.aborting')
                : confirmAbort
                ? t('controller.confirmAbortBtn')
                : t('controller.abortBtn')}
            </button>
          </div>

          {confirmAbort && (
            <p className="text-xs text-center animate-fade-in" style={{ color: '#f59e0b' }}>
              {t('controller.abortHint')}
            </p>
          )}
        </div>
      )}

      {/* Status banners */}
      {isRunning && (
        <div
          className="rounded-xl px-4 py-3 text-sm text-center"
          style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)', color: '#10b981' }}
        >
          {t('controller.runningBanner')}
        </div>
      )}

      {isPaused && (
        <div
          className="rounded-xl px-4 py-3 text-sm text-center font-semibold"
          style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.35)', color: '#f59e0b' }}
        >
          {t('controller.pausedBanner')}
        </div>
      )}

      {/* ── End-of-Session Data Summary & Direct Completeness Audit ───────── */}
      {isTerminal && (
        <div
          className="rounded-2xl overflow-hidden animate-fade-in"
          style={{
            background: 'var(--bg-primary)',
            border: '1px solid var(--border-default)',
          }}
        >
          {/* Header */}
          <div
            className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b"
            style={{ borderColor: 'var(--border-default)' }}
          >
            <div className="flex items-center gap-2.5">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{ background: 'rgba(20, 184, 166, 0.14)', color: 'var(--color-accent)' }}
              >
                <ListChecks className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {t('controller.auditSummaryTitle')}
                </h3>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {t('controller.auditSummarySubtitle')}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { fetchStatus(true); fetchAudit() }}
                disabled={auditLoading}
                className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                {t('audit.refresh')}
              </button>
              <Link
                href={`/admin/status?id=${encodeURIComponent(participantId || sessionId)}`}
                className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
                style={{ color: 'var(--color-accent)' }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {t('controller.openFullAudit')}
              </Link>
              <button
                type="button"
                onClick={() => setAuditOpen((o) => !o)}
                className="btn btn-ghost text-xs p-1.5"
                aria-expanded={auditOpen}
                title={auditOpen ? t('common.collapse') : t('common.expand')}
              >
                {auditOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {auditOpen && (
            <div className="p-5 space-y-5">
              {/* Current Gesture Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div
                  className="rounded-xl p-3.5"
                  style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)' }}
                >
                  <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {t('controller.summaryEmgSamples')}
                  </p>
                  <p className="text-xl font-black font-mono mt-1" style={{ color: 'var(--text-primary)' }}>
                    {counts.emgRecords.toLocaleString()}
                  </p>
                </div>

                <div
                  className="rounded-xl p-3.5"
                  style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)' }}
                >
                  <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {t('controller.summaryActionCompleteness')}
                  </p>
                  <p
                    className="text-xl font-black font-mono mt-1"
                    style={{
                      color:
                        (currentGestureAudit?.completenessPct ?? 0) >= 75
                          ? '#10b981'
                          : '#f59e0b',
                    }}
                  >
                    {currentGestureAudit ? `${currentGestureAudit.completenessPct}%` : auditLoading ? '...' : '0%'}
                  </p>
                </div>

                <div
                  className="rounded-xl p-3.5"
                  style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)' }}
                >
                  <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {t('controller.summaryEvents')}
                  </p>
                  <p className="text-xl font-black font-mono mt-1" style={{ color: 'var(--text-primary)' }}>
                    {counts.events.toLocaleString()}
                  </p>
                </div>

                <div
                  className="rounded-xl p-3.5"
                  style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)' }}
                >
                  <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {t('controller.summaryVerdict')}
                  </p>
                  <div className="mt-1.5">
                    {auditLoading && !currentGestureAudit ? (
                      <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>...</span>
                    ) : status === 'completed' && currentGestureAudit && currentGestureAudit.rating !== 'NEEDS_RETAKE' ? (
                      <span className="badge badge-success text-xs font-bold">
                        <CheckCircle2 className="w-3 h-3 mr-1" />
                        {t('controller.auditComplete')}
                      </span>
                    ) : (
                      <span className="badge badge-danger text-xs font-bold">
                        <AlertTriangle className="w-3 h-3 mr-1" />
                        {t('controller.auditIncomplete')}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Action row for current gesture signal inspection */}
              {counts.emgRecords > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {currentGestureAudit
                      ? `${t('audit.colSamples')}: ${currentGestureAudit.activeSamples.toLocaleString()} / ${currentGestureAudit.targetSamples.toLocaleString()}`
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => setSignalModal({ sessionId, label: displayGestureLabel })}
                    className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
                    style={{ color: 'var(--color-accent)', borderColor: 'rgba(20, 184, 166, 0.4)' }}
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {t('controller.viewRecordedSignal')}
                  </button>
                </div>
              )}

              {/* Direct Per-Gesture Audit Checklist */}
              {auditRowsToDisplay.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs uppercase tracking-wider font-bold" style={{ color: 'var(--text-secondary)' }}>
                      {t('controller.directAuditListTitle')}
                    </h4>
                    <div className="flex items-center gap-3 text-xs font-semibold">
                      <span className="text-emerald-500">
                        ✓ {sequenceCompletedAuditCount} {t('controller.auditComplete')}
                      </span>
                      <span className={sequenceIncompleteAuditCount > 0 ? 'text-amber-500' : 'text-emerald-500'}>
                        {sequenceIncompleteAuditCount > 0 ? '⚠' : '✓'} {sequenceIncompleteAuditCount} {t('controller.auditIncomplete')}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                    {auditRowsToDisplay.map((row) => {
                      const rowLabel = getGestureLabel(row.gestureName, row.gestureLabel)
                      return (
                        <div
                          key={`${row.order}-${row.sessionId ?? row.gestureName}`}
                          className="rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          style={{
                            background: 'var(--bg-card)',
                            border: row.isCurrent
                              ? '1.5px solid var(--color-accent)'
                              : '1px solid var(--border-default)',
                          }}
                        >
                          <div className="flex items-center gap-2.5 min-w-[160px] flex-1">
                            <span
                              className="w-6 h-6 rounded-md font-mono font-bold flex items-center justify-center shrink-0 text-[11px]"
                              style={{ background: 'var(--bg-primary)', color: 'var(--text-muted)' }}
                            >
                              #{row.order}
                            </span>
                            <div className="min-w-0">
                              <p className="font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                                {rowLabel}
                              </p>
                              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {row.status === 'NOT_RECORDED'
                                  ? t('controller.notRecorded')
                                  : t(`status.${row.status}`)}{' '}
                                · {row.completenessPct}% ({row.activeSamples.toLocaleString()} {t('signalModal.samples')})
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            {actionSignalGuard && row.signalWarning === 'POSSIBLY_REST' && (
                              <span
                                className="badge text-[10px] font-bold"
                                style={{
                                  background: 'rgba(245, 158, 11, 0.18)',
                                  color: '#f59e0b',
                                  border: '1px solid rgba(245, 158, 11, 0.45)',
                                }}
                                title={t('signalGuard.possiblyRestDesc')}
                              >
                                <AlertTriangle className="w-3 h-3 mr-1" />
                                {t('signalGuard.auditPossiblyRestShort', {
                                  ratio: row.actionRestRatio !== null ? `${row.actionRestRatio.toFixed(2)}×` : '≈1×',
                                })}
                              </span>
                            )}
                            {actionSignalGuard && row.signalWarning === 'SENSOR_CONTACT' && (
                              <span
                                className="badge badge-danger text-[10px] font-bold"
                                title={t('signalGuard.contactFaultDesc')}
                              >
                                <AlertTriangle className="w-3 h-3 mr-1" />
                                {t('signalGuard.badgeContact')}
                              </span>
                            )}
                            {row.isComplete ? (
                              <span className="badge badge-success text-[11px] font-bold">
                                <CheckCircle2 className="w-3 h-3 mr-1" />
                                {t('controller.auditComplete')}
                              </span>
                            ) : row.status === 'pending' || row.status === 'NOT_RECORDED' ? (
                              <span className="badge badge-warning text-[11px] font-bold">
                                <Clock className="w-3 h-3 mr-1" />
                                {t('controller.auditPending')}
                              </span>
                            ) : (
                              <span className="badge badge-danger text-[11px] font-bold">
                                <AlertTriangle className="w-3 h-3 mr-1" />
                                {t('controller.auditIncomplete')}
                              </span>
                            )}

                            {row.sessionId && row.actualActionSamples > 0 && (
                              <button
                                type="button"
                                onClick={() => setSignalModal({ sessionId: row.sessionId!, label: rowLabel })}
                                className="btn btn-ghost text-[11px] px-2 py-1"
                                title={t('audit.viewSignalTooltip')}
                              >
                                <Activity className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {row.sessionId && !row.isCurrent && (
                              <Link
                                href={`/admin/sessions/${row.sessionId}`}
                                className="btn btn-secondary text-[11px] px-2.5 py-1 font-semibold"
                              >
                                {row.isComplete ? t('history.control') : t('audit.retake')}
                              </Link>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Restart Gesture Confirmation Dialog ───────────────────────────── */}
      <dialog
        ref={restartDialogRef}
        aria-labelledby="restart-session-dialog-title"
        onCancel={(e) => {
          e.preventDefault()
          if (loading !== 'restart') setRestartOpen(false)
        }}
        onClick={(e) => {
          if (e.target === restartDialogRef.current && loading !== 'restart') {
            setRestartOpen(false)
          }
        }}
        className="m-auto p-0 rounded-2xl max-w-md w-[calc(100%-2rem)] bg-transparent backdrop:bg-black/70 backdrop:backdrop-blur-xs"
      >
        <div
          className="rounded-2xl p-6 space-y-4 shadow-2xl"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center"
              style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' }}
            >
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 id="restart-session-dialog-title" className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                {t('controller.restartDialogTitle')}
              </h3>
              <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {t('controller.restartDialogBody', { gesture: displayGestureLabel })}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-secondary text-sm px-3.5 py-2"
              onClick={() => setRestartOpen(false)}
              disabled={loading === 'restart'}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => handleConfirmRestart(false)}
              disabled={loading === 'restart'}
              className="btn btn-secondary text-sm font-semibold px-3.5 py-2"
              style={{ color: 'var(--color-accent)', borderColor: 'rgba(20, 184, 166, 0.4)' }}
            >
              {t('controller.restartToWaitingBtn')}
            </button>
            <button
              id="btn-confirm-restart-now"
              type="button"
              onClick={() => handleConfirmRestart(true)}
              disabled={loading === 'restart'}
              className="btn btn-primary text-sm font-bold px-4 py-2 flex items-center gap-1.5"
            >
              {loading === 'restart' ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              {loading === 'restart' ? t('controller.restarting') : t('controller.restartNowBtn')}
            </button>
          </div>
        </div>
      </dialog>

      {/* ── Cancel Session Confirmation Dialog ────────────────────────────── */}
      <dialog
        ref={cancelDialogRef}
        aria-labelledby="cancel-session-dialog-title"
        onCancel={(e) => {
          e.preventDefault()
          if (loading !== 'cancel') setCancelOpen(false)
        }}
        onClick={(e) => {
          if (e.target === cancelDialogRef.current && loading !== 'cancel') {
            setCancelOpen(false)
          }
        }}
        className="m-auto p-0 rounded-2xl max-w-md w-[calc(100%-2rem)] bg-transparent backdrop:bg-black/70 backdrop:backdrop-blur-xs"
      >
        <div
          className="rounded-2xl p-6 space-y-4 shadow-2xl"
          style={{
            background: 'var(--bg-card)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            color: 'var(--text-primary)',
          }}
        >
          <div className="flex items-start gap-3">
            <div
              className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center"
              style={{ background: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' }}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 id="cancel-session-dialog-title" className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                {t('controller.cancelDialogTitle')}
              </h3>
              <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {t('controller.cancelDialogBody')}
              </p>
            </div>
          </div>

          {sequence && sequence.totalGestures > 1 && (
            <div
              className="rounded-xl p-3.5 text-xs space-y-1.5"
              style={{
                background: 'var(--bg-primary)',
                border: '1px solid var(--border-default)',
              }}
            >
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>{t('controller.cancelKeptLabel')}</span>
                <span className="font-bold text-emerald-500">
                  {sequence.completedGestures} {t('dashboard.colGesture')}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--text-secondary)' }}>{t('controller.cancelRemovedLabel')}</span>
                <span className="font-bold text-rose-500">
                  {Math.max(1, sequence.totalGestures - sequence.completedGestures)} {t('dashboard.colGesture')}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              className="btn btn-secondary text-sm px-4 py-2"
              onClick={() => setCancelOpen(false)}
              disabled={loading === 'cancel'}
            >
              {t('controller.keepSessionBtn')}
            </button>
            <button
              id="btn-confirm-cancel-session"
              type="button"
              onClick={handleConfirmCancelSession}
              disabled={loading === 'cancel'}
              className="btn text-sm font-bold px-4 py-2 flex items-center gap-1.5"
              style={{
                background: '#ef4444',
                color: '#ffffff',
                borderColor: '#ef4444',
              }}
            >
              {loading === 'cancel' ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Ban className="w-4 h-4" />
              )}
              {loading === 'cancel' ? t('controller.cancelling') : t('controller.confirmCancelBtn')}
            </button>
          </div>
        </div>
      </dialog>

      {/* ── Inline Full-Session Signal Viewer Modal ───────────────────────── */}
      <SessionSignalModal
        sessionId={signalModal?.sessionId ?? null}
        gestureLabel={signalModal?.label}
        defaultShowActionWarnings={actionSignalGuard}
        onClose={() => setSignalModal(null)}
      />
    </div>
  )
}
