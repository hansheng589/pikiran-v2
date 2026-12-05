// Penghapusan permanen akun + semua datanya — Pikiran v2 (tahap 9).
// Satu implementasi dipakai dua pemanggil:
//   - DELETE /api/admin/users/:id (tahap 8, penghapusan langsung oleh admin)
//   - runCleanup() di cleanup.ts (tahap 9, akun yang masa tenggang 30
//     harinya sudah habis — dipicu cron scheduled() atau route manual
//     POST /api/cron/cleanup).
//
// Yang ikut terhapus (pola cascade tahap 8, dipertahankan persis): semua
// status (beserta komentar orang lain di status itu + reaksinya), semua
// komentar miliknya BESERTA BALASAN atas komentarnya (closure parent_id —
// tanpa ini DELETE gagal FOREIGN KEY), semua reaksi miliknya dan reaksi
// pada kontennya, sesi, token reset, follows, blocks, mutes, notifikasi
// (miliknya, darinya, dan yang menunjuk kontennya), percakapan DM yang
// melibatkannya (pesan + notifikasi 'dm' di dalamnya), serta laporan YANG
// IA BUAT. Laporan yang MENARGETKAN dia/kontennya tetap ada sebagai
// riwayat moderasi. Foto profil di R2 dihapus setelah baris DB terhapus;
// kegagalan R2 tidak membatalkan penghapusan akun.
// SELURUH penghapusan DB jalan dalam satu db.batch() (satu transaksi D1).
// Counter comment_count/reaction_count status orang lain dikoreksi
// sejumlah komentar/reaksi hidup yang ikut terhapus.

import type { Env } from "./env";

/** Masa tenggang penghapusan akun: 30 hari (blueprint §9/§13). */
export const ACCOUNT_DELETION_GRACE_SEC = 30 * 24 * 60 * 60;

export interface UserPurgeResult {
  avatarKey: string | null;
  avatarDeleted: boolean;
}

type DoomedComment = { id: string; post_id: string; deleted_at: number | null };

