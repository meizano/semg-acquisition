import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/participants/merge
// Reassigns all sessions from sourceId into targetId, optionally aligning
// participant metadata (name, age, gender, dominantHand, condition) to Target.
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  let body: {
    sourceId?: string
    targetId?: string
    targetName?: string
    alignMetadata?: boolean
  }

  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const sourceId = (body.sourceId || '').trim()
  const targetId = (body.targetId || '').trim()
  const alignMetadata = body.alignMetadata !== false

  if (!sourceId || !targetId) {
    return NextResponse.json({ error: 'sourceId and targetId are required' }, { status: 400 })
  }
  if (sourceId === targetId) {
    return NextResponse.json({ error: 'Source and target participant must be different' }, { status: 400 })
  }

  try {
    const sourceSessions = await prisma.session.findMany({
      where: {
        OR: [
          { participantId: sourceId },
          { participantId: null, participantName: sourceId },
        ],
      },
      select: { id: true },
    })

    if (sourceSessions.length === 0) {
      return NextResponse.json({ error: `Source participant "${sourceId}" has no sessions` }, { status: 404 })
    }

    const targetSample = await prisma.session.findFirst({
      where: {
        OR: [
          { participantId: targetId },
          { participantId: null, participantName: targetId },
        ],
      },
      orderBy: { createdAt: 'desc' },
    })

    const updateData: Record<string, unknown> = {
      participantId: targetSample?.participantId || targetId,
    }

    if (alignMetadata && targetSample) {
      if (targetSample.participantName) updateData.participantName = targetSample.participantName
      if (targetSample.age !== null) updateData.age = targetSample.age
      if (targetSample.gender) updateData.gender = targetSample.gender
      if (targetSample.dominantHand) updateData.dominantHand = targetSample.dominantHand
      if (targetSample.condition) updateData.condition = targetSample.condition
    } else if (body.targetName?.trim()) {
      updateData.participantName = body.targetName.trim()
    }

    const res = await prisma.session.updateMany({
      where: { id: { in: sourceSessions.map((s) => s.id) } },
      data: updateData,
    })

    const g = globalThis as unknown as { __semgSessionCountsCache?: unknown; __semgDatasetRatesCache?: unknown }
    g.__semgSessionCountsCache = undefined
    g.__semgDatasetRatesCache = undefined

    return NextResponse.json({
      ok: true,
      mergedSessions: res.count,
      sourceId,
      targetId: String(updateData.participantId),
      targetName: (updateData.participantName as string | undefined) ?? targetSample?.participantName ?? targetId,
    })
  } catch (err) {
    console.error('Merge participants error:', err)
    return NextResponse.json({ error: 'Failed to merge participants' }, { status: 500 })
  }
}
