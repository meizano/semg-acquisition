import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import { evaluateRecordedActionQuality, type SignalAlertType } from '@/app/lib/signal-quality'

export const dynamic = 'force-dynamic'

interface SummaryRow {
  total: number
  idx_min: number | null
  idx_max: number | null
  ms_min: number | null
  ms_max: number | null
  prep_count: number
  action_count: number
  rest_count: number
  transition_count: number
  r1_min: number | null; r1_avg: number | null; r1_max: number | null
  r2_min: number | null; r2_avg: number | null; r2_max: number | null
  r3_min: number | null; r3_avg: number | null; r3_max: number | null
  r4_min: number | null; r4_avg: number | null; r4_max: number | null
  r5_min: number | null; r5_avg: number | null; r5_max: number | null
  r6_min: number | null; r6_avg: number | null; r6_max: number | null
  p1_avg: number | null; p1_max: number | null
  p2_avg: number | null; p2_max: number | null
  p3_avg: number | null; p3_max: number | null
  p4_avg: number | null; p4_max: number | null
  p5_avg: number | null; p5_max: number | null
  p6_avg: number | null; p6_max: number | null
}

interface PhaseSegmentRow {
  phase: 'PREPARATION' | 'ACTION' | 'REST'
  start_ms: number
  end_ms: number
  sample_count: number
  avg_rms: number | null
  clipped_count: number
  flat_count: number
}

interface BucketRow {
  t_ms: number
  phase: 'PREPARATION' | 'ACTION' | 'REST'
  has_transition: boolean
  r1_min: number; r1_avg: number; r1_max: number
  r2_min: number; r2_avg: number; r2_max: number
  r3_min: number; r3_avg: number; r3_max: number
  r4_min: number; r4_avg: number; r4_max: number
  r5_min: number; r5_avg: number; r5_max: number
  r6_min: number; r6_avg: number; r6_max: number
  p1_min: number; p1_avg: number; p1_max: number
  p2_min: number; p2_avg: number; p2_max: number
  p3_min: number; p3_avg: number; p3_max: number
  p4_min: number; p4_avg: number; p4_max: number
  p5_min: number; p5_avg: number; p5_max: number
  p6_min: number; p6_avg: number; p6_max: number
}

