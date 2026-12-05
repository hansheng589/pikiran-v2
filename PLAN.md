# Rencana Rebuild Pikiran v2

> Pengganti situs live https://pikiran.pages.dev — dibangun di direktori ini
> (`~/workspace/forum-curhat-v2/`), **JANGAN deploy atau mengganti situs live
> sampai parent menyuruh**. Verifikasi dulu, deploy belakangan.

Sumber spesifikasi: `~/workspace/forum-curhat/BLUEPRINT.md` (baca sampai habis;
ringkasan di bawah ini bukan pengganti). Kode v1 yang diadaptasi:
`~/workspace/forum-curhat/` (Vite + React + Hono + D1 + R2, deploy via git —
jalur deploy git yang terbukti jalan di v1 dipakai lagi di v2).

## 0. Keputusan produk & desain (final)

### Desain — penekanan Hendra (2026-12-05)
- **JANGAN pertahankan gaya Facebook biru v1** — dianggap norak.
- Bersih dan menenangkan; kerapian setara Threads/Instagram/X; nuansa **hangat
  dan tenang**, bukan ramai dan kompetitif.
- Mobile-first: **bottom navigation** di ponsel (Beranda, Jelajah, Tulis,
  Notifikasi, Profil), **sidebar** di desktop.
- Warna lembut, ruang kosong lega, tipografi mudah dibaca, microcopy hangat
  ("Ceritakan apa yang kamu rasakan", "Belum ada cerita. Jadilah yang pertama.").
- Mode gelap (toggle + mengikuti sistem), PWA (manifest + ikon, bisa dipasang).
- Bahasa antarmuka: Bahasa Indonesia. Semua halaman status/profil `noindex`;
  hanya landing + halaman informasi yang boleh diindeks.

### Palet (token CSS — implementasi tahap 0/1)
- Netral hangat (stone): latar `#FAF9F7`, kartu `#FFFFFF`, teks `#1C1917`,
  teks sekunder `#78716C`, garis `#E7E5E4`.
- Aksen: teal dalam yang tenang `#0F766E` (tombol/aksi utama), aksen hangat
  lembut `#EDE9E4` / amber pudar untuk highlight; bahaya `#B91C1C`.
- Mode gelap: latar `#1C1917`, kartu `#292524`, teks `#FAFAF9`, sekunder
  `#A8A29E`, aksen teal terang `#2DD4BF`.
- Radius kartu 16px, bayangan lembut, font sistem 16px, tap target ≥44px.

### Aturan inti (tidak boleh dilanggar — blueprint §0)
1. Chat pribadi (DM) 1 lawan 1 ADA — membalik aturan awal (Amandemen DM,
   disetujui Hendra 2026-12-05): hanya bila kedua pihak saling follow
   (dicek server di setiap pengiriman pesan); bila salah satu unfollow,
   percakapan lama hanya bisa dibaca; hanya teks maks 2.000 karakter,
   tanpa lampiran; blokir/bisukan berlaku di DM; pesan bisa dilaporkan
   (isi pesan yang dilaporkan masuk antrean admin — admin TIDAK membaca
   DM kecuali yang dilaporkan); notifikasi + badge belum dibaca; rate
   limit 60 pesan/jam/akun; tautan dari akun < 7 hari tetap dilarang di
   DM. Implementasi tahap 8b (setelah tahap 8, karena butuh
   blokir/bisukan/laporan).
2. Status hanya teks. Server **wajib menolak** lampiran (bukan sekadar
   menyembunyikan tombol).
3. Satu-satunya upload gambar adalah foto profil.
4. Nama asli wajib, tanpa anonim. Nama tampilan selalu muncul di samping
   @username di mana pun. TIDAK ADA opsi/toggle "posting sebagai anonim"
   di status maupun komentar (Amandemen Topik & Anonim, 2026-12-05).
   Catatan: kata "anonim" di komentar kode berarti pengunjung belum login
   (tamu), bukan opsi posting anonim — opsi itu tidak ada.
5. **Tidak ada nomor WhatsApp di v2** (Amandemen Pendaftaran & Reset
   Password, 2026-12-05): kolom `whatsapp` TIDAK ADA di skema users;
   pendaftaran tidak meminta nomor WhatsApp; panel admin tidak
   menampilkan WhatsApp. Konsekuensi yang dicatat di amandemen: admin
   kehilangan jalur kontak langsung ke anggota untuk cerita nyata /
   galang dana. Implementasi tahap 1b.
