"""
emg_bridge.py — Agnostic, Standalone sEMG Hardware Bridge (USB / BLE / Simulator)

Arsitektur "Web-Driven Labeling via Local Python API":
  [XIAO nRF52840 via USB 1000 Hz | BLE 100 Hz | Simulator 1000 Hz]
        |
        v
  [emg_bridge.py — standalone, agnostic, dual-controllable via CLI or Dashboard HTTP]
        |--- HTTP GET  /health, /live, /devices
        |--- HTTP POST /control/connect, /control/disconnect, /control/channels, /control/command, /control/shutdown
        |--- HTTP POST /session/start, /session/pause, /session/resume, /session/end
        |--- HTTP PUT  /phase
        |--- HTTP POST -> <api-url>/api/sessions/<id>/emg (PostgreSQL)

Jalankan standalone via CLI:
  python emg_bridge.py                                        # Auto-detect USB XIAO (default)
  python emg_bridge.py --transport usb --serial-port COM19
  python emg_bridge.py --transport ble --ble-name XIAO-sEMG
  python emg_bridge.py --transport sim --channels 1,2,3
  python emg_bridge.py --interactive                          # CLI interaktif + kontrol Dashboard

Atau kontrol langsung dari Admin Dashboard (/admin/device & /admin).
"""

import argparse
import asyncio
import binascii
import json
import math
import os
import queue
import random
import re
import struct
import sys
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Optional

import requests
import serial
import serial.tools.list_ports
import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

try:
    from bleak import BleakClient, BleakScanner
    BLEAK_AVAILABLE = True
except ImportError:
    BleakClient = None
    BleakScanner = None
    BLEAK_AVAILABLE = False

# ============================================
# Konstanta Protokol (selaras dengan semg-device & emg_dsp.h)
# ============================================

NUM_CH = 6
USB_SAMPLE_RATE_HZ = 1000
BLE_SAMPLE_RATE_HZ = 100
SIM_SAMPLE_RATE_HZ = 1000

XIAO_USB_VID = 0x2886
DEFAULT_SERIAL_PORT = "auto"
DEFAULT_SERIAL_BAUDRATE = 2000000
SERIAL_RX_BUFFER_BYTES = 1 << 20

# Bluetooth LE UUIDs (firmware v2 — semg-device/app/js/config.js)
BLE_SVC_UUID = "a5e10001-7c3e-4b8a-9d2f-5e6a1b0c3d47"
BLE_CHR_UUID = "a5e10002-7c3e-4b8a-9d2f-5e6a1b0c3d47"
BLE_CTL_UUID = "a5e10003-7c3e-4b8a-9d2f-5e6a1b0c3d47"
DEFAULT_BLE_NAME = "XIAO-sEMG"
BLE_CONNECT_ATTEMPTS = 3
BLE_SETTLE_S = 0.5
BLE_RETRY_DELAY_S = 0.7

DEFAULT_API_URL = os.environ.get("EMG_API_URL", "http://localhost:3000").rstrip("/")
DEFAULT_HOST = os.environ.get("EMG_BRIDGE_HOST", "127.0.0.1")
DEFAULT_API_PORT = int(os.environ.get("EMG_BRIDGE_PORT", "8000"))

TRANSITION_GUARD_MS = 50

BATCH_SIZE = 1000
BATCH_FLUSH_INTERVAL_S = 0.5
UPLOAD_QUEUE_MAX_BATCHES = 240
UPLOAD_RETRIES = 3

VALID_PHASES = {"PREPARATION", "ACTION", "REST"}
VALID_TRANSPORTS = {"auto", "usb", "ble", "sim", "none"}
CH_MODES = {"auto", "none", "all"}
CH_LIST_RE = re.compile(r"^[1-6](,[1-6])*$")


def normalize_channels(v: str) -> Optional[str]:
    if not isinstance(v, str):
        return None
    s = v.strip().lower()
    if s in CH_MODES:
        return s
    if not CH_LIST_RE.match(s):
        return None
    nums = sorted({int(x) for x in s.split(",")})
    return ",".join(str(n) for n in nums)


# ============================================
# Parser Frame Biner USB (v1) & Paket BLE (v2)
# ============================================
# USB v1: [A5 5A][ver u8][scans u8][seq u32][raw u16 x scans x 6][env u32 x scans x 6][crc16 u16]
# BLE v2: [E1][count u8][first_win u16 LE] + count x 6 x rms_u8 (RMS = byte * 16)

FRAME_SYNC = b"\xA5\x5A"
FRAME_VERSION = 1
FRAME_HEADER_BYTES = 8
MAX_SCANS_PER_FRAME = 50


def frame_size(scans: int) -> int:
    return FRAME_HEADER_BYTES + scans * NUM_CH * 2 + scans * NUM_CH * 4 + 2


def crc16_ccitt(data) -> int:
    return binascii.crc_hqx(data, 0xFFFF)


class FrameParser:
    """Mengubah aliran byte Serial menjadi sampel (seq, raw[6], env[6])."""

    def __init__(self):
        self.buf = bytearray()
        self.frames_ok = 0
        self.crc_errors = 0
        self.bytes_skipped = 0

    def feed(self, data: bytes):
        self.buf += data
        out = []
        while True:
            i = self.buf.find(FRAME_SYNC)
            if i < 0:
                keep = 1 if self.buf[-1:] == FRAME_SYNC[:1] else 0
                self.bytes_skipped += len(self.buf) - keep
                del self.buf[:len(self.buf) - keep]
                break
            if i > 0:
                self.bytes_skipped += i
                del self.buf[:i]
            if len(self.buf) < FRAME_HEADER_BYTES:
                break
            version, scans, seq = struct.unpack_from("<BBI", self.buf, 2)
            if version != FRAME_VERSION or not 0 < scans <= MAX_SCANS_PER_FRAME:
                self.bytes_skipped += 1
                del self.buf[:1]
                continue
            n = frame_size(scans)
            if len(self.buf) < n:
                break
            (crc,) = struct.unpack_from("<H", self.buf, n - 2)
            if crc16_ccitt(self.buf[2:n - 2]) != crc:
                self.crc_errors += 1
                del self.buf[:1]
                continue
            count = scans * NUM_CH
            raw = struct.unpack_from(f"<{count}H", self.buf, FRAME_HEADER_BYTES)
            env = struct.unpack_from(f"<{count}I", self.buf, FRAME_HEADER_BYTES + count * 2)
            for s in range(scans):
                a, b = s * NUM_CH, (s + 1) * NUM_CH
                out.append((seq + s, raw[a:b], env[a:b]))
            del self.buf[:n]
            self.frames_ok += 1
        return out


