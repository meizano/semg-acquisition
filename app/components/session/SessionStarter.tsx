'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Hand } from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import VideoMidThumbnail from '@/app/components/session/VideoMidThumbnail'
import LanguageSwitcher from '@/app/components/i18n/LanguageSwitcher'

interface Gesture {
  id: string
  name: string
  label: string
  description: string | null
  videoUrl: string | null
  orderIndex: number
}

interface Config {
  id: string
  name: string
  preparationDuration: number
  actionDuration: number
  restDuration: number
  repetitionCount: number
}

export default function SessionStarter({
  gestures,
  config,
}: {
  gestures: Gesture[]
  config: Config | null
}) {
  const router = useRouter()
  const { t, getGestureLabel } = useI18n()
  const [selectedGesture, setSelectedGesture] = useState<string | null>(null)
  const [participantId, setParticipantId] = useState('')
  const [participantName, setParticipantName] = useState('')
  const [age, setAge] = useState('')
  const [gender, setGender] = useState('')
  const [dominantHand, setDominantHand] = useState('')
  const [condition, setCondition] = useState('')
  const [loading, setLoading] = useState(false)

  async function startSession() {
    if (!selectedGesture) return
    setLoading(true)

    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gestureId: selectedGesture,
          participantId: participantId || undefined,
          participantName: participantName || undefined,
          age: age || undefined,
          gender: gender || undefined,
          dominantHand: dominantHand || undefined,
          condition: condition || undefined,
        }),
      })

      if (!res.ok) throw new Error('Failed to create session')
      const session = await res.json()
      router.push(`/session/${session.id}`)
    } catch {
      alert('Gagal membuat sesi. Coba lagi.')
      setLoading(false)
    }
  }

  const selected = gestures.find(g => g.id === selectedGesture)

  return (
    <div className="min-h-screen" style={{ background: 'var(--bg-primary)' }}>
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4" style={{ borderBottom: '1px solid var(--border-default)' }}>
        <Link href="/" className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center"
            style={{ background: 'linear-gradient(135deg, var(--color-accent), var(--color-preparation))' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
          </div>
          <span className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>EMG Guide</span>
        </Link>
        <div className="flex items-center gap-3">
          <LanguageSwitcher compact />
          <Link href="/admin" className="btn btn-ghost text-sm">{t('home.ctaAdmin')}</Link>
        </div>
      </header>

      <div className="max-w-4xl mx-auto p-6 space-y-6 animate-fade-in">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>{t('starter.title')}</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            {t('starter.subtitle')}
          </p>
        </div>

        {/* Config Info */}
        {config && (
          <div className="glass-card p-4 flex items-center justify-between">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{t('dashboard.activeConfig')}:</span>
              <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{config.name}</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                ({config.preparationDuration}s {t('phase.preparation')} / {config.actionDuration}s {t('phase.action')} / {config.restDuration}s {t('phase.rest')} × {config.repetitionCount} {t('phase.repetitions')})
              </span>
            </div>
            <Link href="/admin/config" className="text-xs" style={{ color: 'var(--color-accent)' }}>{t('dashboard.change')}</Link>
          </div>
        )}

        {/* Participant Metadata Form */}
        <div className="glass-card p-5 space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{t('participant.metaOptional')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label">{t('participant.id')}</label>
              <input className="input" placeholder="e.g. P01" value={participantId} onChange={(e) => setParticipantId(e.target.value)} />
            </div>
            <div>
              <label className="label">{t('participant.name')}</label>
              <input className="input" placeholder="e.g. A.F." value={participantName} onChange={(e) => setParticipantName(e.target.value)} />
            </div>
            <div>
              <label className="label">{t('participant.age')}</label>
              <input type="number" className="input" placeholder="e.g. 24" value={age} onChange={(e) => setAge(e.target.value)} />
            </div>
            <div>
              <label className="label">{t('participant.gender')}</label>
              <select className="input" value={gender} onChange={(e) => setGender(e.target.value)}>
                <option value="">{t('participant.genderPlaceholder')}</option>
                <option value="Male">{t('participant.male')}</option>
                <option value="Female">{t('participant.female')}</option>
              </select>
            </div>
            <div>
              <label className="label">{t('participant.hand')}</label>
              <select className="input" value={dominantHand} onChange={(e) => setDominantHand(e.target.value)}>
                <option value="">{t('participant.handPlaceholder')}</option>
                <option value="Right">{t('participant.right')}</option>
                <option value="Left">{t('participant.left')}</option>
                <option value="Ambidextrous">{t('participant.ambidextrous')}</option>
              </select>
            </div>
            <div>
              <label className="label">{t('participant.condition')}</label>
              <input className="input" placeholder="e.g. Healthy" value={condition} onChange={(e) => setCondition(e.target.value)} />
            </div>
          </div>
        </div>

        {/* Gesture Selection */}
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--text-muted)' }}>
            {t('creator.selectGesture')}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {gestures.map((g) => (
              <button
                key={g.id}
                className="glass-card p-4 text-left transition-all duration-200"
                onClick={() => setSelectedGesture(g.id)}
                style={{
                  borderColor: selectedGesture === g.id ? 'var(--color-accent)' : undefined,
                  boxShadow: selectedGesture === g.id ? '0 0 20px rgba(20, 184, 166, 0.2)' : undefined,
                }}
              >
                {g.videoUrl ? (
                  <div className="rounded-lg overflow-hidden mb-2" style={{ aspectRatio: '16/10', background: '#000' }}>
                    <VideoMidThumbnail
                      videoUrl={g.videoUrl}
                      alt={getGestureLabel(g.name, g.label)}
                      objectFit="cover"
                      bare
                    />
                  </div>
                ) : (
                  <div className="rounded-lg mb-2 flex items-center justify-center text-gray-500" style={{ aspectRatio: '16/10', background: 'var(--bg-primary)' }}>
                    <Hand strokeWidth={1.5} className="w-8 h-8 opacity-70" />
                  </div>
                )}
                <p className="text-sm font-medium" style={{ color: selectedGesture === g.id ? 'var(--color-accent)' : 'var(--text-primary)' }}>
                  {getGestureLabel(g.name, g.label)}
                </p>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{g.name}</p>
              </button>
            ))}
          </div>
        </div>

        {/* Selected & Start */}
        {selected && (
          <div className="sticky bottom-6 z-20 mt-8 animate-slide-up">
            <div className="glass-card p-5 glow-action flex items-center justify-between" style={{ boxShadow: '0 20px 40px rgba(0,0,0,0.8)' }}>
              <div>
              <p className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{t('starter.selectedGesture')}</p>
              <p className="text-lg font-bold mt-1" style={{ color: 'var(--color-accent)' }}>{getGestureLabel(selected.name, selected.label)}</p>
            </div>
            <button className="btn btn-primary text-base px-8 py-3" onClick={startSession} disabled={loading}>
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  {t('starter.preparing')}
                </span>
              ) : (
                <>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="6 3 20 12 6 21 6 3" /></svg>
                  {t('starter.startBtn')}
                </>
              )}
            </button>
          </div>
          </div>
        )}
      </div>
    </div>
  )
}
