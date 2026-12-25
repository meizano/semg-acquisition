# Manual Pengguna: semg-acquisition

🇬🇧 [English](USER_MANUAL.md) · 🇲🇾 **Bahasa Malaysia** · 🇮🇩 [Bahasa Indonesia](MANUAL_PENGGUNA.md)

Penerangan Perisian: [SOFTWARE_DESCRIPTION.md](SOFTWARE_DESCRIPTION.md) · [PENERANGAN_PERISIAN.md](PENERANGAN_PERISIAN.md) · [DESKRIPSI_PERANGKAT_LUNAK.md](DESKRIPSI_PERANGKAT_LUNAK.md) · Panduan MCP: [MCP_GUIDE.md](MCP_GUIDE.md)

---

## 1. Keperluan & Pendawaian Sensor

**Perkakasan**
- Seeed Studio XIAO nRF52840 atau XIAO nRF52840 Sense yang telah dimuat naik perisian tegar `semg-device` (`acquisition/emg_1khz`)
- 6 × modul sensor sEMG analog berkuasa **3V3** (jangan guna 5 V)
- Kabel data USB-C (atau Bluetooth LE `XIAO-sEMG` bagi semakan tanpa wayar); disyorkan guna kuasa bateri komputer riba semasa rakaman untuk mengurangkan gangguan arus ulang-alik 50 Hz

**Perisian**
- Komputer Windows 10/11 dengan **Node.js 20+**, **Python 3.10+**, dan **PostgreSQL 16**

**Pemetaan Pin Sensor**

| Saluran | Pin XIAO | Lajur Pangkalan Data | Baris Lengan Bawah (Sisi Tapak Tangan Kanan) |
|---|---|---|---|
| CH1 | `A0` | `r1`, `p1` | Baris 1 (4 cm dari lipatan pergelangan tangan) |
| CH2 | `A1` | `r2`, `p2` | Baris 1 |
| CH3 | `A2` | `r3`, `p3` | Baris 1 |
| CH4 | `A3` | `r4`, `p4` | Baris 2 (menghala ke siku) |
| CH5 | `A4` | `r5`, `p5` | Baris 2 |
| CH6 | `A5` | `r6`, `p6` | Baris 2 |
| VCC / GND | `3V3` / `GND` | — | Bekalan 3.3 V & GND sepunya |

---

## 2. Persediaan Pangkalan Data & Aplikasi Web

1. Cipta pangkalan data PostgreSQL:
   ```powershell
   psql -U postgres -c "CREATE DATABASE emg_db;"
   ```
2. Pasang pakej web dan salin `.env.example` kepada `.env` (jangan muat naik `.env` ke Git):
   ```powershell
   npm install
   copy .env.example .env
   ```
   ```env
   DATABASE_URL="postgresql://postgres:<kata-laluan>@localhost:5432/emg_db"
   JWT_SECRET="<rentetan-rawak-panjang>"
   MCP_API_KEY="" # pilihan: hanya diperlukan bagi akses jauh LAN LLM / XR ke /api/mcp
   ```
3. Tolak skema, jana klien Prisma, dan isi data lalai (admin lalai, konfigurasi aktif, dan 12 gestur kanonik — tidak memadam data sedia ada):
   ```powershell
   npm run db:setup
   ```
   *(Anda juga boleh menggunakan DDL SQL kendiri melalui `psql -U postgres -d emg_db -f prisma/schema.sql`, diikuti `npx prisma generate` dan `npm run db:seed`. Jangan jalankan `prisma migrate reset` pada pangkalan data yang mengandungi rakaman.)*

4. **Jalankan dalam Mod Produksi (Disyorkan — Pantas, Tanpa Lengahan Kompilasi):**
   - **Pelancar Windows satu klik:** dwi-klik **`start-app.bat`** (menyemak keperluan, memulakan `emg_bridge.py` + `npm run start`, membuka `/admin`; menyokong `--rebuild`, `--sim`, `--ble`, `--usb`, `--no-bridge`). Hentikan dengan **`stop-app.bat`**.
   - **Terminal manual:**
     ```powershell
     npm run build
     npm run start
     ```
     *(Untuk pembangunan kod sahaja, guna `npm run dev`.)*
5. Buka **http://localhost:3000/admin**. Akaun lalai kali pertama ialah `admin` / `admin123` — **tukar kata laluan ini sebelum merakam data peserta sebenar**.

---

## 3. Menjalankan & Mengawal Jambatan Perkakasan (`emg_bridge.py`)