def parse_ble_packet(data: bytes):
    """Parse firmware v2 BLE live packet -> list of (win16, rms[6])."""
    if len(data) < 4 or data[0] != 0xE1:
        return None
    count = data[1]
    first_win = struct.unpack_from("<H", data, 2)[0]
    if len(data) < 4 + count * NUM_CH:
        return None
    wins = []
    for w in range(count):
        off = 4 + w * NUM_CH
        rms = tuple(float(data[off + c] * 16) for c in range(NUM_CH))
        wins.append(((first_win + w) & 0xFFFF, rms))
    return wins


# ============================================
# Discovery Helper (USB Ports + BLE Scan)
# ============================================

def list_usb_ports() -> list[dict]:
    ports = []
    for p in serial.tools.list_ports.comports():
        is_xiao = (p.vid == XIAO_USB_VID) or ("xiao" in (p.description or "").lower()) or ("seeed" in (p.manufacturer or "").lower())
        ports.append({
            "device": p.device,
            "description": p.description or p.device,
            "manufacturer": p.manufacturer or "",
            "vid": f"0x{p.vid:04X}" if p.vid is not None else None,
            "pid": f"0x{p.pid:04X}" if p.pid is not None else None,
            "isXiao": is_xiao,
        })
    # XIAO devices first, then alphabetical COM number
    ports.sort(key=lambda x: (0 if x["isXiao"] else 1, x["device"]))
    return ports


def resolve_usb_port(requested: str) -> Optional[str]:
    if requested and requested.lower() != "auto":
        return requested
    ports = list_usb_ports()
    for p in ports:
        if p["isXiao"]:
            return p["device"]
    # Fallback to COM19 if present
    for p in ports:
        if p["device"].upper() == "COM19":
            return p["device"]
    return ports[0]["device"] if ports else None


async def _scan_ble_async(timeout: float = 4.0) -> list[dict]:
    if not BLEAK_AVAILABLE or BleakScanner is None:
        return []
    found = await BleakScanner.discover(timeout=timeout, return_adv=True)
    devices = []
    for addr, pair in found.items():
        dev, adv = pair
        name = dev.name or adv.local_name or ""
        uuids = [u.lower() for u in (adv.service_uuids or [])]
        is_xiao = (
            BLE_SVC_UUID in uuids
            or name.lower().startswith(DEFAULT_BLE_NAME.lower())
            or "semg" in name.lower()
            or "xiao" in name.lower()
        )
        if not name and not is_xiao:
            continue
        devices.append({
            "address": dev.address,
            "name": name or dev.address,
            "rssi": adv.rssi,
            "isXiao": is_xiao,
        })
    devices.sort(key=lambda x: (0 if x["isXiao"] else 1, -(x["rssi"] if x["rssi"] is not None else -999)))
    return devices


def scan_ble_devices(timeout: float = 4.0) -> list[dict]:
    if not BLEAK_AVAILABLE:
        return []
    try:
        return asyncio.run(_scan_ble_async(timeout=timeout))
    except Exception as e:
        print(f"[bridge] BLE scan gagal: {e}")
        return []


# ============================================
# Shared Bridge State & Runtime Configuration
# ============================================

