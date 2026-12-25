# Deskripsi Perangkat Lunak: semg-acquisition

🇬🇧 [English](SOFTWARE_DESCRIPTION.md) · 🇲🇾 [Bahasa Malaysia](PENERANGAN_PERISIAN.md) · 🇮🇩 **Bahasa Indonesia**

Manual Pengguna: [USER_MANUAL.md](USER_MANUAL.md) · [MANUAL_PENGGUNA_MS.md](MANUAL_PENGGUNA_MS.md) · [MANUAL_PENGGUNA.md](MANUAL_PENGGUNA.md) · Panduan MCP: [MCP_GUIDE.md](MCP_GUIDE.md)

---

## 1. Identifikasi

| Item | Keterangan |
|---|---|
| Nama | Sistem Akuisisi sEMG (`semg-acquisition`) |
| Jenis | Aplikasi web full-stack, basis data PostgreSQL, dan bridge perangkat keras Python mandiri untuk merekam, mengaudit, dan mengekspor dataset elektromiografi permukaan (sEMG) berlabel |
| Tujuan | Memandu partisipan menjalani protokol gestur jari-telapak tangan terjadwal, merekam 6 kanal sEMG pada 1000 Hz dengan pelabelan fase milidetik, mengaudit kualitas sinyal, dan mengemas dataset WFDB PhysioNet / GRABMyo ter-deidentifikasi |
| Bagian dari | Tesis *Machine Learning-Based sEMG Finger-Palm Gesture Classification for One-Handed Mixed Reality Text Input* (Universiti Teknikal Malaysia Melaka) |
| Bahasa | TypeScript (Next.js 16 / React 19 / Tailwind CSS v4), Python 3 (FastAPI / pyserial / bleak), SQL (PostgreSQL 16 + Prisma 7). Antarmuka dan dokumentasi tersedia dalam **Bahasa Inggris, Bahasa Malaysia, dan Bahasa Indonesia** (dapat diperluas via `lang/*.json`). |
| Perangkat Keras | Seeed Studio XIAO nRF52840 / XIAO nRF52840 Sense (firmware di `semg-device`) + 6 × modul sensor sEMG analog berdaya 3,3 V |
| Pemegang hak cipta | Meizano (2026) |
| Lisensi | Akan ditentukan sebelum publikasi terbuka (pengekspor dataset mendukung CC BY 4.0, ODC-By 1.0, atau placeholder). |

---

## 2. Arsitektur Sistem

```text
 6x Sensor sEMG Analog (A0..A5) ──> Seeed XIAO nRF52840 Sense (firmware v2)
                                     TIMER4 ─PPI─> SAADC (6 kanal, 12-bit, 1000 Hz)
                                     USB Serial (frame biner 1000 Hz, CRC-16)
                                        atau BLE "XIAO-sEMG" (jendela RMS 100 Hz)
                                                │
                                                ▼
                             emg_bridge.py (FastAPI Mandiri :8000)
                               • Kontrol via CLI, --interactive, atau Dashboard HTTP
                               • Mode Auto / USB / BLE / Simulator + masking kanal bacaan
                               • Verifikasi CRC, sampleIndex monotonik, label fase & transisi
                               • Buffer live 100 Hz (/live) + pengunggah batch DB (1000 sampel/batch)
                                                │
                                                ▼
                             Aplikasi Web Next.js 16 (:3000) ◄──► PostgreSQL 16 (emg_db)
                               • Dashboard Admin, Cek Perangkat, Gestur & Media Istirahat, Konfigurasi
                               • Panel Kontrol Peneliti + Layar Partisipan Koneksi Otomatis (WAI-ARIA + Mode XR)
                               • Penjaga Sinyal Aksi Real-Time & Audit (AKSI ≈ ISTIRAHAT / Kontak / Tanpa Data)
                               • Audit Kelengkapan, Penampil Sinyal Windowing, Backup/Impor/Gabung
                               • Pengekspor ZIP Dataset WFDB Format-16 (.hea/.dat) PhysioNet / GRABMyo
                               • Server MCP Dual-Transport (/api/mcp Streamable HTTP + mcp/server.mjs stdio)
```

