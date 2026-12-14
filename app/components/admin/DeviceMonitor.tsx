'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  Cpu,
  Radio,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Activity,
  Gauge,
  ShieldAlert,
  Play,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import LiveSignalPlot, {
  EMG_CHANNEL_COLORS,
  type LiveTelemetry,
} from '@/app/components/emg/LiveSignalPlot'
import BridgeControlPanel from '@/app/components/admin/BridgeControlPanel'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import { useI18n } from '@/app/components/i18n/I18nProvider'

export default function DeviceMonitor() {
  const { t, locale } = useI18n()
  const [tel, setTel] = useState<LiveTelemetry | null>(null)
  const [channelsCollapsed, setChannelsCollapsed] = useState(false)

  const isStreaming = !!tel?.isStreaming
  const isOnline = !!tel?.bridgeOnline
  const activeCount = tel?.channelStats.filter((c) => c.active).length ?? 0
  const clippedCount = tel?.channelStats.filter((c) => c.clipped).length ?? 0

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest font-bold text-teal-400 mb-1">
            {t('device.eyebrow')}
          </p>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Cpu className="w-6 h-6 text-teal-400" />
            {t('device.title')}
          </h1>
          <p className="text-sm text-white/65 mt-1">
            {t('device.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            href="/admin/sessions/new"
            className="btn btn-primary text-xs py-2.5 px-4 font-bold flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            {t('device.startRecBtn')}
          </Link>
        </div>
      </div>

      {/* Agnostic Standalone Bridge Control (USB / Bluetooth / Simulator / Channels) */}
      <BridgeControlPanel />

      {/* Top Telemetry Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div
          className={`glass-card p-4 border ${
            isStreaming
              ? 'border-emerald-500/40 bg-emerald-500/5'
              : isOnline
              ? 'border-amber-500/40 bg-amber-500/5'
              : 'border-rose-500/40 bg-rose-500/5'
          }`}
        >
          <span className="text-[10px] uppercase tracking-wider font-bold text-white/60 block">
            {t('device.statusCard')}
          </span>
          <div className="mt-1.5 flex items-center gap-1.5 font-black text-sm">
            {isStreaming ? (
              <>
                <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
                <span className="text-emerald-300">{t('device.statusOnline')}</span>
              </>
            ) : isOnline ? (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <span className="text-amber-300">{t('device.statusNoStream')}</span>
              </>
            ) : (
              <>
                <XCircle className="w-4 h-4 text-rose-400" />
                <span className="text-rose-300">{t('device.statusOffline')}</span>
              </>
            )}
          </div>
          <p className="text-[11px] font-mono text-white/60 mt-1">
            {tel?.transport === 'ble'
              ? tel.port
              : tel?.transport === 'sim'
              ? 'SIM @ 1000 Hz'
              : `${tel?.port ?? '-'} @ ${tel?.baudrate ?? 2000000} baud`}
          </p>
        </div>

        <div className="glass-card p-4 border border-white/10">
          <span className="text-[10px] uppercase tracking-wider font-bold text-white/60 flex items-center gap-1">
            <span>{t('device.samplingRate')}</span>
            <HelpTooltip
              title={t('device.samplingRate')}
              text={t('tooltip.samplingRate')}
              doc="manual"
              section={4}
              size={12}
            />
          </span>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <Gauge className="w-4 h-4 text-cyan-400 self-center" />
            <span className="text-xl font-black font-mono text-white">
              {tel?.sampleRateHz !== null && tel?.sampleRateHz !== undefined
                ? `${tel.sampleRateHz.toFixed(1)}`
                : '0.0'}
            </span>
            <span className="text-xs font-bold text-white/50">Hz</span>
          </div>
          <p className="text-[11px] text-white/50 mt-1">
            {tel?.expectedSampleRateHz === 100
              ? 'BLE Target: 95 – 105 Hz'
              : t('device.samplingTarget')}
          </p>
        </div>

        <div className="glass-card p-4 border border-white/10">
          <span className="text-[10px] uppercase tracking-wider font-bold text-white/60 flex items-center gap-1">
            <span>{t('device.frameIntegrity')}</span>
            <HelpTooltip
              title={t('device.frameIntegrity')}
              text={t('tooltip.frameIntegrity')}
              doc="manual"
              section={4}
              size={12}
            />
          </span>
          <div className="mt-1.5 text-xl font-black font-mono text-white">
            {(tel?.framesOk ?? 0).toLocaleString(locale)}
          </div>
          <p className="text-[11px] font-mono mt-1">
            <span className={(tel?.crcErrors ?? 0) === 0 ? 'text-emerald-400' : 'text-rose-400 font-bold'}>
              CRC err: {tel?.crcErrors ?? 0}
            </span>
            <span className="text-white/30 mx-1.5">|</span>
            <span className={(tel?.droppedSamples ?? 0) === 0 ? 'text-emerald-400' : 'text-amber-400 font-bold'}>
              Drop: {tel?.droppedSamples ?? 0}
            </span>
          </p>
        </div>

        <div className="glass-card p-4 border border-white/10">
          <span className="text-[10px] uppercase tracking-wider font-bold text-white/60 flex items-center gap-1">
            <span>{t('device.channelContact')}</span>
            <HelpTooltip
              title={t('device.channelContact')}
              text={t('tooltip.channelContact')}
              doc="manual"
              section={1}
              size={12}
            />
          </span>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <Activity className="w-4 h-4 text-teal-400 self-center" />
            <span className="text-xl font-black font-mono text-white">{activeCount}</span>
            <span className="text-xs font-bold text-white/50">{t('device.activeOfSix')}</span>
          </div>
          <p className="text-[11px] mt-1">
            {clippedCount > 0 ? (
              <span className="text-rose-400 font-bold">{t('device.saturatedChannels', { count: clippedCount })}</span>
            ) : isStreaming ? (
              <span className="text-emerald-400">{t('device.noSaturation')}</span>
            ) : (
              <span className="text-white/40">{t('device.waitingData')}</span>
            )}
          </p>
        </div>

        <div className="glass-card p-4 border border-white/10">
          <span className="text-[10px] uppercase tracking-wider font-bold text-white/60 block">
            {t('device.activeSession')}
          </span>
          <div className="mt-1.5 text-sm font-mono font-black text-teal-300 truncate">
            {tel?.sessionId ? tel.sessionId : t('device.standby')}
          </div>
          <p className="text-[11px] text-white/60 mt-1">
            {t('device.phaseLabel')}: <strong className="text-white">{tel?.currentPhase ?? '-'}</strong>
          </p>
        </div>
      </div>

      {/* Main Live 6-Channel Plot */}
      <LiveSignalPlot
        mode="full"
        defaultView="amp"
        defaultWindowSec={5}
        title={t('device.plotTitle')}
        collapsible
        onTelemetry={setTel}
      />

      {/* Per-Channel Health Diagnostics Grid */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-white">
              {t('device.channelSectionTitle')}
            </h2>
            <span className="text-xs text-white/55">
              {t('device.channelSectionHint')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setChannelsCollapsed((c) => !c)}
            aria-expanded={!channelsCollapsed}
            className="btn btn-ghost text-xs px-2.5 py-1.5 border shrink-0"
            style={{ borderColor: 'var(--border-default)' }}
          >
            {channelsCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>

        {!channelsCollapsed && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const st = tel?.channelStats[idx]
            const rmsPct = st ? Math.min(100, (st.rms / 250) * 100) : 0
            const isClip = !!st?.clipped
            const isDisabled = st?.enabled === false
            const isActive = !!st?.active && isStreaming && !isDisabled

            return (
              <div
                key={idx}
                className={`glass-card p-4 border transition-all ${
                  isDisabled
                    ? 'border-white/5 opacity-45'
                    : isClip
                    ? 'border-rose-500/50 bg-rose-500/5'
                    : isActive
                    ? 'border-white/15'
                    : 'border-white/10 opacity-75'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ background: EMG_CHANNEL_COLORS[idx] }}
                    />
                    <span className="font-black text-sm text-white">
                      CH{idx + 1} <span className="font-mono text-xs text-white/60">({`A${idx}`})</span>
                    </span>
                  </div>

                  {isDisabled ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-white/50 border border-white/10">
                      {t('bridge.chDisabled')}
                    </span>
                  ) : isClip ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" /> {t('device.badgeClip')}
                    </span>
                  ) : isActive ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> {t('device.badgeOk')}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-white/50 border border-white/10">
                      {isStreaming ? t('device.badgeFlat') : t('device.badgeOffline')}
                    </span>
                  )}
                </div>

                {/* Live RMS meter bar */}
                <div className="mb-2.5">
                  <div className="flex justify-between text-[11px] font-mono mb-1">
                    <span className="text-white/60">{t('device.filteredRms')}</span>
                    <span className="font-bold text-white">{st ? st.rms.toFixed(1) : '0.0'} {t('device.counts')}</span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-black/50 overflow-hidden border border-white/10">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${rmsPct}%`,
                        background: isClip ? '#ef4444' : EMG_CHANNEL_COLORS[idx],
                      }}
                    />
                  </div>
                </div>

                {/* Raw ADC stats */}
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono bg-black/35 rounded-xl p-2 border border-white/5">
                  <div>
                    <span className="text-[9px] uppercase text-white/45 block">Min</span>
                    <span className={st && st.min <= 5 ? 'text-rose-400 font-bold' : 'text-white/90'}>
                      {st ? st.min : '-'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-white/45 block">Mean</span>
                    <span className="text-teal-300 font-bold">{st ? st.mean.toFixed(0) : '-'}</span>
                  </div>
                  <div>
                    <span className="text-[9px] uppercase text-white/45 block">Max</span>
                    <span className={st && st.max >= 4090 ? 'text-rose-400 font-bold' : 'text-white/90'}>
                      {st ? st.max : '-'}
                    </span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
        )}
      </div>

      {/* Placement & Safety Reference */}
      <div className="glass-card p-4 border border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-white/70">
        <div>
          <strong className="text-white block mb-1">{t('device.placementTitle')}</strong>
          <span>{t('device.placementRow1')} <code className="text-sky-300 font-mono">A0 | A1 | A2</code></span>
          <span className="mx-2 text-white/30">·</span>
          <span>{t('device.placementRow2')} <code className="text-purple-300 font-mono">A3 | A4 | A5</code></span>
        </div>
        <span className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-200 font-bold">
          {t('device.safetyBadge')}
        </span>
      </div>
    </div>
  )
}
