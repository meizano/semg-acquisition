# Software description: semg-acquisition

## 1. Identification

| Item | Value |
|---|---|
| Name | sEMG Acquisition System (semg-acquisition) |
| Type | Web application with a database and a Python serial bridge, for recording labelled surface EMG sessions |
| Purpose | Guide a participant through gesture protocols, record six sEMG channels at 1000 Hz with the protocol phase on each sample, and store and export the recordings |
| Part of | Thesis "Machine Learning-Based sEMG Finger-Palm Gesture Classification for One-Handed Mixed Reality Text Input" (Universiti Teknikal Malaysia Melaka) |
| Languages | TypeScript (Next.js web app), Python 3 (bridge), SQL (PostgreSQL). User interface and some documentation in Bahasa Indonesia. |
| Repository | https://github.com/raygums/sEMG (branch `test2` at the time of writing; the remote and the branch should be confirmed before registration) |
| Copyright holder | [Name of copyright holder, to be filled in] |
| License | [To be decided. No LICENSE file is in the repository yet.] |

## 2. Functions

1. **Protocol and gestures.** An admin defines the 12 finger-palm gestures, uploads an instruction video for each, and sets the protocol timing (preparation, action and rest durations, number of repetitions) and one active configuration.
2. **Participants and sessions.** Records participants, creates sessions, and keeps a history of sessions with their sample counts.
3. **Guided session.** The session screen counts down and cycles Preparation, Action and Rest for the configured repetitions. It tells the bridge the current phase in real time.
4. **Serial bridge.** `emg_bridge.py` reads the binary frames sent by the XIAO board over USB (one frame every 10 ms, 10 samples per frame, about 37 KB/s), checks the CRC of each frame, assigns a sample index and the current phase to every sample, and uploads the samples in batches to the web app. It also serves a health endpoint.
5. **Storage and export.** Samples are stored in PostgreSQL (one row per sample). Sessions can be exported as CSV or JSON.
6. **Health and verification.** The bridge reports the sampling rate, dropped samples and CRC errors, so a recording can be checked before use.

The firmware (in `semg-device`) only counts samples. The web app is the only clock for the protocol.

## 3. Components

| Path | Content |
|---|---|
| `app/` | Next.js 16 app: admin panel, session runner, API routes |
| `prisma/schema.prisma` | Database schema (sessions, participants, gestures, configurations, EMG samples) |
| `emg_bridge.py` | Serial reader, frame parser, phase labelling, uploader, health endpoint |
| `requirements.txt` | Python packages for the bridge |
| `public/videos/` | Gesture instruction videos |
| `analysis/` | Analysis scripts (not part of the core system; untracked in the working copy) |
| `emg_gateway_v2.py` | Legacy Bluetooth (BLE) gateway from the earlier design. Not used by the current Serial flow. Kept in the repository; see section 8. |
| `setup-windows.bat`, `install-prisma.bat`, `upgrade-node.bat`, `reset-pg-password.ps1` | Windows setup helpers |
| `docs/` | User manual (Bahasa Indonesia), setup guide, USB recording guide |

The firmware is not in this repository. It moved to `semg-device` (`acquisition/emg_1khz/emg_1khz.ino`, commit `d12a963`).

## 4. Inputs and outputs

- **Inputs:** six analogue EMG channels (A0 to A5) on the XIAO board, through the firmware; participant and session details and phase timing entered in the web app.
- **Stored data:** one row per sample with session id, sample index (1 ms apart), elapsed time, phase (PREPARATION, ACTION, REST), a transition flag for the first 50 ms after a phase change, six raw 12-bit values (`r1` to `r6`), six envelope values (`p1` to `p6`) and the gesture name.
- **Outputs:** CSV and JSON exports of sessions; health information from the bridge.

## 5. Technology and dependencies

- Node.js 20 or later (tested on 24), Next.js 16, Prisma, PostgreSQL 16.
- Python 3 with the packages in `requirements.txt` (FastAPI, pyserial and related packages).
- Hardware: Seeed XIAO nRF52840 Sense, six analogue EMG sensor modules powered at 3.3 V.

## 6. Security and data protection

- A default administrator account (`admin` with password `admin123`) is created on the first visit to the admin panel. **It must be changed before any real use.**
- The database connection string and the JWT secret are kept in a local `.env` file, which is not committed.
- Recordings contain personal data of research participants. They are not stored in the repository.

## 7. Status and verification

| Item | Status |
|---|---|
| Web app and bridge: code | Written and reviewed by reading. Not yet run end to end in a browser against PostgreSQL. |
| Database migration (`EmgRecord`) | Not yet applied to a real PostgreSQL database. |
| Local API (bridge port 8000) | Not yet tested with requests from the session screen. |
| Transition guard (50 ms) | Estimate only; not calibrated against measured delays. |
| Firmware | Compiles (checked in `semg-device`). **Not yet verified on the physical board** (timing, dropped samples, CRC). |
| Recording a real participant | Not done |

The working copy is not clean: `PANDUAN_MEMULAI.md` and `package-lock.json` have uncommitted changes, and `analysis/` is untracked.

## 8. Limitations and known issues

- Recordings made before the 1000 Hz firmware (about 150 Hz, 10-bit ADC, interleaved columns) are not compatible with the current data format.
- The Python bridge must be the only program using the serial port.
- `emg_gateway_v2.py` is a legacy BLE gateway. It writes a different payload to the same endpoint as the current bridge, so it must not run at the same time. Confirm it is not used, or remove it.
- Some API routes and pages may still reference the old `EmgSample` and `GatewayEvent` models. These have not been audited (see `AGENTS.md`).
- The interface is in Bahasa Indonesia and the operator documentation is partly in Bahasa Indonesia.

## 9. Authorship and development

- Developed for postgraduate research at Universiti Teknikal Malaysia Melaka with contributions from student developers. AI assistance (Claude, by Anthropic) was used for parts of the code and documentation, as stated in the README.
- Copyright holder: [Name, to be filled in]. Date of first release: [to be filled in].

## 10. Related software

- `semg-device`: firmware for the board.
- `semg-pp-ml`: trains and evaluates the classifier on the recordings.
