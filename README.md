# Pikiran v2

Rebuild forum **Pikiran** (pengganti https://pikiran.pages.dev) — sosial media
khusus teks untuk berbagi cerita dan keluh kesah. Nuansa hangat dan tenang
(Threads/Instagram/X dari sisi kerapian, bukan gaya Facebook biru v1).
100% Cloudflare: Pages + Hono + D1 + R2. Bahasa antarmuka: Bahasa Indonesia.

Spesifikasi: `../forum-curhat/BLUEPRINT.md`. Rencana induk: `PLAN.md`.

> **JANGAN deploy atau mengganti situs live sampai parent memerintah.**
> Semua kerja tahap 0 hanya lokal (`wrangler dev --local`).

## Status

**Tahap 0 — SELESAI** (2026-12-05). Scaffold lengkap, build lokal lolos,
halaman "hello" tayang di `wrangler dev --local`, migrasi D1 lokal diterapkan,
spike argon2id selesai (lihat "Hashing password" — ada temuan penting).

**Tahap 2+3 — SELESAI + terverifikasi** (2026-12-05). Profil publik,
edit profil (batas ganti nama 30 hari), upload avatar R2 (magic bytes,
foto lama dihapus), CRUD status dengan penolakan lampiran server,
visibilitas Publik/Hanya pengikut, aturan tautan akun <7 hari, rate limit
20 status/hari, deteksi krisis (`crisisDetected` di respons POST; banner
UI menyusul tahap 8). Resize avatar awalnya server-side via Photon WASM
— sejak perbaikan blocker deploy 2026-12-05 resize pindah ke klien
(canvas 512×512 WebP, target ~200 KB), server hanya memvalidasi
(magic bytes + maks 512 KB); lihat "Perbaikan blocker deploy" di bawah.

**Pengerasan dialog hapus — SELESAI** (2026-12-05). Pelajaran dari bug v1
(`window.confirm()` tidak muncul di browser → tombol "Hapus Cerita" tidak
merespons padahal API DELETE jalan): dialog konfirmasi hapus status di
`PostCard.tsx` diekstrak jadi komponen bersama
`web/src/components/ConfirmDialog.tsx` (in-page, overlay klik-di-luar =
batal, tutup dengan Escape, fokus otomatis; gaya `.dialog-overlay` /
`.dialog` / `.dialog-actions` di `styles.css`); hapus satu sesi di
`Settings.tsx` kini juga memakai dialog ini ("Akhiri sesi ini?"). Aturan
keras: **JANGAN PERNAH pakai `window.confirm` / `alert` / `prompt` bawaan
browser untuk aksi apa pun**, terutama hapus (status, komentar, foto,
akun) dan keluar perangkat. Semua aksi destruktif WAJIB memakai
`ConfirmDialog` + toast sukses/gagal yang selalu muncul, dan semua tombol
hapus WAJIB teruji klik di browser sungguhan, bukan hanya di API.
Komponen ini wajib dipakai tahap 5 (hapus komentar), tahap 8 (admin hapus
status/komentar) dan tahap 9 (hapus akun). Klik tombol Hapus di browser
sungguhan **belum** teruji (tidak ada browser di lingkungan ini) — tersisa
untuk parent.

**Tahap 4 — SELESAI + terverifikasi** (2026-12-05). Follow/unfollow
idempotent + rate limit 100/hari (diuji penuh: 100 sukses lalu 429),
feed beranda (sendiri + diikuti, filter blokir/bisu/soft-delete), jelajah
Terbaru/Ramai (hanya publik; hot = skor reaksi+komentar 24 jam),
pencarian pengguna (LIKE case-insensitive, escape `%`/`_`), saran akun,
field `following` di semua PublicUser. Verifikasi independen: 61 cek API
+ build/kontrak/UI/desain, 0 temuan blokir.

Tahap 5+6 (komentar & reaksi): **SELESAI + terverifikasi (2026-12-05)** — backend 145/145, verifikasi independen 82/82, B1 diperbaiki + verifikasi ulang lolos. Lihat PLAN.md §6.

**Tahap 7 (notifikasi) — SELESAI + terverifikasi (2026-12-05).** Backend: `GET /api/notifications` (20/halaman, cursor keyset `created_at:id`, `unreadCount` memakai filter bisu/blokir yang sama dengan daftar, `POST /api/notifications/read` (per-id, mark-all, atau `{ids: []}` = tidak menandai apa-apa); `insertNotification`/dedupe tahap 4–6 tidak diubah, tanpa migrasi baru. Verifikasi: backend 43/43, independen 59/59, perbaikan B1 + NB1 24/24, verifikasi ulang 25/25.

**Amandemen spesifikasi (Hendra, 2026-12-05 — sudah masuk PLAN.md):**
- **Amandemen Pendaftaran & Reset Password (~19:21):** TIDAK ADA nomor
  WhatsApp di v2 (kolom `whatsapp` dihapus dari skema; pendaftaran +
  admin panel tidak menampilkan WhatsApp); pendaftaran menerima email
  apa saja (label "Email", bukan "Gmail"); alur lupa-kata-sandi ditegaskan
  (kode/tautan reset 15 menit → semua sesi lama dicabut); admin bisa
  memicu reset untuk anggota (`POST /api/admin/users/:id/reset-password`,
  kembalikan resetLink untuk dibagikan langsung). Implementasi tahap 1b
  (gelombang kecil bersama 3b, setelah verifikasi 5+6).
- **Amandemen DM (~19:16):** DM 1 lawan 1 DITAMBAHKAN (membalik aturan
  awal tanpa DM) — hanya saling follow, teks maks 2000, tanpa lampiran,
  blokir/bisukan berlaku, laporan pesan masuk antrean admin, notifikasi +
  badge, rate limit 60/jam. Implementasi tahap 8b (setelah tahap 8).
- **Amandemen Topik & Anonim (~19:17):** topik status diisi bebas oleh
  penulis (tanpa daftar bawaan); TIDAK ADA opsi anonim di mana pun
  (nama asli selalu tampil). Implementasi topik tahap 3b (setelah
  verifikasi 5+6).
- **Admin (permintaan langsung Hendra):** khenchiz menjadi admin lewat
  role pada akunnya sendiri (bukan password terpisah); tahap 8 menambah
  `DELETE /api/admin/users/:id` (hapus pengguna + semua kontennya).

## Struktur

```
pikiran-v2/
  PLAN.md               rencana induk (baca dulu)
  README.md             file ini
  MIGRATION.md          rencana migrasi data live (JANGAN dijalankan)
  wrangler.toml         Pages advanced mode, D1 pikiran-v2-db (baru),
                        R2 pikiran-avatars, send_email, vars
  package.json          script build/dev/typecheck/db
  migrations/
    0001_schema.sql     seluruh skema blueprint §5 (14 tabel)
  api/
    package.json        hono + hash-wasm (referensi) + workers-types
    src/
      index.ts          aplikasi Hono (tahap 0: /api/config, /api/health)
      pages-entry.ts    entri Pages (_worker.js) + scheduled()
      cleanup.ts        pembersihan cron (pending kedaluwarsa, soft-delete lama)
      env.ts            tipe binding Env
      auth.ts           token acak, SHA-256, JWKS Google, argon2id, rate limit
      argon2.ts         argon2id/verify sinkron untuk workerd (port hash-wasm)
      email.ts          kirim kode verifikasi (live/deferred)
      validate.ts       nama asli, username, konten, tautan
      wasm/wasm-b64.ts  biner WASM argon2+blake2b (base64)
  web/
    package.json        react 18 + vite 6 + typescript
    vite.config.ts      proxy /api -> localhost:8787
    index.html          meta id, manifest, theme-color
    public/
      manifest.webmanifest
      icons/icon-192.svg, icon-512.svg   (placeholder; ikon final tahap 9)
    src/
      main.tsx          ThemeProvider + Router
      router.tsx        router History API (BUKAN hash) + semua rute blueprint §4
      theme.tsx         tema terang/gelap (localStorage + prefers-color-scheme)
      styles.css        token desain: stone hangat, aksen teal, radius 16px
      api.ts            klien fetch minimal (config, health)
      components/Layout.tsx   sidebar desktop + bottom nav mobile + toggle tema
      pages/Home.tsx    halaman "hello" (desain baru)
      pages/Placeholder.tsx   placeholder rute tahap 1+
```

## Cara jalan lokal

Prasyarat: Node 22+ (diuji Node v24.22.1, npm 10.9.4, wrangler 4.171.0 via npx —
tanpa `wrangler login`, tanpa akun).

```bash
cd ~/workspace/forum-curhat-v2

# 1. Install dependensi (sekali)
npm --prefix api install
npm --prefix web install

# 2. Terapkan migrasi ke D1 LOKAL (state di .wrangler/state/v3/d1)
npx wrangler d1 migrations apply pikiran-v2-db --local

# 3. Build frontend + worker (atau: npm run build)
npm --prefix web run build
npx esbuild api/src/pages-entry.ts --bundle --minify --format=esm \
  --outfile=web/dist/_worker.js

# 4. Jalankan semuanya (API + aset statis + SPA fallback) di :8787
npx wrangler dev --local
#    -> http://localhost:8787/            halaman hello
#    -> http://localhost:8787/api/config  {"googleClientId":null,"emailMode":"deferred"}
#    -> http://localhost:8787/api/health  {"ok":true,"now":...}

# 5. (Opsional) dev server Vite saja — API diproxy ke :8787
npm --prefix web run dev   # -> http://localhost:5173
```

Perintah lain:

```bash
npm run typecheck   # tsc web + tsc api
npm run db:migrate:local
```

Catatan:

- `wrangler.toml` menunjuk ke resource PREVIEW (deploy preview 2026-12-05):
  D1 `pikiran-v2-preview-db` (`6120b9bd-0354-4e09-8b35-5a6813f143b3`,
  migrasi 0001–0005 sudah diterapkan) dan R2 `pikiran-v2-preview-avatars`.
  Saat cutover produksi, ganti ke D1 `pikiran-v2-db` + R2 `pikiran-avatars`
  (lihat MIGRATION.md) — JANGAN deploy produksi dengan binding preview.
- `[assets]` di `wrangler.toml` memakai `binding = "ASSETS"` — tanpa baris
  ini `env.ASSETS` bernilai `undefined` di worker dan SPA fallback 500
  (ditemukan saat verifikasi tahap 0).
- `[[send_email]]` di wrangler 4.x memakai field `name = "EMAIL"`,
  bukan `binding` (format lama ditolak saat validasi config).
- Server `wrangler dev` yang dijalankan dari shell ini kadang mati saat
  shell ditutup — bila port 8787 tidak merespons, jalankan ulang.

## Pendekatan email di paket gratis (PLAN.md §3)

Fakta: Workers Paid **TIDAK** aktif (pemilik tidak ada uang). Cloudflare
Email Sending di paket gratis hanya bisa mengirim ke alamat tujuan yang
sudah diverifikasi pemilik, dan butuh domain pengirim dengan DNS (SPF/DKIM)
— `pikiran.pages.dev` tidak bisa dipakai sebagai domain pengirim.

Yang dipakai v2:

1. **Alur kode verifikasi diimplementasikan LENGKAP** dan dapat diuji ujung
   ke ujung tanpa mengirim email sungguhan (tahap 1):
   - `POST /api/auth/register` → buat `pending_registrations`, hash kode
     6 digit (SHA-256 + perbandingan waktu-konstan), kedaluwarsa 10 menit,
     cek unik username+email sejak awal.
   - `POST /api/auth/verify` → benar: buat akun, hapus pending, buat sesi,
     otomatis masuk. Salah 5x: kunci, harus mulai ulang. Lewat 10 menit:
     batal (dicek malas/lazy pada verify/resend + dibersihkan cron).
   - `POST /api/auth/resend` → jeda 60 detik, maks 3x, tiap kirim ulang
     membuat kode baru yang membatalkan kode lama.
   - `POST /api/auth/forgot` / `reset` → token sekali pakai 15 menit,
     semua sesi lama dicabut setelah password diganti.
2. **Pengiriman lewat binding `send_email`** (`api/src/email.ts`), mode
   dikendalikan env `EMAIL_MODE`:
   - `live` → kirim via `env.EMAIL.send(...)` (butuh Workers Paid +
     domain pengirim terverifikasi + `EMAIL_FROM` terisi).
   - `deferred` (default) → kode dibuat & di-hash normal, tetapi
     pengiriman dilewati; respons register mengembalikan
     `{ emailPending: true, verificationDeferred: true }` dan UI menjelaskan
     pendaftaran manual aktif penuh setelah Workers Paid + domain pengirim
     siap. **Google OAuth tetap jalur utama** dan berfungsi penuh di paket
     gratis.
   - `DEV_SHOW_CODE=1` (hanya lokal, JANGAN pernah aktif di produksi) →
     respons register/resend menyertakan kode untuk pengujian alur
     ujung-ke-ujung tanpa email. Kode TIDAK PERNAH dikembalikan bila flag
     ini mati.
3. **Cron pembersihan** (`scheduled()` di `pages-entry.ts` → `cleanup.ts`,
   cron tiap 30 menit di `wrangler.toml`): hapus pending kedaluwarsa, hapus
   permanen status/komentar soft-delete yang sudah > 30 hari. Kedaluwarsa
   JUGA selalu dicek malas pada verify/resend, jadi sistem benar meski cron
   belum aktif. Penghapusan permanen akun (tenggang 30 hari) + pembersihan
   R2 menyusul tahap 8/9. Route manual `/api/cron/cleanup` (dilindungi
   `CRON_SECRET`) belum dibuat — tahap 8.
4. Sampai Workers Paid aktif, pendaftaran manual di produksi tetap seperti
   sekarang (v1: langsung jadi tanpa kode) — v2 TIDAK mengaktifkan alur
   kode untuk pengguna umum sebelum pengiriman email benar-benar bisa jalan.

## Turnstile (tahap 8)

Verifikasi Turnstile (Cloudflare) disiapkan sebagai verifikasi server
opsional di `api/src/turnstile.ts`, dipakai register, login, forgot, dan
`POST /api/reports` (field body opsional `turnstileToken`):

- Bila `TURNSTILE_SECRET` kosong (bawaan) → verifikasi **dilewati
  sepenuhnya**; keempat endpoint jalan normal tanpa token.
- Bila secret diisi → token hilang/tidak valid → 400.

Site key + secret dibuat di dashboard Cloudflare (Turnstile) saat
deploy — **belum ada site key, jadi Turnstile nonaktif sampai secret
diisi** (langkah deploy, bukan kode). Secret diisi sebagai secret
(`wrangler secret put TURNSTILE_SECRET`), bukan di `wrangler.toml`.

**Daftar periksa deploy (wajib sebelum secret diaktifkan): frontend
belum pernah mengirim `turnstileToken` (`grep turnstile web/src/` = 0)
— widget Turnstile harus ditambahkan di form daftar/masuk/lupa-kata-sandi/
laporan dulu, kalau tidak semua pengiriman dari UI web akan 400.**

## Hashing password — argon2id (temuan spike tahap 0)

Aturan: argon2id, **BUKAN PBKDF2**, untuk semua hash baru (blueprint §8,
PLAN.md §4). Parameter via env: `HASH_MEM_KIB` (19456), `HASH_ITERATIONS`
(2), `HASH_PARALLELISM` (1); output 32 byte, salt acak 16 byte; format
simpan string hash-wasm `$argon2id$v=19$m=...,t=...,p=...$...`.
Kode & token disimpan sebagai SHA-256, dibandingkan waktu-konstan.

### Temuan 1 — `hash-wasm` apa adanya TIDAK BISA jalan di workerd

`import { argon2id } from "hash-wasm"` memuat modul WASM-nya secara lazy
dengan `WebAssembly.compile(bytes)` di dalam fungsi async. workerd
melarang kompilasi WASM di dalam request handler:

```
CompileError: WebAssembly.compile(): Wasm code generation disallowed by embedder
```

Dua jalan pintas dicoba dan sama-sama gagal (diukur di `wrangler dev`
lokal, workerd):

- Warmup sebagai **floating promise** di lingkup modul: kompilasi berjalan
  di luar jendela allow-eval startup → tetap `CompileError` yang sama.
- Warmup dengan **top-level await**: workerd menolak startup dengan
  `Uncaught Error: Top-level await in module is unsettled`.

### Temuan 2 — jalan yang berhasil: kompilasi SINKRON di lingkup modul

`new WebAssembly.Module(bytes)` yang dipanggil **sinkron saat evaluasi
modul** (startup isolate) diizinkan workerd; `new WebAssembly.Instance`
per pemanggilan di dalam handler juga legal. Karena itu v2 memakai port
sinkron di `api/src/argon2.ts`:

- Biner WASM **yang sama** dengan hash-wasm v4.13.0 (argon2 + blake2b,
  diekstrak dari `dist/index.esm.js` hash-wasm, lisensi MIT) di-embed
  sebagai base64 di `api/src/wasm/wasm-b64.ts` — tanpa loader `.wasm`,
  jadi build esbuild/wrangler tidak butuh konfigurasi khusus.
- Logika penggeraknya di-port dari hash-wasm (`argon2Internal`, `hashFunc`,
  `encodeResult`, verifikasi, util base64/hex) menjadi sinkron; tiap
  pemanggilan memakai instance WASM baru (aman antar request).
- Satu jebakan yang ditemukan & diperbaiki: `Hash_GetBuffer()` HARUS
  dipanggil dulu sebelum `Hash_SetMemorySize()` (seperti `setupInterface`
  hash-wasm) — kalau tidak, pointer buffer menunjuk ke ujung memori yang
  sudah digedein dan `Hash_Calculate` gagal `memory access out of bounds`.
- Paket `hash-wasm` tetap terpasang di `api/` sebagai referensi kanonis
  (dan untuk cross-check di Node); kode runtime tidak mengimpornya.

### Verifikasi kebenaran (cross-check)

Input identik (password `kata-sandi-uji-123`,
salt `00112233445566778899aabbccddeeff`, params default):

| | Hasil |
|---|---|
| Port v2 di workerd | `$argon2id$v=19$m=19456,t=2,p=1$ABEiM0RVZneImaq7zN3u/w$KMR66/7u2vXbhcGzihhuNKPcr9A+TekLn5unXm3XC48` |
| hash-wasm di Node | **identik, karakter per karakter** |
| hash-wasm verify hash workerd | `true`; password salah → `false` |

### Waktu ukur (workerd lokal, VM ini — 2026-12-05)

| Params | Hash | Verify |
|---|---|---|
| Default: m=19456 KiB, t=2, p=1 | **71–130 ms** | **77–101 ms** |
| Ringan: m=4096 KiB, t=1, p=1 | **9–12 ms** | **9–11 ms** |

### Rekomendasi (PENTING untuk keputusan tahap 1)

- **Params produksi (Workers Paid) tetap default kuat** (19456/2/1).
  Paid memberi CPU 30 detik/request (default) — 70–130 ms bukan masalah.
- **Free tier: params default TIDAK aman.** Dokumen resmi Cloudflare
  (limits, dicek 2026-12-05) memberi Workers Free **10 ms CPU per
  request** (dengan sedikit kelonggaran untuk pelanggaran sesekali, lalu
  Error 1102). Hash default ~70–130 ms CPU hampir pasti melampaui itu
  bila dilakukan berkali-kali — login/register manual berisiko gagal di
  paket gratis. Params ringan (~10 ms) pun masih di batas.
- Karena itu: **di paket gratis, Google login adalah jalur utama**
  (tanpa hashing, tanpa CPU berat). Pendaftaran/login manual sebaiknya
  menunggu Workers Paid aktif, atau — bila parent memutuskan tetap jalan
  di free tier — turunkan params via env (`HASH_MEM_KIB=4096`,
  `HASH_ITERATIONS=1`) dengan sadar bahwa itu melemahkan hashing, dan
  naikkan lagi ke default saat Paid aktif. **JANGAN pernah kembali ke
  PBKDF2 untuk hash baru.**
- Memori: argon2 default memakai ~19 MB — jauh di bawah batas isolate
  128 MB.

## Skema D1 (ringkas)

14 tabel di `migrations/0001_schema.sql` (waktu UTC epoch **detik**,
semua id UUID): `users`, `pending_registrations`, `sessions`,
`password_resets`, `posts` (counter `reaction_count`, `comment_count`
diperbarui saat aksi, bukan dihitung per query), `comments`, `reactions`,
`follows`, `blocks`, `mutes`, `notifications`, `reports`,
`moderation_log`, `rate_limits`. 31 indeks `idx_*` (lihat file migrasi
untuk komentar tiap tabel).

## Status verifikasi tahap 0 (2026-12-05, Node v24.22.1, wrangler 4.171.0)

| Perintah | Hasil |
|---|---|
| `npm --prefix web run build` (tsc + vite) | ✅ lolos — 32 modul, `dist/index.html` 0,97 kB, JS 152,68 kB, CSS 4,07 kB |
| `npm --prefix api run typecheck` | ✅ lolos |
| `npm run typecheck` (web + api) | ✅ lolos |
| `npx esbuild api/src/pages-entry.ts --bundle --minify --format=esm --outfile=web/dist/_worker.js` | ✅ lolos — `_worker.js` 21,8 kB |
| `npx esbuild api/src/argon2.ts --bundle --format=esm --outfile=/tmp/argon2-bundle-test.mjs` | ✅ lolos — export `argon2id`, `argon2Verify` |
| `npx wrangler d1 migrations apply pikiran-v2-db --local` | ✅ lolos — 46 perintah, 14 tabel, 31 indeks; ulangan: "No migrations to apply!" |
| `wrangler dev --local` + `GET /` | ✅ 200 — index.html + bundle JS (berisi teks hero "Ceritakan apa yang kamu rasakan") |
| `GET /api/config` | ✅ 200 — `{"googleClientId":null,"emailMode":"deferred"}` |
| `GET /api/health` | ✅ 200 — `{"ok":true,"now":...}` (D1 lokal terjangkau) |
| `GET /api/tidak-ada` | ✅ 404 — `{"error":"Route tidak ditemukan","status":404}` |
| `GET /jelajah`, `GET /status/abc123` (SPA fallback) | ✅ 200 — index.html |
| `GET /@seseorang` | ✅ 200 setelah redirect 307 wrangler dev (`/@` → `/%40`, quirk lokal) |
| Header keamanan di `/api/*` | ✅ `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` |
| `GET /cdn-cgi/local/scheduled` (cron cleanup) | ✅ 200 — `runCleanup` jalan tanpa error |
| `GET /api/_dev/hash-spike` (setelah spike dihapus) | ✅ 404 — route spike sudah dibersihkan |
| Spike argon2id (di workerd, sebelum dibersihkan) | ✅ hash/verify jalan; output identik hash-wasm (lihat atas) |

## Status verifikasi tahap 4 (2026-12-05)

Verifikasi independen: 61 cek API + build/kontrak/UI/desain, **0 temuan
blokir — Tahap 4 LOLOS**.

- Follow idempotent (follow 2x tetap 1 baris), rate limit 100/hari penuh
  (ke-101 → 429; duplikat setelah limit tetap 200 karena idempotensi
  dicek dulu), notifikasi follow 1 baris per follow baru.
- Feed home/explore: visibilitas, blokir dua arah, bisu, soft-delete,
  paginasi tanpa duplikat, hot mengurutkan skor 24 jam (status >24 jam
  berskor 100 tidak masuk).
- Ditangani di tahap 8 (menunggu verifikasi independen): `followerCount`
  mengecualikan pengikut suspended; feed memfilter penulis suspended;
  DELETE follow target tak ada → 404 (perilaku yang disengaja, dikomentari
  di kode).
- Catatan: state D1 lokal kini berisi data uji `vf4_*` — reset sebelum
  verifikasi berikutnya (`rm -rf .wrangler/state/v3/d1 && npx wrangler d1
  migrations apply pikiran-v2-db --local`).

## Status verifikasi tahap 9 (2026-12-05)

Backend 94/94 + frontend build lolos, lalu verifikasi independen
**"PERLU PERBAIKAN"** (2 blocking), perbaikan 37/37, verifikasi ulang
**38/38 "TAHAP 9 SELESAI"** — 0 temuan blocking.

- Hapus akun: `DELETE /api/me` → 200 `{deletionRequestedAt,
  permanentlyDeletedAt (+30 hari), graceDays: 30}`, sesi dicabut,
  login → 403, profil → 404, konten hilang dari feed/jelajah/detail/
  pencarian/komentar; purge permanen via `POST /api/cron/cleanup`
  (header `X-Cron-Secret`, tanpa/salah secret → 401, `CRON_SECRET`
  belum diset → 503) + jalur `scheduled()`; foto R2 ikut terhapus.
- Batal hapus: `POST /api/me/cancel-deletion` autentikasi kredensial
  (`{email, password}` / `{email, credential}`), tanpa cookie sesi.
  Temuan B1: UI awal mengirim body kosong → selalu 400, dan pengguna
  terlempar keluar (login 403) sehingga tombol batal di Settings tak
  terjangkau. Perbaikan: halaman baru `/batalkan-penghapusan` (form
  email+kata sandi + tombol Google, noindex), ditautkan dari Login +
  toast pasca-hapus + tombol Settings. Temuan B2: `/api/auth/me` tak
  mengembalikan `status`/`deletedAt` → banner tenggang tak pernah
  tampil. Perbaikan: `memberJson` kini mengembalikan keduanya, hanya
  di jalur self (publik tetap `publicUserJson` tanpa ketiganya —
  terverifikasi tidak bocor). Banner Settings sendiri praktis
  unreachable by design (sesi dicabut saat hapus; `getAuth` menolak
  status non-active) — dinilai BUKAN cacat, dipertahankan sebagai
  jaring pengaman.
- Export: `GET /api/me/export` → profil + status (termasuk soft-delete)
  + komentar + reaksi + following/followers; tanpa sesi 401; tidak
  berisi data akun lain. Export selama tenggang sengaja 401 (sesi
  dicabut; batal hapus dulu) — UI sebaiknya menawarkan export sebelum
  konfirmasi hapus.
- NB1 DM: `ORDER BY created_at DESC, rowid DESC` + cursor membawa
  rowid (cursor format lama → 400); 30 pesan paginasi tanpa duplikat,
  urutan benar.
- `GET /api/notifications/count` cocok dengan `unreadCount` GET penuh;
  Layout memakai endpoint ini dengan fallback ke GET penuh bila 404.
- Optimasi frontend: Reactions disembunyikan di komentar tombstone;
  `removed` dihitung di luar updater `setThreads`; thread tombstone
  kosong dibersihkan dari state; notifikasi DM dikelompokkan di UI
  saja per percakapan (DB tetap satu baris per pesan).
- Beban ringan lokal: 40 request p50 0,059 dtk / p95 0,093 dtk / maks
  0,115 dtk; kirim DM ~0,168–0,215 dtk; tidak ada >2 detik.
- Yang TIDAK terverifikasi: klik browser sungguhan (semua tombol baru,
  render visual legal, mode gelap, 360px, instalasi PWA); jalur
  cancel-deletion Google-only live (butuh token Google asli);
  pengiriman email live (mode deferred); cron terjadwal (hanya trigger
  manual yang diuji).
- Pengamanan admin (2026-12-05, diputuskan Hendra): admin TIDAK BISA
  menghapus akunnya sendiri — `DELETE /api/me` mengembalikan 403 untuk
  role admin dan tombol Hapus akun disembunyikan di Settings untuk admin
  (diganti penjelasan serah-terima). Penghapusan admin hanya lewat
  serah-terima (mekanisme belum ada). Pengguna biasa tetap bisa hapus
  akun + batal-hapus seperti biasa (terverifikasi ulang lokal +
  di preview).
- Catatan: state D1 lokal kini berisi data uji `be9_*` (tahap 9) +
  `avtest1` (uji avatar pasca-Photon) — reset sebelum pekerjaan
  berikutnya (`rm -rf .wrangler/state/v3/d1 && npx wrangler d1
  migrations apply pikiran-v2-db --local`).

## Perbaikan blocker deploy — Photon WASM dihapus (2026-12-05)

Blocker deploy satu-satunya: `_worker.js` 2,19 MB (Photon WASM 1,57 MB,
base64 2,09 MB) di atas batas mentah 1 MB Workers Free. Workers Paid
($5/bulan) BUKAN pilihan — diperbaiki tanpa biaya:

- **Photon DIHAPUS dari worker** (`@cf-wasm/photon` dicopot dari
  `api/package.json` + `package-lock.json`; `api/src/avatar.ts` ditulis
  ulang). Satu-satunya WASM yang tersisa di bundle adalah argon2/blake2b
  hash-wasm (`api/src/wasm/wasm-b64.ts`, ~20 KB base64).
- **Resize pindah ke klien** (`resizeAvatar()` di
  `web/src/pages/Settings.tsx`, pola yang sama dengan v1): canvas potong
  persegi tengah → 512×512 → WebP 0.85 (tangga 0.85/0.7/0.55 sampai
  ≤ ~200 KB, fallback JPEG bila browser tak bisa encode WebP). Input
  tetap dibatasi 2 MB di klien.
- **Server hanya memvalidasi** (`validateAvatar()` di
  `api/src/avatar.ts`): magic bytes (JPG/PNG/WebP), ukuran maks **512 KB**
  (dulu 2 MB), simpan apa adanya ke R2 dengan nama acak + hapus foto
  lama. Pesan error disesuaikan ("Foto profil maksimal 512 KB").
- **Batasan yang diterima:** server tidak lagi memverifikasi dimensi
  persis gambar (butuh decode = butuh WASM). Klien jujur selalu mengirim
  512×512; gambar berdimensi lain yang lolos validasi tetap tampil benar
  (CSS object-fit) dan admin bisa menghapusnya. Batas 512 KB membatasi
  beban unduhan.
- **Hasil:** `_worker.js` **139.581 byte (136,3 KB, gzip 39.665 byte)** —
  jauh di bawah batas 1 MB; tidak ada string "photon"/"cf-wasm" di bundle.
- **Verifikasi ulang (2026-12-05, D1 lokal fresh, migrasi 5/5 bersih):**
  `test-stage9.py` **94/94 lolos** (upload avatar, hapus akun + foto R2
  ikut terhapus, regresi 8/8b, beban ringan); uji target baru
  `test-avatar-no-photon.py` **15/15 lolos** (upload PNG/WebP, ganti
  avatar → foto lama 404, file teks/GIF/kosong/>512 KB → 400, tanpa
  login → 401). Typecheck web + api lolos.
- **Belum terverifikasi:** resize canvas di browser sungguhan (pilih
  file → pratinjau → upload) — kode mengikuti pola v1 yang terbukti,
  tapi perlu sekali cek parent di browser sebelum deploy.

## Status verifikasi tahap 2+3 (2026-12-05)

Backend (82 cek curl, 0 gagal, D1 lokal fresh) + frontend (build lolos) +
verifikasi independen (55/56 lolos) + perbaikan 2 temuan blokir +
verifikasi ulang independen (semua lolos) — **Tahap 2+3 LOLOS**.

- Temuan B1 (feeling kapital vs huruf kecil) dan B2 (`bio: null` = hapus
  bio) diperbaiki dan terverifikasi ulang live; B3 (tap target 44px)
  diperbaiki.
- Avatar (diperbarui 2026-12-05, pasca-hapus Photon): upload PNG/WebP
  tersimpan apa adanya (server tidak lagi me-resize/konversi); foto lama
  404 setelah ganti; file palsu/oversize/GIF → 400. Verifikasi ulang:
  `test-stage9.py` 94/94 + `test-avatar-no-photon.py` 15/15 (lihat
  "Perbaikan blocker deploy" di atas).
- Bundle `_worker.js` = **139.581 byte (136,3 KB, gzip 39.665 byte)** —
  JAUH di bawah batas 1 MB Workers Free (dulu 2,1 MB karena Photon
  WASM; sudah dihapus — lihat "Perbaikan blocker deploy" di atas).
- Catatan: `DEV_SHOW_CODE=1` di `[vars]` wrangler.toml tidak menembus
  saat `wrangler dev` — jalankan dengan `--var DEV_SHOW_CODE:1` untuk
  pengujian lokal.
- Ditangani di tahap 8 (menunggu verifikasi independen): profil akun
  `suspended` → 404 (sama seperti `deleted`); banner krisis UI ada di
  Composer; UI Settings tidak lagi punya field WhatsApp (dihapus di
  tahap 1b).
- Non-blocking dari verifikasi ulang 5+6 (dibawa ke tahap 9, optimasi):
  tombol reaksi masih tampil pada komentar tombstone (klik → PUT 404 +
  toast error; sembunyikan `Reactions` pada tombstone di Comments.tsx
  ~504); `removed` dihitung di dalam updater `setThreads` (lebih aman di
  luar updater); menghapus balasan terakhir di bawah thread tombstone
  menyisakan tombstone kosong di state sampai refresh.

## Status verifikasi tahap 1 (2026-12-05, Node v24.22.1, wrangler 4.171.0)

API auth (subagent B) + UI auth (subagent C), diverifikasi ujung-ke-ujung
oleh subagent verifikasi independen (52 cek, 0 gagal) terhadap D1 lokal
fresh, `wrangler dev --local --port 8790`, `DEV_SHOW_CODE=1`,
`EMAIL_MODE=deferred`. Tidak ada perbaikan kode yang diperlukan (0 edit).

| Uji | Hasil |
|---|---|
| `npm --prefix api run typecheck` + bundle esbuild `_worker.js` | ✅ lolos (67,4 kB) |
| `npm --prefix web run build` (tsc + vite) | ✅ lolos — JS 179,69 kB, CSS 7,45 kB |
| Register → verify → me → logout → login | ✅ 201 → 200 + cookie `HttpOnly; Secure; SameSite=Lax` → 200 → 401 → 200 |
| Kode salah 5× | ✅ 400 `attemptsLeft` 4→3→2→1, lalu 423 terkunci, pending terhapus (verify lagi → 404) |
| Kode kedaluwarsa | ✅ 410, pending terhapus |
| Resend | ✅ terlalu cepat 429 `retryAfterSec:59`; setelah 61 dtk 200 `resendsLeft:2`; kode lama batal; resend ke-4 → 409 |
| Login anti-enumerasi | ✅ email salah / password salah / akun tidak ada → ketiganya 401 pesan identik |
| Forgot → reset | ✅ email tak terdaftar tetap 200 `{ok:true}`; reset 200; login password baru 200; sesi lama tercabut; token dipakai ulang → 400 |
| Logout-all | ✅ 200 `revokedCount:3`, semua sesi 401 |
| Daftar & hapus sesi | ✅ 2 sesi, tepat 1 `current:true`, TTL 30 hari; hapus sesi lain + sesi sendiri (cookie `Max-Age=0`) |
| Google token palsu / profileToken palsu | ✅ 401 / 404 |
| Legacy PBKDF2 (opsi A) | ✅ login hash `pbkdf2$100000$…` → 200, hash di DB berubah jadi `$argon2id$…`, login kedua 200 |
| Kontrak API vs `web/src/api.ts` | ✅ semua nama field, tipe, field wajib cocok |
| Halaman auth (`/masuk`, `/daftar`, `/verifikasi`, `/lupa-password`, `/reset-password`, `/lengkapi-profil`) | ✅ semua 200 + SPA fallback (port 8788) |

Yang TIDAK diverifikasi di tahap 1 (butuh token/browser asli):

- Alur Google happy-path (token asli → `needsProfile` → complete-profile
  → 201) — hanya jalur negatif yang teruji lokal; perlu token Google asli
  saat verifikasi staging.
- Alur reset-password dengan email sungguhan — tidak ada pengiriman email
  di mode deferred.
- Render visual halaman auth di browser sungguhan (termasuk mode gelap,
  layar 360px) — perlu dicek parent di browser.
- Migrasi `0002_auth.sql` (baru di tahap 1): `pending_registrations`
  dibangun ulang — `code_hash` boleh NULL + kolom baru `token_hash`
  (SHA-256 profileToken Google), data dipertahankan via `INSERT ... SELECT`.

## Yang belum dikerjakan (tahap 5+)

- Komentar & balasan 1 level — tahap 5: **SELESAI + terverifikasi
  (2026-12-05)**. Reaksi suportif — tahap 6: **SELESAI + terverifikasi
  (2026-12-05)**. Notifikasi — tahap 7: **SELESAI + terverifikasi
  (2026-12-05)**.
- Pendaftaran tanpa WhatsApp + fallback reset admin — tahap 1b:
  **SELESAI + terverifikasi (2026-12-05)**.
- Topik bebas (kolom teks bebas, tanpa daftar bawaan) — tahap 3b:
  **SELESAI + terverifikasi (2026-12-05)**.
- DM 1 lawan 1 (saling follow, teks saja, laporan pesan, /chat) —
  tahap 8b: **SELESAI + terverifikasi (2026-12-05)** — backend 77/77,
  verifikasi independen ~103 cek, 0 temuan blokir. Verdict desain:
  satu baris notifikasi per pesan DM dipertahankan (dedupe akan
  merusak badge/lonceng); NB1 (urutan pesan dalam satu detik yang sama
  bisa tertukar — tiebreak `ORDER BY created_at DESC, id DESC`) dan
  pengelompokan notifikasi DM di UI `/notifikasi` per percakapan
  dibawa ke tahap 9.
- Tahap 9 (legal, hapus akun, unduh data, PWA, optimasi, rilis):
  **SELESAI + terverifikasi (2026-12-05)** — backend 94/94
  (`DELETE /api/me` tenggang 30 hari, `POST /api/me/cancel-deletion`,
  `GET /api/me/export`, `POST /api/cron/cleanup` berproteksi
  `CRON_SECRET`, `GET /api/notifications/count`, NB1 tiebreak `rowid`);
  frontend (5 halaman legal + footer, hapus akun/unduh data di
  Settings, ikon PWA final SVG, Reactions disembunyikan di tombstone,
  pengelompokan notifikasi DM di UI saja). Verifikasi independen
  pertama: "PERLU PERBAIKAN" (B1 batal-hapus tak mungkin dari UI,
  B2 banner tenggang tak pernah tampil); perbaikan 37/37 (halaman
  `/batalkan-penghapusan` + `status`/`deletedAt` di `/api/auth/me`
  jalur self saja); verifikasi ulang 38/38 "TAHAP 9 SELESAI". Banner
  tenggang Settings praktis unreachable by design (sesi dicabut saat
  hapus) — dipertahankan sebagai jaring pengaman. Admin self-delete
  DIBLOKIR (2026-12-05, janji ke Hendra): `DELETE /api/me` mengembalikan
  403 bila role `admin`, dan `DELETE /api/admin/users/:id` menolak
  menghapus admin (diri sendiri → 400, admin lain → 400); tombol
  "Hapus akun" disembunyikan di Settings untuk admin. Penghapusan admin
  hanya bisa lewat serah-terima (mekanisme belum ada).
- Route manual `/api/cron/cleanup` (dilindungi `CRON_SECRET`) — **selesai tahap 9**.
- Penghapusan permanen akun (tenggang 30 hari) + pembersihan R2 — **selesai tahap 9**.
- Ikon PWA final (SVG final; PNG opsional bila parent mau) — **selesai tahap 9**.
- `hash-wasm` di `api/package.json` dipertahankan sebagai dependensi
  referensi (runtime tidak mengimpornya; lihat "Hashing password").