Sediakan persekitaran Python sekali sahaja:
```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Jambatan ini bersifat **kendiri dan fleksibel** — boleh dikawal melalui **CLI** atau **Papan Pemuka Admin**:

- **Pilihan A — Kawalan Papan Pemuka:** Buka `/admin/device` atau `/admin`, klik **Mula Bridge**, pilih **Auto (USB Lalai)**, **Kabel USB (1000 Hz)**, **Bluetooth (BLE 100 Hz)**, atau **Simulator (1000 Hz)**, pilih port COM atau imbas BLE, dan pilih saluran (`CH1–CH6`) yang hendak dibaca/dirakam.
- **Pilihan B — CLI Kendiri:**
  ```powershell
  # Pengesanan automatik XIAO USB (1000 Hz lalai)
  python emg_bridge.py --transport auto

  # Port COM USB khusus + saluran tertentu
  python emg_bridge.py --transport usb --serial-port COM19 --channels 1,2,3,4,5,6

  # Bluetooth LE tanpa wayar (100 Hz RMS)
  python emg_bridge.py --transport ble --ble-name XIAO-sEMG

  # Simulator sintetik 1000 Hz (ujian tanpa perkakasan)
  python emg_bridge.py --transport sim

  # Mod interaktif CLI (tukar sambungan/saluran secara langsung)
  python emg_bridge.py --interactive
  ```

---

## 4. Semakan Peranti Sebelum Rakaman (`/admin/device`)

Sebelum setiap sesi peserta, buka **Semakan Peranti** (`/admin/device`):
1. Pastikan status ialah **ONLINE STREAMING** dan **Kadar Persampelan** berada pada **990 – 1010 Hz** (USB) dengan `0` ralat CRC dan `0` sampel hilang.
2. Minta peserta relaks, kemudian genggam tangan / bengkokkan jari:
   - Pastikan garis asas berada sekitar **1700–2200 kiraan ADC** (tiada saluran tersangkut pada `0` atau `4095`).
   - Pastikan setiap lencana saluran memaparkan **OK** (bukan **FLAT / WEAK** atau **CLIP / RAIL**).

---

## 5. Bahasa, Tema & Konfigurasi Protokol (`/admin/config`)

1. **Bahasa:** Tukar antara **English**, **Bahasa Malaysia**, dan **Bahasa Indonesia** melalui bar sisi atau `/admin/config`.
   - *Menambah bahasa baharu:* salin `lang/en.json` kepada `lang/<kod>.json` (contohnya `lang/sg.json`), kemas kini `"lang.name"` dan terjemahan, lalu muat semula — bahasa baharu akan muncul secara automatik.
2. **Tema, Mod Warna & Kebolehcapaian XR:** Pilih **Gelap**, **Cerah**, atau **Sistem**, pilih daripada 9 tema warna (*Bio-Teal*, *Monokai Dark Soda*, *Crimson Pulse*, *Solar Amber*, dsb.), togol **Kekalkan Plot Isyarat Gelap dalam Mod Cerah**, dan pilihan untuk menghidupkan **Mod Kebolehcapaian XR & Sasaran Besar** (`>= 44×44 px` & garis fokus tebal bagi tatapan mata / pancaran tangan XR serta peranti bantuan). Tetapan disimpan dalam `settings.json`.
3. **Protokol Pemasa:** Tetapkan tempoh `Persediaan` (`3 s`), `Aksi` (`5 s`), `Rehat` (`3 s`), `Ulangan` (`10×`), waktu potong Pagi/Petang, serta selang rehat otot minimum, kemudian aktifkan satu konfigurasi.

---

## 6. Mengurus Gestur & Media Fasa Rehat (`/admin/gestures`)

1. **Sunting Media Fasa Rehat:** Di bahagian atas `/admin/gestures`, buka **Media Fasa Rehat (Panduan Relaksasi)**.
   - Pilih penapis **Video atau Imej**, **Video**, atau **Imej**, muat naik fail anda (`MP4/WebM/OGG` atau `PNG/JPG/WebP/GIF/AVIF`), semak pratonton, dan klik **Simpan Media Rehat**.
   - Anda juga boleh klik **Pulihkan Video Lalai** (`/videos/hand_relax.mp4`) atau **Guna Skrin Terbina**.
2. **Tambah / Sunting Gestur:** Klik **Tambah Gestur** atau **Edit** pada mana-mana kad.
   - Kekalkan **Kod / Nama Kanonik Gestur** selaras dengan jadual kelas ML (`Telunjuk Atas` … `Kelingking Bawah`).
   - Pilihan untuk mengisi nama paparan setempat bagi setiap bahasa tersedia (jika dikosongkan, Label Paparan Utama digunakan).
   - Muat naik sama ada **Video** (lakaran kecil diambil automatik dari bingkai pertengahan) atau **Imej**.

---

## 7. Menjalankan Sesi Rakaman

### Langkah A — Cipta Sesi Baharu (`/admin/sessions/new`)
1. Pilih **Sesi Pagi** atau **Sesi Petang**.
2. Lengkapkan maklumat wajib peserta: **ID Peserta**, **Umur**, **Jantina** (butang radio), dan **Tangan Dominan** (butang radio), serta Nama dan Nota Klinikal (pilihan).
3. Klik kad gestur untuk memilih 1 atau kesemua 12 gestur.
4. Seret baris pada **Tangga Susunan Pelaksanaan** (atau guna `↑` / `↓`) untuk menetapkan urutan rakaman, kemudian klik **Cipta Sesi Berturutan**.

### Langkah B — Buka Skrin Peserta
1. Pada paparan peserta, buka **http://localhost:3000/** dan klik **Mula Sesi** (`/session`).
2. Skrin akan **menyambung secara automatik** ke sesi aktif penyelidik (sahkan ID Sesi yang tertera). Jika perlu, klik lencana **ID Sesi** pada bila-bila masa untuk bertukar sesi atau masukkan ID secara manual.
3. Pada skrin besar, video dan pemasa dipaparkan **lebih besar di tengah** manakala grafik pengesahan isyarat 6-saluran yang padat berada di **sebelah kanan**.

### Langkah C — Kawal melalui Panel Kawalan Penyelidik (`/admin/sessions/[id]`)
- **Mula Sesi:** Memulakan kiraan detik 3-2-1 (memaparkan lakaran kecil gestur), kemudian mengitar **PERSEDIAAN** biru pekat (`CONTOH AKSI`) → **AKSI** hijau → **REHAT** jingga.
- **Jeda / Sambung (Pause / Continue):** Membekukan pemasa peserta dan rakaman `emg_bridge.py` secara serentak sehingga disambung semula.
- **Mula Semula (Restart):** Mengosongkan sampel bagi gestur semasa sahaja dan menetapkannya semula ke Ulangan #1 (gestur lain tidak terjejas).
- **Gestur Sebelumnya / Pilih Gestur:** Lompat ke mana-mana gestur dalam urutan sesi peserta.
- **Batal Sesi (butang atas):** Membuang sesi belum mula atau sedang berjalan tanpa memadam gestur yang telah selesai sebelumnya.
- **Amaran Isyarat Aksi (`Action Guard: HIDUP / MATI`):** Togol dalam Panel Penyelidik (atau bar atas Skrin Peserta; disegerakkan secara langsung dan disimpan dalam `settings.json`). Apabila HIDUP semasa rakaman, sistem menentukur garis dasar `PREPARATION`/`REST` dan memberi amaran serta-merta berwarna **merah jambu** jika sensor terputus atau klip/mendatar (`TIADA DATA` / `RALAT SENSOR` beserta pin `A0–A5`), atau berwarna **jingga** jika isyarat semasa `ACTION` kelihatan seperti `REST` (`RMS AKSI < 1.25× garis dasar REHAT` selepas tempoh reaksi `650 ms`), sambil menjejak ulangan yang ditandakan.
- **Pemantau Langsung & Audit Tamat Sesi:** Pantau status Skrin Peserta secara langsung; selepas tamat, semak **Ringkasan Data & Audit Kelengkapan Langsung** (termasuk lencana `Aksi ≈ Rehat` / `Ralat Sensor`) terus di bawah panel kawalan.

---

## 8. Audit Kelengkapan, Windowing & Pemadaman Sesi (`/admin/status`)

1. Pilih peserta untuk menyemak kesemua 12 gestur.
2. **Sasaran Pintar Frekuensi:**
   - Pada **1000 Hz**, 5 s × 10 ulangan menyasarkan **50,000 sampel AKSI** (5,000/ulangan).
   - Rakaman legasi **200 Hz** dinilai pada sasaran **10,000 sampel**; **BLE 100 Hz** pada **5,000 sampel**.
   - Setiap baris memaparkan `Hz diukur / Hz nominal` dan menandakan sisihan melebihi `10%`.
   - Togol **Amaran Isyarat Aksi: HIDUP / MATI** di bahagian atas jadual audit untuk menyorot gestur di mana rakaman `ACTION` menyerupai `REST` (`Aksi ≈ Rehat (nisbah×)`) atau elektrod mengalami klip/mendatar (`Ralat Sensor`).
3. **Paparan Isyarat Penuh & Windowing:** Klik **Isyarat** pada baris gestur.
   - Klik **Windowing: HIDUP / MATI** untuk menunjuk atau menyembunyikan kawasan berlabel `PREP`, `ACTION #1..N`, dan `REST #1..N` serta cip lompatan cepat.
   - Klik **Pengawal Aksi: HIDUP / MATI** untuk menyorot tetingkap `ACTION #k` bermasalah dengan jalur condong jingga/merah jambu, label `⚠ ACT #k ≈REST` / `FAULT`, penanda peta mini, dan sepanduk ringkasan.
   - Seret secara melintang untuk zum hingga resolusi 1:1 1000 Hz; tukar antara **Sampul / Tapisan (p1–p6)** dan **ADC Mentah (r1–r6)**.
