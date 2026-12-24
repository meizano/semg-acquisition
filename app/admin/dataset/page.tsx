import type { Metadata } from 'next'
import { ensureAdmin } from '@/app/lib/auth'

export const metadata: Metadata = {
  title: 'PhysioNet Dataset Export | EMG Acquisition Guide',
}
import DatasetExporter from '@/app/components/admin/DatasetExporter'

export const dynamic = 'force-dynamic'

export default async function AdminDatasetPage() {
  await ensureAdmin()
  return <DatasetExporter />
}
