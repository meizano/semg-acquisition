import { prisma } from '@/app/lib/prisma'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { clearControlledSession, getControlledSessionId, getParticipantLiveState, setControlledSession } from '@/app/lib/active-session'
import { readAppSettings } from '@/app/lib/i18n-server'

type AllowedStatus = 'pending' | 'running' | 'paused' | 'completed' | 'aborted'
const ALLOWED_STATUSES: AllowedStatus[] = ['pending', 'running', 'paused', 'completed', 'aborted']

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/sessions/[id]
// Lightweight by default (no events) — safe to poll every 500 ms.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  const wantCounts = req.nextUrl.searchParams.get('counts') === '1'
  const isLite = req.nextUrl.searchParams.get('lite') === '1'

  const session = isLite
    ? await prisma.session.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          startedAt: true,
          completedAt: true,
        },
      })
    : await prisma.session.findUnique({
        where: { id },
        include: {
          gesture: true,
          config: true,
          ...(wantCounts ? { _count: { select: { emgRecords: true, events: true } } } : {}),
        },
      })

  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 })
  }

  // Heartbeat from Researcher Control Panel: mark this session as actively controlled
  if (
    req.nextUrl.searchParams.get('controller') === '1' &&
    (session.status === 'pending' || session.status === 'running' || session.status === 'paused')
  ) {
    setControlledSession(session.id)
  }

  return NextResponse.json(
    {
      ...session,
      activeControlledSessionId: getControlledSessionId(),
      participantState: getParticipantLiveState(session.id),
      actionSignalGuard: readAppSettings().actionSignalGuard,
    },
    {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    },
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/sessions/[id]
// Admin: update session status.  Only whitelisted fields are written.
// ─────────────────────────────────────────────────────────────────────────────
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  // Validate status value
  if (body.status !== undefined && !ALLOWED_STATUSES.includes(body.status as AllowedStatus)) {
    return NextResponse.json(
      { error: `status must be one of: ${ALLOWED_STATUSES.join(', ')}` },
      { status: 422 },
    )
  }

  // Build a whitelisted update payload
  const data: Record<string, unknown> = {}

  if (body.status !== undefined) {
    data.status = body.status
    if (body.status === 'running') {
      const existing = await prisma.session.findUnique({
        where: { id },
        select: { startedAt: true },
      })
      if (!existing?.startedAt) {
        data.startedAt = new Date()
      }
      data.completedAt = null
    }
    if (body.status === 'completed' || body.status === 'aborted') {
      data.completedAt = new Date()
    }
  }

  // Participant bio fields (editable from SessionHistory modal)
  if ('participantId' in body)   data.participantId   = body.participantId   || null
  if ('participantName' in body) data.participantName = body.participantName || null
  if ('age' in body)             data.age             = body.age != null ? Number(body.age) : null
  if ('gender' in body)          data.gender          = body.gender          || null
  if ('dominantHand' in body)    data.dominantHand    = body.dominantHand    || null
  if ('condition' in body)       data.condition       = body.condition       || null

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No valid fields provided' }, { status: 400 })
  }

  try {
    const session = await prisma.session.update({
      where: { id },
      data,
      include: { gesture: true, config: true },
    })
    if (session.status === 'running' || session.status === 'paused') {
      setControlledSession(session.id)
    } else if (session.status === 'completed' || session.status === 'aborted') {
      clearControlledSession(session.id)
    }
    return NextResponse.json(session)
  } catch {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/sessions/[id]
// ─────────────────────────────────────────────────────────────────────────────
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  try {
    await prisma.session.delete({ where: { id } })
    clearControlledSession(id)
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: 'Failed to delete session' }, { status: 500 })
  }
}
