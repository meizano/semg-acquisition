import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import { setControlledSession } from '@/app/lib/active-session'

const BRIDGE_BASE_URL = process.env.EMG_BRIDGE_URL || 'http://127.0.0.1:8000'

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/sessions/[id]/restart
// Clears prior EmgRecord and EventLog rows for ONLY this session and resets
// its status to 'pending' (or immediately 'running' when autoStart=true) so
// the researcher can re-record this gesture cleanly from repetition #1.
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  let autoStart = false
  try {
    const body = (await req.json()) as { autoStart?: boolean }
    autoStart = Boolean(body?.autoStart)
  } catch {
    // empty body is fine
  }

  const existing = await prisma.session.findUnique({ where: { id } })
  if (!existing) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 })
  }

  // Best-effort stop on Python bridge so stale samples don't bleed into the restarted session
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 1500)
    await fetch(`${BRIDGE_BASE_URL}/session/end`, {
      method: 'POST',
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer))
  } catch {
    // Bridge may be offline — proceed cleanly
  }

  // Clear previous recordings/events strictly for THIS session only
  await prisma.$transaction([
    prisma.emgRecord.deleteMany({ where: { sessionId: id } }),
    prisma.eventLog.deleteMany({ where: { sessionId: id } }),
  ])

  const nextStatus = autoStart ? 'running' : 'pending'
  const updated = await prisma.session.update({
    where: { id },
    data: {
      status: nextStatus,
      startedAt: autoStart ? new Date() : null,
      completedAt: null,
    },
    include: {
      gesture: true,
      config: true,
      _count: { select: { emgRecords: true, events: true } },
    },
  })

  setControlledSession(updated.id)

  return NextResponse.json({
    ok: true,
    session: updated,
  })
}
