-- Pikiran v2 — skema D1 lengkap (blueprint §5, PLAN.md §2)
-- Satu migrasi awal. Semua id UUID (crypto.randomUUID()).
-- Semua waktu UTC epoch DETIK (v1 memakai milidetik — v2 memakai detik).
-- Indeks dibuat pada kolom yang dicetak tebal di blueprint.
-- Jalankan lokal:  npx wrangler d1 migrations apply pikiran-v2-db --local

-- ---------------------------------------------------------------------------
-- users
-- password_hash: NULL bila akun Google-only; bila ada, format string
--   hash-wasm argon2id ($argon2id$v=19$m=...,t=...,p=...$...). BUKAN PBKDF2.
-- name_changed_at: epoch detik perubahan nama terakhir (batas 1x/30 hari).
-- TIDAK ADA kolom whatsapp (Amandemen Pendaftaran & Reset Password).
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  google_id TEXT UNIQUE,
  password_hash TEXT,
  display_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  avatar_key TEXT,
  bio TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  name_changed_at INTEGER,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX idx_users_created_at ON users (created_at);

-- ---------------------------------------------------------------------------
-- pending_registrations — pendaftaran manual yang belum diverifikasi.
-- payload JSON: { display_name, username, password_hash }.
-- code_hash: SHA-256 dari kode 6 digit (bukan kode aslinya).
-- Kedaluwarsa 10 menit; salah 5x = kunci, mulai ulang; resend maks 3x.
-- ---------------------------------------------------------------------------
CREATE TABLE pending_registrations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  payload TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  resend_count INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_pending_email ON pending_registrations (email);
CREATE INDEX idx_pending_expires_at ON pending_registrations (expires_at);

-- ---------------------------------------------------------------------------
-- sessions — token acak disimpan sebagai SHA-256 (token_hash), TTL 30 hari.
-- ---------------------------------------------------------------------------
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users (id),
  user_agent TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_token_hash ON sessions (token_hash);
CREATE INDEX idx_sessions_user_id ON sessions (user_id);
CREATE INDEX idx_sessions_expires_at ON sessions (expires_at);

-- ---------------------------------------------------------------------------
-- password_resets — token sekali pakai, berlaku 15 menit.
-- ---------------------------------------------------------------------------
CREATE TABLE password_resets (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users (id),
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX idx_resets_token_hash ON password_resets (token_hash);
CREATE INDEX idx_resets_user_id ON password_resets (user_id);

-- ---------------------------------------------------------------------------
-- posts — status teks (maks 2000 karakter). TANPA lampiran; server wajib
-- menolak multipart/form-data atau field file apa pun di POST /api/posts.
-- feeling: 8 nilai blueprint §3.4 (nullable). visibility: public/followers.
-- Counter reaction_count & comment_count adalah KOLOM COUNTER yang
-- diperbarui secara transaksional saat aksi reaksi/komentar terjadi
-- (bukan dihitung ulang tiap query), agar feed tetap cepat. Nilai counter
-- TIDAK mencakup komentar/reaksi yang sudah soft-delete.
-- ---------------------------------------------------------------------------
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  content TEXT NOT NULL,
  feeling TEXT CHECK (feeling IN ('Senang', 'Sedih', 'Lega', 'Cemas', 'Marah', 'Lelah', 'Bersyukur', 'Bingung')),
  content_warning INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'followers')),
  comments_enabled INTEGER NOT NULL DEFAULT 1,
  reaction_count INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER
);
CREATE INDEX idx_posts_user_id ON posts (user_id);
CREATE INDEX idx_posts_created_at ON posts (created_at);
CREATE INDEX idx_posts_visibility_created_at ON posts (visibility, created_at);
CREATE INDEX idx_posts_user_created_at ON posts (user_id, created_at);

-- ---------------------------------------------------------------------------
-- comments — maks 1000 karakter, balasan 1 level (parent_id nullable;
-- balasan atas balasan ditampilkan datar dengan @username — tahap 5).
-- ---------------------------------------------------------------------------
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts (id),
  user_id TEXT NOT NULL REFERENCES users (id),
  parent_id TEXT REFERENCES comments (id),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  deleted_at INTEGER
);
CREATE INDEX idx_comments_post_id ON comments (post_id);
CREATE INDEX idx_comments_parent_id ON comments (parent_id);
CREATE INDEX idx_comments_user_id ON comments (user_id);

