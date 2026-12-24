/**
 * Shared sEMG Action Signal Quality Guard
 *
 * Detects three critical recording faults specifically important during ACTION phases:
 *  1. NO_DATA        — Bridge offline, hardware disconnected, stream stalled, or all channels disabled
 *  2. SENSOR_CONTACT — Clipped/saturated rail (raw <= 5 or >= 4090) or all enabled channels flatlined
 *  3. POSSIBLY_REST  — Stream is active, but ACTION amplitude does not rise meaningfully above the
 *                      calibrated REST/PREPARATION baseline (participant did not contract or sensor
 *                      is only picking up resting noise floor)
 */

export type SignalAlertType = 'NONE' | 'NO_DATA' | 'SENSOR_CONTACT' | 'POSSIBLY_REST'

export interface SignalAlertSnapshot {
  type: SignalAlertType
  /** Human-readable affected pin labels such as ['A1', 'A4'] */
  affectedPins: string[]
  /** Current or segment peak-channel filtered RMS (ADC counts) */
  actionRms: number | null
  /** Calibrated REST baseline peak-channel filtered RMS (ADC counts) */
  restBaselineRms: number | null
  /** actionRms / restBaselineRms (null if baseline unavailable) */
  ratio: number | null
  /** Repetition numbers flagged during the current session */
  flaggedReps: number[]
  /** Count of active / enabled channels */
  activeChannels: number
  enabledChannels: number
}