**Aplikasi web adalah satu-satunya jam induk (master clock)** untuk protokol (`PREPARATION → ACTION → REST`). Firmware mikrokontroler hanya mencacah sampel dengan timer perangkat keras; `emg_bridge.py` mengubah pencacah sampel menjadi `sampleIndex` monotonik (`1 sampel = 1 ms` pada 1000 Hz) dan menyematkan fase protokol aktif beserta tanda transisi 50 ms (`isTransition`).

---

## 3. Kemampuan Utama

1. **Antarmuka Multibahasa Dinamis (`lang/*.json`):**
   - Hadir dengan **Bahasa Inggris (`en.json`)**, **Bahasa Malaysia (`ms.json`)**, dan **Bahasa Indonesia (`id.json`)** (697 kunci dengan paritas 100%).
   - Menambah bahasa baru cukup dengan menambahkan file `<code>.json` di folder `lang/`; aplikasi mendeteksinya otomatis.
   - Setiap gestur mendukung nama tampilan per-bahasa opsional (`gesture-labels.json`) sambil mempertahankan `Gesture.name` kanonik untuk pemetaan ML (`P1–P12`).

2. **Tema, Mode Terang/Gelap & Tata Letak Ergonomis:**
   - Mendukung mode **Gelap (Dark)**, **Terang (Light)**, dan **Sistem (System)** dengan 9 preset warna (*Bio-Teal, Clinical Blue, Emerald Scope, Indigo Academic, High-Contrast, Monokai Dark Soda, Crimson Pulse, Solar Amber, Sunset Copper*) yang tersimpan di `settings.json`.
   - Menyertakan opsi **Pertahankan Grafik Sinyal Gelap di Mode Terang**, sidebar Admin yang dapat dilipat/dibuka, dan panel besar yang dapat diciutkan.

3. **Manajemen Media Gestur & Fase Istirahat (`/admin/gestures`):**
   - Mendukung unggahan **Video (`MP4`, `WebM`, `OGG`) maupun Gambar (`PNG`, `JPG`, `WebP`, `GIF`, `AVIF`)** untuk setiap gestur DAN untuk **Media Fase Istirahat (Panduan Relaksasi)**.
   - Media baru langsung disajikan lewat `/api/media/[filename]` dengan dukungan streaming HTTP `206` Range (langsung berjalan di mode produksi tanpa rebuild/restart).
   - Thumbnail video otomatis mengambil **frame tengah (`duration / 2`)** via `VideoMidThumbnail.tsx`; file gambar ditampilkan langsung.

4. **Bridge Perangkat Keras Mandiri & Diagnostik Perangkat (`/admin/device`):**
   - `emg_bridge.py` berjalan mandiri melalui CLI atau `--interactive`, sekaligus dapat dijalankan, dihentikan, atau diubah modenya dari Dashboard Admin (`BridgeControlPanel.tsx`).
   - Mendukung transport **Auto (USB bawaan)**, **Kabel USB (1000 Hz)**, **Bluetooth LE (`XIAO-sEMG`, 100 Hz)**, dan **Simulator (1000 Hz)**, serta pemfilteran kanal (`all`, `auto`, `none`, atau kanal `1..6`).
   - Halaman `/admin/device` menyediakan osiloskop 6-kanal real-time, pemantau frekuensi sampling, penghitung integritas frame/CRC, kartu kesehatan kontak/kliping tiap elektroda, dan panduan penempatan elektroda.

