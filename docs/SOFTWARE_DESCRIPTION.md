# Software Description: semg-acquisition

🇬🇧 **English** · 🇲🇾 [Bahasa Malaysia](PENERANGAN_PERISIAN.md) · 🇮🇩 [Bahasa Indonesia](DESKRIPSI_PERANGKAT_LUNAK.md)

User Manual: [USER_MANUAL.md](USER_MANUAL.md) · [MANUAL_PENGGUNA_MS.md](MANUAL_PENGGUNA_MS.md) · [MANUAL_PENGGUNA.md](MANUAL_PENGGUNA.md)

---

## 1. Identification

| Item | Value |
|---|---|
| Name | sEMG Acquisition System (`semg-acquisition`) |
| Type | Full-stack web application, PostgreSQL database, and standalone Python hardware bridge for recording, auditing, and exporting labelled surface EMG datasets |
| Purpose | Guide participants through timed finger-palm gesture protocols, record 6 sEMG channels at 1000 Hz with millisecond phase labelling, audit signal quality, and package de-identified PhysioNet / GRABMyo WFDB datasets |
| Part of | Thesis *Machine Learning-Based sEMG Finger-Palm Gesture Classification for One-Handed Mixed Reality Text Input* (Universiti Teknikal Malaysia Melaka) |
| Languages | TypeScript (Next.js 16 / React 19 / Tailwind CSS v4), Python 3 (FastAPI / pyserial / bleak), SQL (PostgreSQL 16 + Prisma 7). UI and documentation available in **English, Bahasa Malaysia, and Bahasa Indonesia** (extensible via `lang/*.json`). |
| Hardware | Seeed Studio XIAO nRF52840 / XIAO nRF52840 Sense (firmware in `semg-device`) + 6 × analog sEMG modules powered at 3.3 V |
| Copyright holder | Meizano (2026) |
| License | To be provided prior to public release (dataset exporter supports CC BY 4.0, ODC-By 1.0, or placeholder). |

---

## 2. System Architecture

```text
 6x Analog sEMG (A0..A5) ──> Seeed XIAO nRF52840 Sense (semg-device firmware v2)
                               TIMER4 ─PPI─> SAADC (6 ch, 12-bit, 1000 Hz)
                               USB Serial (1000 Hz binary frames, CRC-16)
                                  or BLE "XIAO-sEMG" (100 Hz RMS windows)
                                          │
                                          ▼
                       emg_bridge.py (Standalone FastAPI :8000)
                         • CLI flags, --interactive REPL, or Dashboard HTTP control
                         • Auto / USB / BLE / Simulator transport + channel masking
                         • CRC verification, monotonic sampleIndex, phase & transition tagging
                         • Live 100 Hz ring buffer (/live) + batched DB uploader (1000 samples/batch)
                                          │
                                          ▼
                       Next.js 16 Web App (:3000) ◄──► PostgreSQL 16 (emg_db)
                         • Admin Dashboard, Device Check, Gestures & Rest Media, Config & Themes
                         • Researcher Control Panel + Auto-Connect Participant Screen
                         • Completeness Audit, Windowed Waveform Viewer, Backup/Import/Merge
                         • PhysioNet / GRABMyo WFDB Format-16 (.hea/.dat) ZIP Dataset Exporter
```

The **web app is the single master clock** for the protocol (`PREPARATION → ACTION → REST`). The microcontroller firmware only counts samples at hardware timer precision; `emg_bridge.py` converts the hardware sample counter into a monotonic `sampleIndex` (`1 sample = 1 ms` at 1000 Hz) and attaches the active protocol phase plus a 50 ms transition guard (`isTransition`).

---

## 3. Core Capabilities

1. **Multilingual UI & Dynamic Language Discovery (`lang/*.json`):**
   - Ships with **English (`en.json`)**, **Bahasa Malaysia (`ms.json`)**, and **Bahasa Indonesia (`id.json`)** (642 keys with 100% parity).
   - Adding a new language only requires dropping a new `<code>.json` file into `lang/`; the app discovers it automatically.
   - Gestures support optional per-language display names (`gesture-labels.json`) while preserving canonical `Gesture.name` values for downstream ML (`P1–P12`) mapping.