6. **JANGAN PERNAH pakai `window.confirm` / `alert` / `prompt` bawaan browser
   untuk aksi apa pun** — terutama hapus (status, komentar, foto, akun) dan
   keluar perangkat. Pelajaran dari bug v1: `window.confirm()` tidak muncul di
   browser sehingga tombol "Hapus Cerita" tidak merespons sama sekali padahal
   API DELETE-nya berfungsi. Semua aksi destruktif WAJIB memakai komponen
   bersama `web/src/components/ConfirmDialog.tsx` (dialog in-page, overlay
   klik-di-luar = batal, tutup dengan Escape, fokus otomatis) + toast
   sukses/gagal yang selalu muncul. Semua tombol hapus WAJIB teruji klik di
   browser sungguhan, bukan hanya di API. Komponen ini wajib dipakai tahap 5
   (hapus komentar), tahap 8 (admin hapus status/komentar) dan tahap 9
   (hapus akun).

7. **Admin adalah role pada akun khenchiz sendiri** (khenchiz@gmail.com,
   satu-satunya anggota saat ini) — BUKAN password admin terpisah seperti
   v1 (`ADMIN_PASSWORD` tidak dipakai lagi di v2). Ia masuk sebagai
   dirinya dan mengelola dari panel admin (`/admin`). Kewenangan admin:
   tangguhkan pengguna (`POST /api/admin/users/:id/suspend`), HAPUS
   pengguna (`DELETE /api/admin/users/:id` — hapus akun beserta
   status/komentar/reaksi/fotonya, dengan konfirmasi in-page, catat ke
   `moderation_log`), hapus status (`DELETE /api/admin/posts/:id`) dan
   komentar (`DELETE /api/admin/comments/:id`). Akun yang ditangguhkan
   tidak bisa login, posting, atau berkomentar (ditegakkan di login +
   `getAuth` — status harus `active`). Saat migrasi data live, role
   khenchiz diset `admin` (lihat MIGRATION.md). Permintaan langsung
   Hendra, 2026-12-05 — implementasi di tahap 8.
   **Pengamanan admin (2026-12-05, janji ke Hendra):** admin TIDAK BISA
   menghapus akunnya sendiri — `DELETE /api/me` mengembalikan 403 untuk
   role `admin`, dan tombol "Hapus akun" disembunyikan di Settings untuk
   admin (diganti penjelasan). Penghapusan admin hanya bisa lewat
   serah-terima (mekanisme belum ada). Pengguna biasa tetap bisa hapus
   akun + batal-hapus seperti biasa.

8. **Topik status diisi bebas oleh penulis** (kolom teks bebas saat menulis
   status, maks 50 karakter, contoh: "Pekerjaan", "Patah Hati",
   "Keluarga") — TIDAK ADA daftar topik bawaan/default; jangan salin
   daftar kategori tetap v1 (Keluarga, Pekerjaan & Uang, dst.). Topik
   tampil di kartu status dan bisa diklik untuk melihat status lain
   dengan topik yang sama (Amandemen Topik & Anonim, 2026-12-05;
   implementasi tahap 3b).

## 1. Stack & struktur

- Frontend: React 18 + Vite 6 + TypeScript (strict) + CSS biasa dengan
  CSS custom properties (token tema terang/gelap). **Tanpa Tailwind** —
  jalur build v1 yang sudah terbukti (vite + esbuild) dipertahankan.
- Backend: Hono di `api/src/index.ts`, entri Pages advanced mode
  `api/src/pages-entry.ts` (`_worker.js`, melayani `/api/*` + aset statis +
  fallback SPA + handler `scheduled()` untuk cron).
- Routing frontend: History API (bukan hash) — rute blueprint §4:
  `/`, `/masuk`, `/daftar`, `/verifikasi`, `/lupa-password`,
  `/lengkapi-profil`, `/jelajah`, `/cari`, `/@username`, `/status/:id`,
  `/notifikasi`, `/chat`, `/chat/:id`, `/pengaturan`, `/aturan-komunitas`,
  `/syarat`, `/privasi`, `/bantuan`, `/kontak`, `/admin`.
- Database: D1. **Database v2 BARU** (nama `pikiran-v2-db`) — JANGAN pakai
  `forum-curhat-db` yang live. Lokal: `wrangler dev --local` + migrasi lokal.
- Foto profil: R2 bucket `pikiran-avatars` (bucket yang sama dipakai lagi
  saat deploy nanti; lokal: R2 lokal/miniflare).
- Build/deploy (saat diperintah parent): sama seperti v1 — push ke GitHub,
  Cloudflare Pages git integration, build command:
  `npm --prefix api install && cd web && npm ci && npm run build && npx esbuild ../api/src/pages-entry.ts --bundle --minify --format=esm --outfile=dist/_worker.js`,
  output `web/dist`, `NODE_VERSION=22`.

