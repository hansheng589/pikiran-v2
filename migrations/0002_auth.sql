-- Pikiran v2 — migrasi 0002 (tahap 1, auth).
-- Dibutuhkan karena kontrak auth tahap 1 memakai pending_registrations
-- untuk dua jenis baris:
--   1. Pendaftaran manual: code_hash = SHA-256 kode 6 digit (NOT NULL).
--   2. Profil Google yang belum dilengkapi (POST /api/auth/google ->
--      POST /api/auth/complete-profile): TIDAK ADA kode verifikasi, jadi
--      code_hash = NULL, dan token profil disimpan sebagai SHA-256 di
--      kolom BARU token_hash (token aslinya tidak pernah disimpan).
-- SQLite/D1 tidak bisa mengubah NOT NULL sebuah kolom secara langsung,
-- jadi tabel dibangun ulang (salin isi -> drop -> rename). Data yang ada
-- (lokal tahap 0: kosong) dipertahankan oleh INSERT ... SELECT.
-- Jalankan lokal:  npx wrangler d1 migrations apply pikiran-v2-db --local

CREATE TABLE pending_registrations_new (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  payload TEXT NOT NULL,
  code_hash TEXT,
  token_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  resend_count INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

INSERT INTO pending_registrations_new
  (id, email, payload, code_hash, token_hash, attempts, resend_count, last_sent_at, expires_at)
SELECT
  id, email, payload, code_hash, NULL, attempts, resend_count, last_sent_at, expires_at
FROM pending_registrations;

DROP TABLE pending_registrations;

ALTER TABLE pending_registrations_new RENAME TO pending_registrations;

CREATE INDEX idx_pending_email ON pending_registrations (email);
CREATE INDEX idx_pending_expires_at ON pending_registrations (expires_at);
CREATE INDEX idx_pending_token_hash ON pending_registrations (token_hash);
