# Penerangan Perisian: semg-acquisition

🇬🇧 [English](SOFTWARE_DESCRIPTION.md) · 🇲🇾 **Bahasa Malaysia** · 🇮🇩 [Bahasa Indonesia](DESKRIPSI_PERANGKAT_LUNAK.md)

Manual Pengguna: [USER_MANUAL.md](USER_MANUAL.md) · [MANUAL_PENGGUNA_MS.md](MANUAL_PENGGUNA_MS.md) · [MANUAL_PENGGUNA.md](MANUAL_PENGGUNA.md)

---

## 1. Pengenalan

| Perkara | Butiran |
|---|---|
| Nama | Sistem Pemerolehan sEMG (`semg-acquisition`) |
| Jenis | Aplikasi web penuh, pangkalan data PostgreSQL, dan jambatan perkakasan Python kendiri untuk merakam, mengaudit, dan mengeksport set data elektromiografi permukaan (sEMG) berlabel |
| Tujuan | Membimbing peserta melalui protokol gestur jari-tapak tangan bermasa, merakam 6 saluran sEMG pada kadar 1000 Hz dengan pelabelan fasa milisaat, mengaudit kualiti isyarat, dan membina set data WFDB PhysioNet / GRABMyo tanpa identiti |
| Sebahagian daripada | Tesis *Machine Learning-Based sEMG Finger-Palm Gesture Classification for One-Handed Mixed Reality Text Input* (Universiti Teknikal Malaysia Melaka) |
| Bahasa | TypeScript (Next.js 16 / React 19 / Tailwind CSS v4), Python 3 (FastAPI / pyserial / bleak), SQL (PostgreSQL 16 + Prisma 7). Antara muka dan dokumentasi tersedia dalam **Bahasa Inggeris, Bahasa Malaysia, dan Bahasa Indonesia** (boleh ditambah melalui `lang/*.json`). |
| Perkakasan | Seeed Studio XIAO nRF52840 / XIAO nRF52840 Sense (perisian tegar dalam `semg-device`) + 6 × modul sensor sEMG analog berkuasa 3.3 V |
| Pemegang hak cipta | Meizano (2026) |
| Lesen | Akan ditentukan sebelum penerbitan awam (pengeksport dataset menyokong CC BY 4.0, ODC-By 1.0, atau pemegang tempat). |

---

## 2. Seni Bina Sistem

```text
 6x Sensor sEMG Analog (A0..A5) ──> Seeed XIAO nRF52840 Sense (perisian tegar v2)
                                     TIMER4 ─PPI─> SAADC (6 saluran, 12-bit, 1000 Hz)
                                     USB Bersiri (bingkai binari 1000 Hz, CRC-16)
                                        atau BLE "XIAO-sEMG" (tetingkap RMS 100 Hz)
                                                │
                                                ▼
                             emg_bridge.py (FastAPI Kendiri :8000)
                               • Kawalan melalui CLI, --interactive, atau Papan Pemuka HTTP
                               • Mod Auto / USB / BLE / Simulator + tapisan saluran (channel mask)
                               • Semakan CRC, sampleIndex monotonik, pelabelan fasa & transisi
                               • Penimbal langsung 100 Hz (/live) + muat naik berkelompok (1000 sampel)
                                                │
                                                ▼
                             Aplikasi Web Next.js 16 (:3000) ◄──► PostgreSQL 16 (emg_db)
                               • Papan Pemuka Admin, Semakan Peranti, Gestur & Media Rehat, Konfigurasi
                               • Panel Kawalan Penyelidik + Skrin Peserta Sambungan Automatik
                               • Audit Kelengkapan, Paparan Isyarat Bertetingkap, Sandaran/Import/Gabung
                               • Pengeksport ZIP Dataset WFDB Format-16 (.hea/.dat) PhysioNet / GRABMyo
```

**Aplikasi web ialah satu-satunya jam induk** bagi protokol (`PREPARATION → ACTION → REST`). Perisian tegar mikropengawal hanya membilang sampel dengan ketepatan pemasa perkakasan; `emg_bridge.py` menukar pembilang sampel kepada `sampleIndex` monotonik (`1 sampel = 1 ms` pada 1000 Hz) serta melampirkan fasa protokol aktif dan penanda peralihan 50 ms (`isTransition`).

---

## 3. Keupayaan Utama

1. **Antara Muka Berbilang Bahasa Dinamik (`lang/*.json`):**
   - Menyediakan **Bahasa Inggeris (`en.json`)**, **Bahasa Malaysia (`ms.json`)**, dan **Bahasa Indonesia (`id.json`)** (642 kunci dengan kesetaraan 100%).
   - Untuk menambah bahasa baharu, cuma letakkan fail `<code>.json` baharu di dalam folder `lang/`; aplikasi akan mengesannya secara automatik.
   - Setiap gestur menyokong nama paparan berbilang bahasa pilihan (`gesture-labels.json`) sambil mengekalkan `Gesture.name` kanonik bagi pemetaan ML (`P1–P12`).

