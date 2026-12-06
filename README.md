# 🎬 NobarFilm

[![Next.js](https://img.shields.io/badge/Next.js-16_App_Router-black?logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Streaming film dan serial bersubtitle Indonesia, plus nobar (watch party) bareng teman. Nyaman dipakai di HP, laptop, dan Android TV dengan remote.

Demo: [film.idho.eu.org](https://film.idho.eu.org/)

## ✨ Fitur

**Katalog**
- Beranda, trending, ranking, pencarian dengan "Muat lebih banyak", dan halaman detail dengan daftar musim dan episode.
- Lanjutkan Menonton, riwayat, dan Favorit tersimpan di perangkat.
- Login opsional "akun NobarFilm" (Supabase) untuk menyinkronkan riwayat tonton dengan aplikasi NontonYuk.

**Player**
- HLS adaptif lewat hls.js, dengan tombol kualitas yang menampilkan resolusi yang sedang diputar, misalnya "Otomatis · 1080p".
- Subtitle bawaan dalam semua bahasa yang tersedia, diurutkan Indonesia, English, lalu bahasa lain. Ada juga pencarian subtitle Indonesia lain lewat SubDL yang bisa dipakai dengan sekali ketuk.
- Ukuran subtitle menyesuaikan perangkat: besar di TV, lebih kecil di HP dan laptop. Posisi subtitle bisa diatur dan tersimpan, dan subtitle hanya naik secukupnya saat kontrol tampil.
- Delay subtitle ±5 detik, kecepatan putar, mode "suara dialog lebih jelas", dan picture-in-picture.
- Spinner saat buffering, dan tombol coba lagi saat stream gagal.
- **HP:** tombol tengah, ketuk dua kali untuk ±10 detik, geser untuk volume dan kecerahan, kunci layar, dan landscape penuh otomatis.
- **Laptop:** pintasan keyboard: `Spasi`/`K` putar/jeda, `←`/`→` (`J`/`L`) ±10 detik, `↑`/`↓` volume, `M` bisu, `F` layar penuh, `C` subtitle.
- **Android TV:** navigasi remote (D-pad), dengan kontrol diperbesar saat memakai remote.

**Nobar**
- Ruang Socket.IO untuk maksimal 4 orang. Host mengendalikan putar, jeda, seek, dan ganti episode untuk semua peserta.
- Chat dan reaksi.

## 🧱 Arsitektur Singkat

- **Server kustom** (`server/dev.ts`, `server/index.ts`): Next.js dan Socket.IO berjalan di satu port. Status nobar disimpan di memori, jadi hanya mendukung satu instance.
- **Upstream** (`src/lib/moviebox/`): semua konten diambil lewat H5 web BFF, dengan fallback antar-host. Browser tidak pernah memanggil upstream secara langsung.
- **Proxy** (`/api/proxy/video`): semua stream lewat server. Proxy menulis ulang m3u8, meneruskan Range, menjaga dari SSRF, dan mengubah SRT ke VTT.
- **Cache dan rate limit** disimpan di memori proses.

## 🚀 Setup

Prasyarat: Node.js ≥ 20.

```bash
git clone https://github.com/ridhoarmand/nobarfilm.git
cd nobarfilm
npm install
cp .env.example .env
npm run dev   # Next.js + Socket.IO → http://localhost:3000
```

`next dev` biasa tidak menyalakan Socket.IO, jadi pakai `npm run dev` agar fitur nobar jalan.

| Perintah | Fungsi |
|---|---|
| `npm run build` | Build Next.js (standalone) lalu bundel server kustom |
| `npm start` | Jalankan hasil build |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | Cek tipe |

## 🔐 Environment Variables

Semua variabel opsional.

| Variabel | Keterangan |
|---|---|
| `SUBDL_API_KEY` | Secret server dari [panel SubDL](https://subdl.com/panel/api). Tanpa key, fitur "cari subtitle lain" mati, tapi playback dan subtitle bawaan tetap jalan. |
| `MOVIEBOX_WEB_BFF_HOSTS` | Daftar host API, dipisah koma dan dicoba berurutan saat network error, 404, atau 5xx. Default `https://h5-api.aoneroom.com,https://officialmoviebox.com`. |
| `MOVIEBOX_WEB_REFERER_ORIGIN` | Origin referer request. Default `https://officialmoviebox.com`. |
| `MOVIEBOX_CATALOG_REFERER` | Referer untuk pencarian dan detail, agar katalog lengkap. Default `https://movieboxhd.net/`. |
| `MOVIEBOX_WEB_USER_AGENT` | User-Agent request ke upstream. |
| `NEXT_PUBLIC_SITE_URL` | URL publik situs, dipakai untuk metadata dan Open Graph. |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Proyek Supabase untuk login dan sinkron riwayat (tabel `watch_progress`). Dibaca saat build. Default sudah menunjuk proyek yang dipakai aplikasi. |

**Catatan DNS:** kalau DNS ISP memblokir domain provider, pakai `1.1.1.1` / `8.8.8.8` atau DoH di server.

## 🐳 Docker

```bash
docker compose up -d
```

Image `ghcr.io/ridhoarmand/nobarfilm:latest`, port `3000`, healthcheck `/api/health`. Setiap push ke `master`, GitHub Actions (`.github/workflows/deploy.yml`) mem-build dan push image ke GHCR, lalu memicu redeploy Portainer.

## 🧪 Uji

```bash
node --import tsx --test src/lib/*.test.mts src/lib/moviebox/*.test.mts
```

## ⚠️ Disclaimer

Proyek ini dibuat untuk edukasi dan riset teknologi web, bukan untuk tujuan komersial.

1. **Bukan server media:** NobarFilm **tidak meng-host, menyimpan, atau menyediakan** berkas video apa pun.
2. **Tanggung jawab:** pengembang **tidak bertanggung jawab** atas penyalahgunaan atau deployment oleh pihak ketiga.

## 📄 Lisensi

[MIT](LICENSE)
