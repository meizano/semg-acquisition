'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  Clock,
  Pause,
  Radio,
  RefreshCw,
  X,
} from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'

interface ActiveSessionOption {
  id: string
  status: string
  participantId: string | null
  participantName: string | null
  gestureName: string
  gestureLabel: string
  createdAt: string
  isControlled: boolean
}

interface SessionSwitcherModalProps {
  open: boolean
  currentSessionId: string
  onClose: () => void
  onBeforeSwitch?: () => void
}

export default function SessionSwitcherModal({
  open,
  currentSessionId,
  onClose,
  onBeforeSwitch,
}: SessionSwitcherModalProps) {
  const { t, getGestureLabel } = useI18n()
  const dialogRef = useRef<HTMLDialogElement | null>(null)

  const [sessions, setSessions] = useState<ActiveSessionOption[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [manualId, setManualId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const fetchActiveList = useCallback(async () => {
    setLoadingList(true)
    try {
      const res = await fetch('/api/sessions/active?list=1', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { activeSessions?: ActiveSessionOption[] }
      setSessions(data.activeSessions ?? [])
    } catch {
      // ignore transient errors
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    const dlg = dialogRef.current
    if (!dlg) return
    if (open) {
      setError('')
      setManualId('')
      if (!dlg.open) dlg.showModal()
      fetchActiveList()
    } else if (dlg.open) {
      dlg.close()
    }
  }, [open, fetchActiveList])

  function switchToSession(targetId: string) {
    if (targetId === currentSessionId) {
      onClose()
      return
    }
    onBeforeSwitch?.()
    onClose()
    window.location.href = `/session/${encodeURIComponent(targetId)}`
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = manualId.trim()
    if (!trimmed) return
    if (trimmed === currentSessionId) {
      onClose()
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}`, {
        headers: { 'Cache-Control': 'no-store' },
      })
      if (!res.ok) {
        setError(t('entry.notFound'))
        setSubmitting(false)
        return
      }
      switchToSession(trimmed)
    } catch {
      setError(t('entry.connectErr'))
      setSubmitting(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="session-switcher-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose()
      }}
      className="m-auto p-0 rounded-2xl max-w-lg w-[calc(100%-2rem)] bg-transparent backdrop:bg-black/70 backdrop:backdrop-blur-xs"
    >
      <div
        className="rounded-2xl overflow-hidden shadow-2xl"
        style={{
          background: 'var(--bg-card)',
          border: '1px solid var(--border-default)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-4 flex items-center justify-between gap-3 border-b"
          style={{ borderColor: 'var(--border-default)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: 'rgba(20, 184, 166, 0.14)', color: 'var(--color-accent)' }}
            >
              <ArrowLeftRight className="w-4 h-4" />
            </div>
            <div>
              <h3 id="session-switcher-title" className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                {t('switcher.title')}
              </h3>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {t('switcher.subtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost p-1.5"
            aria-label={t('signalModal.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Active Sessions List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] uppercase tracking-wider font-bold" style={{ color: 'var(--text-muted)' }}>
                {t('switcher.activeListLabel')}
              </p>
              <button
                type="button"
                onClick={fetchActiveList}
                disabled={loadingList}
                className="btn btn-ghost text-xs py-1 px-2 flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                {t('audit.refresh')}
              </button>
            </div>

            {loadingList && sessions.length === 0 ? (
              <div
                className="rounded-xl p-4 text-center text-xs"
                style={{ background: 'var(--bg-primary)', color: 'var(--text-muted)' }}
              >
                {t('entry.checkingActive')}
              </div>
            ) : sessions.length === 0 ? (
              <div
                className="rounded-xl p-4 text-center text-xs"
                style={{ background: 'var(--bg-primary)', color: 'var(--text-muted)' }}
              >
                {t('switcher.noOtherActive')}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {sessions.map((s) => {
                  const isCurrent = s.id === currentSessionId
                  const label = getGestureLabel(s.gestureName, s.gestureLabel)
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => switchToSession(s.id)}
                      className="w-full rounded-xl px-3.5 py-2.5 text-left transition-all flex items-center justify-between gap-3"
                      style={{
                        background: 'var(--bg-primary)',
                        border: isCurrent
                          ? '1.5px solid var(--color-accent)'
                          : '1px solid var(--border-default)',
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                            {label}
                          </span>
                          {s.isControlled && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                              style={{ background: 'rgba(20, 184, 166, 0.16)', color: 'var(--color-accent)' }}
                            >
                              {t('switcher.controlledBadge')}
                            </span>
                          )}
                          {isCurrent && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 flex items-center gap-0.5">
                              <Check className="w-3 h-3" />
                              {t('switcher.currentBadge')}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-secondary)' }}>
                          {s.participantName || t('runner.noName')}
                          {s.participantId ? ` (${s.participantId})` : ''}
                        </p>
                        <p className="text-[10px] font-mono mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                          {s.id}
                        </p>
                      </div>

                      <span
                        className={`badge shrink-0 text-[10px] ${
                          s.status === 'running'
                            ? 'badge-success'
                            : s.status === 'paused'
                            ? 'badge-warning'
                            : 'badge-info'
                        }`}
                      >
                        {s.status === 'running' ? (
                          <Radio className="w-3 h-3 mr-1 animate-pulse" />
                        ) : s.status === 'paused' ? (
                          <Pause className="w-3 h-3 mr-1" />
                        ) : (
                          <Clock className="w-3 h-3 mr-1" />
                        )}
                        {t(`status.${s.status}`)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Manual Session ID Input */}
          <form
            onSubmit={handleManualSubmit}
            className="pt-4 border-t space-y-3"
            style={{ borderColor: 'var(--border-default)' }}
          >
            <label className="text-[11px] uppercase tracking-wider font-bold block" style={{ color: 'var(--text-muted)' }}>
              {t('switcher.manualLabel')}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualId}
                onChange={(e) => {
                  setManualId(e.target.value)
                  setError('')
                }}
                placeholder={t('entry.placeholder')}
                className="input flex-1 font-mono text-sm py-2"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="submit"
                disabled={!manualId.trim() || submitting}
                className="btn btn-primary text-xs font-bold px-4 py-2 shrink-0"
              >
                {submitting ? t('entry.connecting') : t('switcher.switchBtn')}
              </button>
            </div>
            {error && (
              <p className="text-xs font-semibold text-rose-500">
                ⚠ {error}
              </p>
            )}
          </form>
        </div>
      </div>
    </dialog>
  )
}