2. **Tema, Mod Cerah/Gelap & Susun Atur Fleksibel:**
   - Menyokong mod **Gelap (Dark)**, **Cerah (Light)**, dan **Sistem (System)** bersama 9 pilihan tema warna (*Bio-Teal, Clinical Blue, Emerald Scope, Indigo Academic, High-Contrast, Monokai Dark Soda, Crimson Pulse, Solar Amber, Sunset Copper*) yang disimpan dalam `settings.json`.
   - Menyertakan suis **Kekalkan Plot Isyarat Gelap dalam Mod Cerah**, bar sisi Admin boleh lipat, serta panel besar boleh kuncup/kembang.

3. **Pengurusan Media Gestur & Fasa Rehat (`/admin/gestures`):**
   - Menyokong muat naik **sama ada Video (`MP4`, `WebM`, `OGG`) atau Imej (`PNG`, `JPG`, `WebP`, `GIF`, `AVIF`)** bagi setiap gestur DAN juga bagi **Media Fasa Rehat (Panduan Relaksasi)**.
   - Fail media baharu terus tersedia melalui `/api/media/[filename]` dengan sokongan penstriman HTTP `206` Range (berfungsi serta-merta dalam mod produksi tanpa bina semula).
   - Lakaran kecil (thumbnail) video mengambil **bingkai pertengahan (`duration / 2`)** secara automatik melalui `VideoMidThumbnail.tsx`; imej dipaparkan terus.

4. **Jambatan Perkakasan Kendiri & Diagnostik Peranti (`/admin/device`):**
   - `emg_bridge.py` boleh dijalankan secara kendiri melalui CLI atau `--interactive`, dan turut boleh dimula, dihenti, atau ditukar mod terus dari Papan Pemuka Admin (`BridgeControlPanel.tsx`).
   - Menyokong pengangkutan **Auto (USB lalai)**, **Kabel USB (1000 Hz)**, **Bluetooth LE (`XIAO-sEMG`, 100 Hz)**, dan **Simulator (1000 Hz)** serta pilihan saluran bacaan (`all`, `auto`, `none`, atau saluran `1..6`).
   - Halaman `/admin/device` menyediakan osiloskop 6-saluran masa nyata, kadar persampelan, integriti bingkai/CRC, kesihatan sentuhan/klip setiap elektrod, dan panduan pemasangan elektrod.

5. **Aliran Kerja Sesi Berpandu (Panel Penyelidik & Skrin Peserta):**
   - **Cipta Sesi Baharu (`/admin/sessions/new`):** Mewajibkan biodata peserta (`ID Peserta`, `Umur`, `Jantina`, `Tangan Dominan` berbentuk butang radio) serta menyediakan **Tangga Susunan Pelaksanaan Boleh Seret (Draggable Ladder)**.
   - **Panel Kawalan Penyelidik (`/admin/sessions/[id]`):** Menyediakan butang **Mula**, **Jeda / Sambung (Pause / Continue)**, **Mula Semula (Restart)**, **Gestur Sebelumnya / Pilih Gestur**, dan **Batal Sesi** (membuang sesi belum mula/sedang berjalan sambil mengekalkan gestur yang telah selesai). Memaparkan pemantau langsung Skrin Peserta, plot sEMG langsung, dan **Ringkasan Data & Audit Kelengkapan Langsung** selepas tamat.
   - **Skrin Peserta (`/session` & `/session/[id]`):** Menyambung secara automatik ke sesi aktif penyelidik dari laman utama (dengan pilihan input manual dan penukar ID Sesi boleh klik). Memaparkan fasa `PREPARATION` biru pekat dengan label `"CONTOH AKSI"`, bingkai media tinggi terkunci (tiada anjakan susun atur), pramuatan video `blob:` dalam RAM, serta susun atur skrin besar (video dan pemasa dibesarkan di tengah, pengesahan isyarat padat di sebelah kanan).

