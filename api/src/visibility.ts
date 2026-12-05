// Aturan visibilitas bersama — Pikiran v2 (tahap 3, dipakai tahap 4+ juga).
//
// Satu sumber kebenaran untuk "siapa boleh melihat apa":
// - Blokir dua arah: bila A memblokir B ATAU B memblokir A, keduanya
//   saling tidak terlihat (profil/status -> 404, seolah tidak ada).
// - Follow: langsung tanpa persetujuan (blueprint §1).
// - Status `followers`: hanya pemilik + pengikutnya. Status `public`:
//   siapa pun (termasuk anonim), kecuali yang diblokir.
// - Status soft-delete (deleted_at terisi) tidak bisa dilihat siapa pun,
//   termasuk pemiliknya.
//
// Semua fungsi di sini hanya membaca DB (tidak menulis) dan mengembalikan
// boolean, supaya route/feed/komentar/reaksi bisa memakai logika yang sama.

export async function isBlocked(db: D1Database, a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const row = await db
    .prepare(
      "SELECT 1 AS x FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1",
    )
    .bind(a, b, b, a)
    .first<{ x: number }>();
  return !!row;
}

/**
 * Satu arah: apakah `target` memblokir `viewer` (target -> viewer)?
 * Dipakai profil publik + daftar status/pengikut: yang DIBLOKIR tetap
 * mendapat 404 (seolah target tidak ada), sedangkan PEMBLOKIR mendapat
 * 200 + `viewerBlocked: true` supaya ia bisa membatalkan blokir lewat UI
 * setelah refresh (perbaikan B2 tahap 8 — cek dua arah `isBlocked` di
 * sini membuat flag itu tak pernah bisa true).
 */
export async function isBlockedBy(
  db: D1Database,
  viewerId: string,
  targetId: string,
): Promise<boolean> {
  if (viewerId === targetId) return false;
  const row = await db
    .prepare("SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ? LIMIT 1")
    .bind(targetId, viewerId)
    .first<{ x: number }>();
  return !!row;
}

export async function isFollowing(
  db: D1Database,
  followerId: string,
  followingId: string,
): Promise<boolean> {
  if (followerId === followingId) return false;
  const row = await db
    .prepare("SELECT 1 AS x FROM follows WHERE follower_id = ? AND following_id = ? LIMIT 1")
    .bind(followerId, followingId)
    .first<{ x: number }>();
  return !!row;
}

export type PostVisibilityRow = {
  user_id: string;
  visibility: string;
  deleted_at: number | null;
  /**
   * Status penulis (diisi fetchPost via POST_SELECT). Bila ada dan bukan
   * 'active', status tak bisa dilihat siapa pun (tahap 8: penulis
   * suspended/deleted hilang dari feed/profil/detail/komentar/reaksi).
   */
  author_status?: string | null;
};

/**
 * Apakah viewer (id pengguna, atau null bila anonim) boleh melihat sebuah
 * status? Pemilik selalu boleh (kecuali status sudah soft-delete).
 * Urutan cek penting: hapus dulu, lalu blokir, lalu visibilitas.
 */
export async function canViewPost(
  db: D1Database,
  viewerId: string | null,
  post: PostVisibilityRow,
): Promise<boolean> {
  if (post.deleted_at !== null && post.deleted_at !== undefined) return false;
  // Tahap 8: penulis suspended/deleted -> statusnya tak terlihat siapa pun
  // (termasuk anonim; pemiliknya sendiri pun tidak bisa login, jadi
  // getAuth sudah mengembalikan null untuknya).
  if (
    post.author_status !== undefined &&
    post.author_status !== null &&
    post.author_status !== "active"
  ) {
    return false;
  }
  if (viewerId !== null && viewerId === post.user_id) return true;
  if (viewerId !== null && (await isBlocked(db, viewerId, post.user_id))) return false;
  if (post.visibility === "public") return true;
  if (post.visibility === "followers") {
    if (viewerId === null) return false;
    return isFollowing(db, viewerId, post.user_id);
  }
  return false;
}
