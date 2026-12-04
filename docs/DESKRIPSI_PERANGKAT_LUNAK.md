# Deskripsi perangkat lunak: semg-acquisition

Versi Bahasa Inggris: [SOFTWARE_DESCRIPTION.md](SOFTWARE_DESCRIPTION.md)

## 1. Identifikasi

| Item | Nilai |
|---|---|
| Nama | Sistem Akuisisi sEMG (semg-acquisition) |
| Jenis | Aplikasi web dengan basis data dan bridge serial Python, untuk merekam sesi electromyography permukaan (sEMG) yang berlabel |
| Tujuan | Memandu partisipan melalui protokol gestur, merekam enam kanal sEMG pada 1000 Hz dengan fase protokol pada setiap sampel, serta menyimpan dan mengekspor rekaman |
| Bagian dari | Penelitian tesis "Machine Learning-Based sEMG Finger-Palm Gesture Classification for One-Handed Mixed Reality Text Input" (Universiti Teknikal Malaysia Melaka) |
| Bahasa | TypeScript (aplikasi web Next.js), Python 3 (bridge), SQL (PostgreSQL). Antarmuka pengguna dan sebagian dokumentasi dalam Bahasa Indonesia. |
| Repositori | https://github.com/raygums/sEMG (cabang `test2` pada saat penulisan; remote dan cabang perlu dikonfirmasi sebelum pendaftaran) |
| Pemegang hak cipta | Meizano |
| Tahun | 2026 |
| Lisensi | Akan disediakan kemudian |

## 2. Fungsi

1. **Protokol dan gestur.** Admin mendefinisikan 12 gestur telapak-jari, mengunggah video instruksi untuk setiap gestur, dan mengatur waktu protokol (durasi persiapan, aksi, istirahat, dan jumlah repetisi) serta satu konfigurasi aktif.
2. **Partisipan dan sesi.** Mencatat partisipan, membuat sesi, dan menyimpan riwayat sesi beserta jumlah sampelnya.
3. **Sesi terpandu.** Layar sesi menghitung mundur lalu berganti antara Persiapan, Aksi, dan Istirahat untuk jumlah repetisi yang dikonfigurasi. Layar memberi tahu bridge tentang fase saat ini secara real time.
4. **Bridge serial.** `emg_bridge.py` membaca frame biner yang dikirim papan XIAO lewat USB (satu frame setiap 10 ms, 10 sampel per frame, sekitar 37 KB/s), memeriksa CRC setiap frame, memberi indeks sampel dan fase saat ini pada setiap sampel, lalu mengunggah sampel dalam kelompok ke aplikasi web. Bridge juga menyediakan titik akhir kesehatan.
5. **Penyimpanan dan ekspor.** Sampel disimpan di PostgreSQL (satu baris per sampel). Sesi dapat diekspor sebagai CSV atau JSON.
6. **Kesehatan dan verifikasi.** Bridge melaporkan laju sampling, sampel yang hilang, dan kesalahan CRC, sehingga rekaman dapat diperiksa sebelum dipakai.

Firmware (di `semg-device`) hanya menghitung sampel. Aplikasi web adalah satu-satunya penentu waktu protokol.

## 3. Komponen

| Path | Isi |
|---|---|
| `app/` | Aplikasi Next.js 16: panel admin, penjalan sesi, rute API |
| `prisma/schema.prisma` | Skema basis data (sesi, partisipan, gestur, konfigurasi, sampel EMG) |
| `emg_bridge.py` | Pembaca serial, pengurai frame, pelabelan fase, pengunggah, titik akhir kesehatan |
| `requirements.txt` | Paket Python untuk bridge |
| `public/videos/` | Video instruksi gestur |
| `analysis/` | Skrip analisis (bukan bagian dari sistem inti; tidak dilacak git di salinan kerja) |
| `setup-windows.bat`, `install-prisma.bat`, `upgrade-node.bat`, `reset-pg-password.ps1` | Alat bantu pemasangan Windows |
| `docs/` | Manual pengguna (Bahasa Indonesia), panduan pemasangan, panduan perekaman USB |

