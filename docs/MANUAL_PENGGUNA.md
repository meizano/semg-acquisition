# Manual Pengguna: semg-acquisition

🇬🇧 [English](USER_MANUAL.md) · 🇲🇾 [Bahasa Malaysia](MANUAL_PENGGUNA_MS.md) · 🇮🇩 **Bahasa Indonesia**

Deskripsi Perangkat Lunak: [SOFTWARE_DESCRIPTION.md](SOFTWARE_DESCRIPTION.md) · [PENERANGAN_PERISIAN.md](PENERANGAN_PERISIAN.md) · [DESKRIPSI_PERANGKAT_LUNAK.md](DESKRIPSI_PERANGKAT_LUNAK.md) · Panduan MCP: [MCP_GUIDE.md](MCP_GUIDE.md)

---

## 1. Persyaratan & Pengkabelan Sensor

**Perangkat Keras**
- Seeed Studio XIAO nRF52840 atau XIAO nRF52840 Sense yang sudah di-flash firmware `semg-device` (`acquisition/emg_1khz`)
- 6 × modul sensor sEMG analog berdaya **3V3** (jangan gunakan 5 V)
- Kabel data USB-C (atau Bluetooth LE `XIAO-sEMG` untuk pengecekan nirkabel); sebaiknya jalankan laptop dengan baterai saat perekaman untuk menekan gangguan jala-jala 50 Hz

**Perangkat Lunak**
- PC Windows 10/11 dengan **Node.js 20+**, **Python 3.10+**, dan **PostgreSQL 16**

**Pemetaan Pin Sensor**

| Kanal | Pin XIAO | Kolom Database | Baris Lengan Bawah (Sisi Telapak Tangan Kanan) |
|---|---|---|---|
| CH1 | `A0` | `r1`, `p1` | Baris 1 (4 cm dari lipatan pergelangan tangan) |
| CH2 | `A1` | `r2`, `p2` | Baris 1 |
| CH3 | `A2` | `r3`, `p3` | Baris 1 |
| CH4 | `A3` | `r4`, `p4` | Baris 2 (arah siku) |
| CH5 | `A4` | `r5`, `p5` | Baris 2 |
| CH6 | `A5` | `r6`, `p6` | Baris 2 |
| VCC / GND | `3V3` / `GND` | — | Catu daya 3,3 V & GND bersama |

---

## 2. Pengaturan Database & Aplikasi Web

1. Buat database PostgreSQL:
   ```powershell
   psql -U postgres -c "CREATE DATABASE emg_db;"
   ```
2. Pasang paket web dan salin `.env.example` menjadi `.env` (jangan commit `.env` ke Git):
   ```powershell
   npm install
   copy .env.example .env
   ```
   ```env
   DATABASE_URL="postgresql://postgres:<kata-sandi>@localhost:5432/emg_db"
   JWT_SECRET="<string-acak-panjang>"
   MCP_API_KEY="" # opsional: hanya diperlukan untuk akses LAN LLM / XR ke /api/mcp
   ```
3. Sinkronkan skema, bangun Prisma client, dan isi data awal bawaan (admin default, konfigurasi aktif, dan 12 gestur kanonik — aman & tidak menghapus data yang sudah ada):
   ```powershell
   npm run db:setup
   ```
   *(Anda juga dapat memakai DDL SQL mandiri via `psql -U postgres -d emg_db -f prisma/schema.sql`, lalu jalankan `npx prisma generate` dan `npm run db:seed`. Jangan pernah menjalankan `prisma migrate reset` pada database yang berisi data rekaman.)*

4. **Jalankan dalam Mode Produksi (Disarankan — Cepat, Bebas Jeda Kompilasi):**
   - **Peluncur Windows satu klik:** klik ganda **`start-app.bat`** (otomatis mengecek prasyarat, menjalankan `emg_bridge.py` + `npm run start`, dan membuka `/admin`; mendukung `--rebuild`, `--sim`, `--ble`, `--usb`, `--no-bridge`). Hentikan dengan **`stop-app.bat`**.
   - **Terminal manual:**
     ```powershell
     npm run build
     npm run start
     ```
     *(Untuk pengembangan kode saja, gunakan `npm run dev`.)*
5. Buka **http://localhost:3000/admin**. Akun bawaan pertama kali adalah `admin` / `admin123` — **segera ganti kata sandi ini sebelum merekam data partisipan sungguhan**.

---

## 3. Menjalankan & Mengontrol Bridge Perangkat Keras (`emg_bridge.py`)

