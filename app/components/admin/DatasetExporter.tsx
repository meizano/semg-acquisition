'use client'

import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  Archive,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Download,
  Loader2,
  ShieldCheck,
  Search,
  SlidersHorizontal,
  FileText,
  FolderTree,
  RefreshCw,
} from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import type { PhysioNetLicenseId } from '@/app/lib/wfdb'

interface DatasetParticipantSummary {
  id: string
  name: string
  age: number | null
  gender: string | null
  dominantHand: string | null
  totalSessions: number
  completedSessions: number
  sessions1000Hz: number
  sessions200Hz: number
  sessionsOtherHz: number
  totalSamples: number
  uniqueGesturesCount: number
  latestAt: string
}

interface PreviewChecklistItem {
  id: string
  status: 'pass' | 'warn' | 'blocker'
  label: string
}

interface ExportPreview {
  participantCount: number
  sessionCount: number
  excludedEmptyCount: number
  excludedRateCount: number
  samplingRatesHz: number[]
  rateWarningsCount: number
  estimatedTrials: number
  estimatedSamples: number
  participantMapping: Array<{
    originalKey: string
    exportedCode: string
    sessions: number
  }>
  checklist: PreviewChecklistItem[]
}

export default function DatasetExporter() {
  const { t, locale } = useI18n()

  const [participants, setParticipants] = useState<DatasetParticipantSummary[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])

  // Export rules
  const [rateFilter, setRateFilter] = useState<'1000hz_only' | 'all'>('1000hz_only')
  const [onlyCompleted, setOnlyCompleted] = useState(true)
  const [includeRest, setIncludeRest] = useState(true)
  const [dropTransitions, setDropTransitions] = useState(true)
  const [deidentify, setDeidentify] = useState(true)
  const [sessionGrouping, setSessionGrouping] = useState<'by_day_ampm' | 'single_session'>('by_day_ampm')
  const [includeCsvCopy, setIncludeCsvCopy] = useState(false)

  // PhysioNet metadata
  const [title, setTitle] = useState('sEMG Finger-Palm Gesture Dataset')
  const [version, setVersion] = useState('1.0.0')
  const [license, setLicense] = useState<PhysioNetLicenseId>('CC-BY-4.0')
  const [author, setAuthor] = useState('')
  const [institution, setInstitution] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [ethicsApproval, setEthicsApproval] = useState('')

  // Preview & export state
  const [preview, setPreview] = useState<ExportPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportSuccess, setExportSuccess] = useState<string | null>(null)

  const loadSummary = useCallback(async () => {
    setLoadingList(true)
    setListError(null)
    try {
      const res = await fetch('/api/dataset/export')
      if (!res.ok) throw new Error('Failed to load participants')
      const data = await res.json()
      const list = (data.participants || []) as DatasetParticipantSummary[]
      setParticipants(list)
      // Auto-select 1000 Hz participants by default so first-time preview is immediately populated
      const hz1000 = list.filter((p) => p.sessions1000Hz > 0).map((p) => p.id)
      setSelectedIds(hz1000.length > 0 ? hz1000 : list.slice(0, 5).map((p) => p.id))
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Failed to load participants')
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    loadSummary()
  }, [loadSummary])

  const filteredParticipants = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return participants
    return participants.filter(
      (p) => p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q),
    )
  }, [participants, search])

  const buildPayload = useCallback(
    () => ({
      participantIds: selectedIds,
      rateFilter,
      onlyCompleted,
      includeRest,
      dropTransitions,
      deidentify,
      sessionGrouping,
      includeCsvCopy,
      title,
      version,
      license,
      author,
      institution,
      contactEmail,
      ethicsApproval,
    }),
    [
      selectedIds,
      rateFilter,
      onlyCompleted,
      includeRest,
      dropTransitions,
      deidentify,
      sessionGrouping,
      includeCsvCopy,
      title,
      version,
      license,
      author,
      institution,
      contactEmail,
      ethicsApproval,
    ],
  )

  // Live debounced dry-run preview
  useEffect(() => {
    if (loadingList) return
    if (selectedIds.length === 0) {
      setPreview(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(async () => {
      setPreviewLoading(true)
      try {
        const res = await fetch('/api/dataset/export?preview=1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPayload()),
        })
        if (!res.ok) return
        const data = (await res.json()) as ExportPreview
        if (!cancelled) setPreview(data)
      } catch {
        // ignore transient preview error
      } finally {
        if (!cancelled) setPreviewLoading(false)
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [loadingList, selectedIds, buildPayload])

  function toggleParticipant(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  async function handleExportZip() {
    if (selectedIds.length === 0) return
    setExporting(true)
    setExportError(null)
    setExportSuccess(null)
    try {
      const res = await fetch('/api/dataset/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || t('dataset.exportFailed'))
      }

      const blob = await res.blob()
      const cd = res.headers.get('Content-Disposition') || ''
      const match = /filename="?([^"]+)"?/i.exec(cd)
      const filename = match?.[1] || `semg_physionet_wfdb_v${version}.zip`

      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 5000)

      setExportSuccess(
        t('dataset.exportSuccess', {
          filename,
          sizeMb: (blob.size / (1024 * 1024)).toFixed(2),
        }),
      )
    } catch (err) {
      setExportError(err instanceof Error ? err.message : t('dataset.exportFailed'))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1
            className="text-2xl font-black flex items-center gap-2.5"
            style={{ color: 'var(--text-primary)' }}
          >
            <Archive className="w-7 h-7" style={{ color: 'var(--color-accent)' }} />
            <span>{t('dataset.title')}</span>
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            {t('dataset.subtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={loadSummary}
          disabled={loadingList}
          className="btn btn-secondary text-xs py-2 px-3.5 inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
          <span>{t('audit.refresh')}</span>
        </button>
      </div>

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
        {/* LEFT COLUMN: Participants + Rules + Metadata */}
        <div className="space-y-6">
          {/* 1. Participant Selector */}
          <div className="glass-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {t('dataset.selectParticipantsTitle')}
                </h2>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {t('dataset.selectedCount', {
                    selected: selectedIds.length,
                    total: participants.length,
                  })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(participants.filter((p) => p.sessions1000Hz > 0).map((p) => p.id))
                  }
                  className="btn btn-secondary text-xs py-1.5 px-2.5"
                >
                  {t('dataset.select1000HzBtn')}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(participants.map((p) => p.id))}
                  className="btn btn-secondary text-xs py-1.5 px-2.5"
                >
                  {t('live.all')}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="btn btn-ghost text-xs py-1.5 px-2.5"
                >
                  {t('creator.deselectAll')}
                </button>
              </div>
            </div>

            <div className="relative">
              <Search
                className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('dataset.searchPlaceholder')}
                className="input pl-9 text-sm"
              />
            </div>

            {loadingList ? (
              <div className="py-10 text-center">
                <Loader2 className="w-7 h-7 animate-spin mx-auto text-teal-400" />
              </div>
            ) : listError ? (
              <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-300">
                {listError}
              </div>
            ) : (
              <div
                className="max-h-72 overflow-y-auto rounded-xl border divide-y"
                style={{
                  borderColor: 'var(--border-default)',
                  background: 'var(--bg-primary)',
                }}
              >
                {filteredParticipants.map((p) => {
                  const checked = selectedIds.includes(p.id)
                  return (
                    <label
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-white/5 transition-colors"
                      style={{ borderColor: 'var(--border-default)' }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleParticipant(p.id)}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                            {p.name}
                          </div>
                          <div className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                            {p.completedSessions}/{p.totalSessions} {t('history.sessionsCount')} ·{' '}
                            {p.uniqueGesturesCount} gestures · {p.totalSamples.toLocaleString(locale)}{' '}
                            {t('signalModal.samples')}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {p.sessions1000Hz > 0 && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                            1000 Hz ({p.sessions1000Hz})
                          </span>
                        )}
                        {p.sessions200Hz > 0 && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                            200 Hz ({p.sessions200Hz})
                          </span>
                        )}
                      </div>
                    </label>
                  )
                })}
                {filteredParticipants.length === 0 && (
                  <div className="p-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('dataset.noParticipants')}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2. PhysioNet / GRABMyo Export Options */}
          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
              <h2 className="text-base font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <span>{t('dataset.optionsTitle')}</span>
                <HelpTooltip
                  title={t('dataset.optionsTitle')}
                  text={t('tooltip.physionetRules')}
                  doc="manual"
                  section={10}
                />
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="label">{t('dataset.rateFilterLabel')}</label>
                <select
                  className="input text-sm"
                  value={rateFilter}
                  onChange={(e) => setRateFilter(e.target.value as '1000hz_only' | 'all')}
                >
                  <option value="1000hz_only">{t('dataset.rate1000Only')}</option>
                  <option value="all">{t('dataset.rateAll')}</option>
                </select>
              </div>

              <div>
                <label className="label">{t('dataset.sessionGroupingLabel')}</label>
                <select
                  className="input text-sm"
                  value={sessionGrouping}
                  onChange={(e) =>
                    setSessionGrouping(e.target.value as 'by_day_ampm' | 'single_session')
                  }
                >
                  <option value="by_day_ampm">{t('dataset.groupByDayAmPm')}</option>
                  <option value="single_session">{t('dataset.groupSingle')}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {[
                {
                  checked: deidentify,
                  onChange: setDeidentify,
                  label: t('dataset.optDeidentify'),
                },
                {
                  checked: onlyCompleted,
                  onChange: setOnlyCompleted,
                  label: t('dataset.optOnlyCompleted'),
                },
                {
                  checked: includeRest,
                  onChange: setIncludeRest,
                  label: t('dataset.optIncludeRest'),
                },
                {
                  checked: dropTransitions,
                  onChange: setDropTransitions,
                  label: t('dataset.optDropTransitions'),
                },
                {
                  checked: includeCsvCopy,
                  onChange: setIncludeCsvCopy,
                  label: t('dataset.optIncludeCsv'),
                },
              ].map((item) => (
                <label
                  key={item.label}
                  className="flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer"
                  style={{
                    borderColor: 'var(--border-default)',
                    background: 'var(--bg-primary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={item.checked}
                    onChange={(e) => item.onChange(e.target.checked)}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* 3. PhysioNet Publication Metadata */}
          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                {t('dataset.metadataTitle')}
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="label">{t('dataset.metaDatasetTitle')}</label>
                <input
                  className="input text-sm"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div>
                <label className="label">{t('dataset.metaVersion')}</label>
                <input
                  className="input text-sm font-mono"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder="1.0.0"
                />
              </div>

              <div>
                <label className="label">{t('dataset.metaLicense')}</label>
                <select
                  className="input text-sm"
                  value={license}
                  onChange={(e) => setLicense(e.target.value as PhysioNetLicenseId)}
                >
                  <option value="CC-BY-4.0">CC BY 4.0 (Recommended — PhysioNet)</option>
                  <option value="ODC-BY-1.0">ODC-By 1.0 (GRABMyo style)</option>
                  <option value="PLACEHOLDER">Placeholder (Decide later)</option>
                </select>
              </div>

              <div>
                <label className="label">{t('dataset.metaAuthor')}</label>
                <input
                  className="input text-sm"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="e.g. Dr. Jane Doe"
                />
              </div>

              <div>
                <label className="label">{t('dataset.metaEmail')}</label>
                <input
                  className="input text-sm"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="name@university.edu"
                />
              </div>

              <div>
                <label className="label">{t('dataset.metaInstitution')}</label>
                <input
                  className="input text-sm"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="e.g. Biomedical Engineering Lab"
                />
              </div>

              <div>
                <label className="label">{t('dataset.metaEthics')}</label>
                <input
                  className="input text-sm"
                  value={ethicsApproval}
                  onChange={(e) => setEthicsApproval(e.target.value)}
                  placeholder="e.g. IRB #2026-041 (2026-11-01)"
                />
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Live Preview, Checklist & Export Action */}
        <div className="space-y-5 xl:sticky xl:top-6">
          {/* Preview Summary Card */}
          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <ShieldCheck className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
                <span>{t('dataset.previewTitle')}</span>
              </h2>
              {previewLoading && <Loader2 className="w-4 h-4 animate-spin text-teal-400" />}
            </div>

            {preview ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-primary)', borderColor: 'var(--border-default)' }}>
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>
                      {t('backup.previewParticipants')}
                    </div>
                    <div className="text-xl font-black font-mono" style={{ color: 'var(--text-primary)' }}>
                      {preview.participantCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-primary)', borderColor: 'var(--border-default)' }}>
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>
                      {t('dataset.estTrials')}
                    </div>
                    <div className="text-xl font-black font-mono text-teal-400">
                      {preview.estimatedTrials.toLocaleString(locale)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-primary)', borderColor: 'var(--border-default)' }}>
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>
                      {t('backup.previewSessions')}
                    </div>
                    <div className="text-lg font-black font-mono" style={{ color: 'var(--text-primary)' }}>
                      {preview.sessionCount}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border" style={{ background: 'var(--bg-primary)', borderColor: 'var(--border-default)' }}>
                    <div className="text-[10px] uppercase font-bold" style={{ color: 'var(--text-muted)' }}>
                      {t('backup.previewSamples')}
                    </div>
                    <div className="text-lg font-black font-mono text-emerald-400">
                      {preview.estimatedSamples.toLocaleString(locale)}
                    </div>
                  </div>
                </div>

                {(preview.excludedRateCount > 0 || preview.excludedEmptyCount > 0) && (
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {t('dataset.excludedNote', {
                      rateCount: preview.excludedRateCount,
                      emptyCount: preview.excludedEmptyCount,
                    })}
                  </p>
                )}

                {/* De-identified code preview */}
                {preview.participantMapping.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      {t('dataset.codeMappingTitle')}
                    </span>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {preview.participantMapping.map((m) => (
                        <span
                          key={m.originalKey}
                          className="text-[10px] font-mono px-2 py-0.5 rounded border"
                          style={{
                            background: 'var(--bg-primary)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {m.originalKey} → <strong className="text-teal-400">{m.exportedCode}</strong> ({m.sessions})
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* PhysioNet Readiness Checklist */}
                <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-default)' }}>
                  <span className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                    <span>{t('dataset.checklistTitle')}</span>
                    <HelpTooltip
                      title={t('dataset.checklistTitle')}
                      text={t('tooltip.physionetChecklist')}
                      doc="software"
                      section={3}
                      docLabel={t('tooltip.readSoftware')}
                      size={13}
                    />
                  </span>
                  <div className="space-y-1.5">
                    {preview.checklist.map((item) => (
                      <div key={item.id} className="flex items-start gap-2 text-xs">
                        {item.status === 'pass' ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        ) : item.status === 'warn' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        )}
                        <span style={{ color: 'var(--text-secondary)' }}>{item.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {t('dataset.selectHint')}
              </p>
            )}

            {exportError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300">
                {exportError}
              </div>
            )}

            {exportSuccess && (
              <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{exportSuccess}</span>
              </div>
            )}

            <button
              type="button"
              disabled={exporting || !preview || preview.sessionCount === 0}
              onClick={handleExportZip}
              className="btn btn-primary w-full py-3 text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>{exporting ? t('dataset.exporting') : t('dataset.exportBtn')}</span>
            </button>
          </div>

          {/* GRABMyo / PhysioNet Output Layout Preview */}
          <div className="glass-card p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
              <FolderTree className="w-4 h-4" style={{ color: 'var(--color-accent)' }} />
              <span>{t('dataset.layoutTitle')}</span>
            </div>
            <pre
              className="text-[11px] font-mono leading-relaxed p-3 rounded-xl overflow-x-auto"
              style={{
                background: 'var(--bg-primary)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-default)',
              }}
            >
{`RECORDS
subject-info.csv
MotionSequence.txt
gestures.csv
readme.txt
LICENSE.txt
CONVERSION.json
QUALITY_REPORT.json
SHA256SUMS.txt
physionet_load_example.py
Session1/
  session1_participantP01/
    session1_participantP01_gesture1_trial1.hea
    session1_participantP01_gesture1_trial1.dat${includeCsvCopy ? '\ncsv/\n  Session1/*.csv' : ''}`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  )
}
