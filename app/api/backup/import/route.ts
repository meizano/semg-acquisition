import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import type { Phase } from '@/app/generated/prisma/client'

export const dynamic = 'force-dynamic'

const VALID_PHASES = new Set(['PREPARATION', 'ACTION', 'REST'])
const INSERT_CHUNK = 5_000

interface NormalizedEmgRow {
  sampleIndex: number
  elapsedMs: number
  phase: Phase
  isTransition: boolean
  r1: number; r2: number; r3: number; r4: number; r5: number; r6: number
  p1: number; p2: number; p3: number; p4: number; p5: number; p6: number
}

interface NormalizedSession {
  originalId: string | null
  participantKey: string
  participantId: string | null
  participantName: string | null
  age: number | null
  gender: string | null
  dominantHand: string | null
  condition: string | null
  sessionTime: string
  status: string
  startedAt: Date | null
  completedAt: Date | null
  createdAt: Date
  gestureName: string
  gestureLabel: string
  config: {
    name: string
    preparationDuration: number
    actionDuration: number
    restDuration: number
    repetitionCount: number
  }
  events: Array<{
    eventType: string
    repetitionNum: number | null
    timestamp: Date
    clientTimestamp: bigint
    metadata: unknown
  }>
  emgRecords: NormalizedEmgRow[]
}

function parsePhase(v: unknown): Phase {
  const s = String(v || 'REST').toUpperCase()
  return (VALID_PHASES.has(s) ? s : 'REST') as Phase
}

function normalizeEmgRow(raw: unknown, fallbackIdx: number): NormalizedEmgRow | null {
  if (Array.isArray(raw) && raw.length >= 16) {
    return {
      sampleIndex: Number(raw[0]) || fallbackIdx,
      elapsedMs: Number(raw[1]) || 0,
      phase: parsePhase(raw[2]),
      isTransition: Boolean(raw[3]),
      r1: Number(raw[4]) || 0, r2: Number(raw[5]) || 0, r3: Number(raw[6]) || 0,
      r4: Number(raw[7]) || 0, r5: Number(raw[8]) || 0, r6: Number(raw[9]) || 0,
      p1: Number(raw[10]) || 0, p2: Number(raw[11]) || 0, p3: Number(raw[12]) || 0,
      p4: Number(raw[13]) || 0, p5: Number(raw[14]) || 0, p6: Number(raw[15]) || 0,
    }
  }
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    return {
      sampleIndex: Number(o.sampleIndex ?? fallbackIdx) || 0,
      elapsedMs: Number(o.elapsedMs ?? 0) || 0,
      phase: parsePhase(o.phase),
      isTransition: Boolean(o.isTransition),
      r1: Number(o.r1 ?? 0) || 0, r2: Number(o.r2 ?? 0) || 0, r3: Number(o.r3 ?? 0) || 0,
      r4: Number(o.r4 ?? 0) || 0, r5: Number(o.r5 ?? 0) || 0, r6: Number(o.r6 ?? 0) || 0,
      p1: Number(o.p1 ?? 0) || 0, p2: Number(o.p2 ?? 0) || 0, p3: Number(o.p3 ?? 0) || 0,
      p4: Number(o.p4 ?? 0) || 0, p5: Number(o.p5 ?? 0) || 0, p6: Number(o.p6 ?? 0) || 0,
    }
  }
  return null
}

