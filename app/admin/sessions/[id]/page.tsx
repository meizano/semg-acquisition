import { prisma } from '@/app/lib/prisma'
import { notFound } from 'next/navigation'
import SessionController from '@/app/components/admin/SessionController'
import type { SessionStatus } from '@/app/lib/types'
import { readAppSettings } from '@/app/lib/i18n-server'

export default async function AdminSessionDetailPage({ 
  params 
}: { 
  params: Promise<{ id: string }> 
}) {
  const { id } = await params

  // Mengambil data sesi secara detail dari PostgreSQL
  const session = await prisma.session.findUnique({
    where: { id },
    include: {
      gesture: true,
      config: true,
    },
  })

  // Jika ID sesi tidak ditemukan di database
  if (!session) {
    notFound()
  }

  // Find sessions belonging to the same creation batch (created within ±3 minutes of this session)
  const batchSessions = await prisma.session.findMany({
    where: {
      ...(session.participantId
        ? { participantId: session.participantId }
        : session.participantName
        ? { participantName: session.participantName }
        : { id: session.id }),
      createdAt: {
        gte: new Date(session.createdAt.getTime() - 3 * 60 * 1000),
        lte: new Date(session.createdAt.getTime() + 3 * 60 * 1000),
      },
    },
    include: {
      gesture: true,
    },
    orderBy: { createdAt: 'asc' },
  })

  // Preserve creation sequence order (supports custom drag-reordered ladders)
  batchSessions.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

  // Single indexed GROUP BY strictly for the <=12 sessions in this batch
  const batchIds = batchSessions.map((s) => s.id)
  const batchEmgCounts = new Map<string, number>()
  if (batchIds.length > 0) {
    const countRows = await prisma.$queryRaw<Array<{ sessionId: string; cnt: number }>>`
      SELECT "sessionId", COUNT(*)::int AS cnt
      FROM "EmgRecord"
      WHERE "sessionId" = ANY(${batchIds}::text[])
      GROUP BY "sessionId"
    `
    for (const r of countRows) {
      batchEmgCounts.set(r.sessionId, Number(r.cnt))
    }
  }

  const currentIndex = batchSessions.findIndex((s) => s.id === session.id)
  const gestureIndex = currentIndex !== -1 ? currentIndex + 1 : 1
  const totalGestures = Math.max(1, batchSessions.length)
  const completedGesturesCount = batchSessions.filter((s) => s.status === 'completed').length
  const nextSessionId = currentIndex !== -1 && currentIndex + 1 < batchSessions.length ? batchSessions[currentIndex + 1].id : null
  const prevSessionId = currentIndex > 0 ? batchSessions[currentIndex - 1].id : null
  const sequenceItems = batchSessions.map((s, idx) => ({
    id: s.id,
    order: idx + 1,
    gestureId: s.gesture.id,
    gestureName: s.gesture.name,
    gestureLabel: s.gesture.label,
    status: s.status as SessionStatus,
    emgCount: batchEmgCounts.get(s.id) ?? 0,
  }))

  const { actionSignalGuard } = readAppSettings()

  return (
    <div className="container mx-auto py-10 flex justify-center px-4">
      {/* Memanggil Panel Kontrol Peneliti */}
      <SessionController 
        sessionId={session.id}
        initialStatus={session.status as SessionStatus}
        initialActionSignalGuard={actionSignalGuard}
        gestureId={session.gesture.id}
        gestureName={session.gesture.name}
        gestureLabel={session.gesture.label}
        gestureVideoUrl={session.gesture.videoUrl}
        participantId={session.participantId}
        participantName={session.participantName}
        config={{
          preparationDuration: session.config.preparationDuration,
          actionDuration: session.config.actionDuration,
          restDuration: session.config.restDuration,
          repetitionCount: session.config.repetitionCount
        }}
        sequence={{
          currentGestureIndex: gestureIndex,
          totalGestures,
          completedGestures: completedGesturesCount,
          nextSessionId,
          prevSessionId,
          items: sequenceItems,
        }}
      />
    </div>
  )
}