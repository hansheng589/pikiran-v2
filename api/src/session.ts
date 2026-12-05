// Sesi & helper auth bersama — Pikiran v2.
//
// Dipindahkan dari index.ts (tahap 1) TANPA perubahan perilaku, agar route
// tahap 2+ (profil, status, ...) memakai getAuth / sesi yang sama persis.
// Perilaku yang dipertahankan:
// - Cookie `session`, HttpOnly; Secure; SameSite=Lax; Path=/.
// - Token acak disimpan sebagai SHA-256 di sessions.token_hash; TTL 30 hari.
// - Sliding: bila sisa masa berlaku < 7 hari, expires_at diperpanjang di DB
//   dan cookie diterbitkan ulang dengan Max-Age penuh (token sama).
// - Sesi kedaluwarsa / pengguna tidak aktif -> null (401 di route).
// - IP disimpan sebagai SHA-256, bukan IP mentah.
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Env } from "./env";
import { randomToken, sha256Hex } from "./auth";

export const SESSION_TTL_SEC = 30 * 24 * 60 * 60; // 30 hari
export const SESSION_SLIDING_THRESHOLD_SEC = 7 * 24 * 60 * 60; // perpanjang bila sisa < 7 hari

type Ctx = Context<{ Bindings: Env }>;

// ---------------------------------------------------------------------------
// Bentuk baris DB + respons member (ke diri sendiri)
// ---------------------------------------------------------------------------
export type UserRow = {
  id: string;
  email: string;
  google_id: string | null;
  password_hash: string | null;
  display_name: string;
  username: string;
  avatar_key: string | null;
  bio: string;
  role: string;
  status: string;
  name_changed_at: number | null;
  created_at: number;
  /** Tahap 9 — hapus akun: epoch detik permintaan hapus (masa tenggang 30 hari); NULL bila tidak dalam tenggang. */
  deleted_at: number | null;
};

/** Member untuk diri sendiri — SATU-SATUNYA bentuk yang boleh berisi email.
 *  Hanya dipakai di jalur milik sendiri (GET /api/auth/me, PATCH /api/me,
 *  loginResponse, cancel-deletion, export) — JANGAN dipakai untuk respons
 *  publik/orang lain (publik memakai publicUserJson di index.ts, tanpa
 *  email dan tanpa status/deletedAt).
 *  `status` + `deletedAt` (tahap 9, perbaikan B2): akun normal → status
 *  'active', deletedAt null; akun dalam masa tenggang penghapusan →
 *  status 'deleted', deletedAt = epoch detik permintaan hapus. */
export function memberJson(u: UserRow) {
  return {
    id: u.id,
    displayName: u.display_name,
    username: u.username,
    email: u.email,
    avatarKey: u.avatar_key ?? null,
    bio: u.bio ?? "",
    role: u.role,
    status: u.status,
    /** Epoch DETIK saat penghapusan akun diminta (masa tenggang 30 hari
     *  berjalan dari sini); null bila akun tidak dalam tenggang. */
    deletedAt: u.deleted_at ?? null,
    createdAt: u.created_at,
  };
}

// ---------------------------------------------------------------------------
// Cookie & IP
// ---------------------------------------------------------------------------
export function getCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

export function sessionCookie(token: string, maxAgeSec: number): string {
  return `session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
}

export function clearSessionCookie(): string {
  return `session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function clientIp(c: Ctx): string {
  const forwarded = c.req.header("X-Forwarded-For");
  const first = forwarded?.split(",")[0]?.trim();
  return c.req.header("CF-Connecting-IP") ?? first ?? "unknown";
}

// ---------------------------------------------------------------------------
// Sesi
// ---------------------------------------------------------------------------
export async function createSession(
  db: D1Database,
  userId: string,
  userAgent: string,
  ip: string,
): Promise<string> {
  const token = randomToken();
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      "INSERT INTO sessions (id, token_hash, user_id, user_agent, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      crypto.randomUUID(),
      await sha256Hex(token),
      userId,
      userAgent.slice(0, 300),
      await sha256Hex(ip),
      now,
      now + SESSION_TTL_SEC,
    )
    .run();
  return token;
}

/** Buat sesi + respons JSON member dengan cookie sesi terpasang. */
export async function loginResponse(c: Ctx, user: UserRow, status: ContentfulStatusCode = 200) {
  const token = await createSession(
    c.env.DB,
    user.id,
    c.req.header("User-Agent") ?? "",
    clientIp(c),
  );
  const res = c.json({ member: memberJson(user) }, status);
  res.headers.set("Set-Cookie", sessionCookie(token, SESSION_TTL_SEC));
  return res;
}

export type AuthResult = { user: UserRow; sessionId: string } | null;

/**
 * Ambil pengguna dari cookie sesi. Sesi kedaluwarsa / pengguna tidak aktif
 * -> null. Sliding: bila sisa masa berlaku < 7 hari, perpanjang expires_at
 * di DB + terbitkan ulang cookie dengan Max-Age penuh (token sama).
 */
export async function getAuth(c: Ctx): Promise<AuthResult> {
  const token = getCookie(c.req.header("Cookie"), "session");
  if (!token) return null;
  const now = Math.floor(Date.now() / 1000);
  const row = await c.env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at AS session_expires_at,
            u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(await sha256Hex(token), now)
    .first<UserRow & { session_id: string; session_expires_at: number }>();
  if (!row || row.status !== "active") return null;
  if (row.session_expires_at - now < SESSION_SLIDING_THRESHOLD_SEC) {
    await c.env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?")
      .bind(now + SESSION_TTL_SEC, row.session_id)
      .run();
    c.header("Set-Cookie", sessionCookie(token, SESSION_TTL_SEC));
  }
  return { user: row, sessionId: row.session_id };
}

export async function deleteSessionByToken(db: D1Database, token: string): Promise<void> {
  await db
    .prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await sha256Hex(token))
    .run();
}
