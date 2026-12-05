// Verifikasi hash password LAMA v1 (PBKDF2) — HANYA untuk migrasi.
//
// ⚠️ MODUL INI HANYA UNTUK MIGRASI, HAPUS SETELAH MIGRASI SELESAI.
// - Modul ini HANYA MEMVERIFIKASI hash lama. Ia TIDAK PERNAH membuat
//   hash PBKDF2 baru — password baru selalu di-hash argon2id (auth.ts).
// - Dipakai saat login pertama akun yang dimigrasi dari v1: bila password
//   cocok dengan hash PBKDF2 lama, login berhasil lalu password LANGSUNG
//   di-re-hash argon2id dan password_hash diganti (upgrade transparan).
// - Setelah semua akun lama ter-upgrade (atau setelah batas waktu migrasi
//   yang diputuskan parent), hapus file ini + cabang legacy di login dan
//   hapus baris `pbkdf2$...` yang tersisa (akun itu wajib reset password).
//
// Format penyimpanan hash lama dalam SATU kolom `users.password_hash` v2:
//   pbkdf2$100000$<salt-b64>$<hash-b64>
// - `100000` = iterasi PBKDF2-SHA256 v1; `salt-b64`/`hash-b64` = base64
//   STANDAR (dengan `+`, `/`, `=`) persis seperti kolom v1
//   `members.password_salt` / `members.password_hash`.
// - SQL migrasi: `'pbkdf2$100000$' || password_salt || '$' || password_hash`
//   (lihat MIGRATION.md).
// - Hash argon2id v2 selalu diawali `$argon2id$`, jadi kedua format tidak
//   mungkin tertukar; prefix yang tidak dikenal ditolak (return false).

import { timingSafeEqual } from "./auth";

const enc = new TextEncoder();

export const LEGACY_HASH_PREFIX = "pbkdf2$";
export const LEGACY_PBKDF2_ITERATIONS = 100000;

/** True bila nilai password_hash adalah hash lama v1 (bukan argon2id). */
export function isLegacyHash(stored: string | null | undefined): boolean {
  return typeof stored === "string" && stored.startsWith(LEGACY_HASH_PREFIX);
}

function b64decode(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function b64encode(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

/**
 * Verifikasi password terhadap hash lama v1.
 * Format: `pbkdf2$100000$<salt-b64>$<hash-b64>` (PBKDF2-SHA256, 100.000
 * iterasi, output 32 byte — sama persis dengan auth.ts v1).
 * Return false untuk format apa pun yang tidak cocok (termasuk argon2id).
 */
export async function verifyLegacyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  try {
    const parts = stored.split("$");
    // ["pbkdf2", "100000", saltB64, hashB64]
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations !== LEGACY_PBKDF2_ITERATIONS) return false;
    const salt = b64decode(parts[2]);
    const expectedHash = parts[3];
    if (salt.length !== 16 || !expectedHash) return false;
    const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
      "deriveBits",
    ]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
      key,
      256,
    );
    const actual = b64encode(new Uint8Array(bits));
    return timingSafeEqual(actual, expectedHash);
  } catch {
    return false;
  }
}