function extractSessions(payload: unknown): NormalizedSession[] {
  let rawSessions: unknown[] = []

  if (Array.isArray(payload)) {
    rawSessions = payload
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    if (Array.isArray(obj.sessions)) {
      rawSessions = obj.sessions
    } else if (obj.gestureName || obj.sessionId || obj.emgRecords) {
      // Single exported session JSON (e.g. from /api/sessions/[id]/events?format=json or another app)
      rawSessions = [obj]
    }
  }

  const out: NormalizedSession[] = []
  for (const item of rawSessions) {
    if (!item || typeof item !== 'object') continue
    const s = item as Record<string, unknown>
    const gestureName = String(s.gestureName || (s.gesture as Record<string, unknown> | undefined)?.name || '').trim()
    if (!gestureName) continue
    const gestureLabel = String(
      s.gestureLabel || (s.gesture as Record<string, unknown> | undefined)?.label || gestureName,
    ).trim()

    const pid = s.participantId ? String(s.participantId).trim() : null
    const pname = s.participantName ? String(s.participantName).trim() : null
    const participantKey = pid || pname || 'UNKNOWN'

    const cfgObj = (s.config && typeof s.config === 'object' ? s.config : {}) as Record<string, unknown>
    const rawEvents = Array.isArray(s.events) ? s.events : []
    const rawEmg = Array.isArray(s.emgRecords) ? s.emgRecords : []

    const emgRecords: NormalizedEmgRow[] = []
    for (let i = 0; i < rawEmg.length; i++) {
      const row = normalizeEmgRow(rawEmg[i], i)
      if (row) emgRecords.push(row)
    }

    const events = rawEvents
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .map((ev) => ({
        eventType: String(ev.eventType || 'TRIGGER_SENT'),
        repetitionNum: ev.repetitionNum != null ? Number(ev.repetitionNum) : null,
        timestamp: ev.timestamp ? new Date(String(ev.timestamp)) : new Date(),
        clientTimestamp: BigInt(
          ev.clientTimestamp != null && /^\d+$/.test(String(ev.clientTimestamp))
            ? String(ev.clientTimestamp)
            : String(Date.now()),
        ),
        metadata: ev.metadata ?? null,
      }))

    const createdAt = s.createdAt ? new Date(String(s.createdAt)) : new Date()
    const startedAt = s.startedAt ? new Date(String(s.startedAt)) : null
    const completedAt = s.completedAt ? new Date(String(s.completedAt)) : null

    out.push({
      originalId: s.id ? String(s.id) : s.sessionId ? String(s.sessionId) : null,
      participantKey,
      participantId: pid,
      participantName: pname,
      age: s.age != null && Number.isFinite(Number(s.age)) ? Number(s.age) : null,
      gender: s.gender ? String(s.gender) : null,
      dominantHand: s.dominantHand ? String(s.dominantHand) : null,
      condition: s.condition ? String(s.condition) : null,
      sessionTime: s.sessionTime === 'SORE' ? 'SORE' : 'PAGI',
      status: ['pending', 'running', 'paused', 'completed', 'aborted'].includes(String(s.status))
        ? String(s.status)
        : 'completed',
      startedAt: startedAt && !Number.isNaN(startedAt.getTime()) ? startedAt : null,
      completedAt: completedAt && !Number.isNaN(completedAt.getTime()) ? completedAt : null,
      createdAt: !Number.isNaN(createdAt.getTime()) ? createdAt : new Date(),
      gestureName,
      gestureLabel,
      config: {
        name: String(cfgObj.name || 'Imported'),
        preparationDuration: Number(cfgObj.preparationDuration) || 3,
        actionDuration: Number(cfgObj.actionDuration) || 5,
        restDuration: Number(cfgObj.restDuration) || 3,
        repetitionCount: Number(cfgObj.repetitionCount) || 10,
      },
      events,
      emgRecords,
    })
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/backup/import[?preview=1]
// Accepts JSON body:
//   {
//     backup: <parsed backup JSON>,
//     participantMap?: Record<originalKey, { targetId: string; targetName?: string }>,
//     duplicateStrategy?: 'skip' | 'clone'
//   }
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const isPreview = req.nextUrl.searchParams.get('preview') === '1'

  let rawBody: Record<string, unknown>
  try {
    rawBody = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 })
  }

  const backupPayload = 'backup' in rawBody ? rawBody.backup : rawBody
  const participantMap = (
    rawBody.participantMap && typeof rawBody.participantMap === 'object'
      ? rawBody.participantMap
      : {}
  ) as Record<string, { targetId?: string; targetName?: string }>
  const duplicateStrategy = rawBody.duplicateStrategy === 'clone' ? 'clone' : 'skip'

  const sessions = extractSessions(backupPayload)
  if (sessions.length === 0) {
    return NextResponse.json(
      { error: 'No valid sessions found in the uploaded backup file.' },
      { status: 400 },
    )
  }

  // Gather existing participants & session IDs in DB for preview / dedup
  const originalIds = sessions.map((s) => s.originalId).filter((x): x is string => Boolean(x))
  const [existingSessions, existingParticipants] = await Promise.all([
    originalIds.length > 0
      ? prisma.session.findMany({ where: { id: { in: originalIds } }, select: { id: true } })
      : Promise.resolve([]),
    prisma.session.findMany({
      where: {
        OR: [{ participantId: { not: null } }, { participantName: { not: null } }],
      },
      select: { participantId: true, participantName: true },
      distinct: ['participantId', 'participantName'],
    }),
  ])

  const existingIdSet = new Set(existingSessions.map((s) => s.id))
  const existingParticipantKeys = new Set<string>()
  for (const p of existingParticipants) {
    if (p.participantId) existingParticipantKeys.add(p.participantId)
    if (p.participantName) existingParticipantKeys.add(p.participantName)
  }

  if (isPreview) {
    const byParticipant = new Map<
      string,
      {
        key: string
        participantId: string | null
        participantName: string | null
        sessionCount: number
        duplicateSessionCount: number
        emgCount: number
        gestures: Set<string>
        existsInDb: boolean
      }
    >()

    for (const s of sessions) {
      const entry = byParticipant.get(s.participantKey) ?? {
        key: s.participantKey,
        participantId: s.participantId,
        participantName: s.participantName,
        sessionCount: 0,
        duplicateSessionCount: 0,
        emgCount: 0,
        gestures: new Set<string>(),
        existsInDb: existingParticipantKeys.has(s.participantKey),
      }
      entry.sessionCount += 1
      if (s.originalId && existingIdSet.has(s.originalId)) {
        entry.duplicateSessionCount += 1
      }
      entry.emgCount += s.emgRecords.length
      entry.gestures.add(s.gestureName)
      byParticipant.set(s.participantKey, entry)
    }

    return NextResponse.json({
      ok: true,
      preview: true,
      totalSessions: sessions.length,
      totalEmgRecords: sessions.reduce((acc, s) => acc + s.emgRecords.length, 0),
      participants: Array.from(byParticipant.values()).map((p) => ({
        ...p,
        gestures: Array.from(p.gestures),
      })),
    })
  }

  // ── Actual Import ──────────────────────────────────────────────────────────
  try {
    const allGestures = await prisma.gesture.findMany()
    const gestureByName = new Map(allGestures.map((g) => [g.name.toLowerCase(), g]))

    const allConfigs = await prisma.sessionConfig.findMany()
    const findOrCreateConfig = async (cfg: NormalizedSession['config']) => {
      const matched = allConfigs.find(
        (c) =>
          c.preparationDuration === cfg.preparationDuration &&
          c.actionDuration === cfg.actionDuration &&
          c.restDuration === cfg.restDuration &&
          c.repetitionCount === cfg.repetitionCount,
      )
      if (matched) return matched
      const created = await prisma.sessionConfig.create({
        data: {
          name: cfg.name,
          preparationDuration: cfg.preparationDuration,
          actionDuration: cfg.actionDuration,
          restDuration: cfg.restDuration,
          repetitionCount: cfg.repetitionCount,
          isActive: false,
        },
      })
      allConfigs.push(created)
      return created
    }

    // Lookup existing target participant metadata if merging on import
    const mappedTargetIds = Array.from(
      new Set(
        Object.values(participantMap)
          .map((m) => m?.targetId?.trim())
          .filter((x): x is string => Boolean(x)),
      ),
    )
    const targetMetaMap = new Map<
      string,
      {
        participantId: string | null
        participantName: string | null
        age: number | null
        gender: string | null
        dominantHand: string | null
        condition: string | null
      }
    >()
    for (const tid of mappedTargetIds) {
      const sample = await prisma.session.findFirst({
        where: { OR: [{ participantId: tid }, { participantName: tid }] },
        orderBy: { createdAt: 'desc' },
      })
      if (sample) targetMetaMap.set(tid, sample)
    }

    let importedSessions = 0
    let skippedDuplicates = 0
    let importedEmgRecords = 0
    let importedEvents = 0

    for (const s of sessions) {
      const isDuplicate = Boolean(s.originalId && existingIdSet.has(s.originalId))
      if (isDuplicate && duplicateStrategy === 'skip') {
        skippedDuplicates += 1
        continue
      }

      // Match or create gesture
      let gesture = gestureByName.get(s.gestureName.toLowerCase())
      if (!gesture) {
        gesture = await prisma.gesture.create({
          data: {
            name: s.gestureName,
            label: s.gestureLabel,
            orderIndex: allGestures.length + 1,
          },
        })
        allGestures.push(gesture)
        gestureByName.set(gesture.name.toLowerCase(), gesture)
      }

      const cfg = await findOrCreateConfig(s.config)

      // Apply optional participant merge/remap
      const mapping = participantMap[s.participantKey]
      const mappedId = mapping?.targetId?.trim() || null
      const targetMeta = mappedId ? targetMetaMap.get(mappedId) : undefined

      const finalParticipantId = mappedId
        ? targetMeta?.participantId || mappedId
        : s.participantId
      const finalParticipantName = mappedId
        ? mapping?.targetName?.trim() || targetMeta?.participantName || s.participantName
        : s.participantName

      const createdSession = await prisma.session.create({
        data: {
          ...(s.originalId && !isDuplicate ? { id: s.originalId } : {}),
          gestureId: gesture.id,
          configId: cfg.id,
          participantId: finalParticipantId,
          participantName: finalParticipantName,
          age: targetMeta?.age ?? s.age,
          gender: targetMeta?.gender ?? s.gender,
          dominantHand: targetMeta?.dominantHand ?? s.dominantHand,
          condition: targetMeta?.condition ?? s.condition,
          sessionTime: s.sessionTime,
          status: s.status,
          startedAt: s.startedAt,
          completedAt: s.completedAt,
          createdAt: s.createdAt,
        },
      })

      if (s.events.length > 0) {
        await prisma.eventLog.createMany({
          data: s.events.map((ev) => ({
            sessionId: createdSession.id,
            eventType: ev.eventType,
            repetitionNum: ev.repetitionNum,
            timestamp: ev.timestamp,
            clientTimestamp: ev.clientTimestamp,
            metadata: ev.metadata === null ? undefined : (ev.metadata as object),
          })),
        })
        importedEvents += s.events.length
      }

      for (let i = 0; i < s.emgRecords.length; i += INSERT_CHUNK) {
        const slice = s.emgRecords.slice(i, i + INSERT_CHUNK)
        await prisma.emgRecord.createMany({
          data: slice.map((r) => ({
            sessionId: createdSession.id,
            gesture: gesture.name,
            sampleIndex: r.sampleIndex,
            elapsedMs: r.elapsedMs,
            phase: r.phase,
            isTransition: r.isTransition,
            r1: r.r1, r2: r.r2, r3: r.r3, r4: r.r4, r5: r.r5, r6: r.r6,
            p1: r.p1, p2: r.p2, p3: r.p3, p4: r.p4, p5: r.p5, p6: r.p6,
          })),
        })
        importedEmgRecords += slice.length
      }

      importedSessions += 1
    }

    // Invalidate cached SessionHistory & Dataset counts
    const g = globalThis as unknown as { __semgSessionCountsCache?: unknown; __semgDatasetRatesCache?: unknown }
    g.__semgSessionCountsCache = undefined
    g.__semgDatasetRatesCache = undefined

    return NextResponse.json({
      ok: true,
      importedSessions,
      skippedDuplicates,
      importedEvents,
      importedEmgRecords,
    })
  } catch (err) {
    console.error('Import backup error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to import backup' },
      { status: 500 },
    )
  }
}
