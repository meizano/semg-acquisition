'use client'

import { useState, useEffect, useRef, useId } from 'react'
import Link from 'next/link'
import { formatGender, formatDominantHand } from '@/app/lib/export'
import SessionSignalModal from '@/app/components/admin/SessionSignalModal'
import BackupMergeModal from '@/app/components/admin/BackupMergeModal'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import AccessibleDialog from '@/app/components/a11y/AccessibleDialog'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import { 
  Activity, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  RefreshCw, 
  User, 
  RotateCcw, 
  FileSpreadsheet, 
  FileCode,
  ArrowRight,
  TrendingUp,
  ShieldCheck,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Maximize2,
  X,
  Database,
  Trash2,
  Download,
  Loader2,
  Radio,
  ShieldAlert,
  ShieldOff,
} from 'lucide-react'
import type { SignalAlertType } from '@/app/lib/signal-quality'

interface ParticipantOption {
  id: string
  name: string
  sessionCount: number
}

interface GestureAuditItem {
  gestureId: string
  orderIndex: number
  gestureName: string
  gestureLabel: string
  status: string
  sessionId: string | null
  targetActionDurationSec: number
  nominalSampleRateHz: number
  measuredSampleRateHz: number | null
  rateOk: boolean
  transport: string | null
  targetSamples: number
  actualActionSamples: number
  activeSamples: number
  idleSamples: number
  completenessPct: number
  activeSecondsCovered: number
  rating: 'EXCELLENT' | 'GOOD' | 'NEEDS_RETAKE' | 'MISSING'
  ratingLabel: string
  recommendation: string
  actionAvgRms?: number | null
  restAvgRms?: number | null
  actionRestRatio?: number | null
  clippedActionPct?: number
  signalWarning?: SignalAlertType
}

interface AuditData {
  participant: {
    participantId: string | null
    participantName: string
    age: number | null
    gender: string | null
    dominantHand: string | null
    condition: string | null
    totalSessionsCount: number
  }
  summary: {
    totalGestures: number
    completedCount: number
    gestureProgressPct: number
    averageActionCompletenessPct: number
    lossPattern: {
      type: 'DISTRIBUTED_NORMAL' | 'CONCENTRATED_LOSS' | 'INCOMPLETE_GESTURES'
      title: string
      description: string
      problematicGestures: {
        orderIndex: number
        gestureName: string
        completenessPct: number
        sessionId: string | null
      }[]
    }
  }
  gestures: GestureAuditItem[]
}

