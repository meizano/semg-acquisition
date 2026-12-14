import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import { clearControlledSession } from '@/app/lib/active-session'

const BRIDGE_BASE_URL = process.env.EMG_BRIDGE_URL || 'http://127.0.0.1:8000'
const BATCH_WINDOW_MS = 3 * 60 * 1000 // ±3 minutes

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/sessions/[id]/cancel
// Cancels and removes the current unstarted/running session (and any remaining
// unstarted pending sessions in the same sequence batch), while strictly
// preserving all previously completed gesture sessions.
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  const session = await prisma.session.findUnique({
    where: { id },
  })

  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 })
  }

  if (session.status === 'completed') {
    return NextResponse.json(
      { error: 'Completed sessions cannot be cancelled.' },
      { status: 409 },
    )
  }

  // Stop Python bridge recording if active (best-effort, non-blocking on failure)
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 1500)
    await fetch(`${BRIDGE_BASE_URL}/session/end`, {
      method: 'POST',
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer))
  } catch {
    // Bridge offline or unreachable — proceed with DB cleanup
  }

  // Find all sessions in the same creation batch (±3 min for same participant)
  const batchSessions = await prisma.session.findMany({
    where: {
      ...(session.participantId
        ? { participantId: session.participantId }
        : session.participantName
        ? { participantName: session.participantName }
        : { id: session.id }),
      createdAt: {
        gte: new Date(session.createdAt.getTime() - BATCH_WINDOW_MS),
        lte: new Date(session.createdAt.getTime() + BATCH_WINDOW_MS),
      },
    },
    select: { id: true, status: true },
  })

  // Keep ALL completed sessions untouched; remove the current session plus any
  // remaining unstarted/running sessions in this batch.
  const preservedCompleted = batchSessions.filter((s) => s.status === 'completed')
  const toRemoveIds = batchSessions
    .filter((s) => s.id === session.id || s.status === 'pending' || s.status === 'running' || s.status === 'paused')
    .map((s) => s.id)

  if (!toRemoveIds.includes(session.id)) {
    toRemoveIds.push(session.id)
  }

  await prisma.session.deleteMany({
    where: {
      id: { in: toRemoveIds },
      status: { not: 'completed' },
    },
  })

  for (const rid of toRemoveIds) {
    clearControlledSession(rid)
  }

  return NextResponse.json({
    success: true,
    removedCount: toRemoveIds.length,
    preservedCompletedCount: preservedCompleted.length,
    removedIds: toRemoveIds,
  })
}
