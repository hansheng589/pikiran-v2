// Verifikasi Turnstile server — Pikiran v2 (tahap 8).
//
// Dipakai register, login, forgot, dan POST /api/reports (field body
// opsional `turnstileToken`). Aturan (PLAN.md §5, kontrak tahap 8):
// - Bila `TURNSTILE_SECRET` kosong -> verifikasi DILEWATI sepenuhnya
//   (return true). Ini keadaan bawaan: belum ada site key, Turnstile
//   nonaktif sampai secret diisi (langkah deploy — lihat README.md).
// - Bila secret terisi dan token hilang / tidak valid / verifikasi
//   gagal -> false, dan route mengembalikan 400.
// Token TIDAK PERNAH disimpan atau dicatat.

import type { Env } from "./env";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** True bila verifikasi lolos ATAU dilewati (secret kosong). */
export async function verifyTurnstile(env: Env, token: unknown): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET;
  if (!secret) return true; // Turnstile nonaktif sampai secret diisi.
  if (typeof token !== "string" || token.length === 0) return false;
  try {
    // Timeout 5 detik: bila endpoint siteverify lambat/tidak terjangkau,
    // gagal TERTUTUP (false) daripada menggantung request.
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
