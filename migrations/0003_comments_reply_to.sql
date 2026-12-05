-- Pikiran v2 — migrasi 0003 (tahap 5, komentar).
-- Balasan atas balasan disimpan DATAR (parent_id = komentar tingkat atas),
-- tetapi penulis komentar yang dibalas langsung harus tetap diketahui agar
-- respons bisa mengisi `replyTo: { username, displayName }` (blueprint §3.6:
-- "balasan atas balasan ditampilkan datar dengan penyebutan @username").
-- Karena nama tampilan/username bisa berubah, yang disimpan adalah id
-- pengguna yang dibalas langsung; nama di-resolve saat baca dari tabel users.
-- NULL = komentar tingkat atas, atau balasan langsung atas komentar tingkat
-- atas (replyTo-nya adalah penulis komentar induk itu sendiri, diambil dari
-- parent_id — tidak perlu kolom ini).
-- Jalankan lokal:  npx wrangler d1 migrations apply pikiran-v2-db --local

ALTER TABLE comments ADD COLUMN reply_to_user_id TEXT REFERENCES users (id);
CREATE INDEX idx_comments_reply_to_user_id ON comments (reply_to_user_id);