5. **Alur Sesi Terpandu (Panel Kontrol Peneliti & Layar Partisipan):**
   - **Buat Sesi Baru (`/admin/sessions/new`):** Mewajibkan biodata partisipan (`ID Partisipan`, `Usia`, `Gender`, `Tangan Dominan` dengan tombol radio) serta menyediakan **Tangga Urutan Eksekusi Seret-Lepas (Draggable Ladder)**.
   - **Panel Kontrol Peneliti (`/admin/sessions/[id]`):** Mendukung **Mulai**, **Jeda / Lanjutkan (Pause / Continue)**, **Ulangi (Restart)**, **Gestur Sebelumnya / Pilih Gestur**, dan **Batalkan Sesi** (menghapus sesi belum mulai/sedang berjalan tanpa menghapus gestur yang sudah selesai). Menampilkan cermin langsung kondisi Layar Partisipan, grafik sEMG live, serta **Ringkasan Data & Audit Kelengkapan Langsung** setelah sesi berakhir.
   - **Layar Partisipan (`/session` & `/session/[id]`):** Terhubung otomatis ke sesi aktif peneliti dari halaman utama (dengan fallback input manual dan pemilih ID Sesi yang dapat diklik). Menampilkan fase `PREPARATION` biru terang dengan label `"CONTOH AKSI"`, bingkai media bertinggi tetap (bebas pergeseran tata letak), preload video `blob:` di RAM, dan tata letak layar lebar (video & timer diperbesar di tengah, panel konfirmasi sinyal ringkas di sisi kanan).

6. **Audit Berbasis Frekuensi, Penampil Sinyal Windowing, Backup & Penggabungan (`/admin/status`):**
   - Mencatat `transport` dan `expectedSampleRateHz` pada metadata event `SESSION_START`.
   - Menghitung `measuredSampleRateHz` dan membandingkan kelengkapan terhadap target frekuensi sebenarnya (**50.000 sampel** untuk 5 dtk × 10 repetisi pada 1000 Hz; legacy 200 Hz → 10.000; BLE 100 Hz → 5.000), dengan peringatan penyimpangan `>10%`.
   - **Penampil Sinyal Sesi Penuh (`SessionSignalModal.tsx`):** Ringkasan min-max + zoom 1:1 1000 Hz dilengkapi tombol **Windowing: AKTIF / NONAKTIF** yang menampilkan wilayah berlabel `PREP`, `ACTION #1..N`, dan `REST #1..N` serta tombol lompat cepat.
   - **Hapus Semua Sesi (dengan Tawaran Backup):** Dialog konfirmasi yang menawarkan pengunduhan backup `.json` partisipan terlebih dahulu sebelum penghapusan permanen.
   - **Backup, Impor & Gabung Partisipan (`BackupMergeModal.tsx`):** Ekspor streaming JSON `semg-acquisition-backup-v1`, pratinjau impor kering (dry-run) dengan pemetaan/penggabungan ID partisipan, dan penggabungan langsung Partisipan Sumber → Tujuan.

7. **Pengekspor Dataset PhysioNet / GRABMyo (`/admin/dataset`):**
   - Menghasilkan arsip `.zip` siap publikasi mengikuti tata letak **GRABMyo v1.1.0 (PhysioNet)**:
     - `Session<S>/session<S>_participant<P>/session<S>_participant<P>_gesture<G>_trial<T>.hea` & `.dat` (WFDB Format 16 standar, 6 kanal `A0..A5`, ADC 12-bit, checksum 16-bit presisi)
     - `RECORDS`, `subject-info.csv` ter-deidentifikasi (dengan baris `Average` dan `SD`), `MotionSequence.txt`, `gestures.csv`, `readme.txt` & `LICENSE.txt` yang sinkron, `CONVERSION.json`, `QUALITY_REPORT.json`, `physionet_load_example.py`, `SHA256SUMS.txt`, serta opsi salinan `csv/`.
   - Dilengkapi **Checklist Kesiapan PhysioNet** secara real-time.