```
forum-curhat-v2/
  PLAN.md            <- file ini
  README.md          <- cara jalan lokal, pendekatan email free-tier, migrasi
  MIGRATION.md       <- rencana migrasi data live v1 -> v2 (JANGAN dijalankan)
  wrangler.toml      <- D1 pikiran-v2-db (baru), R2 pikiran-avatars, vars
  package.json       <- script build/dev/typecheck (meniru v1)
  api/
    package.json     <- hono + hash-wasm (+ @cloudflare/workers-types, typescript)
    package-lock.json
    tsconfig.json
    src/
      index.ts       <- aplikasi Hono (semua route /api/*)
      auth.ts        <- argon2id (hash-wasm), token acak, verifikasi Google JWKS
      email.ts       <- pengiriman kode via Email Sending binding + mode deferred
      validate.ts    <- validasi nama asli, username, konten, tautan
      pages-entry.ts <- entri Pages (_worker.js) + scheduled()
  migrations/
    0001_schema.sql  <- seluruh skema blueprint §5 (satu file, lihat bawah)
  web/
    package.json     <- react + vite (meniru v1)
    package-lock.json
    tsconfig.json
    vite.config.ts
    index.html       <- meta, manifest, tema
    public/
      manifest.webmanifest
      icons/         <- ikon PWA (dibuat tahap 9; placeholder tahap 0)
    src/
      main.tsx
      api.ts         <- klien API + tipe (kontrak dengan backend)
      router.tsx     <- router History API + rute §4
      theme.tsx      <- provider tema terang/gelap
      styles.css     <- token desain + komponen
      components/    <- Avatar, PostCard, Composer, Comments, Reactions, ...
      pages/         <- Home, Explore, Auth, Profile, PostDetail, ...
```

## 2. Skema D1 (blueprint §5 — satu migrasi `0001_schema.sql`)

Semua id UUID (`crypto.randomUUID()`), semua waktu UTC epoch **detik**
(v1 memakai milidetik — v2 memakai detik sesuai blueprint; migrasi
mengonversi). Indeks pada kolom yang dicetak tebal di blueprint.

- `users`: id, email (unik), google_id (unik, nullable), password_hash
  (nullable, format hash-wasm argon2id), display_name, username (unik,
  huruf kecil), avatar_key, bio (maks 160), role (user/admin), status
  (active/suspended/deleted), name_changed_at, created_at, deleted_at.
  TIDAK ADA kolom `whatsapp`/`whatsapp_verified` (Amandemen Pendaftaran
  & Reset Password — dihapus dari skema di tahap 1b; D1 lokal direset
  ulang karena belum ada database remote v2).
- `pending_registrations`: id, email, payload (JSON: display_name, username,
  password_hash — tanpa whatsapp sejak tahap 1b), code_hash (SHA-256 kode
  6 digit), attempts, resend_count, last_sent_at, expires_at.
- `sessions`: id, token_hash (SHA-256 token acak), user_id, user_agent,
  ip_hash, created_at, expires_at.
- `password_resets`: id, token_hash, user_id, expires_at, used_at.
- `posts`: id, user_id, content (maks 2000), topic (nullable, teks bebas
  maks 50 karakter, tahap 3b — migrasi `0004_topics.sql`), feeling
  (nullable, dari 8 nilai §3.4), content_warning (0/1), visibility
  (public/followers), comments_enabled (0/1), created_at, edited_at,
  deleted_at.
  Counter: reaction_count, comment_count (kolom counter, diperbarui saat aksi).
- `comments`: id, post_id, user_id, parent_id (nullable, 1 level),
  content (maks 1000), created_at, edited_at, deleted_at.
- `reactions`: user_id, target_type (post/comment), target_id, type
  (suka/peluk/semangat/aku-juga), created_at; unik (user_id, target_type,
  target_id).
- `follows`: follower_id, following_id, created_at; unik (follower_id,
  following_id).
- `blocks`: blocker_id, blocked_id, created_at.
- `mutes`: muter_id, muted_id, created_at.
- `notifications`: id, user_id, type, actor_id, post_id, comment_id,
  read_at, created_at.
- `reports`: id, reporter_id, target_type, target_id, reason, note,
  status (open/resolved/dismissed), handled_by, created_at.
- `moderation_log`: id, admin_id, action, target_type, target_id, note,
  created_at.
- `rate_limits`: key, count, reset_at (dipakai bila rate limit berbasis D1;
  default: in-memory per isolate seperti v1, cukup untuk tahap awal).
