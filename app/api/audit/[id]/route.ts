import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/app/lib/prisma'
import { formatGender, formatDominantHand } from '@/app/lib/export'
import { evaluateRecordedActionQuality, type SignalAlertType } from '@/app/lib/signal-quality'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: queryId } = await params

  try {
    // 1. Find sessions matching participantId, participantName, or direct sessionId
    // (metadata only — ACTION sample counts are aggregated directly in PostgreSQL below)
    let sessions = await prisma.session.findMany({
      where: {
        OR: [
          { participantId: queryId },
          { participantName: queryId },
          { id: queryId },
        ],
      },
      include: {
        gesture: true,
        config: true,
      },
      orderBy: { createdAt: 'desc' },
    })

    // If searched by sessionId, also include related sessions for this participant within 24h
    if (sessions.length > 0 && sessions[0].id === queryId) {
      const primary = sessions[0]
      const related = await prisma.session.findMany({
        where: {
          ...(primary.participantId
            ? { participantId: primary.participantId }
            : primary.participantName
            ? { participantName: primary.participantName }
            : { id: primary.id }),
          createdAt: {
            gte: new Date(primary.createdAt.getTime() - 24 * 60 * 60 * 1000),
            lte: new Date(primary.createdAt.getTime() + 24 * 60 * 60 * 1000),
          },
        },
        include: {
          gesture: true,
          config: true,
        },
        orderBy: { createdAt: 'desc' },
      })
      sessions = related
    }

    if (sessions.length === 0) {
      return NextResponse.json(
        { error: `Data sesi untuk partisipan / ID ${queryId} tidak ditemukan` },
        { status: 404 }
      )
    }

    // 2. Fetch all 12 gestures in strict orderIndex sequence
    const allGestures = await prisma.gesture.findMany({
      orderBy: { orderIndex: 'asc' },
    })

    // Pick best session per gesture first, then aggregate ONLY those sessions in SQL
    const selectedByGesture = new Map<string, (typeof sessions)[number]>()
    for (const g of allGestures) {
      const matching = sessions.filter((s) => s.gestureId === g.id)
      const best = matching.find((s) => s.status === 'completed') || matching[0] || null
      if (best) selectedByGesture.set(g.id, best)
    }

    const targetSessionIds = Array.from(new Set(Array.from(selectedByGesture.values()).map((s) => s.id)))
    const actionAggMap = new Map<
      string,
      {
        actualActionSamples: number
        activeSamples: number
        activeSecondsCovered: number
        actionAvgRms: number | null
        restAvgRms: number | null
        clippedActionSamples: number
        flatActionSamples: number
      }
    >()
    const rateAggMap = new Map<
      string,
      { totalSamples: number; minElapsedMs: number; maxElapsedMs: number; minIdx: number; maxIdx: number }
    >()
    const loggedRateMap = new Map<string, { expectedHz: number | null; transport: string | null }>()

    if (targetSessionIds.length > 0) {
      const [aggRows, rateRows, startEvents] = await Promise.all([
        prisma.$queryRaw<
          Array<{
            sessionId: string
            actualActionSamples: number
            activeSamples: number
            activeSecondsCovered: number
            actionAvgRms: number | null
            restAvgRms: number | null
            clippedActionSamples: number
            flatActionSamples: number
          }>
        >`
          SELECT
            "sessionId",
            COUNT(*) FILTER (WHERE phase = 'ACTION')::int AS "actualActionSamples",
            COUNT(*) FILTER (WHERE phase = 'ACTION' AND (p1 > 10 OR p2 > 10 OR p3 > 10 OR p4 > 10 OR p5 > 10 OR p6 > 10))::int AS "activeSamples",
            COUNT(DISTINCT FLOOR("elapsedMs" / 1000.0)) FILTER (WHERE phase = 'ACTION' AND (p1 > 10 OR p2 > 10 OR p3 > 10 OR p4 > 10 OR p5 > 10 OR p6 > 10))::int AS "activeSecondsCovered",
            AVG(SQRT(GREATEST(0.0, p1, p2, p3, p4, p5, p6))) FILTER (WHERE phase = 'ACTION')::double precision AS "actionAvgRms",
            AVG(SQRT(GREATEST(0.0, p1, p2, p3, p4, p5, p6))) FILTER (WHERE phase = 'REST')::double precision AS "restAvgRms",
            COUNT(*) FILTER (
              WHERE phase = 'ACTION' AND (
                r1 >= 4090 OR (r1 > 0 AND r1 <= 5) OR
                r2 >= 4090 OR (r2 > 0 AND r2 <= 5) OR
                r3 >= 4090 OR (r3 > 0 AND r3 <= 5) OR
                r4 >= 4090 OR (r4 > 0 AND r4 <= 5) OR
                r5 >= 4090 OR (r5 > 0 AND r5 <= 5) OR
                r6 >= 4090 OR (r6 > 0 AND r6 <= 5)
              )
            )::int AS "clippedActionSamples",
            COUNT(*) FILTER (
              WHERE phase = 'ACTION' AND GREATEST(p1, p2, p3, p4, p5, p6) < 4.0
            )::int AS "flatActionSamples"
          FROM "EmgRecord"
          WHERE "sessionId" = ANY(${targetSessionIds}::text[])
            AND phase IN ('ACTION', 'REST')
          GROUP BY "sessionId"
        `,
        prisma.$queryRaw<
          Array<{
            sessionId: string
            totalSamples: number
            minElapsedMs: number
            maxElapsedMs: number
            minIdx: number
            maxIdx: number
          }>
        >`
          SELECT
            "sessionId",
            COUNT(*)::int AS "totalSamples",
            COALESCE(MIN("elapsedMs"), 0)::int AS "minElapsedMs",
            COALESCE(MAX("elapsedMs"), 0)::int AS "maxElapsedMs",
            COALESCE(MIN("sampleIndex"), 0)::int AS "minIdx",
            COALESCE(MAX("sampleIndex"), 0)::int AS "maxIdx"
          FROM "EmgRecord"
          WHERE "sessionId" = ANY(${targetSessionIds}::text[])
          GROUP BY "sessionId"
        `,
        prisma.eventLog.findMany({
          where: {
            sessionId: { in: targetSessionIds },
            eventType: 'SESSION_START',
          },
          select: { sessionId: true, metadata: true },
        }),
      ])

      for (const r of aggRows) {
        actionAggMap.set(r.sessionId, {
          actualActionSamples: Number(r.actualActionSamples),
          activeSamples: Number(r.activeSamples),
          activeSecondsCovered: Number(r.activeSecondsCovered),
          actionAvgRms: r.actionAvgRms !== null ? Math.round(Number(r.actionAvgRms) * 10) / 10 : null,
          restAvgRms: r.restAvgRms !== null ? Math.round(Number(r.restAvgRms) * 10) / 10 : null,
          clippedActionSamples: Number(r.clippedActionSamples),
          flatActionSamples: Number(r.flatActionSamples),
        })
      }
      for (const r of rateRows) {
        rateAggMap.set(r.sessionId, {
          totalSamples: Number(r.totalSamples),
          minElapsedMs: Number(r.minElapsedMs),
          maxElapsedMs: Number(r.maxElapsedMs),
          minIdx: Number(r.minIdx),
          maxIdx: Number(r.maxIdx),
        })
      }
      for (const ev of startEvents) {
        const meta = (ev.metadata && typeof ev.metadata === 'object' ? ev.metadata : null) as Record<string, unknown> | null
        const exp = meta && typeof meta.expectedSampleRateHz === 'number' ? meta.expectedSampleRateHz : null
        const tr = meta && typeof meta.transport === 'string' ? meta.transport : null
        if (exp || tr) {
          loggedRateMap.set(ev.sessionId, { expectedHz: exp, transport: tr })
        }
      }
    }

    const primarySession = sessions[0]
    const participantInfo = {
      participantId: primarySession.participantId,
      participantName: primarySession.participantName || '-',
      age: primarySession.age,
      gender: formatGender(primarySession.gender),
      dominantHand: formatDominantHand(primarySession.dominantHand),
      condition: primarySession.condition,
      totalSessionsCount: sessions.length,
    }

    // 3. Map each gesture to its audit result
    const gestureAudits = allGestures.map((g) => {
      const session = selectedByGesture.get(g.id) ?? null

      if (!session) {
        return {
          gestureId: g.id,
          orderIndex: g.orderIndex,
          gestureName: g.name,
          gestureLabel: g.label,
          status: 'NOT_RECORDED',
          sessionId: null,
          targetActionDurationSec: 0,
          nominalSampleRateHz: 1000,
          measuredSampleRateHz: null as number | null,
          rateOk: true,
          transport: null as string | null,
          targetSamples: 0,
          actualActionSamples: 0,
          activeSamples: 0,
          idleSamples: 0,
          completenessPct: 0,
          activeSecondsCovered: 0,
          rating: 'MISSING',
          ratingLabel: 'Belum Direkam',
          recommendation: 'Perlu Pengambilan Data',
          actionAvgRms: null as number | null,
          restAvgRms: null as number | null,
          actionRestRatio: null as number | null,
          clippedActionPct: 0,
          signalWarning: 'NONE' as SignalAlertType,
        }
      }

      const actionDuration = session.config?.actionDuration ?? 5
      const repetitionCount = session.config?.repetitionCount ?? 10
      const targetActionDurationSec = actionDuration * repetitionCount

      const rateInfo = rateAggMap.get(session.id)
      const loggedInfo = loggedRateMap.get(session.id)
      const spanMs = rateInfo ? Math.max(0, rateInfo.maxElapsedMs - rateInfo.minElapsedMs) : 0
      const measuredSampleRateHz =
        rateInfo && rateInfo.totalSamples > 10 && spanMs > 200
          ? Math.round((rateInfo.totalSamples / (spanMs / 1000)) * 10) / 10
          : null

      // Determine nominal target rate:
      // 1) Recorded device frequency in SESSION_START metadata (1000 Hz USB/Sim, 100 Hz BLE)
      // 2) Otherwise infer from actual EmgRecord density (legacy 200 Hz vs 1000 Hz vs 100 Hz BLE)
      //    Note: legacy 200 Hz recordings with serial drops can measure ~125-199 Hz, while BLE is ~100 Hz (<=115 Hz).
      // 3) Default to 1000 Hz for new/empty sessions (5s x 10 reps = 50,000 samples)
      let nominalSampleRateHz = 1000
      if (loggedInfo?.expectedHz && loggedInfo.expectedHz > 0) {
        nominalSampleRateHz = loggedInfo.expectedHz
      } else if (measuredSampleRateHz !== null) {
        if (measuredSampleRateHz >= 600) nominalSampleRateHz = 1000
        else if (measuredSampleRateHz >= 120) nominalSampleRateHz = 200
        else nominalSampleRateHz = 100
      }

      const targetSamples = targetActionDurationSec * nominalSampleRateHz
      const rateOk =
        measuredSampleRateHz === null
          ? false
          : measuredSampleRateHz >= nominalSampleRateHz * 0.9 &&
            measuredSampleRateHz <= nominalSampleRateHz * 1.1

      const agg = actionAggMap.get(session.id)
      const actualActionSamples = agg?.actualActionSamples ?? 0
      const activeSamples = agg?.activeSamples ?? 0
      const idleSamples = actualActionSamples - activeSamples
      const activeSecondsCovered = agg?.activeSecondsCovered ?? 0
      const actionAvgRms = agg?.actionAvgRms ?? null
      const restAvgRms = agg?.restAvgRms ?? null
      const clippedActionPct =
        actualActionSamples > 0
          ? Math.round(((agg?.clippedActionSamples ?? 0) / actualActionSamples) * 1000) / 10
          : 0
      const flatActionPct =
        actualActionSamples > 0
          ? Math.round(((agg?.flatActionSamples ?? 0) / actualActionSamples) * 1000) / 10
          : 0
      const signalEval = evaluateRecordedActionQuality({
        actionSamples: actualActionSamples,
        actionAvgRms,
        restAvgRms,
        clippedPct: clippedActionPct,
        flatPct: flatActionPct,
      })

      // Completeness percentage (capped at 100%)
      const completenessPct =
        targetSamples > 0
          ? Math.min(100, Math.round((activeSamples / targetSamples) * 1000) / 10)
          : 0

      let rating: 'EXCELLENT' | 'GOOD' | 'NEEDS_RETAKE' = 'EXCELLENT'
      let ratingLabel = 'Data Siap'
      let recommendation = 'Sinyal Optimal & Lengkap'

      if (session.status !== 'completed' || completenessPct < 75) {
        rating = 'NEEDS_RETAKE'
        ratingLabel = 'Perlu Pengambilan Ulang'
        recommendation =
          actualActionSamples === 0
            ? 'Data ACTION tidak ditemukan (sensor/bridge tidak merekam)'
            : completenessPct < 50
            ? 'Sinyal sangat lemah atau flatline pada fase ACTION'
            : 'Kelengkapan sinyal di bawah 75%'
      } else if (completenessPct < 90) {
        rating = 'GOOD'
        ratingLabel = 'Cukup Baik'
        recommendation = 'Data dapat digunakan, namun sedikit berfluktuasi'
      }

      return {
        gestureId: g.id,
        orderIndex: g.orderIndex,
        gestureName: g.name,
        gestureLabel: g.label,
        status: session.status,
        sessionId: session.id,
        targetActionDurationSec,
        nominalSampleRateHz,
        measuredSampleRateHz,
        rateOk,
        transport: loggedInfo?.transport ?? null,
        targetSamples,
        actualActionSamples,
        activeSamples,
        idleSamples,
        completenessPct,
        activeSecondsCovered,
        rating,
        ratingLabel,
        recommendation,
        actionAvgRms,
        restAvgRms,
        actionRestRatio: signalEval.ratio,
        clippedActionPct,
        signalWarning: signalEval.warning,
      }
    })

    // 4. Global statistics
    const completedList = gestureAudits.filter(
      (g) => g.status === 'completed' && g.rating !== 'NEEDS_RETAKE'
    )
    const completedCount = completedList.length
    const totalGestures = allGestures.length
    const gestureProgressPct = Math.round((completedCount / totalGestures) * 100)

    const completedAudits = gestureAudits.filter((g) => g.sessionId !== null)
    const averageActionCompletenessPct =
      completedAudits.length > 0
        ? Math.round(
            (completedAudits.reduce((acc, curr) => acc + curr.completenessPct, 0) /
              completedAudits.length) *
              10
          ) / 10
        : 0

    // 5. Detect loss pattern
    const problematic = gestureAudits.filter(
      (g) => g.rating === 'NEEDS_RETAKE' || g.status === 'NOT_RECORDED'
    )

    let lossPatternType: 'DISTRIBUTED_NORMAL' | 'CONCENTRATED_LOSS' | 'INCOMPLETE_GESTURES'
    let lossPatternTitle: string
    let lossPatternDescription: string

    if (problematic.length === 0 && averageActionCompletenessPct >= 90) {
      lossPatternType = 'DISTRIBUTED_NORMAL'
      lossPatternTitle = 'Data Sinyal Sangat Baik & Data Siap'
      lossPatternDescription =
        'Seluruh 12 gesture terekam lengkap dengan rata-rata keaktifan sinyal tinggi. Fluktuasi mikro adalah jitter normal transmisi serial dan sangat layak digunakan untuk supervised learning.'
    } else if (problematic.length > 0 && problematic.length <= 3) {
      lossPatternType = 'CONCENTRATED_LOSS'
      const names = problematic.map((p) => `#${p.orderIndex} ${p.gestureName}`).join(', ')
      lossPatternTitle = `Kehilangan Data Terkonsentrasi pada ${problematic.length} Gesture`
      lossPatternDescription = `Anomali data terdeteksi khusus pada gesture: ${names}. Gesture lainnya terekam dengan baik. Sangat disarankan melakukan pengambilan ulang (retake) khusus untuk gesture yang bermasalah tersebut.`
    } else {
      lossPatternType = 'INCOMPLETE_GESTURES'
      lossPatternTitle = `${totalGestures - completedCount} Gesture Belum Lengkap`
      lossPatternDescription = `Sebagian besar gesture belum direkam atau mengalami gangguan sinyal. Harap selesaikan rangkaian sesi terlebih dahulu.`
    }

    return NextResponse.json({
      participant: participantInfo,
      summary: {
        totalGestures,
        completedCount,
        gestureProgressPct,
        averageActionCompletenessPct,
        lossPattern: {
          type: lossPatternType,
          title: lossPatternTitle,
          description: lossPatternDescription,
          problematicGestures: problematic.map((p) => ({
            orderIndex: p.orderIndex,
            gestureName: p.gestureName,
            completenessPct: p.completenessPct,
            sessionId: p.sessionId,
          })),
        },
      },
      gestures: gestureAudits,
    })
  } catch (error) {
    console.error('Audit calculation error:', error)
    return NextResponse.json(
      { error: 'Gagal melakukan audit kelengkapan data partisipan' },
      { status: 500 }
    )
  }
}
