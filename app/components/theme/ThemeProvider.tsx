'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  colorModeToMetaContent,
  type ColorMode,
  type ThemePresetId,
  type ThemeSettings,
} from '@/app/lib/theme-shared'

interface ThemeContextValue extends ThemeSettings {
  resolvedMode: 'dark' | 'light'
  systemMode: 'dark' | 'light'
  saving: boolean
  updateTheme: (patch: Partial<ThemeSettings>) => Promise<void>
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

interface ThemeProviderProps {
  initialTheme: ThemeSettings
  children: React.ReactNode
}

function applyDomTheme(
  settings: ThemeSettings,
  resolvedMode: 'dark' | 'light'
) {
  if (typeof document === 'undefined') return
  const html = document.documentElement
  html.dataset.theme = settings.theme
  html.dataset.colorMode = settings.colorMode
  html.dataset.resolvedMode = resolvedMode
  html.dataset.darkPlots = settings.darkPlots ? 'true' : 'false'

  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'color-scheme'
    document.head.appendChild(meta)
  }
  meta.content = colorModeToMetaContent(settings.colorMode)
}

export function ThemeProvider({ initialTheme, children }: ThemeProviderProps) {
  const [settings, setSettings] = useState<ThemeSettings>(initialTheme)
  const [systemMode, setSystemMode] = useState<'dark' | 'light'>('dark')
  const [saving, setSaving] = useState(false)

  // Track OS prefers-color-scheme changes (per Modern Web Guidance)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => setSystemMode(mq.matches ? 'dark' : 'light')
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const resolvedMode: 'dark' | 'light' =
    settings.colorMode === 'system' ? systemMode : settings.colorMode

  useEffect(() => {
    applyDomTheme(settings, resolvedMode)
  }, [settings, resolvedMode])

  const updateTheme = useCallback(async (patch: Partial<ThemeSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }))
    setSaving(true)
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
    } catch {
      // keep optimistic UI update
    } finally {
      setSaving(false)
    }
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      ...settings,
      resolvedMode,
      systemMode,
      saving,
      updateTheme,
    }),
    [resolvedMode, saving, settings, systemMode, updateTheme]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) {
    throw new Error('useTheme must be used inside ThemeProvider')
  }
  return ctx
}
