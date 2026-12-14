'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Usb,
  Bluetooth,
  Cpu,
  Power,
  Play,
  Square,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Terminal,
  Copy,
  Check,
  AlertTriangle,
  Sliders,
  Radio,
  Sparkles,
} from 'lucide-react'
import { EMG_CHANNEL_COLORS } from '@/app/components/emg/LiveSignalPlot'
import HelpTooltip from '@/app/components/ui/HelpTooltip'
import { useI18n } from '@/app/components/i18n/I18nProvider'

interface UsbPortInfo {
  device: string
  description: string
  manufacturer: string
  vid: string | null
  pid: string | null
  isXiao: boolean
}

interface BleDeviceInfo {
  address: string
  name: string
  rssi: number | null
  isXiao: boolean
}

interface BridgeHealth {
  bridgeRunning: boolean
  serialConnected: boolean
  portOpened: boolean
  isStreaming: boolean
  transport: 'usb' | 'ble' | 'sim' | 'disconnected'
  desiredTransport: 'auto' | 'usb' | 'ble' | 'sim' | 'none'
  serialPortPref: string
  port: string
  baudrate: number
  bleAvailable: boolean
  bleName: string | null
  bleAddress: string | null
  channels: string
  enabledChannels: number[]
  lastError: string | null
  lastStatReply: string | null
  sampleRateHz: number | null
  expectedSampleRateHz: number
  apiUrl: string
}

interface BridgeControlPanelProps {
  defaultCollapsed?: boolean
  compact?: boolean
  onStateChange?: () => void
}

type TransportTab = 'auto' | 'usb' | 'ble' | 'sim'