async function buildUserPurgeStatements(
  db: D1Database,
  targetId: string,
): Promise<{ stmts: D1PreparedStatement[]; avatarKey: string | null }> {
  const target = await db
    .prepare("SELECT avatar_key FROM users WHERE id = ?")
    .bind(targetId)
    .first<{ avatar_key: string | null }>();
  const avatarKey = target?.avatar_key ?? null;

  const postRows = await db
    .prepare("SELECT id FROM posts WHERE user_id = ?")
    .bind(targetId)
    .all<{ id: string }>();
  const postIds = (postRows.results ?? []).map((r) => r.id);
  const postIdSet = new Set(postIds);
  const inList = (ids: string[]) => ids.map(() => "?").join(",");

  // Komentar yang ikut terhapus: komentar milik target + semua komentar di
  // status target (siapa pun penulisnya). Balasan atas komentar-komentar
  // itu ikut terhapus agar tidak yatim — parent_id menunjuk comments(id)
  // tanpa ON DELETE CASCADE, jadi menghapus induk sebelum balasannya
  // gagal FOREIGN KEY. Tutup (closure) dihitung di sini: tiap putaran
  // mengambil anak dari frontier sebelumnya sampai habis. Kedalaman
  // dicatat supaya penghapusan bisa jalan dari yang terdalam ke yang
  // terluar — satu pernyataan DELETE tidak boleh menghapus induk dan anak
  // sekaligus (FK dicek per baris di dalam pernyataan).
  const doomed = new Map<string, DoomedComment>();
  const byDepth: string[][] = [[]];
  const baseRows = await db
    .prepare(
      "SELECT id, post_id, deleted_at FROM comments WHERE user_id = ? OR post_id IN (SELECT id FROM posts WHERE user_id = ?)",
    )
    .bind(targetId, targetId)
    .all<DoomedComment>();
  for (const r of baseRows.results ?? []) {
    if (!doomed.has(r.id)) {
      doomed.set(r.id, r);
      byDepth[0].push(r.id);
    }
  }
  let frontier = byDepth[0];
  while (frontier.length > 0) {
    const childRows = await db
      .prepare(`SELECT id, post_id, deleted_at FROM comments WHERE parent_id IN (${inList(frontier)})`)
      .bind(...frontier)
      .all<DoomedComment>();
    const next: string[] = [];
    for (const r of childRows.results ?? []) {
      if (!doomed.has(r.id)) {
        doomed.set(r.id, r);
        next.push(r.id);
      }
    }
    if (next.length === 0) break;
    byDepth.push(next);
    frontier = next;
  }
  const commentIds = [...doomed.keys()];

  // Koreksi counter di status ORANG LAIN: setiap komentar HIDUP yang ikut
  // terhapus (milik target maupun balasan orang lain atas komentarnya)
  // pernah menaikkan comment_count status itu saat dibuat, jadi counter
  // harus dikurangi sejumlah itu. Komentar soft-delete TIDAK dihitung —
  // counter-nya sudah dikurangi saat soft-delete (DELETE /api/comments/:id).
  const foreignCommentCounts = new Map<string, number>();
  for (const r of doomed.values()) {
    if (r.deleted_at === null && !postIdSet.has(r.post_id)) {
      foreignCommentCounts.set(r.post_id, (foreignCommentCounts.get(r.post_id) ?? 0) + 1);
    }
  }
  const foreignReactionCounts = await db
    .prepare(
      "SELECT target_id, COUNT(*) AS n FROM reactions WHERE user_id = ? AND target_type = 'post' AND target_id NOT IN (SELECT id FROM posts WHERE user_id = ?) GROUP BY target_id",
    )
    .bind(targetId, targetId)
    .all<{ target_id: string; n: number }>();

  // Tahap 8b — DM: percakapan yang melibatkan target (pesan + notifikasi
  // 'dm' di dalamnya ikut terhapus; laporan atas pesan tetap ada sebagai
  // riwayat, seperti laporan atas status/komentar yang dihapus).
  const dmConvRows = await db
    .prepare("SELECT id FROM conversations WHERE user_a = ? OR user_b = ?")
    .bind(targetId, targetId)
    .all<{ id: string }>();
  const dmConvIds = (dmConvRows.results ?? []).map((r) => r.id);

  // Urutan di dalam batch tetap penting karena FK dicek per pernyataan:
  // reaksi/notifikasi yang menunjuk komentar dulu, lalu komentar dari
  // kedalaman terdalam, lalu status, lalu baris-baris yang merujuk users,
  // lalu users itu sendiri.
  const stmts: D1PreparedStatement[] = [];
  for (const [postId, n] of foreignCommentCounts) {
    stmts.push(
      db
        .prepare("UPDATE posts SET comment_count = MAX(0, comment_count - ?) WHERE id = ?")
        .bind(n, postId),
    );
  }
  for (const r of foreignReactionCounts.results ?? []) {
    stmts.push(
      db
        .prepare("UPDATE posts SET reaction_count = MAX(0, reaction_count - ?) WHERE id = ?")
        .bind(r.n, r.target_id),
    );
  }
  // Reaksi: milik target + pada status/komentar target.
  stmts.push(db.prepare("DELETE FROM reactions WHERE user_id = ?").bind(targetId));
  if (postIds.length > 0) {
    stmts.push(
      db
        .prepare(`DELETE FROM reactions WHERE target_type = 'post' AND target_id IN (${inList(postIds)})`)
        .bind(...postIds),
    );
  }
  if (commentIds.length > 0) {
    stmts.push(
      db
        .prepare(`DELETE FROM reactions WHERE target_type = 'comment' AND target_id IN (${inList(commentIds)})`)
        .bind(...commentIds),
    );
  }
  // Notifikasi: milik target, dari target, atau menunjuk konten target.
  stmts.push(
    db.prepare("DELETE FROM notifications WHERE user_id = ? OR actor_id = ?").bind(targetId, targetId),
  );
  if (postIds.length > 0) {
    stmts.push(
      db.prepare(`DELETE FROM notifications WHERE post_id IN (${inList(postIds)})`).bind(...postIds),
    );
  }
  if (commentIds.length > 0) {
    stmts.push(
      db.prepare(`DELETE FROM notifications WHERE comment_id IN (${inList(commentIds)})`).bind(...commentIds),
    );
  }
  // Komentar — dari kedalaman terdalam ke terluar (balasan dulu, induk
  // belakangan), supaya FK parent_id tidak pernah gagal.
  for (let d = byDepth.length - 1; d >= 0; d--) {
    const ids = byDepth[d];
    if (ids.length === 0) continue;
    stmts.push(db.prepare(`DELETE FROM comments WHERE id IN (${inList(ids)})`).bind(...ids));
  }
  // Status target, lalu relasi sosial + laporan yang ia buat + sesi +
  // token reset, lalu akunnya sendiri.
  stmts.push(db.prepare("DELETE FROM posts WHERE user_id = ?").bind(targetId));
  stmts.push(
    db.prepare("DELETE FROM follows WHERE follower_id = ? OR following_id = ?").bind(targetId, targetId),
  );
  stmts.push(
    db.prepare("DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?").bind(targetId, targetId),
  );
  stmts.push(
    db.prepare("DELETE FROM mutes WHERE muter_id = ? OR muted_id = ?").bind(targetId, targetId),
  );
  // DM (tahap 8b): pesan + notifikasi 'dm' + percakapannya.
  if (dmConvIds.length > 0) {
    const dmList = dmConvIds.map(() => "?").join(",");
    stmts.push(
      db
        .prepare(`DELETE FROM messages WHERE conversation_id IN (${dmList})`)
        .bind(...dmConvIds),
    );
    stmts.push(
      db
        .prepare(`DELETE FROM notifications WHERE conversation_id IN (${dmList})`)
        .bind(...dmConvIds),
    );
    stmts.push(
      db.prepare(`DELETE FROM conversations WHERE id IN (${dmList})`).bind(...dmConvIds),
    );
  }
  stmts.push(db.prepare("DELETE FROM reports WHERE reporter_id = ?").bind(targetId));
  stmts.push(db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId));
  stmts.push(db.prepare("DELETE FROM password_resets WHERE user_id = ?").bind(targetId));
  stmts.push(db.prepare("DELETE FROM users WHERE id = ?").bind(targetId));
  return { stmts, avatarKey };
}

/**
 * Hapus permanen satu akun + semua datanya (lihat kepala file).
 * `extraStatements` (mis. baris moderation_log pemanggil admin) ikut
 * dijalankan dalam batch yang sama. Foto profil di R2 dihapus setelah
 * batch DB berhasil; kegagalan R2 tidak membatalkan penghapusan akun.
 * Mengembalikan avatarKey + apakah file R2 berhasil dihapus.
 */
export async function purgeUserAccount(
  db: D1Database,
  avatars: Env["AVATARS"],
  targetId: string,
  extraStatements: D1PreparedStatement[] = [],
): Promise<UserPurgeResult> {
  const { stmts, avatarKey } = await buildUserPurgeStatements(db, targetId);
  await db.batch([...stmts, ...extraStatements]);
  let avatarDeleted = false;
  if (avatarKey) {
    try {
      await avatars.delete(avatarKey);
      avatarDeleted = true;
    } catch {
      // Abaikan: akun tetap terhapus; foto yatim tidak bisa diakses
      // tanpa key (GET /api/avatars/:key butuh key persisnya).
    }
  }
  return { avatarKey, avatarDeleted };
}