export interface LiveChannelStatLike {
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

export interface LiveTelemetryLike {
  bridgeOnline: boolean
  serialConnected: boolean
  isStreaming: boolean
  lastSampleAgoSec: number | null
  channelStats: LiveChannelStatLike[]
}

export interface RestBaselineTracker {
  /** Exponential moving average of peak enabled-channel RMS during REST / PREPARATION */
  peakRmsEma: number | null
  /** Number of clean rest telemetry frames integrated */
  samples: number
}

// Empirically grounded on XIAO nRF52840 + Hello sEMG (12-bit 1000 Hz USB & 100 Hz BLE):
//   - Rest noise floor measured at 8.0–10.9 RMS counts (p ≈ 64–120)
//   - Valid finger-palm contraction rises well above baseline (>= 1.25x and +6 RMS counts)
//   - Reaction-time grace at ACTION onset prevents false alarms during first 650 ms
export const ACTION_REACTION_GRACE_MS = 650
export const ACTION_REST_RATIO_THRESHOLD = 1.25
export const ACTION_MIN_ACTIVE_RMS = 6.0
export const UNCALIBRATED_ACTION_RMS_MIN = 15.0

export function createBaselineTracker(): RestBaselineTracker {
  return { peakRmsEma: null, samples: 0 }
}

/**
 * Update the rolling rest/preparation baseline when the participant is NOT contracting.
 * Only ingests clean, streaming, non-clipped frames so transient plug-in spikes don't poison it.
 */
export function updateRestBaseline(
  tracker: RestBaselineTracker,
  telemetry: LiveTelemetryLike,
): RestBaselineTracker {
  if (!telemetry.bridgeOnline || !telemetry.isStreaming) return tracker
  const enabled = telemetry.channelStats.filter((c) => c.enabled !== false)
  if (enabled.length === 0) return tracker
  const clean = enabled.filter((c) => !c.clipped)
  if (clean.length === 0) return tracker

  const peakRms = clean.reduce((m, c) => Math.max(m, c.rms), 0)
  // Ignore extreme accidental spikes (>300 counts) during REST so baseline reflects true rest floor
  if (peakRms > 300 && tracker.samples >= 2) return tracker

  const alpha = tracker.samples < 5 ? 0.35 : 0.15
  const nextEma =
    tracker.peakRmsEma === null
      ? peakRms
      : tracker.peakRmsEma * (1 - alpha) + peakRms * alpha

  return {
    peakRmsEma: Math.round(nextEma * 10) / 10,
    samples: tracker.samples + 1,
  }
}

/**
 * Evaluate live signal health right now.
 * - During PREPARATION / REST: flags NO_DATA or SENSOR_CONTACT (clipped/flatline) so issues are caught early.
 * - During ACTION: also checks POSSIBLY_REST after the 650 ms reaction grace period.
 */
export function evaluateLiveSignal(params: {
  telemetry: LiveTelemetryLike | null
  phase: 'PREPARATION' | 'ACTION' | 'REST' | null
  phaseElapsedMs: number
  baseline: RestBaselineTracker
  flaggedReps: number[]
}): SignalAlertSnapshot {
  const { telemetry, phase, phaseElapsedMs, baseline, flaggedReps } = params

  if (
    !telemetry ||
    !telemetry.bridgeOnline ||
    !telemetry.serialConnected ||
    !telemetry.isStreaming ||
    (telemetry.lastSampleAgoSec !== null && telemetry.lastSampleAgoSec > 2.2)
  ) {
    return {
      type: 'NO_DATA',
      affectedPins: [],
      actionRms: null,
      restBaselineRms: baseline.peakRmsEma,
      ratio: null,
      flaggedReps,
      activeChannels: 0,
      enabledChannels: 0,
    }
  }

  const enabled = telemetry.channelStats.filter((c) => c.enabled !== false)
  const enabledCount = enabled.length
  const activeCount = enabled.filter((c) => c.active).length

  if (enabledCount === 0) {
    return {
      type: 'NO_DATA',
      affectedPins: [],
      actionRms: null,
      restBaselineRms: baseline.peakRmsEma,
      ratio: null,
      flaggedReps,
      activeChannels: 0,
      enabledChannels: 0,
    }
  }

  const clipped = enabled.filter((c) => c.clipped)
  const flatAll = activeCount === 0
  const peakRms = Math.round(enabled.reduce((m, c) => Math.max(m, c.rms), 0) * 10) / 10
  const baseRms = baseline.samples >= 2 ? baseline.peakRmsEma : null
  const ratio =
    baseRms !== null && baseRms > 0.5
      ? Math.round((peakRms / baseRms) * 100) / 100
      : null

  // 1. Saturated / clipped electrodes or completely flatlined enabled channels
  if (clipped.length > 0 || flatAll) {
    const affectedPins =
      clipped.length > 0
        ? clipped.map((c) => c.pin)
        : enabled.map((c) => c.pin)
    return {
      type: 'SENSOR_CONTACT',
      affectedPins,
      actionRms: peakRms,
      restBaselineRms: baseRms,
      ratio,
      flaggedReps,
      activeChannels: activeCount,
      enabledChannels: enabledCount,
    }
  }

  // 2. During ACTION (after human reaction-time grace window): check if signal looks like REST
  if (phase === 'ACTION' && phaseElapsedMs >= ACTION_REACTION_GRACE_MS) {
    const looksLikeRest =
      baseRms !== null && baseRms > 0.5
        ? peakRms < baseRms * ACTION_REST_RATIO_THRESHOLD || peakRms < ACTION_MIN_ACTIVE_RMS
        : peakRms < UNCALIBRATED_ACTION_RMS_MIN

    if (looksLikeRest) {
      return {
        type: 'POSSIBLY_REST',
        affectedPins: [],
        actionRms: peakRms,
        restBaselineRms: baseRms,
        ratio,
        flaggedReps,
        activeChannels: activeCount,
        enabledChannels: enabledCount,
      }
    }
  }

  return {
    type: 'NONE',
    affectedPins: [],
    actionRms: peakRms,
    restBaselineRms: baseRms,
    ratio,
    flaggedReps,
    activeChannels: activeCount,
    enabledChannels: enabledCount,
  }
}

/**
 * Evaluate a recorded ACTION segment or full gesture against its recorded REST baseline.
 * Used by both `/api/sessions/[id]/signal` (per-window) and `/api/audit/[id]` (per-gesture).
 */
export function evaluateRecordedActionQuality(params: {
  actionSamples: number
  actionAvgRms: number | null
  restAvgRms: number | null
  clippedPct: number
  flatPct: number
}): {
  warning: SignalAlertType
  ratio: number | null
} {
  const { actionSamples, actionAvgRms, restAvgRms, clippedPct, flatPct } = params

  if (actionSamples <= 0) {
    return { warning: 'NO_DATA', ratio: null }
  }

  const ratio =
    actionAvgRms !== null && restAvgRms !== null && restAvgRms > 0.5
      ? Math.round((actionAvgRms / restAvgRms) * 100) / 100
      : null

  // High clipping (>=15% of samples pinned at rail) or mostly flatlined (>=60% near-zero)
  if (clippedPct >= 15 || flatPct >= 60) {
    return { warning: 'SENSOR_CONTACT', ratio }
  }

  // Recorded ACTION energy fails to separate from REST baseline
  if (actionAvgRms !== null) {
    if (restAvgRms !== null && restAvgRms > 0.5) {
      if (
        actionAvgRms < restAvgRms * ACTION_REST_RATIO_THRESHOLD ||
        actionAvgRms < ACTION_MIN_ACTIVE_RMS
      ) {
        return { warning: 'POSSIBLY_REST', ratio }
      }
    } else if (actionAvgRms < UNCALIBRATED_ACTION_RMS_MIN) {
      return { warning: 'POSSIBLY_REST', ratio }
    }
  }

  return { warning: 'NONE', ratio }
}
