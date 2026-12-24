import { prisma } from '@/app/lib/prisma'
import { redirect } from 'next/navigation'
import SessionRunner from '@/app/components/session/SessionRunner'
import { readAppSettings } from '@/app/lib/i18n-server'

export default async function SessionRunnerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params

  const session = await prisma.session.findUnique({
    where: { id },
    include: {
      gesture: true,
      config: true,
    },
  })

  if (!session) {
    redirect('/session')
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
    include: { gesture: true },
    orderBy: { createdAt: 'asc' },
  })

  // Preserve creation sequence order (supports custom drag-reordered ladders)
  batchSessions.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

  const currentIndex = batchSessions.findIndex((s) => s.id === session.id)
  const gestureIndex = currentIndex !== -1 ? currentIndex + 1 : 1
  const totalGestures = Math.max(1, batchSessions.length)
  const completedGesturesCount = batchSessions.filter((s) => s.status === 'completed').length
  const nextSessionId =
    currentIndex !== -1 && currentIndex + 1 < batchSessions.length
      ? batchSessions[currentIndex + 1].id
      : null

  const serialized = {
    id: session.id,
    status: session.status as 'pending' | 'running' | 'paused' | 'completed' | 'aborted',
    startedAt: session.startedAt ? session.startedAt.toISOString() : null,
    participantId: session.participantId,
    participantName: session.participantName,
    gesture: {
      id: session.gesture.id,
      name: session.gesture.name,
      label: session.gesture.label,
      videoUrl: session.gesture.videoUrl,
    },
    config: {
      preparationDuration: session.config.preparationDuration,
      actionDuration: session.config.actionDuration,
      restDuration: session.config.restDuration,
      repetitionCount: session.config.repetitionCount,
    },
    sequence: {
      currentGestureIndex: gestureIndex,
      totalGestures: totalGestures,
      completedGestures: completedGesturesCount,
      nextSessionId,
    },
  }

  const { restMediaUrl, actionSignalGuard } = readAppSettings()

  return (
    <SessionRunner
      session={serialized}
      restMediaUrl={restMediaUrl}
      initialActionSignalGuard={actionSignalGuard}
    />
  )
}