2. **Themes, Light/Dark Modes & Ergonomic Layout:**
   - Supports **Dark**, **Light**, and **System** modes with 9 color presets (*Bio-Teal, Clinical Blue, Emerald Scope, Indigo Academic, High-Contrast, Monokai Dark Soda, Crimson Pulse, Solar Amber, Sunset Copper*) persisted in `settings.json`.
   - Includes a **Keep Signal Plots Dark in Light Mode** toggle, retractable Admin sidebar, and collapsible large panels.

3. **Gesture & Rest Phase Media Management (`/admin/gestures`):**
   - Supports uploading **either a Video (`MP4`, `WebM`, `OGG`) or an Image (`PNG`, `JPG`, `WebP`, `GIF`, `AVIF`)** for every gesture AND for the **Rest Phase (Relaxation Guide)**.
   - Uploaded media is served immediately via `/api/media/[filename]` with HTTP `206` Range streaming (works in production mode without rebuild/restart).
   - Video thumbnails automatically extract the **middle frame (`duration / 2`)** via `VideoMidThumbnail.tsx`; images render directly.

4. **Agnostic Standalone Hardware Bridge & Device Diagnostics (`/admin/device`):**
   - `emg_bridge.py` runs standalone via CLI or `--interactive` shell and can also be started, stopped, switched, or configured from the Admin Dashboard (`BridgeControlPanel.tsx`).
   - Supports **Auto (USB default)**, **USB Cable (1000 Hz)**, **Bluetooth LE (`XIAO-sEMG`, 100 Hz)**, and **Simulator (1000 Hz)**, plus per-channel read/record masking (`all`, `auto`, `none`, or individual channels `1..6`).
   - `/admin/device` provides a real-time 6-channel oscilloscope, sampling-rate monitor, CRC/drop integrity counter, per-channel contact/clipping health cards, and electrode grid guide.

5. **Guided Session Workflow (Researcher Control Panel & Participant Screen):**
   - **Create New Session (`/admin/sessions/new`):** Enforces mandatory biodata (`Participant ID`, `Age`, `Gender`, `Dominant Hand` with radio cards) and provides an inline **Draggable Reorderable Execution Order Ladder**.
   - **Researcher Control Panel (`/admin/sessions/[id]`):** Controls **Start**, **Pause / Continue** (freezes timer and bridge recording cleanly), **Restart**, **Previous / Select Gesture**, and **Cancel Session** (removes unstarted/running session while preserving already completed gestures). Displays a live mirror of the Participant Screen state, live 6-channel EMG plot, and an immediate end-of-session **Data Summary & Direct Completeness Audit**.
   - **Participant Screen (`/session` & `/session/[id]`):** Auto-connects to the researcher's active session from the home page (with immediate manual Session ID fallback and a clickable **Session ID switcher**). Features vivid royal-blue `PREPARATION` with `"ACTION EXAMPLE"` overlay, locked-height media frame (eliminating vertical layout shift across resolutions), in-RAM `blob:` video preloading for instant Rep 1 playback, and a responsive large-display layout (enlarged centered video/timer + compact right-side signal confirmation panel).

6. **Sampling-Rate-Aware Audit, Windowed Waveform Viewer, Backup & Merge (`/admin/status`):**
   - Logs active `transport` and `expectedSampleRateHz` in `SESSION_START` event metadata.
   - Computes `measuredSampleRateHz` and evaluates completeness against the rate-matched target (**50,000 samples** for 5 s × 10 reps at 1000 Hz; legacy 200 Hz → 10,000; BLE 100 Hz → 5,000), flagging `>10%` frequency deviations.
   - **Full-Session Signal Viewer (`SessionSignalModal.tsx`):** Min-max overview + 1:1 1000 Hz drag-zoom across the entire recording, with a **Windowing: ON / OFF** toggle displaying labeled `PREP`, `ACTION #1..N`, and `REST #1..N` shaded regions and clickable jump chips.
   - **Delete All Sessions (with Backup Offer):** Confirmation `<dialog>` offering a one-click participant `.json` backup before permanently deleting all sessions for a participant.
   - **Portable Backup Export, Import & Participant Merge (`BackupMergeModal.tsx`):** Streaming `semg-acquisition-backup-v1` JSON export (single participant or full DB), dry-run preview import with per-participant Keep/Merge/Custom-ID remapping and duplicate handling (`skip` / `clone`), plus direct Source → Target participant merging.

