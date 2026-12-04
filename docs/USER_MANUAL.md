# User manual: semg-acquisition

Bahasa Indonesia: [MANUAL_PENGGUNA.md](MANUAL_PENGGUNA.md)

This manual covers setting up the web app and the bridge, recording a session, and checking the recording. Flash the firmware from `semg-device` first; its manual (`docs/USER_MANUAL.md` there) has the steps.

Operator documentation in Bahasa Indonesia is in `docs/PANDUAN_MANUAL_PENGGUNAAN_SISTEM.md`, and setup on a new PC is in `docs/SETUP-ON-NEW-PC.md`.

## 1. What you need

- Seeed XIAO nRF52840 Sense with the firmware from `semg-device` flashed
- Six "Hello sEMG" analogue EMG modules, powered from **3V3** (never 5 V)
- USB-C data cable (not charge-only); the laptop preferably on battery to reduce mains interference
- Windows PC with Node.js 20 or later, Python 3, and PostgreSQL 16

## 2. Wire the sensors

| Sensor | XIAO pin |
|---|---|
| Channel 1 signal | A0 |
| Channel 2 signal | A1 |
| Channel 3 signal | A2 |
| Channel 4 signal | A3 |
| Channel 5 signal | A4 |
| Channel 6 signal | A5 |
| All sensor VCC | 3V3 |
| All sensor GND | GND |

Channel *n* is stored as `r<n>` (raw) and `p<n>` (envelope). If a module only runs on 5 V, use a voltage divider on its output. A4 and A5 are also the I²C pins; do not connect anything else to them.

## 3. Set up the database

1. Install PostgreSQL 16 and note the password for the `postgres` user.
2. Create the database:
   ```bash
   psql -U postgres -c "CREATE DATABASE emg_db;"
   ```
3. In the project folder, install the web app packages:
   ```bash
   npm install
   ```
4. Create a `.env` file in the project folder (it is not committed):
   ```env
   DATABASE_URL="postgresql://postgres:<your-password>@localhost:5432/emg_db"
   JWT_SECRET="<a long random string>"
   ```
5. Create the tables and the Prisma client:
   ```bash
   npx prisma db push
   npx prisma generate
   ```

Use `prisma db push`, not `prisma migrate dev`. Never run `prisma migrate reset` on a database that holds recordings: it deletes every table.

To restore a backup (a `pg_dump` custom-format file):
```bash
pg_restore -U postgres -d emg_db --no-owner emg_db_full_YYYY-MM-DD.dump
npx prisma generate
```

## 4. Start the web app

```bash
npm run dev
```

Open http://localhost:3000/admin. On the first visit an admin account is created with the username `admin` and the password `admin123`. **Change the password straight away.**

Then, in the admin panel:

1. **Gesture:** add the 12 gestures and upload an instruction video for each.
2. **Konfigurasi:** set the protocol timing (preparation, action and rest seconds, repetitions), and mark one configuration active.

## 5. Start the Python bridge

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Open `emg_bridge.py` and set `SERIAL_PORT` to the board's port (for example `"COM3"`, shown under **Tools → Port** in the Arduino IDE). Then:

```bash
python emg_bridge.py
```

Run only one bridge at a time. Check http://127.0.0.1:8000/health: with the board connected, `"serialConnected"` should be `true` and `"sampleRateHz"` should be close to 1000.

## 6. Record a session

1. In the admin panel, open **Buat Sesi Baru**, enter the participant details and choose a gesture.
2. Open the session screen and start. The screen counts down, then cycles Preparation, Action and Rest for the configured repetitions.
3. The bridge must already be running. It labels every sample with the current phase and uploads the samples. If it is not running, no EMG is stored for the session.
4. At the end, open the session in **Riwayat Sesi** to check the sample count and export CSV or JSON.

## 7. Verify the recording

Do this on a short test session before recording participants.

**Bridge health** (http://127.0.0.1:8000/health):

| Field | Expected |
|---|---|
| `sampleRateHz` | 990 to 1010 |
| `sessionDroppedSamples` | 0 |
| `crcErrors` | 0 or very low |
| `uploadBatchesFailed` | 0 |

**Database check** (replace the session id):

```sql
SELECT count(*) AS total,
       min("sampleIndex") AS idx_min, max("sampleIndex") AS idx_max,
       max("elapsedMs") / 1000.0 AS seconds,
       count(*) FILTER (WHERE "isTransition") AS transition,
       count(*) FILTER (WHERE phase = 'ACTION') AS action,
       count(*) FILTER (WHERE phase = 'REST') AS rest
FROM "EmgRecord" WHERE "sessionId" = '<session id>';
```

Pass if `idx_max = total - 1` (no gaps), `total` is about `seconds × 1000`, and both `action` and `rest` are above zero.

**Signal check:** for one person, confirm the raw values change between Action and Rest. If they swing across the whole range even at rest, fix the electrode contact, the reference electrode and mains interference first.

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| Bridge reports the port is disconnected | Wrong `SERIAL_PORT`, a charge-only cable, or another program has the port open (Serial Monitor, a second bridge). |
| `sampleRateHz` far below 1000 | The board runs an old sketch or text output. Re-flash from `semg-device`. |
| `crcErrors` keeps rising | Loose cable or a USB hub. Connect the board straight to the PC. |
| Session has no EMG rows | The bridge was not running when the session started, or the web app is not on port 3000. |
| `Module not found: app/generated/prisma` | Run `npx prisma generate`. |
| Database connection error | The PostgreSQL service is stopped, or `DATABASE_URL` in `.env` is wrong. |
| Port 3000 in use | `npm run dev -- -p 3001`, then update `NEXTJS_BASE_URL` in `emg_bridge.py` and the CORS origin. |

## 9. Data protection

Recordings, database dumps and exports contain personal data of research participants. Do not commit them to the repository, and do not commit `.env`. Screenshots must not show real participant names.