Siapkan environment Python sekali saja:
```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Bridge ini bersifat **mandiri dan agnostik** — dapat dikontrol melalui **CLI** maupun **Dashboard Admin**:

- **Opsi A — Kontrol dari Dashboard:** Buka `/admin/device` atau `/admin`, klik **Mulai Bridge**, pilih **Auto (USB Bawaan)**, **Kabel USB (1000 Hz)**, **Bluetooth (BLE 100 Hz)**, atau **Simulator (1000 Hz)**, pilih port COM atau pindai BLE, lalu pilih kanal (`CH1–CH6`) yang dibaca/direkam.
- **Opsi B — CLI Mandiri:**
  ```powershell
  # Deteksi otomatis XIAO USB (1000 Hz bawaan)
  python emg_bridge.py --transport auto

  # Port COM USB spesifik + kanal pilihan
  python emg_bridge.py --transport usb --serial-port COM19 --channels 1,2,3,4,5,6

  # Bluetooth LE nirkabel (100 Hz RMS)
  python emg_bridge.py --transport ble --ble-name XIAO-sEMG

  # Simulator sintetis 1000 Hz (pengujian tanpa perangkat keras)
  python emg_bridge.py --transport sim

  # Shell interaktif CLI (ubah transport/kanal secara langsung di terminal)
  python emg_bridge.py --interactive
  ```

---

## 4. Pengecekan Perangkat Sebelum Perekaman (`/admin/device`)

Sebelum setiap sesi partisipan, buka **Cek Perangkat** (`/admin/device`):
1. Pastikan status **ONLINE STREAMING** dan **Frekuensi Sampling** berada pada **990 – 1010 Hz** (USB) dengan `0` error CRC dan `0` sampel hilang.
2. Minta partisipan rileks, lalu mengepalkan tangan / menekuk jari:
   - Pastikan garis dasar berada di sekitar **1700–2200 hitungan ADC** (tidak ada kanal menempel di `0` atau `4095`).
   - Pastikan setiap badge kanal bertuliskan **OK** (bukan **FLAT / WEAK** atau **CLIP / RAIL**).

---

## 5. Bahasa, Tema & Konfigurasi Protokol (`/admin/config`)

1. **Bahasa:** Pilih antara **English**, **Bahasa Malaysia**, dan **Bahasa Indonesia** di sidebar atau `/admin/config`.
   - *Menambah bahasa baru:* salin `lang/en.json` menjadi `lang/<kode>.json` (misalnya `lang/sg.json`), ubah `"lang.name"` serta terjemahannya, lalu muat ulang — bahasa baru akan otomatis muncul.
2. **Tema, Mode Warna & Aksesibilitas XR:** Pilih **Gelap**, **Terang**, atau **Sistem**, pilih dari 9 preset warna (*Bio-Teal*, *Monokai Dark Soda*, *Crimson Pulse*, *Solar Amber*, dll.), aktifkan/nonaktifkan **Pertahankan Grafik Sinyal Gelap di Mode Terang**, serta opsi **Mode Aksesibilitas XR & Target Besar** (`>= 44×44 px` & garis fokus tebal untuk tatapan mata / pointer tangan XR dan alat bantu motorik). Pengaturan tersimpan di `settings.json`.
3. **Protokol Timer:** Atur durasi `Persiapan` (`3 dtk`), `Aksi` (`5 dtk`), `Istirahat` (`3 dtk`), `Repetisi` (`10×`), jam batas Pagi/Sore, serta jeda istirahat otot minimum, lalu aktifkan satu konfigurasi.

---

## 6. Mengelola Gestur & Media Fase Istirahat (`/admin/gestures`)

1. **Edit Media Fase Istirahat:** Di bagian atas `/admin/gestures`, buka **Media Fase Istirahat (Panduan Relaksasi)**.
   - Pilih filter **Video atau Gambar**, **Video**, atau **Gambar**, unggah file Anda (`MP4/WebM/OGG` atau `PNG/JPG/WebP/GIF/AVIF`), periksa pratinjau, lalu klik **Simpan Media Istirahat**.
   - Anda juga dapat klik **Kembalikan Video Bawaan** (`/videos/hand_relax.mp4`) atau **Gunakan Layar Bawaan**.
2. **Tambah / Edit Gestur:** Klik **Tambah Gestur** atau **Edit** pada kartu mana pun.
   - Pertahankan **Kode / Nama Kanonik Gestur** sesuai tabel kelas ML (`Telunjuk Atas` … `Kelingking Bawah`).
   - Opsional mengisi nama tampilan terlokalisasi untuk setiap bahasa yang tersedia (jika kosong, Label Tampilan Utama digunakan).
   - Unggah **Video** (thumbnail otomatis mengambil frame tengah) atau **Gambar**.

---

## 7. Menjalankan Sesi Perekaman

### Langkah A — Buat Sesi Baru (`/admin/sessions/new`)
1. Pilih **Sesi Pagi** atau **Sesi Sore**.
2. Lengkapi kolom wajib partisipan: **ID Partisipan**, **Usia**, **Gender** (tombol radio), dan **Tangan Dominan** (tombol radio), plus Nama dan Catatan Klinis (opsional).
3. Klik kartu gestur untuk memilih 1 atau seluruh 12 gestur.
4. Seret baris di **Tangga Urutan Eksekusi** (atau gunakan `↑` / `↓`) untuk mengatur urutan perekaman, lalu klik **Buat Sesi Berurutan**.

### Langkah B — Buka Layar Partisipan
1. Di monitor partisipan, buka **http://localhost:3000/** lalu klik **Mulai Sesi** (`/session`).
2. Layar akan **terhubung otomatis** ke sesi aktif peneliti (verifikasi ID Sesi yang tampil di layar). Kapan saja dibutuhkan, klik badge **ID Sesi** untuk berpindah sesi aktif atau memasukkan ID secara manual.
3. Pada layar lebar, video dan timer tampil **diperbesar di tengah**, sedangkan grafik konfirmasi sinyal 6-kanal yang ringkas berada di **sisi kanan**.

### Langkah C — Kontrol dari Panel Kontrol Peneliti (`/admin/sessions/[id]`)
- **Mulai Sesi:** Memulai hitung mundur 3-2-1 (menampilkan thumbnail gestur), lalu menjalankan siklus **PERSIAPAN** biru pekat (`CONTOH AKSI`) → **AKSI** hijau → **ISTIRAHAT** kuning-oranye.
- **Jeda / Lanjutkan (Pause / Continue):** Membekukan timer partisipan dan perekaman `emg_bridge.py` secara bersamaan sampai dilanjutkan.
- **Ulangi (Restart):** Menghapus sampel gestur yang sedang aktif saja dan mengulang dari Repetisi #1 (gestur lain tetap aman).
- **Gestur Sebelumnya / Pilih Gestur:** Berpindah ke gestur mana pun dalam urutan sesi partisipan.
- **Batalkan Sesi (tombol atas):** Menghapus sesi yang belum dimulai atau sedang berjalan tanpa menghapus gestur yang sudah selesai sebelumnya.
- **Peringatan Sinyal Aksi (`Penjaga Aksi: AKTIF / NONAKTIF`):** Tombol togol di Panel Kontrol Peneliti (atau bar atas Layar Partisipan; sinkron real-time dan tersimpan di `settings.json`). Saat AKTIF selama perekaman, sistem mengkalibrasi baseline `PREPARATION`/`REST` dan langsung menampilkan peringatan **merah muda** bila sensor terputus atau kliping/datar (`TIDAK ADA DATA` / `GANGGUAN SENSOR` beserta pin `A0–A5`), atau **oranye** bila sinyal saat `ACTION` terbaca seperti `REST` (`RMS AKSI < 1,25× baseline ISTIRAHAT` setelah masa tenggang reaksi `650 ms`), sambil mencatat nomor repetisi yang tertandai.
- **Pemantau Langsung & Audit Akhir Sesi:** Pantau tampilan Layar Partisipan secara live; setelah selesai, tinjau **Ringkasan Data & Audit Kelengkapan Langsung** (termasuk lencana `Aksi ≈ Istirahat` / `Gangguan Sensor`) tepat di bawah tombol kontrol.

---

## 8. Audit Kelengkapan, Windowing & Penghapusan Sesi (`/admin/status`)

1. Pilih partisipan untuk meninjau kelengkapan seluruh 12 gestur.
2. **Target Berbasis Frekuensi:**
   - Pada **1000 Hz**, 5 dtk × 10 repetisi menargetkan **50.000 sampel AKSI** (5.000/repetisi).
   - Rekaman legacy **200 Hz** dievaluasi terhadap target **10.000 sampel**; **BLE 100 Hz** terhadap **5.000 sampel**.
   - Setiap baris menampilkan `Hz terukur / Hz nominal` dan memberi peringatan jika menyimpang `>10%`.
   - Aktifkan/nonaktifkan **Peringatan Sinyal Aksi: AKTIF / NONAKTIF** pada header tabel audit untuk menyorot gestur yang rekaman `ACTION`-nya mirip `REST` (`Aksi ≈ Istirahat (rasio×)`) atau elektrodanya kliping/datar (`Gangguan Sensor`).
3. **Penampil Sinyal Penuh & Windowing:** Klik **Sinyal** pada baris gestur.
   - Klik **Windowing: AKTIF / NONAKTIF** untuk menampilkan atau menyembunyikan area berlabel `PREP`, `ACTION #1..N`, dan `REST #1..N` beserta tombol lompat cepat.
   - Klik **Penjaga Aksi: AKTIF / NONAKTIF** untuk menyorot jendela `ACTION #k` bermasalah dengan arsiran oranye/merah muda, label `⚠ ACT #k ≈REST` / `FAULT`, tanda pada minimap, dan banner ringkasan.
   - Seret secara horizontal pada grafik untuk memperbesar hingga resolusi 1:1 1000 Hz; ganti tampilan antara **Envelope / Terfilter (p1–p6)** dan **ADC Mentah (r1–r6)**.
