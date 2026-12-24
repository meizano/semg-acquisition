import type { SignalAlertSnapshot } from './signal-quality'

// Tracks the session currently open in the Researcher Control Panel (for /session auto-connect)
// AND live participant screen telemetry (for Researcher Control Panel real-time monitoring).

interface ControlledSessionState {
  sessionId: string
  updatedAt: number
}

export interface ParticipantLiveState {
  sessionId: string
  screenState: 'waiting' | 'countdown' | 'running' | 'paused' | 'aborted-remote' | 'cancelled-remote' | 'finished'
  phase: 'PREPARATION' | 'ACTION' | 'REST' | null
  repetition: number
  totalRepetitions: number
  timeRemainingSec: number
  phaseDurationSec: number
  countdownValue: number | null
  countdownKind: 'start' | 'action' | null
  videoPlaying: boolean
  signalAlert?: SignalAlertSnapshot | null
  updatedAt: number
}

const CONTROLLED_TTL_MS = 2 * 60 * 1000 // 2 minutes
const PARTICIPANT_LIVE_TTL_MS = 6_000   // 6 seconds

const globalForActive = globalThis as unknown as {
  __semgControlledSession?: ControlledSessionState | null
  __semgParticipantStates?: Map<string, ParticipantLiveState>
}

function getParticipantMap(): Map<string, ParticipantLiveState> {
  if (!globalForActive.__semgParticipantStates) {
    globalForActive.__semgParticipantStates = new Map<string, ParticipantLiveState>()
  }
  return globalForActive.__semgParticipantStates
}

export function setControlledSession(sessionId: string) {
  globalForActive.__semgControlledSession = {
    sessionId,
    updatedAt: Date.now(),
  }
}

export function clearControlledSession(sessionId?: string) {
  const cur = globalForActive.__semgControlledSession
  if (!cur) return
  if (!sessionId || cur.sessionId === sessionId) {
    globalForActive.__semgControlledSession = null
  }
}

export function getControlledSessionId(): string | null {
  const cur = globalForActive.__semgControlledSession
  if (!cur) return null
  if (Date.now() - cur.updatedAt > CONTROLLED_TTL_MS) {
    globalForActive.__semgControlledSession = null
    return null
  }
  return cur.sessionId
}

export function setParticipantLiveState(state: Omit<ParticipantLiveState, 'updatedAt'>) {
  const map = getParticipantMap()
  map.set(state.sessionId, {
    ...state,
    updatedAt: Date.now(),
  })
  // Keep map small
  if (map.size > 50) {
    const now = Date.now()
    for (const [k, v] of map.entries()) {
      if (now - v.updatedAt > PARTICIPANT_LIVE_TTL_MS * 10) map.delete(k)
    }
  }
}

export function getParticipantLiveState(sessionId: string): ParticipantLiveState | null {
  const map = getParticipantMap()
  const entry = map.get(sessionId)
  if (!entry) return null
  if (Date.now() - entry.updatedAt > PARTICIPANT_LIVE_TTL_MS) {
    return null
  }
  return entry
}
