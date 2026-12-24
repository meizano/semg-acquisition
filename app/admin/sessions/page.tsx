import type { Metadata } from 'next'
import { prisma } from '@/app/lib/prisma'

export const metadata: Metadata = {
  title: 'Session History | EMG Acquisition Guide',
}
import SessionHistory from '@/app/components/admin/SessionHistory'

export const dynamic = 'force-dynamic'

// Cache per-session EmgRecord counts briefly (15s) to avoid scanning the 24.5M-row
// EmgRecord index repeatedly when navigating back and forth in Admin.
const globalForCounts = globalThis as unknown as {
  __semgSessionCountsCache?: { map: Map<string, number>; fetchedAt: number }
}

async function getEmgCountsMap(): Promise<Map<string, number>> {
  const cached = globalForCounts.__semgSessionCountsCache
  if (cached && Date.now() - cached.fetchedAt < 15_000) {
    return cached.map
  }

  // Single indexed GROUP BY instead of 1,320+ correlated Prisma subqueries
  const rows = await prisma.$queryRaw<Array<{ sessionId: string; cnt: number }>>`
    SELECT "sessionId", COUNT(*)::int AS cnt
    FROM "EmgRecord"
    GROUP BY "sessionId"
  `
  const map = new Map<string, number>()
  for (const r of rows) {
    map.set(r.sessionId, Number(r.cnt))
  }
  globalForCounts.__semgSessionCountsCache = { map, fetchedAt: Date.now() }
  return map
}

export default async function SessionsPage() {
  const [sessions, emgCounts] = await Promise.all([
    prisma.session.findMany({
      include: {
        gesture: true,
        config: true,
        _count: { select: { events: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    getEmgCountsMap(),
  ])

  const serialized = sessions.map((s) => ({
    id: s.id,
    participantId: s.participantId,
    participantName: s.participantName,
    age: s.age,
    gender: s.gender,
    dominantHand: s.dominantHand,
    condition: s.condition,
    status: s.status,
    gestureName: s.gesture.name,
    gestureLabel: s.gesture.label,
    sessionTime: s.sessionTime || 'PAGI',
    configName: s.config.name,
    eventCount: s._count.events,
    emgCount: emgCounts.get(s.id) ?? 0,
    startedAt: s.startedAt?.toISOString() || null,
    completedAt: s.completedAt?.toISOString() || null,
    createdAt: s.createdAt.toISOString(),
  }))

  return <SessionHistory sessions={serialized} />
}