8. **Peringatan Sinyal Aksi Boleh-Togol (`Action Guard`):**
   - Mesin kualitas sinyal real-time & pasca-perekaman (`app/lib/signal-quality.ts`) yang tersimpan di `settings.json` (`actionSignalGuard`) dan dapat diaktifkan/dimatikan langsung dari Layar Partisipan, Panel Kontrol Peneliti, Tabel Audit, maupun Penampil Sinyal Sesi Penuh.
   - Mendeteksi **`NO_DATA`** (bridge/sensor offline atau terhenti `>2,2 dtk`), **`SENSOR_CONTACT`** (kliping batas ADC `<=5` / `>=4090` atau datar dengan pin spesifik `A0–A5`), dan **`POSSIBLY_REST`** (saat `ACTION`, RMS puncak tidak melebihi `1,25×` baseline `REST`/`PREPARATION` atau tetap `<6,0` hitungan setelah masa tenggang reaksi `650 ms` dengan debounce 2 frame).
   - Menyorot jendela `ACTION #1..N` yang bermasalah dengan arsiran oranye/merah muda pada `SessionSignalModal.tsx`, serta menampilkan lencana `Aksi ≈ Istirahat (rasio×)` / `Gangguan Sensor` di Audit Kelengkapan.

9. **Kontrol LLM & XR via Server MCP Dual-Transport (`/api/mcp` & `npm run mcp`):**
   - Menyediakan **26 tool MCP terketik**, **10 resource baca-saja** (`semg://status/live`, `semg://gestures`, `semg://configs`, `semg://settings`, `semg://docs/{lang}/{doc}`), dan **2 prompt terpandu** (`preflight_recording_check`, `audit_participant_quality`) dari satu registri terpusat (`app/lib/mcp/registry.ts`).
   - Mendukung **Streamable HTTP (`/api/mcp`)** untuk host LLM LAN & headset XR serta **`stdio` (`mcp/server.mjs` / `npm run mcp`)** untuk klien LLM desktop (Antigravity, Claude Desktop, Cursor, Gemini CLI, VS Code).
   - Mencakup kontrol bridge/perangkat, pembuatan & kontrol sesi (`start`/`pause`/`resume`/`abort`/`restart`/`cancel`), CRUD konfigurasi protokol & gestur, audit 12 gestur, pembuatan laporan audit Markdown/HTML (`exports/reports/`), ekspor sesi CSV/JSON (`exports/sessions/`), dan ekspor dataset WFDB PhysioNet `.zip` (`exports/physionet/`).
   - Aksi destruktif (`cancel_session`, `restart`, `merge_participants`) dan pengubahan nama kanonik gestur dilindungi guardrail `confirm: true` / `confirmRenameCanonical: true`.

10. **Aksesibilitas Universal (HTML5 Native + WAI-ARIA 1.2 + WCAG 2.2 AA + Mode XR):**
    - Dirancang untuk penyandang disabilitas (screen reader, keyboard-only, kontrol sakelar/suara, low vision, Kontras Tinggi, reduced motion), browser spasial XR (target klik tatapan mata / raycast tangan & perintah suara Label-in-Name), serta agen browser LLM.
    - Mencakup tautan lompat ke konten utama, landmark semantik & `<title>` halaman unik, `SrAnnouncer` terpusat (pengumuman fase `polite` + peringatan `assertive` tanpa spam timer 60 fps), modal `<dialog>` native (`AccessibleDialog.tsx`), ringkasan teks `<canvas role="img">`, dukungan `forced-colors` & `prefers-reduced-motion`, serta **Mode Aksesibilitas XR & Target Besar** (`xrAccessibleMode`, target `>= 44×44 px` & garis fokus tebal).

11. **Pengaturan Database Mandiri & Skrip Peluncur Windows Satu Klik:**
    - Menyertakan DDL PostgreSQL mandiri (`prisma/schema.sql`), skrip seed idempoten non-destruktif (`prisma/seed.mjs` — admin bawaan, konfigurasi aktif bawaan, dan 12 gestur kanonik), `.env.example`, `npm run db:setup`, serta `start-app.bat` / `stop-app.bat`.

---

## 4. Komponen Repositori