4. **Ambil Ulang (Retake):** Klik **Ambil Ulang** pada gestur yang belum lengkap untuk membuat sesi pengambilan ulang cepat dengan biodata partisipan yang sama.
5. **Hapus Semua Sesi (dengan Tawaran Backup):** Klik **Hapus Semua Sesi** di banner partisipan. Dialog konfirmasi menawarkan tombol **Unduh Backup Partisipan (.json)** terlebih dahulu sebelum penghapusan permanen.

---

## 9. Backup, Impor & Penggabungan Partisipan

Di `/admin/status`, klik **Backup / Impor / Gabung**:
- **Ekspor Backup:** Unduh file JSON portabel `semg-acquisition-backup-v1` untuk partisipan terpilih atau seluruh database.
- **Impor Backup:** Unggah file JSON backup (atau JSON dari aplikasi lain), periksa pratinjau kering (partisipan, sesi, jumlah duplikat, sampel EMG), pilih **Gunakan ID asli**, **Gabungkan ke partisipan yang ada**, atau **ID Khusus**, pilih strategi duplikat (**Lewati duplikat** atau **Salinan baru**), lalu klik **Impor Backup Sekarang**.
- **Gabung Partisipan:** Pindahkan seluruh sesi dari Partisipan Sumber ke Partisipan Tujuan (dengan opsi penyelarasan biodata) saat menggabungkan data dari database lain.

