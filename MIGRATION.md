# Rencana Migrasi Data Live v1 → v2

> ✅ **SUDAH DIJALANKAN — 2026-12-05 (cutover produksi).** Dokumen ini
> adalah catatan pelaksanaan. Target migrasi: D1 BARU `pikiran-v2-db`
> (`197220d1-f2d1-4159-94b3-5cc4307c116a`), BUKAN D1 live lama
> `forum-curhat-db` — migrasi in-place ke `forum-curhat-db` TIDAK MUNGKIN
> karena tabel v1 (`posts`, `sessions`, `follows`) sudah ada dengan skema
> berbeda dan migrasi 0001 memakai `CREATE TABLE` biasa (akan gagal).
> D1 live lama TIDAK PERNAH ditulis; backup SQL-nya tersimpan di
> `backup-v1-2026-12-05.sql` (11 baris). Hasil: 2 pengguna (khenchiz =
> admin, Han Sheng = user), 2 postingan, 2 komentar, 2 reaksi, 1 follow —
> sama persis dengan hitungan v1. Hash password PBKDF2 lama dikodekan
> `pbkdf2$100000$…` (upgrade transparan ke argon2id saat login pertama).
> Catatan: saat migrasi dijalankan, live v1 ternyata sudah berisi 2 anggota
> + 2 postingan (bukan 1 anggota + 0 seperti asumsi awal) — keduanya
> dimigrasikan; `whatsapp` TIDAK dimigrasikan (tidak ada kolomnya di v2);
> sesi v1 TIDAK dimigrasikan (kedua pengguna login ulang di v2).

## Keadaan data live (2026-12-05, dari PLAN.md §8)

| | v1 (live) |
|---|---|
| Anggota | **1** — `khenchiz`, `khenchiz@gmail.com`, id berawalan `c4788536-…`, Google sudah tertaut |
| Status (posts) | **0** |
| Balasan (replies) | 0 |
| Follow | 0 |
| Dukungan (supports) | 0 |

Karena hanya ada 1 anggota dan 0 konten, migrasi ini kecil — tetapi tetap
harus mengikuti prosedur di bawah (cek + backup + verifikasi), bukan
asal salin.

## Admin — keputusan Hendra (permintaan langsung, 2026-12-05)

- Akun khenchiz (khenchiz@gmail.com) menjadi ADMIN forum lewat
  `users.role = 'admin'` pada barisnya (sudah ada di SQL langkah 1 di
  bawah: `'admin', -- khenchiz adalah admin forum`).
- v2 TIDAK memakai password admin terpisah seperti v1 (`ADMIN_PASSWORD`
  tidak dipakai lagi). Hendra masuk sebagai dirinya dan mengelola dari
  panel admin (`/admin`).
- Kewenangan admin di tahap 8: tangguhkan pengguna, HAPUS pengguna
  (`DELETE /api/admin/users/:id` — akun + status/komentar/reaksi/foto),
  hapus status dan komentar; semua tindakan dicatat ke `moderation_log`.

## Prasyarat (sebelum eksekusi)

1. Perintah eksplisit parent untuk menjalankan migrasi.
2. v2 sudah lolos verifikasi tahap 0–1 dan siap deploy.
3. D1 `pikiran-v2-db` sudah dibuat (remote) dan migrasi `0001_schema.sql`
   sudah diterapkan di remote.
4. Backup `forum-curhat-db` dibuat (export SQL / snapshot) dan tersimpan.
5. Situs live dibekukan sementara (maintenance) agar tidak ada data baru
   selama migrasi — putuskan bersama parent.

## Perbedaan skema yang harus dikonversi

