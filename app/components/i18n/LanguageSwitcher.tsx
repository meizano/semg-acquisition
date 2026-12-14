'use client'

import { Globe } from 'lucide-react'
import { useI18n } from './I18nProvider'

interface LanguageSwitcherProps {
  compact?: boolean
  className?: string
}

export default function LanguageSwitcher({
  compact = false,
  className = '',
}: LanguageSwitcherProps) {
  const { lang, languages, switching, setLanguage, refreshLanguages, t } = useI18n()

  return (
    <label
      className={`inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-black/35 px-2.5 py-1.5 text-xs text-white/85 hover:border-teal-400/50 transition-colors ${className}`}
      title={t('lang.label')}
    >
      <Globe className="w-3.5 h-3.5 text-teal-400 shrink-0" aria-hidden="true" />
      {!compact && (
        <span className="text-[11px] font-bold text-white/60 hidden sm:inline">
          {t('lang.label')}:
        </span>
      )}
      <select
        aria-label={t('lang.label')}
        value={lang}
        disabled={switching}
        onFocus={() => {
          void refreshLanguages()
        }}
        onChange={(e) => {
          void setLanguage(e.target.value)
        }}
        className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer pr-1"
      >
        {languages.map((item) => (
          <option key={item.code} value={item.code} className="bg-slate-900 text-white">
            {item.name} ({item.code.toUpperCase()})
          </option>
        ))}
      </select>
    </label>
  )
}