| Path | Peran |
|---|---|
| `app/` | Halaman Next.js 16 App Router, komponen UI, dan endpoint REST API |
| `app/lib/signal-quality.ts` | Evaluator kualitas sinyal live & rekaman (`NO_DATA` / `SENSOR_CONTACT` / `POSSIBLY_REST`) |
| `app/lib/mcp/`, `app/api/mcp/`, `mcp/server.mjs` | Server MCP dual-transport (26 tool, 10 resource, 2 prompt, Streamable HTTP + `stdio`) |
| `app/components/a11y/` | Provider pengumuman `SrAnnouncer` terpusat & wrapper `<dialog>` native `AccessibleDialog` |
| `app/lib/wfdb.ts`, `app/lib/zip.ts` | Penulis WFDB Format-16 dan pembuat PKZIP + SHA-256 dalam TypeScript murni |
| `app/lib/media.ts`, `app/api/media/[filename]/` | Helper media gambar/video dan server streaming HTTP `206` Range |
| `app/lib/i18n-server.ts`, `lang/*.json` | Mesin multibahasa berbasis file (`en`, `ms`, `id`, 697 kunci) & penyimpanan `settings.json` |
| `emg_bridge.py` | Bridge perangkat keras mandiri (USB / BLE / Simulator, FastAPI `:8000`, CLI & HTTP) |
| `prisma/schema.prisma`, `schema.sql`, `seed.mjs` | Skema PostgreSQL, DDL mandiri, dan skrip seed idempoten (`npm run db:setup`) |
| `start-app.bat`, `stop-app.bat` | Skrip peluncur & penghenti mode produksi Windows satu klik |
| `public/videos/` | File media gestur & fase istirahat (video dan gambar) |
| `docs/` | Dokumentasi deskripsi perangkat lunak, manual pengguna tiga bahasa, `MCP_GUIDE.md`, dan panduan USB |

---

## 5. Status Verifikasi (2026-12-25)

| Area | Status |
|---|---|
| Firmware v2 Seeed XIAO nRF52840 Sense (`COM19`) | **LULUS** — uji Fase 0 65 dtk: `1000,0 Hz`, `0` drop, `0` error CRC; USB & BLE terverifikasi langsung |
| Aplikasi web mode produksi (`npm run build && npm run start`) | **LULUS** — PostgreSQL 16 `emg_db` (~24,5 juta baris), `SSR /` `35 ms`, `/api/sessions/[id]?lite=1` `12,5 ms`, `/api/audit/[id]` `105 ms`, `/api/sessions/[id]/signal` `173 ms` |
| Peringatan Sinyal Aksi (`Action Guard`) | **LULUS** — deteksi live & SQL rasio `AKSI ≈ ISTIRAHAT` / klip terverifikasi pada rekaman nyata |
| Server MCP Dual-Transport (`/api/mcp` & `npm run mcp`) | **LULUS** — `26` tool, `10` resource, `2` prompt, localhost tanpa token / remote `401`, laporan audit Markdown, ekspor CSV 36.150 sampel, dan guardrail destruktif |
| Aksesibilitas WAI-ARIA 1.2 / WCAG 2.2 AA / Mode XR | **LULUS** — modal `<dialog>` native, tautan lompat, `aria-live`, `data-xr-mode`, judul halaman unik, 697 kunci 3 bahasa |
| Pengaturan Database (`schema.sql`, `seed.mjs`, `.env.example`) | **LULUS** — `prisma validate` lulus, `node prisma/seed.mjs` aman & non-destruktif |
| Ekspor `.zip` WFDB PhysioNet / GRABMyo | **LULUS** — CRC `testzip()`, 100% kecocokan `SHA256SUMS.txt`, dan verifikasi biner `.hea`/`.dat` byte-per-byte |

---

## 6. Keamanan & Perlindungan Data

- Ubah kata sandi admin bawaan (`admin` / `admin123`) sebelum merekam data partisipan sesungguhnya.
- Jangan pernah meng-commit `.env`, `/exports/`, dump database, file backup JSON, atau rekaman mentah ke dalam Git.
- Akses MCP localhost (`127.0.0.1` / `::1`) berjalan tanpa token; untuk host LLM LAN atau headset XR, isi `MCP_API_KEY` di `.env` dan kirim header `Authorization: Bearer <MCP_API_KEY>`.
- Selalu aktifkan **De-identifikasi** saat mengekspor dataset untuk PhysioNet agar nama partisipan dan timestamp asli dihapus sepenuhnya.
