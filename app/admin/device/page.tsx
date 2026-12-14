import { ensureAdmin } from '@/app/lib/auth'
import DeviceMonitor from '@/app/components/admin/DeviceMonitor'

export default async function AdminDevicePage() {
  await ensureAdmin()
  return <DeviceMonitor />
}