---

## 10. Mengekspor Dataset PhysioNet / GRABMyo (`/admin/dataset`)

1. Buka **Ekspor Dataset** (`/admin/dataset`) dari sidebar Admin.
2. Pilih partisipan (klik **Khusus 1000 Hz** untuk menyaring sesi legacy 200 Hz).
3. Periksa **Aturan Pengemasan WFDB & PhysioNet**:
   - Biarkan **De-identifikasi partisipan** aktif (`P01, P02...`; menghapus nama & timestamp asli).
   - Biarkan **Khusus 1000 Hz**, **Hanya sesi selesai**, **Sertakan ISTIRAHAT (Gestur 13)**, dan **Buang sampel transisi** aktif untuk rilis publikasi bersih.
   - Opsional centang **Sertakan salinan CSV kerja ter-deidentifikasi** untuk pelatihan langsung di `semg-pp-ml`.
4. Isi **Judul Dataset**, **Versi**, **Lisensi** (`CC BY 4.0` atau `ODC-By 1.0`), **Penulis**, **Email**, **Institusi**, dan **Persetujuan Etik**.
5. Tinjau **Checklist Kesiapan PhysioNet** di sisi kanan, lalu klik **Ekspor Dataset PhysioNet (.zip)**.
6. Verifikasi lokal dengan Python (`pip install wfdb`):
   ```powershell
   # Di dalam folder ZIP hasil ekstrak
   python physionet_load_example.py
   ```

---

## 11. Kontrol LLM & XR melalui Server MCP

Aplikasi ini dilengkapi server **Model Context Protocol (MCP)** bawaan dengan **26 tool**, **10 resource**, dan **2 prompt terpandu** (referensi konfigurasi lengkap di [MCP_GUIDE.md](MCP_GUIDE.md)):

- **Streamable HTTP (untuk LLM LAN & headset XR):** `http://127.0.0.1:3000/api/mcp`
  - **Localhost (`127.0.0.1` / `::1`)** dapat diakses tanpa token.
  - **Klien jarak jauh / LAN / XR** harus mengisi `MCP_API_KEY` di `.env` dan mengirim header `Authorization: Bearer <MCP_API_KEY>`.
- **Transport `stdio` (untuk Klien LLM Desktop — Antigravity, Claude Desktop, Cursor, Gemini CLI):**
  ```powershell
  npm run mcp
  ```
