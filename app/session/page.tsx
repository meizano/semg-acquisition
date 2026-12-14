'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Radio, RefreshCw, ArrowLeft } from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import LanguageSwitcher from '@/app/components/i18n/LanguageSwitcher'

interface ActiveSessionResponse {
  session: {
    id: string
    status: string
    participantName: string | null
    participantId: string | null
    gesture?: { name: string; label: string }
  } | null
  source: 'running' | 'controlled' | 'pending' | null
}

export default function SessionEntryPage() {
  const router = useRouter()
  const { t } = useI18n()
  const [sessionId, setSessionId] = useState('')
  const [loading, setLoading] = useState(false)
  const [checkingActive, setCheckingActive] = useState(true)
  const [autoRedirecting, setAutoRedirecting] = useState(false)
  const [error, setError] = useState('')

  // Pause auto-redirect if the user has started typing a manual Session ID
  const sessionIdRef = useRef(sessionId)
  useEffect(() => {
    sessionIdRef.current = sessionId
  }, [sessionId])

  const probeActiveSession = useCallback(async () => {
    if (sessionIdRef.current.trim().length > 0) return false
    try {
      const res = await fetch('/api/sessions/active', { cache: 'no-store' })
      if (!res.ok) return false
      const data = (await res.json()) as ActiveSessionResponse
      if (data.session?.id && sessionIdRef.current.trim().length === 0) {
        setAutoRedirecting(true)
        router.replace(`/session/${data.session.id}`)
        return true
      }
      return false
    } catch {
      return false
    } finally {
      setCheckingActive(false)
    }
  }, [router])

  // Auto-detect running or researcher-controlled session on load & poll every 1.5s
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setInterval> | null = null

    probeActiveSession().then((found) => {
      if (found || !active) return
      timer = setInterval(() => {
        if (!active) return
        probeActiveSession()
      }, 1500)
    })

    return () => {
      active = false
      if (timer) clearInterval(timer)
    }
  }, [probeActiveSession])

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = sessionId.trim()
    if (!trimmed) return
    setLoading(true)
    setError('')

    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}`, {
        headers: { 'Cache-Control': 'no-store' },
      })
      if (!res.ok) {
        setError(t('entry.notFound'))
        setLoading(false)
        return
      }
      router.push(`/session/${encodeURIComponent(trimmed)}`)
    } catch {
      setError(t('entry.connectErr'))
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center relative p-4" style={{ background: 'var(--bg-primary)' }}>
      <div className="absolute top-6 left-6 z-20">
        <Link href="/" className="btn btn-ghost text-xs flex items-center gap-1.5">
          <ArrowLeft className="w-4 h-4" />
          {t('login.backHome')}
        </Link>
      </div>
      <div className="absolute top-6 right-6 z-20">
        <LanguageSwitcher />
      </div>

      <div className="glass-card p-8 sm:p-10 max-w-md w-full text-center animate-fade-in">
        {/* Icon */}
        <div className="relative w-20 h-20 mx-auto mb-6">
          <div
            className="absolute inset-0 rounded-2xl animate-ping opacity-25"
            style={{ background: 'var(--color-accent)' }}
          />
          <div
            className="relative w-20 h-20 rounded-2xl flex items-center justify-center"
            style={{ background: 'linear-gradient(135deg, var(--color-accent), var(--color-preparation))' }}
          >
            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
          </div>
        </div>

        <h1 className="text-2xl font-bold mb-1" style={{ color: 'var(--text-primary)' }}>
          {t('entry.title')}
        </h1>

        {checkingActive || autoRedirecting ? (
          <div className="py-6 space-y-3">
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold" style={{ background: 'rgba(20,184,166,0.12)', color: 'var(--color-accent)' }}>
              <RefreshCw className="w-4 h-4 animate-spin" />
              {autoRedirecting ? t('entry.joiningActive') : t('entry.checkingActive')}
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {t('entry.autoDetectHint')}
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm mb-5" style={{ color: 'var(--text-secondary)' }}>
              {t('entry.waitingActiveSubtitle')}
            </p>

            {/* Live Waiting Box */}
            <div
              className="rounded-xl p-4 mb-6 text-left flex items-start gap-3"
              style={{
                background: 'rgba(6, 182, 212, 0.1)',
                border: '1px solid rgba(6, 182, 212, 0.35)',
              }}
            >
              <Radio className="w-5 h-5 shrink-0 mt-0.5 animate-pulse" style={{ color: 'var(--color-accent)' }} />
              <div>
                <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {t('entry.noActiveYet')}
                </p>
                <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {t('entry.waitingActiveHint')}
                </p>
              </div>
            </div>

            {/* Direct Manual Session ID Input (visible immediately when no active session detected) */}
            <div className="border-t pt-5" style={{ borderColor: 'var(--border-default)' }}>
              <p className="text-xs font-semibold mb-3" style={{ color: 'var(--text-muted)' }}>
                {t('entry.manualToggle')}
              </p>

              <form onSubmit={handleJoin} className="space-y-4">
                <div className="text-left">
                  <label className="label">{t('entry.sessionIdLabel')}</label>
                  <input
                    id="session-id-input"
                    className="input text-center font-mono text-base tracking-wider"
                    placeholder={t('entry.placeholder')}
                    value={sessionId}
                    onChange={(e) => {
                      setSessionId(e.target.value)
                      setError('')
                    }}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>

                {error && (
                  <div
                    className="rounded-xl px-4 py-3 text-sm text-left"
                    style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444' }}
                  >
                    ⚠ {error}
                  </div>
                )}

                <button
                  id="btn-join-session"
                  type="submit"
                  className="btn btn-primary w-full text-sm py-2.5 font-bold"
                  disabled={!sessionId.trim() || loading}
                >
                  {loading ? t('entry.connecting') : t('entry.joinBtn')}
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
