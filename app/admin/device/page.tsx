import type { Metadata } from 'next'
import { ensureAdmin } from '@/app/lib/auth'
import DeviceMonitor from '@/app/components/admin/DeviceMonitor'

export const metadata: Metadata = {
  title: 'Device & Bridge Check | EMG Acquisition Guide',
}

export default async function AdminDevicePage() {
  await ensureAdmin()
  return <DeviceMonitor />
}
