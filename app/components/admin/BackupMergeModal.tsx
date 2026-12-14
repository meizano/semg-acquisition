'use client'

import { useEffect, useId, useRef, useState } from 'react'
import {
  Database,
  Download,
  Upload,
  GitMerge,
  X,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  FileJson,
  ArrowRight,
  Users,
} from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'

export interface ParticipantOption {
  id: string
  name: string
  sessionCount: number
}

interface BackupMergeModalProps {
  open: boolean
  initialTab?: 'export' | 'import' | 'merge'
  onClose: () => void
  participants: ParticipantOption[]
  selectedParticipantId: string
  selectedParticipantName?: string
  onMutated: (focusParticipantId?: string) => void
}

interface PreviewParticipant {
  key: string
  participantId: string | null
  participantName: string | null
  sessionCount: number
  duplicateSessionCount: number
  emgCount: number
  gestures: string[]
  existsInDb: boolean
}

interface ImportPreview {
  totalSessions: number
  totalEmgRecords: number
  participants: PreviewParticipant[]
}

interface ImportResult {
  importedSessions: number
  skippedDuplicates: number
  importedEvents: number
  importedEmgRecords: number
}

interface MergeResult {
  mergedSessions: number
  sourceId: string
  targetId: string
  targetName: string
}

export default function BackupMergeModal({
  open,
  initialTab = 'export',
  onClose,
  participants,
  selectedParticipantId,
  selectedParticipantName,
  onMutated,
}: BackupMergeModalProps) {
  const { t, locale } = useI18n()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()

  const [tab, setTab] = useState<'export' | 'import' | 'merge'>(initialTab)

  // Import state
  const [fileName, setFileName] = useState<string>('')
  const [parsedBackup, setParsedBackup] = useState<unknown>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<ImportResult | null>(null)
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'clone'>('skip')
  // Maps original participant key -> '' (keep original) | existing participant id | '__custom__:<id>'
  const [mappingMode, setMappingMode] = useState<Record<string, string>>({})
  const [customTargetId, setCustomTargetId] = useState<Record<string, string>>({})

  // Merge state
  const [sourceId, setSourceId] = useState<string>('')
  const [targetId, setTargetId] = useState<string>('')
  const [alignMetadata, setAlignMetadata] = useState<boolean>(true)
  const [merging, setMerging] = useState(false)
  const [mergeError, setMergeError] = useState<string | null>(null)
  const [mergeResult, setMergeResult] = useState<MergeResult | null>(null)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab, open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      if (!dialog.open) dialog.showModal()
      // Default merge dropdowns sensibly
      if (participants.length >= 2) {
        const defSrc = selectedParticipantId || participants[0].id
        const defTgt = participants.find((p) => p.id !== defSrc)?.id || ''
        setSourceId((prev) => prev || defSrc)
        setTargetId((prev) => (prev && prev !== defSrc ? prev : defTgt))
      }
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open, participants, selectedParticipantId])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const handleClose = () => onClose()
    dialog.addEventListener('close', handleClose)
    return () => dialog.removeEventListener('close', handleClose)
  }, [onClose])

  function handleExport(scope: 'participant' | 'all') {
    const url =
      scope === 'all'
        ? '/api/backup/export?scope=all'
        : `/api/backup/export?participantId=${encodeURIComponent(selectedParticipantId)}`
    window.open(url, '_blank')
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    setFileName(file.name)
    setImportError(null)
    setImportResult(null)
    setPreview(null)
    setParsedBackup(null)
    setPreviewLoading(true)

    try {
      const text = await file.text()
      const json = JSON.parse(text)
      setParsedBackup(json)

      const res = await fetch('/api/backup/import?preview=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup: json }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || t('backup.previewError'))
      }
      setPreview(data)
      const initMode: Record<string, string> = {}
      for (const p of data.participants as PreviewParticipant[]) {
        initMode[p.key] = ''
      }
      setMappingMode(initMode)
      setCustomTargetId({})
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t('backup.invalidFile'))
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleImportSubmit() {
    if (!parsedBackup || !preview) return
    setImporting(true)
    setImportError(null)
    setImportResult(null)

    try {
      const participantMap: Record<string, { targetId?: string }> = {}
      for (const p of preview.participants) {
        const mode = mappingMode[p.key] || ''
        if (mode === '__custom__') {
          const cid = (customTargetId[p.key] || '').trim()
          if (cid) participantMap[p.key] = { targetId: cid }
        } else if (mode) {
          participantMap[p.key] = { targetId: mode }
        }
      }

      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          backup: parsedBackup,
          participantMap,
          duplicateStrategy,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || t('backup.importError'))
      }
      setImportResult(data)
      onMutated()
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t('backup.importError'))
    } finally {
      setImporting(false)
    }
  }

  async function handleMergeSubmit() {
    if (!sourceId || !targetId || sourceId === targetId) return
    setMerging(true)
    setMergeError(null)
    setMergeResult(null)

    try {
      const res = await fetch('/api/participants/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId,
          targetId,
          alignMetadata,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || t('backup.mergeError'))
      }
      setMergeResult(data)
      onMutated(data.targetId)
    } catch (err) {
      setMergeError(err instanceof Error ? err.message : t('backup.mergeError'))
    } finally {
      setMerging(false)
    }
  }

  const sourceParticipant = participants.find((p) => p.id === sourceId)
  const targetParticipant = participants.find((p) => p.id === targetId)

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-[95vw] max-w-3xl max-h-[90vh] rounded-2xl border border-teal-500/40 bg-slate-950 text-white p-0 shadow-2xl overflow-hidden"
    >
      <div className="flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 bg-slate-900/90 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300 shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h2 id={titleId} className="text-lg font-black text-white">
                {t('backup.modalTitle')}
              </h2>
              <p className="text-xs text-white/65">{t('backup.modalSubtitle')}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="btn btn-ghost text-xs px-3 py-2 border border-white/15 hover:border-white/30 text-white/80 hover:text-white flex items-center gap-1.5"
          >
            <X className="w-4 h-4" />
            <span>{t('signalModal.close')}</span>
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-white/10 bg-slate-900/50 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('export')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-colors ${
              tab === 'export'
                ? 'border-teal-400 text-teal-300'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('backup.tabExport')}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('import')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-colors ${
              tab === 'import'
                ? 'border-teal-400 text-teal-300'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t('backup.tabImport')}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('merge')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-1.5 transition-colors ${
              tab === 'merge'
                ? 'border-teal-400 text-teal-300'
                : 'border-transparent text-white/60 hover:text-white'
            }`}
          >
            <GitMerge className="w-3.5 h-3.5" />
            <span>{t('backup.tabMerge')}</span>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* ── TAB 1: EXPORT ── */}
          {tab === 'export' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-teal-500/10 border border-teal-500/25 text-xs text-teal-100 leading-relaxed">
                {t('backup.exportInfo')}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-white/5 border border-white/15 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-teal-300 font-bold text-sm">
                      <FileJson className="w-4 h-4" />
                      <span>{t('backup.exportCurrentTitle')}</span>
                    </div>
                    <p className="text-xs text-white/70 mt-1.5 leading-relaxed">
                      {t('backup.exportCurrentDesc', {
                        participant: selectedParticipantName || selectedParticipantId || '-',
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!selectedParticipantId}
                    onClick={() => handleExport('participant')}
                    className="btn btn-primary w-full text-xs py-2.5 font-bold flex items-center justify-center gap-2 disabled:opacity-40"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t('backup.exportCurrentBtn')}</span>
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-white/5 border border-white/15 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-amber-300 font-bold text-sm">
                      <Database className="w-4 h-4" />
                      <span>{t('backup.exportAllTitle')}</span>
                    </div>
                    <p className="text-xs text-white/70 mt-1.5 leading-relaxed">
                      {t('backup.exportAllDesc', {
                        count: String(participants.length),
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleExport('all')}
                    className="btn btn-secondary w-full text-xs py-2.5 font-bold border border-amber-500/40 text-amber-200 hover:bg-amber-500/15 flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t('backup.exportAllBtn')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── TAB 2: IMPORT ── */}
          {tab === 'import' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-white/5 border border-dashed border-teal-400/40 space-y-2">
                <label className="block text-xs font-bold text-teal-300 uppercase tracking-wider">
                  {t('backup.uploadLabel')}
                </label>
                <p className="text-xs text-white/65">{t('backup.uploadHint')}</p>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileSelect}
                  className="block w-full text-xs text-white/80 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-teal-500/20 file:text-teal-200 hover:file:bg-teal-500/30 cursor-pointer"
                />
                {fileName && (
                  <p className="text-[11px] font-mono text-white/60">
                    {fileName}
                  </p>
                )}
              </div>

              {previewLoading && (
                <div className="p-6 text-center space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-teal-400 mx-auto" />
                  <p className="text-xs text-white/75">{t('backup.analyzingFile')}</p>
                </div>
              )}

              {importError && (
                <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{importError}</span>
                </div>
              )}

              {importResult && (
                <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-100 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-emerald-300 text-sm">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{t('backup.importSuccessTitle')}</span>
                  </div>
                  <p>
                    {t('backup.importSuccessSummary', {
                      sessions: importResult.importedSessions.toLocaleString(locale),
                      skipped: importResult.skippedDuplicates.toLocaleString(locale),
                      samples: importResult.importedEmgRecords.toLocaleString(locale),
                    })}
                  </p>
                </div>
              )}

              {preview && !importResult && (
                <div className="space-y-4">
                  {/* Preview summary bar */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <div className="text-[10px] uppercase font-bold text-white/55">
                        {t('backup.previewParticipants')}
                      </div>
                      <div className="text-lg font-black text-white font-mono">
                        {preview.participants.length}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <div className="text-[10px] uppercase font-bold text-white/55">
                        {t('backup.previewSessions')}
                      </div>
                      <div className="text-lg font-black text-teal-300 font-mono">
                        {preview.totalSessions.toLocaleString(locale)}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                      <div className="text-[10px] uppercase font-bold text-white/55">
                        {t('backup.previewSamples')}
                      </div>
                      <div className="text-lg font-black text-emerald-300 font-mono">
                        {preview.totalEmgRecords.toLocaleString(locale)}
                      </div>
                    </div>
                  </div>

                  {/* Per-participant mapping / merge options */}
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-white/80">
                      {t('backup.mappingTitle')}
                    </h3>
                    <p className="text-[11px] text-white/60">{t('backup.mappingHint')}</p>

                    <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                      {preview.participants.map((p) => {
                        const mode = mappingMode[p.key] || ''
                        return (
                          <div
                            key={p.key}
                            className="p-3 rounded-xl bg-black/40 border border-white/10 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="text-xs font-bold text-white">
                                  {p.participantName || p.key}
                                </span>
                                {p.participantId && (
                                  <span className="ml-2 text-[11px] font-mono px-2 py-0.5 rounded bg-white/10 text-teal-300">
                                    {p.participantId}
                                  </span>
                                )}
                                {p.existsInDb && (
                                  <span className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                    {t('backup.existsInDb')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-white/65">
                                {p.sessionCount} {t('history.sessionsCount')} ·{' '}
                                {p.emgCount.toLocaleString(locale)} {t('signalModal.samples')}
                                {p.duplicateSessionCount > 0 && (
                                  <span className="ml-1.5 text-amber-300">
                                    ({p.duplicateSessionCount} {t('backup.duplicates')})
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <label className="text-[11px] font-bold text-white/70">
                                {t('backup.importAsLabel')}:
                              </label>
                              <select
                                className="input text-xs py-1.5 px-2.5 bg-slate-900 border-white/20 text-white flex-1 min-w-[200px]"
                                value={mode}
                                onChange={(e) =>
                                  setMappingMode((prev) => ({
                                    ...prev,
                                    [p.key]: e.target.value,
                                  }))
                                }
                              >
                                <option value="">
                                  {t('backup.keepOriginalId', { id: p.key })}
                                </option>
                                {participants.map((existing) => (
                                  <option key={existing.id} value={existing.id}>
                                    {t('backup.mergeIntoOption', {
                                      name: existing.name,
                                      id: existing.id,
                                    })}
                                  </option>
                                ))}
                                <option value="__custom__">{t('backup.customIdOption')}</option>
                              </select>

                              {mode === '__custom__' && (
                                <input
                                  type="text"
                                  className="input text-xs py-1.5 px-2.5 bg-slate-900 border-teal-500/40 text-white w-44"
                                  placeholder={t('backup.customIdPlaceholder')}
                                  value={customTargetId[p.key] || ''}
                                  onChange={(e) =>
                                    setCustomTargetId((prev) => ({
                                      ...prev,
                                      [p.key]: e.target.value,
                                    }))
                                  }
                                />
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  {/* Duplicate strategy */}
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-white/5 border border-white/10">
                    <span className="text-xs font-bold text-white/80">
                      {t('backup.duplicateStrategyLabel')}
                    </span>
                    <div className="flex items-center gap-3 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="dupStrategy"
                          checked={duplicateStrategy === 'skip'}
                          onChange={() => setDuplicateStrategy('skip')}
                        />
                        <span>{t('backup.strategySkip')}</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="dupStrategy"
                          checked={duplicateStrategy === 'clone'}
                          onChange={() => setDuplicateStrategy('clone')}
                        />
                        <span>{t('backup.strategyClone')}</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={importing}
                      onClick={handleImportSubmit}
                      className="btn btn-primary text-xs px-5 py-2.5 font-bold flex items-center gap-2 disabled:opacity-50"
                    >
                      {importing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>{importing ? t('backup.importing') : t('backup.confirmImportBtn')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── TAB 3: MERGE PARTICIPANTS ── */}
          {tab === 'merge' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-100 leading-relaxed flex items-start gap-2.5">
                <Users className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>{t('backup.mergeInfo')}</span>
              </div>

              {participants.length < 2 ? (
                <div className="p-6 rounded-xl bg-white/5 border border-white/10 text-center text-xs text-white/65">
                  {t('backup.mergeNeedTwo')}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-white/80 block">
                        {t('backup.mergeSourceLabel')}
                      </label>
                      <select
                        className="input w-full text-xs font-bold bg-slate-900 border-white/20 text-white"
                        value={sourceId}
                        onChange={(e) => {
                          setSourceId(e.target.value)
                          setMergeResult(null)
                          setMergeError(null)
                        }}
                      >
                        {participants.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.id}) · {p.sessionCount} {t('history.sessionsCount')}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="hidden sm:flex items-center justify-center pt-5 text-teal-400">
                      <ArrowRight className="w-5 h-5" />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-white/80 block">
                        {t('backup.mergeTargetLabel')}
                      </label>
                      <select
                        className="input w-full text-xs font-bold bg-slate-900 border-teal-500/40 text-white"
                        value={targetId}
                        onChange={(e) => {
                          setTargetId(e.target.value)
                          setMergeResult(null)
                          setMergeError(null)
                        }}
                      >
                        {participants.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.id}) · {p.sessionCount} {t('history.sessionsCount')}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2.5 text-xs text-white/85 cursor-pointer p-3 rounded-xl bg-white/5 border border-white/10">
                    <input
                      type="checkbox"
                      checked={alignMetadata}
                      onChange={(e) => setAlignMetadata(e.target.checked)}
                    />
                    <span>{t('backup.alignMetadataLabel')}</span>
                  </label>

                  {sourceParticipant && targetParticipant && sourceId !== targetId && (
                    <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white/80">
                      {t('backup.mergePreview', {
                        count: String(sourceParticipant.sessionCount),
                        source: `${sourceParticipant.name} (${sourceParticipant.id})`,
                        target: `${targetParticipant.name} (${targetParticipant.id})`,
                      })}
                    </div>
                  )}

                  {sourceId && targetId && sourceId === targetId && (
                    <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
                      {t('backup.mergeSameError')}
                    </div>
                  )}

                  {mergeError && (
                    <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                      <span>{mergeError}</span>
                    </div>
                  )}

                  {mergeResult && (
                    <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-xs text-emerald-100 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                      <span>
                        {t('backup.mergeSuccess', {
                          count: String(mergeResult.mergedSessions),
                          source: mergeResult.sourceId,
                          target: `${mergeResult.targetName} (${mergeResult.targetId})`,
                        })}
                      </span>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={merging || !sourceId || !targetId || sourceId === targetId}
                      onClick={handleMergeSubmit}
                      className="btn btn-primary text-xs px-5 py-2.5 font-bold flex items-center gap-2 disabled:opacity-40"
                    >
                      {merging ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <GitMerge className="w-4 h-4" />
                      )}
                      <span>{merging ? t('backup.merging') : t('backup.confirmMergeBtn')}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}