interface RawPointRow {
  elapsedMs: number
  phase: 'PREPARATION' | 'ACTION' | 'REST'
  isTransition: boolean
  r1: number; r2: number; r3: number; r4: number; r5: number; r6: number
  p1: number; p2: number; p3: number; p4: number; p5: number; p6: number
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: sessionId } = await params
  const url = new URL(req.url)
  const startMsParam = url.searchParams.get('startMs')
  const endMsParam = url.searchParams.get('endMs')
  const maxPointsRaw = Number(url.searchParams.get('maxPoints')) || 1200
  const maxPoints = Math.max(200, Math.min(3000, Math.floor(maxPointsRaw)))

  try {
    const [session, summaryRows, segmentRows] = await Promise.all([
      prisma.session.findUnique({
        where: { id: sessionId },
        select: {
          id: true,
          status: true,
          participantId: true,
          participantName: true,
          startedAt: true,
          completedAt: true,
          createdAt: true,
          gesture: { select: { name: true, label: true, orderIndex: true } },
          config: {
            select: {
              preparationDuration: true,
              actionDuration: true,
              restDuration: true,
              repetitionCount: true,
            },
          },
        },
      }),
      prisma.$queryRaw<SummaryRow[]>`
        SELECT
          COUNT(*)::int AS total,
          MIN("sampleIndex")::int AS idx_min,
          MAX("sampleIndex")::int AS idx_max,
          MIN("elapsedMs")::int AS ms_min,
          MAX("elapsedMs")::int AS ms_max,
          COUNT(*) FILTER (WHERE phase = 'PREPARATION')::int AS prep_count,
          COUNT(*) FILTER (WHERE phase = 'ACTION')::int AS action_count,
          COUNT(*) FILTER (WHERE phase = 'REST')::int AS rest_count,
          COUNT(*) FILTER (WHERE "isTransition")::int AS transition_count,
          MIN(r1)::double precision AS r1_min, AVG(r1)::double precision AS r1_avg, MAX(r1)::double precision AS r1_max,
          MIN(r2)::double precision AS r2_min, AVG(r2)::double precision AS r2_avg, MAX(r2)::double precision AS r2_max,
          MIN(r3)::double precision AS r3_min, AVG(r3)::double precision AS r3_avg, MAX(r3)::double precision AS r3_max,
          MIN(r4)::double precision AS r4_min, AVG(r4)::double precision AS r4_avg, MAX(r4)::double precision AS r4_max,
          MIN(r5)::double precision AS r5_min, AVG(r5)::double precision AS r5_avg, MAX(r5)::double precision AS r5_max,
          MIN(r6)::double precision AS r6_min, AVG(r6)::double precision AS r6_avg, MAX(r6)::double precision AS r6_max,
          AVG(p1)::double precision AS p1_avg, MAX(p1)::double precision AS p1_max,
          AVG(p2)::double precision AS p2_avg, MAX(p2)::double precision AS p2_max,
          AVG(p3)::double precision AS p3_avg, MAX(p3)::double precision AS p3_max,
          AVG(p4)::double precision AS p4_avg, MAX(p4)::double precision AS p4_max,
          AVG(p5)::double precision AS p5_avg, MAX(p5)::double precision AS p5_max,
          AVG(p6)::double precision AS p6_avg, MAX(p6)::double precision AS p6_max
        FROM "EmgRecord"
        WHERE "sessionId" = ${sessionId}
      `,
      prisma.$queryRaw<PhaseSegmentRow[]>`
        WITH ordered AS (
          SELECT
            "sampleIndex",
            "elapsedMs",
            phase,
            SQRT(GREATEST(0.0, p1, p2, p3, p4, p5, p6)) AS peak_rms,
            (
              r1 >= 4090 OR (r1 > 0 AND r1 <= 5) OR
              r2 >= 4090 OR (r2 > 0 AND r2 <= 5) OR
              r3 >= 4090 OR (r3 > 0 AND r3 <= 5) OR
              r4 >= 4090 OR (r4 > 0 AND r4 <= 5) OR
              r5 >= 4090 OR (r5 > 0 AND r5 <= 5) OR
              r6 >= 4090 OR (r6 > 0 AND r6 <= 5)
            ) AS is_clipped,
            (GREATEST(p1, p2, p3, p4, p5, p6) < 4.0) AS is_flat,
            CASE WHEN LAG(phase) OVER (ORDER BY "sampleIndex") IS DISTINCT FROM phase THEN 1 ELSE 0 END AS is_new
          FROM "EmgRecord"
          WHERE "sessionId" = ${sessionId}
        ),
        grouped AS (
          SELECT
            "elapsedMs",
            phase,
            peak_rms,
            is_clipped,
            is_flat,
            SUM(is_new) OVER (ORDER BY "sampleIndex") AS grp
          FROM ordered
        )
        SELECT
          phase,
          MIN("elapsedMs")::int AS start_ms,
          MAX("elapsedMs")::int AS end_ms,
          COUNT(*)::int AS sample_count,
          AVG(peak_rms)::double precision AS avg_rms,
          COUNT(*) FILTER (WHERE is_clipped)::int AS clipped_count,
          COUNT(*) FILTER (WHERE is_flat)::int AS flat_count
        FROM grouped
        GROUP BY grp, phase
        ORDER BY start_ms ASC
      `,
    ])

    if (!session) {
      return NextResponse.json({ error: `Sesi ${sessionId} tidak ditemukan` }, { status: 404 })
    }

    const s = summaryRows[0]
    const totalSamples = s?.total ?? 0
    const msMin = s?.ms_min ?? 0
    const msMax = s?.ms_max ?? 0
    const durationMs = Math.max(0, msMax - msMin)
    const idxMin = s?.idx_min ?? 0
    const idxMax = s?.idx_max ?? 0
    const missingSamples = totalSamples > 0 ? Math.max(0, idxMax - idxMin + 1 - totalSamples) : 0
    const estimatedRateHz = durationMs > 0 ? Math.round((totalSamples / (durationMs / 1000)) * 10) / 10 : 0

    const channelSummary = [1, 2, 3, 4, 5, 6].map((ch) => {
      const rMin = s?.[`r${ch}_min` as keyof SummaryRow] as number | null
      const rAvg = s?.[`r${ch}_avg` as keyof SummaryRow] as number | null
      const rMax = s?.[`r${ch}_max` as keyof SummaryRow] as number | null
      const pAvg = s?.[`p${ch}_avg` as keyof SummaryRow] as number | null
      const pMax = s?.[`p${ch}_max` as keyof SummaryRow] as number | null
      return {
        ch,
        pin: `A${ch - 1}`,
        rawMin: rMin !== null && rMin !== undefined ? Math.round(rMin) : 0,
        rawMean: rAvg !== null && rAvg !== undefined ? Math.round(rAvg * 10) / 10 : 0,
        rawMax: rMax !== null && rMax !== undefined ? Math.round(rMax) : 0,
        procMean: pAvg !== null && pAvg !== undefined ? Math.round(pAvg * 10) / 10 : 0,
        procMax: pMax !== null && pMax !== undefined ? Math.round(pMax * 10) / 10 : 0,
      }
    })

    if (totalSamples === 0) {
      return NextResponse.json({
        session,
        summary: {
          totalSamples: 0,
          missingSamples: 0,
          msMin: 0,
          msMax: 0,
          durationMs: 0,
          estimatedRateHz: 0,
          phaseCounts: { PREPARATION: 0, ACTION: 0, REST: 0, transition: 0 },
          channelSummary,
        },
        phaseSegments: [],
        window: { startMs: 0, endMs: 0, totalInWindow: 0, resolution: 'full' as const, pointCount: 0 },
        points: [],
      })
    }

    const isFullWindow = startMsParam === null && endMsParam === null
    const winStart = startMsParam !== null ? Math.max(msMin, Math.floor(Number(startMsParam))) : msMin
    const winEnd = endMsParam !== null ? Math.min(msMax, Math.ceil(Number(endMsParam))) : msMax
    const effectiveEnd = Math.max(winStart, winEnd)

    // Skip redundant count query when viewing the full session
    let totalInWindow = totalSamples
    if (!isFullWindow) {
      const countRows = await prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(*)::int AS n
        FROM "EmgRecord"
        WHERE "sessionId" = ${sessionId}
          AND "elapsedMs" >= ${winStart}
          AND "elapsedMs" <= ${effectiveEnd}
      `
      totalInWindow = countRows[0]?.n ?? 0
    }

    let points: Array<{
      tMs: number
      phase: 'PREPARATION' | 'ACTION' | 'REST'
      isTransition: boolean
      rMin: number[]
      rAvg: number[]
      rMax: number[]
      pMin: number[]
      pAvg: number[]
      pMax: number[]
    }> = []

    let resolution: 'full' | 'bucketed' = 'full'

    if (totalInWindow <= maxPoints) {
      resolution = 'full'
      const rows = await prisma.$queryRaw<RawPointRow[]>`
        SELECT
          "elapsedMs",
          phase,
          "isTransition",
          r1, r2, r3, r4, r5, r6,
          p1, p2, p3, p4, p5, p6
        FROM "EmgRecord"
        WHERE "sessionId" = ${sessionId}
          AND "elapsedMs" >= ${winStart}
          AND "elapsedMs" <= ${effectiveEnd}
        ORDER BY "sampleIndex" ASC
      `
      points = rows.map((r) => {
        const rv = [r.r1, r.r2, r.r3, r.r4, r.r5, r.r6]
        const pv = [r.p1, r.p2, r.p3, r.p4, r.p5, r.p6]
        return {
          tMs: r.elapsedMs,
          phase: r.phase,
          isTransition: r.isTransition,
          rMin: rv,
          rAvg: rv,
          rMax: rv,
          pMin: pv,
          pAvg: pv,
          pMax: pv,
        }
      })
    } else {
      resolution = 'bucketed'
      const span = Math.max(1, effectiveEnd - winStart)
      const buckets = await prisma.$queryRaw<BucketRow[]>`
        SELECT
          AVG("elapsedMs")::int AS t_ms,
          (ARRAY_AGG(phase ORDER BY "sampleIndex"))[1] AS phase,
          BOOL_OR("isTransition") AS has_transition,
          MIN(r1)::double precision AS r1_min, AVG(r1)::double precision AS r1_avg, MAX(r1)::double precision AS r1_max,
          MIN(r2)::double precision AS r2_min, AVG(r2)::double precision AS r2_avg, MAX(r2)::double precision AS r2_max,
          MIN(r3)::double precision AS r3_min, AVG(r3)::double precision AS r3_avg, MAX(r3)::double precision AS r3_max,
          MIN(r4)::double precision AS r4_min, AVG(r4)::double precision AS r4_avg, MAX(r4)::double precision AS r4_max,
          MIN(r5)::double precision AS r5_min, AVG(r5)::double precision AS r5_avg, MAX(r5)::double precision AS r5_max,
          MIN(r6)::double precision AS r6_min, AVG(r6)::double precision AS r6_avg, MAX(r6)::double precision AS r6_max,
          MIN(p1)::double precision AS p1_min, AVG(p1)::double precision AS p1_avg, MAX(p1)::double precision AS p1_max,
          MIN(p2)::double precision AS p2_min, AVG(p2)::double precision AS p2_avg, MAX(p2)::double precision AS p2_max,
          MIN(p3)::double precision AS p3_min, AVG(p3)::double precision AS p3_avg, MAX(p3)::double precision AS p3_max,
          MIN(p4)::double precision AS p4_min, AVG(p4)::double precision AS p4_avg, MAX(p4)::double precision AS p4_max,
          MIN(p5)::double precision AS p5_min, AVG(p5)::double precision AS p5_avg, MAX(p5)::double precision AS p5_max,
          MIN(p6)::double precision AS p6_min, AVG(p6)::double precision AS p6_avg, MAX(p6)::double precision AS p6_max
        FROM "EmgRecord"
        WHERE "sessionId" = ${sessionId}
          AND "elapsedMs" >= ${winStart}
          AND "elapsedMs" <= ${effectiveEnd}
        GROUP BY FLOOR((("elapsedMs" - ${winStart})::double precision / ${span}::double precision) * ${maxPoints})
        ORDER BY t_ms ASC
      `
      const r1d = (v: number) => Math.round(v * 10) / 10
      points = buckets.map((b) => ({
        tMs: b.t_ms,
        phase: b.phase,
        isTransition: !!b.has_transition,
        rMin: [Math.round(b.r1_min), Math.round(b.r2_min), Math.round(b.r3_min), Math.round(b.r4_min), Math.round(b.r5_min), Math.round(b.r6_min)],
        rAvg: [r1d(b.r1_avg), r1d(b.r2_avg), r1d(b.r3_avg), r1d(b.r4_avg), r1d(b.r5_avg), r1d(b.r6_avg)],
        rMax: [Math.round(b.r1_max), Math.round(b.r2_max), Math.round(b.r3_max), Math.round(b.r4_max), Math.round(b.r5_max), Math.round(b.r6_max)],
        pMin: [r1d(b.p1_min), r1d(b.p2_min), r1d(b.p3_min), r1d(b.p4_min), r1d(b.p5_min), r1d(b.p6_min)],
        pAvg: [r1d(b.p1_avg), r1d(b.p2_avg), r1d(b.p3_avg), r1d(b.p4_avg), r1d(b.p5_avg), r1d(b.p6_avg)],
        pMax: [r1d(b.p1_max), r1d(b.p2_max), r1d(b.p3_max), r1d(b.p4_max), r1d(b.p5_max), r1d(b.p6_max)],
      }))
    }

    // Compute session REST baseline RMS (sample-weighted across REST segments, fallback PREPARATION)
    const restSegs = segmentRows.filter((seg) => seg.phase === 'REST' && seg.sample_count >= 50 && seg.avg_rms !== null)
    const prepSegs = segmentRows.filter((seg) => seg.phase === 'PREPARATION' && seg.sample_count >= 50 && seg.avg_rms !== null)
    const baselinePool = restSegs.length > 0 ? restSegs : prepSegs
    const baselineWeight = baselinePool.reduce((acc, seg) => acc + seg.sample_count, 0)
    const restBaselineRms =
      baselineWeight > 0
        ? Math.round(
            (baselinePool.reduce((acc, seg) => acc + (seg.avg_rms ?? 0) * seg.sample_count, 0) / baselineWeight) * 10
          ) / 10
        : null

    const annotatedSegments = segmentRows.map((seg) => {
      const avgRms = seg.avg_rms !== null ? Math.round(seg.avg_rms * 10) / 10 : null
      const clippedPct = seg.sample_count > 0 ? Math.round((seg.clipped_count / seg.sample_count) * 1000) / 10 : 0
      const flatPct = seg.sample_count > 0 ? Math.round((seg.flat_count / seg.sample_count) * 1000) / 10 : 0
      let warning: SignalAlertType = 'NONE'
      let ratio: number | null = null
      if (seg.phase === 'ACTION' && seg.end_ms - seg.start_ms >= 250) {
        const evalRes = evaluateRecordedActionQuality({
          actionSamples: seg.sample_count,
          actionAvgRms: avgRms,
          restAvgRms: restBaselineRms,
          clippedPct,
          flatPct,
        })
        warning = evalRes.warning
        ratio = evalRes.ratio
      }
      return {
        phase: seg.phase,
        startMs: seg.start_ms,
        endMs: seg.end_ms,
        sampleCount: seg.sample_count,
        avgRms,
        clippedPct,
        warning,
        ratio,
      }
    })

    const flaggedActionSegments = annotatedSegments.filter(
      (seg) => seg.phase === 'ACTION' && seg.warning !== 'NONE'
    ).length

    return NextResponse.json({
      session,
      summary: {
        totalSamples,
        missingSamples,
        msMin,
        msMax,
        durationMs,
        estimatedRateHz,
        restBaselineRms,
        flaggedActionSegments,
        phaseCounts: {
          PREPARATION: s.prep_count,
          ACTION: s.action_count,
          REST: s.rest_count,
          transition: s.transition_count,
        },
        channelSummary,
      },
      phaseSegments: annotatedSegments,
      window: {
        startMs: winStart,
        endMs: effectiveEnd,
        totalInWindow,
        resolution,
        pointCount: points.length,
      },
      points,
    })
  } catch (err) {
    console.error('Error loading full session signal:', err)
    return NextResponse.json(
      { error: 'Gagal memuat sinyal lengkap sesi', details: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    )
  }
}
