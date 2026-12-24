import { NextRequest, NextResponse } from 'next/server'
import {
  COLOR_MODE_COOKIE,
  DARK_PLOTS_COOKIE,
  getServerTheme,
  readAppSettings,
  THEME_COOKIE,
  writeAppSettings,
} from '@/app/lib/i18n-server'
import {
  VALID_COLOR_MODES,
  VALID_THEMES,
  type ColorMode,
  type ThemePresetId,
} from '@/app/lib/theme-shared'

export const dynamic = 'force-dynamic'

export async function GET() {
  const settings = readAppSettings()
  const theme = await getServerTheme()
  return NextResponse.json({
    language: settings.language,
    restMediaUrl: settings.restMediaUrl,
    actionSignalGuard: settings.actionSignalGuard,
    xrAccessibleMode: settings.xrAccessibleMode,
    ...theme,
  })
}

export async function POST(req: NextRequest) {
  let body: {
    colorMode?: string
    theme?: string
    darkPlots?: boolean
    restMediaUrl?: string | null
    actionSignalGuard?: boolean
    xrAccessibleMode?: boolean
  }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const patch: {
    colorMode?: ColorMode
    theme?: ThemePresetId
    darkPlots?: boolean
    restMediaUrl?: string | null
    actionSignalGuard?: boolean
    xrAccessibleMode?: boolean
  } = {}

  if (body.colorMode !== undefined) {
    if (!VALID_COLOR_MODES.has(body.colorMode as ColorMode)) {
      return NextResponse.json({ error: `Invalid colorMode: ${body.colorMode}` }, { status: 400 })
    }
    patch.colorMode = body.colorMode as ColorMode
  }

  if (body.theme !== undefined) {
    if (!VALID_THEMES.has(body.theme as ThemePresetId)) {
      return NextResponse.json({ error: `Invalid theme: ${body.theme}` }, { status: 400 })
    }
    patch.theme = body.theme as ThemePresetId
  }

  if (body.darkPlots !== undefined) {
    if (typeof body.darkPlots !== 'boolean') {
      return NextResponse.json({ error: 'darkPlots must be boolean' }, { status: 400 })
    }
    patch.darkPlots = body.darkPlots
  }

  if (body.actionSignalGuard !== undefined) {
    if (typeof body.actionSignalGuard !== 'boolean') {
      return NextResponse.json({ error: 'actionSignalGuard must be boolean' }, { status: 400 })
    }
    patch.actionSignalGuard = body.actionSignalGuard
  }

  if (body.xrAccessibleMode !== undefined) {
    if (typeof body.xrAccessibleMode !== 'boolean') {
      return NextResponse.json({ error: 'xrAccessibleMode must be boolean' }, { status: 400 })
    }
    patch.xrAccessibleMode = body.xrAccessibleMode
  }

  if (body.restMediaUrl !== undefined) {
    if (body.restMediaUrl === null || body.restMediaUrl === '') {
      patch.restMediaUrl = null
    } else if (
      typeof body.restMediaUrl === 'string' &&
      (body.restMediaUrl.startsWith('/videos/') || body.restMediaUrl.startsWith('/api/media/')) &&
      !body.restMediaUrl.includes('..')
    ) {
      patch.restMediaUrl = body.restMediaUrl
    } else {
      return NextResponse.json({ error: 'Invalid restMediaUrl' }, { status: 400 })
    }
  }

  const merged = writeAppSettings(patch)
  const res = NextResponse.json({ ok: true, settings: merged })
  const cookieOpts = {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax' as const,
  }
  res.cookies.set(COLOR_MODE_COOKIE, merged.colorMode, cookieOpts)
  res.cookies.set(THEME_COOKIE, merged.theme, cookieOpts)
  res.cookies.set(DARK_PLOTS_COOKIE, merged.darkPlots ? '1' : '0', cookieOpts)
  return res
}