-- ---------------------------------------------------------------------------
-- reactions — satu reaksi per pengguna per target (unik user+target).
-- type: Suka, Peluk, Semangat, Aku juga.
-- ---------------------------------------------------------------------------
CREATE TABLE reactions (
  user_id TEXT NOT NULL REFERENCES users (id),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('suka', 'peluk', 'semangat', 'aku-juga')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, target_type, target_id)
);
CREATE INDEX idx_reactions_target ON reactions (target_type, target_id);
CREATE INDEX idx_reactions_user_id ON reactions (user_id);

-- ---------------------------------------------------------------------------
-- follows — follow langsung tanpa persetujuan.
-- ---------------------------------------------------------------------------
CREATE TABLE follows (
  follower_id TEXT NOT NULL REFERENCES users (id),
  following_id TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (follower_id, following_id)
);
CREATE INDEX idx_follows_follower ON follows (follower_id);
CREATE INDEX idx_follows_following ON follows (following_id);

-- ---------------------------------------------------------------------------
-- blocks / mutes
-- blocks: yang diblokir tidak bisa melihat/mengikuti/mengomentari pemblokir.
-- mutes: konten disembunyikan dari feed tanpa memberi tahu.
-- ---------------------------------------------------------------------------
CREATE TABLE blocks (
  blocker_id TEXT NOT NULL REFERENCES users (id),
  blocked_id TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX idx_blocks_blocker ON blocks (blocker_id);
CREATE INDEX idx_blocks_blocked ON blocks (blocked_id);

CREATE TABLE mutes (
  muter_id TEXT NOT NULL REFERENCES users (id),
  muted_id TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (muter_id, muted_id)
);
CREATE INDEX idx_mutes_muter ON mutes (muter_id);

-- ---------------------------------------------------------------------------
-- notifications — jenis: follow, reaction, comment, reply, mention.
-- Dibaca via read_at (NULL = belum dibaca). Polling 30–60 detik (tahap 7).
-- ---------------------------------------------------------------------------
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  type TEXT NOT NULL CHECK (type IN ('follow', 'reaction', 'comment', 'reply', 'mention')),
  actor_id TEXT REFERENCES users (id),
  post_id TEXT REFERENCES posts (id),
  comment_id TEXT REFERENCES comments (id),
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_notifications_user_id ON notifications (user_id);
CREATE INDEX idx_notifications_user_created ON notifications (user_id, created_at);
CREATE INDEX idx_notifications_unread ON notifications (user_id, read_at);

-- ---------------------------------------------------------------------------
-- reports — laporan atas status/komentar/profil.
-- reason: spam, pelecehan, ujaran-kebencian, akun-palsu, konten-dewasa,
--   ancaman, menyakiti-diri, lainnya (+ reason sistem 'krisis'/'filter').
-- status: open/resolved/dismissed.
-- ---------------------------------------------------------------------------
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users (id),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  handled_by TEXT REFERENCES users (id),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_reports_status ON reports (status);
CREATE INDEX idx_reports_target ON reports (target_type, target_id);
CREATE INDEX idx_reports_created_at ON reports (created_at);

-- ---------------------------------------------------------------------------
-- moderation_log — jejak tindakan admin (hapus, peringatkan, tangguhkan).
-- ---------------------------------------------------------------------------
CREATE TABLE moderation_log (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES users (id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_modlog_admin_id ON moderation_log (admin_id);
CREATE INDEX idx_modlog_created_at ON moderation_log (created_at);
CREATE INDEX idx_modlog_target ON moderation_log (target_type, target_id);

-- ---------------------------------------------------------------------------
-- rate_limits — dipakai bila rate limit berbasis D1; default tahap awal
-- in-memory per isolate (lihat auth.ts rateLimit), cukup untuk tahap awal.
-- ---------------------------------------------------------------------------
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);
