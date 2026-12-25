# User Manual: semg-acquisition

🇬🇧 **English** · 🇲🇾 [Bahasa Malaysia](MANUAL_PENGGUNA_MS.md) · 🇮🇩 [Bahasa Indonesia](MANUAL_PENGGUNA.md)

Software Description: [SOFTWARE_DESCRIPTION.md](SOFTWARE_DESCRIPTION.md) · [PENERANGAN_PERISIAN.md](PENERANGAN_PERISIAN.md) · [DESKRIPSI_PERANGKAT_LUNAK.md](DESKRIPSI_PERANGKAT_LUNAK.md) · MCP Guide: [MCP_GUIDE.md](MCP_GUIDE.md)

---

## 1. Prerequisites & Wiring

**Hardware**
- Seeed Studio XIAO nRF52840 or XIAO nRF52840 Sense flashed with `semg-device` firmware (`acquisition/emg_1khz`)
- 6 × analog sEMG sensor modules powered from **3V3** (never 5 V)
- USB-C data cable (or Bluetooth LE `XIAO-sEMG` for wireless check); prefer running the laptop on battery during recording to minimize 50 Hz mains noise

**Software**
- Windows 10/11 PC with **Node.js 20+**, **Python 3.10+**, and **PostgreSQL 16**

**Sensor Pin Mapping**

| Channel | XIAO Pin | Database Columns | Forearm Row (Right Palm Side) |
|---|---|---|---|
| CH1 | `A0` | `r1`, `p1` | Row 1 (4 cm from wrist crease) |
| CH2 | `A1` | `r2`, `p2` | Row 1 |
| CH3 | `A2` | `r3`, `p3` | Row 1 |
| CH4 | `A3` | `r4`, `p4` | Row 2 (toward elbow) |
| CH5 | `A4` | `r5`, `p5` | Row 2 |
| CH6 | `A5` | `r6`, `p6` | Row 2 |
| VCC / GND | `3V3` / `GND` | — | Common 3.3 V & GND |

---

## 2. Database & Web App Setup

1. Create the PostgreSQL database:
   ```powershell
   psql -U postgres -c "CREATE DATABASE emg_db;"
   ```
2. Install web packages and copy `.env.example` to `.env` (never commit `.env`):
   ```powershell
   npm install
   copy .env.example .env
   ```
   ```env
   DATABASE_URL="postgresql://postgres:<password>@localhost:5432/emg_db"
   JWT_SECRET="<long-random-secret>"
   MCP_API_KEY="" # optional: only needed for remote LAN LLM / XR access to /api/mcp
   ```
3. Push schema, generate Prisma client, and seed defaults (default admin, active config, and all 12 gestures — strictly non-destructive):
   ```powershell
   npm run db:setup
   ```
   *(You can also inspect or apply the standalone PostgreSQL DDL directly via `psql -U postgres -d emg_db -f prisma/schema.sql`, then run `npx prisma generate` and `npm run db:seed`. Never run `prisma migrate reset` on a database containing recordings.)*

4. **Start in Production Mode (Recommended — Fast, Zero Compile Lag):**
   - **One-click Windows launcher:** double-click **`start-app.bat`** (auto-checks prerequisites, starts `emg_bridge.py` + `npm run start`, opens `/admin`; supports `--rebuild`, `--sim`, `--ble`, `--usb`, `--no-bridge`). Stop cleanly with **`stop-app.bat`**.
   - **Manual terminal:**
     ```powershell
     npm run build
     npm run start
     ```
     *(For code development only, use `npm run dev`.)*
5. Open **http://localhost:3000/admin**. Default credentials on first run are `admin` / `admin123` — **change this password before collecting participant data**.

---

## 3. Running & Controlling the Hardware Bridge (`emg_bridge.py`)