| v1 | v2 | Konversi |
|---|---|---|
| `members` | `users` | lihat SQL di bawah |
| `members.created_at` (epoch **milidetik**) | `users.created_at` (epoch **detik**) | `CAST(created_at / 1000 AS INTEGER)` |
| `members.name` | `users.display_name` | sama |
| username | `users.username` | belum ada di v1 → `khenchiz` |
| `members.google_sub` | `users.google_id` | sama |
| `members.password_hash` + `password_salt` (PBKDF2) | `users.password_hash` (argon2id) | **TIDAK bisa dikonversi** — lihat "Opsi password" |
| `members.whatsapp` | — (tidak ada) | **TIDAK dimigrasikan** — kolom tidak ada di v2 (Amandemen Pendaftaran & Reset Password, 2026-12-05) |
| `members.avatar_key` | `users.avatar_key` | sama (file R2 tidak pindah — bucket sama) |
| `posts` / `replies` / `supports` / `follows` | `posts` / `comments` / `reactions` / `follows` | kosong saat ini — langkah disiapkan untuk jaga-jaga |

## Langkah SQL (draf — id lengkap dibaca read-only dari D1 live
`forum-curhat-db` saat eksekusi; JANGAN tulis dari ingatan)

Jalankan terhadap D1 **remote** `pikiran-v2-db` (bukan lokal, bukan live).
Semua waktu dalam epoch detik.

```sql
-- 1. Pengguna (id SAMA dengan v1 agar tautan/avatar tetap valid)
INSERT INTO users (
  id, email, google_id, password_hash,
  display_name, username,
  avatar_key, bio, role, status,
  name_changed_at, created_at, deleted_at
)
SELECT
  id,
  email,
  google_sub,
  -- Hash PBKDF2 lama DIKODEKAN ke satu kolom (upgrade transparan, opsi A
  -- di bawah): 'pbkdf2$100000$' || password_salt || '$' || password_hash.
  -- NULL hanya bila akun v1 memang tidak punya password (Google-only
  -- sejak awal). Saat login pertama di v2, modul legacy.ts memverifikasi
  -- PBKDF2 ini sekali lalu LANGSUNG menggantinya dengan argon2id.
  CASE WHEN password_hash IS NULL THEN NULL
       ELSE 'pbkdf2$100000$' || password_salt || '$' || password_hash END,
  name,
  'khenchiz',                 -- username baru (huruf kecil, unik)
  avatar_key,
  '',                         -- bio kosong
  'admin',                    -- khenchiz adalah admin forum
  'active',
  NULL,
  CAST(created_at / 1000 AS INTEGER),
  NULL
FROM members
WHERE id = 'c4788536-…';      -- GANTI dengan id lengkap, dibaca read-only
                               -- dari forum-curhat-db saat eksekusi
```

Bila di masa depan ada posts/replies/supports/follows di v1 sebelum
migrasi dijalankan, tambahkan langkah (draf kasar — tulis ulang lengkap
saat itu, JANGAN mengarang id):

```sql
-- 2. Posts: v1 posts (title, body, category, mood, anonymous, created_at ms)
--    -> v2 posts (content = title + "\n\n" + body bila title ada,
--    feeling = mood v1 yang cocok dengan 8 nilai v2 atau NULL,
--    topic = category v1 apa adanya (teks bebas, tahap 3b),
--    visibility = 'public', comments_enabled = 1,
--    reaction_count/comment_count dihitung dari supports/replies,
--    created_at detik). Posting anonim v1: DIPUTUSKAN (Amandemen Topik &
--    Anonim, 2026-12-05) — nama penulis ASLI tetap ditampilkan (bukan
--    dilewati, bukan anonim); tidak ada kolom anonymous di v2.
-- 3. Replies -> comments (parent_id NULL; balasan bertingkat v1 tidak ada).
-- 4. Supports -> reactions (type = 'suka').
-- 5. Follows -> follows (follower_id, following_id, created_at detik).
```

## Opsi password (hash PBKDF2 lama tidak bisa dikonversi)