export default function BridgeControlPanel({
  defaultCollapsed = false,
  compact = false,
  onStateChange,
}: BridgeControlPanelProps) {
  const { t } = useI18n()

  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  const [bridgeOnline, setBridgeOnline] = useState(false)
  const [health, setHealth] = useState<BridgeHealth | null>(null)
  const [usbPorts, setUsbPorts] = useState<UsbPortInfo[]>([])
  const [bleDevices, setBleDevices] = useState<BleDeviceInfo[]>([])
  const [bleAvailable, setBleAvailable] = useState(false)

  const [selectedTab, setSelectedTab] = useState<TransportTab>('auto')
  const [selectedPort, setSelectedPort] = useState<string>('auto')
  const [selectedBleAddr, setSelectedBleAddr] = useState<string>('')
  const [channelsSpec, setChannelsSpec] = useState<string>('all')

  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [scanningBle, setScanningBle] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [copiedCli, setCopiedCli] = useState(false)

  const fetchBridgeState = useCallback(async (scanBle = false) => {
    if (scanBle) setScanningBle(true)
    try {
      const res = await fetch(`/api/hardware/bridge?scan_ble=${scanBle ? 1 : 0}`, {
        cache: 'no-store',
      })
      if (!res.ok) return
      const data = (await res.json()) as {
        bridgeOnline: boolean
        health: BridgeHealth | null
        devices: { usbPorts: UsbPortInfo[]; bleDevices: BleDeviceInfo[]; bleAvailable: boolean }
      }
      setBridgeOnline(!!data.bridgeOnline)
      setHealth(data.health)
      setUsbPorts(data.devices?.usbPorts ?? [])
      setBleDevices(data.devices?.bleDevices ?? [])
      setBleAvailable(!!data.devices?.bleAvailable || !!data.health?.bleAvailable)

      if (data.health) {
        if (data.health.channels) setChannelsSpec(data.health.channels)
        if (
          data.health.desiredTransport === 'auto' ||
          data.health.desiredTransport === 'usb' ||
          data.health.desiredTransport === 'ble' ||
          data.health.desiredTransport === 'sim'
        ) {
          setSelectedTab(data.health.desiredTransport)
        }
        if (data.health.serialPortPref) {
          setSelectedPort(data.health.serialPortPref)
        }
      }
      if (scanBle && data.devices?.bleDevices?.length) {
        const xiao = data.devices.bleDevices.find((d) => d.isXiao) ?? data.devices.bleDevices[0]
        if (xiao) setSelectedBleAddr(xiao.address)
      }
    } catch {
      setBridgeOnline(false)
    } finally {
      if (scanBle) setScanningBle(false)
    }
  }, [])

  useEffect(() => {
    fetchBridgeState(false)
    const timer = setInterval(() => fetchBridgeState(false), 3000)
    return () => clearInterval(timer)
  }, [fetchBridgeState])

  async function postBridge(payload: Record<string, unknown>, key: string) {
    setBusyAction(key)
    setActionError(null)
    try {
      const res = await fetch('/api/hardware/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || data.ok === false) {
        setActionError(data.error || `HTTP ${res.status}`)
      }
      await fetchBridgeState(false)
      onStateChange?.()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setBusyAction(null)
    }
  }

  function handleStartBridge() {
    postBridge(
      {
        action: 'start_bridge',
        transport: selectedTab,
        port: selectedPort,
        channels: channelsSpec,
      },
      'start_bridge',
    )
  }

  function handleStopBridge() {
    postBridge({ action: 'stop_bridge' }, 'stop_bridge')
  }

  function handleConnect(transport: TransportTab) {
    setSelectedTab(transport)
    if (!bridgeOnline) {
      postBridge(
        {
          action: 'start_bridge',
          transport,
          port: transport === 'usb' ? selectedPort : 'auto',
          channels: channelsSpec,
        },
        `connect_${transport}`,
      )
      return
    }
    postBridge(
      {
        action: 'connect',
        transport,
        port: transport === 'usb' ? selectedPort : transport === 'auto' ? 'auto' : undefined,
        bleAddress: transport === 'ble' ? selectedBleAddr || '' : undefined,
        bleName: transport === 'ble' ? 'XIAO-sEMG' : undefined,
      },
      `connect_${transport}`,
    )
  }

  function handleDisconnect() {
    postBridge({ action: 'disconnect' }, 'disconnect')
  }

  function handleSetChannels(nextSpec: string) {
    setChannelsSpec(nextSpec)
    if (bridgeOnline) {
      postBridge({ action: 'set_channels', channels: nextSpec }, 'channels')
    }
  }

  function toggleSingleChannel(chNum: number) {
    const currentSet = new Set<number>(
      channelsSpec === 'all'
        ? [1, 2, 3, 4, 5, 6]
        : channelsSpec === 'none'
        ? []
        : channelsSpec === 'auto'
        ? health?.enabledChannels ?? [1, 2, 3, 4, 5, 6]
        : channelsSpec
            .split(',')
            .map((x) => Number(x))
            .filter((n) => n >= 1 && n <= 6),
    )

    if (currentSet.has(chNum)) {
      currentSet.delete(chNum)
    } else {
      currentSet.add(chNum)
    }

    const sorted = Array.from(currentSet).sort((a, b) => a - b)
    const nextSpec =
      sorted.length === 0 ? 'none' : sorted.length === 6 ? 'all' : sorted.join(',')
    handleSetChannels(nextSpec)
  }

  const enabledSet = new Set<number>(
    health?.enabledChannels ??
      (channelsSpec === 'all'
        ? [1, 2, 3, 4, 5, 6]
        : channelsSpec === 'none'
        ? []
        : channelsSpec === 'auto'
        ? [1, 2, 3, 4, 5, 6]
        : channelsSpec
            .split(',')
            .map((x) => Number(x))
            .filter((n) => n >= 1 && n <= 6)),
  )

  const cliPreview = [
    'python emg_bridge.py',
    `--transport ${selectedTab}`,
    selectedTab === 'usb' && selectedPort !== 'auto' ? `--serial-port ${selectedPort}` : null,
    selectedTab === 'ble' && selectedBleAddr ? `--ble-address ${selectedBleAddr}` : null,
    channelsSpec !== 'all' ? `--channels ${channelsSpec}` : null,
  ]
    .filter(Boolean)
    .join(' ')

  async function handleCopyCli() {
    try {
      await navigator.clipboard.writeText(cliPreview)
      setCopiedCli(true)
      setTimeout(() => setCopiedCli(false), 1800)
    } catch {
      // ignore
    }
  }

  const activeTransportLabel = !bridgeOnline
    ? t('bridge.statusOffline')
    : health?.transport === 'usb'
    ? `USB · ${health.port} (1000 Hz)`
    : health?.transport === 'ble'
    ? `BLE · ${health.bleName || 'XIAO-sEMG'} (100 Hz)`
    : health?.transport === 'sim'
    ? `${t('bridge.modeSim')} (1000 Hz)`
    : t('bridge.statusStandby')

  return (
    <div
      className={`glass-card overflow-hidden ${compact ? 'border' : 'border'}`}
      style={{ borderColor: 'var(--border-default)' }}
    >
      {/* Header */}
      <div
        className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
        style={{ borderBottom: collapsed ? 'none' : '1px solid var(--border-default)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{
              background: bridgeOnline ? 'rgba(20, 184, 166, 0.14)' : 'rgba(239, 68, 68, 0.12)',
              color: bridgeOnline ? 'var(--color-accent)' : '#ef4444',
            }}
          >
            <Sliders className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-extrabold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                <span>{t('bridge.title')}</span>
                <HelpTooltip
                  title={t('bridge.title')}
                  text={t('tooltip.bridgeControl')}
                  doc="manual"
                  section={3}
                />
              </h2>
              <span
                className="px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1.5"
                style={{
                  background: bridgeOnline
                    ? health?.isStreaming
                      ? 'rgba(16, 185, 129, 0.15)'
                      : 'rgba(245, 158, 11, 0.15)'
                    : 'rgba(239, 68, 68, 0.15)',
                  color: bridgeOnline
                    ? health?.isStreaming
                      ? '#10b981'
                      : '#f59e0b'
                    : '#ef4444',
                }}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${health?.isStreaming ? 'animate-ping' : ''}`}
                  style={{
                    background: bridgeOnline
                      ? health?.isStreaming
                        ? '#10b981'
                        : '#f59e0b'
                      : '#ef4444',
                  }}
                />
                {activeTransportLabel}
              </span>
            </div>
            {!compact && (
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {t('bridge.subtitle')}
              </p>
            )}
          </div>
        </div>

        {/* Process Control Buttons + Collapse */}
        <div className="flex items-center gap-2 flex-wrap">
          {!bridgeOnline ? (
            <button
              type="button"
              onClick={handleStartBridge}
              disabled={busyAction !== null}
              className="btn btn-primary text-xs py-1.5 px-3 font-bold flex items-center gap-1.5"
            >
              {busyAction === 'start_bridge' ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {busyAction === 'start_bridge' ? t('bridge.starting') : t('bridge.startBridgeBtn')}
            </button>
          ) : (
            <>
              {health?.transport !== 'disconnected' && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={busyAction !== null}
                  className="btn btn-secondary text-xs py-1.5 px-3 font-semibold flex items-center gap-1.5"
                >
                  <Square className="w-3 h-3" />
                  {t('bridge.disconnectBtn')}
                </button>
              )}
              <button
                type="button"
                onClick={handleStopBridge}
                disabled={busyAction !== null}
                className="btn text-xs py-1.5 px-3 font-semibold flex items-center gap-1.5"
                style={{
                  background: 'rgba(239, 68, 68, 0.1)',
                  color: '#ef4444',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                }}
              >
                <Power className="w-3.5 h-3.5" />
                {t('bridge.stopBridgeBtn')}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            className="btn btn-ghost text-xs p-1.5 border"
            style={{ borderColor: 'var(--border-default)' }}
            title={collapsed ? t('common.expand') : t('common.collapse')}
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-5 space-y-5">
          {/* Error Banner */}
          {(actionError || health?.lastError) && (
            <div
              className="rounded-xl px-4 py-2.5 text-xs flex items-center gap-2"
              style={{
                background: 'rgba(245, 158, 11, 0.12)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                color: '#f59e0b',
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{actionError || health?.lastError}</span>
            </div>
          )}

          {/* ── 1. Transport Selector (Auto USB / USB / Bluetooth / Simulator) ── */}
          <div className="space-y-3">
            <p className="text-[11px] uppercase tracking-wider font-bold" style={{ color: 'var(--text-muted)' }}>
              {t('bridge.transportSection')}
            </p>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {(
                [
                  {
                    id: 'auto' as const,
                    label: t('bridge.modeAuto'),
                    desc: t('bridge.modeAutoDesc'),
                    Icon: Sparkles,
                  },
                  {
                    id: 'usb' as const,
                    label: t('bridge.modeUsb'),
                    desc: t('bridge.modeUsbDesc'),
                    Icon: Usb,
                  },
                  {
                    id: 'ble' as const,
                    label: t('bridge.modeBle'),
                    desc: t('bridge.modeBleDesc'),
                    Icon: Bluetooth,
                  },
                  {
                    id: 'sim' as const,
                    label: t('bridge.modeSim'),
                    desc: t('bridge.modeSimDesc'),
                    Icon: Cpu,
                  },
                ]
              ).map(({ id, label, desc, Icon }) => {
                const isSelected = selectedTab === id
                const isActiveNow =
                  bridgeOnline &&
                  (health?.desiredTransport === id ||
                    (id === 'usb' && health?.transport === 'usb') ||
                    (id === 'ble' && health?.transport === 'ble') ||
                    (id === 'sim' && health?.transport === 'sim'))
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setSelectedTab(id)
                      if (id === 'auto' || id === 'sim') {
                        handleConnect(id)
                      }
                    }}
                    className="rounded-xl p-3 text-left transition-all relative"
                    style={{
                      background: isSelected ? 'var(--bg-primary)' : 'var(--bg-surface)',
                      border: isSelected
                        ? '1.5px solid var(--color-accent)'
                        : '1px solid var(--border-default)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <Icon
                        className="w-4 h-4"
                        style={{ color: isSelected ? 'var(--color-accent)' : 'var(--text-muted)' }}
                      />
                      {isActiveNow && (
                        <span
                          className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded"
                          style={{ background: 'rgba(16, 185, 129, 0.16)', color: '#10b981' }}
                        >
                          {t('common.active')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                      {label}
                    </p>
                    <p className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
                      {desc}
                    </p>
                  </button>
                )
              })}
            </div>

            {/* USB Options Row */}
            {(selectedTab === 'usb' || selectedTab === 'auto') && (
              <div
                className="rounded-xl p-3.5 flex flex-wrap items-center gap-2.5"
                style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
              >
                <Usb className="w-4 h-4 shrink-0" style={{ color: 'var(--color-accent)' }} />
                <select
                  value={selectedPort}
                  onChange={(e) => setSelectedPort(e.target.value)}
                  className="input text-xs py-1.5 px-2.5 flex-1 min-w-[200px] font-mono"
                  aria-label={t('bridge.usbPortLabel')}
                >
                  <option value="auto">{t('bridge.usbPortAuto')}</option>
                  {usbPorts.map((p) => (
                    <option key={p.device} value={p.device}>
                      {p.device} — {p.description} {p.isXiao ? '★ XIAO' : ''}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => fetchBridgeState(false)}
                  className="btn btn-secondary text-xs py-1.5 px-2.5 flex items-center gap-1"
                  title={t('bridge.refreshPorts')}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {t('bridge.refreshPorts')}
                </button>

                <button
                  type="button"
                  onClick={() => handleConnect(selectedTab === 'auto' && selectedPort === 'auto' ? 'auto' : 'usb')}
                  disabled={busyAction !== null}
                  className="btn btn-primary text-xs py-1.5 px-3.5 font-bold flex items-center gap-1.5"
                >
                  <Radio className="w-3.5 h-3.5" />
                  {t('bridge.connectUsbBtn')}
                </button>

                {bridgeOnline && health?.transport === 'usb' && (
                  <button
                    type="button"
                    onClick={() => postBridge({ action: 'command', command: 'STAT' }, 'stat')}
                    disabled={busyAction !== null}
                    className="btn btn-secondary text-xs py-1.5 px-2.5 font-mono"
                    title="Send STAT command to XIAO board"
                  >
                    STAT
                  </button>
                )}
              </div>
            )}

            {/* Bluetooth (BLE) Options Row */}
            {selectedTab === 'ble' && (
              <div
                className="rounded-xl p-3.5 space-y-2.5"
                style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <Bluetooth className="w-4 h-4 shrink-0 text-sky-400" />
                  <select
                    value={selectedBleAddr}
                    onChange={(e) => setSelectedBleAddr(e.target.value)}
                    className="input text-xs py-1.5 px-2.5 flex-1 min-w-[200px] font-mono"
                    aria-label={t('bridge.bleDeviceLabel')}
                  >
                    <option value="">{t('bridge.bleAutoName')}</option>
                    {bleDevices.map((d) => (
                      <option key={d.address} value={d.address}>
                        {d.name} [{d.address}] {d.rssi !== null ? `(${d.rssi} dBm)` : ''} {d.isXiao ? '★ XIAO' : ''}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => fetchBridgeState(true)}
                    disabled={!bridgeOnline || scanningBle}
                    className="btn btn-secondary text-xs py-1.5 px-3 flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanningBle ? 'animate-spin' : ''}`} />
                    {scanningBle ? t('bridge.scanningBle') : t('bridge.scanBleBtn')}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleConnect('ble')}
                    disabled={busyAction !== null || (bridgeOnline && !bleAvailable)}
                    className="btn btn-primary text-xs py-1.5 px-3.5 font-bold flex items-center gap-1.5"
                  >
                    <Bluetooth className="w-3.5 h-3.5" />
                    {t('bridge.connectBleBtn')}
                  </button>
                </div>

                {bridgeOnline && !bleAvailable && (
                  <p className="text-[11px] text-amber-500">
                    {t('bridge.bleMissingHint')}
                  </p>
                )}
              </div>
            )}

            {health?.lastStatReply && (
              <p className="text-[11px] font-mono px-1" style={{ color: 'var(--text-muted)' }}>
                Board STAT: <span style={{ color: 'var(--color-accent)' }}>{health.lastStatReply}</span>
              </p>
            )}
          </div>

          {/* ── 2. Channel Selection (All / Auto / None / Custom 1..6) ───────── */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] uppercase tracking-wider font-bold flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <span>{t('bridge.channelsSection')}</span>
                <HelpTooltip
                  title={t('bridge.channelsSection')}
                  text={t('tooltip.bridgeChannels')}
                  doc="manual"
                  section={3}
                  size={13}
                />
              </p>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: t('bridge.chAll') },
                    { id: 'auto', label: t('bridge.chAuto') },
                    { id: 'none', label: t('bridge.chNone') },
                  ] as const
                ).map((m) => {
                  const active = channelsSpec === m.id
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSetChannels(m.id)}
                      className="text-[11px] font-bold px-2.5 py-1 rounded-lg transition-all"
                      style={
                        active
                          ? { background: 'var(--color-accent)', color: '#ffffff' }
                          : {
                              background: 'var(--bg-primary)',
                              color: 'var(--text-secondary)',
                              border: '1px solid var(--border-default)',
                            }
                      }
                    >
                      {m.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {[1, 2, 3, 4, 5, 6].map((chNum) => {
                const enabled = enabledSet.has(chNum)
                const color = EMG_CHANNEL_COLORS[chNum - 1]
                return (
                  <button
                    key={chNum}
                    type="button"
                    onClick={() => toggleSingleChannel(chNum)}
                    aria-pressed={enabled}
                    className="rounded-xl px-3 py-2 flex items-center justify-center gap-2 text-xs font-bold transition-all"
                    style={{
                      background: enabled ? 'var(--bg-primary)' : 'var(--bg-surface)',
                      border: enabled ? `1.5px solid ${color}` : '1px solid var(--border-default)',
                      color: enabled ? 'var(--text-primary)' : 'var(--text-muted)',
                      opacity: enabled ? 1 : 0.55,
                    }}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ background: enabled ? color : 'var(--border-default)' }}
                    />
                    <span>CH{chNum}</span>
                    <span className="font-mono text-[10px] opacity-70">A{chNum - 1}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* ── 3. Standalone CLI Equivalent Reference ───────────────────────── */}
          <div
            className="rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-default)' }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <span className="text-[11px] font-semibold shrink-0" style={{ color: 'var(--text-muted)' }}>
                {t('bridge.cliLabel')}:
              </span>
              <code className="font-mono text-[11px] truncate select-all" style={{ color: 'var(--color-accent)' }}>
                {cliPreview}
              </code>
            </div>
            <button
              type="button"
              onClick={handleCopyCli}
              className="btn btn-ghost text-[11px] px-2 py-1 flex items-center gap-1 shrink-0"
            >
              {copiedCli ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