Set up the Python environment once:
```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

The bridge is **standalone and agnostic** — control it from either the **CLI** or the **Admin Dashboard**:

- **Option A — Dashboard Control:** Open `/admin/device` or `/admin`, click **Start Bridge**, choose **Auto (USB Default)**, **USB Cable (1000 Hz)**, **Bluetooth (BLE 100 Hz)**, or **Simulator (1000 Hz)**, pick the COM port or scan BLE, and toggle which channels (`CH1–CH6`) to read/record.
- **Option B — Standalone CLI:**
  ```powershell
  # Auto-detect XIAO USB (1000 Hz default)
  python emg_bridge.py --transport auto

  # Specific USB COM port + specific channels
  python emg_bridge.py --transport usb --serial-port COM19 --channels 1,2,3,4,5,6

  # Wireless Bluetooth LE (100 Hz RMS)
  python emg_bridge.py --transport ble --ble-name XIAO-sEMG

  # Synthetic 1000 Hz simulator (testing without hardware)
  python emg_bridge.py --transport sim

  # Interactive CLI shell (switch transport/channels live via terminal)
  python emg_bridge.py --interactive
  ```

---

## 4. Pre-Recording Device Check (`/admin/device`)

Before every participant session, open **Device Check** (`/admin/device`):
1. Confirm status is **ONLINE STREAMING** and **Sampling Rate** is **990 – 1010 Hz** (for USB) with `0` CRC errors and `0` dropped samples.
2. Ask the participant to relax, then clench their fist / flex each finger:
   - Verify baselines sit near **1700–2200 ADC counts** (no channels pegged at `0` or `4095`).
   - Confirm each channel badge reads **OK** (not **FLAT / WEAK** or **CLIP / RAIL**).

---

## 5. Language, Theme & Protocol Configuration (`/admin/config`)

1. **Language:** Switch between **English**, **Bahasa Malaysia**, and **Bahasa Indonesia** from the sidebar or `/admin/config`.
   - *Adding a new language:* copy `lang/en.json` to `lang/<code >.json` (for example `lang/sg.json`), edit `"lang.name"` and translated values, and reload — the new language appears automatically.
2. **Theme, Color Mode & XR Accessibility:** Choose **Dark**, **Light**, or **System**, pick from 9 color presets (*Bio-Teal*, *Monokai Dark Soda*, *Crimson Pulse*, *Solar Amber*, etc.), toggle **Keep Signal Plots Dark in Light Mode**, and optionally enable **XR & Large-Target Accessibility Mode** (`>= 44×44 px` hit targets & thick focus rings for XR gaze/hand-raycast and assistive devices). Settings save to `settings.json`.
3. **Timer Protocol:** Configure `Preparation` (default `3 s`), `Action` (default `5 s`), `Rest` (default `3 s`), `Repetitions` (default `10×`), Morning/Afternoon cutoff hour, and minimum muscle rest interval. Activate one configuration.

---

## 6. Managing Gestures & Rest Phase Media (`/admin/gestures`)

1. **Edit Rest Phase Media:** At the top of `/admin/gestures`, open **Rest Phase Media (Relaxation Guide)**.
   - Choose **Video or Image**, **Video**, or **Image**, pick your file (`MP4/WebM/OGG` or `PNG/JPG/WebP/GIF/AVIF`), inspect the preview, and click **Save Rest Media**.
   - You can also click **Reset Default Video** (`/videos/hand_relax.mp4`) or **Use Built-in Screen**.
2. **Add / Edit Gestures:** Click **Add Gesture** or **Edit** on any card.
   - Keep **Canonical Gesture Code / Name** aligned with the ML class table (`Telunjuk Atas` … `Kelingking Bawah`).
   - Optionally fill localized display names for each available language (leaving a language blank falls back to the Primary Display Label).
   - Upload either a **Video** (automatically shows its middle frame as thumbnail) or an **Image**.

---

## 7. Running a Recording Session

### Step A — Create New Session (`/admin/sessions/new`)
1. Choose **Morning Session** or **Afternoon Session**.
2. Fill mandatory participant fields: **Participant ID**, **Age**, **Gender** (radio), and **Dominant Hand** (radio), plus optional Name and Clinical Notes.
3. Click gesture cards to select 1 or all 12 gestures.
4. Drag rows in the **Execution Order Ladder** (or use `↑` / `↓`) to customize the exact recording sequence, then click **Create Sequential Session(s)**.

### Step B — Open Participant Screen
1. On the participant monitor, open **http://localhost:3000/** and click **Start Session** (`/session`).
2. It **auto-connects** to the researcher's active session (verify the matching Session ID shown on screen). If needed, click the **Session ID badge** at any time to switch active sessions or enter an ID manually.
3. On large displays, the video and timer stay **enlarged and centered** while the compact 6-channel confirmation plot appears on the **right side**.

### Step C — Control from Researcher Control Panel (`/admin/sessions/[id]`)
- **Start Session:** Begins the 3-2-1 countdown (showing the gesture thumbnail), then cycles royal-blue **PREPARATION** (`ACTION EXAMPLE`) → emerald **ACTION** → amber **REST**.
- **Pause / Continue:** Freezes both the participant timer and `emg_bridge.py` recording seamlessly until resumed.
- **Restart:** Clears samples for the current gesture only and resets it to Repetition #1 (other gestures stay intact).
- **Previous / Select Gesture:** Jump to any gesture in the participant's sequence.
- **Cancel Session (top button):** Safely removes an unstarted or mistakenly started session while preserving all previously completed gestures.
- **Action Signal Warning (`Action Guard: ON / OFF`):** Toggle in the Researcher Control Panel (or Participant Screen top bar; syncs live and persists in `settings.json`). While ON during recording, it calibrates the `PREPARATION`/`REST` baseline and alerts immediately in **rose** if the sensor disconnects or clips/flatlines (`NO DATA` / `SENSOR FAULT` with affected pins `A0–A5`), or in **amber** if the signal during `ACTION` looks like `REST` (`ACTION RMS < 1.25× REST baseline` after a `650 ms` reaction grace window), while tracking flagged repetition numbers.
- **Live Monitor & End-of-Session Audit:** Watch the participant screen state in real time; when finished, review the immediate **Data Summary & Direct Completeness Audit** (including `Action ≈ Rest` / `Sensor Fault` badges) right below the controls.

---

## 8. Completeness Audit, Windowing & Participant Deletion (`/admin/status`)

1. Select a participant to review all 12 gestures.
2. **Sampling-Rate-Aware Targets:**
   - At **1000 Hz**, 5 s × 10 reps expects **50,000 ACTION samples** (5,000/rep).
   - Legacy **200 Hz** recordings are evaluated against **10,000 samples**; **100 Hz BLE** against **5,000 samples**.
   - Each gesture displays `measured Hz / nominal Hz` and flags `>10%` rate deviations.
   - Toggle **Action Signal Warning: ON / OFF** in the audit header to highlight gestures where recorded `ACTION` looks like `REST` (`Action ≈ Rest (ratio×)`) or where electrodes clipped/flatlined (`Sensor Fault`).
3. **Full-Session Signal Viewer & Windowing:** Click **Signal** on any gesture row.
   - Toggle **Windowing: ON / OFF** to show or hide labeled `PREP`, `ACTION #1..N`, and `REST #1..N` shaded regions and clickable jump chips.
   - Toggle **Action Guard: ON / OFF** to highlight flagged `ACTION #k` windows with amber/rose diagonal hatching, `⚠ ACT #k ≈REST` / `FAULT` labels, minimap markers, and a summary banner.
   - Drag horizontally across the waveform to zoom down to 1:1 1000 Hz resolution; switch between **Envelope (p1–p6)** and **Raw ADC (r1–r6)**.