export default function ParticipantStatusAudit({
  participants,
  initialParticipantId,
  initialActionSignalGuard = true,
}: {
  participants: ParticipantOption[]
  initialParticipantId?: string
  initialActionSignalGuard?: boolean
}) {
  const { t, locale, getGestureLabel } = useI18n()
  const [actionSignalGuard, setActionSignalGuard] = useState(initialActionSignalGuard)

  const toggleActionSignalGuard = async () => {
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
  }
  const [selectedId, setSelectedId] = useState<string>(
    initialParticipantId || (participants.length > 0 ? participants[0].id : '')
  )
  const [auditData, setAuditData] = useState<AuditData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retakeLoading, setRetakeLoading] = useState<string | null>(null)
  const [isDiagnosisExpanded, setIsDiagnosisExpanded] = useState(false)
  const [showDiagnosisModal, setShowDiagnosisModal] = useState(false)
  const [signalModalSession, setSignalModalSession] = useState<{
    sessionId: string
    gestureLabel: string
  } | null>(null)
  const [backupModalOpen, setBackupModalOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [backupDownloaded, setBackupDownloaded] = useState(false)
  const [deleteConfirmed, setDeleteConfirmed] = useState(false)
  const [deletingAll, setDeletingAll] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null)
  const deleteTitleId = useId()

  useEffect(() => {
    const dialog = deleteDialogRef.current
    if (!dialog) return
    if (deleteDialogOpen) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [deleteDialogOpen])

  useEffect(() => {
    const dialog = deleteDialogRef.current
    if (!dialog) return
    const onClose = () => {
      setDeleteDialogOpen(false)
      setDeleteError(null)
    }
    dialog.addEventListener('close', onClose)
    return () => dialog.removeEventListener('close', onClose)
  }, [])

  function openDeleteDialog() {
    setBackupDownloaded(false)
    setDeleteConfirmed(false)
    setDeleteError(null)
    setDeleteDialogOpen(true)
  }

  function handleBackupBeforeDelete() {
    if (!selectedId) return
    window.open(`/api/backup/export?participantId=${encodeURIComponent(selectedId)}`, '_blank')
    setBackupDownloaded(true)
  }

  async function handleDeleteAllSessions() {
    if (!selectedId || !deleteConfirmed) return
    setDeletingAll(true)
    setDeleteError(null)
    try {
      const res = await fetch(`/api/participants/${encodeURIComponent(selectedId)}`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || t('audit.deleteAllFailed'))
      }
      setDeleteDialogOpen(false)
      window.location.href = '/admin/status'
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : t('audit.deleteAllFailed'))
      setDeletingAll(false)
    }
  }

  useEffect(() => {
    if (!selectedId) return
    setIsDiagnosisExpanded(false)
    setShowDiagnosisModal(false)

    async function fetchAudit() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/audit/${encodeURIComponent(selectedId)}`)
        if (!res.ok) {
          throw new Error('Gagal memuat audit data partisipan')
        }
        const data = await res.json()
        setAuditData(data)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan')
      } finally {
        setLoading(false)
      }
    }

    fetchAudit()
  }, [selectedId])

  async function handleRetake(gestureId: string, gestureName: string) {
    if (!auditData) return
    const conf = confirm(
      `Buat sesi baru untuk pengambilan ulang (Retake) gesture "${gestureName}" dengan biodata partisipan ${auditData.participant.participantName}?`
    )
    if (!conf) return

    setRetakeLoading(gestureId)
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gestureIds: [gestureId],
          participantId: auditData.participant.participantId || undefined,
          participantName: auditData.participant.participantName !== '-' ? auditData.participant.participantName : undefined,
          age: auditData.participant.age || undefined,
          gender: auditData.participant.gender || undefined,
          dominantHand: auditData.participant.dominantHand || undefined,
          condition: auditData.participant.condition || undefined,
        }),
      })

      if (!res.ok) throw new Error('Gagal membuat sesi retake')
      const created = await res.json()
      window.location.href = `/admin/sessions/${created.id}`
    } catch {
      alert('Gagal membuat sesi retake. Coba lagi.')
      setRetakeLoading(null)
    }
  }

  function downloadExport(sessionId: string, format: 'csv' | 'json') {
    window.open(`/api/sessions/${sessionId}/events?format=${format}`, '_blank')
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Activity className="text-teal-400 w-7 h-7" />
            {t('audit.title')}
          </h1>
          <p className="text-sm mt-1 text-white/80">
            {t('audit.subtitle')}
          </p>
        </div>

        {/* Participant Selector + Backup/Import/Merge */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setBackupModalOpen(true)}
              className="btn btn-secondary text-xs py-2 px-3.5 border border-teal-500/35 text-teal-200 hover:bg-teal-500/15 flex items-center gap-1.5 font-bold"
            >
              <Database size={14} />
              <span>{t('backup.openBtn')}</span>
            </button>
            <HelpTooltip
              title={t('backup.modalTitle')}
              text={t('tooltip.backupMerge')}
              doc="manual"
              section={9}
            />
          </div>

          <label className="text-xs uppercase font-extrabold text-white/80 whitespace-nowrap">
            {t('audit.selectParticipant')}:
          </label>
          <select
            className="input min-w-[220px] text-sm font-bold text-white bg-black/50 border-teal-500/30"
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {participants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sessionCount} {t('history.sessionsCount')})
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && (
        <div className="glass-card p-12 text-center">
          <RefreshCw className="w-8 h-8 animate-spin mx-auto text-teal-400 mb-3" />
          <p className="text-base font-bold text-white">Menganalisis data rekaman sEMG...</p>
        </div>
      )}

      {error && (
        <div className="glass-card p-8 text-center border border-red-500/40 bg-red-500/10">
          <AlertTriangle className="w-10 h-10 text-red-400 mx-auto mb-2" />
          <p className="text-base font-bold text-white">{error}</p>
        </div>
      )}

      {!loading && !error && auditData && (
        <>
          {/* Participant Info Banner */}
          <div className="glass-card p-5 border border-white/10 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-xl bg-teal-500/20 border border-teal-500/40 flex items-center justify-center text-teal-300">
                <User size={24} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-black text-white">{auditData.participant.participantName}</h2>
                  {auditData.participant.participantId && (
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-white/10 font-mono font-bold text-teal-300 border border-white/15">
                      {auditData.participant.participantId}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/70 mt-1">
                  <span>Usia: <strong className="text-white">{auditData.participant.age ? `${auditData.participant.age} th` : '-'}</strong></span>
                  <span>Gender: <strong className="text-white">{formatGender(auditData.participant.gender)}</strong></span>
                  <span>Tangan: <strong className="text-white">{formatDominantHand(auditData.participant.dominantHand)}</strong></span>
                  <span>Kondisi: <strong className="text-white">{auditData.participant.condition || '-'}</strong></span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openDeleteDialog}
                className="btn btn-ghost text-xs py-2 px-3.5 border border-rose-500/40 text-rose-300 hover:bg-rose-500/15 hover:text-rose-200 flex items-center gap-1.5 font-bold"
                title={t('audit.deleteAllTooltip')}
              >
                <Trash2 size={14} />
                <span>{t('audit.deleteAllBtn')}</span>
              </button>
              <Link href="/admin/sessions/new" className="btn btn-primary text-xs py-2 px-4 flex items-center gap-1.5 text-white font-bold">
                {t('audit.newSession')}
              </Link>
            </div>
          </div>

          {/* Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* Card 1: Kelengkapan Gesture */}
            <div className="glass-card p-5 border border-white/10 flex flex-col justify-between">
              <div>
                <p className="text-xs uppercase tracking-wider font-extrabold text-white/70">{t('audit.completenessCard')}</p>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-3xl font-black text-white">
                    {auditData.summary.completedCount}
                  </span>
                  <span className="text-sm font-bold text-white/60">/ {auditData.summary.totalGestures} Gesture</span>
                  <span className="ml-auto text-sm font-black text-teal-400">
                    {auditData.summary.gestureProgressPct}%
                  </span>
                </div>
              </div>
              <div className="w-full bg-white/10 rounded-full h-2 mt-3 overflow-hidden">
                <div 
                  className="bg-teal-500 h-full rounded-full transition-all duration-500" 
                  style={{ width: `${auditData.summary.gestureProgressPct}%` }}
                />
              </div>
            </div>

            {/* Card 2: Rata-Rata Sinyal ACTION */}
            <div className="glass-card p-5 border border-white/10 flex flex-col justify-between">
              <div>
                <p className="text-xs uppercase tracking-wider font-extrabold text-white/70 flex items-center gap-1.5">
                  <span>{t('audit.actionAvgCard')}</span>
                  <HelpTooltip
                    title={t('audit.actionAvgCard')}
                    text={t('tooltip.auditRateTarget')}
                    doc="manual"
                    section={8}
                    size={13}
                  />
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-3xl font-black text-white">
                    {auditData.summary.averageActionCompletenessPct}%
                  </span>
                  <span className={`text-xs px-2 py-0.5 rounded font-black ml-auto ${
                    auditData.summary.averageActionCompletenessPct >= 90 
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' 
                      : auditData.summary.averageActionCompletenessPct >= 75
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  }`}>
                    {auditData.summary.averageActionCompletenessPct >= 90 ? 'DATA SIAP' : auditData.summary.averageActionCompletenessPct >= 75 ? 'CUKUP' : 'PERLU PERBAIKAN'}
                  </span>
                </div>
              </div>
              {(() => {
                const recorded = auditData.gestures.filter((g) => g.sessionId !== null)
                const nominalRates = Array.from(new Set(recorded.map((g) => g.nominalSampleRateHz)))
                const measuredRates = recorded
                  .map((g) => g.measuredSampleRateHz)
                  .filter((r): r is number => r !== null)
                const avgMeasured =
                  measuredRates.length > 0
                    ? Math.round((measuredRates.reduce((a, b) => a + b, 0) / measuredRates.length) * 10) / 10
                    : null
                const rateLabel = nominalRates.length > 0 ? `${nominalRates.join('/')} Hz` : '1000 Hz'
                const rateIssues = recorded.filter((g) => g.measuredSampleRateHz !== null && !g.rateOk).length
                return (
                  <div className="mt-3 space-y-1">
                    <p className="text-[11px] text-white/65">
                      {t('audit.rateTargetHint', {
                        rate: rateLabel,
                        measured: avgMeasured !== null ? `${avgMeasured} Hz` : '-',
                      })}
                    </p>
                    {rateIssues > 0 && (
                      <p className="text-[10px] font-bold text-amber-300 flex items-center gap-1">
                        <AlertTriangle size={11} />
                        <span>{t('audit.rateDeviationWarn', { count: String(rateIssues) })}</span>
                      </p>
                    )}
                  </div>
                )
              })()}
            </div>

            {/* Card 3: Status Pola Sinyal (Accessible disclosure + modal trigger — no nested interactive elements) */}
            <div
              className={`glass-card p-5 border flex flex-col justify-between transition-all duration-300 relative ${
                auditData.summary.lossPattern.type === 'DISTRIBUTED_NORMAL'
                  ? 'border-emerald-500/40 bg-emerald-500/5'
                  : auditData.summary.lossPattern.type === 'CONCENTRATED_LOSS'
                  ? 'border-amber-500/40 bg-amber-500/5'
                  : 'border-rose-500/40 bg-rose-500/5'
              } ${isDiagnosisExpanded ? 'ring-2 ring-teal-400/50 shadow-xl' : ''}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {auditData.summary.lossPattern.type === 'DISTRIBUTED_NORMAL' ? (
                      <ShieldCheck aria-hidden="true" className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <AlertCircle aria-hidden="true" className="w-4 h-4 text-amber-400 shrink-0" />
                    )}
                    <h3 className="text-xs uppercase tracking-wider font-extrabold text-white">
                      {t('audit.diagnosisCard')}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowDiagnosisModal(true)}
                      className="p-1.5 rounded-md text-white/60 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
                      aria-label={t('a11y.openDiagnosisDialog')}
                      title={t('a11y.openDiagnosisDialog')}
                    >
                      <Maximize2 aria-hidden="true" size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsDiagnosisExpanded((prev) => !prev)}
                      aria-expanded={isDiagnosisExpanded}
                      aria-label={isDiagnosisExpanded ? t('common.collapse') : t('common.expand')}
                      className="p-1.5 rounded-md text-white/60 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
                    >
                      {isDiagnosisExpanded ? <ChevronUp aria-hidden="true" size={16} /> : <ChevronDown aria-hidden="true" size={16} />}
                    </button>
                  </div>
                </div>

                <p className="text-sm font-extrabold text-white mt-1.5">
                  {auditData.summary.lossPattern.title}
                </p>
              </div>

              <div className="mt-2.5">
                <p className={`text-xs text-white/90 leading-relaxed transition-all duration-300 ${
                  isDiagnosisExpanded ? 'line-clamp-none' : 'line-clamp-2'
                }`}>
                  {auditData.summary.lossPattern.description}
                </p>

                {/* Daftar gesture bermasalah jika card dibuka */}
                {isDiagnosisExpanded && auditData.summary.lossPattern.problematicGestures?.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-white/10 space-y-1.5">
                    <span className="text-[11px] font-bold text-amber-300 block uppercase tracking-wider">
                      Gesture Terindikasi Anomali:
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {auditData.summary.lossPattern.problematicGestures.map((pg) => (
                        <span 
                          key={pg.orderIndex}
                          className="px-2 py-0.5 rounded-md bg-black/40 border border-amber-500/30 text-[11px] font-medium text-amber-200"
                        >
                          #{pg.orderIndex} {pg.gestureName} ({pg.completenessPct}%)
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-3 pt-2 border-t border-white/5 flex items-center justify-between text-[10px] font-bold tracking-wider uppercase">
                  <span className={`${
                    auditData.summary.lossPattern.type === 'DISTRIBUTED_NORMAL'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  } flex items-center gap-1`}>
                    {isDiagnosisExpanded ? (
                      <>Tutup diagnosa lengkap <ChevronUp size={11} /></>
                    ) : (
                      <>Klik untuk baca selengkapnya <ChevronDown size={11} /></>
                    )}
                  </span>
                  <span className="text-white/40 text-[9px] font-normal">Klik Card</span>
                </div>
              </div>
            </div>
          </div>

          {/* Table of 12 Gestures */}
          <div className="glass-card overflow-hidden border border-white/10">
            <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-extrabold text-base text-white">{t('audit.tableTitle')}</h3>
                <p className="text-xs text-white/60">{t('audit.tableSubtitle')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={toggleActionSignalGuard}
                  aria-pressed={actionSignalGuard}
                  title={t('signalGuard.toggleTooltip')}
                  className={`px-3 py-1 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    actionSignalGuard
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30'
                      : 'bg-white/5 border-white/15 text-white/55 hover:text-white'
                  }`}
                >
                  {actionSignalGuard ? (
                    <ShieldAlert size={13} className="text-amber-300" />
                  ) : (
                    <ShieldOff size={13} />
                  )}
                  <span>
                    {t('signalGuard.label')}: {actionSignalGuard ? t('common.on') : t('common.off')}
                  </span>
                </button>
                <span className="text-xs text-teal-300 font-bold bg-teal-500/10 px-3 py-1 rounded-full border border-teal-500/20 inline-flex items-center gap-1.5">
                  <span>Ambang batas aktif: &gt; 10 ADC (Filter Butterworth + Kalman)</span>
                  <HelpTooltip
                    title={t('audit.tableTitle')}
                    text={t('tooltip.activeThreshold')}
                    doc="manual"
                    section={8}
                    size={13}
                  />
                </span>
              </div>
            </div>

            <div className="table-container">
              <table>
                <caption className="visually-hidden">{t('audit.tableTitle')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('audit.colOrder')}</th>
                    <th scope="col">{t('audit.colGesture')}</th>
                    <th scope="col">{t('audit.colStatus')}</th>
                    <th scope="col">{t('audit.colDuration')}</th>
                    <th scope="col">{t('audit.colSamples')}</th>
                    <th scope="col">{t('audit.colCompleteness')}</th>
                    <th scope="col">{t('audit.colDiagnosis')}</th>
                    <th scope="col" className="text-right">{t('audit.colAction')}</th>
                  </tr>
                </thead>
                <tbody>
                  {auditData.gestures.map((g) => {
                    const isExcellent = g.rating === 'EXCELLENT'
                    const isGood = g.rating === 'GOOD'
                    const isRetake = g.rating === 'NEEDS_RETAKE'
                    const isMissing = g.rating === 'MISSING'
                    const sigWarn =
                      actionSignalGuard && g.sessionId && g.signalWarning && g.signalWarning !== 'NONE'
                        ? g.signalWarning
                        : null

                    return (
                      <tr
                        key={g.gestureId}
                        className={
                          sigWarn === 'POSSIBLY_REST'
                            ? 'bg-amber-500/5'
                            : sigWarn === 'SENSOR_CONTACT' || sigWarn === 'NO_DATA'
                            ? 'bg-rose-500/5'
                            : undefined
                        }
                      >
                        <td>
                          <span className="w-6 h-6 rounded-md bg-white/10 font-mono font-black text-xs text-teal-300 flex items-center justify-center border border-white/15">
                            #{g.orderIndex}
                          </span>
                        </td>
                        <td>
                          <div>
                            <span className="font-bold text-sm text-white">
                              {getGestureLabel(g.gestureName, g.gestureLabel)}
                            </span>
                            <p className="text-xs text-white/50">{g.gestureName}</p>
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${
                            g.status === 'completed' ? 'badge-success' :
                            g.status === 'running' ? 'badge-info' :
                            g.status === 'aborted' ? 'badge-danger' : 'badge-neutral'
                          }`}>
                            {g.status === 'completed' ? 'Selesai' : g.status}
                          </span>
                        </td>
                        <td className="text-white/80 font-mono text-xs">
                          {g.targetActionDurationSec > 0 ? `${g.targetActionDurationSec}s target` : '-'}
                        </td>
                        <td>
                          <div className="flex flex-col gap-0.5">
                            <span className="text-xs font-bold text-white font-mono">
                              {g.activeSamples.toLocaleString(locale)} / {g.targetSamples.toLocaleString(locale)}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              {g.sessionId && (
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded font-mono font-bold ${
                                    g.measuredSampleRateHz === null
                                      ? 'bg-white/10 text-white/50'
                                      : g.rateOk
                                      ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                  }`}
                                  title={t('audit.deviceFreqTooltip', {
                                    nominal: String(g.nominalSampleRateHz),
                                  })}
                                >
                                  <Radio size={9} />
                                  {g.measuredSampleRateHz !== null
                                    ? `${g.measuredSampleRateHz} / ${g.nominalSampleRateHz} Hz`
                                    : `${g.nominalSampleRateHz} Hz target`}
                                </span>
                              )}
                              <span className="text-white/50">
                                {g.idleSamples > 0 ? `${g.idleSamples} noise (≤10)` : '0 noise'}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-2 min-w-[120px]">
                            <div className="flex-1 bg-white/10 rounded-full h-2 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  isExcellent ? 'bg-emerald-400' : isGood ? 'bg-amber-400' : 'bg-rose-500'
                                }`}
                                style={{ width: `${g.completenessPct}%` }}
                              />
                            </div>
                            <span className={`text-xs font-black font-mono ${
                              isExcellent ? 'text-emerald-300' : isGood ? 'text-amber-300' : 'text-rose-400'
                            }`}>
                              {g.completenessPct}%
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="flex flex-col items-start gap-1">
                            <span className={`text-xs font-extrabold px-2 py-0.5 rounded ${
                              isExcellent ? 'bg-emerald-500/20 text-emerald-300' :
                              isGood ? 'bg-amber-500/20 text-amber-300' :
                              'bg-rose-500/20 text-rose-300'
                            }`}>
                              {g.ratingLabel}
                            </span>
                            {sigWarn === 'POSSIBLY_REST' && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/45"
                                title={
                                  g.actionAvgRms !== null && g.actionAvgRms !== undefined && g.restAvgRms !== null && g.restAvgRms !== undefined
                                    ? t('signalGuard.rmsComparison', {
                                        action: g.actionAvgRms.toFixed(1),
                                        rest: g.restAvgRms.toFixed(1),
                                        ratio: g.actionRestRatio !== null && g.actionRestRatio !== undefined ? g.actionRestRatio.toFixed(2) : '-',
                                      })
                                    : t('signalGuard.possiblyRestDesc')
                                }
                              >
                                <AlertTriangle size={10} className="shrink-0" />
                                <span>
                                  {t('signalGuard.auditPossiblyRestShort', {
                                    ratio:
                                      g.actionRestRatio !== null && g.actionRestRatio !== undefined
                                        ? `${g.actionRestRatio.toFixed(2)}×`
                                        : '≈1×',
                                  })}
                                </span>
                              </span>
                            )}
                            {sigWarn === 'SENSOR_CONTACT' && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 border border-rose-400/45"
                                title={t('signalGuard.contactFaultDesc')}
                              >
                                <AlertTriangle size={10} className="shrink-0" />
                                <span>
                                  {t('signalGuard.badgeContact')}
                                  {g.clippedActionPct ? ` (${g.clippedActionPct}% clip)` : ''}
                                </span>
                              </span>
                            )}
                            {sigWarn === 'NO_DATA' && (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 border border-rose-400/45"
                              >
                                <AlertTriangle size={10} className="shrink-0" />
                                <span>{t('signalGuard.badgeNoData')}</span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center justify-end gap-1.5">
                            {g.sessionId && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-ghost text-xs py-1 px-2 text-teal-300 border border-teal-500/30 hover:border-teal-400 hover:bg-teal-500/15 flex items-center gap-1 font-bold"
                                  onClick={() =>
                                    setSignalModalSession({
                                      sessionId: g.sessionId!,
                                      gestureLabel: `#${g.orderIndex} ${getGestureLabel(g.gestureName, g.gestureLabel)}`,
                                    })
                                  }
                                  title={t('audit.viewSignalTooltip')}
                                >
                                  <Activity size={13} />
                                  <span>{t('audit.viewSignal')}</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost text-xs py-1 px-2 text-white/70 hover:text-white"
                                  onClick={() => downloadExport(g.sessionId!, 'csv')}
                                  aria-label={`Export CSV — ${getGestureLabel(g.gestureName, g.gestureLabel)}`}
                                  title="Export CSV"
                                >
                                  <FileSpreadsheet aria-hidden="true" size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost text-xs py-1 px-2 text-white/70 hover:text-white"
                                  onClick={() => downloadExport(g.sessionId!, 'json')}
                                  aria-label={`Export JSON — ${getGestureLabel(g.gestureName, g.gestureLabel)}`}
                                  title="Export JSON"
                                >
                                  <FileCode aria-hidden="true" size={14} />
                                </button>
                              </>
                            )}
                            {(isRetake || isMissing) && (
                              <button
                                className="btn btn-primary text-xs py-1 px-2.5 font-bold flex items-center gap-1 bg-amber-500 hover:bg-amber-400 text-black shadow-md"
                                onClick={() => handleRetake(g.gestureId, g.gestureName)}
                                disabled={retakeLoading === g.gestureId}
                                title="Ambil Ulang Data Gesture Ini"
                              >
                                {retakeLoading === g.gestureId ? (
                                  <RefreshCw size={12} className="animate-spin" />
                                ) : (
                                  <RotateCcw size={12} />
                                )}
                                {t('audit.retake')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal Dialog Diagnosa Lengkap (Native <dialog>) */}
      <AccessibleDialog
        open={Boolean(showDiagnosisModal && auditData)}
        onClose={() => setShowDiagnosisModal(false)}
        labelledBy="audit-diagnosis-dialog-title"
        maxWidthClass="max-w-lg"
      >
        {auditData && (
          <div className="glass-card w-full p-6 space-y-4 border border-white/20 shadow-2xl relative" style={{ background: 'var(--bg-surface)' }}>
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className={`p-2.5 rounded-xl ${
                  auditData.summary.lossPattern.type === 'DISTRIBUTED_NORMAL'
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'bg-amber-500/20 text-amber-400'
                }`}>
                  {auditData.summary.lossPattern.type === 'DISTRIBUTED_NORMAL' ? (
                    <ShieldCheck aria-hidden="true" size={26} />
                  ) : (
                    <AlertCircle aria-hidden="true" size={26} />
                  )}
                </div>
                <div>
                  <h2 id="audit-diagnosis-dialog-title" className="text-lg font-black text-white">
                    {t('audit.diagnosisCard')}
                  </h2>
                  <p className="text-xs text-teal-300 font-semibold">
                    {auditData.participant.participantName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDiagnosisModal(false)}
                className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-all cursor-pointer"
                aria-label={t('signalModal.close')}
              >
                <X aria-hidden="true" size={18} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-2">
              <span className={`inline-block text-[10px] font-extrabold uppercase px-2 py-0.5 rounded ${
                auditData.summary.lossPattern.type === 'DISTRIBUTED_NORMAL'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              }`}>
                {auditData.summary.lossPattern.type}
              </span>
              <h3 className="text-sm font-extrabold text-white">
                {auditData.summary.lossPattern.title}
              </h3>
              <p className="text-xs leading-relaxed text-white/90">
                {auditData.summary.lossPattern.description}
              </p>
            </div>

            {auditData.summary.lossPattern.problematicGestures?.length > 0 && (
              <div className="space-y-2">
                <span className="text-xs font-bold text-amber-300 uppercase tracking-wider block">
                  Daftar Gesture Yang Terindikasi Anomali:
                </span>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 scrollbar-thin">
                  {auditData.summary.lossPattern.problematicGestures.map((pg) => (
                    <div
                      key={pg.orderIndex}
                      className="p-2.5 rounded-lg bg-black/40 border border-white/10 flex items-center justify-between text-xs"
                    >
                      <span className="font-bold text-white">
                        #{pg.orderIndex} {pg.gestureName}
                      </span>
                      <span className="font-mono text-amber-300 font-bold">
                        {pg.completenessPct}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowDiagnosisModal(false)}
                className="btn btn-secondary text-xs px-5 py-2 font-bold"
              >
                {t('signalModal.close')}
              </button>
            </div>
          </div>
        )}
      </AccessibleDialog>
      {/* Full-session signal viewer modal (native <dialog>) */}
      <SessionSignalModal
        sessionId={signalModalSession?.sessionId ?? null}
        gestureLabel={signalModalSession?.gestureLabel}
        defaultShowActionWarnings={actionSignalGuard}
        onClose={() => setSignalModalSession(null)}
      />

      {/* Backup Export / Import / Merge Modal (native <dialog>) */}
      <BackupMergeModal
        open={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        participants={participants}
        selectedParticipantId={selectedId}
        selectedParticipantName={auditData?.participant.participantName}
        onMutated={(focusId) => {
          if (focusId) {
            window.location.href = `/admin/status?participantId=${encodeURIComponent(focusId)}`
          } else {
            window.location.reload()
          }
        }}
      />

      {/* Delete All Sessions Confirmation Dialog (with Backup Offer) */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby={deleteTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="m-auto w-[92vw] max-w-lg rounded-2xl border border-rose-500/45 bg-slate-950 text-white p-0 shadow-2xl overflow-hidden"
      >
        {auditData && (
          <div className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-400 shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 id={deleteTitleId} className="text-base font-black text-white">
                    {t('audit.deleteAllDialogTitle')}
                  </h2>
                  <p className="text-xs text-rose-300 font-semibold">
                    {auditData.participant.participantName}
                    {auditData.participant.participantId ? ` (${auditData.participant.participantId})` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => deleteDialogRef.current?.close()}
                className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/10"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-100 leading-relaxed">
              {t('audit.deleteAllDialogBody', {
                participant: auditData.participant.participantName,
                count: String(auditData.participant.totalSessionsCount ?? 0),
              })}
            </div>

            {/* Prominent Backup Offer Before Delete */}
            <div className="p-4 rounded-xl bg-teal-500/10 border border-teal-500/35 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-teal-200">
                  {t('audit.deleteBackupOfferTitle')}
                </span>
                {backupDownloaded && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300">
                    <CheckCircle2 size={13} />
                    {t('audit.deleteBackupDone')}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/70 leading-relaxed">
                {t('audit.deleteBackupOfferDesc')}
              </p>
              <button
                type="button"
                onClick={handleBackupBeforeDelete}
                className="btn btn-secondary w-full text-xs py-2 font-bold border border-teal-400/50 text-teal-200 hover:bg-teal-500/20 flex items-center justify-center gap-2"
              >
                <Download size={14} />
                <span>{t('audit.deleteBackupBtn')}</span>
              </button>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-white/85 cursor-pointer select-none">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={deleteConfirmed}
                onChange={(e) => setDeleteConfirmed(e.target.checked)}
              />
              <span>{t('audit.deleteConfirmCheckbox')}</span>
            </label>

            {deleteError && (
              <div className="p-3 rounded-lg bg-rose-500/20 border border-rose-500/40 text-xs text-rose-200">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={deletingAll}
                onClick={() => deleteDialogRef.current?.close()}
                className="btn btn-ghost text-xs px-4 py-2 border border-white/15"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={!deleteConfirmed || deletingAll}
                onClick={handleDeleteAllSessions}
                className="btn text-xs px-4 py-2 font-bold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 flex items-center gap-1.5"
              >
                {deletingAll ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Trash2 size={14} />
                )}
                <span>{deletingAll ? t('audit.deletingAll') : t('audit.deleteAllConfirmBtn')}</span>
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  )
}