7. **PhysioNet / GRABMyo Dataset Exporter (`/admin/dataset`):**
   - Exports a self-contained `.zip` archive following the **GRABMyo v1.1.0 (PhysioNet)** layout:
     - `Session<S>/session<S>_participant<P>/session<S>_participant<P>_gesture<G>_trial<T>.hea` & `.dat` (standard WFDB Format 16, 6 channels `A0..A5`, 12-bit ADC counts, exact 16-bit channel checksums)
     - `RECORDS`, de-identified `subject-info.csv` (with `Average` and `SD` rows; names and timestamps stripped), `MotionSequence.txt`, `gestures.csv`, synchronized `readme.txt` & `LICENSE.txt`, `CONVERSION.json`, `QUALITY_REPORT.json`, `physionet_load_example.py`, `SHA256SUMS.txt`, and optional `csv/` copy.
   - Includes a live **PhysioNet Readiness Checklist** validating WFDB structure, de-identification, uniform sampling rate, license selection, ethics approval, and author contact details.

---

## 4. Repository Components

| Path | Role |
|---|---|
| `app/` | Next.js 16 App Router pages, UI components, and REST API routes |
| `app/lib/wfdb.ts`, `app/lib/zip.ts` | Pure TypeScript PhysioNet WFDB Format-16 writer and PKZIP + SHA-256 builder |
| `app/lib/media.ts`, `app/api/media/[filename]/` | Unified image/video media helpers and HTTP `206` Range media server |
| `app/lib/i18n-server.ts`, `lang/*.json` | Dynamic file-based trilingual i18n engine (`en`, `ms`, `id`) & `settings.json` persistence |
| `emg_bridge.py` | Agnostic standalone hardware bridge (USB / BLE / Simulator, FastAPI `:8000`, CLI & HTTP control) |
| `prisma/schema.prisma` | PostgreSQL schema (`Admin`, `Gesture`, `SessionConfig`, `Session`, `EventLog`, `EmgRecord`) |
| `public/videos/` | Uploaded gesture & rest phase media (videos and images) |
| `docs/` | Trilingual software descriptions, user manuals, and setup/USB guides |

---

## 5. Verification Status (2026-12-14)

| Area | Status |
|---|---|
| Seeed XIAO nRF52840 Sense firmware v2 (`COM19`) | **Verified PASS** — 65 s Phase 0 test: `1000.0 Hz`, `0` drops, `0` CRC errors; USB & BLE both verified live |
| Production web app (`npm run build && npm run start`) | **Verified PASS** — PostgreSQL 16 `emg_db` (~24.5M rows), sub-100 ms audited APIs, zero dev-compile lag |
| Sampling-rate-aware audit & windowed waveform viewer | **Verified PASS** — 1000 Hz (50,000 target), legacy 200 Hz (10,000 target), and anomaly detection tested on live DB |
| Backup Export / Import Preview / Merge / Delete APIs | **Verified PASS** — streaming JSON export + dry-run preview validated on live records |
| PhysioNet / GRABMyo WFDB `.zip` Export | **Verified PASS** — CRC `testzip()`, 100% `SHA256SUMS.txt` match, byte-for-byte WFDB `.hea`/`.dat` checksum verification |

---

## 6. Security & Privacy

- Change the default admin password (`admin` / `admin123`) before collecting real participant data.
- Never commit `.env`, database dumps, JSON backups, or un-anonymized recordings to Git.
- Always enable **De-identification** when exporting datasets for PhysioNet or external sharing so participant names and raw timestamps are stripped.