4. **Retake:** Click **Retake** on any incomplete gesture to create a single-gesture retake session with the same participant biodata.
5. **Delete All Sessions (with Backup Offer):** Click **Delete All Sessions** on the participant banner. The confirmation dialog prominently offers **Download Participant Backup (.json)** first before confirming permanent deletion.

---

## 9. Backup Export, Import & Participant Merge

On `/admin/status`, click **Backup / Import / Merge**:
- **Export Backup:** Download a portable `semg-acquisition-backup-v1` JSON file for the selected participant or the entire database.
- **Import Backup:** Upload a backup JSON (or external-app JSON), inspect the dry-run preview (participants, sessions, duplicate count, EMG sample count), choose whether to **Keep original ID**, **Merge into an existing participant**, or assign a **Custom ID**, choose duplicate strategy (**Skip duplicates** or **Import as copy**), and click **Import Backup Now**.
- **Merge Participants:** Move all sessions from a Source participant into a Target participant (with optional biodata alignment) when combining records imported from another database.

---

## 10. Exporting a PhysioNet / GRABMyo Dataset (`/admin/dataset`)

1. Open **Dataset Export** (`/admin/dataset`) from the Admin sidebar.
2. Select participants (click **1000 Hz Only** to filter out legacy 200 Hz sessions).
3. Review **WFDB & PhysioNet Packaging Rules**:
   - Keep **De-identify participants** enabled (`P01, P02...`; strips names & raw timestamps).
   - Keep **1000 Hz Only**, **Completed sessions only**, **Include REST (Gesture 13)**, and **Drop transition guard samples** enabled for a clean publication release.
   - Optionally check **Include de-identified working CSV copy** for direct `semg-pp-ml` training.
4. Fill in **Dataset Title**, **Version**, **License** (`CC BY 4.0` or `ODC-By 1.0`), **Author**, **Email**, **Institution**, and **Ethics Approval**.
5. Check the live **PhysioNet Readiness Checklist** on the right, then click **Export PhysioNet Dataset (.zip)**.
6. Verify locally with Python (`pip install wfdb`):
   ```powershell
   # Inside the extracted ZIP folder
   python physionet_load_example.py
   ```

---

## 11. LLM & XR Control via MCP Server

