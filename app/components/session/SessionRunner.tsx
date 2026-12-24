'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import type { PhaseType, SessionEvent } from '@/app/lib/types'
import { CheckCircle2, ArrowLeftRight, AlertTriangle, ShieldAlert, ShieldOff } from 'lucide-react'
import LiveSignalPlot, { type LiveTelemetry } from '@/app/components/emg/LiveSignalPlot'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import LanguageSwitcher from '@/app/components/i18n/LanguageSwitcher'
import VideoMidThumbnail, { preloadVideoMidThumbnail } from '@/app/components/session/VideoMidThumbnail'
import SessionSwitcherModal from '@/app/components/session/SessionSwitcherModal'
import { useAnnouncer } from '@/app/components/a11y/SrAnnouncer'
import { DEFAULT_REST_MEDIA_URL, isImageMediaUrl } from '@/app/lib/media'
import {
  createBaselineTracker,
  evaluateLiveSignal,
  updateRestBaseline,
  type RestBaselineTracker,
  type SignalAlertSnapshot,
} from '@/app/lib/signal-quality'

interface SessionData {
  id: string
  status: 'pending' | 'running' | 'paused' | 'completed' | 'aborted'
  startedAt?: string | null
  participantId?: string | null
  participantName: string | null
  gesture: {
    id: string
    name: string
    label: string
    videoUrl: string | null
  }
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
  }
}

const PHASE_COLORS: Record<PhaseType, { bg: string; border: string; glow: string; text: string; label: string }> = {
  PREPARATION: {
    bg: 'rgba(29, 78, 216, 0.34)', // Vivid Royal Blue
    border: '#2563eb',
    glow: '0 0 45px rgba(37, 99, 235, 0.5), 0 0 90px rgba(29, 78, 216, 0.28)',
    text: '#3b82f6',
    label: 'PERSIAPAN',
  },
  ACTION: {
    bg: 'rgba(16, 185, 129, 0.25)', // Hijau gelap (opacity dinaikkan)
    border: 'rgba(16, 185, 129, 0.5)',
    glow: '0 0 40px rgba(16, 185, 129, 0.25), 0 0 80px rgba(16, 185, 129, 0.1)',
    text: '#10b981',
    label: 'AKSI — TAHAN POSE',
  },
  REST: {
    bg: 'rgba(245, 158, 11, 0.25)', // Orange kekuningan (opacity dinaikkan)
    border: 'rgba(245, 158, 11, 0.5)',
    glow: '0 0 40px rgba(245, 158, 11, 0.25), 0 0 80px rgba(245, 158, 11, 0.1)',
    text: '#f59e0b',
    label: 'ISTIRAHAT — RELAKSASI',
  },
}

// ── Python Bridge (local API, lihat emg_bridge.py) ───────────────────────────
const BRIDGE_BASE_URL = 'http://localhost:8000'
// Jangan kirim PUT /phase lebih sering dari ini KECUALI phase berubah (lihat
// reportPhaseToBridge) -- transition guard presisinya ditangani di bridge,
// throttle ini cuma mengurangi request HTTP redundan saat phase belum berubah.
const PHASE_REPORT_THROTTLE_MS = 100

