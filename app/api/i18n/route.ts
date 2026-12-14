import { NextRequest, NextResponse } from 'next/server'
import {
  discoverLanguages,
  getServerI18n,
  LANG_COOKIE,
  writeAppSettings,
} from '@/app/lib/i18n-server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const i18n = await getServerI18n()
  return NextResponse.json({
    lang: i18n.lang,
    locale: i18n.locale,
    fallbackCode: i18n.fallbackCode,
    languages: i18n.languages,
    dictionaries: i18n.dictionaries,
    gestureLabels: i18n.gestureLabels,
  })
}

export async function POST(req: NextRequest) {
  let body: { language?: string }
  try {
    body = (await req.json()) as { language?: string }
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const requested = typeof body?.language === 'string' ? body.language.trim() : ''
  const { languages, dictionaries } = discoverLanguages()
  const found = languages.find((l) => l.code === requested)

  if (!found) {
    return NextResponse.json(
      {
        error: `Language '${requested}' not found in lang/*.json`,
        available: languages.map((l) => l.code),
      },
      { status: 400 }
    )
  }

  try {
    writeAppSettings({ language: found.code })
  } catch (err) {
    console.error('Failed to persist settings.json:', err)
  }

  const res = NextResponse.json({
    ok: true,
    lang: found.code,
    locale: found.locale,
    languages,
    dict: dictionaries[found.code] ?? {},
  })

  res.cookies.set(LANG_COOKIE, found.code, {
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax',
  })

  return res
}
