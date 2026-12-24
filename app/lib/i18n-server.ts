import fs from 'fs'
import path from 'path'
import { cookies } from 'next/headers'
import {
  resolveGestureLabel,
  translate,
  type Dictionary,
  type GestureLabelsMap,
  type LanguageInfo,
} from './i18n-shared'
import {
  DEFAULT_THEME_SETTINGS,
  VALID_COLOR_MODES,
  VALID_THEMES,
  type ColorMode,
  type ThemePresetId,
  type ThemeSettings,
} from './theme-shared'
import { DEFAULT_REST_MEDIA_URL } from './media'

export const LANG_COOKIE = 'semg_lang'
export const THEME_COOKIE = 'semg_theme'
export const COLOR_MODE_COOKIE = 'semg_color_mode'
export const DARK_PLOTS_COOKIE = 'semg_dark_plots'

const LANG_DIR = path.join(process.cwd(), 'lang')
const SETTINGS_PATH = path.join(process.cwd(), 'settings.json')
const GESTURE_LABELS_PATH = path.join(process.cwd(), 'gesture-labels.json')
const PREFERRED_ORDER = ['en', 'ms', 'id']

// Lightweight in-memory caches (3 s TTL for lang/ auto-discovery, immediate invalidation on write)
// Eliminates synchronous disk reads & JSON parsing of 3×668-key dictionaries on every SSR request.
let langCache: { data: { languages: LanguageInfo[]; dictionaries: Record<string, Dictionary> }; checkedAt: number } | null = null
let settingsCache: { data: AppSettings; checkedAt: number } | null = null
let gestureLabelsCache: { data: GestureLabelsMap; checkedAt: number } | null = null
const FILE_CACHE_TTL_MS = 3_000

export interface AppSettings extends ThemeSettings {
  language: string
  restMediaUrl: string | null
  actionSignalGuard: boolean
  xrAccessibleMode: boolean
}

function isSafeMediaUrl(url: string): boolean {
  return (
    (url.startsWith('/videos/') || url.startsWith('/api/media/')) &&
    !url.includes('..') &&
    url.length <= 260
  )
}

function isSafeLangCode(code: string): boolean {
  return /^[a-zA-Z0-9_-]{1,20}$/.test(code)
}

export function discoverLanguages(): {
  languages: LanguageInfo[]
  dictionaries: Record<string, Dictionary>
} {
  if (langCache && Date.now() - langCache.checkedAt < FILE_CACHE_TTL_MS) {
    return langCache.data
  }
  const languages: LanguageInfo[] = []
  const dictionaries: Record<string, Dictionary> = {}

  if (!fs.existsSync(LANG_DIR)) {
    return { languages, dictionaries }
  }

  const files = fs
    .readdirSync(LANG_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.json'))
    .map((d) => d.name)

  for (const file of files) {
    const code = file.slice(0, -5)
    if (!isSafeLangCode(code)) continue
    try {
      const raw = fs.readFileSync(path.join(LANG_DIR, file), 'utf-8')
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue

      const dict: Dictionary = {}
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') dict[k] = v
      }

      const name = dict['lang.name']?.trim() || code.toUpperCase()
      const locale = dict['lang.locale']?.trim() || code
      dictionaries[code] = dict
      languages.push({ code, name, locale })
    } catch {
      // Ignore malformed JSON files so one bad file cannot break the app
    }
  }

  languages.sort((a, b) => {
    const ia = PREFERRED_ORDER.indexOf(a.code)
    const ib = PREFERRED_ORDER.indexOf(b.code)
    if (ia !== -1 && ib !== -1) return ia - ib
    if (ia !== -1) return -1
    if (ib !== -1) return 1
    return a.code.localeCompare(b.code)
  })

  const result = { languages, dictionaries }
  langCache = { data: result, checkedAt: Date.now() }
  return result
}