The application includes a built-in **Model Context Protocol (MCP)** server with **26 typed tools**, **10 resources**, and **2 guided prompts** (full config & tool reference in [MCP_GUIDE.md](MCP_GUIDE.md)):

- **Streamable HTTP (for LAN LLMs & XR headsets):** `http://127.0.0.1:3000/api/mcp`
  - **Localhost (`127.0.0.1` / `::1`)** works without a token.
  - **Remote / LAN / XR clients** must set `MCP_API_KEY` in `.env` and send `Authorization: Bearer <MCP_API_KEY>`.
- **`stdio` Transport (for Desktop LLM Clients — Antigravity, Claude Desktop, Cursor, Gemini CLI):**
  ```powershell
  npm run mcp
  ```
- **What an LLM or XR assistant can do:**
  - **Hardware & Bridge:** check health (`get_hardware_status`), scan USB/BLE (`list_bridge_devices`), start/stop/connect/disconnect bridge, and mask channels (`set_bridge_channels`).
  - **Session & Protocol Control:** create ordered session batches (`create_session_batch`), start/pause/resume/abort/restart/focus/cancel sessions (`control_session`, `cancel_session`), create/edit timing protocols (`create_or_update_config`), edit gestures & multilingual labels (`create_or_update_gesture`), and toggle settings (`update_app_settings`).
  - **Audits, Reports & Exports:** audit all 12 gestures (`audit_participant`), inspect per-window `ACTION ≈ REST` flags (`get_session_signal_summary`), generate Markdown/HTML quality reports (`generate_audit_report` → `exports/reports/`), export session CSV/JSON (`export_session_data` → `exports/sessions/`), and build PhysioNet WFDB `.zip` archives (`export_physionet_dataset` → `exports/physionet/`).
- **Safety Guardrails:** Destructive actions (`cancel_session`, `restart`, `merge_participants`) require explicit `confirm: true`; renaming canonical `Gesture.name` requires `confirmRenameCanonical: true`.

---

## 12. Accessibility & XR Operation (WAI-ARIA / WCAG 2.2 AA)

- **Keyboard & Screen Readers (NVDA, JAWS, VoiceOver, TalkBack):**
  - Press `Tab` on page load to reveal the **Skip to main content** link.
  - All modals use native `<dialog>` (`Esc` closes and restores focus to the opener); all forms use explicit `<label>` and `<fieldset>/<legend>` semantics; all data tables include captions and `<th scope="col">`.
  - The Participant Screen announces countdowns and phase transitions (`PREPARATION`, `ACTION`, `REST`) politely and announces `Action Signal Warning` / disconnect faults assertively via a centralized live-region announcer (without timer spam).
  - Live and recorded `<canvas>` plots expose `role="img"` plus text summaries for assistive technologies.
- **Visual & Motion Comfort:** Automatically honors OS `prefers-reduced-motion` and Windows High Contrast (`forced-colors: active`), plus the built-in **High-Contrast** theme preset.
- **XR Spatial Browsers (Quest, visionOS, Android XR, WebXR):**
  - Enable **XR & Large-Target Accessibility Mode** in `/admin/config` (or via MCP `update_app_settings`) to enlarge interactive buttons/inputs to `>= 44×44 px` with high-visibility focus rings for eye-gaze / hand-raycast selection and voice Label-in-Name commands.

---

## 13. Troubleshooting

| Symptom | Cause & Fix |
|---|---|
| Bridge shows **Bridge Offline** | Start `emg_bridge.py` via Dashboard (**Start Bridge**) or terminal (`python emg_bridge.py --transport auto`). |
| Port disconnected / busy | Close Arduino Serial Monitor or any second `emg_bridge.py` process; verify USB-C is a data cable. |
| Sampling rate deviates from 1000 Hz | Confirm board runs `semg-device` firmware v2 (`emg_1khz`) via USB (BLE is 100 Hz by design). |
| **ACTION ≈ REST** warning triggers during recording | Participant contraction was too weak or electrodes have poor contact; check `/admin/device` or mute temporarily via **Action Guard: OFF**. |
| Remote `/api/mcp` returns HTTP `401` | Set `MCP_API_KEY` in `.env`, restart Next.js, and pass `Authorization: Bearer <MCP_API_KEY>` (localhost works without a token). |
| App feels slow in dev mode | Run production mode (`start-app.bat` or `npm run build && npm run start`) instead of `npm run dev`. |
| Missing Prisma client error | Run `npx prisma generate` (or `npm run db:setup`). |
| Participant screen shows no active session | Open the session in Researcher Control Panel (`/admin/sessions/[id]`), or enter the Session ID manually. |
