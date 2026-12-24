'use client'
import { useId, useState, useMemo, FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  BarChart3,
  Trash2,
  Loader2,
  Pencil,
  X,
  ExternalLink,
  Activity,
  Layers,
  Users,
  List,
  ChevronDown,
  ChevronRight,
  Search,
} from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import AccessibleDialog from '@/app/components/a11y/AccessibleDialog'

interface SessionRow {
  id: string
  participantId: string | null
  participantName: string | null
  age: number | null
  gender: string | null
  dominantHand: string | null
  condition: string | null
  status: string
  gestureName: string
  gestureLabel: string
  sessionTime?: string
  configName: string
  eventCount: number
  emgCount: number
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

interface ParticipantGroup {
  groupKey: string
  participantId: string | null
  participantName: string | null
  sessions: SessionRow[]
  completedCount: number
  totalEmg: number
  latestCreatedAt: string
}

export default function SessionHistory({ sessions }: { sessions: SessionRow[] }) {
  const router = useRouter()
  const { t, locale, getGestureLabel } = useI18n()
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingSession, setEditingSession] = useState<SessionRow | null>(null)
  const [editLoading, setEditLoading] = useState(false)
  const editDialogTitleId = useId()

  // Grouping & search state
  const [groupByParticipant, setGroupByParticipant] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return sessions
    return sessions.filter(
      (s) =>
        (s.participantId && s.participantId.toLowerCase().includes(q)) ||
        (s.participantName && s.participantName.toLowerCase().includes(q)) ||
        s.gestureName.toLowerCase().includes(q) ||
        getGestureLabel(s.gestureName, s.gestureLabel).toLowerCase().includes(q)
    )
  }, [sessions, searchQuery, getGestureLabel])

  const groupedByParticipant = useMemo<ParticipantGroup[]>(() => {
    const map = new Map<string, ParticipantGroup>()
    for (const s of filteredSessions) {
      const pid = s.participantId?.trim() || null
      const key = pid ? `id:${pid}` : '__NO_ID__'
      const existing = map.get(key)
      if (!existing) {
        map.set(key, {
          groupKey: key,
          participantId: pid,
          participantName: s.participantName,
          sessions: [s],
          completedCount: s.status === 'completed' ? 1 : 0,
          totalEmg: s.emgCount,
          latestCreatedAt: s.createdAt,
        })
      } else {
        existing.sessions.push(s)
        if (!existing.participantName && s.participantName) {
          existing.participantName = s.participantName
        }
        if (s.status === 'completed') existing.completedCount += 1
        existing.totalEmg += s.emgCount
        if (new Date(s.createdAt).getTime() > new Date(existing.latestCreatedAt).getTime()) {
          existing.latestCreatedAt = s.createdAt
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime()
    )
  }, [filteredSessions])

  function toggleGroup(key: string) {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function setAllGroupsCollapsed(collapsed: boolean) {
    const next: Record<string, boolean> = {}
    for (const g of groupedByParticipant) next[g.groupKey] = collapsed
    setCollapsedGroups(next)
  }

  function downloadExport(sessionId: string, format: 'csv' | 'json') {
    window.open(`/api/sessions/${sessionId}/events?format=${format}`, '_blank')
  }

  async function handleDelete(sessionId: string) {
    if (!confirm(t('history.confirmDelete'))) return

    setDeletingId(sessionId)
    try {
      await fetch(`/api/sessions/${sessionId}`, { method: 'DELETE' })
      router.refresh()
    } catch {
      alert(t('history.deleteFailed'))
    } finally {
      setDeletingId(null)
    }
  }

  async function handleEditSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!editingSession) return
    setEditLoading(true)

    const formData = new FormData(e.currentTarget)
    const payload = {
      participantId: formData.get('participantId') || null,
      participantName: formData.get('participantName') || null,
      age: formData.get('age') ? parseInt(formData.get('age') as string) : null,
      gender: formData.get('gender') || null,
      dominantHand: formData.get('dominantHand') || null,
      condition: formData.get('condition') || null,
    }

    try {
      const res = await fetch(`/api/sessions/${editingSession.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error('Update failed')
      setEditingSession(null)
      router.refresh()
    } catch {
      alert(t('history.updateFailed'))
    } finally {
      setEditLoading(false)
    }
  }

  function renderSessionRows(rows: SessionRow[], hideParticipantCol = false) {
    return (
      <div className="table-container">
        <table>
          <caption className="visually-hidden">{t('history.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('history.colGesture')}</th>
              {!hideParticipantCol && <th scope="col">{t('history.colParticipant')}</th>}
              <th scope="col">{t('history.colConfig')}</th>
              <th scope="col">{t('history.colStatus')}</th>
              <th scope="col">{t('history.colData')}</th>
              <th scope="col">{t('history.colDuration')}</th>
              <th scope="col">{t('history.colTime')}</th>
              <th scope="col" className="text-right">{t('history.colActions')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const duration =
                s.startedAt && s.completedAt
                  ? Math.round((new Date(s.completedAt).getTime() - new Date(s.startedAt).getTime()) / 1000)
                  : null

              return (
                <tr key={s.id}>
                  <td>
                    <div className="flex items-center gap-2">
                      <div>
                        <span className="font-medium text-sm" style={{ color: 'var(--text-primary)' }}>
                          {getGestureLabel(s.gestureName, s.gestureLabel)}
                        </span>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          {s.gestureName}
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md border shrink-0 ${
                          s.sessionTime === 'SORE'
                            ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                            : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {s.sessionTime === 'SORE' ? `⛅ ${t('common.afternoon')}` : `☀️ ${t('common.morning')}`}
                      </span>
                    </div>
                  </td>
                  {!hideParticipantCol && (
                    <td>
                      <div className="flex flex-col">
                        <span className="font-bold text-sm text-white">{s.participantName || '-'}</span>
                        <div className="flex items-center gap-2 mt-0.5">
                          {s.participantId ? (
                            <Link
                              href={`/admin/status?id=${encodeURIComponent(s.participantId)}`}
                              className="text-[11px] text-teal-400 hover:underline font-mono"
                            >
                              {s.participantId} ➔
                            </Link>
                          ) : (
                            <Link
                              href={`/admin/status?id=${encodeURIComponent(s.participantName || s.id)}`}
                              className="text-[10px] text-teal-400/80 hover:underline"
                            >
                              Audit ➔
                            </Link>
                          )}
                          <Link
                            href={`/admin/participants?id=${encodeURIComponent(s.participantName || s.participantId || '')}`}
                            className="text-[10px] text-amber-400/80 hover:underline font-bold"
                          >
                            24 Gesture ➔
                          </Link>
                        </div>
                      </div>
                    </td>
                  )}
                  <td style={{ color: 'var(--text-secondary)' }}>{s.configName}</td>
                  <td>
                    <span
                      className={`badge ${
                        s.status === 'completed'
                          ? 'badge-success'
                          : s.status === 'running'
                          ? 'badge-info'
                          : s.status === 'aborted'
                          ? 'badge-danger'
                          : 'badge-neutral'
                      }`}
                    >
                      {t(`status.${s.status}`)}
                    </span>
                  </td>
                  <td>
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-teal-300">
                        {s.emgCount > 0 ? `${s.emgCount.toLocaleString(locale)} EMG` : '0 EMG'}
                      </span>
                      <span className="text-[11px] text-white/50">{s.eventCount} events</span>
                    </div>
                  </td>
                  <td style={{ color: 'var(--text-secondary)' }}>{duration ? `${duration}s` : '-'}</td>
                  <td style={{ color: 'var(--text-muted)', fontSize: '13px' }}>
                    {new Date(s.createdAt).toLocaleDateString(locale, {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td>
                    <div className="flex items-center justify-end gap-1">
                      {(s.status === 'pending' || s.status === 'running') && (
                        <Link
                          href={`/admin/sessions/${s.id}`}
                          className="btn btn-ghost text-xs py-1 px-2 flex items-center gap-1"
                          style={{ color: 'var(--color-accent)' }}
                          title={t('history.control')}
                        >
                          <ExternalLink size={13} />
                          {t('history.control')}
                        </Link>
                      )}
                      {(s.eventCount > 0 || s.emgCount > 0) && (
                        <>
                          <button
                            type="button"
                            className="btn btn-ghost text-xs py-1 px-2 text-teal-300 border border-teal-500/30 hover:bg-teal-500/10"
                            onClick={() => downloadExport(s.id, 'csv')}
                            aria-label={`CSV — ${getGestureLabel(s.gestureName, s.gestureLabel)} (${s.participantId || s.id})`}
                            title="Export CSV"
                          >
                            CSV
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost text-xs py-1 px-2 text-teal-300 border border-teal-500/30 hover:bg-teal-500/10"
                            onClick={() => downloadExport(s.id, 'json')}
                            aria-label={`JSON — ${getGestureLabel(s.gestureName, s.gestureLabel)} (${s.participantId || s.id})`}
                            title="Export JSON"
                          >
                            JSON
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost text-teal-500 hover:text-teal-400 hover:bg-teal-500/10 p-1.5 ml-2"
                        onClick={() => setEditingSession(s)}
                        aria-label={`${t('history.editBiodata')} — ${getGestureLabel(s.gestureName, s.gestureLabel)}`}
                        title={t('history.editBiodata')}
                      >
                        <Pencil aria-hidden="true" size={16} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost text-red-500 hover:text-red-400 hover:bg-red-500/10 p-1.5"
                        onClick={() => handleDelete(s.id)}
                        disabled={deletingId === s.id}
                        aria-label={`${t('common.delete')} — ${getGestureLabel(s.gestureName, s.gestureLabel)}`}
                        title={t('common.delete')}
                      >
                        {deletingId === s.id ? (
                          <Loader2 aria-hidden="true" size={16} className="animate-spin" />
                        ) : (
                          <Trash2 aria-hidden="true" size={16} />
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
            {t('history.title')}
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('history.subtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/admin/participants"
            className="btn btn-secondary text-sm flex items-center gap-1.5 text-amber-300 border-amber-500/30 hover:border-amber-400"
          >
            <Layers size={16} />
            {t('history.recapBtn')}
          </Link>
          <Link
            href="/admin/status"
            className="btn btn-secondary text-sm flex items-center gap-1.5 text-teal-300 border-teal-500/30 hover:border-teal-400"
          >
            <Activity size={16} />
            {t('history.auditBtn')}
          </Link>
          <Link href="/admin/sessions/new" className="btn btn-primary text-sm">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            {t('history.newSessionBtn')}
          </Link>
        </div>
      </div>

      {/* Grouping & Filter Bar */}
      {sessions.length > 0 && (
        <div className="glass-card p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              className="input pl-9 py-2 text-sm"
              placeholder={t('history.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div
              className="inline-flex rounded-xl p-1 border"
              style={{ background: 'var(--bg-primary)', borderColor: 'var(--border-default)' }}
            >
              <button
                type="button"
                onClick={() => setGroupByParticipant(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                style={
                  !groupByParticipant
                    ? { background: 'var(--color-accent-soft)', color: 'var(--color-accent)' }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <List size={14} />
                {t('history.viewFlat')}
              </button>
              <button
                type="button"
                onClick={() => setGroupByParticipant(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                style={
                  groupByParticipant
                    ? { background: 'var(--color-accent-soft)', color: 'var(--color-accent)' }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <Users size={14} />
                {t('history.groupByParticipant')} ({groupedByParticipant.length})
              </button>
            </div>

            {groupByParticipant && groupedByParticipant.length > 0 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAllGroupsCollapsed(false)}
                  className="btn btn-ghost text-xs py-1.5 px-2.5 border"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  {t('common.expandAll')}
                </button>
                <button
                  type="button"
                  onClick={() => setAllGroupsCollapsed(true)}
                  className="btn btn-ghost text-xs py-1.5 px-2.5 border"
                  style={{ borderColor: 'var(--border-default)' }}
                >
                  {t('common.collapseAll')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {filteredSessions.length === 0 ? (
        <div className="glass-card p-12 text-center">
          <div className="mb-3 flex items-center justify-center text-gray-400">
            <BarChart3 strokeWidth={1.5} className="w-12 h-12" />
          </div>
          <p style={{ color: 'var(--text-secondary)' }}>{t('history.empty')}</p>
        </div>
      ) : !groupByParticipant ? (
        renderSessionRows(filteredSessions, false)
      ) : (
        <div className="space-y-4">
          {groupedByParticipant.map((grp) => {
            const isCollapsed = !!collapsedGroups[grp.groupKey]
            const auditTarget = grp.participantId || grp.participantName || grp.sessions[0]?.id || ''
            return (
              <div key={grp.groupKey} className="glass-card overflow-hidden">
                <div
                  className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer"
                  style={{
                    background: 'var(--bg-surface)',
                    borderBottom: isCollapsed ? undefined : '1px solid var(--border-default)',
                  }}
                  onClick={() => toggleGroup(grp.groupKey)}
                  role="button"
                  tabIndex={0}
                  aria-expanded={!isCollapsed}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      toggleGroup(grp.groupKey)
                    }
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                    )}
                    <span
                      className="px-2.5 py-1 rounded-lg font-mono text-xs font-black border"
                      style={{
                        background: 'var(--color-accent-soft)',
                        borderColor: 'var(--color-accent)',
                        color: 'var(--color-accent)',
                      }}
                    >
                      {grp.participantId ? `ID: ${grp.participantId}` : t('history.noParticipantId')}
                    </span>
                    {grp.participantName && (
                      <span className="font-bold text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                        {grp.participantName}
                      </span>
                    )}
                    <span className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>
                      · {grp.sessions.length} {t('history.sessionsCount')} ({grp.completedCount}{' '}
                      {t('status.completed').toLowerCase()}) · {grp.totalEmg.toLocaleString(locale)} EMG
                    </span>
                  </div>

                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Link
                      href={`/admin/status?id=${encodeURIComponent(auditTarget)}`}
                      className="btn btn-ghost text-xs py-1 px-2.5 border"
                      style={{ borderColor: 'var(--border-default)', color: 'var(--color-accent)' }}
                    >
                      Audit ➔
                    </Link>
                    <Link
                      href={`/admin/participants?id=${encodeURIComponent(grp.participantName || grp.participantId || '')}`}
                      className="btn btn-ghost text-xs py-1 px-2.5 border"
                      style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
                    >
                      24 Gesture ➔
                    </Link>
                  </div>
                </div>

                {!isCollapsed && <div className="p-2">{renderSessionRows(grp.sessions, true)}</div>}
              </div>
            )
          })}
        </div>
      )}

      {/* Edit Modal (Native <dialog>) */}
      <AccessibleDialog
        open={Boolean(editingSession)}
        onClose={() => setEditingSession(null)}
        labelledBy={editDialogTitleId}
        maxWidthClass="max-w-lg"
      >
        {editingSession && (
          <div className="glass-card w-full overflow-hidden flex flex-col" style={{ background: 'var(--bg-surface)' }}>
            <div
              className="flex justify-between items-center p-4"
              style={{ borderBottom: '1px solid var(--border-default)' }}
            >
              <h2 id={editDialogTitleId} className="font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
                {t('history.editBiodata')}
              </h2>
              <button
                type="button"
                aria-label={t('signalModal.close')}
                className="p-1.5 rounded-lg text-gray-400 hover:text-white transition-colors cursor-pointer"
                onClick={() => setEditingSession(null)}
              >
                <X aria-hidden="true" size={20} />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="edit-participant-id" className="label">{t('participant.id')}</label>
                  <input id="edit-participant-id" name="participantId" className="input" defaultValue={editingSession.participantId || ''} />
                </div>
                <div>
                  <label htmlFor="edit-participant-name" className="label">{t('participant.name')}</label>
                  <input id="edit-participant-name" name="participantName" className="input" defaultValue={editingSession.participantName || ''} />
                </div>
                <div>
                  <label htmlFor="edit-participant-age" className="label">{t('participant.age')}</label>
                  <input id="edit-participant-age" type="number" name="age" className="input" defaultValue={editingSession.age || ''} />
                </div>
                <div>
                  <label htmlFor="edit-participant-gender" className="label">{t('participant.gender')}</label>
                  <select id="edit-participant-gender" name="gender" className="input" defaultValue={editingSession.gender || ''}>
                    <option value="">{t('participant.genderPlaceholder')}</option>
                    <option value="Male">{t('participant.male')}</option>
                    <option value="Female">{t('participant.female')}</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="edit-participant-hand" className="label">{t('participant.hand')}</label>
                  <select id="edit-participant-hand" name="dominantHand" className="input" defaultValue={editingSession.dominantHand || ''}>
                    <option value="">{t('participant.handPlaceholder')}</option>
                    <option value="Right">{t('participant.right')}</option>
                    <option value="Left">{t('participant.left')}</option>
                    <option value="Ambidextrous">{t('participant.ambidextrous')}</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="edit-participant-condition" className="label">{t('participant.condition')}</label>
                  <input id="edit-participant-condition" name="condition" className="input" defaultValue={editingSession.condition || ''} />
                </div>
              </div>

              <div
                className="pt-4 flex justify-end gap-3 mt-2"
                style={{ borderTop: '1px solid var(--border-default)' }}
              >
                <button type="button" className="btn btn-secondary" onClick={() => setEditingSession(null)}>
                  {t('common.cancel')}
                </button>
                <button type="submit" className="btn btn-primary min-w-[100px]" disabled={editLoading}>
                  {editLoading ? <Loader2 aria-hidden="true" size={16} className="animate-spin mx-auto" /> : t('common.save')}
                </button>
              </div>
            </form>
          </div>
        )}
      </AccessibleDialog>
    </div>
  )
}