export function readAppSettings(): AppSettings {
  if (settingsCache && Date.now() - settingsCache.checkedAt < FILE_CACHE_TTL_MS) {
    return settingsCache.data
  }
  const defaults: AppSettings = {
    language: 'id',
    restMediaUrl: DEFAULT_REST_MEDIA_URL,
    actionSignalGuard: true,
    xrAccessibleMode: false,
    ...DEFAULT_THEME_SETTINGS,
  }
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf-8')) as Partial<AppSettings>
      const restMediaUrl =
        parsed.restMediaUrl === null || parsed.restMediaUrl === ''
          ? null
          : typeof parsed.restMediaUrl === 'string' && isSafeMediaUrl(parsed.restMediaUrl)
          ? parsed.restMediaUrl
          : defaults.restMediaUrl
      const parsedSettings: AppSettings = {
        language:
          typeof parsed.language === 'string' && isSafeLangCode(parsed.language)
            ? parsed.language
            : defaults.language,
        restMediaUrl,
        colorMode:
          typeof parsed.colorMode === 'string' && VALID_COLOR_MODES.has(parsed.colorMode as ColorMode)
            ? (parsed.colorMode as ColorMode)
            : defaults.colorMode,
        theme:
          typeof parsed.theme === 'string' && VALID_THEMES.has(parsed.theme as ThemePresetId)
            ? (parsed.theme as ThemePresetId)
            : defaults.theme,
        darkPlots:
          typeof parsed.darkPlots === 'boolean' ? parsed.darkPlots : defaults.darkPlots,
        actionSignalGuard:
          typeof parsed.actionSignalGuard === 'boolean'
            ? parsed.actionSignalGuard
            : defaults.actionSignalGuard,
        xrAccessibleMode:
          typeof parsed.xrAccessibleMode === 'boolean'
            ? parsed.xrAccessibleMode
            : defaults.xrAccessibleMode,
      }
      settingsCache = { data: parsedSettings, checkedAt: Date.now() }
      return parsedSettings
    }
  } catch {
    // fallback below
  }
  settingsCache = { data: defaults, checkedAt: Date.now() }
  return defaults
}

export function writeAppSettings(patch: Partial<AppSettings>): AppSettings {
  const current = readAppSettings()
  let nextRestMedia = current.restMediaUrl
  if ('restMediaUrl' in patch) {
    if (patch.restMediaUrl === null || patch.restMediaUrl === '') {
      nextRestMedia = null
    } else if (typeof patch.restMediaUrl === 'string' && isSafeMediaUrl(patch.restMediaUrl)) {
      nextRestMedia = patch.restMediaUrl
    }
  }
  const merged: AppSettings = {
    language:
      patch.language && isSafeLangCode(patch.language) ? patch.language : current.language,
    restMediaUrl: nextRestMedia,
    colorMode:
      patch.colorMode && VALID_COLOR_MODES.has(patch.colorMode) ? patch.colorMode : current.colorMode,
    theme:
      patch.theme && VALID_THEMES.has(patch.theme) ? patch.theme : current.theme,
    darkPlots:
      typeof patch.darkPlots === 'boolean' ? patch.darkPlots : current.darkPlots,
    actionSignalGuard:
      typeof patch.actionSignalGuard === 'boolean'
        ? patch.actionSignalGuard
        : current.actionSignalGuard,
    xrAccessibleMode:
      typeof patch.xrAccessibleMode === 'boolean'
        ? patch.xrAccessibleMode
        : current.xrAccessibleMode,
  }
  const payload = JSON.stringify(merged, null, 2) + '\n'
  fs.writeFileSync(SETTINGS_PATH, payload, 'utf-8')
  settingsCache = { data: merged, checkedAt: Date.now() }
  return merged
}

export async function getServerTheme(): Promise<ThemeSettings> {
  const settings = readAppSettings()
  let cookieMode: string | undefined
  let cookieTheme: string | undefined
  let cookieDarkPlots: string | undefined
  try {
    const store = await cookies()
    cookieMode = store.get(COLOR_MODE_COOKIE)?.value
    cookieTheme = store.get(THEME_COOKIE)?.value
    cookieDarkPlots = store.get(DARK_PLOTS_COOKIE)?.value
  } catch {
    // ignore outside request context
  }

  const colorMode: ColorMode =
    cookieMode && VALID_COLOR_MODES.has(cookieMode as ColorMode)
      ? (cookieMode as ColorMode)
      : settings.colorMode
  const theme: ThemePresetId =
    cookieTheme && VALID_THEMES.has(cookieTheme as ThemePresetId)
      ? (cookieTheme as ThemePresetId)
      : settings.theme
  const darkPlots =
    cookieDarkPlots === '0'
      ? false
      : cookieDarkPlots === '1'
      ? true
      : settings.darkPlots

  return { colorMode, theme, darkPlots }
}

