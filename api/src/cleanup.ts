// Tugas pembersihan terjadwal — Pikiran v2 (PLAN.md §3.3, tahap 9 lengkap).
// Tahap 0: implementasi sederhana dengan query D1 langsung —
//   1. hapus pending_registrations yang kedaluwarsa (>10 menit),
//   2. hapus permanen status soft-delete yang sudah >30 hari,
//   3. hapus permanen komentar soft-delete yang sudah >30 hari.
// Tahap 9: ditambah
//   4. hapus PERMANEN akun dalam masa tenggang 30 hari yang sudah habis
//      (users.status = 'deleted' DAN deleted_at < 30 hari lalu) beserta
//      SEMUA datanya + foto profil di R2 — cascade yang sama persis
//      dengan DELETE /api/admin/users/:id (lihat purge-user.ts).
//      Akun 'deleted' TANPA deleted_at tidak pernah dihapus di sini
//      (tidak diketahui kapan tenggangnya mulai — tidak boleh menebak).
// Kedaluwarsa JUGA selalu dicek malas (lazy) pada verify/resend, jadi sistem
// benar meski cron belum aktif. Dipanggil scheduled() di pages-entry.ts
// (cron tiap 30 menit) dan route manual POST /api/cron/cleanup.

import type { Env } from "./env";
import { nowSeconds } from "./env";
import { ACCOUNT_DELETION_GRACE_SEC, purgeUserAccount } from "./purge-user";

export interface CleanupResult {
  pendingExpiredDeleted: number;
  postsPurged: number;
  commentsPurged: number;
  /** Akun dalam masa tenggang yang sudah habis dan dihapus permanen. */
  accountsPurged: number;
  /** Foto profil R2 yang berhasil dihapus dari akun-akun itu. */
  avatarsDeleted: number;
}

export async function runCleanup(env: Env): Promise<CleanupResult> {
  const now = nowSeconds();
  const thirtyDaysAgo = now - ACCOUNT_DELETION_GRACE_SEC;
  const db = env.DB;

  // 4. Akun dalam masa tenggang yang sudah habis — hapus permanen DULU
  // (supaya status/komentarnya tidak ikut terhitung di langkah 2–3).
  // Satu akun per satu batch (purgeUserAccount) supaya kegagalan pada
  // satu akun tidak membatalkan penghapusan akun lain.
  const expired = await db
    .prepare(
      "SELECT id FROM users WHERE status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at < ?",
    )
    .bind(thirtyDaysAgo)
    .all<{ id: string }>();
  let accountsPurged = 0;
  let avatarsDeleted = 0;
  for (const row of expired.results ?? []) {
    try {
      const res = await purgeUserAccount(db, env.AVATARS, row.id);
      accountsPurged++;
      if (res.avatarDeleted) avatarsDeleted++;
    } catch (e) {
      // Satu akun gagal jangan menggagalkan seluruh cron; catat dan lanjut.
      console.error("cleanup: gagal menghapus permanen akun", row.id, e);
    }
  }

  const pending = await db
    .prepare("DELETE FROM pending_registrations WHERE expires_at < ?")
    .bind(now)
    .run();
  const posts = await db
    .prepare("DELETE FROM posts WHERE deleted_at IS NOT NULL AND deleted_at < ?")
    .bind(thirtyDaysAgo)
    .run();
  const comments = await db
    .prepare("DELETE FROM comments WHERE deleted_at IS NOT NULL AND deleted_at < ?")
    .bind(thirtyDaysAgo)
    .run();

  return {
    pendingExpiredDeleted: pending.meta.changes ?? 0,
    postsPurged: posts.meta.changes ?? 0,
    commentsPurged: comments.meta.changes ?? 0,
    accountsPurged,
    avatarsDeleted,
  };
}
