import { NextRequest, NextResponse } from 'next/server'
import { setParticipantLiveState, type ParticipantLiveState } from '@/app/lib/active-session'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  try {
    const body = (await req.json()) as Partial<ParticipantLiveState>
    setParticipantLiveState({
      sessionId: id,
      screenState: body.screenState ?? 'waiting',
      phase: body.phase ?? null,
      repetition: Number(body.repetition ?? 1),
      totalRepetitions: Number(body.totalRepetitions ?? 1),
      timeRemainingSec: Number(body.timeRemainingSec ?? 0),
      phaseDurationSec: Number(body.phaseDurationSec ?? 0),
      countdownValue: body.countdownValue ?? null,
      countdownKind: body.countdownKind ?? null,
      videoPlaying: Boolean(body.videoPlaying),
      signalAlert: body.signalAlert ?? null,
    })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }
}