@dataclass
class BridgeState:
    # Target backend URL (agnostic)
    api_url: str = DEFAULT_API_URL

    # Transport control (dual-controllable via CLI or Dashboard HTTP)
    desired_transport: str = "auto"         # auto | usb | ble | sim | none
    active_transport: str = "disconnected"  # usb | ble | sim | disconnected
    serial_port_pref: str = DEFAULT_SERIAL_PORT
    resolved_port: str = "-"
    baudrate: int = DEFAULT_SERIAL_BAUDRATE
    ble_name_pref: str = DEFAULT_BLE_NAME
    ble_address_pref: Optional[str] = None
    connected_ble_name: Optional[str] = None
    connected_ble_address: Optional[str] = None
    connected: bool = False
    last_error: Optional[str] = None
    last_stat_reply: Optional[str] = None
    expected_sample_rate_hz: int = USB_SAMPLE_RATE_HZ

    # Channel selection (exact semg-device model: all | auto | none | 1,2,3)
    channels_spec: str = "all"
    last_auto_active_mask: list = field(default_factory=lambda: [True] * NUM_CH)

    # Session recording state
    session_id: Optional[str] = None
    paused: bool = False
    resume_rebase: bool = False
    current_phase: str = "REST"
    transition_guard_remaining: int = 0
    session_seq0: Optional[int] = None
    last_seq: Optional[int] = None
    last_index: int = -1
    last_sample_time: Optional[float] = None
    total_samples_received: int = 0
    dropped_samples: int = 0
    session_dropped_samples: int = 0
    device_restarts: int = 0

    lock: threading.Lock = field(default_factory=threading.Lock)

    def enabled_channel_mask(self) -> list[bool]:
        spec = self.channels_spec
        if spec == "all":
            return [True] * NUM_CH
        if spec == "none":
            return [False] * NUM_CH
        if spec == "auto":
            if any(self.last_auto_active_mask):
                return list(self.last_auto_active_mask)
            return [True] * NUM_CH
        chosen = {int(x) for x in spec.split(",") if x.isdigit()}
        return [(i + 1) in chosen for i in range(NUM_CH)]

    def enabled_channel_numbers(self) -> list[int]:
        mask = self.enabled_channel_mask()
        return [i + 1 for i, ok in enumerate(mask) if ok]

    def set_channels(self, spec: str) -> str:
        norm = normalize_channels(spec)
        if norm is None:
            raise ValueError(f"Invalid channels spec: {spec}")
        with self.lock:
            self.channels_spec = norm
        print(f"[bridge] Channels diubah ke: {norm}")
        return norm

    def set_session(self, session_id: str):
        with self.lock:
            rate = max(1, self.expected_sample_rate_hz)
            self.session_id = session_id
            self.paused = False
            self.resume_rebase = False
            self.current_phase = "PREPARATION"
            self.transition_guard_remaining = max(1, TRANSITION_GUARD_MS * rate // 1000)
            self.session_seq0 = None
            self.last_index = -1
            self.session_dropped_samples = 0
            print(f"[bridge] Sesi dimulai: {session_id} (transport={self.active_transport}, {rate} Hz)")

    def pause_session(self):
        with self.lock:
            if self.session_id is not None and not self.paused:
                self.paused = True
                print(f"[bridge] Sesi dijeda: {self.session_id} (last_index={self.last_index})")

    def resume_session(self, session_id: str, phase: Optional[str] = None):
        with self.lock:
            rate = max(1, self.expected_sample_rate_hz)
            if self.session_id != session_id:
                self.session_id = session_id
                self.session_seq0 = None
                self.last_index = -1
                self.session_dropped_samples = 0
                self.resume_rebase = False
            else:
                self.resume_rebase = True
            self.paused = False
            if phase and phase in VALID_PHASES:
                self.current_phase = phase
            self.transition_guard_remaining = max(1, TRANSITION_GUARD_MS * rate // 1000)
            print(f"[bridge] Sesi dilanjutkan: {session_id} (phase={self.current_phase})")

    def end_session(self):
        with self.lock:
            print(
                f"[bridge] Sesi berakhir: {self.session_id} "
                f"({self.last_index + 1} sampel, {self.session_dropped_samples} hilang)"
            )
            self.session_id = None
            self.paused = False
            self.resume_rebase = False
            self.session_seq0 = None

    def update_phase(self, phase: str):
        with self.lock:
            if phase != self.current_phase:
                rate = max(1, self.expected_sample_rate_hz)
                self.current_phase = phase
                self.transition_guard_remaining = max(1, TRANSITION_GUARD_MS * rate // 1000)

    def next_sample_meta(self, seq: int) -> Optional[dict]:
        with self.lock:
            self.total_samples_received += 1
            self.last_sample_time = time.time()

            gap = 0
            if self.last_seq is not None:
                if seq <= self.last_seq:
                    self.device_restarts += 1
                    if self.session_seq0 is not None:
                        self.session_seq0 = seq - (self.last_index + 1)
                elif seq > self.last_seq + 1:
                    gap = seq - self.last_seq - 1
                    self.dropped_samples += gap
            self.last_seq = seq

            if self.session_id is None or self.paused:
                return None
            if self.resume_rebase:
                self.session_seq0 = seq - (self.last_index + 1)
                self.resume_rebase = False
                gap = 0
            elif self.session_seq0 is None:
                self.session_seq0 = seq
                gap = 0
            self.session_dropped_samples += gap

            index = seq - self.session_seq0
            self.last_index = index
            is_transition = self.transition_guard_remaining > 0
            if is_transition:
                self.transition_guard_remaining -= 1

            rate = max(1, self.expected_sample_rate_hz)
            return {
                "sessionId": self.session_id,
                "sampleIndex": index,
                "elapsedMs": index * 1000 // rate,
                "phase": self.current_phase,
                "isTransition": is_transition,
            }


state = BridgeState()
parser_stats = {"frames_ok": 0, "crc_errors": 0, "bytes_skipped": 0}
rate_window: deque = deque()

batch_buffer: list = []
batch_lock = threading.Lock()
last_flush = time.perf_counter()
upload_queue: "queue.Queue[tuple[str, list]]" = queue.Queue(maxsize=UPLOAD_QUEUE_MAX_BATCHES)
upload_stats = {"batches_sent": 0, "batches_failed": 0, "batches_dropped": 0}

# Ring buffer untuk live waveform UI (100 Hz = 10 detik @ 1000 titik)
LIVE_DECIMATE = 10
LIVE_BUFFER_MAX = 1000
live_buffer: deque = deque(maxlen=LIVE_BUFFER_MAX)   # tuple: (idx, raw[6], amp[6])
live_lock = threading.Lock()
live_seq = 0
live_accum_raw = [0.0] * NUM_CH
live_accum_env = [0.0] * NUM_CH
live_accum_n = 0

# Transport supervisor coordination
supervisor_lock = threading.Lock()
transport_stop_event = threading.Event()
transport_wakeup_event = threading.Event()
shutdown_event = threading.Event()
command_queue: "queue.Queue[tuple[str, Optional[int]]]" = queue.Queue()
cached_ble_devices: list[dict] = []


def clear_live_stream_state():
    global live_accum_n
    with live_lock:
        live_accum_n = 0
        for c in range(NUM_CH):
            live_accum_raw[c] = 0.0
            live_accum_env[c] = 0.0
    rate_window.clear()


def request_transport_switch(
    transport: str,
    port: Optional[str] = None,
    baudrate: Optional[int] = None,
    ble_address: Optional[str] = None,
    ble_name: Optional[str] = None,
):
    t = transport.strip().lower()
    if t not in VALID_TRANSPORTS:
        raise ValueError(f"Unsupported transport: {transport}")
    with supervisor_lock:
        with state.lock:
            state.desired_transport = t
            if port is not None:
                state.serial_port_pref = port.strip() or "auto"
            if baudrate is not None:
                state.baudrate = int(baudrate)
            if ble_address is not None:
                state.ble_address_pref = ble_address.strip() or None
            if ble_name is not None:
                state.ble_name_pref = ble_name.strip() or DEFAULT_BLE_NAME
            state.last_error = None
            state.last_seq = None
        # Interrupt active transport worker immediately
        transport_stop_event.set()
        transport_wakeup_event.set()
    print(
        f"[bridge] Switch transport -> {t} "
        f"(port={state.serial_port_pref}, ble={state.ble_address_pref or state.ble_name_pref})"
    )


# ============================================
# Batch + Upload ke Acquisition API
# ============================================

def flush_batch(force: bool = False):
    global last_flush
    with batch_lock:
        due = force or len(batch_buffer) >= BATCH_SIZE or (
            time.perf_counter() - last_flush
        ) >= BATCH_FLUSH_INTERVAL_S
        if not due or not batch_buffer:
            if due:
                last_flush = time.perf_counter()
            return
        items = batch_buffer[:]
        batch_buffer.clear()
        last_flush = time.perf_counter()

    groups: list = []
    for sid, sample in items:
        if not groups or groups[-1][0] != sid:
            groups.append((sid, []))
        groups[-1][1].append(sample)
    for sid, samples in groups:
        for i in range(0, len(samples), BATCH_SIZE):
            try:
                upload_queue.put_nowait((sid, samples[i:i + BATCH_SIZE]))
            except queue.Full:
                upload_stats["batches_dropped"] += 1
                print(f"[bridge] Antrean upload penuh, buang {len(samples[i:i + BATCH_SIZE])} sampel")


def uploader_loop():
    http = requests.Session()
    http.trust_env = False  # localhost tidak boleh lewat http_proxy sistem
    while not shutdown_event.is_set() or not upload_queue.empty():
        try:
            sid, samples = upload_queue.get(timeout=0.5)
        except queue.Empty:
            continue
        try:
            url = f"{state.api_url}/api/sessions/{sid}/emg"
            for attempt in range(1, UPLOAD_RETRIES + 1):
                try:
                    r = http.post(url, json={"samples": samples}, timeout=5.0)
                    if r.status_code in (200, 201):
                        upload_stats["batches_sent"] += 1
                        break
                    if 400 <= r.status_code < 500:
                        upload_stats["batches_failed"] += 1
                        print(f"[bridge] HTTP {r.status_code} ({r.text[:120]}), batch dibuang")
                        break
                    print(f"[bridge] HTTP {r.status_code} (percobaan {attempt}/{UPLOAD_RETRIES})")
                except requests.RequestException as e:
                    print(f"[bridge] Upload gagal ({attempt}/{UPLOAD_RETRIES}): {e}")
                if attempt < UPLOAD_RETRIES:
                    time.sleep(0.3 * attempt)
            else:
                upload_stats["batches_failed"] += 1
        finally:
            upload_queue.task_done()


def wait_upload_idle(timeout_s: float) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if upload_queue.unfinished_tasks == 0:
            return True
        time.sleep(0.05)
    return False


# ============================================
# Sample Ingestion (USB / Simulator 1000 Hz & BLE 100 Hz)
# ============================================

def handle_samples_1khz(samples):
    """Ingest 1000 Hz samples: (seq, raw[6], env[6])."""
    global live_seq, live_accum_n
    if not samples:
        return
    mask = state.enabled_channel_mask()
    rows = []
    live_pts = []

    for seq, raw, env in samples:
        for c in range(NUM_CH):
            if mask[c]:
                live_accum_raw[c] += raw[c]
                live_accum_env[c] += env[c]
        live_accum_n += 1
        if live_accum_n >= LIVE_DECIMATE:
            inv = 1.0 / live_accum_n
            raw_avg = [int(round(live_accum_raw[c] * inv)) if mask[c] else 0 for c in range(NUM_CH)]
            amp_rms = [round(math.sqrt(max(0.0, live_accum_env[c] * inv)), 1) if mask[c] else 0.0 for c in range(NUM_CH)]
            live_seq += 1
            live_pts.append((live_seq, raw_avg, amp_rms))
            for c in range(NUM_CH):
                live_accum_raw[c] = 0.0
                live_accum_env[c] = 0.0
            live_accum_n = 0

        meta = state.next_sample_meta(seq)
        if meta is None:
            continue
        sid = meta.pop("sessionId")
        meta.update({
            "r1": raw[0] if mask[0] else 0, "r2": raw[1] if mask[1] else 0, "r3": raw[2] if mask[2] else 0,
            "r4": raw[3] if mask[3] else 0, "r5": raw[4] if mask[4] else 0, "r6": raw[5] if mask[5] else 0,
            "p1": env[0] if mask[0] else 0, "p2": env[1] if mask[1] else 0, "p3": env[2] if mask[2] else 0,
            "p4": env[3] if mask[3] else 0, "p5": env[4] if mask[4] else 0, "p6": env[5] if mask[5] else 0,
        })
        rows.append((sid, meta))

    if live_pts:
        with live_lock:
            live_buffer.extend(live_pts)
    rate_window.append((time.time(), len(samples)))
    if rows:
        with batch_lock:
            batch_buffer.extend(rows)


def handle_ble_windows(windows):
    """Ingest 100 Hz BLE live RMS windows: (win32, rms[6])."""
    global live_seq
    if not windows:
        return
    mask = state.enabled_channel_mask()
    rows = []
    live_pts = []

    for win32, rms in windows:
        raw_vals = [2048 if mask[c] else 0 for c in range(NUM_CH)]
        amp_vals = [round(rms[c], 1) if mask[c] else 0.0 for c in range(NUM_CH)]
        env_vals = [round(rms[c] * rms[c], 1) if mask[c] else 0.0 for c in range(NUM_CH)]

        live_seq += 1
        live_pts.append((live_seq, raw_vals, amp_vals))

        meta = state.next_sample_meta(win32)
        if meta is None:
            continue
        sid = meta.pop("sessionId")
        meta.update({
            "r1": raw_vals[0], "r2": raw_vals[1], "r3": raw_vals[2],
            "r4": raw_vals[3], "r5": raw_vals[4], "r6": raw_vals[5],
            "p1": env_vals[0], "p2": env_vals[1], "p3": env_vals[2],
            "p4": env_vals[3], "p5": env_vals[4], "p6": env_vals[5],
        })
        rows.append((sid, meta))

    if live_pts:
        with live_lock:
            live_buffer.extend(live_pts)
    rate_window.append((time.time(), len(windows)))
    if rows:
        with batch_lock:
            batch_buffer.extend(rows)
    flush_batch()


def sync_parser_stats(parser: FrameParser, base: dict):
    parser_stats["frames_ok"] = base["frames_ok"] + parser.frames_ok
    parser_stats["crc_errors"] = base["crc_errors"] + parser.crc_errors
    parser_stats["bytes_skipped"] = base["bytes_skipped"] + parser.bytes_skipped


# ============================================
# Transport Workers (USB / BLE / Simulator)
# ============================================

def run_usb_transport(stop_ev: threading.Event):
    port_name = resolve_usb_port(state.serial_port_pref)
    if not port_name:
        with state.lock:
            state.connected = False
            state.active_transport = "disconnected"
            state.resolved_port = state.serial_port_pref
            state.last_error = "No USB serial port detected. Plug in XIAO USB cable or choose Bluetooth / Simulator."
        stop_ev.wait(1.5)
        return

    ser = None
    try:
        with state.lock:
            state.resolved_port = port_name
            state.expected_sample_rate_hz = USB_SAMPLE_RATE_HZ
            state.last_error = None
        print(f"[bridge][usb] Membuka port serial {port_name} (@{state.baudrate} baud)...")
        ser = serial.Serial(port_name, state.baudrate, timeout=0.05)
        try:
            ser.set_buffer_size(rx_size=SERIAL_RX_BUFFER_BYTES, tx_size=4096)
        except (AttributeError, serial.SerialException):
            pass
        ser.reset_input_buffer()
        clear_live_stream_state()

        with state.lock:
            state.connected = True
            state.active_transport = "usb"
            state.resolved_port = port_name
            state.connected_ble_name = None
            state.connected_ble_address = None
            state.last_error = None
        print(f"[bridge][usb] Terhubung ke {port_name}. Menunggu frame 1000 Hz...")

        parser = FrameParser()
        base = dict(parser_stats)
        while not stop_ev.is_set() and not shutdown_event.is_set():
            # Drain any outgoing board commands (STAT / GES n)
            while True:
                try:
                    cmd, gnum = command_queue.get_nowait()
                except queue.Empty:
                    break
                try:
                    if cmd == "STAT":
                        ser.write(b"STAT\n")
                    elif cmd == "GES" and gnum is not None:
                        ser.write(f"GES {int(gnum)}\n".encode("ascii"))
                except Exception as e:
                    print(f"[bridge][usb] Kirim command {cmd} gagal: {e}")

            data = ser.read(max(1, ser.in_waiting))
            if data:
                # Check for optional STAT reply mixed in stream
                if b"STAT scans" in data:
                    try:
                        txt = data.decode("latin1", errors="ignore")
                        idx = txt.find("STAT scans")
                        end = txt.find("\n", idx)
                        if idx >= 0 and end > idx:
                            with state.lock:
                                state.last_stat_reply = txt[idx:end].strip()
                    except Exception:
                        pass
                handle_samples_1khz(parser.feed(data))
                sync_parser_stats(parser, base)
            flush_batch()
    except (serial.SerialException, OSError) as e:
        with state.lock:
            state.connected = False
            state.active_transport = "disconnected"
            state.last_error = f"USB {port_name}: {e}"
        print(f"[bridge][usb] Port {port_name} terputus: {e}")
        stop_ev.wait(1.5)
    except Exception as e:
        with state.lock:
            state.connected = False
            state.active_transport = "disconnected"
            state.last_error = f"USB error: {e}"
        print(f"[bridge][usb] Error tak terduga: {e!r}")
        stop_ev.wait(1.5)
    finally:
        flush_batch(force=True)
        with state.lock:
            state.connected = False
            if state.active_transport == "usb":
                state.active_transport = "disconnected"
        if ser is not None and ser.is_open:
            try:
                ser.close()
            except Exception:
                pass
        print(f"[bridge][usb] Port {port_name} ditutup.")


async def _run_ble_async(stop_ev: threading.Event):
    if not BLEAK_AVAILABLE or BleakScanner is None or BleakClient is None:
        with state.lock:
            state.connected = False
            state.active_transport = "disconnected"
            state.last_error = "Python package 'bleak' is not installed in this environment."
        while not stop_ev.is_set() and not shutdown_event.is_set():
            await asyncio.sleep(0.5)
        return

    target_addr = state.ble_address_pref
    target_name = state.ble_name_pref or DEFAULT_BLE_NAME
    found_dev = None
    found_name = target_name

    if not target_addr:
        print(f"[bridge][ble] Memindai perangkat BLE '{target_name}' / UUID {BLE_SVC_UUID}...")
        try:
            devices = await BleakScanner.discover(timeout=4.0, return_adv=True)
            for _addr, (dev, adv) in devices.items():
                name = dev.name or adv.local_name or ""
                uuids = [u.lower() for u in (adv.service_uuids or [])]
                if BLE_SVC_UUID in uuids or name.lower().startswith(target_name.lower()):
                    found_dev = dev
                    target_addr = dev.address
                    found_name = name or DEFAULT_BLE_NAME
                    break
        except Exception as e:
            with state.lock:
                state.last_error = f"BLE scan failed: {e}"
            print(f"[bridge][ble] Scan error: {e}")
            await asyncio.sleep(1.5)
            return

    if not target_addr:
        with state.lock:
            state.connected = False
            state.active_transport = "disconnected"
            state.last_error = f"Bluetooth device '{target_name}' not found nearby. Make sure the XIAO board is powered on."
        await asyncio.sleep(1.5)
        return

    with state.lock:
        state.expected_sample_rate_hz = BLE_SAMPLE_RATE_HZ
        state.resolved_port = f"BLE ({target_addr})"

    win32_box = {"val": None}

    def on_notify(_sender, data: bytearray):
        wins = parse_ble_packet(bytes(data))
        if not wins:
            return
        parser_stats["frames_ok"] += 1
        out = []
        for win16, rms in wins:
            if win32_box["val"] is None:
                win32_box["val"] = win16
            else:
                win32_box["val"] += (win16 - (win32_box["val"] & 0xFFFF)) & 0xFFFF
            out.append((win32_box["val"], rms))
        handle_ble_windows(out)

    last_err = None
    for attempt in range(1, BLE_CONNECT_ATTEMPTS + 1):
        if stop_ev.is_set() or shutdown_event.is_set():
            return
        try:
            print(f"[bridge][ble] Menghubungkan ke {found_name} [{target_addr}] (percobaan {attempt}/{BLE_CONNECT_ATTEMPTS})...")
            async with BleakClient(found_dev or target_addr, timeout=10.0) as client:
                await asyncio.sleep(BLE_SETTLE_S)
                clear_live_stream_state()
                await client.start_notify(BLE_CHR_UUID, on_notify)

                with state.lock:
                    state.connected = True
                    state.active_transport = "ble"
                    state.connected_ble_name = found_name
                    state.connected_ble_address = target_addr
                    state.resolved_port = f"BLE: {found_name}"
                    state.last_error = None
                print(f"[bridge][ble] Terhubung ke {found_name} [{target_addr}] @ 100 Hz RMS!")

                while not stop_ev.is_set() and not shutdown_event.is_set() and client.is_connected:
                    # Handle optional GES n control write over BLE
                    while True:
                        try:
                            cmd, gnum = command_queue.get_nowait()
                        except queue.Empty:
                            break
                        if cmd == "GES" and gnum is not None:
                            try:
                                await client.write_gatt_char(BLE_CTL_UUID, bytes([int(gnum) & 0xFF]), response=False)
                            except Exception as e:
                                print(f"[bridge][ble] Kirim GES {gnum} gagal: {e}")
                    flush_batch()
                    await asyncio.sleep(0.05)

                try:
                    await client.stop_notify(BLE_CHR_UUID)
                except Exception:
                    pass
                return
        except Exception as e:
            last_err = e
            print(f"[bridge][ble] Percobaan {attempt} gagal: {e}")
            if attempt < BLE_CONNECT_ATTEMPTS and not stop_ev.is_set():
                await asyncio.sleep(BLE_RETRY_DELAY_S * attempt)

    with state.lock:
        state.connected = False
        state.active_transport = "disconnected"
        state.last_error = f"BLE connect failed: {last_err}"
    await asyncio.sleep(1.5)


def run_ble_transport(stop_ev: threading.Event):
    try:
        asyncio.run(_run_ble_async(stop_ev))
    finally:
        flush_batch(force=True)
        with state.lock:
            state.connected = False
            if state.active_transport == "ble":
                state.active_transport = "disconnected"


def run_sim_transport(stop_ev: threading.Event):
    """1000 Hz synthetic 6-channel sEMG generator (matching semg-device sim-device.js)."""
    clear_live_stream_state()
    with state.lock:
        state.connected = True
        state.active_transport = "sim"
        state.expected_sample_rate_hz = SIM_SAMPLE_RATE_HZ
        state.resolved_port = "SIMULATOR (1000 Hz)"
        state.connected_ble_name = None
        state.connected_ble_address = None
        state.last_error = None
    print("[bridge][sim] Simulator sEMG 1000 Hz aktif.")

    seq = 0
    t_idx = 0
    batch_ms = 20  # 20 samples per 20 ms tick = 1000 Hz
    next_tick = time.perf_counter()

    try:
        while not stop_ev.is_set() and not shutdown_event.is_set():
            now = time.perf_counter()
            if now < next_tick:
                stop_ev.wait(min(0.02, next_tick - now))
                continue
            next_tick += batch_ms / 1000.0
            if now - next_tick > 0.2:
                next_tick = now + batch_ms / 1000.0

            samples = []
            for _ in range(batch_ms):
                raw = []
                env = []
                for c in range(NUM_CH):
                    burst = 900.0 if math.sin(t_idx / 300.0 + c) > 0.6 else 0.0
                    v = 2048.0 + burst * math.sin(t_idx / 3.0 + c) + 30.0 * (random.random() - 0.5)
                    rv = max(0, min(4095, int(round(v))))
                    y = rv - 2048
                    raw.append(rv)
                    env.append(y * y)
                samples.append((seq, tuple(raw), tuple(env)))
                seq += 1
                t_idx += 1

            parser_stats["frames_ok"] += batch_ms // 10
            handle_samples_1khz(samples)
            flush_batch()
    finally:
        flush_batch(force=True)
        with state.lock:
            state.connected = False
            if state.active_transport == "sim":
                state.active_transport = "disconnected"
        print("[bridge][sim] Simulator dihentikan.")


def transport_supervisor_loop():
    while not shutdown_event.is_set():
        with supervisor_lock:
            transport_stop_event.clear()
            transport_wakeup_event.clear()
            desired = state.desired_transport

        if desired == "none":
            with state.lock:
                state.connected = False
                state.active_transport = "disconnected"
                state.resolved_port = "Standby"
            transport_wakeup_event.wait(0.5)
            continue

        if desired == "auto":
            # Default: USB cable when detected; stay ready for USB plug-in
            port = resolve_usb_port(state.serial_port_pref)
            if port:
                run_usb_transport(transport_stop_event)
            else:
                with state.lock:
                    state.connected = False
                    state.active_transport = "disconnected"
                    state.resolved_port = "Auto (waiting USB)"
                    state.last_error = None
                transport_wakeup_event.wait(1.5)
        elif desired == "usb":
            run_usb_transport(transport_stop_event)
        elif desired == "ble":
            run_ble_transport(transport_stop_event)
        elif desired == "sim":
            run_sim_transport(transport_stop_event)
        else:
            transport_wakeup_event.wait(0.5)


# ============================================
# Local API Server (FastAPI — Control & Data Plane)
# ============================================

app = FastAPI(title="sEMG Standalone Bridge")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class SessionStartRequest(BaseModel):
    sessionId: str


class SessionResumeRequest(BaseModel):
    sessionId: str
    phase: Optional[str] = None


class PhaseUpdateRequest(BaseModel):
    sessionId: str
    phase: str


class ConnectRequest(BaseModel):
    transport: str = "auto"  # auto | usb | ble | sim | none
    port: Optional[str] = None
    baudrate: Optional[int] = None
    bleAddress: Optional[str] = None
    bleName: Optional[str] = None


class ChannelsRequest(BaseModel):
    channels: str


class CommandRequest(BaseModel):
    command: str  # STAT | GES
    gestureNum: Optional[int] = None


@app.post("/session/start")
def session_start(req: SessionStartRequest):
    flush_batch(force=True)
    state.set_session(req.sessionId)
    return {"ok": True}


@app.post("/session/pause")
def session_pause():
    flush_batch(force=True)
    state.pause_session()
    return {"ok": True, "paused": True}


@app.post("/session/resume")
def session_resume(req: SessionResumeRequest):
    state.resume_session(req.sessionId, req.phase)
    return {"ok": True, "paused": False, "currentPhase": state.current_phase}


@app.post("/session/end")
def session_end():
    flush_batch(force=True)
    state.end_session()
    drained = wait_upload_idle(5.0)
    return {"ok": True, "uploadsDrained": drained}


@app.put("/phase")
def phase_update(req: PhaseUpdateRequest):
    if req.sessionId != state.session_id:
        return {"ok": False, "reason": "sessionId tidak cocok dengan sesi aktif di bridge"}
    if req.phase not in VALID_PHASES:
        return {"ok": False, "reason": f"phase '{req.phase}' tidak dikenal"}
    state.update_phase(req.phase)
    return {"ok": True, "currentPhase": state.current_phase}


@app.get("/devices")
def discover_devices(scan_ble: int = 0):
    global cached_ble_devices
    usb_ports = list_usb_ports()
    if scan_ble:
        cached_ble_devices = scan_ble_devices(timeout=4.0)
    return {
        "ok": True,
        "usbPorts": usb_ports,
        "bleDevices": cached_ble_devices,
        "bleAvailable": BLEAK_AVAILABLE,
    }


@app.post("/control/connect")
def control_connect(req: ConnectRequest):
    try:
        request_transport_switch(
            transport=req.transport,
            port=req.port,
            baudrate=req.baudrate,
            ble_address=req.bleAddress,
            ble_name=req.bleName,
        )
        return {
            "ok": True,
            "desiredTransport": state.desired_transport,
            "serialPortPref": state.serial_port_pref,
            "bleAddressPref": state.ble_address_pref,
            "bleNamePref": state.ble_name_pref,
        }
    except ValueError as e:
        return {"ok": False, "error": str(e)}


@app.post("/control/disconnect")
def control_disconnect():
    request_transport_switch(transport="none")
    return {"ok": True, "desiredTransport": "none"}


@app.post("/control/channels")
def control_channels(req: ChannelsRequest):
    try:
        norm = state.set_channels(req.channels)
        return {
            "ok": True,
            "channels": norm,
            "enabledChannels": state.enabled_channel_numbers(),
        }
    except ValueError as e:
        return {"ok": False, "error": str(e)}


@app.post("/control/command")
def control_command(req: CommandRequest):
    cmd = req.command.strip().upper()
    if cmd not in ("STAT", "GES"):
        return {"ok": False, "error": f"Unknown command: {req.command}"}
    if cmd == "GES" and (req.gestureNum is None or not (1 <= req.gestureNum <= 12)):
        return {"ok": False, "error": "gestureNum must be 1..12"}
    command_queue.put((cmd, req.gestureNum))
    return {"ok": True, "queued": cmd}


@app.post("/control/shutdown")
def control_shutdown():
    def _delayed_exit():
        time.sleep(0.25)
        shutdown_event.set()
        transport_stop_event.set()
        transport_wakeup_event.set()
        flush_batch(force=True)
        wait_upload_idle(2.0)
        os._exit(0)

    threading.Thread(target=_delayed_exit, daemon=True).start()
    return {"ok": True, "shuttingDown": True}


def measured_rate_hz() -> Optional[float]:
    now = time.time()
    while rate_window and now - rate_window[0][0] > 2.0:
        rate_window.popleft()
    if len(rate_window) < 2:
        return None
    span = rate_window[-1][0] - rate_window[0][0]
    count = sum(n for _, n in list(rate_window)[1:])
    return round(count / span, 1) if span > 0 else None


def build_channel_stats(recent: list) -> list[dict]:
    mask = state.enabled_channel_mask()
    channel_stats = []
    auto_mask = [False] * NUM_CH
    for c in range(NUM_CH):
        if recent and mask[c]:
            raws = [p[1][c] for p in recent]
            amps = [p[2][c] for p in recent]
            mn = min(raws)
            mx = max(raws)
            mean_val = round(sum(raws) / len(raws), 1)
            rms_val = round(sum(amps) / len(amps), 1)
            clipped = state.active_transport == "usb" and (mn <= 5 or mx >= 4090)
            active = (not clipped) and (rms_val >= 2.0 or (mx - mn) >= 8)
            auto_mask[c] = active
        else:
            mn = mx = 0
            mean_val = rms_val = 0.0
            clipped = False
            active = False
        channel_stats.append({
            "ch": c + 1,
            "pin": f"A{c}",
            "enabled": mask[c],
            "min": mn,
            "mean": mean_val,
            "max": mx,
            "rms": rms_val,
            "active": active,
            "clipped": clipped,
        })
    if recent and state.channels_spec != "auto":
        state.last_auto_active_mask = auto_mask
    return channel_stats


@app.get("/health")
def health():
    now = time.time()
    last_ago = round(now - state.last_sample_time, 1) if state.last_sample_time else None
    is_streaming = (last_ago is not None and last_ago < 2.5) and state.connected
    device_active = state.connected and is_streaming
    return {
        "ok": True,
        "bridgeRunning": True,
        "serialConnected": device_active,
        "portOpened": state.connected,
        "isStreaming": is_streaming,
        "transport": state.active_transport,
        "desiredTransport": state.desired_transport,
        "serialPortPref": state.serial_port_pref,
        "bleAvailable": BLEAK_AVAILABLE,
        "bleName": state.connected_ble_name or state.ble_name_pref,
        "bleAddress": state.connected_ble_address or state.ble_address_pref,
        "channels": state.channels_spec,
        "enabledChannels": state.enabled_channel_numbers(),
        "lastError": state.last_error,
        "lastStatReply": state.last_stat_reply,
        "apiUrl": state.api_url,
        "lastSampleAgoSec": last_ago,
        "totalSamplesReceived": state.total_samples_received,
        "sampleRateHz": measured_rate_hz() if is_streaming else None,
        "expectedSampleRateHz": state.expected_sample_rate_hz,
        "droppedSamples": state.dropped_samples,
        "sessionDroppedSamples": state.session_dropped_samples,
        "deviceRestarts": state.device_restarts,
        "framesOk": parser_stats["frames_ok"],
        "crcErrors": parser_stats["crc_errors"],
        "uploadQueue": upload_queue.qsize(),
        "uploadBatchesSent": upload_stats["batches_sent"],
        "uploadBatchesFailed": upload_stats["batches_failed"] + upload_stats["batches_dropped"],
        "port": state.resolved_port,
        "baudrate": state.baudrate,
        "sessionId": state.session_id,
        "paused": state.paused,
        "currentPhase": state.current_phase,
        "bufferSize": len(batch_buffer),
    }


@app.get("/live")
def live_signal(since: int = 0, limit: int = 500):
    limit = max(10, min(limit, LIVE_BUFFER_MAX))
    now = time.time()
    last_ago = round(now - state.last_sample_time, 1) if state.last_sample_time else None
    is_streaming = (last_ago is not None and last_ago < 2.5) and state.connected
    device_active = state.connected and is_streaming

    with live_lock:
        snapshot = list(live_buffer)
        latest_idx = live_seq

    if since > 0:
        points_src = [p for p in snapshot if p[0] > since]
        if len(points_src) > limit:
            points_src = points_src[-limit:]
    else:
        points_src = snapshot[-limit:]

    recent = snapshot[-100:]
    channel_stats = build_channel_stats(recent)

    return {
        "ok": True,
        "serialConnected": device_active,
        "portOpened": state.connected,
        "isStreaming": is_streaming,
        "transport": state.active_transport,
        "desiredTransport": state.desired_transport,
        "channels": state.channels_spec,
        "enabledChannels": state.enabled_channel_numbers(),
        "bleAvailable": BLEAK_AVAILABLE,
        "lastError": state.last_error,
        "lastSampleAgoSec": last_ago,
        "sampleRateHz": measured_rate_hz() if is_streaming else None,
        "expectedSampleRateHz": state.expected_sample_rate_hz,
        "droppedSamples": state.dropped_samples,
        "sessionDroppedSamples": state.session_dropped_samples,
        "framesOk": parser_stats["frames_ok"],
        "crcErrors": parser_stats["crc_errors"],
        "port": state.resolved_port,
        "baudrate": state.baudrate,
        "sessionId": state.session_id,
        "paused": state.paused,
        "currentPhase": state.current_phase,
        "sampleRateLiveHz": 100,
        "latestIdx": latest_idx,
        "channelStats": channel_stats,
        "points": [[p[0], *p[1], *p[2]] for p in points_src],
    }


# ============================================
# Interactive CLI Thread (optional --interactive)
# ============================================

def interactive_cli_loop():
    print("[cli] Mode interaktif aktif. Ketik 'help' untuk daftar perintah.")
    while not shutdown_event.is_set():
        try:
            line = input("bridge> ").strip()
        except (EOFError, KeyboardInterrupt):
            shutdown_event.set()
            transport_stop_event.set()
            transport_wakeup_event.set()
            break
        if not line:
            continue
        parts = line.split()
        cmd = parts[0].lower()
        arg = parts[1] if len(parts) > 1 else None

        try:
            if cmd in ("help", "?"):
                print(
                    "Perintah:\n"
                    "  status                  - Tampilkan status bridge saat ini\n"
                    "  scan                    - Pindai port USB & perangkat BLE\n"
                    "  auto                    - Auto-detect USB XIAO (default)\n"
                    "  usb [COMx|auto]         - Hubungkan via kabel USB Serial\n"
                    "  ble [MAC|name]          - Hubungkan via Bluetooth LE\n"
                    "  sim                     - Jalankan simulator sEMG 1000 Hz\n"
                    "  disconnect              - Putuskan koneksi (mode standby)\n"
                    "  channels <all|auto|none|1,2,...> - Pilih channel yang dibaca\n"
                    "  stat                    - Kirim STAT ke board (USB)\n"
                    "  ges <1..12>             - Kirim kunci gesture HID (1..12)\n"
                    "  quit                    - Keluar dari bridge"
                )
            elif cmd == "status":
                h = health()
                print(json.dumps({
                    "transport": h["transport"],
                    "desired": h["desiredTransport"],
                    "port": h["port"],
                    "streaming": h["isStreaming"],
                    "rateHz": h["sampleRateHz"],
                    "channels": h["channels"],
                    "enabledChannels": h["enabledChannels"],
                    "sessionId": h["sessionId"],
                    "lastError": h["lastError"],
                }, indent=2))
            elif cmd == "scan":
                print("USB ports:", json.dumps(list_usb_ports(), indent=2))
                if BLEAK_AVAILABLE:
                    print("Scanning BLE (4s)...")
                    print("BLE devices:", json.dumps(scan_ble_devices(4.0), indent=2))
                else:
                    print("BLE unavailable (install 'bleak').")
            elif cmd == "auto":
                request_transport_switch("auto")
            elif cmd == "usb":
                request_transport_switch("usb", port=arg or "auto")
            elif cmd == "ble":
                if arg and ":" in arg:
                    request_transport_switch("ble", ble_address=arg)
                else:
                    request_transport_switch("ble", ble_name=arg or DEFAULT_BLE_NAME, ble_address="")
            elif cmd == "sim":
                request_transport_switch("sim")
            elif cmd == "disconnect":
                request_transport_switch("none")
            elif cmd == "channels" and arg:
                state.set_channels(arg)
            elif cmd == "stat":
                command_queue.put(("STAT", None))
                print("STAT queued.")
            elif cmd == "ges" and arg and arg.isdigit():
                command_queue.put(("GES", int(arg)))
                print(f"GES {arg} queued.")
            elif cmd in ("quit", "exit"):
                shutdown_event.set()
                transport_stop_event.set()
                transport_wakeup_event.set()
                break
            else:
                print(f"Perintah tidak dikenal: {line}. Ketik 'help'.")
        except Exception as e:
            print(f"[cli] Error: {e}")


# ============================================
# CLI Entrypoint
# ============================================

def parse_args():
    p = argparse.ArgumentParser(
        description="Agnostic Standalone sEMG Hardware Bridge (USB 1000 Hz / BLE 100 Hz / Simulator)",
    )
    p.add_argument(
        "--transport",
        choices=sorted(VALID_TRANSPORTS),
        default="auto",
        help="Input transport: auto (USB default when detected), usb, ble, sim, none (standby)",
    )
    p.add_argument("--serial-port", default=DEFAULT_SERIAL_PORT, help="USB COM port (e.g. COM19) or 'auto'")
    p.add_argument("--baudrate", type=int, default=DEFAULT_SERIAL_BAUDRATE, help="Serial baudrate (default: 2000000)")
    p.add_argument("--ble-name", default=DEFAULT_BLE_NAME, help="BLE device name prefix (default: XIAO-sEMG)")
    p.add_argument("--ble-address", default=None, help="Specific BLE MAC address to connect to")
    p.add_argument(
        "--channels",
        default="all",
        help="Channels to read/record: all | auto | none | comma list e.g. 1,2,3 (default: all)",
    )
    p.add_argument("--api-url", default=DEFAULT_API_URL, help="Target acquisition server base URL")
    p.add_argument("--host", default=DEFAULT_HOST, help="Local control API host (default: 127.0.0.1)")
    p.add_argument("--api-port", type=int, default=DEFAULT_API_PORT, help="Local control API port (default: 8000)")
    p.add_argument("--interactive", action="store_true", help="Enable interactive CLI prompt alongside HTTP control")
    return p.parse_args()


def main():
    args = parse_args()

    state.api_url = args.api_url.rstrip("/")
    state.desired_transport = args.transport
    state.serial_port_pref = args.serial_port
    state.baudrate = args.baudrate
    state.ble_name_pref = args.ble_name
    state.ble_address_pref = args.ble_address
    if normalize_channels(args.channels) is not None:
        state.channels_spec = normalize_channels(args.channels) or "all"

    threading.Thread(target=uploader_loop, daemon=True).start()
    threading.Thread(target=transport_supervisor_loop, daemon=True).start()
    if args.interactive:
        threading.Thread(target=interactive_cli_loop, daemon=True).start()

    print(f"[bridge] Local API server jalan di http://{args.host}:{args.api_port}")
    print(
        f"[bridge] Transport={state.desired_transport} | Port={state.serial_port_pref} | "
        f"Channels={state.channels_spec} | BLE={'ready' if BLEAK_AVAILABLE else 'unavailable'} | "
        f"Backend={state.api_url}"
    )

    config = uvicorn.Config(app, host=args.host, port=args.api_port, log_level="warning")
    server = uvicorn.Server(config)

    try:
        server.run()
    except KeyboardInterrupt:
        pass
    finally:
        print("\n[bridge] Menghentikan bridge, mengirim sisa buffer...")
        shutdown_event.set()
        transport_stop_event.set()
        transport_wakeup_event.set()
        flush_batch(force=True)
        wait_upload_idle(5.0)


if __name__ == "__main__":
    main()
