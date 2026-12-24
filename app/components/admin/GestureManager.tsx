'use client'

import { useId, useState, useRef } from 'react'
import { createGesture, updateGesture, deleteGesture } from '@/app/lib/actions'
import {
  Hand,
  Globe,
  Image as ImageIcon,
  Film,
  Coffee,
  RotateCcw,
  Trash2,
  CheckCircle2,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import VideoMidThumbnail, { useVideoMidThumbnail } from '@/app/components/session/VideoMidThumbnail'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import AccessibleDialog from '@/app/components/a11y/AccessibleDialog'
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_MEDIA_ACCEPT,
  ALLOWED_VIDEO_MIME_TYPES,
  DEFAULT_REST_MEDIA_URL,
  isImageMediaUrl,
} from '@/app/lib/media'

interface Gesture {
  id: string
  name: string
  label: string
  description: string | null
  videoUrl: string | null
  orderIndex: number
}

type MediaFilterMode = 'any' | 'video' | 'image'

function acceptForMode(mode: MediaFilterMode): string {
  if (mode === 'video') return ALLOWED_VIDEO_MIME_TYPES.join(',')
  if (mode === 'image') return ALLOWED_IMAGE_MIME_TYPES.join(',')
  return ALLOWED_MEDIA_ACCEPT
}

