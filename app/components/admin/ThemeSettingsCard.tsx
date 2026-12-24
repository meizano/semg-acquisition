'use client'

import { useId, useState } from 'react'
import { Palette, Sun, Moon, Monitor, Check, Activity, ChevronDown, ChevronUp, Glasses } from 'lucide-react'
import { useTheme } from '@/app/components/theme/ThemeProvider'
import { THEME_PRESETS, type ColorMode } from '@/app/lib/theme-shared'
import { useI18n } from '@/app/components/i18n/I18nProvider'
import LanguageSwitcher from '@/app/components/i18n/LanguageSwitcher'
import HelpTooltip from '@/app/components/ui/HelpTooltip'

export default function ThemeSettingsCard() {
  const { colorMode, theme, darkPlots, xrAccessibleMode, systemMode, saving, updateTheme } = useTheme()
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState(false)
  const darkPlotsId = useId()
  const xrModeId = useId()

  const systemModeLabel =
    systemMode === 'dark' ? t('theme.modeDark') : t('theme.modeLight')

  const modes: Array<{ id: ColorMode; label: string; sub?: string; Icon: typeof Moon }> = [
    { id: 'dark', label: t('theme.modeDark'), Icon: Moon },
    { id: 'light', label: t('theme.modeLight'), Icon: Sun },
    {
      id: 'system',
      label: t('theme.modeSystem'),
      sub: t('theme.systemCurrent', { mode: systemModeLabel }),
      Icon: Monitor,
    },
  ]

  return (
    <div className="glass-card p-6 space-y-5 border border-white/10">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{
              background: 'var(--color-accent-soft)',
              color: 'var(--color-accent)',
            }}
          >
            <Palette className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
              <span>{t('theme.title')}</span>
              <HelpTooltip
                title={t('theme.title')}
                text={t('tooltip.themeLang')}
                doc="manual"
                section={5}
              />
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {t('theme.subtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <LanguageSwitcher />
          <span
            className="text-[11px] font-mono px-2.5 py-1 rounded-lg border"
            style={{
              borderColor: 'var(--border-default)',
              color: saving ? 'var(--color-accent)' : 'var(--text-muted)',
              background: 'var(--bg-primary)',
            }}
          >
            {saving ? t('theme.saving') : t('theme.saved')}
          </span>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            className="btn btn-ghost text-xs px-2.5 py-1.5 border"
            style={{ borderColor: 'var(--border-default)' }}
            title={collapsed ? t('common.expand') : t('common.collapse')}
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Color Mode (Dark / Light / System) */}
      <div>
        <p
          className="text-xs font-bold uppercase tracking-wider mb-2.5"
          style={{ color: 'var(--text-secondary)' }}
        >
          {t('theme.colorModeLabel')}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {modes.map(({ id, label, sub, Icon }) => {
            const active = colorMode === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => void updateTheme({ colorMode: id })}
                aria-pressed={active}
                className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-all cursor-pointer"
                style={{
                  background: active ? 'var(--color-accent-soft)' : 'var(--bg-primary)',
                  borderColor: active ? 'var(--color-accent)' : 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <div className="flex items-center gap-2.5">
                  <Icon
                    className="w-4 h-4 shrink-0"
                    style={{ color: active ? 'var(--color-accent)' : 'var(--text-secondary)' }}
                  />
                  <div>
                    <span className="text-sm font-bold block">{label}</span>
                    {sub && (
                      <span className="text-[11px] block" style={{ color: 'var(--text-muted)' }}>
                        {sub}
                      </span>
                    )}
                  </div>
                </div>
                {active && (
                  <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 5 Theme Presets */}
      <div>
        <p
          className="text-xs font-bold uppercase tracking-wider mb-2.5"
          style={{ color: 'var(--text-secondary)' }}
        >
          {t('theme.presetsLabel')}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {THEME_PRESETS.map((preset) => {
            const active = theme === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => void updateTheme({ theme: preset.id })}
                aria-pressed={active}
                className="p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5"
                style={{
                  background: active ? 'var(--color-accent-soft)' : 'var(--bg-primary)',
                  borderColor: active ? 'var(--color-accent)' : 'var(--border-default)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  {/* Swatch preview: dark surface, light surface, accent */}
                  <div className="flex items-center gap-1">
                    <span
                      className="w-4 h-4 rounded-full border border-black/20"
                      style={{ background: preset.swatches.accent }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-white/25"
                      style={{ background: preset.swatches.darkBg }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-slate-400/50"
                      style={{ background: preset.swatches.lightBg }}
                    />
                  </div>
                  {active && (
                    <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                  )}
                </div>

                <div>
                  <span
                    className="text-sm font-bold block"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {t(preset.labelKey)}
                  </span>
                  <span
                    className="text-[11px] leading-snug block mt-0.5"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {t(preset.descKey)}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Keep Signal Plots Dark Toggle */}
      <div
        className="flex items-center justify-between gap-4 p-3.5 rounded-xl border"
        style={{
          background: 'var(--bg-primary)',
          borderColor: 'var(--border-default)',
        }}
      >
        <label htmlFor={darkPlotsId} className="flex items-start gap-2.5 cursor-pointer flex-1">
          <Activity
            aria-hidden="true"
            className="w-4 h-4 mt-0.5 shrink-0"
            style={{ color: 'var(--color-accent)' }}
          />
          <div>
            <span className="text-xs font-bold block" style={{ color: 'var(--text-primary)' }}>
              {t('theme.darkPlotsTitle')}
            </span>
            <span className="text-[11px] mt-0.5 block" style={{ color: 'var(--text-muted)' }}>
              {t('theme.darkPlotsDesc')}
            </span>
          </div>
        </label>
        <input
          id={darkPlotsId}
          type="checkbox"
          checked={darkPlots}
          onChange={(e) => void updateTheme({ darkPlots: e.target.checked })}
          className="w-5 h-5 cursor-pointer shrink-0"
        />
      </div>

      {/* XR / Spatial & Large-Target Accessibility Mode Toggle */}
      <div
        className="flex items-center justify-between gap-4 p-3.5 rounded-xl border"
        style={{
          background: 'var(--bg-primary)',
          borderColor: xrAccessibleMode ? 'var(--color-accent)' : 'var(--border-default)',
        }}
      >
        <label htmlFor={xrModeId} className="flex items-start gap-2.5 cursor-pointer flex-1">
          <Glasses
            aria-hidden="true"
            className="w-4 h-4 mt-0.5 shrink-0"
            style={{ color: 'var(--color-accent)' }}
          />
          <div>
            <span className="text-xs font-bold block" style={{ color: 'var(--text-primary)' }}>
              {t('a11y.xrModeTitle')}
            </span>
            <span className="text-[11px] mt-0.5 block" style={{ color: 'var(--text-muted)' }}>
              {t('a11y.xrModeDesc')}
            </span>
          </div>
        </label>
        <input
          id={xrModeId}
          type="checkbox"
          checked={xrAccessibleMode}
          onChange={(e) => void updateTheme({ xrAccessibleMode: e.target.checked })}
          className="w-5 h-5 cursor-pointer shrink-0"
        />
      </div>
        </>
      )}
    </div>
  )
}
