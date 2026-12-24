'use client'

import { useId, useState } from 'react'
import { createConfig, updateConfig, setActiveConfig } from '@/app/lib/actions'
import { Hourglass, Dumbbell, Coffee, RotateCw, ChevronDown, ChevronUp } from 'lucide-react'
import ThemeSettingsCard from '@/app/components/admin/ThemeSettingsCard'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import AccessibleDialog from '@/app/components/a11y/AccessibleDialog'
import { useI18n } from '@/app/components/i18n/I18nProvider'

interface Config {
  id: string
  name: string
  preparationDuration: number
  actionDuration: number
  restDuration: number
  repetitionCount: number
  morningCutoffHour?: number
  minRestIntervalHours?: number
  isActive: boolean
}

export default function ConfigManager({ configs: initialConfigs }: { configs: Config[] }) {
  const { t } = useI18n()
  const [configs, setConfigs] = useState(initialConfigs)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Config | null>(null)
  const [activeCollapsed, setActiveCollapsed] = useState(false)
  const dialogTitleId = useId()

  async function refreshConfigs() {
    const res = await fetch('/api/config')
    setConfigs(await res.json())
  }

  async function handleSubmit(formData: FormData) {
    if (editing) {
      await updateConfig(editing.id, formData)
    } else {
      await createConfig(formData)
    }
    await refreshConfigs()
    setShowForm(false)
    setEditing(null)
  }

  async function handleSetActive(id: string) {
    await setActiveConfig(id)
    await refreshConfigs()
  }

  const activeConfig = configs.find(c => c.isActive)

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>{t('config.title')}</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t('config.subtitle')}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => { setShowForm(true); setEditing(null) }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          {t('config.createBtn')}
        </button>
      </div>

      {/* Appearance, Theme & Language Settings */}
      <ThemeSettingsCard />

      {/* Active Config Highlight */}
      {activeConfig && (
        <div className="glass-card p-6 glow-action space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full animate-pulse-glow" style={{ background: 'var(--color-action)' }} />
              <h2 className="text-sm font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--color-action)' }}>
                <span>{t('config.activeTitle', { name: activeConfig.name })}</span>
                <HelpTooltip
                  title={t('config.title')}
                  text={t('tooltip.protocolConfig')}
                  doc="manual"
                  section={5}
                />
              </h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { setEditing(activeConfig); setShowForm(true) }}
                className="text-xs font-bold text-teal-300 hover:underline"
              >
                {t('config.editParams')}
              </button>
              <button
                type="button"
                onClick={() => setActiveCollapsed((c) => !c)}
                aria-expanded={!activeCollapsed}
                className="btn btn-ghost text-xs p-1.5 border"
                style={{ borderColor: 'var(--border-default)' }}
                title={activeCollapsed ? t('common.expand') : t('common.collapse')}
              >
                {activeCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {!activeCollapsed && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <PhaseCard label={t('phase.preparation')} value={activeConfig.preparationDuration} unit={t('common.seconds')} color="var(--color-preparation)" icon={<Hourglass strokeWidth={1.5} className="w-6 h-6 opacity-70" />} />
            <PhaseCard label={t('phase.action')} value={activeConfig.actionDuration} unit={t('common.seconds')} color="var(--color-action)" icon={<Dumbbell strokeWidth={1.5} className="w-6 h-6 opacity-70" />} />
            <PhaseCard label={t('phase.rest')} value={activeConfig.restDuration} unit={t('common.seconds')} color="var(--color-rest)" icon={<Coffee strokeWidth={1.5} className="w-6 h-6 opacity-70" />} />
            <PhaseCard label={t('phase.repetitions')} value={activeConfig.repetitionCount} unit={t('common.times')} color="var(--color-accent)" icon={<RotateCw strokeWidth={1.5} className="w-6 h-6 opacity-70" />} />
          </div>

          {/* Schedule & Rest interval info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/10 text-xs">
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between">
              <span className="text-white/70 font-semibold">{t('config.cutoffLabel')}</span>
              <span className="font-extrabold text-teal-300">
                {t('config.cutoffValue', { hour: activeConfig.morningCutoffHour ?? 12 })}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-white/5 border border-white/10 flex items-center justify-between">
              <span className="text-white/70 font-semibold">{t('config.restIntervalLabel')}</span>
              <span className="font-extrabold text-amber-300">
                {activeConfig.minRestIntervalHours ?? 4.0} {t('common.hours')}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-xl text-xs" style={{ background: 'var(--bg-primary)', color: 'var(--text-muted)' }}>
            {t('config.totalDuration')} <strong style={{ color: 'var(--text-primary)' }}>
              {((activeConfig.preparationDuration + activeConfig.actionDuration + activeConfig.restDuration) * activeConfig.repetitionCount)} {t('common.seconds')}
            </strong> ({((activeConfig.preparationDuration + activeConfig.actionDuration + activeConfig.restDuration) * activeConfig.repetitionCount / 60).toFixed(1)} {t('controller.minutes')})
          </div>
            </>
          )}
        </div>
      )}

      {/* Form Modal (Native <dialog>) */}
      <AccessibleDialog
        open={showForm}
        onClose={() => { setShowForm(false); setEditing(null) }}
        labelledBy={dialogTitleId}
        maxWidthClass="max-w-md"
      >
        <div className="glass-card p-6 w-full animate-slide-up" style={{ background: 'var(--bg-surface)' }}>
          <h2 id={dialogTitleId} className="text-lg font-semibold mb-4" style={{ color: 'var(--text-primary)' }}>
            {editing ? t('config.modalEdit') : t('config.modalCreate')}
          </h2>
          <form action={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="cfg-name" className="label">{t('config.nameLabel')}</label>
              <input id="cfg-name" name="name" className="input" required defaultValue={editing?.name || ''} placeholder="e.g. Quick Test" />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="cfg-prep" className="label flex items-center gap-2"><Hourglass aria-hidden="true" className="w-4 h-4 text-cyan-400" /> {t('config.prepSec')}</label>
                <input id="cfg-prep" name="preparationDuration" type="number" min="1" max="30" className="input" required defaultValue={editing?.preparationDuration ?? 3} />
              </div>
              <div>
                <label htmlFor="cfg-action" className="label flex items-center gap-2"><Dumbbell aria-hidden="true" className="w-4 h-4 text-emerald-400" /> {t('config.actionSec')}</label>
                <input id="cfg-action" name="actionDuration" type="number" min="1" max="60" className="input" required defaultValue={editing?.actionDuration ?? 5} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="cfg-rest" className="label flex items-center gap-2"><Coffee aria-hidden="true" className="w-4 h-4 text-amber-400" /> {t('config.restSec')}</label>
                <input id="cfg-rest" name="restDuration" type="number" min="1" max="30" className="input" required defaultValue={editing?.restDuration ?? 3} />
              </div>
              <div>
                <label htmlFor="cfg-reps" className="label flex items-center gap-2"><RotateCw aria-hidden="true" className="w-4 h-4 text-teal-400" /> {t('phase.repetitions')}</label>
                <input id="cfg-reps" name="repetitionCount" type="number" min="1" max="100" className="input" required defaultValue={editing?.repetitionCount ?? 10} />
              </div>
            </div>

            {/* Schedule Protocol Inputs */}
            <div className="pt-2 border-t border-white/10 space-y-3">
              <p className="text-xs font-bold text-teal-300 uppercase tracking-wider">{t('config.scheduleSection')}</p>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cfg-cutoff" className="label">{t('config.cutoffInput')}</label>
                  <input
                    id="cfg-cutoff"
                    name="morningCutoffHour"
                    type="number"
                    min="1"
                    max="23"
                    className="input"
                    required
                    aria-describedby="cfg-cutoff-hint"
                    defaultValue={editing?.morningCutoffHour ?? 12}
                  />
                  <span id="cfg-cutoff-hint" className="text-[10px] text-white/50 block mt-0.5">{t('config.cutoffHint')}</span>
                </div>
                <div>
                  <label htmlFor="cfg-minrest" className="label">{t('config.restInput')}</label>
                  <input
                    id="cfg-minrest"
                    name="minRestIntervalHours"
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="24"
                    className="input"
                    required
                    aria-describedby="cfg-minrest-hint"
                    defaultValue={editing?.minRestIntervalHours ?? 4.0}
                  />
                  <span id="cfg-minrest-hint" className="text-[10px] text-white/50 block mt-0.5">{t('config.restHint')}</span>
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button type="submit" className="btn btn-primary flex-1">
                {editing ? t('common.save') : t('common.create')}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => { setShowForm(false); setEditing(null) }}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        </div>
      </AccessibleDialog>

      {/* Config List */}
      {configs.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            {t('config.allConfigs')}
          </h2>
          {configs.map((c) => (
            <div key={c.id} className="glass-card p-4 flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div>
                  <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{c.name}</span>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {c.preparationDuration}s / {c.actionDuration}s / {c.restDuration}s × {c.repetitionCount}
                  </p>
                </div>
                {c.isActive && <span className="badge badge-success">{t('common.active')}</span>}
              </div>
              <div className="flex gap-2">
                {!c.isActive && (
                  <button className="btn btn-secondary text-xs py-1.5 px-3" onClick={() => handleSetActive(c.id)}>
                    {t('common.activate')}
                  </button>
                )}
                <button className="btn btn-ghost text-xs py-1.5 px-3" onClick={() => { setEditing(c); setShowForm(true) }}>
                  {t('common.edit')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function PhaseCard({ label, value, unit, color, icon }: { label: string; value: number; unit: string; color: string; icon: React.ReactNode }) {
  return (
    <div className="text-center p-4 rounded-xl" style={{ background: 'var(--bg-primary)' }}>
      <div className="flex justify-center">{icon}</div>
      <p className="text-2xl font-bold mt-1" style={{ color }}>{value}</p>
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{unit} {label}</p>
    </div>
  )
}
