import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import { ZipArchiveBuilder } from '@/app/lib/zip'
import {
  buildGesturesCsv,
  buildLicenseTxt,
  buildMotionSequenceTxt,
  buildPythonLoaderExample,
  buildReadmeTxt,
  buildSubjectInfoCsv,
  buildWfdbRecord,
  CHANNEL_NAMES,
  normalizeHandCode,
  normalizeSexCode,
  sanitizePhysioCode,
  splitIntoTrials,
  type PhysioNetLicenseId,
  type SubjectInfoRow,
  type WfdbSampleRow,
} from '@/app/lib/wfdb'

export const dynamic = 'force-dynamic'

const EXPORTER_VERSION = '1.0.0'

interface ExportRequestOptions {
  participantIds?: string[]
  rateFilter?: '1000hz_only' | 'all'
  onlyCompleted?: boolean
  includeRest?: boolean
  dropTransitions?: boolean
  deidentify?: boolean
  sessionGrouping?: 'by_day_ampm' | 'single_session'
  includeCsvCopy?: boolean
  minTrialSamples?: number
  title?: string
  version?: string
  license?: PhysioNetLicenseId
  author?: string
  institution?: string
  contactEmail?: string
  ethicsApproval?: string
}

interface SessionRateMeta {
  totalSamples: number
  actionSamples: number
  restSamples: number
  measuredHz: number | null
  nominalHz: number
  transport: string | null
}

// Cache full-DB session rate summaries for 60 s so /admin/dataset loads in <20 ms
// instead of rescanning all 24.5M EmgRecord rows on every visit.
const globalForDatasetRates = globalThis as unknown as {
  __semgDatasetRatesCache?: { map: Map<string, SessionRateMeta>; fetchedAt: number }
}

