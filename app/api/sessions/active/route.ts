import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import { clearControlledSession, getControlledSessionId } from '@/app/lib/active-session'

export const dynamic = 'force-dynamic'

const RECENT_ACTIVE_WINDOW_MS = 2 * 60 * 60 * 1000 // 2 hours (auto-connect window)
const SWITCHER_LIST_WINDOW_MS = 24 * 60 * 60 * 1000 // 24 hours (switcher list window)
const BATCH_WINDOW_MS = 3 * 60 * 1000 // ±3 minutes

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/sessions/active[?list=1]
// Auto-detects the primary active session for the Participant Screen:
//   1. Session currently open in Researcher Control Panel (pending/running/paused)
//   2. Recently started RUNNING/PAUSED session (within last 2 hours)
//   3. First pending session of the most recently created batch (within last 2 hours)
// When ?list=1 is passed, also returns `activeSessions` for the Session ID Switcher.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store, max-age=0' }
  const includeList = req.nextUrl.searchParams.get('list') === '1'

  const controlledId = getControlledSessionId()
  let primarySession = null
  let source: 'controlled' | 'running' | 'pending' | null = null

  // 1. Session currently open in the Researcher Control Panel (highest precision)
  if (controlledId) {
    const controlled = await prisma.session.findUnique({
      where: { id: controlledId },
      include: { gesture: true, config: true },
    })
    if (controlled && (controlled.status === 'pending' || controlled.status === 'running' || controlled.status === 'paused')) {
      primarySession = controlled
      source = 'controlled'
    } else {
      clearControlledSession(controlledId)
    }
  }

  const cutoff = new Date(Date.now() - RECENT_ACTIVE_WINDOW_MS)

  // 2. Any recently started running or paused session (ignores orphaned historical rows)
  if (!primarySession) {
    const running = await prisma.session.findFirst({
      where: {
        status: { in: ['running', 'paused'] },
        OR: [
          { startedAt: { gte: cutoff } },
          { startedAt: null, createdAt: { gte: cutoff } },
        ],
      },
      orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
      include: { gesture: true, config: true },
    })
    if (running) {
      primarySession = running
      source = 'running'
    }
  }

  // 3. First pending session of the most recently created batch (within 2 hours)
  if (!primarySession) {
    const newestPending = await prisma.session.findFirst({
      where: {
        status: 'pending',
        createdAt: { gte: cutoff },
      },
      orderBy: { createdAt: 'desc' },
      include: { gesture: true, config: true },
    })

    if (newestPending) {
      const batchPending = await prisma.session.findMany({
        where: {
          status: 'pending',
          ...(newestPending.participantId
            ? { participantId: newestPending.participantId }
            : newestPending.participantName
            ? { participantName: newestPending.participantName }
            : { id: newestPending.id }),
          createdAt: {
            gte: new Date(newestPending.createdAt.getTime() - BATCH_WINDOW_MS),
            lte: new Date(newestPending.createdAt.getTime() + BATCH_WINDOW_MS),
          },
        },
        orderBy: { createdAt: 'asc' },
        include: { gesture: true, config: true },
        take: 1,
      })

      primarySession = batchPending[0] ?? newestPending
      source = 'pending'
    }
  }

  if (!includeList) {
    return NextResponse.json({ session: primarySession, source }, { headers })
  }

  // Build deduplicated list of active/available sessions for the Session Switcher modal
  const listCutoff = new Date(Date.now() - SWITCHER_LIST_WINDOW_MS)
  const candidates = await prisma.session.findMany({
    where: {
      status: { in: ['running', 'paused', 'pending'] },
      OR: [
        { createdAt: { gte: listCutoff } },
        { startedAt: { gte: listCutoff } },
        ...(controlledId ? [{ id: controlledId }] : []),
      ],
    },
    include: { gesture: true },
    orderBy: { createdAt: 'desc' },
    take: 25,
  })

  const statusRank: Record<string, number> = {
    running: 1,
    paused: 2,
    pending: 3,
  }

  const activeSessions = candidates
    .map((s) => ({
      id: s.id,
      status: s.status,
      participantId: s.participantId,
      participantName: s.participantName,
      gestureName: s.gesture.name,
      gestureLabel: s.gesture.label,
      createdAt: s.createdAt.toISOString(),
      isControlled: s.id === controlledId,
    }))
    .sort((a, b) => {
      if (a.isControlled !== b.isControlled) return a.isControlled ? -1 : 1
      const ra = statusRank[a.status] ?? 9
      const rb = statusRank[b.status] ?? 9
      if (ra !== rb) return ra - rb
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })

  return NextResponse.json(
    {
      session: primarySession,
      source,
      activeSessions,
    },
    { headers },
  )
}
