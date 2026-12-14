'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  resolveGestureLabel,
  translate,
  type Dictionary,
  type GestureLabelsMap,
  type LanguageInfo,
} from '@/app/lib/i18n-shared'

interface I18nContextValue {
  lang: string
  locale: string
  languages: LanguageInfo[]
  gestureLabels: GestureLabelsMap
  switching: boolean
  setLanguage: (code: string) => Promise<void>
  refreshLanguages: () => Promise<void>
  t: (key: string, vars?: Record<string, string | number>) => string
  getGestureLabel: (gestureName: string, defaultLabel?: string | null) => string
}

const I18nContext = createContext<I18nContextValue | null>(null)

interface I18nProviderProps {
  initialLang: string
  initialLanguages: LanguageInfo[]
  initialDictionaries: Record<string, Dictionary>
  initialGestureLabels: GestureLabelsMap
  fallbackCode: string
  children: React.ReactNode
}

export function I18nProvider({
  initialLang,
  initialLanguages,
  initialDictionaries,
  initialGestureLabels,
  fallbackCode,
  children,
}: I18nProviderProps) {
  const router = useRouter()
  const [lang, setLang] = useState(initialLang)
  const [languages, setLanguages] = useState<LanguageInfo[]>(initialLanguages)
  const [dictionaries, setDictionaries] = useState<Record<string, Dictionary>>(initialDictionaries)
  const [gestureLabels, setGestureLabels] = useState<GestureLabelsMap>(initialGestureLabels)
  const [switching, setSwitching] = useState(false)

  const refreshLanguages = useCallback(async () => {
    try {
      const res = await fetch('/api/i18n', { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as {
        languages?: LanguageInfo[]
        dictionaries?: Record<string, Dictionary>
        gestureLabels?: GestureLabelsMap
      }
      if (Array.isArray(data.languages) && data.languages.length > 0) {
        setLanguages(data.languages)
      }
      if (data.dictionaries && typeof data.dictionaries === 'object') {
        setDictionaries(data.dictionaries)
      }
      if (data.gestureLabels && typeof data.gestureLabels === 'object') {
        setGestureLabels(data.gestureLabels)
      }
    } catch {
      // ignore network error
    }
  }, [])

  const setLanguage = useCallback(
    async (code: string) => {
      if (code === lang) return
      setSwitching(true)
      setLang(code)
      if (typeof document !== 'undefined') {
        document.documentElement.lang = code
      }
      try {
        const res = await fetch('/api/i18n', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language: code }),
        })
        if (res.ok) {
          const data = (await res.json()) as {
            lang: string
            languages?: LanguageInfo[]
            dict?: Dictionary
          }
          if (data.languages) setLanguages(data.languages)
          if (data.dict) {
            setDictionaries((prev) => ({ ...prev, [data.lang]: data.dict! }))
          }
          router.refresh()
        }
      } catch {
        // client state already updated
      } finally {
        setSwitching(false)
      }
    },
    [lang, router]
  )

  const value = useMemo<I18nContextValue>(() => {
    const dict = dictionaries[lang] ?? {}
    const fallback = dictionaries[fallbackCode] ?? dictionaries.en ?? {}
    const locale = languages.find((l) => l.code === lang)?.locale ?? lang
    return {
      lang,
      locale,
      languages,
      gestureLabels,
      switching,
      setLanguage,
      refreshLanguages,
      t: (key, vars) => translate(dict, fallback, key, vars),
      getGestureLabel: (gestureName, defaultLabel) =>
        resolveGestureLabel(gestureName, defaultLabel, lang, gestureLabels),
    }
  }, [dictionaries, fallbackCode, gestureLabels, lang, languages, refreshLanguages, setLanguage, switching])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider')
  }
  return ctx
}