export default function GestureManager({
  gestures: initialGestures,
  initialRestMediaUrl = DEFAULT_REST_MEDIA_URL,
}: {
  gestures: Gesture[]
  initialRestMediaUrl?: string | null
}) {
  const { t, languages, gestureLabels, getGestureLabel, refreshLanguages } = useI18n()
  const [gestures, setGestures] = useState(initialGestures)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Gesture | null>(null)
  const gestureDialogTitleId = useId()
  const [uploading, setUploading] = useState(false)
  const [videoPreview, setVideoPreview] = useState<string | null>(null)
  const [previewMime, setPreviewMime] = useState<string | null>(null)
  const [clearGestureMedia, setClearGestureMedia] = useState(false)
  const [gestureMediaFilter, setGestureMediaFilter] = useState<MediaFilterMode>('any')
  const [playingCardId, setPlayingCardId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const previewIsImage = isImageMediaUrl(videoPreview, previewMime)
  const modalPoster = useVideoMidThumbnail(previewIsImage ? null : videoPreview)

  // ── Rest Phase Media Editor state ──────────────────────────────────────────
  const [restPanelOpen, setRestPanelOpen] = useState(true)
  const [savedRestMediaUrl, setSavedRestMediaUrl] = useState<string | null>(initialRestMediaUrl)
  const [restPreviewUrl, setRestPreviewUrl] = useState<string | null>(initialRestMediaUrl)
  const [restPreviewMime, setRestPreviewMime] = useState<string | null>(null)
  const [restPendingFile, setRestPendingFile] = useState<File | null>(null)
  const [restMediaFilter, setRestMediaFilter] = useState<MediaFilterMode>('any')
  const [restSaving, setRestSaving] = useState(false)
  const [restSavedFlash, setRestSavedFlash] = useState(false)
  const [restError, setRestError] = useState<string | null>(null)
  const restFileInputRef = useRef<HTMLInputElement>(null)

  const restIsImage = isImageMediaUrl(restPreviewUrl, restPreviewMime)
  const restPoster = useVideoMidThumbnail(restIsImage ? null : restPreviewUrl)
  const restHasUnsavedChanges =
    restPendingFile !== null || restPreviewUrl !== savedRestMediaUrl

  async function handleUpload(file: File, kind: 'gesture' | 'rest' = 'gesture'): Promise<string | null> {
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('kind', kind)
      const res = await fetch('/api/upload', { method: 'POST', body: formData })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || 'Upload failed')
      }
      const data = await res.json()
      return data.url
    } catch (err) {
      alert(err instanceof Error ? err.message : t('gestures.uploadFailed'))
      return null
    } finally {
      setUploading(false)
    }
  }

  function handleRestFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setRestError(null)
    setRestSavedFlash(false)
    setRestPendingFile(file)
    setRestPreviewMime(file.type || null)
    setRestPreviewUrl(URL.createObjectURL(file))
  }

  async function saveRestMediaUrl(targetUrl: string | null) {
    setRestSaving(true)
    setRestError(null)
    setRestSavedFlash(false)
    try {
      let finalUrl = targetUrl
      if (restPendingFile && targetUrl === restPreviewUrl) {
        const uploadedUrl = await handleUpload(restPendingFile, 'rest')
        if (!uploadedUrl) {
          setRestSaving(false)
          return
        }
        finalUrl = uploadedUrl
      }

      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restMediaUrl: finalUrl }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || t('gestures.restSaveFailed'))
      }

      const persisted = data.settings?.restMediaUrl ?? finalUrl
      setSavedRestMediaUrl(persisted)
      setRestPreviewUrl(persisted)
      setRestPreviewMime(null)
      setRestPendingFile(null)
      if (restFileInputRef.current) restFileInputRef.current.value = ''
      setRestSavedFlash(true)
      setTimeout(() => setRestSavedFlash(false), 3000)
    } catch (err) {
      setRestError(err instanceof Error ? err.message : t('gestures.restSaveFailed'))
    } finally {
      setRestSaving(false)
    }
  }

  async function handleSubmit(formData: FormData) {
    const mediaFile = fileInputRef.current?.files?.[0]
    if (mediaFile) {
      const url = await handleUpload(mediaFile, 'gesture')
      if (!url) return
      formData.set('videoUrl', url)
    } else if (clearGestureMedia) {
      formData.set('videoUrl', '')
    } else if (editing?.videoUrl) {
      formData.set('videoUrl', editing.videoUrl)
    }

    if (editing) {
      await updateGesture(editing.id, formData)
    } else {
      await createGesture(formData)
    }

    const [res] = await Promise.all([fetch('/api/gestures'), refreshLanguages()])
    const updated = await res.json()
    setGestures(updated)
    setShowForm(false)
    setEditing(null)
    setVideoPreview(null)
    setPreviewMime(null)
    setClearGestureMedia(false)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function handleDelete(id: string) {
    if (!confirm(t('gestures.confirmDelete'))) return
    await deleteGesture(id)
    const [res] = await Promise.all([fetch('/api/gestures'), refreshLanguages()])
    const updated = await res.json()
    setGestures(updated)
  }

  function openEdit(gesture: Gesture) {
    setEditing(gesture)
    setVideoPreview(gesture.videoUrl)
    setPreviewMime(null)
    setClearGestureMedia(false)
    setGestureMediaFilter('any')
    setShowForm(true)
  }

  function handleVideoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (file) {
      setClearGestureMedia(false)
      setPreviewMime(file.type || null)
      setVideoPreview(URL.createObjectURL(file))
    }
  }

  const editingLangMap = editing ? gestureLabels[editing.name] ?? {} : {}

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
            {t('gestures.title')}
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('gestures.subtitle')}
          </p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => {
            setShowForm(true)
            setEditing(null)
            setVideoPreview(null)
            setPreviewMime(null)
            setClearGestureMedia(false)
            setGestureMediaFilter('any')
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          {t('gestures.addBtn')}
        </button>
      </div>

      {/* ── Rest Phase Media Card (Video or Image) ── */}
      <div className="glass-card overflow-hidden">
        <button
          type="button"
          onClick={() => setRestPanelOpen((o) => !o)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left transition-colors hover:bg-white/5"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{
                background: 'rgba(245, 158, 11, 0.16)',
                border: '1px solid rgba(245, 158, 11, 0.4)',
                color: '#f59e0b',
              }}
            >
              <Coffee className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                  <span>{t('gestures.restMediaTitle')}</span>
                  <HelpTooltip
                    title={t('gestures.restMediaTitle')}
                    text={t('tooltip.restMedia')}
                    doc="manual"
                    section={6}
                  />
                </h2>
                <span
                  className="text-[11px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1"
                  style={{
                    background: savedRestMediaUrl
                      ? isImageMediaUrl(savedRestMediaUrl)
                        ? 'rgba(139, 92, 246, 0.18)'
                        : 'rgba(20, 184, 166, 0.18)'
                      : 'rgba(245, 158, 11, 0.16)',
                    color: savedRestMediaUrl
                      ? isImageMediaUrl(savedRestMediaUrl)
                        ? '#a78bfa'
                        : '#2dd4bf'
                      : '#f59e0b',
                  }}
                >
                  {savedRestMediaUrl ? (
                    isImageMediaUrl(savedRestMediaUrl) ? (
                      <>
                        <ImageIcon className="w-3 h-3" />
                        {t('gestures.mediaTypeImage')}
                      </>
                    ) : (
                      <>
                        <Film className="w-3 h-3" />
                        {t('gestures.mediaTypeVideo')}
                      </>
                    )
                  ) : (
                    t('gestures.restBuiltinFallback')
                  )}
                </span>
                {restSavedFlash && (
                  <span className="text-xs font-bold text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {t('gestures.restSaved')}
                  </span>
                )}
              </div>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {t('gestures.restMediaSubtitle')}
              </p>
            </div>
          </div>
          <span style={{ color: 'var(--text-muted)' }}>
            {restPanelOpen ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
          </span>
        </button>

        {restPanelOpen && (
          <div
            className="px-5 pb-5 pt-4 grid grid-cols-1 md:grid-cols-[280px_1fr] gap-5 items-start"
            style={{ borderTop: '1px solid var(--border-default)' }}
          >
            {/* Preview Box */}
            <div
              className="rounded-xl overflow-hidden relative bg-black flex items-center justify-center"
              style={{
                aspectRatio: '16/9',
                border: '1px solid var(--border-default)',
              }}
            >
              {restPreviewUrl ? (
                restIsImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={restPreviewUrl}
                    alt={t('gestures.restMediaTitle')}
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <video
                    key={restPreviewUrl}
                    src={restPreviewUrl}
                    poster={restPoster ?? undefined}
                    controls
                    muted
                    playsInline
                    className="w-full h-full object-contain bg-black"
                  />
                )
              ) : (
                <div className="p-4 text-center space-y-1">
                  <div className="text-3xl">🖐️</div>
                  <p className="text-xs font-bold text-amber-300">{t('runner.relaxTitle')}</p>
                  <p className="text-[11px] text-white/60">{t('gestures.restBuiltinFallback')}</p>
                </div>
              )}
            </div>

            {/* Controls */}
            <div className="space-y-3">
              {/* Media type filter pills (Any / Video / Image) */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                  {t('gestures.mediaPickerMode')}:
                </span>
                {(
                  [
                    { id: 'any', label: t('gestures.mediaTypeBoth') },
                    { id: 'video', label: t('gestures.mediaTypeVideo'), icon: Film },
                    { id: 'image', label: t('gestures.mediaTypeImage'), icon: ImageIcon },
                  ] as const
                ).map((opt) => {
                  const active = restMediaFilter === opt.id
                  const Icon = 'icon' in opt ? opt.icon : null
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRestMediaFilter(opt.id)}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition-colors"
                      style={{
                        background: active ? 'var(--color-accent-soft, rgba(20,184,166,0.18))' : 'var(--bg-primary)',
                        borderColor: active ? 'var(--color-accent)' : 'var(--border-default)',
                        color: active ? 'var(--color-accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {Icon && <Icon className="w-3.5 h-3.5" />}
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>

              <div>
                <input
                  ref={restFileInputRef}
                  type="file"
                  accept={acceptForMode(restMediaFilter)}
                  onChange={handleRestFileChange}
                  className="input text-xs"
                  style={{ padding: '8px' }}
                />
                <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                  {t('gestures.mediaFormatsHint')}
                </p>
              </div>

              {restError && (
                <p className="text-xs font-semibold text-rose-400">{restError}</p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={restSaving || uploading || !restHasUnsavedChanges}
                  onClick={() => saveRestMediaUrl(restPreviewUrl)}
                  className="btn btn-primary text-xs py-2 px-4 font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
                >
                  {(restSaving || uploading) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{restSaving ? t('gestures.uploading') : t('gestures.saveRestMediaBtn')}</span>
                </button>

                {savedRestMediaUrl !== DEFAULT_REST_MEDIA_URL && (
                  <button
                    type="button"
                    disabled={restSaving || uploading}
                    onClick={() => {
                      setRestPendingFile(null)
                      setRestPreviewMime(null)
                      saveRestMediaUrl(DEFAULT_REST_MEDIA_URL)
                    }}
                    className="btn btn-secondary text-xs py-2 px-3 inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t('gestures.resetDefaultRestBtn')}</span>
                  </button>
                )}

                {restPreviewUrl && (
                  <button
                    type="button"
                    disabled={restSaving || uploading}
                    onClick={() => {
                      setRestPendingFile(null)
                      setRestPreviewMime(null)
                      if (restFileInputRef.current) restFileInputRef.current.value = ''
                      saveRestMediaUrl(null)
                    }}
                    className="btn btn-ghost text-xs py-2 px-3 inline-flex items-center gap-1.5 text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('gestures.clearRestMediaBtn')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Form Modal (Add / Edit Gesture — Native <dialog>) */}
      <AccessibleDialog
        open={showForm}
        onClose={() => { setShowForm(false); setEditing(null) }}
        labelledBy={gestureDialogTitleId}
        maxWidthClass="max-w-lg"
      >
        <div
          className="glass-card p-6 w-full animate-slide-up"
          style={{ background: 'var(--bg-surface)' }}
        >
          <h2 id={gestureDialogTitleId} className="text-lg font-semibold mb-4" style={{ color: 'var(--text-primary)' }}>
            {editing ? t('gestures.modalEdit') : t('gestures.modalAdd')}
          </h2>
            <form key={editing?.id ?? 'new'} action={handleSubmit} className="space-y-4">
              <div>
                <label className="label flex items-center gap-1.5">
                  <span>{t('gestures.canonicalName')}</span>
                  <HelpTooltip
                    title={t('gestures.canonicalName')}
                    text={t('tooltip.canonicalGesture')}
                    doc="manual"
                    section={6}
                    size={13}
                  />
                </label>
                <input
                  name="name"
                  className="input"
                  required
                  placeholder="e.g. Telunjuk Atas"
                  defaultValue={editing?.name || ''}
                />
                <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                  {t('gestures.canonicalHint')}
                </p>
              </div>
              <div>
                <label className="label">{t('gestures.primaryLabel')}</label>
                <input
                  name="label"
                  className="input"
                  required
                  placeholder="e.g. Index Finger Tip / Telunjuk Atas"
                  defaultValue={editing?.label || ''}
                />
                <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                  {t('gestures.primaryHint')}
                </p>
              </div>

              {/* Optional Per-Language Names (dynamic from lang/*.json) */}
              {languages.length > 0 && (
                <div
                  className="p-3.5 rounded-xl border space-y-2.5"
                  style={{
                    background: 'var(--bg-primary)',
                    borderColor: 'var(--border-default)',
                  }}
                >
                  <div className="flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" style={{ color: 'var(--color-accent)' }} />
                    <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                      {t('gestures.multilangSection')}
                    </span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {t('gestures.multilangHint')}
                  </p>
                  <div className="space-y-2">
                    {languages.map((item) => (
                      <div key={item.code}>
                        <label className="text-xs font-semibold block mb-1" style={{ color: 'var(--text-secondary)' }}>
                          {item.name} ({item.code.toUpperCase()})
                        </label>
                        <input
                          name={`label_${item.code}`}
                          className="input text-sm"
                          placeholder={t('gestures.langPlaceholder', { lang: item.name })}
                          defaultValue={editingLangMap[item.code] || ''}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="label">{t('gestures.description')}</label>
                <textarea
                  name="description"
                  className="input"
                  rows={2}
                  placeholder={t('gestures.descPlaceholder')}
                  defaultValue={editing?.description || ''}
                  style={{ resize: 'vertical' }}
                />
              </div>
              <div>
                <label className="label">{t('gestures.order')}</label>
                <input
                  name="orderIndex"
                  type="number"
                  className="input"
                  defaultValue={editing?.orderIndex ?? gestures.length}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="label mb-0">{t('gestures.mediaLabel')}</label>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'any', label: t('gestures.mediaTypeBoth') },
                        { id: 'video', label: t('gestures.mediaTypeVideo') },
                        { id: 'image', label: t('gestures.mediaTypeImage') },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setGestureMediaFilter(opt.id)}
                        className="px-2 py-0.5 rounded text-[11px] font-bold border transition-colors"
                        style={{
                          background: gestureMediaFilter === opt.id ? 'rgba(20,184,166,0.18)' : 'var(--bg-primary)',
                          borderColor: gestureMediaFilter === opt.id ? 'var(--color-accent)' : 'var(--border-default)',
                          color: gestureMediaFilter === opt.id ? 'var(--color-accent)' : 'var(--text-secondary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={acceptForMode(gestureMediaFilter)}
                  onChange={handleVideoChange}
                  className="input"
                  style={{ padding: '8px' }}
                />
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {t('gestures.mediaFormatsHint')}
                </p>
                {videoPreview && (
                  <div className="mt-2 space-y-1.5">
                    <div className="rounded-xl overflow-hidden bg-black" style={{ border: '1px solid var(--border-default)' }}>
                      {previewIsImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={videoPreview}
                          alt={editing?.label || t('gestures.mediaLabel')}
                          className="w-full object-contain bg-black"
                          style={{ maxHeight: '200px' }}
                        />
                      ) : (
                        <video
                          src={videoPreview}
                          poster={modalPoster ?? undefined}
                          controls
                          className="w-full"
                          style={{ maxHeight: '200px' }}
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVideoPreview(null)
                        setPreviewMime(null)
                        setClearGestureMedia(true)
                        if (fileInputRef.current) fileInputRef.current.value = ''
                      }}
                      className="text-xs font-semibold text-rose-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{t('gestures.removeMediaBtn')}</span>
                    </button>
                  </div>
                )}
              </div>
              <input type="hidden" name="videoUrl" defaultValue={editing?.videoUrl || ''} />

              <div className="flex gap-3 pt-2">
                <button type="submit" className="btn btn-primary flex-1" disabled={uploading}>
                  {uploading ? t('gestures.uploading') : editing ? t('common.save') : t('common.add')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setShowForm(false)
                    setEditing(null)
                  }}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
        </div>
      </AccessibleDialog>

      {/* Gesture Grid */}
      {gestures.length === 0 ? (
        <div className="glass-card p-12 text-center">
          <div className="mb-3 flex items-center justify-center text-gray-500">
            <Hand strokeWidth={1.5} className="w-12 h-12" />
          </div>
          <p style={{ color: 'var(--text-secondary)' }}>{t('gestures.empty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {gestures.map((g, idx) => {
            const displayLabel = getGestureLabel(g.name, g.label)
            const perLang = gestureLabels[g.name]
            const langEntries = perLang ? Object.entries(perLang) : []
            const isImg = isImageMediaUrl(g.videoUrl)

            return (
              <div
                key={g.id}
                className="glass-card overflow-hidden animate-fade-in"
                style={{ animationDelay: `${idx * 40}ms` }}
              >
                {g.videoUrl ? (
                  <div className="relative" style={{ background: '#000', aspectRatio: '16/9' }}>
                    {isImg ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={g.videoUrl}
                          alt={displayLabel}
                          className="w-full h-full object-contain bg-black"
                        />
                        <span
                          className="absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase inline-flex items-center gap-1"
                          style={{
                            background: 'rgba(0,0,0,0.68)',
                            color: '#c4b5fd',
                            border: '1px solid rgba(167,139,250,0.4)',
                          }}
                        >
                          <ImageIcon className="w-3 h-3" />
                          {t('gestures.mediaTypeImage')}
                        </span>
                      </>
                    ) : playingCardId === g.id ? (
                      <video
                        src={g.videoUrl}
                        controls
                        autoPlay
                        muted
                        playsInline
                        onEnded={() => setPlayingCardId(null)}
                        className="w-full h-full object-contain bg-black"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPlayingCardId(g.id)}
                        className="relative w-full h-full block group text-left"
                        aria-label={displayLabel}
                      >
                        <VideoMidThumbnail
                          videoUrl={g.videoUrl}
                          alt={displayLabel}
                          objectFit="cover"
                          bare
                        />
                        <span
                          className="absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase inline-flex items-center gap-1"
                          style={{
                            background: 'rgba(0,0,0,0.68)',
                            color: '#5eead4',
                            border: '1px solid rgba(45,212,191,0.4)',
                          }}
                        >
                          <Film className="w-3 h-3" />
                          {t('gestures.mediaTypeVideo')}
                        </span>
                        <div className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/40 transition-colors">
                          <div
                            className="w-10 h-10 rounded-full flex items-center justify-center group-hover:scale-110 transition-transform"
                            style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(8px)', border: '1px solid rgba(255,255,255,0.25)' }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                              <polygon points="6 3 20 12 6 21 6 3" />
                            </svg>
                          </div>
                        </div>
                      </button>
                    )}
                  </div>
                ) : (
                  <div
                    className="flex items-center justify-center"
                    style={{ background: 'var(--bg-primary)', aspectRatio: '16/9' }}
                  >
                    <span style={{ color: 'var(--text-muted)', fontSize: '13px' }}>{t('gestures.noVideo')}</span>
                  </div>
                )}
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
                        {displayLabel}
                      </h3>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {g.name}
                      </p>
                    </div>
                    <span className="badge badge-info text-xs">#{g.orderIndex}</span>
                  </div>

                  {langEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {langEntries.map(([code, val]) => (
                        <span
                          key={code}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                          style={{
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-secondary)',
                            background: 'var(--bg-primary)',
                          }}
                          title={`${code.toUpperCase()}: ${val}`}
                        >
                          {code.toUpperCase()}: {val}
                        </span>
                      ))}
                    </div>
                  )}

                  {g.description && (
                    <p className="text-xs mt-2" style={{ color: 'var(--text-secondary)' }}>
                      {g.description}
                    </p>
                  )}
                  <div className="flex gap-2 mt-3">
                    <button className="btn btn-secondary text-xs py-1.5 px-3 flex-1" onClick={() => openEdit(g)}>
                      {t('common.edit')}
                    </button>
                    <button className="btn btn-danger text-xs py-1.5 px-3" onClick={() => handleDelete(g.id)}>
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
