export type ColorMode = 'dark' | 'light' | 'system'

export type ThemePresetId =
  | 'bio-teal'
  | 'clinical-blue'
  | 'emerald-scope'
  | 'indigo-academic'
  | 'monokai-soda'
  | 'crimson-pulse'
  | 'solar-amber'
  | 'sunset-copper'
  | 'high-contrast'

export interface ThemePreset {
  id: ThemePresetId
  labelKey: string
  descKey: string
  swatches: {
    accent: string
    accentStrong: string
    darkBg: string
    lightBg: string
  }
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'bio-teal',
    labelKey: 'theme.preset.bioTeal',
    descKey: 'theme.preset.bioTealDesc',
    swatches: {
      accent: '#14b8a6',
      accentStrong: '#0d9488',
      darkBg: '#0a0e1a',
      lightBg: '#f4f8f9',
    },
  },
  {
    id: 'clinical-blue',
    labelKey: 'theme.preset.clinicalBlue',
    descKey: 'theme.preset.clinicalBlueDesc',
    swatches: {
      accent: '#2563eb',
      accentStrong: '#1d4ed8',
      darkBg: '#08101f',
      lightBg: '#f4f7fc',
    },
  },
  {
    id: 'emerald-scope',
    labelKey: 'theme.preset.emeraldScope',
    descKey: 'theme.preset.emeraldScopeDesc',
    swatches: {
      accent: '#10b981',
      accentStrong: '#059669',
      darkBg: '#071310',
      lightBg: '#f3faf7',
    },
  },
  {
    id: 'indigo-academic',
    labelKey: 'theme.preset.indigoAcademic',
    descKey: 'theme.preset.indigoAcademicDesc',
    swatches: {
      accent: '#6366f1',
      accentStrong: '#4f46e5',
      darkBg: '#0b0b18',
      lightBg: '#f6f6fc',
    },
  },
  {
    id: 'monokai-soda',
    labelKey: 'theme.preset.monokaiSoda',
    descKey: 'theme.preset.monokaiSodaDesc',
    swatches: {
      accent: '#f92672',
      accentStrong: '#d81b60',
      darkBg: '#222222',
      lightBg: '#faf8f5',
    },
  },
  {
    id: 'crimson-pulse',
    labelKey: 'theme.preset.crimsonPulse',
    descKey: 'theme.preset.crimsonPulseDesc',
    swatches: {
      accent: '#e11d48',
      accentStrong: '#be123c',
      darkBg: '#16090d',
      lightBg: '#fdf4f6',
    },
  },
  {
    id: 'solar-amber',
    labelKey: 'theme.preset.solarAmber',
    descKey: 'theme.preset.solarAmberDesc',
    swatches: {
      accent: '#eab308',
      accentStrong: '#ca8a04',
      darkBg: '#141208',
      lightBg: '#fefcf3',
    },
  },
  {
    id: 'sunset-copper',
    labelKey: 'theme.preset.sunsetCopper',
    descKey: 'theme.preset.sunsetCopperDesc',
    swatches: {
      accent: '#ea580c',
      accentStrong: '#c2410c',
      darkBg: '#160d08',
      lightBg: '#fdf7f2',
    },
  },
  {
    id: 'high-contrast',
    labelKey: 'theme.preset.highContrast',
    descKey: 'theme.preset.highContrastDesc',
    swatches: {
      accent: '#0284c7',
      accentStrong: '#0369a1',
      darkBg: '#020617',
      lightBg: '#ffffff',
    },
  },
]

export const VALID_COLOR_MODES = new Set<ColorMode>(['dark', 'light', 'system'])
export const VALID_THEMES = new Set<ThemePresetId>(THEME_PRESETS.map((p) => p.id))

export interface ThemeSettings {
  colorMode: ColorMode
  theme: ThemePresetId
  darkPlots: boolean
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  colorMode: 'dark',
  theme: 'bio-teal',
  darkPlots: true,
}

export function colorModeToMetaContent(mode: ColorMode): 'light dark' | 'light' | 'dark' {
  if (mode === 'light') return 'light'
  if (mode === 'dark') return 'dark'
  return 'light dark'
}
