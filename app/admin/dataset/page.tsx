import { ensureAdmin } from '@/app/lib/auth'
import DatasetExporter from '@/app/components/admin/DatasetExporter'

export const dynamic = 'force-dynamic'

export default async function AdminDatasetPage() {
  await ensureAdmin()
  return <DatasetExporter />
}
