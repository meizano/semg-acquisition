import type { Metadata } from 'next'
import { prisma } from '@/app/lib/prisma'

export const metadata: Metadata = {
  title: 'Gesture Library & Rest Media | EMG Acquisition Guide',
}
import { readAppSettings } from '@/app/lib/i18n-server'
import GestureManager from '@/app/components/admin/GestureManager'

export const dynamic = 'force-dynamic'

export default async function GesturesPage() {
  const [gestures, settings] = await Promise.all([
    prisma.gesture.findMany({
      orderBy: { orderIndex: 'asc' },
    }),
    Promise.resolve(readAppSettings()),
  ])

  const serialized = gestures.map((g) => ({
    ...g,
    createdAt: g.createdAt.toISOString(),
    updatedAt: g.updatedAt.toISOString(),
  }))

  return (
    <GestureManager
      gestures={serialized as unknown as Parameters<typeof GestureManager>[0]['gestures']}
      initialRestMediaUrl={settings.restMediaUrl}
    />
  )
}