async function computeSessionRates(
  sessionIds: string[],
  useGlobalCache = false,
): Promise<Map<string, SessionRateMeta>> {
  const result = new Map<string, SessionRateMeta>()
  if (sessionIds.length === 0) return result

  if (useGlobalCache) {
    const cached = globalForDatasetRates.__semgDatasetRatesCache
    if (cached && Date.now() - cached.fetchedAt < 60_000) {
      return cached.map
    }
  }

  // If we already have a warm full-DB cache and only need a subset (e.g. ?preview=1),
  // satisfy directly from cache when all requested IDs are older/known, or query only the subset.
  const cachedFull = globalForDatasetRates.__semgDatasetRatesCache
  if (!useGlobalCache && cachedFull && Date.now() - cachedFull.fetchedAt < 60_000 && sessionIds.length > 50) {
    for (const id of sessionIds) {
      const hit = cachedFull.map.get(id)
      if (hit) result.set(id, hit)
    }
    return result
  }

  const [rateRows, startEvents] = await Promise.all([
    useGlobalCache
      ? prisma.$queryRaw<
          Array<{
            sessionId: string
            totalSamples: number
            actionSamples: number
            restSamples: number
            minElapsedMs: number
            maxElapsedMs: number
          }>
        >`
          SELECT
            "sessionId",
            COUNT(*)::int AS "totalSamples",
            COUNT(*) FILTER (WHERE phase = 'ACTION')::int AS "actionSamples",
            COUNT(*) FILTER (WHERE phase = 'REST')::int AS "restSamples",
            COALESCE(MIN("elapsedMs"), 0)::int AS "minElapsedMs",
            COALESCE(MAX("elapsedMs"), 0)::int AS "maxElapsedMs"
          FROM "EmgRecord"
          GROUP BY "sessionId"
        `
      : prisma.$queryRaw<
          Array<{
            sessionId: string
            totalSamples: number
            actionSamples: number
            restSamples: number
            minElapsedMs: number
            maxElapsedMs: number
          }>
        >`
          SELECT
            "sessionId",
            COUNT(*)::int AS "totalSamples",
            COUNT(*) FILTER (WHERE phase = 'ACTION')::int AS "actionSamples",
            COUNT(*) FILTER (WHERE phase = 'REST')::int AS "restSamples",
            COALESCE(MIN("elapsedMs"), 0)::int AS "minElapsedMs",
            COALESCE(MAX("elapsedMs"), 0)::int AS "maxElapsedMs"
          FROM "EmgRecord"
          WHERE "sessionId" = ANY(${sessionIds}::text[])
          GROUP BY "sessionId"
        `,
    prisma.eventLog.findMany({
      where: useGlobalCache
        ? { eventType: 'SESSION_START' }
        : { sessionId: { in: sessionIds }, eventType: 'SESSION_START' },
      select: { sessionId: true, metadata: true },
    }),
  ])

  const loggedMap = new Map<string, { expectedHz: number | null; transport: string | null }>()
  for (const ev of startEvents) {
    const meta = (ev.metadata && typeof ev.metadata === 'object' ? ev.metadata : null) as Record<
      string,
      unknown
    > | null
    const expectedHz = meta && typeof meta.expectedSampleRateHz === 'number' ? meta.expectedSampleRateHz : null
    const transport = meta && typeof meta.transport === 'string' ? meta.transport : null
    if (expectedHz || transport) loggedMap.set(ev.sessionId, { expectedHz, transport })
  }

  for (const r of rateRows) {
    const totalSamples = Number(r.totalSamples)
    const spanMs = Math.max(0, Number(r.maxElapsedMs) - Number(r.minElapsedMs))
    const measuredHz =
      totalSamples > 10 && spanMs > 200
        ? Math.round((totalSamples / (spanMs / 1000)) * 10) / 10
        : null
    const logged = loggedMap.get(r.sessionId)
    let nominalHz = 1000
    if (logged?.expectedHz && logged.expectedHz > 0) {
      nominalHz = logged.expectedHz
    } else if (measuredHz !== null) {
      if (measuredHz >= 600) nominalHz = 1000
      else if (measuredHz >= 120) nominalHz = 200
      else nominalHz = 100
    }
    result.set(r.sessionId, {
      totalSamples,
      actionSamples: Number(r.actionSamples),
      restSamples: Number(r.restSamples),
      measuredHz,
      nominalHz,
      transport: logged?.transport ?? null,
    })
  }

  if (useGlobalCache) {
    globalForDatasetRates.__semgDatasetRatesCache = { map: result, fetchedAt: Date.now() }
  }

  return result
}

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/dataset/export
// Fast participant summary for the /admin/dataset selection screen.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET() {
  try {
    const [sessions, gestures] = await Promise.all([
      prisma.session.findMany({
        select: {
          id: true,
          participantId: true,
          participantName: true,
          age: true,
          gender: true,
          dominantHand: true,
          condition: true,
          sessionTime: true,
          status: true,
          gestureId: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } }),
    ])

    const rateMap = await computeSessionRates(
      sessions.map((s) => s.id),
      true,
    )

    const byParticipant = new Map<
      string,
      {
        id: string
        name: string
        age: number | null
        gender: string | null
        dominantHand: string | null
        totalSessions: number
        completedSessions: number
        sessions1000Hz: number
        sessions200Hz: number
        sessionsOtherHz: number
        totalSamples: number
        uniqueGestures: Set<string>
        latestAt: string
      }
    >()

    for (const s of sessions) {
      const key = (s.participantId || s.participantName || '').trim()
      if (!key) continue
      const rate = rateMap.get(s.id)
      const samples = rate?.totalSamples ?? 0

      let entry = byParticipant.get(key)
      if (!entry) {
        entry = {
          id: key,
          name: s.participantName ? `${s.participantName} (${s.participantId || 'No ID'})` : key,
          age: s.age,
          gender: s.gender,
          dominantHand: s.dominantHand,
          totalSessions: 0,
          completedSessions: 0,
          sessions1000Hz: 0,
          sessions200Hz: 0,
          sessionsOtherHz: 0,
          totalSamples: 0,
          uniqueGestures: new Set(),
          latestAt: s.createdAt.toISOString(),
        }
        byParticipant.set(key, entry)
      }

      entry.totalSessions += 1
      if (s.status === 'completed') entry.completedSessions += 1
      if (samples > 0) {
        entry.totalSamples += samples
        entry.uniqueGestures.add(s.gestureId)
        if (rate?.nominalHz === 1000) entry.sessions1000Hz += 1
        else if (rate?.nominalHz === 200) entry.sessions200Hz += 1
        else entry.sessionsOtherHz += 1
      }
    }

    return NextResponse.json({
      gestures: gestures.map((g, idx) => ({
        id: g.id,
        orderIndex: g.orderIndex,
        gestureNumber: idx + 1,
        name: g.name,
        label: g.label,
      })),
      participants: Array.from(byParticipant.values()).map((p) => ({
        ...p,
        uniqueGesturesCount: p.uniqueGestures.size,
        uniqueGestures: undefined,
      })),
    })
  } catch (err) {
    console.error('Dataset summary error:', err)
    return NextResponse.json({ error: 'Failed to load dataset summary' }, { status: 500 })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/dataset/export[?preview=1]
// Builds either a fast dry-run preview OR a full PhysioNet/GRABMyo WFDB .zip.
// ─────────────────────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const isPreview = req.nextUrl.searchParams.get('preview') === '1'

  let opts: ExportRequestOptions = {}
  try {
    opts = (await req.json()) as ExportRequestOptions
  } catch {
    opts = {}
  }

  const selectedParticipantIds = Array.isArray(opts.participantIds)
    ? opts.participantIds.map((s) => String(s).trim()).filter(Boolean)
    : []
  const rateFilter = opts.rateFilter === 'all' ? 'all' : '1000hz_only'
  const onlyCompleted = opts.onlyCompleted !== false
  const includeRest = opts.includeRest !== false
  const dropTransitions = opts.dropTransitions !== false
  const deidentify = opts.deidentify !== false
  const sessionGrouping = opts.sessionGrouping === 'single_session' ? 'single_session' : 'by_day_ampm'
  const includeCsvCopy = Boolean(opts.includeCsvCopy)
  const minTrialSamples = Math.max(10, Math.min(5000, Number(opts.minTrialSamples) || 50))
  const license: PhysioNetLicenseId =
    opts.license === 'CC-BY-4.0' || opts.license === 'ODC-BY-1.0' ? opts.license : 'PLACEHOLDER'
  const title = (opts.title || 'sEMG Finger-Palm Gesture Dataset').trim()
  const version = (opts.version || '1.0.0').trim()
  const author = (opts.author || '').trim()
  const institution = (opts.institution || '').trim()
  const contactEmail = (opts.contactEmail || '').trim()
  const ethicsApproval = (opts.ethicsApproval || '').trim()

  try {
    const [allGestures, allSessions] = await Promise.all([
      prisma.gesture.findMany({ orderBy: { orderIndex: 'asc' } }),
      prisma.session.findMany({
        where: {
          ...(onlyCompleted ? { status: 'completed' } : {}),
          ...(selectedParticipantIds.length > 0
            ? {
                OR: [
                  { participantId: { in: selectedParticipantIds } },
                  { participantId: null, participantName: { in: selectedParticipantIds } },
                ],
              }
            : {}),
        },
        include: { gesture: true, config: true },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ])

    const gestureNumById = new Map<string, number>()
    const gestureList = allGestures.map((g, idx) => {
      const gestureNumber = idx + 1
      gestureNumById.set(g.id, gestureNumber)
      return { id: g.id, gestureNumber, name: g.name, label: g.label }
    })
    const restNumber = gestureList.length + 1

    const rateMap = await computeSessionRates(allSessions.map((s) => s.id))

    // Filter sessions that actually have EMG samples and match the sampling-rate policy
    const excludedForRate: Array<{ sessionId: string; nominalHz: number }> = []
    const excludedEmpty: string[] = []
    const matchedSessions = allSessions.filter((s) => {
      const r = rateMap.get(s.id)
      if (!r || r.totalSamples === 0) {
        excludedEmpty.push(s.id)
        return false
      }
      if (rateFilter === '1000hz_only' && r.nominalHz !== 1000) {
        excludedForRate.push({ sessionId: s.id, nominalHz: r.nominalHz })
        return false
      }
      return true
    })

    // Assign stable participant codes (P01, P02, ... when de-identifying)
    const participantKeys = Array.from(
      new Set(
        matchedSessions
          .map((s) => (s.participantId || s.participantName || '').trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b))

    const participantCodeMap = new Map<string, string>()
    participantKeys.forEach((key, idx) => {
      if (deidentify) {
        participantCodeMap.set(key, `P${String(idx + 1).padStart(2, '0')}`)
      } else {
        participantCodeMap.set(key, sanitizePhysioCode(key, `P${String(idx + 1).padStart(2, '0')}`))
      }
    })

    // Assign GRABMyo-style Session numbers (Session1, Session2, ...) per participant
    // Grouping by UTC date + sessionTime (PAGI vs SORE) so Morning=Session1, Afternoon=Session2, Day2 AM=Session3...
    const sessionGroupBySessionId = new Map<string, number>()
    const participantGroups = new Map<string, Map<string, number>>()
    for (const s of matchedSessions) {
      const pKey = (s.participantId || s.participantName || '').trim()
      if (!pKey) continue
      if (sessionGrouping === 'single_session') {
        sessionGroupBySessionId.set(s.id, 1)
        continue
      }
      const dateDay = s.createdAt.toISOString().slice(0, 10)
      const groupKey = `${dateDay}_${s.sessionTime || 'PAGI'}`
      let gMap = participantGroups.get(pKey)
      if (!gMap) {
        gMap = new Map()
        participantGroups.set(pKey, gMap)
      }
      if (!gMap.has(groupKey)) {
        gMap.set(groupKey, gMap.size + 1)
      }
      sessionGroupBySessionId.set(s.id, gMap.get(groupKey)!)
    }

    const distinctRates = Array.from(
      new Set(matchedSessions.map((s) => rateMap.get(s.id)?.nominalHz ?? 1000)),
    ).sort((a, b) => b - a)

    const rateWarningsCount = matchedSessions.filter((s) => {
      const r = rateMap.get(s.id)
      if (!r || r.measuredHz === null) return false
      return r.measuredHz < r.nominalHz * 0.9 || r.measuredHz > r.nominalHz * 1.1
    }).length

    // PhysioNet readiness checklist items
    const checklist = [
      {
        id: 'wfdb_format',
        status: matchedSessions.length > 0 ? 'pass' : 'blocker',
        label: 'WFDB Format 16 (.hea/.dat) + RECORDS + SHA256SUMS.txt',
      },
      {
        id: 'deidentification',
        status: deidentify ? 'pass' : 'warn',
        label: deidentify
          ? 'De-identification enabled (coded P01..PN, names & timestamps stripped)'
          : 'De-identification disabled (verify IDs contain no PII before PhysioNet upload)',
      },
      {
        id: 'uniform_rate',
        status: distinctRates.length === 1 && distinctRates[0] === 1000 ? 'pass' : 'warn',
        label:
          distinctRates.length === 1
            ? `Uniform sampling rate (${distinctRates[0]} Hz)`
            : `Mixed sampling rates (${distinctRates.join(' / ')} Hz) — PhysioNet prefers one firmware rate`,
      },
      {
        id: 'license',
        status: license !== 'PLACEHOLDER' ? 'pass' : 'blocker',
        label:
          license !== 'PLACEHOLDER'
            ? `License selected (${license}) — matches readme.txt & LICENSE.txt`
            : 'License not selected yet (required before PhysioNet submission)',
      },
      {
        id: 'ethics',
        status: ethicsApproval.length > 0 ? 'pass' : 'warn',
        label:
          ethicsApproval.length > 0
            ? 'Ethics approval recorded in readme.txt'
            : 'Ethics approval number/date left blank (required before public PhysioNet release)',
      },
      {
        id: 'contact',
        status: author && contactEmail ? 'pass' : 'warn',
        label:
          author && contactEmail
            ? 'Corresponding author & email populated'
            : 'Author / contact email incomplete in readme.txt',
      },
    ]

    if (isPreview) {
      const totalActionSamples = matchedSessions.reduce(
        (acc, s) => acc + (rateMap.get(s.id)?.actionSamples ?? 0),
        0,
      )
      const totalRestSamples = includeRest
        ? matchedSessions.reduce((acc, s) => acc + (rateMap.get(s.id)?.restSamples ?? 0), 0)
        : 0
      const estTrials = matchedSessions.reduce((acc, s) => {
        const reps = s.config?.repetitionCount ?? 10
        return acc + reps * (includeRest ? 2 : 1)
      }, 0)

      return NextResponse.json({
        ok: true,
        preview: true,
        participantCount: participantKeys.length,
        sessionCount: matchedSessions.length,
        excludedEmptyCount: excludedEmpty.length,
        excludedRateCount: excludedForRate.length,
        samplingRatesHz: distinctRates,
        rateWarningsCount,
        estimatedTrials: estTrials,
        estimatedSamples: totalActionSamples + totalRestSamples,
        participantMapping: participantKeys.map((origKey) => ({
          originalKey: origKey,
          exportedCode: participantCodeMap.get(origKey)!,
          sessions: matchedSessions.filter(
            (s) => (s.participantId || s.participantName || '').trim() === origKey,
          ).length,
        })),
        checklist,
      })
    }

    if (matchedSessions.length === 0) {
      return NextResponse.json(
        { error: 'No matching sessions with EMG records found for the selected filters.' },
        { status: 400 },
      )
    }

    // ── Build Full PhysioNet / GRABMyo WFDB ZIP Archive ──────────────────────
    const zip = new ZipArchiveBuilder()
    const records: string[] = []
    const trialCounters = new Map<string, number>() // `${sessionNum}_${pCode}_${gNum}` -> count
    const sessionGroupsUsed = new Set<number>()
    let totalTrials = 0
    let totalSamples = 0
    let totalClippedSamples = 0

    const qualityEntries: Array<{
      participantCode: string
      sessionNumber: number
      gestureNumber: number
      gestureName: string
      nominalSampleRateHz: number
      measuredSampleRateHz: number | null
      rateOk: boolean
      trialsWritten: number
      samplesWritten: number
      gapSplits: number
      droppedShortTrials: number
      clippedSamples: number
    }> = []

    // Build subject-info metadata per de-identified participant
    const subjectMap = new Map<string, SubjectInfoRow>()
    for (const s of matchedSessions) {
      const pKey = (s.participantId || s.participantName || '').trim()
      const pCode = participantCodeMap.get(pKey)
      if (!pCode || subjectMap.has(pCode)) continue
      subjectMap.set(pCode, {
        sl: subjectMap.size + 1,
        code: pCode,
        age: s.age,
        sex: normalizeSexCode(s.gender),
        dominantHand: normalizeHandCode(s.dominantHand),
        condition: s.condition || '',
      })
    }

    // Process one session at a time so peak memory stays modest
    for (const s of matchedSessions) {
      const pKey = (s.participantId || s.participantName || '').trim()
      const pCode = participantCodeMap.get(pKey)
      if (!pCode) continue

      const sessionNum = sessionGroupBySessionId.get(s.id) ?? 1
      sessionGroupsUsed.add(sessionNum)

      const rate = rateMap.get(s.id)
      const fs = rate?.nominalHz ?? 1000
      const gestureNum = gestureNumById.get(s.gestureId) ?? 1

      const rawRows = await prisma.emgRecord.findMany({
        where: { sessionId: s.id },
        orderBy: [{ sampleIndex: 'asc' }, { id: 'asc' }],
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

      const wfdbRows: WfdbSampleRow[] = rawRows.map((r) => ({
        sampleIndex: r.sampleIndex,
        elapsedMs: r.elapsedMs,
        phase: r.phase as 'PREPARATION' | 'ACTION' | 'REST',
        isTransition: r.isTransition,
        r1: r.r1,
        r2: r.r2,
        r3: r.r3,
        r4: r.r4,
        r5: r.r5,
        r6: r.r6,
        p1: r.p1,
        p2: r.p2,
        p3: r.p3,
        p4: r.p4,
        p5: r.p5,
        p6: r.p6,
      }))

      const { trials, droppedShortTrials, gapSplits } = splitIntoTrials(wfdbRows, {
        includeRest,
        dropTransitions,
        minTrialSamples,
      })

      let sessionTrialsWritten = 0
      let sessionSamplesWritten = 0
      let sessionClipped = 0

      for (const tr of trials) {
        const gNum = tr.phase === 'REST' ? restNumber : gestureNum
        const gLabel = tr.phase === 'REST' ? 'Rest' : s.gesture.name
        const counterKey = `${sessionNum}_${pCode}_${gNum}`
        const trialNum = (trialCounters.get(counterKey) ?? 0) + 1
        trialCounters.set(counterKey, trialNum)

        const folder = `Session${sessionNum}/session${sessionNum}_participant${pCode}`
        const recName = `session${sessionNum}_participant${pCode}_gesture${gNum}_trial${trialNum}`
        const recordPathNoExt = `${folder}/${recName}`

        const wfdb = buildWfdbRecord({
          recordName: recName,
          fs,
          rows: tr.rows,
          channelNames: CHANNEL_NAMES,
          units: 'counts',
          adcResolution: 12,
          comments: [
            `participant ${pCode}`,
            `session ${sessionNum}`,
            `gesture ${gNum} ${gLabel}`,
            `trial ${trialNum}`,
            ...(rate?.transport ? [`transport ${rate.transport}`] : []),
          ],
        })

        zip.addFile(`${recordPathNoExt}.hea`, wfdb.hea, true)
        zip.addFile(`${recordPathNoExt}.dat`, wfdb.dat, true)

        records.push(recordPathNoExt)
        sessionTrialsWritten += 1
        sessionSamplesWritten += wfdb.numSamples
        sessionClipped += wfdb.clippedSamples
        totalTrials += 1
        totalSamples += wfdb.numSamples
        totalClippedSamples += wfdb.clippedSamples
      }

      // Optional de-identified working CSV copy (semg-pp-ml compatible, no names/timestamps)
      if (includeCsvCopy && wfdbRows.length > 0) {
        const csvLines = [
          'sample_index,elapsed_ms,phase,is_transition,gesture,participant_id,session_id,raw_ch1,raw_ch2,raw_ch3,raw_ch4,raw_ch5,raw_ch6,proc_ch1,proc_ch2,proc_ch3,proc_ch4,proc_ch5,proc_ch6',
        ]
        for (const r of wfdbRows) {
          const gStr = r.phase === 'ACTION' ? `P${gestureNum}` : ''
          csvLines.push(
            `${r.sampleIndex},${r.elapsedMs},${r.phase},${r.isTransition ? 1 : 0},${gStr},${pCode},S${sessionNum},${r.r1},${r.r2},${r.r3},${r.r4},${r.r5},${r.r6},${r.p1},${r.p2},${r.p3},${r.p4},${r.p5},${r.p6}`,
          )
        }
        zip.addFile(
          `csv/Session${sessionNum}/session${sessionNum}_participant${pCode}_gesture${gestureNum}_${s.id.slice(-6)}.csv`,
          csvLines.join('\n') + '\n',
          true,
        )
      }

      const rateOk =
        rate?.measuredHz != null &&
        rate.measuredHz >= fs * 0.9 &&
        rate.measuredHz <= fs * 1.1

      qualityEntries.push({
        participantCode: pCode,
        sessionNumber: sessionNum,
        gestureNumber: gestureNum,
        gestureName: s.gesture.name,
        nominalSampleRateHz: fs,
        measuredSampleRateHz: rate?.measuredHz ?? null,
        rateOk,
        trialsWritten: sessionTrialsWritten,
        samplesWritten: sessionSamplesWritten,
        gapSplits,
        droppedShortTrials,
        clippedSamples: sessionClipped,
      })
    }

    if (records.length === 0) {
      return NextResponse.json(
        { error: 'No continuous ACTION/REST trials met the minimum trial length.' },
        { status: 400 },
      )
    }

    records.sort()
    zip.addFile('RECORDS', records.join('\n') + '\n', true)
    zip.addFile('subject-info.csv', buildSubjectInfoCsv(Array.from(subjectMap.values())), true)
    zip.addFile('MotionSequence.txt', buildMotionSequenceTxt(gestureList, restNumber), true)
    zip.addFile('gestures.csv', buildGesturesCsv(gestureList, restNumber), true)

    const lic = buildLicenseTxt(license)
    zip.addFile('LICENSE.txt', lic.text, true)
    zip.addFile(
      'readme.txt',
      buildReadmeTxt({
        title,
        version,
        licenseLabel: lic.label,
        author,
        institution,
        contactEmail,
        ethicsApproval,
        participantCount: subjectMap.size,
        sessionCount: sessionGroupsUsed.size,
        trialCount: totalTrials,
        sampleCount: totalSamples,
        samplingRatesHz: distinctRates,
        restNumber,
        includeRest,
        deidentified: deidentify,
      }),
      true,
    )

    zip.addFile(
      'CONVERSION.json',
      JSON.stringify(
        {
          exporter: 'semg-acquisition PhysioNet WFDB Exporter',
          exporter_version: EXPORTER_VERSION,
          reference_layout: 'GRABMyo v1.1.0 (https://physionet.org/content/grabmyo/1.1.0/)',
          dataset_title: title,
          dataset_version: version,
          created_utc: new Date().toISOString(),
          format: 'WFDB Format 16 (.hea/.dat)',
          channels: Array.from(CHANNEL_NAMES),
          signal_units: 'counts',
          adc: '12-bit, 0..4095',
          sampling_rates_hz: distinctRates,
          options: {
            rateFilter,
            onlyCompleted,
            includeRest,
            dropTransitions,
            deidentify,
            sessionGrouping,
            includeCsvCopy,
            minTrialSamples,
          },
          summary: {
            participants: subjectMap.size,
            session_groups: sessionGroupsUsed.size,
            records: records.length,
            trials: totalTrials,
            samples: totalSamples,
            clipped_samples: totalClippedSamples,
            excluded_empty_sessions: excludedEmpty.length,
            excluded_rate_sessions: excludedForRate.length,
          },
        },
        null,
        2,
      ) + '\n',
      true,
    )

    zip.addFile(
      'QUALITY_REPORT.json',
      JSON.stringify(
        {
          generated_utc: new Date().toISOString(),
          rate_anomalies_count: qualityEntries.filter((e) => !e.rateOk).length,
          total_gap_splits: qualityEntries.reduce((a, b) => a + b.gapSplits, 0),
          total_clipped_samples: totalClippedSamples,
          sessions: qualityEntries,
        },
        null,
        2,
      ) + '\n',
      true,
    )

    zip.addFile('physionet_load_example.py', buildPythonLoaderExample(), true)
    zip.addSha256Sums('SHA256SUMS.txt')

    const zipBuffer = zip.finalize()
    const stamp = new Date().toISOString().slice(0, 10)
    const safeVer = version.replace(/[^A-Za-z0-9._-]/g, '_') || '1.0.0'
    const filename = `semg_physionet_wfdb_v${safeVer}_${stamp}.zip`

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(zipBuffer.length),
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    console.error('PhysioNet dataset export error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to export PhysioNet dataset' },
      { status: 500 },
    )
  }
}