Firmware tidak ada di repositori ini. Firmware sudah dipindahkan ke `semg-device` (`acquisition/emg_1khz/emg_1khz.ino`, commit `d12a963`).

## 4. Masukan dan keluaran

- **Masukan:** enam kanal EMG analog (A0 sampai A5) pada papan XIAO, melalui firmware; detail partisipan dan sesi serta waktu fase yang dimasukkan di aplikasi web.
- **Data tersimpan:** satu baris per sampel dengan id sesi, indeks sampel (berjarak 1 ms), waktu berlalu, fase (PREPARATION, ACTION, REST), tanda transisi untuk 50 ms pertama setelah perubahan fase, enam nilai mentah 12-bit (`r1` sampai `r6`), enam nilai envelope (`p1` sampai `p6`), dan nama gestur.
- **Keluaran:** ekspor CSV dan JSON dari sesi; informasi kesehatan dari bridge.

## 5. Teknologi dan dependensi

- Node.js 20 atau lebih baru (diuji dengan 24), Next.js 16, Prisma, PostgreSQL 16.
- Python 3 dengan paket dalam `requirements.txt` (FastAPI, pyserial, dan paket terkait).
- Perangkat keras: Seeed XIAO nRF52840 Sense, enam modul sensor EMG analog yang diberi daya 3,3 V.

## 6. Keamanan dan perlindungan data

- Akun administrator bawaan (`admin` dengan kata sandi `admin123`) dibuat saat kunjungan pertama ke panel admin. Pemilik proyek menerima kata sandi ini tercantum di README. **Kata sandi tetap harus diganti sebelum data partisipan dimasukkan.**
- String koneksi basis data dan rahasia JWT disimpan di berkas `.env` lokal, yang tidak di-commit.
- Rekaman berisi data pribadi partisipan penelitian. Rekaman tidak disimpan di repositori.

## 7. Status dan verifikasi

| Item | Status |
|---|---|
| Kode aplikasi web dan bridge | Ditulis dan ditinjau dengan membaca kode. Belum dijalankan dari awal sampai akhir di peramban terhadap PostgreSQL. |
| Migrasi basis data (`EmgRecord`) | Belum diterapkan ke basis data PostgreSQL nyata. |
| API lokal (port bridge 8000) | Belum diuji dengan permintaan dari layar sesi. |
| Guard transisi (50 ms) | Hanya estimasi; belum dikalibrasi terhadap jeda yang diukur. |
| Firmware | Terkompilasi (diperiksa di `semg-device`). **Belum diverifikasi pada papan fisik** (waktu, sampel hilang, CRC). |
| Perekaman partisipan nyata | Belum dilakukan |

Salinan kerja belum bersih: `PANDUAN_MEMULAI.md` dan `package-lock.json` memiliki perubahan yang belum di-commit, dan `analysis/` belum dilacak.

## 8. Batasan dan masalah yang diketahui

- Rekaman sebelum firmware 1000 Hz (sekitar 150 Hz, ADC 10-bit, kolom berselang-seling) tidak kompatibel dengan format data saat ini.
- Bridge Python harus menjadi satu-satunya program yang memakai port serial.
- Berkas `emg_gateway_v2.py` (gateway BLE lama) telah dihapus dari repositori.
- Beberapa rute API dan halaman mungkin masih merujuk model lama `EmgSample` dan `GatewayEvent`. Belum diaudit (lihat `AGENTS.md`).
- Antarmuka dalam Bahasa Indonesia dan dokumentasi operator sebagian dalam Bahasa Indonesia.

## 9. Pengarang dan pengembangan

- Dikembangkan untuk penelitian pascasarjana di Universiti Teknikal Malaysia Melaka dengan kontribusi pengembang mahasiswa. Bantuan AI (Claude, oleh Anthropic) dipakai untuk sebagian kode dan dokumentasi, seperti dinyatakan di README.
- Pemegang hak cipta: Meizano. Tahun: 2026.

## 10. Perangkat lunak terkait

- `semg-device`: firmware untuk papan.
- `semg-pp-ml`: melatih dan mengevaluasi pengklasifikasi pada rekaman.