6. **Audit Kelengkapan Pintar Frekuensi, Tetingkap Isyarat, Sandaran & Gabung (`/admin/status`):**
   - Merekod `transport` dan `expectedSampleRateHz` dalam metadata peristiwa `SESSION_START`.
   - Mengira `measuredSampleRateHz` dan membandingkan kelengkapan terhadap sasaran frekuensi sebenar (**50,000 sampel** bagi 5 s × 10 ulangan pada 1000 Hz; legasi 200 Hz → 10,000; BLE 100 Hz → 5,000), serta memberi amaran sisihan `>10%`.
   - **Paparan Isyarat Sesi Penuh (`SessionSignalModal.tsx`):** Gambaran keseluruhan min-max + zum 1:1 1000 Hz dengan suis **Windowing: HIDUP / MATI** yang memaparkan kawasan berlabel `PREP`, `ACTION #1..N`, dan `REST #1..N` beserta cip lompatan cepat.
   - **Padam Semua Sesi (dengan Tawaran Sandaran):** Dialog pengesahan yang menawarkan muat turun sandaran `.json` peserta terlebih dahulu sebelum pemadaman kekal.
   - **Sandaran, Import & Gabung Peserta (`BackupMergeModal.tsx`):** Eksport penstriman JSON `semg-acquisition-backup-v1`, pratonton import kering (dry-run) dengan pemetaan/penggabungan ID peserta, serta penggabungan langsung Peserta Sumber → Sasaran.

7. **Pengeksport Dataset PhysioNet / GRABMyo (`/admin/dataset`):**
   - Menghasilkan arkib `.zip` lengkap mengikut susunan **GRABMyo v1.1.0 (PhysioNet)**:
     - `Session<S>/session<S>_participant<P>/session<S>_participant<P>_gesture<G>_trial<T>.hea` & `.dat` (WFDB Format 16 piawai, 6 saluran `A0..A5`, kiraan ADC 12-bit, checksum 16-bit tepat)
     - `RECORDS`, `subject-info.csv` tanpa identiti (dengan baris `Average` dan `SD`), `MotionSequence.txt`, `gestures.csv`, `readme.txt` & `LICENSE.txt` yang selaras, `CONVERSION.json`, `QUALITY_REPORT.json`, `physionet_load_example.py`, `SHA256SUMS.txt`, dan salinan pilihan `csv/`.
   - Menyertakan **Senarai Semak Kesediaan PhysioNet** secara langsung.

---

## 4. Komponen Repositori

| Laluan | Peranan |
|---|---|
| `app/` | Halaman Next.js 16 App Router, komponen UI, dan laluan REST API |
| `app/lib/wfdb.ts`, `app/lib/zip.ts` | Penulis WFDB Format-16 dan pembina PKZIP + SHA-256 dalam TypeScript tulen |
| `app/lib/media.ts`, `app/api/media/[filename]/` | Pembantu media imej/video dan pelayan penstriman HTTP `206` Range |
| `app/lib/i18n-server.ts`, `lang/*.json` | Enjin tiga bahasa berasaskan fail (`en`, `ms`, `id`) & storan `settings.json` |
| `emg_bridge.py` | Jambatan perkakasan kendiri (USB / BLE / Simulator, FastAPI `:8000`, CLI & HTTP) |
| `prisma/schema.prisma` | Skema PostgreSQL (`Admin`, `Gesture`, `SessionConfig`, `Session`, `EventLog`, `EmgRecord`) |
| `public/videos/` | Fail media gestur & fasa rehat (video dan imej) |
| `docs/` | Dokumentasi penerangan perisian dan manual pengguna tiga bahasa |

---

## 5. Status Pengesahan (2026-12-14)

| Bahagian | Status |
|---|---|
| Perisian tegar v2 Seeed XIAO nRF52840 Sense (`COM19`) | **LULUS** — ujian Fasa 0 65 s: `1000.0 Hz`, `0` hilang, `0` ralat CRC; USB & BLE disahkan berfungsi |
| Aplikasi web mod produksi (`npm run build && npm run start`) | **LULUS** — PostgreSQL 16 `emg_db` (~24.5 juta baris), tindak balas API `<100 ms` |
| Audit frekuensi & paparan isyarat bertetingkap | **LULUS** — sasaran 1000 Hz (50,000), legasi 200 Hz (10,000), dan pengesanan anomali disahkan |
| API Sandaran / Pratonton Import / Gabung / Padam | **LULUS** — eksport penstriman & pratonton kering diuji pada pangkalan data langsung |
| Eksport `.zip` WFDB PhysioNet / GRABMyo | **LULUS** — CRC `testzip()`, 100% padanan `SHA256SUMS.txt`, dan pengesahan binari `.hea`/`.dat` tepat bait demi bait |

---

## 6. Keselamatan & Privasi Data

- Tukar kata laluan pentadbir lalai (`admin` / `admin123`) sebelum mengumpul data peserta sebenar.
- Jangan sesekali memuat naik `.env`, sandaran pangkalan data, atau rakaman asal ke dalam Git.
- Sentiasa aktifkan **Nyah-pengenalan (De-identification)** semasa mengeksport dataset untuk PhysioNet supaya nama peserta dan cap masa mentah dibuang sepenuhnya.
