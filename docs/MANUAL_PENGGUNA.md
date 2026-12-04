# Manual pengguna: semg-acquisition

Versi Bahasa Inggris: [USER_MANUAL.md](USER_MANUAL.md)

Manual ini mencakup pemasangan aplikasi web dan bridge, merekam sesi, dan memeriksa rekaman. Firmware diunggah dari `semg-device`; ikuti manual di sana terlebih dahulu.

Panduan operator lengkap dalam Bahasa Indonesia ada di `docs/PANDUAN_MANUAL_PENGGUNAAN_SISTEM.md`, dan pemasangan di PC baru ada di `docs/SETUP-ON-NEW-PC.md`.

## 1. Yang diperlukan

- Seeed XIAO nRF52840 Sense dengan firmware dari `semg-device` sudah terunggah
- Enam modul EMG analog "Hello sEMG", diberi daya dari **3V3** (jangan pernah 5 V)
- Kabel USB-C untuk data (bukan kabel pengisi daya saja); laptop sebaiknya memakai baterai untuk mengurangi interferensi listrik
- PC Windows dengan Node.js 20 atau lebih baru, Python 3, dan PostgreSQL 16

## 2. Pasang sensor

| Sensor | Pin XIAO |
|---|---|
| Sinyal kanal 1 | A0 |
| Sinyal kanal 2 | A1 |
| Sinyal kanal 3 | A2 |
| Sinyal kanal 4 | A3 |
| Sinyal kanal 5 | A4 |
| Sinyal kanal 6 | A5 |
| VCC semua sensor | 3V3 |
| GND semua sensor | GND |

Kanal *n* disimpan sebagai `r<n>` (mentah) dan `p<n>` (envelope). Jika modul hanya berjalan pada 5 V, gunakan pembagi tegangan pada keluarannya. A4 dan A5 juga pin I²C; jangan hubungkan apa pun lain ke keduanya.

## 3. Siapkan basis data

1. Pasang PostgreSQL 16 dan catat kata sandi untuk pengguna `postgres`.
2. Buat basis data:
   ```bash
   psql -U postgres -c "CREATE DATABASE emg_db;"
   ```
3. Di folder proyek, pasang paket aplikasi web:
   ```bash
   npm install
   ```
4. Buat berkas `.env` di folder proyek (tidak di-commit):
   ```env
   DATABASE_URL="postgresql://postgres:<kata-sandi-anda>@localhost:5432/emg_db"
   JWT_SECRET="<string acak yang panjang>"
   ```
5. Buat tabel dan klien Prisma:
   ```bash
   npx prisma db push
   npx prisma generate
   ```

Gunakan `prisma db push`, bukan `prisma migrate dev`. Jangan pernah menjalankan `prisma migrate reset` pada basis data yang berisi rekaman: perintah itu menghapus semua tabel.

Untuk memulihkan cadangan (berkas `pg_dump` format kustom):
```bash
pg_restore -U postgres -d emg_db --no-owner emg_db_full_YYYY-MM-DD.dump
npx prisma generate
```

## 4. Jalankan aplikasi web

```bash
npm run dev
```

Buka http://localhost:3000/admin. Pada kunjungan pertama dibuat akun admin dengan nama pengguna `admin` dan kata sandi `admin123`. **Ganti kata sandi sebelum data partisipan dimasukkan.**

Lalu di panel admin:

1. **Gesture:** tambahkan 12 gestur dan unggah video instruksi untuk setiap gestur.
2. **Konfigurasi:** atur waktu protokol (detik persiapan, aksi, istirahat, dan jumlah repetisi), lalu aktifkan satu konfigurasi.

## 5. Jalankan bridge Python

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Buka `emg_bridge.py` dan atur `SERIAL_PORT` ke port papan (misalnya `"COM3"`, ditampilkan di **Tools → Port** pada Arduino IDE). Lalu:

```bash
python emg_bridge.py
```

Jalankan hanya **satu** bridge pada satu waktu. Periksa http://127.0.0.1:8000/health: dengan papan terhubung, `"serialConnected"` harus `true` dan `"sampleRateHz"` mendekati 1000.

## 6. Rekam sesi

1. Di panel admin, buka **Buat Sesi Baru**, masukkan data partisipan, dan pilih gestur.
2. Buka layar sesi lalu mulai. Layar menghitung mundur, lalu berganti antara Persiapan, Aksi, dan Istirahat untuk jumlah repetisi yang dikonfigurasi.
3. Bridge harus sudah berjalan. Bridge memberi label fase pada setiap sampel dan mengunggah sampel tersebut. Jika bridge tidak berjalan, tidak ada EMG yang disimpan untuk sesi itu.
4. Di akhir, buka sesi di **Riwayat Sesi** untuk memeriksa jumlah sampel dan mengekspor CSV atau JSON.

## 7. Verifikasi rekaman

Lakukan ini pada sesi uji singkat sebelum merekam partisipan.

**Kesehatan bridge** (http://127.0.0.1:8000/health):

| Kolom | Yang diharapkan |
|---|---|
| `sampleRateHz` | 990 sampai 1010 |
| `sessionDroppedSamples` | 0 |
| `crcErrors` | 0 atau sangat rendah |
| `uploadBatchesFailed` | 0 |

**Pemeriksaan basis data** (ganti id sesi):

```sql
SELECT count(*) AS total,
       min("sampleIndex") AS idx_min, max("sampleIndex") AS idx_max,
       max("elapsedMs") / 1000.0 AS seconds,
       count(*) FILTER (WHERE "isTransition") AS transition,
       count(*) FILTER (WHERE phase = 'ACTION') AS action,
       count(*) FILTER (WHERE phase = 'REST') AS rest
FROM "EmgRecord" WHERE "sessionId" = '<id sesi>';
```

Lulus jika `idx_max = total - 1` (tanpa celah), `total` kira-kira `seconds × 1000`, dan `action` serta `rest` keduanya di atas nol.

**Pemeriksaan sinyal:** untuk satu orang, pastikan nilai mentah berubah antara Aksi dan Istirahat. Jika nilainya berayun di seluruh rentang bahkan saat istirahat, perbaiki kontak elektroda, elektroda referensi, dan interferensi listrik terlebih dahulu.

## 8. Pemecahan masalah

| Masalah | Solusi |
|---|---|
| Bridge melaporkan port terputus | `SERIAL_PORT` salah, kabel hanya untuk pengisian daya, atau program lain memakai port (Serial Monitor, bridge kedua). |
| `sampleRateHz` jauh di bawah 1000 | Papan menjalankan sketch lama atau keluaran teks. Unggah ulang dari `semg-device`. |
| `crcErrors` terus naik | Kabel longgar atau hub USB. Hubungkan papan langsung ke PC. |
| Sesi tidak memiliki baris EMG | Bridge belum berjalan saat sesi dimulai, atau aplikasi web tidak berjalan di port 3000. |
| `Module not found: app/generated/prisma` | Jalankan `npx prisma generate`. |
| Galat koneksi basis data | Layanan PostgreSQL berhenti, atau `DATABASE_URL` di `.env` salah. |
| Port 3000 sedang dipakai | `npm run dev -- -p 3001`, lalu perbarui `NEXTJS_BASE_URL` di `emg_bridge.py` dan origin CORS. |

## 9. Perlindungan data

Rekaman, cadangan basis data, dan ekspor berisi data pribadi partisipan penelitian. Jangan di-commit ke repositori, dan jangan commit `.env`. Tangkapan layar di `docs/` tidak boleh menampilkan nama asli partisipan.