- `conversations` (tahap 8b, migrasi `0005_dm.sql`): id, user_a, user_b,
  created_at, updated_at; unik per pasangan (simpan user_a = id yang
  lebih kecil agar pasangan unik). Indeks pada user_a, user_b, updated_at.
- `messages` (tahap 8b, migrasi `0005_dm.sql`): id, conversation_id,
  sender_id, content (maks 2000), created_at, read_at (nullable),
  deleted_at (nullable, soft delete). Indeks pada conversation_id +
  created_at.

## 3. Pendekatan email di paket gratis (WAJIB dibaca — blueprint §2 + catatan)

Fakta: Workers Paid TIDAK aktif (pemilik tidak ada uang). Cloudflare Email
Sending di paket gratis hanya bisa mengirim ke alamat tujuan yang sudah
diverifikasi pemilik, dan butuh domain pengirim dengan DNS (SPF/DKIM) —
`pikiran.pages.dev` tidak bisa dipakai sebagai domain pengirim.

Pendekatan yang dipakai (tulis juga di README v2):
1. **Alur kode verifikasi diimplementasikan LENGKAP** dan dapat diuji ujung
   ke ujung tanpa mengirim email sungguhan:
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
2. **Pengiriman lewat binding `send_email`** (Email Sending) ditulis di
   `api/src/email.ts` dengan mode yang dikendalikan env:
   - `EMAIL_MODE=live` → kirim via `env.EMAIL.send(...)` (butuh Workers Paid
     + domain pengirim terverifikasi).
   - `EMAIL_MODE=deferred` (default) → kode dibuat & di-hash normal, tetapi
     pengiriman dilewati; respons register mengembalikan
     `{ emailPending: true, verificationDeferred: true }` dan UI menjelaskan
     pendaftaran manual aktif penuh setelah Workers Paid + domain pengirim
     siap. **Google OAuth tetap jalur utama** dan berfungsi penuh di paket
     gratis.
   - `DEV_SHOW_CODE=1` (hanya lokal, JANGAN pernah aktif di produksi) →
     respons register/verify menyertakan kode untuk pengujian alur
     ujung-ke-ujung tanpa email. Kode TIDAK PERNAH dikembalikan bila flag
     ini mati.
3. **Cron pembersihan** (`scheduled()` di pages-entry + route manual
   `/api/cron/cleanup` yang dilindungi `CRON_SECRET`): hapus pending yang
   kedaluwarsa, hapus permanen akun dalam masa tenggang 30 hari, soft-delete
   post lama. Kedaluwarsa JUGA selalu dicek malas pada verify/resend, jadi
   sistem benar meski cron belum aktif.
4. Sampai Workers Paid aktif, pendaftaran manual di produksi tetap seperti
   sekarang (v1: langsung jadi tanpa kode) — v2 TIDAK mengaktifkan alur
   kode untuk pengguna umum sebelum pengiriman email benar-benar bisa jalan.

## 4. Hashing password (blueprint §8 — BUKAN PBKDF2)

- `argon2id` lewat `hash-wasm` (v4.13.0, tanpa dependency, WASM).
- Parameter via env (agar bisa disesuaikan saat Paid aktif):
  `HASH_MEM_KIB` (default 19456), `HASH_ITERATIONS` (default 2),
  `HASH_PARALLELISM` (default 1), output 32 byte, salt acak 16 byte.
  Format simpan: string hash-wasm (`$argon2id$v=19$m=...,t=...,p=...$...`).
- Verifikasi memakai perbandingan waktu-konstan; kode & token verifikasi
  disimpan sebagai SHA-256 (bukan nilai asli).
- **Catatan CPU free-tier:** argon2id berat; Workers gratis membatasi CPU
  per request. Ukur waktu aktual di `wrangler dev` (workerd) pada tahap 1
  dan dokumentasikan; bila params default terlalu berat untuk free-tier,
  turunkan via env untuk dev, dengan catatan params produksi (Paid) tetap
  default kuat. JANGAN pernah kembali ke PBKDF2 untuk hash baru.
- Migrasi hash lama: lihat `MIGRATION.md` (opsi: tautan Google sudah ada →
  login Google tetap jalan; password manual lama di-upgrade transparan
  saat login pertama ATAU wajib reset — diputuskan tahap 1, didokumentasikan).

## 5. Kontrak API (blueprint §7 — bentuk respons mengikuti v1)

- Semua respons JSON `{ ... }` atau `{ error, status }`; sesi cookie
  `HttpOnly; Secure; SameSite=Lax`, token acak disimpan sebagai hash,
  TTL 30 hari, diperpanjang saat aktif.
