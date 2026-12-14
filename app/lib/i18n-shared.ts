export interface LanguageInfo {
  code: string
  name: string
  locale: string
}

export type Dictionary = Record<string, string>

/** Map of canonical Gesture.name -> { [langCode]: localizedLabel } */
export type GestureLabelsMap = Record<string, Record<string, string>>

export function translate(
  dict: Dictionary,
  fallback: Dictionary,
  key: string,
  vars?: Record<string, string | number>
): string {
  const raw = dict[key] ?? fallback[key] ?? key
  if (!vars) return raw
  return raw.replace(/\{(\w+)\}/g, (_, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`
  )
}

/**
 * Resolve a gesture's display label for the active language.
 * Priority:
 * 1. Explicit translation for active `lang` in `gestureLabels[gestureName]`
 * 2. Primary `defaultLabel` (`Gesture.label`)
 * 3. First non-empty translation in any other language
 * 4. Canonical `gestureName`
 */
export function resolveGestureLabel(
  gestureName: string,
  defaultLabel: string | null | undefined,
  lang: string,
  gestureLabels: GestureLabelsMap
): string {
  const map = gestureLabels[gestureName]
  const exact = map?.[lang]?.trim()
  if (exact) return exact
  const primary = defaultLabel?.trim()
  if (primary) return primary
  if (map) {
    for (const val of Object.values(map)) {
      if (val && val.trim()) return val.trim()
    }
  }
  return gestureName
}