function formatTime(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 100)
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(2, '0')}`
}

function toStreamableMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (url.startsWith('/videos/')) {
    const file = url.slice('/videos/'.length)
    if (file && !file.includes('/') && !file.includes('..')) {
      return `/api/media/${file}`
    }
  }
  return url
}

export default function SessionRunner({
  session,
  restMediaUrl = DEFAULT_REST_MEDIA_URL,
  initialActionSignalGuard = true,
}: {
  session: SessionData
  restMediaUrl?: string | null
  initialActionSignalGuard?: boolean
}) {
  const { t, getGestureLabel } = useI18n()
  const { announce } = useAnnouncer()
  const { config, gesture } = session
  const displayGestureLabel = getGestureLabel(gesture.name, gesture.label)
  const gestureMediaUrl = toStreamableMediaUrl(gesture.videoUrl)
  const normalizedRestMediaUrl = toStreamableMediaUrl(restMediaUrl)
  const gestureIsImage = isImageMediaUrl(gestureMediaUrl)
  const restIsImage = isImageMediaUrl(normalizedRestMediaUrl)

  // ── Core session state ─────────────────────────────────────────────────────
  const [phase, setPhase] = useState<PhaseType>('PREPARATION')
  const [repetition, setRepetition] = useState(1)
  const [isRunning, setIsRunning] = useState(false)
  const [isPaused, setIsPaused] = useState(false)
  const [isFinished, setIsFinished] = useState(false)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [actionSignalGuard, setActionSignalGuard] = useState(initialActionSignalGuard)
  const [signalAlert, setSignalAlert] = useState<SignalAlertSnapshot>({
    type: 'NONE',
    affectedPins: [],
    actionRms: null,
    restBaselineRms: null,
    ratio: null,
    flaggedReps: [],
    activeChannels: 0,
    enabledChannels: 0,
  })
  const restBaselineRef = useRef<RestBaselineTracker>(createBaselineTracker())
  const restLikeStreakRef = useRef(0)
  const flaggedRepsRef = useRef<number[]>([])
  const signalAlertRef = useRef<SignalAlertSnapshot>(signalAlert)
  useEffect(() => { signalAlertRef.current = signalAlert }, [signalAlert])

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
  const [finalAudit, setFinalAudit] = useState<{
    averageActionCompletenessPct: number
    lossPatternTitle: string
    lossPatternDescription: string
  } | null>(null)
  const [auditLoading, setAuditLoading] = useState(false)
  const [hwStatus, setHwStatus] = useState<{
    online: boolean
    deviceConnected: boolean
    isStreaming: boolean
    transport: string
    expectedSampleRateHz: number
    message: string
  }>({ online: true, deviceConnected: true, isStreaming: true, transport: 'usb', expectedSampleRateHz: 1000, message: '' })
  const hwStatusRef = useRef(hwStatus)
  useEffect(() => { hwStatusRef.current = hwStatus }, [hwStatus])

  // Poll hardware/bridge status every 2 seconds
  useEffect(() => {
    let isMounted = true
    const checkHw = async () => {
      try {
        const res = await fetch('/api/hardware/status', { cache: 'no-store' })
        if (res.ok && isMounted) {
          const d = await res.json()
          setHwStatus({
            online: !!d.bridgeOnline,
            deviceConnected: !!d.deviceConnected,
            isStreaming: !!d.isStreaming,
            transport: d.transport || 'usb',
            expectedSampleRateHz: typeof d.expectedSampleRateHz === 'number' ? d.expectedSampleRateHz : 1000,
            message: d.message || '',
          })
        }
      } catch {
        if (isMounted) {
          setHwStatus((prev) => ({ ...prev, online: false }))
        }
      }
    }

    checkHw()
    const timer = setInterval(checkHw, 2000)
    return () => {
      isMounted = false
      clearInterval(timer)
    }
  }, [])

  // ── Countdown states ───────────────────────────────────────────────────────
  // Pre-start countdown (3,2,1 setelah admin klik Mulai)
  const [startCountdown, setStartCountdown] = useState<number | null>(null)
  // Phase transition countdown (3,2,1 sebelum ACTION)
  const [phaseCountdown, setPhaseCountdown] = useState<number | null>(null)
  // Whether we're blocked waiting for phase countdown to finish
  const phaseCountdownPendingRef = useRef(false)

  // ── Admin control & connectivity ───────────────────────────────────────────
  // 'waiting' = poll DB for status=running, 'aborted-remote' = aborted by admin,
  // 'cancelled-remote' = cancelled & removed by admin
  const [screenState, setScreenState] = useState<'waiting' | 'countdown' | 'running' | 'aborted-remote' | 'cancelled-remote' | 'finished'>('waiting')

  // Preload mid-video thumbnail AND load both MP4s into in-RAM blob: URLs while
  // on the Waiting screen. Eliminates faststart=False moov seeks, HTTP Range
  // contention with 1000 Hz EMG uploads, and first-run buffering stalls.
  const [gestureBlobUrl, setGestureBlobUrl] = useState<string | null>(null)
  const [relaxBlobUrl, setRelaxBlobUrl] = useState<string | null>(null)

  useEffect(() => {
    preloadVideoMidThumbnail(gesture.videoUrl)

    let cancelled = false
    let gObjUrl: string | null = null
    let rObjUrl: string | null = null
    const ctrl = new AbortController()

    if (gestureMediaUrl && !gestureIsImage) {
      fetch(gestureMediaUrl, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.blob() : null))
        .then((blob) => {
          if (cancelled || !blob) return
          gObjUrl = URL.createObjectURL(blob)
          setGestureBlobUrl(gObjUrl)
        })
        .catch(() => {})
    }

    if (normalizedRestMediaUrl && !restIsImage) {
      fetch(normalizedRestMediaUrl, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.blob() : null))
        .then((blob) => {
          if (cancelled || !blob) return
          rObjUrl = URL.createObjectURL(blob)
          setRelaxBlobUrl(rObjUrl)
        })
        .catch(() => {})
    }

    return () => {
      cancelled = true
      ctrl.abort()
      if (gObjUrl) URL.revokeObjectURL(gObjUrl)
      if (rObjUrl) URL.revokeObjectURL(rObjUrl)
    }
  }, [gesture.videoUrl, gestureMediaUrl, gestureIsImage, normalizedRestMediaUrl, restIsImage])

  // ── Refs ───────────────────────────────────────────────────────────────────
  const eventsRef = useRef<SessionEvent[]>([])
  const startTimeRef = useRef<number>(0)
  const phaseStartRef = useRef<number>(0)
  const rafRef = useRef<number>(0)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const loadedMediaRoleRef = useRef<'gesture' | 'rest' | null>(null)
  const loadedMediaSrcRef = useRef<string | null>(null)
  const [relaxVideoError, setRelaxVideoError] = useState(false)
  const [videoPlayBlocked, setVideoPlayBlocked] = useState(false)
  const sessionStartedRef = useRef(false) // prevent double-start on re-render
  const repetitionRef = useRef(1) // mirror of repetition state, readable in callbacks without stale closure
  const phaseRef = useRef<PhaseType>('PREPARATION')
  const isPausedRef = useRef(false)
  const startedAtRef = useRef<string | null>(session.startedAt ?? null)
  const lastReportedPhaseRef = useRef<PhaseType | null>(null)
  const lastPhaseReportTimeRef = useRef(0)

  // Ref callback synchronously sets DOM `muted` & `playsinline` attributes before
  // Chromium evaluates autoplay policy (fixes React's known `<video muted>` omission).
  const attachVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el
    if (!el) {
      loadedMediaRoleRef.current = null
      loadedMediaSrcRef.current = null
      return
    }
    el.defaultMuted = true
    el.muted = true
    el.setAttribute('muted', '')
    el.playsInline = true
    el.setAttribute('playsinline', '')
    el.loop = true
    el.playbackRate = 1.0
  }, [])

  useEffect(() => {
    phaseRef.current = phase
    restLikeStreakRef.current = 0
  }, [phase])

  // Accessible screen-reader & XR live-region announcements on phase/state transitions
  // (never announces the 60fps millisecond timer to avoid speech-queue spam).
  const lastAnnouncedAlertRef = useRef<string>('NONE')
  useEffect(() => {
    if (screenState === 'countdown' && startCountdown !== null) {
      announce(`${t('runner.getReady')} ${startCountdown}, ${displayGestureLabel}`, 'polite')
    }
  }, [screenState, startCountdown, displayGestureLabel, announce, t])

  useEffect(() => {
    if (phaseCountdown !== null) {
      announce(`${t('runner.actionStarts')} ${phaseCountdown}`, 'polite')
    }
  }, [phaseCountdown, announce, t])

  useEffect(() => {
    if (screenState === 'running' && !isPaused && phaseCountdown === null) {
      const label =
        phase === 'PREPARATION'
          ? t('phase.bannerPrep')
          : phase === 'ACTION'
          ? t('phase.bannerAction')
          : t('phase.bannerRest')
      announce(
        `${label}. ${t('phase.repetitions')} ${repetition} / ${config.repetitionCount}. ${displayGestureLabel}.`,
        'polite',
      )
    } else if (screenState === 'running' && isPaused) {
      announce(t('runner.pausedTitle'), 'assertive')
    } else if (screenState === 'finished') {
      announce(`${t('runner.finishedTitle')}. ${displayGestureLabel}.`, 'polite')
    }
  }, [screenState, isPaused, phaseCountdown, phase, repetition, config.repetitionCount, displayGestureLabel, announce, t])

  useEffect(() => {
    const activeType =
      actionSignalGuard && screenState === 'running' && !isPaused && phaseCountdown === null
        ? signalAlert.type
        : 'NONE'
    if (activeType !== 'NONE' && activeType !== lastAnnouncedAlertRef.current) {
      const msg =
        activeType === 'POSSIBLY_REST'
          ? `${t('signalGuard.possiblyRestTitle')}. ${t('signalGuard.possiblyRestDesc')}`
          : activeType === 'SENSOR_CONTACT'
          ? `${t('signalGuard.contactFaultTitle', { pins: signalAlert.affectedPins.join(', ') || 'A0–A5' })}. ${t('signalGuard.contactFaultDesc')}`
          : t('signalGuard.noDataActionTitle')
      announce(msg, 'assertive')
    }
    lastAnnouncedAlertRef.current = activeType
  }, [actionSignalGuard, screenState, isPaused, phaseCountdown, signalAlert.type, signalAlert.affectedPins, announce, t])

  const handleLiveTelemetry = useCallback((tel: LiveTelemetry) => {
    const curPhase = phaseRef.current
    const activeRunning = screenState === 'running' && !isPausedRef.current && phaseCountdown === null

    if (activeRunning && (curPhase === 'PREPARATION' || curPhase === 'REST')) {
      restBaselineRef.current = updateRestBaseline(restBaselineRef.current, tel)
      restLikeStreakRef.current = 0
    } else if (!activeRunning) {
      // Warm up rest baseline while waiting before session starts
      restBaselineRef.current = updateRestBaseline(restBaselineRef.current, tel)
    }

    const phaseElapsedMs =
      activeRunning && phaseStartRef.current > 0
        ? Math.max(0, performance.now() - phaseStartRef.current)
        : 0

    const rawEval = evaluateLiveSignal({
      telemetry: tel,
      phase: activeRunning ? curPhase : null,
      phaseElapsedMs,
      baseline: restBaselineRef.current,
      flaggedReps: flaggedRepsRef.current,
    })

    // Debounce POSSIBLY_REST across 2 consecutive telemetry frames (~700 ms) so momentary dips don't flicker
    let finalType = rawEval.type
    if (rawEval.type === 'POSSIBLY_REST') {
      restLikeStreakRef.current += 1
      if (restLikeStreakRef.current < 2) {
        finalType = 'NONE'
      }
    } else if (rawEval.type === 'NONE') {
      restLikeStreakRef.current = 0
    }

    let nextFlagged = flaggedRepsRef.current
    if (activeRunning && curPhase === 'ACTION' && finalType !== 'NONE') {
      const rep = repetitionRef.current
      if (!nextFlagged.includes(rep)) {
        nextFlagged = [...nextFlagged, rep].sort((a, b) => a - b)
        flaggedRepsRef.current = nextFlagged
      }
    }

    const nextSnap: SignalAlertSnapshot = {
      ...rawEval,
      type: finalType,
      flaggedReps: nextFlagged,
    }

    const prev = signalAlertRef.current
    if (
      prev.type !== nextSnap.type ||
      prev.affectedPins.join(',') !== nextSnap.affectedPins.join(',') ||
      prev.flaggedReps.length !== nextSnap.flaggedReps.length ||
      prev.actionRms !== nextSnap.actionRms ||
      prev.restBaselineRms !== nextSnap.restBaselineRms
    ) {
      signalAlertRef.current = nextSnap
      setSignalAlert(nextSnap)
    }
  }, [screenState, phaseCountdown])

  // Direct DOM refs for timer & progress updates (avoids React re-render thrashing at 60fps)
  const timerBigRef = useRef<HTMLParagraphElement>(null)
  const timerSmallRef = useRef<HTMLSpanElement>(null)
  const phaseProgressBarRef = useRef<HTMLDivElement>(null)
  const timeRemainingRef = useRef<number>(config.preparationDuration)

  // Phase durations
  const getPhaseDuration = useCallback((p: PhaseType) => {
    switch (p) {
      case 'PREPARATION': return config.preparationDuration
      case 'ACTION': return config.actionDuration
      case 'REST': return config.restDuration
    }
  }, [config])

  // Log event
  const logEvent = useCallback((eventType: string, rep?: number, meta?: Record<string, unknown>) => {
    const event: SessionEvent = {
      eventType: eventType as SessionEvent['eventType'],
      repetitionNum: rep,
      clientTimestamp: Date.now(),
      metadata: {
        gestureName: gesture.name,
        gestureLabel: gesture.label,
        sessionId: session.id,
        ...meta,
      },
    }
    eventsRef.current.push(event)

    const GATEWAY_RELEVANT_EVENTS = ['PHASE_ACTION', 'SESSION_START', 'SESSION_END', 'SESSION_ABORT']
    if (GATEWAY_RELEVANT_EVENTS.includes(eventType)) {
      fetch('/api/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType,
          sessionId: session.id,
          gestureName: gesture.name,
          repetitionNum: rep,
          clientTimestamp: event.clientTimestamp,
        }),
      }).catch(() => {})
    }
  }, [gesture, session.id])

  // Report active phase to Python Bridge local API (Web-Driven Labeling).
  // Fire-and-forget: kegagalan di sini TIDAK boleh menghentikan Master Clock
  // Next.js -- bridge yang belum jalan tidak boleh menggagalkan sesi.
  const reportPhaseToBridge = useCallback((currentPhase: PhaseType) => {
    const now = performance.now()
    const phaseChanged = currentPhase !== lastReportedPhaseRef.current
    const throttleElapsed = now - lastPhaseReportTimeRef.current >= PHASE_REPORT_THROTTLE_MS

    // Selalu kirim segera saat phase BERUBAH (supaya transition guard di
    // bridge dapat sinyal secepat mungkin); throttle hanya saat phase SAMA.
    if (!phaseChanged && !throttleElapsed) return

    lastReportedPhaseRef.current = currentPhase
    lastPhaseReportTimeRef.current = now

    fetch(`${BRIDGE_BASE_URL}/phase`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, phase: currentPhase }),
    }).catch(() => {
      // Diamkan -- bridge mungkin belum dijalankan operator, itu tidak
      // boleh menghentikan linimasa Web yang sedang berjalan.
    })
  }, [session.id])

  const notifyBridgeSessionStart = useCallback(() => {
    fetch(`${BRIDGE_BASE_URL}/session/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id }),
    }).catch(() => {})
  }, [session.id])

  const notifyBridgeSessionEnd = useCallback(() => {
    fetch(`${BRIDGE_BASE_URL}/session/end`, { method: 'POST' }).catch(() => {})
  }, [])

  const ensureVideoPlaying = useCallback((el: HTMLVideoElement | null, resetToStart = false) => {
    if (!el) return
    el.defaultMuted = true
    el.muted = true
    el.setAttribute('muted', '')
    el.playsInline = true
    el.setAttribute('playsinline', '')
    el.loop = true
    el.playbackRate = 1.0
    if (resetToStart && el.readyState >= 1) {
      try {
        el.currentTime = 0
      } catch {
        // ignore seek error while still buffering
      }
    }
    if (el.readyState === 0 && el.networkState === 0 && el.src) {
      el.load()
    }
    const p = el.play()
    if (p && typeof p.then === 'function') {
      p.then(() => {
        setVideoPlayBlocked(false)
      }).catch((err: unknown) => {
        const name = err instanceof Error ? err.name : ''
        if (name === 'NotAllowedError') {
          setVideoPlayBlocked(true)
        }
      })
    }
  }, [])

  const notifyBridgeSessionPause = useCallback(() => {
    fetch(`${BRIDGE_BASE_URL}/session/pause`, { method: 'POST' }).catch(() => {})
  }, [])

  const notifyBridgeSessionResume = useCallback((resumePhase: PhaseType) => {
    fetch(`${BRIDGE_BASE_URL}/session/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.id, phase: resumePhase }),
    }).catch(() => {})
  }, [session.id])

  // Flush events to server
  const flushEvents = useCallback(async () => {
    if (eventsRef.current.length === 0) return
    const events = [...eventsRef.current]
    eventsRef.current = []
    try {
      await fetch(`/api/sessions/${session.id}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(events),
      })
    } catch {
      eventsRef.current = [...events, ...eventsRef.current]
    }
  }, [session.id])

  // Transition to next phase (with PREP→ACTION countdown)
  const nextPhase = useCallback((currentPhase: PhaseType, currentRep: number) => {
    if (currentPhase === 'PREPARATION') {
      // Trigger phase transition countdown before ACTION
      phaseCountdownPendingRef.current = true
      setPhaseCountdown(3)
    } else if (currentPhase === 'ACTION') {
      setPhase('REST')
      timeRemainingRef.current = config.restDuration
      if (timerBigRef.current) timerBigRef.current.textContent = formatTime(config.restDuration)
      if (timerSmallRef.current) timerSmallRef.current.textContent = formatTime(config.restDuration)
      if (phaseProgressBarRef.current) phaseProgressBarRef.current.style.transform = 'scaleX(0)'
      phaseStartRef.current = performance.now()
      logEvent('PHASE_REST', currentRep, { phaseDuration: config.restDuration })
      logEvent('REPETITION_END', currentRep)
    } else if (currentPhase === 'REST') {
      if (currentRep >= config.repetitionCount) {
        logEvent('SESSION_END', currentRep)
        notifyBridgeSessionEnd()
        setIsFinished(true)
        setIsRunning(false)
        setScreenState('finished')
        fetch(`/api/sessions/${session.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'completed' }),
        })
        flushEvents()
        return
      }
      const nextRep = currentRep + 1
      setRepetition(nextRep)
      repetitionRef.current = nextRep
      
      logEvent('REPETITION_START', nextRep)
      
      // Trigger phase transition countdown directly to ACTION
      phaseCountdownPendingRef.current = true
      setPhaseCountdown(3)
    }
  }, [config, logEvent, flushEvents, session.id, notifyBridgeSessionEnd])

  // ── Phase transition countdown (PREP → ACTION) ─────────────────────────────
  useEffect(() => {
    if (phaseCountdown === null || isPaused) return

    if (phaseCountdown === 0) {
      // Countdown done — transition to ACTION
      setPhaseCountdown(null)
      phaseCountdownPendingRef.current = false

      // Transition happens here, after countdown
      setPhase('ACTION')
      timeRemainingRef.current = config.actionDuration
      if (timerBigRef.current) timerBigRef.current.textContent = formatTime(config.actionDuration)
      if (timerSmallRef.current) timerSmallRef.current.textContent = formatTime(config.actionDuration)
      if (phaseProgressBarRef.current) phaseProgressBarRef.current.style.transform = 'scaleX(0)'
      phaseStartRef.current = performance.now()
      reportPhaseToBridge('ACTION')
      // Log with current repetition value via ref (safe from stale closure)
      logEvent('PHASE_ACTION', repetitionRef.current, { phaseDuration: config.actionDuration })
      return
    }

    const timer = setTimeout(() => setPhaseCountdown(c => (c !== null ? c - 1 : null)), 1000)
    return () => clearTimeout(timer)
  }, [phaseCountdown, isPaused, config.actionDuration, logEvent, reportPhaseToBridge])

  // ── Main timer loop ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isRunning || isFinished) return

    let lastPhase = phase
    let lastRep = repetition
    let lastFrameTime = performance.now()
    let lastDomUpdate = 0

    const tick = () => {
      const now = performance.now()
      const frameDelta = now - lastFrameTime
      lastFrameTime = now

      // Freeze during phase countdown (PREP -> ACTION transition) or admin pause
      if (phaseCountdownPendingRef.current || isPausedRef.current) {
        phaseStartRef.current += frameDelta
        rafRef.current = requestAnimationFrame(tick)
        return
      }

      const elapsed = (now - phaseStartRef.current) / 1000
      const duration = getPhaseDuration(lastPhase)
      const remaining = Math.max(0, duration - elapsed)

      timeRemainingRef.current = remaining

      // Throttled GPU-composited DOM updates (~20 Hz, zero layout thrashing so 60fps video stays buttery smooth)
      if (now - lastDomUpdate >= 50 || remaining <= 0) {
        lastDomUpdate = now
        const formatted = formatTime(remaining)
        if (timerBigRef.current) timerBigRef.current.textContent = formatted
        if (timerSmallRef.current) timerSmallRef.current.textContent = formatted
        if (phaseProgressBarRef.current && duration > 0) {
          const ratio = Math.min(1, Math.max(0, (duration - remaining) / duration))
          phaseProgressBarRef.current.style.transform = `scaleX(${ratio})`
        }
      }

      reportPhaseToBridge(lastPhase)

      if (remaining <= 0) {
        nextPhase(lastPhase, lastRep)

        // Update local tracking
        if (lastPhase === 'PREPARATION') {
          // Will become ACTION after phase countdown — keep as PREPARATION until countdown done
          // The phaseCountdown useEffect will handle the actual state transition
          // So we do NOT update lastPhase to ACTION here yet
          // Instead mark as pending and let the RAF pause itself
          lastPhase = 'ACTION' // local only — so next tick we don't call nextPhase again
        } else if (lastPhase === 'ACTION') {
          lastPhase = 'REST'
        } else if (lastPhase === 'REST') {
          if (lastRep >= config.repetitionCount) return
          lastPhase = 'ACTION' // skip PREPARATION, go straight to ACTION
          lastRep += 1
        }
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [isRunning, isFinished, phase, repetition, getPhaseDuration, nextPhase, config.repetitionCount, reportPhaseToBridge])

  // ── Periodic flush ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isRunning) return
    const interval = setInterval(flushEvents, 5000)
    return () => clearInterval(interval)
  }, [isRunning, flushEvents])

  // ── Reset local runner state cleanly (used when researcher clicks Restart) ─
  const resetRunnerState = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    eventsRef.current = []
    phaseCountdownPendingRef.current = false
    isPausedRef.current = false
    sessionStartedRef.current = false
    repetitionRef.current = 1
    phaseRef.current = 'PREPARATION'
    lastReportedPhaseRef.current = null
    timeRemainingRef.current = config.preparationDuration
    restBaselineRef.current = createBaselineTracker()
    restLikeStreakRef.current = 0
    flaggedRepsRef.current = []
    const cleanAlert: SignalAlertSnapshot = {
      type: 'NONE',
      affectedPins: [],
      actionRms: null,
      restBaselineRms: null,
      ratio: null,
      flaggedReps: [],
      activeChannels: 0,
      enabledChannels: 0,
    }
    signalAlertRef.current = cleanAlert
    setSignalAlert(cleanAlert)
    setPhase('PREPARATION')
    setRepetition(1)
    setIsRunning(false)
    setIsPaused(false)
    setIsFinished(false)
    setStartCountdown(null)
    setPhaseCountdown(null)
    setFinalAudit(null)
    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.currentTime = 0
    }
  }, [config.preparationDuration])

  // ── Poll session status from DB (admin control) ────────────────────────────
  // Detects: Start, Pause, Continue, Restart, Abort, Cancel (404), and
  // Researcher switching to a different gesture in the sequence.
  useEffect(() => {
    if (screenState === 'cancelled-remote') return

    let cancelled = false

    const pollStatus = async () => {
      try {
        const res = await fetch(`/api/sessions/${session.id}?lite=1`, {
          headers: { 'Cache-Control': 'no-store' },
        })
        if (cancelled) return
        if (res.status === 404) {
          // Admin cancelled & removed this session
          cancelled = true
          cancelAnimationFrame(rafRef.current)
          setStartCountdown(null)
          setPhaseCountdown(null)
          setIsRunning(false)
          setIsPaused(false)
          isPausedRef.current = false
          setScreenState('cancelled-remote')
          notifyBridgeSessionEnd()
          return
        }
        if (!res.ok) return
        const data = (await res.json()) as {
          status: string
          startedAt?: string | null
          activeControlledSessionId?: string | null
          actionSignalGuard?: boolean
        }

        if (typeof data.actionSignalGuard === 'boolean') {
          setActionSignalGuard((prev) => (prev === data.actionSignalGuard ? prev : data.actionSignalGuard!))
        }

        // Auto-follow when researcher switches to Previous / Selected Gesture
        if (
          data.activeControlledSessionId &&
          data.activeControlledSessionId !== session.id &&
          (screenState === 'waiting' || screenState === 'finished' || screenState === 'aborted-remote')
        ) {
          cancelled = true
          window.location.href = `/session/${data.activeControlledSessionId}`
          return
        }

        const serverStartedAt = data.startedAt ?? null

        // Detect Restart to pending (from running, countdown, finished, or aborted)
        if (data.status === 'pending' && screenState !== 'waiting') {
          startedAtRef.current = null
          resetRunnerState()
          setScreenState('waiting')
          return
        }

        // Detect Restart-Now (status is running with a brand-new startedAt timestamp)
        if (
          data.status === 'running' &&
          serverStartedAt &&
          startedAtRef.current &&
          serverStartedAt !== startedAtRef.current &&
          screenState !== 'waiting'
        ) {
          startedAtRef.current = serverStartedAt
          resetRunnerState()
          sessionStartedRef.current = true
          setScreenState('countdown')
          setStartCountdown(3)
          return
        }

        // Detect Restart-Now from finished / aborted ONLY when server has a BRAND-NEW startedAt
        // (prevents race condition right after completion before PATCH status=completed finishes!)
        if (
          data.status === 'running' &&
          serverStartedAt &&
          serverStartedAt !== startedAtRef.current &&
          (screenState === 'finished' || screenState === 'aborted-remote')
        ) {
          startedAtRef.current = serverStartedAt
          resetRunnerState()
          sessionStartedRef.current = true
          setScreenState('countdown')
          setStartCountdown(3)
          return
        }

        if (screenState === 'waiting' && data.status === 'running') {
          // Admin started the session — begin pre-start countdown
          startedAtRef.current = serverStartedAt
          if (!sessionStartedRef.current) {
            sessionStartedRef.current = true
            setScreenState('countdown')
            setStartCountdown(3)
          }
        } else if (screenState === 'running' && data.status === 'paused' && !isPausedRef.current) {
          // Admin paused the session
          isPausedRef.current = true
          setIsPaused(true)
          logEvent('SESSION_PAUSE', repetitionRef.current, { phase: phaseRef.current })
          notifyBridgeSessionPause()
          flushEvents()
          videoRef.current?.pause()
        } else if (screenState === 'running' && data.status === 'running' && isPausedRef.current) {
          // Admin resumed the session
          isPausedRef.current = false
          setIsPaused(false)
          logEvent('SESSION_RESUME', repetitionRef.current, { phase: phaseRef.current })
          notifyBridgeSessionResume(phaseRef.current)
          ensureVideoPlaying(videoRef.current, false)
        } else if ((screenState === 'running' || screenState === 'countdown') && data.status === 'aborted') {
          // Admin aborted — stop session immediately
          cancelled = true
          cancelAnimationFrame(rafRef.current)
          setStartCountdown(null)
          setPhaseCountdown(null)
          setIsRunning(false)
          setIsPaused(false)
          isPausedRef.current = false
          setScreenState('aborted-remote')
          notifyBridgeSessionEnd()
          flushEvents()
        }
      } catch { /* ignore */ }
    }

    pollStatus()
    const interval = setInterval(pollStatus, 1500)
    return () => { cancelled = true; clearInterval(interval) }
  }, [
    screenState,
    session.id,
    flushEvents,
    notifyBridgeSessionEnd,
    notifyBridgeSessionPause,
    notifyBridgeSessionResume,
    logEvent,
    resetRunnerState,
  ])

  // ── Pre-start countdown (3,2,1 → GO!) ─────────────────────────────────────
  useEffect(() => {
    if (startCountdown === null) return
    if (startCountdown === 0) {
      setStartCountdown(null)
      setIsRunning(true)
      setScreenState('running')
      startTimeRef.current = performance.now()
      phaseStartRef.current = performance.now()
      timeRemainingRef.current = config.preparationDuration
      if (timerBigRef.current) timerBigRef.current.textContent = formatTime(config.preparationDuration)
      if (timerSmallRef.current) timerSmallRef.current.textContent = formatTime(config.preparationDuration)
      if (phaseProgressBarRef.current) phaseProgressBarRef.current.style.transform = 'scaleX(0)'

      logEvent('SESSION_START', 1, {
        transport: hwStatusRef.current.transport,
        expectedSampleRateHz: hwStatusRef.current.expectedSampleRateHz,
      })
      logEvent('REPETITION_START', 1)
      logEvent('PHASE_PREPARATION', 1, { phaseDuration: config.preparationDuration })
      notifyBridgeSessionStart()
      reportPhaseToBridge('PREPARATION')
      return
    }
    const timer = setTimeout(() => setStartCountdown(c => (c !== null ? c - 1 : null)), 1000)
    return () => clearTimeout(timer)
  }, [startCountdown, config.preparationDuration, logEvent, notifyBridgeSessionStart, reportPhaseToBridge])

  // ── Persistent single-<video> source & playback controller + watchdog ──────
  // Keeps ONE <video> DOM node across PREPARATION -> ACTION -> REST -> ACTION
  // (never remounting on phase/rep changes or when blob preloads complete mid-phase).
  useEffect(() => {
    if (screenState !== 'running') return

    const el = videoRef.current
    const isRest = phase === 'REST'
    const activeIsImage = isRest ? restIsImage : gestureIsImage

    if (!el || activeIsImage) return

    const role: 'gesture' | 'rest' = isRest ? 'rest' : 'gesture'
    const preferredSrc = isRest
      ? relaxVideoError || !normalizedRestMediaUrl
        ? null
        : relaxBlobUrl || normalizedRestMediaUrl
      : gestureBlobUrl || gestureMediaUrl
    const fallbackNetSrc = isRest ? normalizedRestMediaUrl : gestureMediaUrl

    if (!preferredSrc) {
      el.pause()
      return
    }

    // Only swap `el.src` when switching Gesture <-> Rest or on initial mount.
    // Never interrupt an already-playing video just because a blob: URL finished downloading.
    const roleChanged = loadedMediaRoleRef.current !== role
    const needsInitialSrc = !loadedMediaSrcRef.current || !el.getAttribute('src')
    const canUpgradeToBlobBeforePlay =
      !roleChanged &&
      el.paused &&
      preferredSrc.startsWith('blob:') &&
      loadedMediaSrcRef.current !== preferredSrc

    if (roleChanged || needsInitialSrc || canUpgradeToBlobBeforePlay) {
      loadedMediaRoleRef.current = role
      loadedMediaSrcRef.current = preferredSrc
      el.defaultMuted = true
      el.muted = true
      el.setAttribute('muted', '')
      el.playsInline = true
      el.setAttribute('playsinline', '')
      el.loop = true
      el.src = preferredSrc
      el.load()
    }

    if (isPaused || phaseCountdown !== null) {
      el.pause()
      return
    }

    // Play immediately (do not wait on requestAnimationFrame, which Chrome throttles
    // when the Participant window is unfocused on a second monitor!)
    ensureVideoPlaying(el, !roleChanged && !needsInitialSrc)

    // Gentle self-healing watchdog: retries play() if paused, ONLY swaps to fallback
    // on real media errors, and NEVER calls cur.load() while decoding/idle!
    const watchdog = setInterval(() => {
      const cur = videoRef.current
      if (!cur) return
      cur.defaultMuted = true
      cur.muted = true
      if ((cur.error || cur.networkState === 3) && fallbackNetSrc && loadedMediaSrcRef.current !== fallbackNetSrc) {
        loadedMediaSrcRef.current = fallbackNetSrc
        cur.src = fallbackNetSrc
        cur.load()
        ensureVideoPlaying(cur, false)
        return
      }
      if (cur.paused && !cur.ended) {
        if (cur.networkState === 0 && cur.src) {
          cur.load()
        }
        ensureVideoPlaying(cur, false)
      }
    }, 600)

    return () => {
      clearInterval(watchdog)
    }
  }, [
    screenState,
    isPaused,
    phaseCountdown,
    phase,
    repetition,
    gestureMediaUrl,
    gestureIsImage,
    gestureBlobUrl,
    normalizedRestMediaUrl,
    restIsImage,
    relaxBlobUrl,
    relaxVideoError,
    ensureVideoPlaying,
  ])

  // ── Report live participant screen status to Researcher Control Panel ──────
  useEffect(() => {
    const pushState = () => {
      const activeIsImage =
        phaseRef.current === 'REST'
          ? Boolean(restMediaUrl && restIsImage && !relaxVideoError)
          : Boolean(gesture.videoUrl && gestureIsImage)
      const activeVideo = videoRef.current
      const videoPlaying = activeIsImage
        ? screenState === 'running' && !isPaused && phaseCountdown === null
        : Boolean(activeVideo && !activeVideo.paused && activeVideo.readyState >= 2)
      const effectiveScreen =
        screenState === 'running' && isPaused
          ? 'paused'
          : screenState === 'running' && phaseCountdown !== null
          ? 'countdown'
          : screenState
      const countdownValue =
        screenState === 'countdown'
          ? startCountdown
          : phaseCountdown !== null
          ? phaseCountdown
          : null
      const countdownKind =
        screenState === 'countdown'
          ? 'start'
          : phaseCountdown !== null
          ? 'action'
          : null

      fetch(`/api/sessions/${session.id}/live-state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          screenState: effectiveScreen,
          phase: screenState === 'running' ? phaseRef.current : null,
          repetition: repetitionRef.current,
          totalRepetitions: config.repetitionCount,
          timeRemainingSec: Math.round(timeRemainingRef.current * 10) / 10,
          phaseDurationSec: getPhaseDuration(phaseRef.current),
          countdownValue,
          countdownKind,
          videoPlaying,
          signalAlert: signalAlertRef.current,
        }),
      }).catch(() => {})
    }

    pushState()
    const intervalMs = screenState === 'running' ? 500 : 1500
    const id = setInterval(pushState, intervalMs)
    return () => clearInterval(id)
  }, [
    session.id,
    screenState,
    isPaused,
    phase,
    repetition,
    startCountdown,
    phaseCountdown,
    config.repetitionCount,
    getPhaseDuration,
  ])

  // ── Fetch Final Audit when session or sequence completes ─────────────────
  useEffect(() => {
    if (screenState === 'finished' && !session.sequence?.nextSessionId) {
      setAuditLoading(true)
      const target = session.participantId || session.id
      fetch(`/api/audit/${encodeURIComponent(target)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data) {
            const isSingle = (session.sequence?.totalGestures || 1) === 1
            const thisGesture = Array.isArray(data.gestures)
              ? data.gestures.find((g: any) => g.gestureId === gesture.id || g.gestureName === gesture.name)
              : null

            if (isSingle && thisGesture) {
              setFinalAudit({
                averageActionCompletenessPct: thisGesture.completenessPct,
                lossPatternTitle: `Audit Gesture: ${gesture.label}`,
                lossPatternDescription:
                  thisGesture.completenessPct >= 75
                    ? `Data fase ACTION terekam dengan baik (${thisGesture.completenessPct}%, ${thisGesture.ratingLabel}). Sinyal stabil untuk analisis.`
                    : `Data fase ACTION tercatat ${thisGesture.completenessPct}% (${thisGesture.ratingLabel}). ${thisGesture.recommendation}`,
              })
            } else if (data.summary) {
              setFinalAudit({
                averageActionCompletenessPct: data.summary.averageActionCompletenessPct,
                lossPatternTitle: data.summary.lossPattern.title,
                lossPatternDescription: data.summary.lossPattern.description,
              })
            }
          }
        })
        .catch(() => {})
        .finally(() => setAuditLoading(false))
    }
  }, [screenState, session.sequence?.nextSessionId, session.sequence?.totalGestures, session.participantId, session.id, gesture.id, gesture.name, gesture.label])

  // ── Render helpers ─────────────────────────────────────────────────────────
  const phaseDuration = getPhaseDuration(phase)
  const initialPhaseProgress = phaseDuration > 0 ? ((phaseDuration - timeRemainingRef.current) / phaseDuration) * 100 : 0
  const totalPhases = 1 + (config.repetitionCount * 2)
  const completedPhases = repetition === 1 
    ? (phase === 'PREPARATION' ? 0 : phase === 'ACTION' ? 1 : 2)
    : 1 + ((repetition - 1) * 2) + (phase === 'ACTION' ? 0 : 1)
  const totalProgress = (completedPhases / totalPhases) * 100
  const phaseStyle = PHASE_COLORS[phase]
  const phaseBannerLabel =
    phase === 'PREPARATION'
      ? t('phase.bannerPrep')
      : phase === 'ACTION'
      ? t('phase.bannerAction')
      : t('phase.bannerRest')

  const switcherModal = (
    <SessionSwitcherModal
      open={switcherOpen}
      currentSessionId={session.id}
      onClose={() => setSwitcherOpen(false)}
      onBeforeSwitch={() => {
        if (isRunning) {
          cancelAnimationFrame(rafRef.current)
          notifyBridgeSessionEnd()
        }
      }}
    />
  )

  // ── SCREEN: Waiting for admin ──────────────────────────────────────────────
  if (screenState === 'waiting') {
    return (
      <div className="fixed inset-0 flex items-center justify-center p-4 overflow-y-auto" style={{ background: 'var(--bg-primary)' }}>
        {switcherModal}
        <div className="fixed top-4 right-4 z-30">
          <LanguageSwitcher compact />
        </div>
        <div className="text-center glass-card p-7 max-w-2xl w-full my-auto animate-fade-in border border-white/20 shadow-2xl">
          {/* Animated pulse ring */}
          <div className="relative w-24 h-24 mx-auto mb-6">
            <div
              className="absolute inset-0 rounded-full animate-ping opacity-30"
              style={{ background: 'var(--color-accent)' }}
            />
            <div
              className="relative w-24 h-24 rounded-full flex items-center justify-center"
              style={{ background: 'linear-gradient(135deg, var(--color-accent), var(--color-preparation))' }}
            >
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
              </svg>
            </div>
          </div>

          <h1 className="text-3xl font-extrabold mb-1 text-white">
            {t('runner.participantScreen')}
          </h1>
          <p className="text-xl font-bold mb-3 text-teal-300">
            {displayGestureLabel}
          </p>

          <div className="flex items-center justify-center gap-2 flex-wrap mb-4">
            {session.sequence && (
              <div className="inline-block px-4 py-1 rounded-full bg-teal-500/20 border border-teal-400/40 text-sm font-bold text-white">
                🎯 {t('controller.gestureOf', { current: session.sequence.currentGestureIndex, total: session.sequence.totalGestures })}
              </div>
            )}
            <button
              type="button"
              onClick={() => setSwitcherOpen(true)}
              title={t('switcher.clickHint')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white/10 hover:bg-teal-500/20 border border-white/20 hover:border-teal-400/50 text-xs font-bold text-white transition-all cursor-pointer"
            >
              <span className="text-white/75 uppercase tracking-wider">{t('runner.sessionId')}:</span>
              <span className="font-mono text-teal-300">{session.id}</span>
              <ArrowLeftRight className="w-3.5 h-3.5 text-teal-300/80" />
            </button>
          </div>

          {gesture.videoUrl && (
            <div className="mb-5">
              <VideoMidThumbnail
                videoUrl={gesture.videoUrl}
                alt={displayGestureLabel}
                badgeText={t('runner.gesturePreviewBadge')}
                className="w-full max-w-sm"
              />
            </div>
          )}

          {(session.participantName || session.participantId) && (
            <div className="bg-white/10 rounded-xl px-5 py-3 mb-6 border border-white/15">
              <span className="text-xs uppercase tracking-wider font-bold text-white/80 block mb-0.5">{t('runner.participant')}</span>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                <span className="text-lg font-extrabold text-white">{session.participantName || t('runner.noName')}</span>
                {session.participantId && (
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-teal-500/20 text-teal-300 border border-teal-500/30">
                    ID: {session.participantId}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Warning if hardware not detected before starting */}
          {(!hwStatus.deviceConnected || !hwStatus.online) && (
            <div className="p-4 rounded-xl bg-rose-500/20 border-2 border-rose-500/60 text-left mb-5 animate-pulse">
              <div className="flex items-center gap-2 text-rose-300 font-black text-sm uppercase">
                <span>⚠️</span>
                <span>{t('runner.hwNotDetected')}</span>
              </div>
              <p className="text-xs text-white/90 mt-1 font-medium leading-relaxed">
                {hwStatus.online ? t('runner.hwOffDesc') : t('runner.bridgeOffDesc')}
              </p>
            </div>
          )}

          <div
            className="rounded-xl px-6 py-4 mb-6"
            style={{ background: 'rgba(6,182,212,0.12)', border: '1px solid rgba(6,182,212,0.4)' }}
          >
            <p className="text-base font-bold text-cyan-300">
              {t('runner.waitingAdmin')}
            </p>
            <p className="text-xs mt-1 font-semibold text-white/90">
              {t('runner.waitingHint')}
            </p>
          </div>

          <div className="mb-5 text-left">
            <LiveSignalPlot
              mode="compact"
              defaultView="amp"
              title={t('runner.liveWaitingTitle')}
              collapsible
              onTelemetry={handleLiveTelemetry}
              alertLevel={actionSignalGuard ? signalAlert.type : 'NONE'}
              alertBadgeText={
                actionSignalGuard && signalAlert.type === 'SENSOR_CONTACT'
                  ? t('signalGuard.badgeContact')
                  : actionSignalGuard && signalAlert.type === 'NO_DATA'
                  ? t('signalGuard.badgeNoData')
                  : null
              }
            />
          </div>

          <div className="grid grid-cols-4 gap-3">
            {[
              { label: t('phase.preparation'), value: `${config.preparationDuration}s`, color: 'var(--color-preparation)' },
              { label: t('phase.action'), value: `${config.actionDuration}s`, color: 'var(--color-action)' },
              { label: t('phase.rest'), value: `${config.restDuration}s`, color: 'var(--color-rest)' },
              { label: t('phase.repetitions'), value: `${config.repetitionCount}×`, color: 'var(--color-accent)' },
            ].map(item => (
              <div key={item.label} className="p-3 rounded-xl border border-white/10" style={{ background: 'rgba(0,0,0,0.4)' }}>
                <p className="text-xs font-bold text-white/80">{item.label}</p>
                <p className="text-lg font-black" style={{ color: item.color }}>{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  // ── SCREEN: Cancelled & removed by admin ──────────────────────────────────
  if (screenState === 'cancelled-remote') {
    return (
      <div className="fixed inset-0 flex items-center justify-center z-50 p-4" style={{ background: 'var(--bg-primary)' }}>
        {switcherModal}
        <div className="text-center glass-card p-10 max-w-md w-full animate-slide-up border border-amber-500/35">
          <div className="text-6xl mb-4">🚫</div>
          <h1 className="text-2xl font-extrabold mb-2 text-amber-400">
            {t('runner.cancelledTitle')}
          </h1>
          <p className="text-sm font-semibold mb-6" style={{ color: 'var(--text-secondary)' }}>
            {t('runner.cancelledDesc')}
          </p>
          <button
            type="button"
            onClick={() => setSwitcherOpen(true)}
            title={t('switcher.clickHint')}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold mb-6 transition-all cursor-pointer"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-default)', color: 'var(--color-accent)' }}
          >
            <span>{t('runner.sessionId')}: {session.id}</span>
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>
          <div className="flex items-center justify-center gap-3">
            <a href="/session" className="btn btn-primary text-sm px-5 py-2.5">
              {t('runner.waitNextSession')}
            </a>
            <a href="/" className="btn btn-secondary text-sm px-4 py-2.5">
              {t('login.backHome')}
            </a>
          </div>
        </div>
      </div>
    )
  }

  // ── SCREEN: Aborted by admin ───────────────────────────────────────────────
  if (screenState === 'aborted-remote') {
    return (
      <div className="fixed inset-0 flex items-center justify-center z-50 p-4" style={{ background: 'var(--bg-primary)' }}>
        {switcherModal}
        <div className="text-center glass-card p-10 max-w-md w-full animate-slide-up border border-red-500/30">
          <div className="text-6xl mb-4">🛑</div>
          <h1 className="text-2xl font-extrabold mb-2 text-red-400">
            {t('runner.abortedTitle')}
          </h1>
          <p className="text-sm font-semibold mb-6 text-white">
            {t('runner.abortedDesc')}
          </p>
          <button
            type="button"
            onClick={() => setSwitcherOpen(true)}
            title={t('switcher.clickHint')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-teal-500/20 border border-white/20 hover:border-teal-400/50 text-xs font-mono font-bold text-teal-300 transition-all cursor-pointer"
          >
            <span>{t('runner.sessionId')}: {session.id}</span>
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    )
  }

  // ── SCREEN: Finished ───────────────────────────────────────────────────────
  if (screenState === 'finished') {
    return (
      <div className="fixed inset-0 flex items-center justify-center z-50 p-4" style={{ background: 'var(--bg-primary)' }}>
        {switcherModal}
        <div className="text-center glass-card p-10 max-w-lg w-full animate-slide-up border-2 border-emerald-500/40 shadow-2xl">
          <div className="text-6xl mb-3">✅</div>
          <h1 className="text-3xl font-black mb-4 text-white">
            {t('runner.finishedTitle')}
          </h1>

          <div className="bg-white/5 rounded-2xl p-5 mb-6 text-left space-y-3.5 border border-white/15">
            <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
              <span className="text-xs font-bold uppercase tracking-wider text-white/80">{t('runner.participant')}</span>
              <div className="flex items-center gap-2">
                <span className="text-lg font-extrabold text-white">{session.participantName || '-'}</span>
                {session.participantId && (
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-teal-500/20 text-teal-300 border border-teal-500/30">
                    ID: {session.participantId}
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
              <span className="text-xs font-bold uppercase tracking-wider text-white/80">{t('runner.sessionId')}</span>
              <button
                type="button"
                onClick={() => setSwitcherOpen(true)}
                title={t('switcher.clickHint')}
                className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-teal-300 hover:underline cursor-pointer"
              >
                <span>{session.id}</span>
                <ArrowLeftRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
              <span className="text-xs font-bold uppercase tracking-wider text-white/80">{t('runner.completedGesture')}</span>
              <span className="text-base font-extrabold text-white">{displayGestureLabel}</span>
            </div>

            <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
              <span className="text-xs font-bold uppercase tracking-wider text-white/80">{t('runner.repCount')}</span>
              <span className="text-base font-bold text-white">{config.repetitionCount}×</span>
            </div>

            {session.sequence && (
              <div className="pt-1 flex justify-between items-center">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  {t('controller.sequence')}
                </span>
                <span className="text-base font-black text-white">
                  {session.sequence.totalGestures === 1
                    ? `1 (${displayGestureLabel})`
                    : t('controller.gestureOf', {
                        current: session.sequence.currentGestureIndex,
                        total: session.sequence.totalGestures,
                      })}
                </span>
              </div>
            )}
          </div>

          {session.sequence?.nextSessionId ? (
            <button
              onClick={() => {
                window.location.href = `/session/${session.sequence!.nextSessionId}`
              }}
              className="btn btn-primary w-full py-4 text-base font-extrabold flex items-center justify-center gap-2 shadow-xl hover:scale-105 transition-all text-white"
            >
              {t('runner.nextGesture')}
            </button>
          ) : (
            <div className="rounded-2xl p-5 bg-gradient-to-b from-emerald-500/20 to-black/50 border-2 border-emerald-500/40 text-left space-y-3 shadow-2xl">
              <div className="flex items-center gap-2 text-emerald-400 font-black text-sm uppercase tracking-wider">
                <CheckCircle2 size={20} />
                {t('runner.finishedTitle')}
              </div>

              {auditLoading && (
                <div className="flex items-center gap-2 text-xs text-teal-300 py-1.5 font-bold">
                  <div className="animate-spin w-3.5 h-3.5 border-2 border-teal-300 border-t-transparent rounded-full" />
                  {t('signalModal.loading')}
                </div>
              )}

              {finalAudit && (
                <div className="pt-2 border-t border-white/15 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-extrabold text-white/80 uppercase">
                      {t('audit.actionAvgCard')}
                    </span>
                    <span className="text-xl font-black text-teal-300 font-mono">
                      {finalAudit.averageActionCompletenessPct}%
                    </span>
                  </div>
                  <div className="text-xs text-white/90 bg-white/10 p-3 rounded-xl border border-white/15">
                    <strong className="text-white block mb-0.5 font-extrabold">{finalAudit.lossPatternTitle}</strong>
                    <span className="text-white/80">{finalAudit.lossPatternDescription}</span>
                  </div>
                </div>
              )}

              <a
                href={`/admin/status?id=${encodeURIComponent(session.participantId || session.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary w-full py-3 text-xs font-extrabold flex items-center justify-center gap-1.5 text-teal-300 border border-teal-500/30 hover:border-teal-400 mt-2"
              >
                {t('runner.viewAudit')}
              </a>
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── SCREEN: Main session runner UI ─────────────────────────────────────────
  return (
    <div
      className="fixed inset-0 flex flex-col transition-all duration-500"
      style={{
        background: phaseStyle.bg,
        borderTop: `4px solid ${phaseStyle.border}`,
      }}
    >
      {/* Top Bar: Progress (n/12 or single) & Large Volunteer/Session Info */}
      <div className="px-6 py-3 flex items-center justify-between z-20 border-b border-white/10 bg-black/40 backdrop-blur-md">
        {/* Left: Overall gesture progress */}
        <div className="flex items-center gap-3">
          <div className="px-3.5 py-1.5 rounded-xl bg-teal-500/20 border border-teal-400/50 shadow-md flex items-center gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-teal-300">Gesture</span>
            <span className="text-base font-black text-white">
              {session.sequence && session.sequence.totalGestures > 1 ? (
                <>
                  {session.sequence.currentGestureIndex}
                  <span className="text-white/80 font-bold text-xs ml-1">
                    / {session.sequence.totalGestures}
                  </span>
                </>
              ) : (
                <>
                  1
                  <span className="text-white/80 font-bold text-xs ml-1">
                    / 1
                  </span>
                </>
              )}
            </span>
          </div>

          {/* Participant Name & ID (top left of screen) */}
          {(session.participantName || session.participantId) && (
            <div className="flex items-center gap-2 px-4 py-1.5 rounded-xl bg-white/10 border border-white/15">
              <span className="text-xs font-bold uppercase tracking-wider text-white/80">{t('runner.participant')}:</span>
              <span className="text-base font-extrabold text-white">{session.participantName || t('runner.noName')}</span>
              {session.participantId && (
                <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-md bg-teal-500/20 text-teal-300 border border-teal-500/30">
                  ID: {session.participantId}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Action Guard Toggle, Language, Hardware Status Indicator & Sesi ID */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={toggleActionSignalGuard}
            aria-pressed={actionSignalGuard}
            title={t('signalGuard.toggleTooltip')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
              actionSignalGuard
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30'
                : 'bg-white/5 border-white/15 text-white/55 hover:text-white'
            }`}
          >
            {actionSignalGuard ? (
              <ShieldAlert className="w-3.5 h-3.5 text-amber-300" />
            ) : (
              <ShieldOff className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {t('signalGuard.shortLabel')}: {actionSignalGuard ? t('common.on') : t('common.off')}
            </span>
          </button>
          <LanguageSwitcher compact />
          {/* Live Hardware Status Pill */}
          <div
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all shadow-md ${
              hwStatus.isStreaming
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : hwStatus.deviceConnected
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300'
                : 'bg-rose-500/25 border-rose-400/60 text-rose-200 ring-2 ring-rose-500/50 animate-pulse'
            }`}
            title={hwStatus.message}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                hwStatus.isStreaming
                  ? 'bg-emerald-400 animate-ping'
                  : hwStatus.deviceConnected
                  ? 'bg-cyan-400'
                  : 'bg-rose-400 animate-bounce'
              }`}
            />
            <span>
              {hwStatus.isStreaming
                ? t('runner.hwRecording')
                : hwStatus.deviceConnected
                ? t('runner.hwConnected')
                : hwStatus.online
                ? t('runner.hwDisconnected')
                : t('live.bridgeOffline')}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setSwitcherOpen(true)}
            title={t('switcher.clickHint')}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-teal-500/25 border border-white/15 hover:border-teal-400/50 transition-all cursor-pointer"
          >
            <span className="text-xs font-bold uppercase tracking-wider text-white/80">{t('runner.sessionId')}:</span>
            <span className="font-mono text-xs sm:text-sm font-black text-teal-300">{session.id}</span>
            <ArrowLeftRight className="w-3.5 h-3.5 text-teal-300/80" />
          </button>
        </div>
      </div>

      {/* Action Signal Quality & Disconnect Alert Banner while running (floating overlay — zero layout shift) */}
      {(() => {
        const hwOffline = !hwStatus.deviceConnected || !hwStatus.online
        const effectiveType = !actionSignalGuard
          ? 'NONE'
          : hwOffline
          ? 'NO_DATA'
          : signalAlert.type
        if (effectiveType === 'NONE' || screenState !== 'running' || isPaused || phaseCountdown !== null) {
          return null
        }
        const isRestLike = effectiveType === 'POSSIBLY_REST'
        const isContact = effectiveType === 'SENSOR_CONTACT'
        const isDuringAction = phase === 'ACTION'
        const pinsText = signalAlert.affectedPins.join(', ')
        const metricsText =
          signalAlert.actionRms !== null
            ? signalAlert.restBaselineRms !== null && signalAlert.ratio !== null
              ? t('signalGuard.rmsComparison', {
                  action: signalAlert.actionRms.toFixed(1),
                  rest: signalAlert.restBaselineRms.toFixed(1),
                  ratio: signalAlert.ratio.toFixed(2),
                })
              : t('signalGuard.rmsOnly', { action: signalAlert.actionRms.toFixed(1) })
            : null

        return (
          <div
            role="alert"
            className={`fixed top-16 left-1/2 -translate-x-1/2 w-[calc(100%-3rem)] max-w-3xl p-3 rounded-xl border-2 text-white flex items-center justify-between gap-3 shadow-2xl z-40 animate-pulse ${
              isRestLike
                ? 'bg-amber-600/95 border-amber-200'
                : 'bg-rose-600/95 border-rose-300'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <AlertTriangle className="w-6 h-6 shrink-0 text-white" />
              <div className="min-w-0">
                <strong className="block text-sm font-black uppercase tracking-wider text-white">
                  {isRestLike
                    ? t('signalGuard.possiblyRestTitle')
                    : isContact
                    ? t('signalGuard.contactFaultTitle', { pins: pinsText || 'A0–A5' })
                    : isDuringAction
                    ? t('signalGuard.noDataActionTitle')
                    : t('runner.hwWarningTitle')}
                </strong>
                <span className="text-xs text-white/95 font-semibold block">
                  {isRestLike
                    ? t('signalGuard.possiblyRestDesc')
                    : isContact
                    ? t('signalGuard.contactFaultDesc')
                    : hwStatus.online
                    ? t('runner.hwOffDesc')
                    : t('runner.bridgeOffDesc')}
                </span>
                {metricsText && (
                  <span className="text-[11px] font-mono font-bold text-white/90 block mt-0.5">
                    {metricsText}
                  </span>
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Phase Banner */}
      <div
        className="text-center py-3.5 transition-all duration-500 shrink-0"
        style={{ background: phaseStyle.border, boxShadow: phaseStyle.glow }}
      >
        <h2 className="text-xl font-black tracking-widest uppercase text-white drop-shadow-md">
          {phaseBannerLabel}
        </h2>
      </div>

      {/* Main Content: centered enlarged video/timer + compact confirmation signal on the right on large displays */}
      <div className="flex-1 w-full px-4 sm:px-6 pt-4 pb-4 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1600px] grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_270px] xl:grid-cols-[minmax(0,220px)_minmax(0,1fr)_280px] gap-5 items-start">
          {/* Invisible left spacer on xl+ displays so video & timer stay optically centered */}
          <div className="hidden xl:block" aria-hidden="true" />

          {/* Center Column: Video + Info Row + Progress Bars (enlarged on large displays) */}
          <div className="w-full max-w-4xl mx-auto flex flex-col items-center">
            {/* Single Always-Visible Media Player (locked fixed height per breakpoint, GPU-composited, zero heavy blur shadows) */}
            <div
              className="w-full rounded-2xl overflow-hidden transition-colors duration-300 relative shrink-0 h-[clamp(240px,36vh,360px)] lg:h-[clamp(330px,50vh,520px)]"
              style={{
                border: `3px solid ${
                  actionSignalGuard && screenState === 'running' && !isPaused && phase === 'ACTION' && signalAlert.type === 'POSSIBLY_REST'
                    ? '#f59e0b'
                    : actionSignalGuard && screenState === 'running' && !isPaused && (signalAlert.type === 'NO_DATA' || signalAlert.type === 'SENSOR_CONTACT')
                    ? '#ef4444'
                    : phaseStyle.border
                }`,
                background: '#000',
                contain: 'layout paint',
              }}
            >
          {(() => {
            const isRest = phase === 'REST'
            const activeIsImage = isRest ? restIsImage : gestureIsImage
            const activeSrc = isRest
              ? (relaxVideoError || !normalizedRestMediaUrl ? null : (restIsImage ? normalizedRestMediaUrl : (relaxBlobUrl || normalizedRestMediaUrl)))
              : (gestureIsImage ? gestureMediaUrl : (gestureBlobUrl || gestureMediaUrl))

            if (screenState === 'running' && activeSrc) {
              if (activeIsImage) {
                return (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={`img-${isRest ? 'rest' : gesture.id}-${activeSrc}`}
                    src={activeSrc}
                    alt={isRest ? t('runner.relaxTitle') : displayGestureLabel}
                    className="w-full h-full object-contain bg-black"
                    onError={() => {
                      if (isRest) setRelaxVideoError(true)
                    }}
                  />
                )
              }
              return (
                  <video
                    key="runner-persistent-video"
                    ref={attachVideoRef}
                    aria-label={isRest ? t('runner.relaxTitle') : `${t('runner.gesturePreviewBadge')}: ${displayGestureLabel}`}
                    className="w-full h-full object-contain bg-black"
                  style={{ transform: 'translateZ(0)', willChange: 'transform' }}
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="auto"
                  onLoadedData={(e) => {
                    if (!isPaused && phaseCountdown === null) {
                      ensureVideoPlaying(e.currentTarget, false)
                    }
                  }}
                  onCanPlay={(e) => {
                    if (!isPaused && phaseCountdown === null && e.currentTarget.paused) {
                      ensureVideoPlaying(e.currentTarget, false)
                    }
                  }}
                  onError={(e) => {
                    console.error('[SessionRunner] video error:', loadedMediaSrcRef.current, e.currentTarget.error)
                    const fallback = isRest ? normalizedRestMediaUrl : gestureMediaUrl
                    if (fallback && loadedMediaSrcRef.current !== fallback) {
                      loadedMediaSrcRef.current = fallback
                      e.currentTarget.src = fallback
                      e.currentTarget.load()
                    } else if (isRest) {
                      setRelaxVideoError(true)
                    }
                  }}
                />
              )
            }

            if (isRest && (!restMediaUrl || relaxVideoError)) {
              return (
                <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 animate-fade-in">
                  <div className="w-24 h-24 rounded-full bg-amber-500/20 border-2 border-amber-500/60 flex items-center justify-center mb-4 text-5xl animate-pulse">
                    🖐️
                  </div>
                  <h3 className="text-2xl font-black text-white mb-2">{t('runner.relaxTitle')}</h3>
                  <p className="text-base font-bold text-amber-300 max-w-md">
                    {t('runner.relaxDesc')}
                  </p>
                </div>
              )
            }

            if (!isRest && !gesture.videoUrl) {
              return (
                <div className="w-full h-full flex flex-col items-center justify-center">
                  <span className="text-6xl mb-3">🤚</span>
                  <p className="text-lg font-bold text-white">{displayGestureLabel}</p>
                </div>
              )
            }

            return null
          })()}

          {/* Prominent "CONTOH AKSI" label on top of video during PREPARATION phase */}
          {screenState === 'running' && phase === 'PREPARATION' && phaseCountdown === null && (
            <div
              className="absolute top-3 left-1/2 -translate-x-1/2 z-10 px-5 py-1.5 rounded-full font-black uppercase tracking-widest text-sm shadow-2xl pointer-events-none"
              style={{
                background: 'rgba(29, 78, 216, 0.92)',
                border: '2px solid rgba(147, 197, 253, 0.9)',
                color: '#ffffff',
              }}
            >
              {t('runner.exampleActionOverlay')}
            </div>
          )}

          {/* Click-to-play recovery overlay ONLY if browser autoplay policy blocked playback */}
          {videoPlayBlocked && screenState === 'running' && !isPaused && (
            <button
              type="button"
              onClick={() => ensureVideoPlaying(videoRef.current, false)}
              className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 backdrop-blur-xs cursor-pointer"
            >
              <span className="px-5 py-2.5 rounded-full bg-teal-500 text-white font-bold text-sm shadow-xl flex items-center gap-2">
                ▶ Click to Play Video
              </span>
            </button>
          )}
        </div>

            {/* Info Row */}
            <div className="flex items-center justify-between w-full mt-4 lg:mt-5 gap-4">
              <div className="flex items-center gap-6 sm:gap-10 min-w-0">
                <div className="shrink-0">
                  <p className="text-xs uppercase tracking-wider font-extrabold text-white/90">{t('phase.repetitions')}</p>
                  <p className="text-3xl lg:text-4xl font-black text-white">
                    {repetition} <span className="text-white/70 font-bold text-lg lg:text-xl">/ {config.repetitionCount}</span>
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-wider font-extrabold text-white/90">{t('dashboard.colGesture')}</p>
                  <p className="text-xl lg:text-2xl font-black text-white truncate">{displayGestureLabel}</p>
                </div>
              </div>

              {/* Timer */}
              <div className="text-right shrink-0">
                <p
                  ref={timerBigRef}
                  className="text-5xl lg:text-6xl font-mono tabular-nums font-black tracking-tight text-white drop-shadow-md"
                >
                  {formatTime(timeRemainingRef.current)}
                </p>
              </div>
            </div>

            {/* Progress Bars */}
            <div className="w-full mt-4 lg:mt-5 space-y-2.5">
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="font-extrabold text-white uppercase tracking-wider">{t('runner.phaseRemaining')}</span>
                  <span ref={timerSmallRef} className="font-extrabold text-white">
                    {formatTime(timeRemainingRef.current)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t('runner.phaseRemaining')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(Math.min(100, Math.max(0, initialPhaseProgress)))}
                  className="progress-bar h-3.5 bg-black/50 border border-white/15"
                >
                  <div
                    ref={phaseProgressBarRef}
                    className="progress-bar-fill"
                    style={{
                      width: '100%',
                      transform: `scaleX(${Math.min(1, Math.max(0, initialPhaseProgress / 100))})`,
                      transformOrigin: 'left center',
                      willChange: 'transform',
                      background: `linear-gradient(90deg, ${phaseStyle.text}, ${phaseStyle.border})`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="font-extrabold text-white uppercase tracking-wider">{t('runner.sessionProgress')}</span>
                  <span className="font-black text-teal-300 text-sm">{Math.round(totalProgress)}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t('runner.sessionProgress')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(totalProgress)}
                  className="progress-bar h-3.5 bg-black/50 border border-white/15"
                >
                  <div
                    className="progress-bar-fill"
                    style={{
                      width: `${totalProgress}%`,
                      background: 'linear-gradient(90deg, var(--color-accent), var(--color-preparation))',
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Column on large displays (stacks below on small displays): Compact Signal Confirmation */}
          <aside className="w-full max-w-4xl mx-auto lg:max-w-none lg:mx-0 lg:sticky lg:top-2 shrink-0">
            <LiveSignalPlot
              mode="sidebar"
              defaultView="amp"
              title={t('runner.liveRunningTitle')}
              collapsible
              onTelemetry={handleLiveTelemetry}
              alertLevel={actionSignalGuard && !isPaused ? signalAlert.type : 'NONE'}
              alertBadgeText={
                !actionSignalGuard || isPaused || signalAlert.type === 'NONE'
                  ? null
                  : signalAlert.type === 'POSSIBLY_REST'
                  ? t('signalGuard.badgePossiblyRest')
                  : signalAlert.type === 'SENSOR_CONTACT'
                  ? t('signalGuard.badgeContact')
                  : t('signalGuard.badgeNoData')
              }
            />
          </aside>
        </div>
      </div>

      {/* Bottom info bar */}
      <div className="px-6 py-3.5 flex items-center justify-between border-t border-white/10 bg-black/30">
        <div className="text-sm font-bold text-white flex items-center gap-3 flex-wrap">
          {session.participantName && <span>{t('runner.participant')}: <strong className="text-teal-300">{session.participantName}</strong></span>}
          <span>·</span>
          <button
            type="button"
            onClick={() => setSwitcherOpen(true)}
            title={t('switcher.clickHint')}
            className="inline-flex items-center gap-1.5 hover:text-teal-300 transition-colors cursor-pointer"
          >
            <span>{t('runner.sessionId')}:</span>
            <strong className="font-mono underline decoration-dotted underline-offset-4">{session.id}</strong>
            <ArrowLeftRight className="w-3.5 h-3.5 text-teal-300/80" />
          </button>
        </div>
        <div className="text-xs font-bold text-white/80">
          {t('runner.controlledByAdmin')}
        </div>
      </div>

      {switcherModal}

      {/* Overlay: Session Paused by Researcher */}
      {screenState === 'running' && isPaused && (
        <div
          className="absolute inset-0 flex items-center justify-center z-50 p-6 backdrop-blur-md"
          style={{ background: 'rgba(10, 14, 23, 0.86)' }}
        >
          <div
            className="text-center rounded-2xl p-8 sm:p-10 max-w-md w-full space-y-4 shadow-2xl animate-fade-in"
            style={{
              background: 'var(--bg-card)',
              border: '2px solid rgba(245, 158, 11, 0.55)',
            }}
          >
            <div
              className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center text-3xl"
              style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b' }}
            >
              ⏸
            </div>
            <h2 className="text-2xl font-black" style={{ color: '#f59e0b' }}>
              {t('runner.pausedTitle')}
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {t('runner.pausedDesc')}
            </p>
            <div
              className="rounded-xl p-3.5 text-xs space-y-1 font-mono"
              style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
            >
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-muted)' }}>{t('dashboard.colGesture')}:</span>
                <span className="font-bold" style={{ color: 'var(--text-primary)' }}>{displayGestureLabel}</span>
              </div>
              <div className="flex justify-between">
                <span style={{ color: 'var(--text-muted)' }}>{t('phase.repetitions')}:</span>
                <span className="font-bold" style={{ color: 'var(--text-primary)' }}>
                  {repetition} / {config.repetitionCount}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span style={{ color: 'var(--text-muted)' }}>{t('runner.sessionId')}:</span>
                <button
                  type="button"
                  onClick={() => setSwitcherOpen(true)}
                  title={t('switcher.clickHint')}
                  className="inline-flex items-center gap-1 font-bold hover:underline cursor-pointer"
                  style={{ color: 'var(--color-accent)' }}
                >
                  <span>{session.id}</span>
                  <ArrowLeftRight className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Overlay: Pre-start countdown (3,2,1) */}
      {screenState === 'countdown' && startCountdown !== null && (
        <div className="absolute inset-0 flex items-center justify-center z-50 p-6" style={{ background: 'var(--bg-primary)' }}>
          <div className="text-center max-w-xl w-full space-y-5">
            <p className="text-base uppercase tracking-widest font-black" style={{ color: 'var(--text-primary)' }}>
              {t('runner.getReady')}
            </p>

            {/* Mid-video gesture thumbnail so participant sees the pose to perform */}
            <VideoMidThumbnail
              videoUrl={gesture.videoUrl}
              alt={displayGestureLabel}
              badgeText={t('runner.gesturePreviewBadge')}
              accentBorder="rgba(20, 184, 166, 0.65)"
              className="w-full max-w-md"
            />

            <div
              className="text-8xl sm:text-9xl font-black animate-countdown leading-none"
              key={startCountdown}
              style={{
                color: 'var(--color-accent)',
                textShadow: '0 0 60px rgba(20,184,166,0.55)',
              }}
            >
              {startCountdown}
            </div>

            <div>
              <p className="text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {displayGestureLabel}
              </p>
              <p className="text-xs font-mono mt-1.5" style={{ color: 'var(--text-muted)' }}>
                {t('runner.sessionId')}: {session.id}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Overlay: Phase transition countdown (PREP → ACTION) */}
      {phaseCountdown !== null && (
        <div className="absolute inset-0 flex items-center justify-center z-50 p-6" style={{ background: 'var(--bg-primary)' }}>
          <div className="text-center max-w-xl w-full space-y-5">
            <p className="text-base uppercase tracking-widest font-black text-emerald-400">
              {t('runner.actionStarts')}
            </p>

            {/* Mid-video gesture thumbnail so participant sees the exact target pose */}
            <VideoMidThumbnail
              videoUrl={gesture.videoUrl}
              alt={displayGestureLabel}
              badgeText={t('runner.holdPose')}
              accentBorder="rgba(16, 185, 129, 0.7)"
              className="w-full max-w-md"
            />

            <div
              className="text-8xl sm:text-9xl font-black animate-countdown text-emerald-400 leading-none"
              key={`phase-${phaseCountdown}`}
              style={{ textShadow: '0 0 60px rgba(16,185,129,0.7)' }}
            >
              {phaseCountdown}
            </div>

            <div>
              <p className="text-2xl font-extrabold" style={{ color: 'var(--text-primary)' }}>
                {t('runner.holdPose')} — {displayGestureLabel}
              </p>
              <p className="text-xs font-mono mt-1.5" style={{ color: 'var(--text-muted)' }}>
                {t('runner.sessionId')}: {session.id}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