- Auth: `POST /api/auth/google`, `POST /api/auth/complete-profile`,
  `POST /api/auth/register`, `POST /api/auth/verify`,
  `POST /api/auth/resend`, `POST /api/auth/login`,
  `POST /api/auth/logout`, `POST /api/auth/logout-all`,
  `POST /api/auth/forgot`, `POST /api/auth/reset`,
  `GET /api/auth/me`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`.
- Pengguna: `GET /api/users/:username` (publik, tanpa email),
  `PATCH /api/me`, `POST /api/me/avatar`, `DELETE /api/me`,
  `GET /api/me/export`, `POST/DELETE /api/users/:id/follow`,
  `GET /api/users/:id/followers|following`,
  `POST/DELETE /api/users/:id/block|mute`, `GET /api/search/users?q=`.
- Status: `POST /api/posts`, `GET /api/posts/:id`, `PATCH /api/posts/:id`,
  `DELETE /api/posts/:id` (soft delete), `GET /api/feed/home?cursor=`,
  `GET /api/feed/explore?tab=latest|hot&cursor=&topic=`,
  `GET /api/users/:id/posts?cursor=`. Post membawa `topic: string|null`
  (teks bebas maks 50 karakter, tahap 3b); `GET /api/feed/explore`
  menerima filter `topic` (cocok persis, case-insensitive) dan tetap
  hanya menampilkan status publik.
- Komentar & reaksi: `GET/POST /api/posts/:id/comments`,
  `PATCH/DELETE /api/comments/:id`, `PUT/DELETE /api/reactions`.
- Notifikasi & laporan: `GET /api/notifications`,
  `POST /api/notifications/read`, `POST /api/reports`.
- DM (tahap 8b): `GET /api/dm/conversations` (daftar + pesan terakhir +
  unreadCount per percakapan + totalUnread), `POST /api/dm/conversations`
  (body: user_id — buat atau kembalikan yang sudah ada; wajib saling
  follow), `GET /api/dm/conversations/:id/messages?cursor=` (terbaru
  dulu), `POST /api/dm/conversations/:id/messages` (teks maks 2000, cek
  saling follow + blokir + tautan <7 hari + rate limit 60/jam; buat
  notifikasi ke penerima kecuali dibisukan), `POST
  /api/dm/conversations/:id/read` (tandai terbaca),
  `POST /api/dm/messages/:id/report` (masuk antrean admin dengan isi
  pesan; admin tidak membaca DM lain).
- Admin — role `admin` pada akun khenchiz (khenchiz@gmail.com), BUKAN
  password admin terpisah seperti v1 (lihat §0 poin 7). Semua route
  `/api/admin/*` wajib memeriksa `user.role === 'admin'` (selain itu
  → 403) dan mencatat tindakan ke `moderation_log`. Blueprint minta
  Cloudflare Access juga — dicatat sebagai langkah deploy, bukan kode.
  `GET /api/admin/reports`, `POST /api/admin/reports/:id/resolve`,
  `POST /api/admin/users/:id/suspend`, `DELETE /api/admin/posts/:id`,
  `DELETE /api/admin/comments/:id`, plus `DELETE /api/admin/users/:id`
  (TAMBAHAN di luar daftar endpoint blueprint, atas permintaan langsung
  Hendra): hapus pengguna beserta SEMUA status, komentar, reaksi, dan
  foto profilnya di R2; hapus juga sesi + data terkait (follows, blocks,
  mutes, notifications, reports yang ia buat); catat ke `moderation_log`;
  tidak boleh menghapus diri sendiri (admin menghapus akunnya sendiri
  → 400); tidak boleh menghapus admin lain. Plus `POST
  /api/admin/users/:id/reset-password` (TAMBAHAN, Amandemen Pendaftaran
  & Reset Password): buat baris password_resets (15 menit) dan
  kembalikan `resetLink` (`/reset-password?token=…`) untuk dibagikan
  admin langsung ke anggota; anggota Google-only (password_hash NULL)
  → 409 "masuk lagi dengan Google".
- Akun ditangguhkan (`status = 'suspended'`) tidak bisa login (403),
  dan `getAuth` mengembalikan null sehingga semua endpoint auth
  (posting, komentar, follow, reaksi) menolaknya (401). Periksa ini di
  tahap 8 untuk semua route yang memakai `getAuth`.
- **Penolakan lampiran di server:** `POST /api/posts` dan
  `POST /api/posts/:id/comments` hanya menerima JSON teks; `Content-Type`
  multipart/form-data atau field file apa pun → 400. Tidak ada endpoint
  upload selain `POST /api/me/avatar` (JPG/PNG/WebP, cek magic bytes,
  maks 512 KB, nama acak, hapus foto lama). Resize ke 512×512 dilakukan
  di sisi KLIEN (canvas, lihat `web/src/pages/Settings.tsx`) — server
  TIDAK me-resize sejak perbaikan blocker deploy 2026-12-05 (Photon
  WASM dihapus supaya `_worker.js` muat di batas 1 MB Workers Free;
  lihat §6 "Perbaikan blocker deploy").
- **Visibilitas ditegakkan di SQL** (bukan di frontend): feed home =
  status sendiri + yang diikuti (publik + followers); jelajah = hanya
  publik; profil/status detail untuk non-pengikut menyembunyikan status
  `followers`; yang diblokir tidak bisa melihat/mengikuti/mengomentari.
- **Privasi:** email TIDAK PERNAH ada di respons publik (hanya `/api/me`
  yang mengembalikan email pemiliknya; `/api/admin/*` boleh membaca
  email anggota). WhatsApp TIDAK ADA di v2 sama sekali (Amandemen
  Pendaftaran & Reset Password).
- **Anti-enumerasi:** pesan error login/lupa-password generik.
- **Tautan:** akun < 7 hari tidak boleh memasang tautan (tolak 400 bila
  konten mengandung URL); tautan lain dirender sebagai teks dengan
  `rel="nofollow ugc noopener"`.
- **Rate limit awal:** 20 status/hari/akun, 60 komentar/jam, 100 follow/hari,
  register/login/forgot per IP (v1 memakai in-memory per isolate; cukup
  tahap awal, KV dicatat sebagai peningkatan).
- **Turnstile:** disiapkan sebagai verifikasi server opsional
  (`TURNSTILE_SECRET` — bila kosong, dilewati dengan catatan di README;
  aktif penuh saat secret diisi).

## 6. Tahap pengerjaan

| Tahap | Isi | Selesai jika | Subagent |
|---|---|---|---|
| 0 | Setup: scaffold repo, skema D1 §5, wrangler, token desain, router, halaman "hello", build lokal lolos, spike hash-wasm | `tsc` + `vite build` + `esbuild` worker lolos; D1 lokal termigrasi; halaman hello tayang di `wrangler dev --local` | A |
| 1 | Auth: Google (reuse JWKS v1), complete-profile, register+verify+resend, login/logout/logout-all, sesi 30 hari, forgot/reset, validasi nama asli §6, email deferred | Semua alur §3.1–3.3 lolos uji lokal (dengan DEV_SHOW_CODE) | B (API) + C (UI) paralel setelah A |
| 1b | Pendaftaran tanpa WhatsApp (Amandemen Pendaftaran & Reset Password): hapus kolom whatsapp dari skema + semua penanganan whatsapp di API/UI (register, complete-profile, PATCH /api/me, Settings, memberJson), label sudah "Email" (email apa saja, bukan @gmail.com-only), tegaskan alur lupa-password §2.2; endpoint fallback admin `POST /api/admin/users/:id/reset-password` (UI-nya tahap 8) | Register/complete-profile tanpa WhatsApp lolos uji; alur forgot/reset lolos uji ulang; admin bisa membuat resetLink | ✅ SELESAI + terverifikasi (2026-12-05) — backend 52/52, verifikasi independen 68/68 |
| 2 | Profil + upload foto profil (R2, resize WebP, hapus lama) | Foto tersimpan, tampil, terganti | ✅ SELESAI + terverifikasi (2026-12-05) — pendekatan resize diubah 2026-12-05 (lihat "Perbaikan blocker deploy" di bawah): resize pindah ke klien, server hanya validasi |
| 3 | Status: buat/edit/hapus, detail, visibilitas, perasaan, peringatan konten, penolakan lampiran server | CRUD berfungsi, lampiran ditolak API | ✅ SELESAI + terverifikasi (2026-12-05) |
| 3b | Topik bebas: kolom teks bebas di Composer, topik di kartu status (klik → /jelajah?topik=), filter explore ?topic=, migrasi 0004_topics.sql | Topik tampil + bisa diklik, filter benar, tanpa daftar bawaan | ✅ SELESAI + terverifikasi (2026-12-05) — backend 52/52, verifikasi independen 68/68 |
| 4 | Follow, beranda, jelajah (Terbaru/Ramai), pencarian pengguna | Feed benar sesuai hak lihat | ✅ SELESAI + terverifikasi (2026-12-05) |
| 5 | Komentar & balasan 1 level | Semua aturan §3.6 lolos uji | ✅ SELESAI + terverifikasi (2026-12-05) — backend 145/145, verifikasi independen 82/82, B1 diperbaiki + verifikasi ulang lolos |
| 6 | Reaksi (Suka, Peluk, Semangat, Aku juga) | Satu reaksi per pengguna per target | ✅ SELESAI + terverifikasi (2026-12-05) — backend 145/145, verifikasi independen 82/82 |
| 7 | Notifikasi (polling 30–60 dtk) | Semua jenis tampil, tandai dibaca | ✅ SELESAI + terverifikasi (2026-12-05) — backend 43/43, verifikasi independen 59/59, B1 + NB1 diperbaiki + verifikasi ulang 25/25 lolos |
| 8 | Keamanan: rate limit, Turnstile, blokir/bisukan, laporan, panel admin, banner krisis (119 ext 8), filter kata | Semua poin §8–9 aktif | ✅ SELESAI + terverifikasi (2026-12-05) — backend 172/176 + 24/24, verifikasi independen 183/189, B1 + B2 diperbaiki + verifikasi ulang 46/46 lolos |
| 8b | DM 1 lawan 1: tabel conversations+messages (migrasi 0005_dm.sql), endpoint /api/dm/*, UI /chat + /chat/:id, nav Chat, saling follow dicek per pesan, laporan pesan, notifikasi + badge | Semua aturan Amandemen DM lolos uji | ✅ SELESAI + terverifikasi (2026-12-05) — backend 77/77, verifikasi independen ~103 cek, 0 temuan blokir; verdict desain: satu baris notifikasi per pesan DM dipertahankan (bukan dedupe); NB1 (urutan pesan sedetik) + pengelompokan notifikasi DM di UI dibawa ke tahap 9 |
| 9 | Halaman legal, hapus akun (tenggang 30 hari), unduh data, PWA, optimasi, uji beban ringan, daftar periksa rilis | Daftar periksa rilis lengkap | ✅ SELESAI + terverifikasi (2026-12-05) — backend 94/94, verifikasi independen "PERLU PERBAIKAN" (B1+B2 batal-hapus), perbaikan 37/37, verifikasi ulang 38/38 "TAHAP 9 SELESAI" |

Urutan kerja saat ini: **semua tahap 0–9, 1b, 3b, dan 8b selesai dan
terverifikasi** (2026-12-05). Rebuild v2 selesai di sisi kode; tersisa
keputusan deploy + verifikasi browser sungguhan oleh parent (lihat §9).

### Perbaikan blocker deploy — hapus Photon WASM (2026-12-05)

Satu-satunya blocker deploy: `_worker.js` 2,19 MB (Photon WASM 1,57 MB,
base64 2,09 MB) di atas batas mentah 1 MB Workers Free. Workers Paid
($5/bulan) BUKAN pilihan — diperbaiki tanpa biaya:

- **Photon DIHAPUS dari worker** (`@cf-wasm/photon` dicopot dari
  `api/package.json` + `package-lock.json`; `api/src/avatar.ts` ditulis
  ulang). Satu-satunya WASM yang tersisa di bundle adalah argon2/blake2b
  hash-wasm (`api/src/wasm/wasm-b64.ts`, ~20 KB base64) — sudah terbukti
  jalan di workerd sejak tahap 0.
- **Resize pindah ke klien** (`web/src/pages/Settings.tsx`,
  `resizeAvatar()` — pola yang sama dengan v1): canvas potong persegi
  tengah → 512×512 → WebP 0.85 (tangga 0.85/0.7/0.55 sampai ≤ ~200 KB,
  fallback JPEG bila browser tak bisa encode WebP). Input tetap dibatasi
  2 MB di klien.
- **Server hanya memvalidasi** (`validateAvatar()`): magic bytes
  (JPG/PNG/WebP), ukuran maks **512 KB** (dulu 2 MB — file yang masuk
  kini sudah hasil resize klien), simpan apa adanya ke R2 dengan nama
  acak + hapus foto lama. Pesan error disesuaikan ("maksimal 512 KB").
- **Batasan yang diterima:** server tidak lagi memverifikasi dimensi
  persis gambar (butuh decode = butuh WASM). Klien jujur selalu mengirim
  512×512; gambar berdimensi lain yang lolos validasi tetap tampil
  benar (CSS object-fit) dan admin bisa menghapusnya. Batas 512 KB
  membatasi beban unduhan.
- **Hasil:** `_worker.js` **139.581 byte (136,3 KB, gzip 39.665 byte)** —
  jauh di bawah batas 1 MB; tidak ada string "photon"/"cf-wasm" di bundle.
- **Verifikasi ulang (2026-12-05, D1 lokal fresh):** `test-stage9.py`
  **94/94 lolos** (termasuk upload avatar + hapus akun + foto R2 ikut
  terhapus + regresi 8/8b + beban ringan); uji target avatar baru
  `test-avatar-no-photon.py` **15/15 lolos** (upload PNG/WebP, ganti
  avatar → foto lama 404, file teks/GIF/kosong/>512 KB → 400, tanpa
  login → 401). Typecheck web + api lolos; migrasi lokal 5/5 bersih.
- **Belum terverifikasi:** resize canvas di browser sungguhan (pilih
  file → pratinjau → upload) — kode mengikuti pola v1 yang terbukti,
  tapi perlu sekali cek parent di browser sebelum deploy.

## 7. Verifikasi tiap tahap (wajib)

- `npm --prefix web run build` (tsc + vite), `npm --prefix api run
  typecheck`, `esbuild api/src/pages-entry.ts --bundle --minify
  --format=esm --outfile=web/dist/_worker.js` (perintah yang sama dengan
  deploy v1 — harus lolos).
- Smoke test API lokal: `wrangler dev --local` (butuh wrangler; bila belum
  terpasang, pasang via `npm i -g wrangler` atau `npx wrangler` — tanpa
  menyentuh kredensial/akun; JANGAN `wrangler login`, JANGAN deploy).
- Uji penerimaan blueprint §13 yang relevan dengan tahap itu; catat hasil
  di `README.md` bagian "Status verifikasi".

## 8. Migrasi data live (RENCANA SAJA — JANGAN dijalankan)

Lihat `MIGRATION.md`. Ringkas: 1 anggota (khenchiz, khenchiz@gmail.com,
id `c4788536-…`, Google sudah tertaut, 0 status) → baris `users` v2 dengan
id sama, `username=khenchiz`, `password_hash=NULL` (Google-only; nomor
WhatsApp v1 TIDAK dimigrasikan — kolom tidak ada di v2) + opsi upgrade
hash lama; follows/posts/replies kosong.
Dijalankan HANYA atas perintah parent, setelah v2 siap deploy.

## 9. Batasan keras (ulang — jangan langgar)

1. Domain tetap pikiran.pages.dev. Tidak ada pembelian apa pun.
2. JANGAN sentuh `~/workspace/forum-curhat/`, JANGAN push ke repo GitHub
   `hansheng589/pikiran-forum`, JANGAN sentuh Pages project "pikiran",
   JANGAN ubah data D1 `forum-curhat-db`. Semua kerja HANYA di
   `~/workspace/forum-curhat-v2/`. Tidak ada deploy sampai parent menyuruh.
3. Workers Paid tidak tersedia — pendekatan email §3 di atas.
4. Hashing argon2id/scrypt via hash-wasm, BUKAN PBKDF2 (untuk hash baru).
5. Aturan inti §0 tidak boleh dilanggar.
6. JANGAN PERNAH pakai `window.confirm` / `alert` / `prompt` bawaan browser
   untuk aksi apa pun, terutama hapus dan keluar perangkat. Semua aksi
   destruktif WAJIB memakai komponen bersama `ConfirmDialog` (in-page) +
   toast sukses/gagal yang selalu muncul, dan semua tombol hapus WAJIB
   teruji klik di browser sungguhan, bukan hanya di API (pelajaran bug v1,
   lihat §0 poin 6).
7. Admin adalah role pada akun khenchiz (khenchiz@gmail.com) — bukan
   password admin terpisah seperti v1. `DELETE /api/admin/users/:id`
   wajib ada di tahap 8 (hapus pengguna + semua kontennya, catat ke
   `moderation_log`); lihat §0 poin 7.
8. DM 1 lawan 1 ADA (Amandemen DM) — hanya saling follow, teks maks 2000,
   tanpa lampiran, blokir/bisukan berlaku, laporan pesan masuk antrean
   admin; admin tidak membaca DM kecuali yang dilaporkan. Topik status
   teks bebas, tanpa daftar bawaan; tidak ada opsi anonim di mana pun.
9. Tidak ada nomor WhatsApp di v2 (Amandemen Pendaftaran & Reset
   Password): pendaftaran menerima email apa saja (label "Email", bukan
   "Gmail", tanpa aturan @gmail.com-only); lupa kata sandi memakai kode/
   tautan reset 15 menit lalu semua sesi lama dicabut; admin bisa memicu
   reset untuk anggota lewat `POST /api/admin/users/:id/reset-password`.
