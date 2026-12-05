-- Pikiran v2 — migrasi 0004 (tahap 3b, topik bebas).
-- Topik status diisi bebas oleh penulis (teks, maks 50 karakter, tanpa
-- daftar bawaan — Amandemen Topik & Anonim, 2026-12-05); NULL = tanpa topik.
-- Jalankan lokal:  npx wrangler d1 migrations apply pikiran-v2-db --local

ALTER TABLE posts ADD COLUMN topic TEXT;
CREATE INDEX idx_posts_topic ON posts (topic);
