-- Pikiran v2 — migrasi 0005 (tahap 8b, DM 1 lawan 1).
-- Amandemen DM (disetujui Hendra 2026-12-05): DM hanya bila kedua pihak
-- saling follow (dicek server di setiap pengiriman pesan), teks maks 2000
-- karakter, tanpa lampiran, blokir/bisukan berlaku, pesan bisa dilaporkan
-- (admin TIDAK membaca DM kecuali yang dilaporkan), notifikasi + badge
-- belum dibaca, rate limit 60 pesan/jam/akun.
--
-- SQLite/D1 tidak bisa mengubah CHECK sebuah tabel lewat ALTER, jadi
-- tabel `notifications` dan `reports` dibangun ulang (pola yang sama
-- seperti migrasi 0002): buat tabel baru -> salin semua baris ->
-- drop tabel lama -> rename -> buat ulang indeks. Data dipertahankan
-- baris demi baris oleh INSERT ... SELECT (bukan sekadar "data lokal
-- boleh hilang" — migrasi ini ditulis seolah data itu penting).
-- Jalankan lokal:  npx wrangler d1 migrations apply pikiran-v2-db --local

-- ---------------------------------------------------------------------------
-- conversations — satu baris per pasangan pengguna. user_a SELALU id yang
-- lebih kecil (perbandingan string) agar pasangan unik lewat UNIQUE
-- (user_a, user_b); CHECK menegakkannya di level DB. updated_at =
-- waktu pesan terakhir (untuk urutan daftar percakapan).
-- ---------------------------------------------------------------------------
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  user_a TEXT NOT NULL REFERENCES users (id),
  user_b TEXT NOT NULL REFERENCES users (id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX idx_conversations_user_a ON conversations (user_a);
CREATE INDEX idx_conversations_user_b ON conversations (user_b);
CREATE INDEX idx_conversations_updated_at ON conversations (updated_at);

-- ---------------------------------------------------------------------------
-- messages — pesan DM teks (maks 2000 karakter, ditegakkan server).
-- read_at NULL = belum dibaca penerima. deleted_at disiapkan untuk
-- soft delete (belum ada endpoint hapus di tahap 8b).
-- ---------------------------------------------------------------------------
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  sender_id TEXT NOT NULL REFERENCES users (id),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  deleted_at INTEGER
);
CREATE INDEX idx_messages_conversation_created ON messages (conversation_id, created_at);
CREATE INDEX idx_messages_conversation_unread ON messages (conversation_id, sender_id, read_at);

-- ---------------------------------------------------------------------------
-- notifications — bangun ulang: tambah tipe 'dm' ke CHECK + kolom baru
-- conversation_id (nullable; NULL untuk semua tipe lama dan baris lama).
-- Semua baris lama disalin utuh (conversation_id NULL untuk mereka).
-- ---------------------------------------------------------------------------
CREATE TABLE notifications_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  type TEXT NOT NULL CHECK (type IN ('follow', 'reaction', 'comment', 'reply', 'mention', 'dm')),
  actor_id TEXT REFERENCES users (id),
  post_id TEXT REFERENCES posts (id),
  comment_id TEXT REFERENCES comments (id),
  conversation_id TEXT REFERENCES conversations (id),
  read_at INTEGER,
  created_at INTEGER NOT NULL
);

INSERT INTO notifications_new
  (id, user_id, type, actor_id, post_id, comment_id, conversation_id, read_at, created_at)
SELECT
  id, user_id, type, actor_id, post_id, comment_id, NULL, read_at, created_at
FROM notifications;

DROP TABLE notifications;

ALTER TABLE notifications_new RENAME TO notifications;

CREATE INDEX idx_notifications_user_id ON notifications (user_id);
CREATE INDEX idx_notifications_user_created ON notifications (user_id, created_at);
CREATE INDEX idx_notifications_unread ON notifications (user_id, read_at);
CREATE INDEX idx_notifications_conversation_id ON notifications (conversation_id);

-- ---------------------------------------------------------------------------
-- reports — bangun ulang: tambah target_type 'message' ke CHECK (untuk
-- laporan pesan DM; isi pesan yang dilaporkan masuk antrean admin).
-- Semua baris lama disalin utuh; indeks dibuat ulang sama seperti semula.
-- ---------------------------------------------------------------------------
CREATE TABLE reports_new (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users (id),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user', 'message')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  handled_by TEXT REFERENCES users (id),
  created_at INTEGER NOT NULL
);

INSERT INTO reports_new
  (id, reporter_id, target_type, target_id, reason, note, status, handled_by, created_at)
SELECT
  id, reporter_id, target_type, target_id, reason, note, status, handled_by, created_at
FROM reports;

DROP TABLE reports;

ALTER TABLE reports_new RENAME TO reports;

CREATE INDEX idx_reports_status ON reports (status);
CREATE INDEX idx_reports_target ON reports (target_type, target_id);
CREATE INDEX idx_reports_created_at ON reports (created_at);