- **Yang dapat dilakukan oleh LLM atau asisten XR:**
  - **Perangkat & Bridge:** cek kesehatan (`get_hardware_status`), pindai USB/BLE (`list_bridge_devices`), mulai/hentikan/hubungkan/putuskan bridge, serta pilih kanal (`set_bridge_channels`).
  - **Kontrol Sesi & Protokol:** buat batch sesi berurutan (`create_session_batch`), mulai/jeda/lanjutkan/hentikan/ulangi/fokus/batalkan sesi (`control_session`, `cancel_session`), buat/ubah protokol (`create_or_update_config`), ubah gestur & label multibahasa (`create_or_update_gesture`), serta ubah pengaturan (`update_app_settings`).
  - **Audit, Laporan & Ekspor:** audit seluruh 12 gestur (`audit_participant`), periksa jendela `ACTION ≈ REST` (`get_session_signal_summary`), buat laporan kualitas Markdown/HTML (`generate_audit_report` → `exports/reports/`), ekspor sesi CSV/JSON (`export_session_data` → `exports/sessions/`), dan bangun arsip `.zip` WFDB PhysioNet (`export_physionet_dataset` → `exports/physionet/`).
- **Guardrail Keamanan:** Aksi destruktif (`cancel_session`, `restart`, `merge_participants`) mewajibkan `confirm: true`; mengubah nama kanonik `Gesture.name` mewajibkan `confirmRenameCanonical: true`.

---

## 12. Aksesibilitas & Pengoperasian XR (WAI-ARIA / WCAG 2.2 AA)

- **Keyboard & Pembaca Layar (NVDA, JAWS, VoiceOver, TalkBack):**
  - Tekan `Tab` saat halaman terbuka untuk menampilkan tautan **Lompat ke konten utama**.
  - Seluruh modal memakai `<dialog>` native (`Esc` menutup dan mengembalikan fokus ke tombol pembuka); semua formulir memakai `<label>` eksplisit dan `<fieldset>/<legend>`; tabel data memiliki `<caption>` dan `<th scope="col">`.
  - Layar Partisipan mengumumkan hitung mundur dan perpindahan fase (`PREPARATION`, `ACTION`, `REST`) secara sopan (`polite`) serta peringatan sinyal/putus koneksi secara tegas (`assertive`) lewat announcer terpusat (tanpa spam timer).
  - Grafik `<canvas>` live maupun rekaman menyediakan `role="img"` beserta ringkasan teks bagi teknologi asistif.
- **Kenyamanan Visual & Gerakan:** Mengikuti preferensi OS `prefers-reduced-motion` dan Mode Kontras Tinggi (`forced-colors: active`), ditambah preset tema **Kontras Tinggi**.
- **Browser Spasial XR (Quest, visionOS, Android XR, WebXR):**
  - Aktifkan **Mode Aksesibilitas XR & Target Besar** di `/admin/config` (atau melalui MCP `update_app_settings`) untuk memperbesar tombol/input menjadi `>= 44×44 px` dengan garis fokus tebal bagi seleksi tatapan mata, pointer tangan, dan perintah suara Label-in-Name.

---

## 13. Pemecahan Masalah

| Masalah | Penyebab & Solusi |
|---|---|
| Bridge menampilkan **Bridge Offline** | Jalankan `emg_bridge.py` lewat Dashboard (**Mulai Bridge**) atau terminal (`python emg_bridge.py --transport auto`). |
| Port terputus / sedang dipakai | Tutup Arduino Serial Monitor atau proses `emg_bridge.py` lain; pastikan kabel USB-C adalah kabel data. |
| Frekuensi sampling jauh dari 1000 Hz | Pastikan papan menjalankan firmware `semg-device` v2 via USB (BLE memang didesain 100 Hz). |
| Peringatan **AKSI ≈ ISTIRAHAT** muncul saat merekam | Kontraksi partisipan terlalu lemah atau kontak elektroda kurang baik; cek `/admin/device` atau matikan sementara lewat **Penjaga Aksi: NONAKTIF**. |
| `/api/mcp` jarak jauh mengembalikan HTTP `401` | Isi `MCP_API_KEY` di `.env`, restart Next.js, dan kirim `Authorization: Bearer <MCP_API_KEY>` (localhost tanpa token). |
| Aplikasi terasa lambat di mode dev | Jalankan mode produksi (`start-app.bat` atau `npm run build && npm run start`) alih-alih `npm run dev`. |
| Error Prisma client tidak ditemukan | Jalankan `npx prisma generate` (atau `npm run db:setup`). |
| Layar partisipan belum mendeteksi sesi aktif | Buka sesi di Panel Kontrol Peneliti (`/admin/sessions/[id]`), atau masukkan ID Sesi secara manual. |
