import { NextRequest, NextResponse } from 'next/server'
import fs from 'fs'
import path from 'path'

export const dynamic = 'force-dynamic'

const DOC_FILES: Record<'manual' | 'software', Record<'en' | 'ms' | 'id', string>> = {
  manual: {
    en: 'USER_MANUAL.md',
    ms: 'MANUAL_PENGGUNA_MS.md',
    id: 'MANUAL_PENGGUNA.md',
  },
  software: {
    en: 'SOFTWARE_DESCRIPTION.md',
    ms: 'PENERANGAN_PERISIAN.md',
    id: 'DESKRIPSI_PERANGKAT_LUNAK.md',
  },
}

export async function GET(req: NextRequest) {
  const docParam = req.nextUrl.searchParams.get('doc') === 'software' ? 'software' : 'manual'
  const rawLang = (req.nextUrl.searchParams.get('lang') || 'en').toLowerCase()
  const lang: 'en' | 'ms' | 'id' =
    rawLang === 'ms' || rawLang === 'id' ? rawLang : 'en'

  const filename = DOC_FILES[docParam][lang]
  const filePath = path.join(process.cwd(), 'docs', filename)

  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: `Document not found: ${filename}` }, { status: 404 })
  }

  const content = fs.readFileSync(filePath, 'utf-8')
  return NextResponse.json({
    doc: docParam,
    lang,
    filename,
    content,
  })
}