4. **Ambil Semula (Retake):** Klik **Ambil Semula** pada gestur tidak lengkap untuk mencipta sesi ulangan pantas dengan biodata peserta yang sama.
5. **Padam Semua Sesi (dengan Tawaran Sandaran):** Klik **Padam Semua Sesi** pada sepanduk peserta. Dialog pengesahan menawarkan **Muat Turun Sandaran Peserta (.json)** dahulu sebelum pemadaman kekal.

---

## 9. Sandaran, Import & Penggabungan Peserta

Di `/admin/status`, klik **Sandaran / Import / Gabung**:
- **Eksport Sandaran:** Muat turun fail JSON mudah alih `semg-acquisition-backup-v1` bagi peserta semasa atau seluruh pangkalan data.
- **Import Sandaran:** Muat naik fail JSON sandaran (atau JSON daripada aplikasi lain), semak pratonton kering (peserta, sesi, pendua, sampel EMG), pilih sama ada **Kekalkan ID asal**, **Gabung ke peserta sedia ada**, atau **ID Tersuai**, pilih strategi pendua (**Langkau pendua** atau **Salinan baharu**), lalu klik **Import Sandaran Sekarang**.
- **Gabung Peserta:** Pindahkan semua sesi daripada Peserta Sumber ke Peserta Sasaran (dengan pilihan penyelarasan biodata) apabila menggabungkan data dari pangkalan data berbeza.

