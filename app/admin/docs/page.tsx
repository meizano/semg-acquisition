import type { Metadata } from 'next'
import { ensureAdmin } from '@/app/lib/auth'

export const metadata: Metadata = {
  title: 'Documentation & Manual | EMG Acquisition Guide',
}
import DocsViewer from '@/app/components/admin/DocsViewer'

export const dynamic = 'force-dynamic'

export default async function AdminDocsPage({
  searchParams,
}: {
  searchParams: Promise<{ doc?: string; lang?: string }>
}) {
  await ensureAdmin()
  const params = await searchParams
  const initialDoc = params.doc === 'software' ? 'software' : 'manual'
  const initialLang =
    params.lang === 'en' || params.lang === 'ms' || params.lang === 'id'
      ? params.lang
      : undefined

  return <DocsViewer initialDoc={initialDoc} initialLang={initialLang} />
}
