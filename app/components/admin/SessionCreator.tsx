'use client'

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Hand,
  Check,
  CheckSquare,
  Square,
  ListOrdered,
  GripVertical,
  ArrowUp,
  ArrowDown,
  X,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
} from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import VideoMidThumbnail from '@/app/components/session/VideoMidThumbnail'
import { useAnnouncer } from '@/app/components/a11y/SrAnnouncer'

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
  morningCutoffHour?: number
  minRestIntervalHours?: number
}

export default function SessionCreator({
  gestures,
  config,
}: {
  gestures: Gesture[]
  config: Config | null
}) {
  const router = useRouter()
  const { t, getGestureLabel } = useI18n()
  const { announce } = useAnnouncer()

  const sortedGestures = useMemo(() => {
    return [...gestures].sort((a, b) => a.orderIndex - b.orderIndex)
  }, [gestures])

  const currentHour = (new Date().getUTCHours() + 7) % 24
  const defaultSessionTime = currentHour < (config?.morningCutoffHour ?? 12) ? 'PAGI' : 'SORE'

  // selectedGestures holds gesture IDs in the exact execution ladder order
  const [selectedGestures, setSelectedGestures] = useState<string[]>([])
  const [sessionTime, setSessionTime] = useState<'PAGI' | 'SORE'>(defaultSessionTime)
  const [participantId, setParticipantId] = useState('')
  const [participantName, setParticipantName] = useState('')
  const [age, setAge] = useState('')
  const [gender, setGender] = useState('')
  const [dominantHand, setDominantHand] = useState('')
  const [condition, setCondition] = useState('')
  const [loading, setLoading] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // Collapsible sections
  const [participantCollapsed, setParticipantCollapsed] = useState(false)
  const [gridCollapsed, setGridCollapsed] = useState(false)

  // Drag-and-drop state for the execution ladder
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)

  const isAllSelected = sortedGestures.length > 0 && selectedGestures.length === sortedGestures.length

  function toggleGesture(id: string) {
    setSelectedGestures((prev) =>
      prev.includes(id) ? prev.filter((gId) => gId !== id) : [...prev, id]
    )
    setFormError(null)
  }

  function handleSelectAll() {
    if (isAllSelected) {
      setSelectedGestures([])
    } else {
      setSelectedGestures(sortedGestures.map((g) => g.id))
    }
    setFormError(null)
  }

  function resetLadderToDefaultOrder() {
    setSelectedGestures((prev) => {
      const set = new Set(prev)
      return sortedGestures.filter((g) => set.has(g.id)).map((g) => g.id)
    })
  }

  function moveInLadder(fromIdx: number, toIdx: number) {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= selectedGestures.length) return
    const movedId = selectedGestures[fromIdx]
    const movedGesture = sortedGestures.find((g) => g.id === movedId)
    setSelectedGestures((prev) => {
      const next = [...prev]
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      return next
    })
    if (movedGesture) {
      announce(
        t('a11y.movedGesture', {
          gesture: getGestureLabel(movedGesture.name, movedGesture.label),
          pos: String(toIdx + 1),
          total: String(selectedGestures.length),
        }),
        'polite',
      )
    }
  }

  function handleDragStart(idx: number) {
    setDragIdx(idx)
  }

  function handleDragOver(e: React.DragEvent, idx: number) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverIdx !== idx) setDragOverIdx(idx)
  }

  function handleDrop(e: React.DragEvent, targetIdx: number) {
    e.preventDefault()
    if (dragIdx !== null && dragIdx !== targetIdx) {
      moveInLadder(dragIdx, targetIdx)
    }
    setDragIdx(null)
    setDragOverIdx(null)
  }

  function handleDragEnd() {
    setDragIdx(null)
    setDragOverIdx(null)
  }

  const orderedSelected = useMemo(() => {
    const byId = new Map(sortedGestures.map((g) => [g.id, g]))
    return selectedGestures.map((id) => byId.get(id)).filter((g): g is Gesture => Boolean(g))
  }, [selectedGestures, sortedGestures])

  const missingFields = useMemo(() => {
    const missing: string[] = []
    if (!participantId.trim()) missing.push(t('participant.id'))
    const ageNum = Number(age)
    if (!age.trim() || !Number.isFinite(ageNum) || ageNum <= 0) missing.push(t('participant.age'))
    if (!gender) missing.push(t('participant.gender'))
    if (!dominantHand) missing.push(t('participant.hand'))
    return missing
  }, [participantId, age, gender, dominantHand, t])

  async function createSession() {
    if (missingFields.length > 0) {
      setParticipantCollapsed(false)
      const msg = t('creator.missingMandatory', { fields: missingFields.join(', ') })
      setFormError(msg)
      announce(msg, 'assertive')
      return
    }
    if (selectedGestures.length === 0) {
      const msg = t('creator.missingGesture')
      setFormError(msg)
      announce(msg, 'assertive')
      return
    }

    setFormError(null)
    setLoading(true)

    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gestureIds: selectedGestures,
          sessionTime,
          participantId: participantId.trim(),
          participantName: participantName.trim() || undefined,
          age: age.trim(),
          gender,
          dominantHand,
          condition: condition.trim() || undefined,
        }),
      })

      if (!res.ok) throw new Error('Failed to create session')
      const data = await res.json()
      router.push(`/admin/sessions/${data.id}`)
    } catch {
      setFormError(t('creator.createFailed'))
      setLoading(false)
    }
  }

  const genderOptions = [
    { value: 'Male', label: t('participant.male') },
    { value: 'Female', label: t('participant.female') },
  ]

  const handOptions = [
    { value: 'Right', label: t('participant.right') },
    { value: 'Left', label: t('participant.left') },
    { value: 'Ambidextrous', label: t('participant.ambidextrous') },
  ]

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
            {t('creator.title')}
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            {t('creator.subtitle')}
          </p>
        </div>
        <Link href="/admin/sessions" className="btn btn-ghost text-sm">
          {t('creator.backHistory')}
        </Link>
      </div>

      {/* Config Info */}
      {config && (
        <div className="glass-card p-4 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-medium uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              {t('dashboard.activeConfig')}:
            </span>
            <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              {config.name}
            </span>
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              ({config.preparationDuration}s {t('phase.preparation')} / {config.actionDuration}s {t('phase.action')} /{' '}
              {config.restDuration}s {t('phase.rest')} × {config.repetitionCount} {t('phase.repetitions')})
            </span>
          </div>
          <Link href="/admin/config" className="text-xs font-semibold" style={{ color: 'var(--color-accent)' }}>
            {t('dashboard.change')}
          </Link>
        </div>
      )}

      {/* Participant Metadata Form (Collapsible) */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
              {t('creator.participantSection')}
            </h2>
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              ({t('creator.requiredHint')})
            </span>
            {participantCollapsed && participantId.trim() && (
              <span
                className="text-xs font-mono px-2 py-0.5 rounded-md border"
                style={{
                  background: 'var(--color-accent-soft)',
                  borderColor: 'var(--color-accent)',
                  color: 'var(--color-accent)',
                }}
              >
                {participantId.trim()}
                {age ? ` · ${age}` : ''}
                {gender ? ` · ${gender}` : ''}
                {dominantHand ? ` · ${dominantHand}` : ''}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setParticipantCollapsed((c) => !c)}
            aria-expanded={!participantCollapsed}
            className="btn btn-ghost text-xs px-2.5 py-1.5 border shrink-0"
            style={{ borderColor: 'var(--border-default)' }}
            title={participantCollapsed ? t('common.expand') : t('common.collapse')}
          >
            {participantCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>

        {!participantCollapsed && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Mandatory: Participant ID */}
              <div>
                <label htmlFor="creator-participant-id" className="label">
                  {t('participant.id')} <span className="text-rose-500 font-bold" aria-hidden="true">*</span>
                </label>
                <input
                  id="creator-participant-id"
                  className="input"
                  required
                  aria-invalid={Boolean(formError && !participantId.trim())}
                  autoComplete="off"
                  placeholder="e.g. P01"
                  value={participantId}
                  onChange={(e) => {
                    setParticipantId(e.target.value)
                    setFormError(null)
                  }}
                />
              </div>

              {/* Optional: Name / Initials */}
              <div>
                <label htmlFor="creator-participant-name" className="label">{t('participant.name')}</label>
                <input
                  id="creator-participant-name"
                  className="input"
                  autoComplete="name"
                  placeholder="e.g. A.F."
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                />
              </div>

              {/* Mandatory: Age */}
              <div>
                <label htmlFor="creator-participant-age" className="label">
                  {t('participant.age')} <span className="text-rose-500 font-bold" aria-hidden="true">*</span>
                </label>
                <input
                  id="creator-participant-age"
                  type="number"
                  min={1}
                  max={120}
                  required
                  aria-invalid={Boolean(formError && (!age.trim() || Number(age) <= 0))}
                  className="input"
                  placeholder="e.g. 24"
                  value={age}
                  onChange={(e) => {
                    setAge(e.target.value)
                    setFormError(null)
                  }}
                />
              </div>

              {/* Optional: Condition */}
              <div>
                <label htmlFor="creator-participant-condition" className="label">{t('participant.condition')}</label>
                <input
                  id="creator-participant-condition"
                  className="input"
                  placeholder="e.g. Healthy"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                />
              </div>

              {/* Mandatory: Gender (Radio Buttons) */}
              <div>
                <fieldset>
                  <legend className="label">
                    {t('participant.gender')} <span className="text-rose-500 font-bold">*</span>
                  </legend>
                  <div className="grid grid-cols-2 gap-2.5">
                    {genderOptions.map((opt) => {
                      const active = gender === opt.value
                      return (
                        <label
                          key={opt.value}
                          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-all text-sm font-medium"
                          style={{
                            background: active ? 'var(--color-accent-soft)' : 'var(--bg-primary)',
                            borderColor: active ? 'var(--color-accent)' : 'var(--border-default)',
                            color: active ? 'var(--color-accent)' : 'var(--text-primary)',
                          }}
                        >
                          <input
                            type="radio"
                            name="participant_gender"
                            value={opt.value}
                            checked={active}
                            onChange={() => {
                              setGender(opt.value)
                              setFormError(null)
                            }}
                            className="w-4 h-4 shrink-0"
                          />
                          <span>{opt.label}</span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              </div>

              {/* Mandatory: Dominant Hand (Radio Buttons) */}
              <div>
                <fieldset>
                  <legend className="label">
                    {t('participant.hand')} <span className="text-rose-500 font-bold">*</span>
                  </legend>
                  <div className="grid grid-cols-3 gap-2">
                    {handOptions.map((opt) => {
                      const active = dominantHand === opt.value
                      return (
                        <label
                          key={opt.value}
                          className="flex items-center gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-all text-xs sm:text-sm font-medium"
                          style={{
                            background: active ? 'var(--color-accent-soft)' : 'var(--bg-primary)',
                            borderColor: active ? 'var(--color-accent)' : 'var(--border-default)',
                            color: active ? 'var(--color-accent)' : 'var(--text-primary)',
                          }}
                        >
                          <input
                            type="radio"
                            name="participant_dominant_hand"
                            value={opt.value}
                            checked={active}
                            onChange={() => {
                              setDominantHand(opt.value)
                              setFormError(null)
                            }}
                            className="w-4 h-4 shrink-0"
                          />
                          <span className="truncate">{opt.label}</span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              </div>
            </div>

            {/* Session Time (Morning vs Afternoon) */}
            <div className="pt-3 border-t border-white/10" role="group" aria-labelledby="session-time-group-label">
              <p id="session-time-group-label" className="label">{t('creator.sessionTimeLabel')}</p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setSessionTime('PAGI')}
                  aria-pressed={sessionTime === 'PAGI'}
                  className="p-3.5 rounded-xl border flex items-center justify-center gap-3 transition-all cursor-pointer"
                  style={{
                    background: sessionTime === 'PAGI' ? 'rgba(245, 158, 11, 0.16)' : 'var(--bg-primary)',
                    borderColor: sessionTime === 'PAGI' ? '#f59e0b' : 'var(--border-default)',
                    color: sessionTime === 'PAGI' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <span className="text-2xl" aria-hidden="true">☀️</span>
                  <div className="text-left">
                    <div className="text-xs uppercase font-black tracking-wider">{t('creator.morningSession')}</div>
                    <div className="text-[10px] font-medium opacity-75">
                      {t('creator.morningHint', { hour: config?.morningCutoffHour ?? 12 })}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSessionTime('SORE')}
                  aria-pressed={sessionTime === 'SORE'}
                  className="p-3.5 rounded-xl border flex items-center justify-center gap-3 transition-all cursor-pointer"
                  style={{
                    background: sessionTime === 'SORE' ? 'rgba(99, 102, 241, 0.16)' : 'var(--bg-primary)',
                    borderColor: sessionTime === 'SORE' ? '#6366f1' : 'var(--border-default)',
                    color: sessionTime === 'SORE' ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <span className="text-2xl" aria-hidden="true">⛅</span>
                  <div className="text-left">
                    <div className="text-xs uppercase font-black tracking-wider">{t('creator.afternoonSession')}</div>
                    <div className="text-[10px] font-medium opacity-75">
                      {t('creator.afternoonHint', { hour: config?.morningCutoffHour ?? 12 })}
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Gesture Selection Grid (Collapsible) */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
              {t('creator.selectGesture')}
            </h2>
            <span
              className="text-xs px-2.5 py-0.5 rounded-full font-semibold"
              style={{
                background: 'var(--color-accent-soft)',
                color: 'var(--color-accent)',
              }}
            >
              {t('creator.selectedOf', { selected: selectedGestures.length, total: sortedGestures.length })}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAll}
              className="btn btn-ghost text-xs py-1.5 px-3 flex items-center gap-1.5 border"
              style={{
                borderColor: 'var(--color-accent)',
                color: 'var(--color-accent)',
              }}
            >
              {isAllSelected ? (
                <>
                  <Square size={14} />
                  {t('creator.deselectAll')}
                </>
              ) : (
                <>
                  <CheckSquare size={14} />
                  {t('creator.selectAll', { total: sortedGestures.length })}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setGridCollapsed((c) => !c)}
              aria-expanded={!gridCollapsed}
              className="btn btn-ghost text-xs px-2.5 py-1.5 border"
              style={{ borderColor: 'var(--border-default)' }}
              title={gridCollapsed ? t('common.expand') : t('common.collapse')}
            >
              {gridCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {!gridCollapsed && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {sortedGestures.map((g) => {
              const isSelected = selectedGestures.includes(g.id)
              const selectionIndex = selectedGestures.indexOf(g.id)
              const displayLabel = getGestureLabel(g.name, g.label)

              return (
                <button
                  key={g.id}
                  type="button"
                  className="rounded-2xl border p-4 text-left transition-all duration-200 relative group cursor-pointer"
                  onClick={() => toggleGesture(g.id)}
                  style={{
                    borderColor: isSelected ? 'var(--color-accent)' : 'var(--border-default)',
                    boxShadow: isSelected ? '0 0 0 2px var(--color-accent-soft)' : undefined,
                    background: isSelected ? 'var(--color-accent-soft)' : 'var(--bg-primary)',
                  }}
                >
                  {/* Light & Dark theme readable Sequence Badge */}
                  <div
                    className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md text-[11px] font-black shadow-sm border"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: isSelected ? 'var(--color-accent)' : 'var(--border-default)',
                      color: isSelected ? 'var(--color-accent)' : 'var(--text-primary)',
                    }}
                  >
                    {t('creator.orderBadge', { n: g.orderIndex })}
                  </div>

                  {/* Selection Checkmark / Ladder Step Badge */}
                  <div
                    className="absolute top-2.5 right-2.5 z-10 w-6 h-6 rounded-full flex items-center justify-center transition-all text-xs font-black border"
                    style={
                      isSelected
                        ? {
                            background: 'var(--color-accent)',
                            borderColor: 'var(--color-accent)',
                            color: '#ffffff',
                          }
                        : {
                            background: 'var(--bg-surface)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-muted)',
                          }
                    }
                  >
                    {isSelected ? selectionIndex + 1 : <Check size={13} strokeWidth={2.5} />}
                  </div>

                  {g.videoUrl ? (
                    <div className="rounded-lg overflow-hidden mb-2 mt-6" style={{ aspectRatio: '16/10', background: '#000' }}>
                      <VideoMidThumbnail
                        videoUrl={g.videoUrl}
                        alt={displayLabel}
                        objectFit="cover"
                        bare
                      />
                    </div>
                  ) : (
                    <div
                      className="rounded-lg mb-2 mt-6 flex items-center justify-center"
                      style={{ aspectRatio: '16/10', background: 'var(--bg-surface)', color: 'var(--text-muted)' }}
                    >
                      <Hand strokeWidth={1.5} className="w-8 h-8 opacity-70" />
                    </div>
                  )}
                  <p
                    className="text-sm font-semibold"
                    style={{ color: isSelected ? 'var(--color-accent)' : 'var(--text-primary)' }}
                  >
                    {displayLabel}
                  </p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {g.name}
                  </p>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Inline Draggable Execution Order Ladder & Submit Panel (NO floating popup!) */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2
              className="text-sm font-extrabold uppercase tracking-wider flex items-center gap-2"
              style={{ color: 'var(--text-primary)' }}
            >
              <ListOrdered size={16} style={{ color: 'var(--color-accent)' }} />
              <span>{t('creator.ladderTitle', { count: orderedSelected.length })}</span>
              <HelpTooltip
                title={t('creator.ladderTitle', { count: orderedSelected.length })}
                text={t('tooltip.executionLadder')}
                doc="manual"
                section={7}
              />
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {t('creator.ladderHint')}
            </p>
          </div>

          {orderedSelected.length > 1 && (
            <button
              type="button"
              onClick={resetLadderToDefaultOrder}
              className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
            >
              <RotateCcw size={13} />
              {t('creator.resetOrder')}
            </button>
          )}
        </div>

        {/* Ladder Rows */}
        {orderedSelected.length === 0 ? (
          <div
            className="rounded-xl border border-dashed p-6 text-center text-sm"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-muted)',
              background: 'var(--bg-primary)',
            }}
          >
            {t('creator.ladderEmpty')}
          </div>
        ) : (
          <ol className="space-y-2" aria-label={t('creator.ladderTitle', { count: orderedSelected.length })}>
            {orderedSelected.map((g, idx) => {
              const isDragging = dragIdx === idx
              const isDropTarget = dragOverIdx === idx && dragIdx !== idx
              return (
                <li
                  key={g.id}
                  draggable
                  onDragStart={() => handleDragStart(idx)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDrop={(e) => handleDrop(e, idx)}
                  onDragEnd={handleDragEnd}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border transition-all cursor-grab active:cursor-grabbing select-none"
                  style={{
                    background: isDropTarget ? 'var(--color-accent-soft)' : 'var(--bg-primary)',
                    borderColor: isDropTarget ? 'var(--color-accent)' : 'var(--border-default)',
                    opacity: isDragging ? 0.5 : 1,
                    transform: isDropTarget ? 'scale(1.005)' : undefined,
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <GripVertical className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    <span
                      className="w-7 h-7 rounded-lg font-mono font-black text-xs flex items-center justify-center shrink-0"
                      style={{
                        background: 'var(--color-accent)',
                        color: '#ffffff',
                      }}
                    >
                      {idx + 1}
                    </span>
                    {g.videoUrl && (
                      <div className="w-14 h-9 rounded-md overflow-hidden shrink-0" style={{ background: '#000', border: '1px solid var(--border-default)' }}>
                        <VideoMidThumbnail
                          videoUrl={g.videoUrl}
                          alt={getGestureLabel(g.name, g.label)}
                          objectFit="cover"
                          bare
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <span className="text-sm font-bold block truncate" style={{ color: 'var(--text-primary)' }}>
                        {getGestureLabel(g.name, g.label)}
                      </span>
                      <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                        {g.name} · #{g.orderIndex}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveInLadder(idx, idx - 1)}
                      disabled={idx === 0}
                      className="btn btn-ghost p-1.5 disabled:opacity-30"
                      title={t('creator.moveUp')}
                      aria-label={t('creator.moveUp')}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveInLadder(idx, idx + 1)}
                      disabled={idx === orderedSelected.length - 1}
                      className="btn btn-ghost p-1.5 disabled:opacity-30"
                      title={t('creator.moveDown')}
                      aria-label={t('creator.moveDown')}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleGesture(g.id)}
                      className="btn btn-ghost p-1.5 text-rose-400 hover:text-rose-300"
                      title={t('common.delete')}
                      aria-label={t('common.delete')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}

        {/* Inline Validation Banner */}
        {formError && (
          <div
            className="flex items-center gap-2.5 rounded-xl px-4 py-3 text-sm font-medium"
            style={{
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: '#ef4444',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Inline Submit Footer */}
        <div
          className="pt-4 flex items-center justify-between flex-wrap gap-3"
          style={{ borderTop: '1px solid var(--border-default)' }}
        >
          <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {missingFields.length > 0 ? (
              <span className="text-amber-400 font-semibold">
                {t('creator.missingMandatory', { fields: missingFields.join(', ') })}
              </span>
            ) : orderedSelected.length > 0 ? (
              <span>{t('creator.willCreate', { count: orderedSelected.length })}</span>
            ) : (
              <span>{t('creator.missingGesture')}</span>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary text-sm sm:text-base px-7 py-3 shadow-lg font-extrabold"
            onClick={createSession}
            disabled={loading || orderedSelected.length === 0}
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                {t('creator.creating')}
              </span>
            ) : (
              <>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polygon points="6 3 20 12 6 21 6 3" />
                </svg>
                {t('creator.createBtn', { count: orderedSelected.length })}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