---

## 10. Mengeksport Dataset PhysioNet / GRABMyo (`/admin/dataset`)

1. Buka **Eksport Dataset** (`/admin/dataset`) daripada bar sisi Admin.
2. Pilih peserta (klik **1000 Hz Sahaja** untuk menapis sesi legasi 200 Hz).
3. Semak **Peraturan Pembungkusan WFDB & PhysioNet**:
   - Kekalkan **Nyah-pengenalan peserta** aktif (`P01, P02...`; membuang nama & cap masa mentah).
   - Kekalkan **1000 Hz Sahaja**, **Sesi selesai sahaja**, **Sertakan REHAT (Gestur 13)**, dan **Buang sampel peralihan** untuk kualiti penerbitan.
   - Pilihan untuk menandakan **Sertakan salinan CSV kerja tanpa identiti** bagi latihan terus dalam `semg-pp-ml`.
4. Isi **Tajuk Dataset**, **Versi**, **Lesen** (`CC BY 4.0` atau `ODC-By 1.0`), **Pengarang**, **E-mel**, **Institusi**, dan **Kelulusan Etika**.
5. Semak **Senarai Semak Kesediaan PhysioNet** di sebelah kanan, kemudian klik **Eksport Dataset PhysioNet (.zip)**.
6. Sahkan secara tempatan dengan Python (`pip install wfdb`):
   ```powershell
   # Di dalam folder ZIP yang diekstrak
   python physionet_load_example.py
   ```

---

## 11. Kawalan LLM & XR melalui Pelayan MCP

Aplikasi ini dilengkapi pelayan **Model Context Protocol (MCP)** terbina dengan **26 alat (tools)**, **10 sumber**, dan **2 prompt terpandu** (rujukan konfigurasi penuh dalam [MCP_GUIDE.md](MCP_GUIDE.md)):

- **Streamable HTTP (untuk LLM LAN & set kepala XR):** `http://127.0.0.1:3000/api/mcp`
  - **Localhost (`127.0.0.1` / `::1`)** berfungsi tanpa token.
  - **Klien jauh / LAN / XR** perlu menetapkan `MCP_API_KEY` dalam `.env` dan menghantar `Authorization: Bearer <MCP_API_KEY>`.
- **Pengangkutan `stdio` (untuk Klien LLM Desktop — Antigravity, Claude Desktop, Cursor, Gemini CLI):**
  ```powershell
  npm run mcp
  ```
