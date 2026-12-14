import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'

export const dynamic = 'force-dynamic'

const EMG_CHUNK = 10_000

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/backup/export?participantId=<id>  OR  ?scope=all
// Streams a portable, versioned JSON backup (semg-acquisition-backup-v1) using
// compact EMG tuples [sampleIndex, elapsedMs, phase, isTransition, r1..r6, p1..p6]
// so even large multi-session backups stream cleanly without exhausting Node RAM.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const participantId = req.nextUrl.searchParams.get('participantId')?.trim() || ''
  const scope = req.nextUrl.searchParams.get('scope')?.trim() || ''

  if (!participantId && scope !== 'all') {
    return NextResponse.json(
      { error: 'Specify participantId=<id> or scope=all' },
      { status: 400 },
    )
  }

  const where =
    scope === 'all'
      ? {}
      : {
          OR: [
            { participantId },
            { participantId: null, participantName: participantId },
          ],
        }

  const [sessions, gestures, configs] = await Promise.all([
    prisma.session.findMany({
      where,
      include: {
        gesture: { select: { name: true, label: true, orderIndex: true } },
        config: true,
        events: { orderBy: { timestamp: 'asc' } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } }),
    prisma.sessionConfig.findMany({ orderBy: { createdAt: 'asc' } }),
  ])

  const safeTag =
    scope === 'all'
      ? 'all-participants'
      : participantId.replace(/[^a-zA-Z0-9_-]+/g, '_')
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const filename = `semg-backup-${safeTag}-${stamp}.json`

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      const push = (str: string) => controller.enqueue(encoder.encode(str))
      try {
        const header = {
          format: 'semg-acquisition-backup-v1',
          exportedAt: new Date().toISOString(),
          scope: scope === 'all' ? 'all' : 'participant',
          participantFilter: scope === 'all' ? null : participantId,
          emgColumns: [
            'sampleIndex',
            'elapsedMs',
            'phase',
            'isTransition',
            'r1',
            'r2',
            'r3',
            'r4',
            'r5',
            'r6',
            'p1',
            'p2',
            'p3',
            'p4',
            'p5',
            'p6',
          ],
          gestures: gestures.map((g) => ({
            name: g.name,
            label: g.label,
            description: g.description,
            orderIndex: g.orderIndex,
          })),
          configs: configs.map((c) => ({
            name: c.name,
            preparationDuration: c.preparationDuration,
            actionDuration: c.actionDuration,
            restDuration: c.restDuration,
            repetitionCount: c.repetitionCount,
            morningCutoffHour: c.morningCutoffHour,
            minRestIntervalHours: c.minRestIntervalHours,
          })),
        }

        // Write opening object without closing brace, then stream sessions array
        const headerJson = JSON.stringify(header)
        push(headerJson.slice(0, -1) + ',"sessions":[')

        for (let sIdx = 0; sIdx < sessions.length; sIdx++) {
          const s = sessions[sIdx]
          if (sIdx > 0) push(',')

          const sessionMeta = {
            id: s.id,
            participantId: s.participantId,
            participantName: s.participantName,
            age: s.age,
            gender: s.gender,
            dominantHand: s.dominantHand,
            condition: s.condition,
            sessionTime: s.sessionTime,
            status: s.status,
            startedAt: s.startedAt ? s.startedAt.toISOString() : null,
            completedAt: s.completedAt ? s.completedAt.toISOString() : null,
            createdAt: s.createdAt.toISOString(),
            gestureName: s.gesture.name,
            gestureLabel: s.gesture.label,
            config: {
              name: s.config.name,
              preparationDuration: s.config.preparationDuration,
              actionDuration: s.config.actionDuration,
              restDuration: s.config.restDuration,
              repetitionCount: s.config.repetitionCount,
            },
            events: s.events.map((ev) => ({
              eventType: ev.eventType,
              repetitionNum: ev.repetitionNum,
              timestamp: ev.timestamp.toISOString(),
              clientTimestamp: ev.clientTimestamp.toString(),
              metadata: ev.metadata,
            })),
          }

          const metaJson = JSON.stringify(sessionMeta)
          push(metaJson.slice(0, -1) + ',"emgRecords":[')

          // Stream EMG records in bounded chunks ordered by sampleIndex
          let skip = 0
          let wroteAny = false
          while (true) {
            const rows = await prisma.emgRecord.findMany({
              where: { sessionId: s.id },
              orderBy: { sampleIndex: 'asc' },
              skip,
              take: EMG_CHUNK,
              select: {
                sampleIndex: true,
                elapsedMs: true,
                phase: true,
                isTransition: true,
                r1: true,
                r2: true,
                r3: true,
                r4: true,
                r5: true,
                r6: true,
                p1: true,
                p2: true,
                p3: true,
                p4: true,
                p5: true,
                p6: true,
              },
            })
            if (rows.length === 0) break
            const chunkParts: string[] = []
            for (const r of rows) {
              chunkParts.push(
                JSON.stringify([
                  r.sampleIndex,
                  r.elapsedMs,
                  r.phase,
                  r.isTransition ? 1 : 0,
                  r.r1,
                  r.r2,
                  r.r3,
                  r.r4,
                  r.r5,
                  r.r6,
                  r.p1,
                  r.p2,
                  r.p3,
                  r.p4,
                  r.p5,
                  r.p6,
                ]),
              )
            }
            push((wroteAny ? ',' : '') + chunkParts.join(','))
            wroteAny = true
            if (rows.length < EMG_CHUNK) break
            skip += rows.length
          }

          push(']}')
        }

        push(']}')
        controller.close()
      } catch (err) {
        controller.error(err)
      }
    },
  })

  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