export function readGestureLabels(): GestureLabelsMap {
  if (gestureLabelsCache && Date.now() - gestureLabelsCache.checkedAt < FILE_CACHE_TTL_MS) {
    return gestureLabelsCache.data
  }
  try {
    if (!fs.existsSync(GESTURE_LABELS_PATH)) {
      gestureLabelsCache = { data: {}, checkedAt: Date.now() }
      return {}
    }
    const parsed = JSON.parse(fs.readFileSync(GESTURE_LABELS_PATH, 'utf-8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: GestureLabelsMap = {}
    for (const [gName, langs] of Object.entries(parsed as Record<string, unknown>)) {
      if (!langs || typeof langs !== 'object' || Array.isArray(langs)) continue
      const clean: Record<string, string> = {}
      for (const [code, val] of Object.entries(langs as Record<string, unknown>)) {
        if (isSafeLangCode(code) && typeof val === 'string' && val.trim()) {
          clean[code] = val.trim()
        }
      }
      if (Object.keys(clean).length > 0) out[gName] = clean
    }
    gestureLabelsCache = { data: out, checkedAt: Date.now() }
    return out
  } catch {
    return {}
  }
}

export function writeGestureLabels(map: GestureLabelsMap): void {
  const payload = JSON.stringify(map, null, 2) + '\n'
  fs.writeFileSync(GESTURE_LABELS_PATH, payload, 'utf-8')
  gestureLabelsCache = { data: map, checkedAt: Date.now() }
}

export function saveGestureLabelsFor(
  gestureName: string,
  perLang: Record<string, string>,
  previousName?: string
): GestureLabelsMap {
  const all = readGestureLabels()
  if (previousName && previousName !== gestureName) {
    delete all[previousName]
  }
  const clean: Record<string, string> = {}
  for (const [code, val] of Object.entries(perLang)) {
    if (isSafeLangCode(code) && typeof val === 'string' && val.trim()) {
      clean[code] = val.trim()
    }
  }
  if (Object.keys(clean).length > 0) {
    all[gestureName] = clean
  } else {
    delete all[gestureName]
  }
  writeGestureLabels(all)
  return all
}

export function deleteGestureLabelsFor(gestureName: string): void {
  const all = readGestureLabels()
  if (gestureName in all) {
    delete all[gestureName]
    writeGestureLabels(all)
  }
}

export async function getServerI18n() {
  const { languages, dictionaries } = discoverLanguages()
  const settings = readAppSettings()
  const gestureLabels = readGestureLabels()

  let cookieLang: string | undefined
  try {
    const store = await cookies()
    cookieLang = store.get(LANG_COOKIE)?.value
  } catch {
    cookieLang = undefined
  }

  const available = new Set(languages.map((l) => l.code))
  const resolvedLang =
    (cookieLang && available.has(cookieLang) && cookieLang) ||
    (settings.language && available.has(settings.language) && settings.language) ||
    (available.has('en') ? 'en' : languages[0]?.code ?? 'en')

  const fallbackCode = available.has('en')
    ? 'en'
    : available.has('id')
    ? 'id'
    : languages[0]?.code ?? resolvedLang

  const dict = dictionaries[resolvedLang] ?? {}
  const fallbackDict = dictionaries[fallbackCode] ?? {}
  const locale = languages.find((l) => l.code === resolvedLang)?.locale ?? resolvedLang

  return {
    lang: resolvedLang,
    locale,
    languages,
    dictionaries,
    gestureLabels,
    fallbackCode,
    dict,
    fallbackDict,
    t: (key: string, vars?: Record<string, string | number>) =>
      translate(dict, fallbackDict, key, vars),
    getGestureLabel: (gestureName: string, defaultLabel?: string | null) =>
      resolveGestureLabel(gestureName, defaultLabel, resolvedLang, gestureLabels),
  }
}