`password_hash` v1 memakai PBKDF2 + salt terpisah — format ini tidak
bisa diubah menjadi argon2id tanpa password aslinya. **Keputusan tahap 1
(2026-12-05): dipakai Opsi A — upgrade transparan saat login pertama.**

- **Opsi A (DIPAKAI — diimplementasikan tahap 1): upgrade transparan.**
  Hash PBKDF2 lama disimpan di `users.password_hash` v2 dalam format
  gabungan satu kolom:
  `pbkdf2$100000$<salt-b64>$<hash-b64>`
  - `100000` = iterasi PBKDF2-SHA256 v1; `<salt-b64>`/`<hash-b64>` = base64
    STANDAR (dengan `+`, `/`, `=`) persis seperti kolom v1
    `members.password_salt` / `members.password_hash`.
  - SQL migrasi: `'pbkdf2$100000$' || password_salt || '$' || password_hash`
    (lihat langkah SQL di atas).
  - Saat login, `api/src/index.ts` mendeteksi prefix `pbkdf2$`,
    memverifikasi via modul TERPISAH `api/src/legacy.ts` (PBKDF2-SHA256
    100.000 iterasi via WebCrypto, perbandingan waktu-konstan), dan bila
    cocok LANGSUNG me-re-hash password ke argon2id dan mengganti
    `password_hash` — login berikutnya sudah memakai argon2id.
  - `legacy.ts` HANYA memverifikasi hash lama dan TIDAK PERNAH membuat
    hash PBKDF2 baru; password baru selalu argon2id (`auth.ts`).
    Modul ditandai jelas "HANYA untuk migrasi, hapus setelah migrasi
    selesai".
  - **Teruji lokal tahap 1 (2026-12-05):** pengguna dengan hash
    `pbkdf2$100000$…` berhasil login (password salah tetap 401 generik),
    dan `password_hash` di D1 berubah menjadi `$argon2id$v=19$m=194…`
    setelah login pertama; login kedua memakai jalur argon2id.
  - **Penghapusan:** setelah semua akun lama ter-upgrade (cek:
    `SELECT COUNT(*) FROM users WHERE password_hash LIKE 'pbkdf2$%';`
    → 0) atau setelah batas waktu migrasi yang diputuskan parent, hapus
    `api/src/legacy.ts` + cabang legacy di login; akun yang hash-nya
    masih `pbkdf2$…` saat itu wajib reset password / login Google.
- Opsi B (tidak dipakai): `password_hash = NULL` (Google-only) — akun
  lama wajib reset password / login Google. Ditolak karena khenchiz
  masih bisa login manual tanpa hambatan dengan Opsi A, dan satu-satunya
  anggota sudah menautkan Google sehingga login Google tetap jalan
  sebagai cadangan.

## Verifikasi setelah migrasi (wajib sebelum go-live)

1. `SELECT COUNT(*) FROM users;` → 1; `SELECT * FROM users;` → periksa
   semua kolom (email, username `khenchiz`, `google_id` terisi,
   `password_hash` diawali `pbkdf2$100000$` (bukan NULL — lihat "Opsi
   password"), `created_at` detik).
2. Login Google sebagai khenchiz di v2 (staging) → masuk sebagai admin,
   profil tampil benar.
3. Foto profil lama tampil (avatar_key + R2 sama).
4. `SELECT COUNT(*) FROM posts/comments/reactions/follows;` → 0.
5. Bandingkan hitungan dengan backup v1 — tidak ada baris hilang.
6. Baru setelah semua lolos: parent memutuskan cutover
   (ganti Pages project / domain ke v2).

## Rollback

Bila verifikasi gagal: **jangan perbaiki data v2 di tempat**. Hapus isi
`pikiran-v2-db` (atau buat ulang databasenya), perbaiki rencana, dan
ulangi dari backup v1. Data live `forum-curhat-db` TIDAK PERNAH ditulis
selama migrasi — bila ternyata tertulis, hentikan dan laporkan ke parent.