- **Perkara yang boleh dilakukan oleh LLM atau pembantu XR:**
  - **Perkakasan & Bridge:** semak kesihatan (`get_hardware_status`), imbas USB/BLE (`list_bridge_devices`), mula/henti/sambung/putus bridge, dan pilih saluran (`set_bridge_channels`).
  - **Kawalan Sesi & Protokol:** cipta kelompok sesi berturutan (`create_session_batch`), mula/jeda/sambung/henti/mula semula/fokus/batal sesi (`control_session`, `cancel_session`), cipta/sunting protokol (`create_or_update_config`), sunting gestur & label berbilang bahasa (`create_or_update_gesture`), dan ubah tetapan (`update_app_settings`).
  - **Audit, Laporan & Eksport:** audit kesemua 12 gestur (`audit_participant`), semak tetingkap `ACTION ≈ REST` (`get_session_signal_summary`), jana laporan kualiti Markdown/HTML (`generate_audit_report` → `exports/reports/`), eksport sesi CSV/JSON (`export_session_data` → `exports/sessions/`), dan bina arkib `.zip` WFDB PhysioNet (`export_physionet_dataset` → `exports/physionet/`).
- **Pengawal Keselamatan:** Tindakan pemadaman (`cancel_session`, `restart`, `merge_participants`) memerlukan `confirm: true`; menukar `Gesture.name` kanonik memerlukan `confirmRenameCanonical: true`.

---

## 12. Kebolehcapaian & Operasi XR (WAI-ARIA / WCAG 2.2 AA)

- **Papan Kekunci & Pembaca Skrin (NVDA, JAWS, VoiceOver, TalkBack):**
  - Tekan `Tab` apabila halaman dimuatkan untuk memaparkan pautan **Langkau ke kandungan utama**.
  - Semua modal menggunakan `<dialog>` asli (`Esc` menutup dan memulihkan fokus); semua borang mempunyai `<label>` eksplisit dan `<fieldset>/<legend>`; jadual data menyertakan `<caption>` dan `<th scope="col">`.
  - Skrin Peserta mengumumkan kiraan detik dan peralihan fasa (`PREPARATION`, `ACTION`, `REST`) secara sopan (`polite`) serta amaran isyarat/terputus secara tegas (`assertive`) melalui pengumum berpusat (tanpa spam pemasa).
  - Graf `<canvas>` langsung dan rakaman mempunyai `role="img"` beserta ringkasan teks bagi teknologi bantuan.
- **Keselesaan Visual & Gerakan:** Menghormati `prefers-reduced-motion` OS dan mod Kontras Tinggi (`forced-colors: active`), di samping preset tema **Kontras Tinggi**.
- **Pelayar Spatial XR (Quest, visionOS, Android XR, WebXR):**
  - Aktifkan **Mod Kebolehcapaian XR & Sasaran Besar** dalam `/admin/config` (atau melalui MCP `update_app_settings`) untuk membesarkan butang/input kepada `>= 44×44 px` dengan garisan fokus jelas bagi tatapan mata, pancaran tangan, dan arahan suara Label-dalam-Nama.

---

## 13. Penyelesaian Masalah

| Masalah | Punca & Penyelesaian |
|---|---|
| Bridge memaparkan **Bridge Offline** | Mulakan `emg_bridge.py` melalui Papan Pemuka (**Mula Bridge**) atau terminal (`python emg_bridge.py --transport auto`). |
| Port terputus / sedang digunakan | Tutup Arduino Serial Monitor atau proses `emg_bridge.py` lain; pastikan kabel USB-C menyokong data. |
| Kadar persampelan jauh dari 1000 Hz | Pastikan papan menjalankan perisian tegar `semg-device` v2 melalui USB (BLE direka pada 100 Hz). |
| Amaran **AKSI ≈ REHAT** muncul semasa rakaman | Kontraksi peserta terlalu lemah atau sentuhan elektrod longgar; semak `/admin/device` atau senyapkan sementara melalui **Pengawal Aksi: MATI**. |
| `/api/mcp` jarak jauh memulangkan HTTP `401` | Tetapkan `MCP_API_KEY` dalam `.env`, mulakan semula Next.js, dan hantar `Authorization: Bearer <MCP_API_KEY>` (localhost tidak memerlukan token). |
| Aplikasi terasa perlahan dalam mod dev | Jalankan mod produksi (`start-app.bat` atau `npm run build && npm run start`) berbanding `npm run dev`. |
| Ralat klien Prisma hilang | Jalankan `npx prisma generate` (atau `npm run db:setup`). |
| Skrin peserta tidak mengesan sesi aktif | Buka sesi dalam Panel Kawalan Penyelidik (`/admin/sessions/[id]`), atau masukkan ID Sesi secara manual. |
