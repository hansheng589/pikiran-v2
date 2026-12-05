// Aplikasi Hono — Pikiran v2.
// Tahap 1: auth lengkap (PLAN.md §6, kontrak API tahap 1).
// Tahap 2: profil + avatar (GET /api/users/:username, PATCH /api/me,
//   POST /api/me/avatar, GET /api/avatars/:key, GET /api/users/:id/posts).
// Tahap 3: status (POST/GET/PATCH/DELETE /api/posts/:id).
// Helper sesi (getAuth dkk.) tinggal di session.ts; aturan visibilitas
// di visibility.ts; deteksi krisis di crisis.ts.
//   POST /api/auth/register, /verify, /resend, /login, /logout,
//        /logout-all, /forgot, /reset, /google, /complete-profile
//   GET  /api/auth/me, /api/auth/sessions
//   DELETE /api/auth/sessions/:id
// Plus tahap 0: GET /api/config, /api/health (dipertahankan).
// Tahap 4: follow, feed, jelajah, pencarian (di bawah).
// Tahap 5: komentar & balasan 1 level (GET/POST /api/posts/:id/comments,
//   PATCH/DELETE /api/comments/:id).
// Tahap 6: reaksi (PUT/DELETE/GET /api/reactions, GET /api/reactions/users).
// Tahap 7: notifikasi (GET /api/notifications, POST /api/notifications/read).
// Baris notifikasi untuk follow/komentar/balasan/sebutan/reaksi dibuat di
// tahap 4–6 via insertNotification (atomik + dedupe); di sini hanya baca +
// tandai dibaca. UI /notifikasi dikerjakan agen frontend paralel.
// Tahap 8: blokir/bisukan, laporan, panel admin (moderation_log),
//   antrean prioritas krisis, filter kata kasar/SARA (profanity.ts),
//   Turnstile opsional (turnstile.ts), penegakan akun suspended.
// Tahap 8b: DM 1 lawan 1 (migrasi 0005_dm.sql; /api/dm/*; notifikasi
//   type='dm' + conversation_id; laporan pesan masuk antrean admin).
//
// Privasi: respons member ke diri sendiri BOLEH berisi email; respons
// publik TIDAK PERNAH berisi email (route publik wajib memakai
// bentuk publik, bukan memberJson dari session.ts).
// Anti-enumerasi: login/forgot/reset memakai pesan generik.
// Sesi: cookie HttpOnly; Secure; SameSite=Lax; token acak disimpan
// sebagai SHA-256 di sessions.token_hash; TTL 30 hari, sliding (diperpanjang
// bila sisa < 7 hari). IP disimpan sebagai SHA-256, bukan IP mentah.
import { Hono } from "hono";
import type { Env } from "./env";
import { nowSeconds } from "./env";
import {
  hashPassword,
  rateLimit,
  randomToken,
  sha256Hex,
  timingSafeEqual,
  verifyGoogleIdToken,
  verifyPassword,
} from "./auth";
import { isLegacyHash, verifyLegacyPassword } from "./legacy";
import { generateVerificationCode, sendVerificationCode } from "./email";
import {
  FEELINGS,
  containsUrl,
  normalizeUsername,
  validateBio,
  validateCommentContent,
  validateDisplayName,
  validateEmail,
  validatePostContent,
  validateTopic,
  validateUsername,
} from "./validate";
import {
  clearSessionCookie,
  clientIp,
  createSession,
  deleteSessionByToken,
  getAuth,
  getCookie,
  loginResponse,
  memberJson,
  sessionCookie,
  SESSION_TTL_SEC,
  type UserRow,
} from "./session";
import { runCleanup } from "./cleanup";
import { ACCOUNT_DELETION_GRACE_SEC, purgeUserAccount } from "./purge-user";
import { canViewPost, isBlocked, isBlockedBy, isFollowing } from "./visibility";
import { detectCrisis } from "./crisis";
import { detectProfanity } from "./profanity";
import { verifyTurnstile } from "./turnstile";
import type { Context } from "hono";
import {
  MAX_AVATAR_BYTES,
  detectImageType,
  validateAvatar,
  type ValidatedAvatar,
} from "./avatar";

const app = new Hono<{ Bindings: Env }>();

function err(message: string, status = 400) {
  return { error: message, status };
}

// ---------------------------------------------------------------------------
// Konstanta auth (tahap 1 — dipertahankan; konstanta SESI pindah ke session.ts)
// ---------------------------------------------------------------------------
const VERIFY_TTL_SEC = 600; // kode verifikasi: 10 menit
const VERIFY_MAX_ATTEMPTS = 5;
const RESEND_MIN_INTERVAL_SEC = 60;
const RESEND_MAX = 3;
const RESET_TTL_SEC = 900; // token reset password: 15 menit
const PROFILE_TOKEN_TTL_SEC = 600; // lengkapi profil Google: 10 menit
const GENERIC_LOGIN_ERROR = "Email atau kata sandi salah";


// ---------------------------------------------------------------------------
// Util kecil
// ---------------------------------------------------------------------------
async function readJson(c: {
  req: { json: () => Promise<unknown> };
}): Promise<Record<string, unknown>> {
  const body = await c.req.json().catch(() => ({}));
  return (body ?? {}) as Record<string, unknown>;
}

type PendingRow = {
  id: string;
  email: string;
  payload: string;
  code_hash: string | null;
  token_hash: string | null;
  attempts: number;
  resend_count: number;
  last_sent_at: number;
  expires_at: number;
};

type PendingPayload = {
  kind?: string;
  display_name?: string;
  username?: string;
  password_hash?: string;
  google_sub?: string;
  google_name?: string;
};

function parsePendingPayload(row: PendingRow): PendingPayload | null {
  try {
    return JSON.parse(row.payload) as PendingPayload;
  } catch {
    return null;
  }
}

/** Header keamanan dasar untuk semua respons API (dari tahap 0 — dipertahankan). */
app.use("/api/*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  // Avatar disajikan dengan cache publik 1 hari (route-nya sendiri yang
  // memasang Cache-Control); endpoint lain tetap no-store.
  if (!c.req.path.startsWith("/api/avatars/")) {
    c.header("Cache-Control", "no-store");
  }
});

/** Konfigurasi publik untuk frontend (Google Client ID, mode email). */
app.get("/api/config", (c) => {
  return c.json({
    googleClientId: c.env.GOOGLE_CLIENT_ID || null,
    emailMode: c.env.EMAIL_MODE || "deferred",
  });
});

/** Kesehatan API + database (dipakai smoke test lokal). */
app.get("/api/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({ ok: true, now: nowSeconds() });
  } catch (e) {
    return c.json(err(e instanceof Error ? e.message : "Database tidak dapat dijangkau", 503), 503);
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/register — buat pending_registrations + kirim kode
// ---------------------------------------------------------------------------
app.post("/api/auth/register", async (c) => {
  const ip = clientIp(c);
  if (!rateLimit(`register:${ip}`, 10, 60_000)) {
    return c.json(err("Terlalu banyak percobaan, coba lagi sebentar", 429), 429);
  }
  const body = await readJson(c);
  // Tahap 8 — Turnstile: dilewati bila TURNSTILE_SECRET kosong.
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return c.json(err("Verifikasi Turnstile gagal, coba lagi", 400), 400);
  }
  const nameCheck = validateDisplayName(body.displayName);
  if (!nameCheck.ok) return c.json(err(nameCheck.error!, 400), 400);
  const usernameCheck = validateUsername(body.username);
  if (!usernameCheck.ok) return c.json(err(usernameCheck.error!, 400), 400);
  const emailCheck = validateEmail(body.email);
  if (!emailCheck.ok) return c.json(err(emailCheck.error!, 400), 400);
  if (typeof body.password !== "string" || body.password.length < 8) {
    return c.json(err("Kata sandi minimal 8 karakter", 400), 400);
  }
  if (body.acceptTerms !== true) {
    return c.json(err("Kamu harus menyetujui Syarat & Ketentuan dan Kebijakan Privasi", 400), 400);
  }

  const displayName = (body.displayName as string).trim().replace(/\s+/g, " ");
  const username = normalizeUsername(body.username as string);
  const email = (body.email as string).trim().toLowerCase();
  const db = c.env.DB;
  const now = nowSeconds();

  const emailTaken = await db
    .prepare("SELECT 1 AS x FROM users WHERE email = ?")
    .bind(email)
    .first<{ x: number }>();
  if (emailTaken) return c.json(err("Email ini sudah terdaftar, silakan masuk", 409), 409);
  const usernameTaken = await db
    .prepare("SELECT 1 AS x FROM users WHERE username = ?")
    .bind(username)
    .first<{ x: number }>();
  if (usernameTaken) return c.json(err("Username ini sudah dipakai", 409), 409);
  // Email/username yang masih tertahan di pendaftaran lain yang belum
  // diverifikasi (dan belum kedaluwarsa) juga dihitung "sudah dipakai"
  // (kontrak: 409). Pendaftaran kedaluwarsa tidak mengunci apa pun —
  // sesuai blueprint §3.2, email orang lain tidak bisa dikunci pendaftar
  // iseng karena pending batal otomatis setelah 10 menit.
  await db.prepare("DELETE FROM pending_registrations WHERE expires_at < ?").bind(now).run();
  const pendings = await db
    .prepare("SELECT payload, email FROM pending_registrations")
    .all<{ payload: string; email: string }>();
  for (const p of pendings.results ?? []) {
    if (p.email === email) {
      return c.json(
        err("Email ini sedang dalam proses pendaftaran, silakan verifikasi kodenya", 409),
        409,
      );
    }
    try {
      const parsed = JSON.parse(p.payload) as PendingPayload;
      if (parsed.username === username) {
        return c.json(err("Username ini sudah dipakai", 409), 409);
      }
    } catch {
      // Baris pending rusak diabaikan di sini; dibersihkan cron.
    }
  }

  const passwordHash = await hashPassword(body.password as string, c.env);
  const code = generateVerificationCode();
  const pendingId = crypto.randomUUID();

  // Kirim dulu (mode live); bila pengiriman gagal, pending belum dibuat.
  const emailMode = c.env.EMAIL_MODE || "deferred";
  try {
    await sendVerificationCode(c.env, email, code);
  } catch (e) {
    return c.json(
      err(e instanceof Error ? e.message : "Gagal mengirim kode verifikasi", 503),
      503,
    );
  }

  await db
    .prepare(
      "INSERT INTO pending_registrations (id, email, payload, code_hash, token_hash, attempts, resend_count, last_sent_at, expires_at) VALUES (?, ?, ?, ?, NULL, 0, 0, ?, ?)",
    )
    .bind(
      pendingId,
      email,
      JSON.stringify({
        display_name: displayName,
        username,
        password_hash: passwordHash,
      }),
      await sha256Hex(code),
      now,
      now + VERIFY_TTL_SEC,
    )
    .run();

  const res: Record<string, unknown> = {
    pendingId,
    email,
    expiresInSec: VERIFY_TTL_SEC,
    emailMode,
    verificationDeferred: emailMode !== "live",
  };
  if (c.env.DEV_SHOW_CODE === "1") res.code = code;
  return c.json(res, 201);
});

// ---------------------------------------------------------------------------
// POST /api/auth/verify — cek kode, buat akun, otomatis masuk
// ---------------------------------------------------------------------------
app.post("/api/auth/verify", async (c) => {
  const ip = clientIp(c);
  if (!rateLimit(`verify:${ip}`, 10, 60_000)) {
    return c.json(err("Terlalu banyak percobaan, coba lagi sebentar", 429), 429);
  }
  const body = await readJson(c);
  const pendingId = typeof body.pendingId === "string" ? body.pendingId : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!pendingId || !code) {
    return c.json(err("ID pendaftaran dan kode wajib diisi", 400), 400);
  }
  const db = c.env.DB;
  const now = nowSeconds();
  const pending = await db
    .prepare("SELECT * FROM pending_registrations WHERE id = ?")
    .bind(pendingId)
    .first<PendingRow>();
  if (!pending || !pending.code_hash) {
    return c.json(err("Pendaftaran tidak ditemukan, silakan daftar ulang", 404), 404);
  }
  // Cek malas (lazy): kedaluwarsa -> hapus + 410.
  if (pending.expires_at < now) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
    return c.json(err("Kode sudah kedaluwarsa, silakan daftar ulang", 410), 410);
  }
  if (pending.attempts >= VERIFY_MAX_ATTEMPTS) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
    return c.json(
      err("Terlalu banyak percobaan salah, pendaftaran dikunci. Silakan daftar ulang", 423),
      423,
    );
  }
  const ok = timingSafeEqual(await sha256Hex(code), pending.code_hash);
  if (!ok) {
    const attempts = pending.attempts + 1;
    if (attempts >= VERIFY_MAX_ATTEMPTS) {
      await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
      return c.json(
        {
          error: "Terlalu banyak percobaan salah, pendaftaran dikunci. Silakan daftar ulang",
          status: 423,
          attemptsLeft: 0,
        },
        423,
      );
    }
    await db
      .prepare("UPDATE pending_registrations SET attempts = ? WHERE id = ?")
      .bind(attempts, pendingId)
      .run();
    return c.json(
      { error: "Kode salah", status: 400, attemptsLeft: VERIFY_MAX_ATTEMPTS - attempts },
      400,
    );
  }

  const payload = parsePendingPayload(pending);
  if (!payload || !payload.display_name || !payload.username || !payload.password_hash) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
    return c.json(err("Data pendaftaran rusak, silakan daftar ulang", 400), 400);
  }
  // Cek unik sekali lagi (seseorang bisa saja memakai email/username ini
  // di antara register dan verify).
  const conflict = await db
    .prepare("SELECT 1 AS x FROM users WHERE email = ? OR username = ?")
    .bind(pending.email, payload.username)
    .first<{ x: number }>();
  if (conflict) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
    return c.json(err("Email atau username ini sudah dipakai", 409), 409);
  }

  const userId = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO users (id, email, google_id, password_hash, display_name, username, avatar_key, bio, role, status, name_changed_at, created_at, deleted_at) VALUES (?, ?, NULL, ?, ?, ?, NULL, '', 'user', 'active', NULL, ?, NULL)",
    )
    .bind(
      userId,
      pending.email,
      payload.password_hash,
      payload.display_name,
      payload.username,
      now,
    )
    .run();
  await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(userId)
    .first<UserRow>();
  if (!user) return c.json(err("Gagal membuat akun, coba lagi", 500), 500);
  return loginResponse(c, user, 200);
});

// ---------------------------------------------------------------------------
// POST /api/auth/resend — kode baru (kode lama batal), attempts TETAP
// ---------------------------------------------------------------------------
app.post("/api/auth/resend", async (c) => {
  const body = await readJson(c);
  const pendingId = typeof body.pendingId === "string" ? body.pendingId : "";
  if (!pendingId) return c.json(err("ID pendaftaran wajib diisi", 400), 400);
  const db = c.env.DB;
  const now = nowSeconds();
  const pending = await db
    .prepare("SELECT * FROM pending_registrations WHERE id = ?")
    .bind(pendingId)
    .first<PendingRow>();
  if (!pending || !pending.code_hash) {
    return c.json(err("Pendaftaran tidak ditemukan, silakan daftar ulang", 404), 404);
  }
  if (pending.expires_at < now) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pendingId).run();
    return c.json(err("Kode sudah kedaluwarsa, silakan daftar ulang", 410), 410);
  }
  if (pending.resend_count >= RESEND_MAX) {
    return c.json(err("Batas kirim ulang kode sudah habis, silakan daftar ulang", 409), 409);
  }
  const sinceLast = now - pending.last_sent_at;
  if (sinceLast < RESEND_MIN_INTERVAL_SEC) {
    return c.json(
      {
        error: "Tunggu sebentar sebelum meminta kode baru",
        status: 429,
        retryAfterSec: RESEND_MIN_INTERVAL_SEC - sinceLast,
      },
      429,
    );
  }
  const code = generateVerificationCode();
  try {
    await sendVerificationCode(c.env, pending.email, code);
  } catch (e) {
    return c.json(
      err(e instanceof Error ? e.message : "Gagal mengirim kode verifikasi", 503),
      503,
    );
  }
  const resendCount = pending.resend_count + 1;
  await db
    .prepare(
      "UPDATE pending_registrations SET code_hash = ?, resend_count = ?, last_sent_at = ? WHERE id = ?",
    )
    .bind(await sha256Hex(code), resendCount, now, pendingId)
    .run();
  const res: Record<string, unknown> = {
    resent: true,
    resendsLeft: RESEND_MAX - resendCount,
    nextResendInSec: RESEND_MIN_INTERVAL_SEC,
  };
  if (c.env.DEV_SHOW_CODE === "1") res.code = code;
  return c.json(res);
});

// ---------------------------------------------------------------------------
// POST /api/auth/login — pesan 401 SELALU generik (anti-enumerasi)
// ---------------------------------------------------------------------------
app.post("/api/auth/login", async (c) => {
  const ip = clientIp(c);
  if (!rateLimit(`login:${ip}`, 10, 60_000)) {
    return c.json(err("Terlalu banyak percobaan, coba lagi sebentar", 429), 429);
  }
  const body = await readJson(c);
  // Tahap 8 — Turnstile: dilewati bila TURNSTILE_SECRET kosong. Dicek
  // SEBELUM lookup pengguna supaya tidak membocorkan keberadaan akun.
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return c.json(err("Verifikasi Turnstile gagal, coba lagi", 400), 400);
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const db = c.env.DB;
  const user = await db
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first<UserRow>();
  if (!user || !user.password_hash) {
    return c.json(err(GENERIC_LOGIN_ERROR, 401), 401);
  }
  if (user.status !== "active") {
    return c.json(err("Akun ini tidak aktif", 403), 403);
  }
  let ok = false;
  let upgradedHash: string | null = null;
  if (isLegacyHash(user.password_hash)) {
    // Akun migrasi v1 (PBKDF2): verifikasi sekali, lalu upgrade transparan.
    ok = await verifyLegacyPassword(password, user.password_hash);
    if (ok) upgradedHash = await hashPassword(password, c.env);
  } else {
    ok = await verifyPassword(password, user.password_hash);
  }
  if (!ok) return c.json(err(GENERIC_LOGIN_ERROR, 401), 401);
  if (upgradedHash) {
    await db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .bind(upgradedHash, user.id)
      .run();
    user.password_hash = upgradedHash;
  }
  return loginResponse(c, user, 200);
});

// ---------------------------------------------------------------------------
// POST /api/auth/logout — hapus sesi ini + cookie
// ---------------------------------------------------------------------------
app.post("/api/auth/logout", async (c) => {
  const token = getCookie(c.req.header("Cookie"), "session");
  if (token) await deleteSessionByToken(c.env.DB, token);
  const res = c.json({ ok: true });
  res.headers.set("Set-Cookie", clearSessionCookie());
  return res;
});

// ---------------------------------------------------------------------------
// POST /api/auth/logout-all — cabut SEMUA sesi pengguna
// ---------------------------------------------------------------------------
app.post("/api/auth/logout-all", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const row = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?",
  )
    .bind(auth.user.id)
    .first<{ n: number }>();
  const revokedCount = row?.n ?? 0;
  await c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?")
    .bind(auth.user.id)
    .run();
  const res = c.json({ ok: true, revokedCount });
  res.headers.set("Set-Cookie", clearSessionCookie());
  return res;
});

// ---------------------------------------------------------------------------
// POST /api/auth/forgot — SELALU 200 (anti-enumerasi)
// ---------------------------------------------------------------------------
app.post("/api/auth/forgot", async (c) => {
  const ip = clientIp(c);
  if (!rateLimit(`forgot:${ip}`, 5, 60_000)) {
    return c.json(err("Terlalu banyak percobaan, coba lagi sebentar", 429), 429);
  }
  const body = await readJson(c);
  // Tahap 8 — Turnstile: dilewati bila TURNSTILE_SECRET kosong.
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return c.json(err("Verifikasi Turnstile gagal, coba lagi", 400), 400);
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const db = c.env.DB;
  let resetToken: string | null = null;
  const user = email
    ? await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>()
    : null;
  // Hanya akun manual (punya password_hash) yang dibuatkan token reset.
  // Akun Google-only tidak punya password untuk di-reset — tetap 200.
  if (user && user.password_hash && user.status === "active") {
    resetToken = randomToken();
    const now = nowSeconds();
    await db
      .prepare("DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL")
      .bind(user.id)
      .run();
    await db
      .prepare(
        "INSERT INTO password_resets (id, token_hash, user_id, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)",
      )
      .bind(crypto.randomUUID(), await sha256Hex(resetToken), user.id, now + RESET_TTL_SEC)
      .run();
  }
  // Pengiriman email token reset belum diaktifkan (mode deferred; tidak ada
  // template email reset di email.ts tahap 0) — token hanya dikembalikan
  // bila DEV_SHOW_CODE=1 untuk pengujian lokal.
  const res: Record<string, unknown> = { ok: true };
  if (c.env.DEV_SHOW_CODE === "1" && resetToken) {
    res.resetToken = resetToken;
    res.expiresInSec = RESET_TTL_SEC;
  }
  return c.json(res);
});

// ---------------------------------------------------------------------------
// POST /api/auth/reset — token sekali pakai, cabut semua sesi
// ---------------------------------------------------------------------------
app.post("/api/auth/reset", async (c) => {
  const body = await readJson(c);
  const token = typeof body.token === "string" ? body.token : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!token) return c.json(err("Token tidak valid atau sudah kedaluwarsa", 400), 400);
  if (newPassword.length < 8) {
    return c.json(err("Kata sandi minimal 8 karakter", 400), 400);
  }
  const db = c.env.DB;
  const now = nowSeconds();
  const row = await db
    .prepare(
      "SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?",
    )
    .bind(await sha256Hex(token), now)
    .first<{ id: string; user_id: string }>();
  if (!row) {
    return c.json(err("Token tidak valid atau sudah kedaluwarsa", 400), 400);
  }
  const newHash = await hashPassword(newPassword, c.env);
  await db
    .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
    .bind(newHash, row.user_id)
    .run();
  await db
    .prepare("UPDATE password_resets SET used_at = ? WHERE id = ?")
    .bind(now, row.id)
    .run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.user_id).run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// GET /api/auth/me — profil diri sendiri
// ---------------------------------------------------------------------------
app.get("/api/auth/me", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  return c.json({ member: memberJson(auth.user) });
});

// ---------------------------------------------------------------------------
// GET /api/auth/sessions — daftar sesi aktif (perangkat)
// ---------------------------------------------------------------------------
app.get("/api/auth/sessions", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const token = getCookie(c.req.header("Cookie"), "session");
  const currentHash = token ? await sha256Hex(token) : "";
  const rows = await c.env.DB.prepare(
    "SELECT id, token_hash, user_agent, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC",
  )
    .bind(auth.user.id)
    .all<{
      id: string;
      token_hash: string;
      user_agent: string;
      created_at: number;
      expires_at: number;
    }>();
  return c.json({
    sessions: (rows.results ?? []).map((s) => ({
      id: s.id,
      userAgent: s.user_agent,
      createdAt: s.created_at,
      expiresAt: s.expires_at,
      current: timingSafeEqual(s.token_hash, currentHash),
    })),
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/auth/sessions/:id — cabut satu sesi (sesi sendiri = logout)
// ---------------------------------------------------------------------------
app.delete("/api/auth/sessions/:id", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT id FROM sessions WHERE id = ? AND user_id = ?")
    .bind(id, auth.user.id)
    .first<{ id: string }>();
  if (!row) return c.json(err("Sesi tidak ditemukan", 404), 404);
  await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
  const res = c.json({ ok: true });
  if (id === auth.sessionId) res.headers.set("Set-Cookie", clearSessionCookie());
  return res;
});

// ---------------------------------------------------------------------------
// POST /api/auth/google — verifikasi ID token; login / tautkan / profil baru
// ---------------------------------------------------------------------------
app.post("/api/auth/google", async (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID;
  if (!clientId) return c.json(err("Login Google belum diaktifkan", 503), 503);
  const ip = clientIp(c);
  if (!rateLimit(`google:${ip}`, 20, 60_000)) {
    return c.json(err("Terlalu banyak percobaan, coba lagi sebentar", 429), 429);
  }
  const body = await readJson(c);
  const credential = typeof body.credential === "string" ? body.credential : "";
  if (!credential) return c.json(err("Token Google kosong", 400), 400);
  let verified: { sub: string; email: string; name: string };
  try {
    verified = await verifyGoogleIdToken(credential, clientId);
  } catch (e) {
    return c.json(
      err(e instanceof Error ? e.message : "Token Google tidak valid", 401),
      401,
    );
  }
  const db = c.env.DB;
  let user = await db
    .prepare("SELECT * FROM users WHERE google_id = ?")
    .bind(verified.sub)
    .first<UserRow>();
  if (!user) {
    user = await db
      .prepare("SELECT * FROM users WHERE email = ?")
      .bind(verified.email)
      .first<UserRow>();
    if (user) {
      // Tautkan akun Google ke akun yang sudah terdaftar dengan email sama.
      await db
        .prepare("UPDATE users SET google_id = ? WHERE id = ?")
        .bind(verified.sub, user.id)
        .run();
      user.google_id = verified.sub;
    }
  }
  if (user) {
    if (user.status !== "active") return c.json(err("Akun ini tidak aktif", 403), 403);
    return loginResponse(c, user, 200);
  }

  // Pengguna BARU: jangan buat akun dulu — minta lengkapi profil.
  const now = nowSeconds();
  const profileToken = randomToken();
  await db
    .prepare("DELETE FROM pending_registrations WHERE email = ?")
    .bind(verified.email)
    .run();
  await db
    .prepare(
      "INSERT INTO pending_registrations (id, email, payload, code_hash, token_hash, attempts, resend_count, last_sent_at, expires_at) VALUES (?, ?, ?, NULL, ?, 0, 0, ?, ?)",
    )
    .bind(
      crypto.randomUUID(),
      verified.email,
      JSON.stringify({
        kind: "google",
        google_sub: verified.sub,
        google_name: verified.name,
      }),
      await sha256Hex(profileToken),
      now,
      now + PROFILE_TOKEN_TTL_SEC,
    )
    .run();
  return c.json({
    needsProfile: true,
    profileToken,
    googleEmail: verified.email,
    googleName: verified.name,
  });
});

// ---------------------------------------------------------------------------
// POST /api/auth/complete-profile — buat akun dari pendaftaran Google
// ---------------------------------------------------------------------------
app.post("/api/auth/complete-profile", async (c) => {
  const body = await readJson(c);
  const profileToken = typeof body.profileToken === "string" ? body.profileToken : "";
  const nameCheck = validateDisplayName(body.displayName);
  if (!nameCheck.ok) return c.json(err(nameCheck.error!, 400), 400);
  const usernameCheck = validateUsername(body.username);
  if (!usernameCheck.ok) return c.json(err(usernameCheck.error!, 400), 400);
  if (body.acceptTerms !== true) {
    return c.json(err("Kamu harus menyetujui Syarat & Ketentuan dan Kebijakan Privasi", 400), 400);
  }
  if (!profileToken) {
    return c.json(err("Tautan pendaftaran tidak ditemukan, silakan mulai ulang dari Google", 404), 404);
  }
  const db = c.env.DB;
  const now = nowSeconds();
  const pending = await db
    .prepare("SELECT * FROM pending_registrations WHERE token_hash = ?")
    .bind(await sha256Hex(profileToken))
    .first<PendingRow>();
  if (!pending) {
    return c.json(err("Tautan pendaftaran tidak ditemukan, silakan mulai ulang dari Google", 404), 404);
  }
  const payload = parsePendingPayload(pending);
  if (!payload || payload.kind !== "google" || !payload.google_sub) {
    return c.json(err("Tautan pendaftaran tidak ditemukan, silakan mulai ulang dari Google", 404), 404);
  }
  if (pending.expires_at < now) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pending.id).run();
    return c.json(err("Tautan pendaftaran sudah kedaluwarsa, silakan mulai ulang dari Google", 410), 410);
  }
  const displayName = (body.displayName as string).trim().replace(/\s+/g, " ");
  const username = normalizeUsername(body.username as string);
  const emailTaken = await db
    .prepare("SELECT 1 AS x FROM users WHERE email = ?")
    .bind(pending.email)
    .first<{ x: number }>();
  if (emailTaken) {
    await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pending.id).run();
    return c.json(err("Email ini sudah terdaftar, silakan masuk", 409), 409);
  }
  const usernameTaken = await db
    .prepare("SELECT 1 AS x FROM users WHERE username = ?")
    .bind(username)
    .first<{ x: number }>();
  if (usernameTaken) return c.json(err("Username ini sudah dipakai", 409), 409);

  const userId = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO users (id, email, google_id, password_hash, display_name, username, avatar_key, bio, role, status, name_changed_at, created_at, deleted_at) VALUES (?, ?, ?, NULL, ?, ?, NULL, '', 'user', 'active', NULL, ?, NULL)",
    )
    .bind(userId, pending.email, payload.google_sub, displayName, username, now)
    .run();
  await db.prepare("DELETE FROM pending_registrations WHERE id = ?").bind(pending.id).run();
  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(userId)
    .first<UserRow>();
  if (!user) return c.json(err("Gagal membuat akun, coba lagi", 500), 500);
  return loginResponse(c, user, 201);
});

// ---------------------------------------------------------------------------
// TAHAP 2+3 — Profil, avatar, status.
// Bentuk Post publik (dipakai GET/PATCH/POST status + daftar status profil).
// reactionCount/commentCount dibaca dari kolom counter posts (tahap 5/6 yang
// memperbaruinya); myReaction dibaca dari reactions untuk viewer saat ini.
// ---------------------------------------------------------------------------
const POST_SELECT = `SELECT p.*, u.id AS author_id, u.display_name AS author_display_name,
  u.username AS author_username, u.avatar_key AS author_avatar_key,
  u.status AS author_status
  FROM posts p JOIN users u ON u.id = p.user_id`;

type PostRow = {
  id: string;
  user_id: string;
  content: string;
  topic: string | null;
  feeling: string | null;
  content_warning: number;
  visibility: string;
  comments_enabled: number;
  reaction_count: number;
  comment_count: number;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
  author_id: string;
  author_display_name: string;
  author_username: string;
  author_avatar_key: string | null;
  // Status penulis (tahap 8): canViewPost menolak status dari penulis yang
  // tidak 'active' (suspended/deleted), jadi detail/komentar/reaksi atas
  // status mereka -> 404 seperti profilnya.
  author_status: string;
};

async function postJson(db: D1Database, row: PostRow, viewerId: string | null) {
  let myReaction: string | null = null;
  if (viewerId) {
    const r = await db
      .prepare(
        "SELECT type FROM reactions WHERE user_id = ? AND target_type = 'post' AND target_id = ?",
      )
      .bind(viewerId, row.id)
      .first<{ type: string }>();
    myReaction = r?.type ?? null;
  }
  return {
    id: row.id,
    author: {
      id: row.author_id,
      displayName: row.author_display_name,
      username: row.author_username,
      avatarKey: row.author_avatar_key ?? null,
    },
    content: row.content,
    topic: row.topic ?? null,
    feeling: row.feeling ?? null,
    contentWarning: row.content_warning,
    visibility: row.visibility,
    commentsEnabled: row.comments_enabled,
    reactionCount: row.reaction_count,
    commentCount: row.comment_count,
    myReaction,
    createdAt: row.created_at,
    editedAt: row.edited_at ?? null,
  };
}

async function fetchPost(db: D1Database, id: string): Promise<PostRow | null> {
  return db
    .prepare(`${POST_SELECT} WHERE p.id = ?`)
    .bind(id)
    .first<PostRow>();
}

/** Cursor keyset pagination: base64url dari "created_at:id". */
function encodeCursor(createdAt: number, id: string): string {
  return btoa(`${createdAt}:${id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function decodeCursor(cursor: string): { createdAt: number; id: string } | null {
  try {
    const b64 =
      cursor.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (cursor.length % 4)) % 4);
    const raw = atob(b64);
    const idx = raw.indexOf(":");
    if (idx <= 0) return null;
    const createdAt = Number(raw.slice(0, idx));
    const id = raw.slice(idx + 1);
    if (!Number.isFinite(createdAt) || !id) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/** Syarat visibilitas status untuk daftar status seorang pengguna. */
async function visiblePostsSql(
  db: D1Database,
  ownerId: string,
  viewerId: string | null,
): Promise<string> {
  if (viewerId === ownerId) return "1 = 1";
  if (viewerId && (await isFollowing(db, viewerId, ownerId))) {
    return "p.visibility IN ('public', 'followers')";
  }
  return "p.visibility = 'public'";
}

// ---------------------------------------------------------------------------
// GET /api/users/suggestions — auth wajib. Maks 5 akun aktif yang punya status
// dalam 30 hari terakhir, bukan diri sendiri, belum diikuti, tidak
// memblokir/diblokir, urutan acak.
//
// PENTING: route ini HARUS terdaftar SEBELUM GET /api/users/:username —
// Hono mencocokkan route param yang terdaftar lebih dulu, jadi bila
// didaftarkan sesudahnya, "suggestions" ditangkap sebagai :username -> 404.
// ---------------------------------------------------------------------------
app.get("/api/users/suggestions", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const since = nowSeconds() - 30 * 24 * 60 * 60;
  const rows = await db
    .prepare(
      `SELECT * FROM users u WHERE u.status = 'active' AND u.id != ?
       AND u.id NOT IN (SELECT following_id FROM follows WHERE follower_id = ?)
       AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
       AND u.id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
       AND EXISTS (SELECT 1 FROM posts p WHERE p.user_id = u.id AND p.deleted_at IS NULL AND p.created_at >= ?)
       ORDER BY RANDOM() LIMIT 5`,
    )
    .bind(viewerId, viewerId, viewerId, viewerId, since)
    .all<UserRow>();
  const users = [];
  for (const row of rows.results ?? []) {
    users.push(await publicUserJson(db, row, viewerId));
  }
  return c.json({ users });
});

// ---------------------------------------------------------------------------
// GET /api/users/:username — profil publik (TANPA email)
// ---------------------------------------------------------------------------
app.get("/api/users/:username", async (c) => {
  const db = c.env.DB;
  const username = normalizeUsername(c.req.param("username"));
  const user = await db
    .prepare("SELECT * FROM users WHERE username = ?")
    .bind(username)
    .first<UserRow>();
  // Tahap 8: akun suspended -> 404, sama seperti deleted (tidak terlihat publik).
  if (!user || user.status === "deleted" || user.status === "suspended") {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  // Tahap 8 (perbaikan B2): HANYA yang diblokir OLEH target yang mendapat
  // 404. Pemblokir mendapat 200 + viewerBlocked:true (dihitung di bawah)
  // supaya tombol "Batalkan blokir" tetap tampil setelah refresh.
  // Cek dua arah di sini membuat flag itu tak pernah bisa true.
  if (viewerId && (await isBlockedBy(db, viewerId, user.id))) {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  const visSql = await visiblePostsSql(db, user.id, viewerId);
  const postCount = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM posts p WHERE p.user_id = ? AND p.deleted_at IS NULL AND ${visSql}`,
    )
    .bind(user.id)
    .first<{ n: number }>();
  const followerCount = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.following_id = ? AND u.status = 'active'",
    )
    .bind(user.id)
    .first<{ n: number }>();
  const followingCount = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM follows f JOIN users u ON u.id = f.following_id WHERE f.follower_id = ? AND u.status = 'active'",
    )
    .bind(user.id)
    .first<{ n: number }>();
  // Tahap 8 (klarifikasi kontrak): flag relasi penonton — HANYA bermakna
  // bila penonton login; anonim dan profil sendiri selalu false. Dipakai
  // halaman Profil supaya status blokir/bisu tidak hilang setelah refresh.
  let viewerBlocked = false;
  let viewerMuted = false;
  if (viewerId && viewerId !== user.id) {
    const b = await db
      .prepare("SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?")
      .bind(viewerId, user.id)
      .first<{ x: number }>();
    viewerBlocked = !!b;
    const m = await db
      .prepare("SELECT 1 AS x FROM mutes WHERE muter_id = ? AND muted_id = ?")
      .bind(viewerId, user.id)
      .first<{ x: number }>();
    viewerMuted = !!m;
  }
  return c.json({
    user: {
      id: user.id,
      displayName: user.display_name,
      username: user.username,
      avatarKey: user.avatar_key ?? null,
      bio: user.bio ?? "",
      postCount: postCount?.n ?? 0,
      followerCount: followerCount?.n ?? 0,
      followingCount: followingCount?.n ?? 0,
      // Apakah viewer yang sedang login mengikuti pengguna ini (false
      // untuk anonim / diri sendiri). Keadaan awal FollowButton (tahap 4).
      following: viewerId ? await isFollowing(db, viewerId, user.id) : false,
      viewerBlocked,
      viewerMuted,
      createdAt: user.created_at,
    },
  });
});

// ---------------------------------------------------------------------------
// GET /api/users/:id/posts?cursor= — daftar status pengguna (keyset, 20/hlm)
// ---------------------------------------------------------------------------
app.get("/api/users/:id/posts", async (c) => {
  const db = c.env.DB;
  const ownerId = c.req.param("id");
  const owner = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(ownerId)
    .first<UserRow>();
  // Tahap 8: pemilik suspended -> 404, konsisten dengan profil publik.
  if (!owner || owner.status === "deleted" || owner.status === "suspended") {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  // Tahap 8 (perbaikan B2): yang diblokir OLEH pemilik -> 404; pemblokir
  // -> 200 dengan daftar kosong (konten orang yang diblokir tetap tidak
  // terlihat oleh pemblokir, tapi halaman profilnya — tempat tombol
  // "Batalkan blokir" berada — tetap bisa dimuat setelah refresh).
  if (viewerId && (await isBlockedBy(db, viewerId, owner.id))) {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  if (viewerId && (await isBlocked(db, viewerId, owner.id))) {
    return c.json({ items: [], nextCursor: null });
  }
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const visSql = await visiblePostsSql(db, owner.id, viewerId);
  const args: unknown[] = [owner.id];
  let cursorSql = "";
  if (cursor) {
    cursorSql = " AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))";
    args.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db
    .prepare(
      `${POST_SELECT} WHERE p.user_id = ? AND p.deleted_at IS NULL AND ${visSql}${cursorSql} ORDER BY p.created_at DESC, p.id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<PostRow>();
  const items = rows.results ?? [];
  const hasMore = items.length > 20;
  const page = hasMore ? items.slice(0, 20) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].created_at, page[page.length - 1].id)
      : null;
  const out = [];
  for (const row of page) out.push(await postJson(db, row, viewerId));
  return c.json({ items: out, nextCursor });
});

// ---------------------------------------------------------------------------
// PATCH /api/me — ubah profil diri sendiri (username TIDAK bisa diubah)
// ---------------------------------------------------------------------------
const NAME_CHANGE_MIN_INTERVAL_SEC = 30 * 24 * 60 * 60; // ganti nama 1x/30 hari

app.patch("/api/me", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const body = await readJson(c);
  const db = c.env.DB;
  const now = nowSeconds();
  const sets: string[] = [];
  const params: unknown[] = [];

  if (body.displayName !== undefined) {
    const check = validateDisplayName(body.displayName);
    if (!check.ok) return c.json(err(check.error!, 400), 400);
    const name = (body.displayName as string).trim().replace(/\s+/g, " ");
    if (name !== auth.user.display_name) {
      const last = auth.user.name_changed_at ?? null;
      if (last !== null && now - last < NAME_CHANGE_MIN_INTERVAL_SEC) {
        return c.json(err("Nama hanya bisa diganti sekali per 30 hari", 400), 400);
      }
      sets.push("display_name = ?", "name_changed_at = ?");
      params.push(name, now);
    }
  }
  if (body.bio !== undefined) {
    // bio: null = hapus bio (set string kosong); string tetap divalidasi.
    if (body.bio === null) {
      sets.push("bio = ?");
      params.push("");
    } else {
      const check = validateBio(body.bio);
      if (!check.ok) return c.json(err(check.error!, 400), 400);
      sets.push("bio = ?");
      params.push(body.bio as string);
    }
  }
  // Field lain (termasuk username dan whatsapp lama) diabaikan — username
  // tidak bisa diubah; whatsapp tidak ada lagi di v2 (tahap 1b).
  if (sets.length > 0) {
    await db
      .prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...params, auth.user.id)
      .run();
  }
  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(auth.user.id)
    .first<UserRow>();
  if (!user) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  return c.json({ member: memberJson(user) });
});

// ---------------------------------------------------------------------------
// POST /api/me/avatar — upload foto profil (SATU-SATUNYA endpoint upload)
// ---------------------------------------------------------------------------
app.post("/api/me/avatar", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const contentType = c.req.header("Content-Type") ?? "";
  if (!contentType.includes("multipart/form-data")) {
    return c.json(err("Foto profil harus dikirim sebagai multipart/form-data", 400), 400);
  }
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json(err("Form tidak valid", 400), 400);
  }
  // workers-types versi ini mengetik FormData.get() sebagai string|null;
  // di runtime workerd, field file benar-benar mengembalikan File.
  const file = form.get("avatar") as unknown as File | string | null;
  if (!file || typeof file === "string") {
    return c.json(err("Field avatar wajib berisi file gambar", 400), 400);
  }
  if (file.size === 0) return c.json(err("File gambar kosong", 400), 400);
  if (file.size > MAX_AVATAR_BYTES) {
    return c.json(err("Foto profil maksimal 512 KB", 400), 400);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Tipe dicek dari ISI (magic bytes), bukan ekstensi/nama file.
  // Resize TIDAK lagi dilakukan server (Photon WASM dihapus — lihat
  // api/src/avatar.ts): klien sudah me-resize ke 512×512 sebelum upload.
  // Server hanya memvalidasi tipe + ukuran, lalu menyimpan apa adanya.
  if (!detectImageType(bytes)) {
    return c.json(err("Foto profil harus JPG, PNG, atau WebP", 400), 400);
  }
  let validated: ValidatedAvatar;
  try {
    validated = validateAvatar(bytes);
  } catch {
    return c.json(err("File gambar tidak valid", 400), 400);
  }
  const key = `${crypto.randomUUID()}${validated.ext}`;
  await c.env.AVATARS.put(key, validated.bytes, {
    httpMetadata: { contentType: validated.mime },
  });
  const oldKey = auth.user.avatar_key;
  await c.env.DB.prepare("UPDATE users SET avatar_key = ? WHERE id = ?")
    .bind(key, auth.user.id)
    .run();
  // Hapus foto lama dari R2 SETELAH upload baru berhasil + DB diperbarui.
  if (oldKey && oldKey !== key) {
    try {
      await c.env.AVATARS.delete(oldKey);
    } catch {
      // Foto lama yang gagal dihapus tidak membatalkan upload baru.
    }
  }
  return c.json({ avatarKey: key });
});

// ---------------------------------------------------------------------------
// TAHAP 9 — Hapus akun (blueprint §9/§13): masa tenggang 30 hari.
// DELETE /api/me — minta hapus akun (auth wajib).
//   Akun masuk masa tenggang: status='deleted' + deleted_at=sekarang.
//   Selama tenggang penegakan yang SUDAH ada berlaku otomatis:
//   - getAuth menolak status != 'active' -> login 403, semua endpoint
//     auth 401; semua sesi dicabut di sini (termasuk sesi saat ini).
//   - Profil publik -> 404, feed/search/followers mengecualikan
//     penulis non-'active', canViewPost menolak statusnya.
//   - Komentar penulis non-'active' disembunyikan dari daftar komentar
//     (lihat GET /api/posts/:id/comments).
//   Respons: { ok, deletionRequestedAt, permanentlyDeletedAt, graceDays }.
//   Pembatalan: POST /api/me/cancel-deletion. Setelah 30 hari, cron
//   (runCleanup) menghapus permanen akun + semua datanya + foto R2.
//   Catatan rilis: admin TIDAK BOLEH menghapus akunnya sendiri lewat sini
//   (pengamanan admin, 2026-12-05 — janji ke Hendra). Bila role pengguna
//   adalah 'admin', endpoint mengembalikan 403: forum tidak boleh
//   kehilangan satu-satunya admin; penghapusan admin hanya bisa lewat
//   serah-terima (mekanisme belum ada). Admin lain tetap bisa menghapus
//   pengguna biasa lewat DELETE /api/admin/users/:id (yang juga menolak
//   menghapus akun admin).
// ---------------------------------------------------------------------------
app.delete("/api/me", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  if (auth.user.role === "admin") {
    return c.json(
      err(
        "Akun admin tidak bisa dihapus sendiri — forum tidak boleh kehilangan satu-satunya admin. Serahkan dulu tugas admin sebelum menghapus akun ini.",
        403,
      ),
      403,
    );
  }
  const db = c.env.DB;
  const now = nowSeconds();
  await db
    .prepare("UPDATE users SET status = 'deleted', deleted_at = ? WHERE id = ?")
    .bind(now, auth.user.id)
    .run();
  // Cabut SEMUA sesi (termasuk yang dipakai untuk request ini).
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(auth.user.id).run();
  const res = c.json({
    ok: true,
    deletionRequestedAt: now,
    permanentlyDeletedAt: now + ACCOUNT_DELETION_GRACE_SEC,
    graceDays: ACCOUNT_DELETION_GRACE_SEC / 86400,
  });
  res.headers.set("Set-Cookie", clearSessionCookie());
  return res;
});

// ---------------------------------------------------------------------------
// POST /api/me/cancel-deletion — batalkan penghapusan dalam masa tenggang.
// Sesi sudah dicabut saat DELETE /api/me dan getAuth menolak akun
// 'deleted', jadi endpoint ini TIDAK memakai cookie sesi: ia mengautentikasi
// dengan kredensial yang sama seperti login — body { email, password }
// ATAU { email, credential } (ID token Google; untuk akun Google-only).
// Berhasil: status kembali 'active', deleted_at=NULL, dan pengguna
// langsung masuk lagi (sesi baru + cookie, respons { member,
// deletionCancelled: true }). Gagal: pesan generik agar tidak membocorkan
// keberadaan akun (kecuali keadaan tenggangnya sendiri: akun aktif -> 409,
// tenggang habis -> 410, suspended -> 403).
// ---------------------------------------------------------------------------
app.post("/api/me/cancel-deletion", async (c) => {
  const ip = clientIp(c);
  if (!rateLimit(`cancel-deletion:${ip}`, 10, 60_000)) {
    return c.json(err("Terlalu banyak percobaan, coba lagi sebentar", 429), 429);
  }
  const body = await readJson(c);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const credential = typeof body.credential === "string" ? body.credential : "";
  if (!email || (!password && !credential)) {
    return c.json(err("Email dan kata sandi wajib diisi", 400), 400);
  }
  const db = c.env.DB;
  const now = nowSeconds();
  const user = await db
    .prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first<UserRow>();
  if (!user) {
    return c.json(err("Akun tidak ditemukan atau tidak dalam masa tenggang penghapusan", 404), 404);
  }
  if (user.status === "active") {
    return c.json(err("Akun tidak dalam masa tenggang penghapusan", 409), 409);
  }
  if (user.status === "suspended") {
    return c.json(err("Akun ini tidak aktif", 403), 403);
  }
  if (user.status !== "deleted" || user.deleted_at === null) {
    return c.json(err("Akun tidak ditemukan atau tidak dalam masa tenggang penghapusan", 404), 404);
  }
  if (now - user.deleted_at >= ACCOUNT_DELETION_GRACE_SEC) {
    return c.json(err("Masa tenggang penghapusan sudah berakhir", 410), 410);
  }
  let ok = false;
  let upgradedHash: string | null = null;
  if (password) {
    if (!user.password_hash) {
      return c.json(err(GENERIC_LOGIN_ERROR, 401), 401);
    }
    if (isLegacyHash(user.password_hash)) {
      ok = await verifyLegacyPassword(password, user.password_hash);
      if (ok) upgradedHash = await hashPassword(password, c.env);
    } else {
      ok = await verifyPassword(password, user.password_hash);
    }
  } else {
    // Akun Google-only: verifikasi ID token Google (seperti /api/auth/google).
    const clientId = c.env.GOOGLE_CLIENT_ID;
    if (!clientId) return c.json(err("Login Google belum diaktifkan", 503), 503);
    try {
      const verified = await verifyGoogleIdToken(credential, clientId);
      ok = verified.sub === user.google_id || verified.email === user.email;
    } catch {
      ok = false;
    }
  }
  if (!ok) return c.json(err(GENERIC_LOGIN_ERROR, 401), 401);
  await db
    .prepare("UPDATE users SET status = 'active', deleted_at = NULL WHERE id = ?")
    .bind(user.id)
    .run();
  if (upgradedHash) {
    await db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .bind(upgradedHash, user.id)
      .run();
    user.password_hash = upgradedHash;
  }
  user.status = "active";
  user.deleted_at = null;
  // Langsung masuk lagi (sesi baru) supaya pembatalan terasa selesai.
  const token = await createSession(
    db,
    user.id,
    c.req.header("User-Agent") ?? "",
    clientIp(c),
  );
  const res = c.json({ member: memberJson(user), deletionCancelled: true });
  res.headers.set("Set-Cookie", sessionCookie(token, SESSION_TTL_SEC));
  return res;
});

// ---------------------------------------------------------------------------
// GET /api/me/export — unduh data sendiri (auth wajib, hanya pemilik akun).
// Respons: { exportedAt, profile, posts, comments, reactions, following,
// followers }. Status/komentar yang sudah soft-delete ikut disertakan
// (dengan deletedAt) karena ini data milik pengguna sendiri. Tidak ada
// paginasi — ekspor utuh sekali jalan (skala forum saat ini kecil).
// ---------------------------------------------------------------------------
app.get("/api/me/export", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const uid = auth.user.id;
  const postRows = await db
    .prepare(
      `SELECT id, content, topic, feeling, content_warning, visibility,
              comments_enabled, reaction_count, comment_count,
              created_at, edited_at, deleted_at
       FROM posts WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
    )
    .bind(uid)
    .all<{
      id: string;
      content: string;
      topic: string | null;
      feeling: string | null;
      content_warning: number;
      visibility: string;
      comments_enabled: number;
      reaction_count: number;
      comment_count: number;
      created_at: number;
      edited_at: number | null;
      deleted_at: number | null;
    }>();
  const commentRows = await db
    .prepare(
      `SELECT id, post_id, parent_id, content, created_at, edited_at, deleted_at
       FROM comments WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
    )
    .bind(uid)
    .all<{
      id: string;
      post_id: string;
      parent_id: string | null;
      content: string;
      created_at: number;
      edited_at: number | null;
      deleted_at: number | null;
    }>();
  const reactionRows = await db
    .prepare(
      "SELECT target_type, target_id, type, created_at FROM reactions WHERE user_id = ? ORDER BY created_at DESC",
    )
    .bind(uid)
    .all<{ target_type: string; target_id: string; type: string; created_at: number }>();
  const followingRows = await db
    .prepare(
      `SELECT u.id, u.display_name, u.username FROM follows f
       JOIN users u ON u.id = f.following_id
       WHERE f.follower_id = ? ORDER BY f.created_at DESC`,
    )
    .bind(uid)
    .all<{ id: string; display_name: string; username: string }>();
  const followerRows = await db
    .prepare(
      `SELECT u.id, u.display_name, u.username FROM follows f
       JOIN users u ON u.id = f.follower_id
       WHERE f.following_id = ? ORDER BY f.created_at DESC`,
    )
    .bind(uid)
    .all<{ id: string; display_name: string; username: string }>();
  return c.json({
    exportedAt: nowSeconds(),
    profile: memberJson(auth.user),
    posts: (postRows.results ?? []).map((p) => ({
      id: p.id,
      content: p.content,
      topic: p.topic ?? null,
      feeling: p.feeling ?? null,
      contentWarning: p.content_warning,
      visibility: p.visibility,
      commentsEnabled: p.comments_enabled,
      reactionCount: p.reaction_count,
      commentCount: p.comment_count,
      createdAt: p.created_at,
      editedAt: p.edited_at ?? null,
      deletedAt: p.deleted_at ?? null,
    })),
    comments: (commentRows.results ?? []).map((cm) => ({
      id: cm.id,
      postId: cm.post_id,
      parentId: cm.parent_id ?? null,
      content: cm.content,
      createdAt: cm.created_at,
      editedAt: cm.edited_at ?? null,
      deletedAt: cm.deleted_at ?? null,
    })),
    reactions: (reactionRows.results ?? []).map((r) => ({
      targetType: r.target_type,
      targetId: r.target_id,
      type: r.type,
      createdAt: r.created_at,
    })),
    following: (followingRows.results ?? []).map((u) => ({
      id: u.id,
      displayName: u.display_name,
      username: u.username,
    })),
    followers: (followerRows.results ?? []).map((u) => ({
      id: u.id,
      displayName: u.display_name,
      username: u.username,
    })),
  });
});

// ---------------------------------------------------------------------------
// GET /api/avatars/:key — sajikan gambar dari R2 (cache publik 1 hari)
// Dua bentuk key diterima:
//   - v2: nama file acak saja, mis. "1caabb97-....jpg" (upload baru).
//   - v1 (legacy, hasil migrasi 2026-12-05): "avatars/<uuid-user>/<uuid-file>.jpg"
//     — akun lama menyimpan path lengkap; kedua bentuk menunjuk objek R2 yang
//     sama-sama valid. Regex tetap ketat (UUID + ekstensi gambar saja) sehingga
//     tidak ada path traversal.
const AVATAR_KEY_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(webp|jpg|jpeg|png)$/i;

app.get("/api/avatars/:key", async (c) => {
  const key = c.req.param("key");
  if (!AVATAR_KEY_RE.test(key)) {
    return c.json(err("Kunci avatar tidak valid", 404), 404);
  }
  const obj = await c.env.AVATARS.get(key);
  if (!obj) return c.json(err("Avatar tidak ditemukan", 404), 404);
  const ext = key.slice(key.lastIndexOf(".") + 1).toLowerCase();
  const fallbackType =
    ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/webp";
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? fallbackType,
      "Cache-Control": "public, max-age=86400",
    },
  });
});

// ---------------------------------------------------------------------------
// POST /api/posts — buat status, HANYA JSON (tahap 3)
// ---------------------------------------------------------------------------
const POSTS_PER_DAY = 20;
const ACCOUNT_MIN_AGE_FOR_LINKS_SEC = 7 * 24 * 60 * 60; // akun < 7 hari: tanpa tautan
const FILEISH_FIELDS = ["image", "images", "file", "files", "attachment", "attachments", "media", "photo", "photos", "video", "videos"];

function parseFlag(value: unknown, defaultValue: number): number | null {
  if (value === undefined) return defaultValue;
  if (value === 0 || value === 1) return value;
  if (value === true) return 1;
  if (value === false) return 0;
  return null;
}

app.post("/api/posts", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  // Status hanya teks: tolak multipart di server, bukan sekadar di UI.
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    return c.json(err("Status hanya berupa teks, lampiran tidak diizinkan", 400), 400);
  }
  const body = await readJson(c);
  // Field file-ish apa pun di body JSON juga ditolak.
  for (const f of FILEISH_FIELDS) {
    if (body[f] !== undefined) {
      return c.json(err("Status hanya berupa teks, lampiran tidak diizinkan", 400), 400);
    }
  }
  if (!rateLimit(`posts:${auth.user.id}`, POSTS_PER_DAY, 24 * 60 * 60 * 1000)) {
    return c.json(err("Batas 20 status per hari tercapai", 429), 429);
  }
  const contentCheck = validatePostContent(body.content);
  if (!contentCheck.ok) return c.json(err(contentCheck.error!, 400), 400);
  const content = body.content as string;
  // Topik bebas (tahap 3b): teks bebas maks 50 karakter, di-trim; string
  // kosong / tidak dikirim = tanpa topik (null).
  let topic: string | null = null;
  if (body.topic !== undefined && body.topic !== null) {
    const topicCheck = validateTopic(body.topic);
    if (!topicCheck.ok) return c.json(err(topicCheck.error!, 400), 400);
    topic = topicCheck.value ?? null;
  }
  let feeling: string | null = null;
  if (body.feeling !== undefined && body.feeling !== null) {
    if (typeof body.feeling !== "string" || !(FEELINGS as readonly string[]).includes(body.feeling)) {
      return c.json(err("Perasaan tidak valid", 400), 400);
    }
    feeling = body.feeling;
  }
  const contentWarning = parseFlag(body.contentWarning, 0);
  if (contentWarning === null) {
    return c.json(err("contentWarning harus 0 atau 1", 400), 400);
  }
  const visibility =
    body.visibility === undefined ? "public" : body.visibility;
  if (visibility !== "public" && visibility !== "followers") {
    return c.json(err("visibility harus public atau followers", 400), 400);
  }
  const commentsEnabled = parseFlag(body.commentsEnabled, 1);
  if (commentsEnabled === null) {
    return c.json(err("commentsEnabled harus 0 atau 1", 400), 400);
  }
  // Akun berumur < 7 hari tidak boleh memasang tautan (blueprint §8).
  const now = nowSeconds();
  if (
    now - auth.user.created_at < ACCOUNT_MIN_AGE_FOR_LINKS_SEC &&
    containsUrl(content)
  ) {
    return c.json(err("Akun baru belum bisa memasang tautan (minimal 7 hari)", 400), 400);
  }
  const crisisDetected = detectCrisis(content);
  const postId = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO posts (id, user_id, content, topic, feeling, content_warning, visibility, comments_enabled, reaction_count, comment_count, created_at, edited_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, NULL, NULL)",
  )
    .bind(postId, auth.user.id, content, topic, feeling, contentWarning, visibility, commentsEnabled, now)
    .run();
  // Tahap 8 — antrean prioritas admin: status yang terdeteksi krisis JUGA
  // masuk reports (reason 'krisis', reporter = penulis sendiri — kolom
  // reporter_id NOT NULL dan tidak ada akun sistem; UI admin membedakan
  // reason ini sebagai laporan otomatis). Pengiriman status TIDAK diblokir.
  if (crisisDetected) {
    await insertSystemReport(
      c.env.DB,
      auth.user.id,
      "post",
      postId,
      "krisis",
      "Otomatis: konten terdeteksi mengandung kata kunci krisis",
    );
  }
  // Tahap 8 — filter kata kasar/SARA: konten TETAP terkirim, tetapi masuk
  // antrean admin sebagai reports (reason 'filter', note = kategori yang
  // cocok). Tidak ada penolakan/penghapusan otomatis.
  const profanityCategories = detectProfanity(content);
  if (profanityCategories.length > 0) {
    await insertSystemReport(
      c.env.DB,
      auth.user.id,
      "post",
      postId,
      "filter",
      `Otomatis: filter mendeteksi kategori: ${profanityCategories.join(", ")}`,
    );
  }
  const row = await fetchPost(c.env.DB, postId);
  if (!row) return c.json(err("Gagal membuat status", 500), 500);
  return c.json({ post: await postJson(c.env.DB, row, auth.user.id), crisisDetected }, 201);
});

// ---------------------------------------------------------------------------
// GET /api/posts/:id — detail status (visibilitas ditegakkan di server)
// ---------------------------------------------------------------------------
app.get("/api/posts/:id", async (c) => {
  const db = c.env.DB;
  const row = await fetchPost(db, c.req.param("id"));
  if (!row || row.deleted_at !== null) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  if (!(await canViewPost(db, viewerId, row))) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  return c.json({ post: await postJson(db, row, viewerId) });
});

// ---------------------------------------------------------------------------
// PATCH /api/posts/:id — edit status (pemilik saja; bukan pemilik -> 404)
// ---------------------------------------------------------------------------
app.patch("/api/posts/:id", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const row = await fetchPost(db, c.req.param("id"));
  if (!row || row.deleted_at !== null || row.user_id !== auth.user.id) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  const body = await readJson(c);
  const sets: string[] = [];
  const params: unknown[] = [];
  if (body.content !== undefined) {
    const check = validatePostContent(body.content);
    if (!check.ok) return c.json(err(check.error!, 400), 400);
    sets.push("content = ?");
    params.push(body.content as string);
  }
  if (body.topic !== undefined) {
    // topic: null = hapus topik; string kosong = hapus topik; string lain
    // divalidasi (teks bebas maks 50 karakter, di-trim).
    if (body.topic === null) {
      sets.push("topic = ?");
      params.push(null);
    } else {
      const topicCheck = validateTopic(body.topic);
      if (!topicCheck.ok) return c.json(err(topicCheck.error!, 400), 400);
      sets.push("topic = ?");
      params.push(topicCheck.value ?? null);
    }
  }
  if (body.feeling !== undefined) {
    if (body.feeling !== null && (typeof body.feeling !== "string" || !(FEELINGS as readonly string[]).includes(body.feeling))) {
      return c.json(err("Perasaan tidak valid", 400), 400);
    }
    sets.push("feeling = ?");
    params.push(body.feeling as string | null);
  }
  if (body.contentWarning !== undefined) {
    const v = parseFlag(body.contentWarning, 0);
    if (v === null) return c.json(err("contentWarning harus 0 atau 1", 400), 400);
    sets.push("content_warning = ?");
    params.push(v);
  }
  if (body.visibility !== undefined) {
    if (body.visibility !== "public" && body.visibility !== "followers") {
      return c.json(err("visibility harus public atau followers", 400), 400);
    }
    sets.push("visibility = ?");
    params.push(body.visibility as string);
  }
  if (body.commentsEnabled !== undefined) {
    const v = parseFlag(body.commentsEnabled, 1);
    if (v === null) return c.json(err("commentsEnabled harus 0 atau 1", 400), 400);
    sets.push("comments_enabled = ?");
    params.push(v);
  }
  if (sets.length > 0) {
    sets.push("edited_at = ?");
    params.push(nowSeconds());
    await db
      .prepare(`UPDATE posts SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...params, row.id)
      .run();
  }
  const updated = await fetchPost(db, row.id);
  if (!updated) return c.json(err("Status tidak ditemukan", 404), 404);
  return c.json({ post: await postJson(db, updated, auth.user.id) });
});

// ---------------------------------------------------------------------------
// DELETE /api/posts/:id — hapus status (soft delete; pemilik saja)
// ---------------------------------------------------------------------------
app.delete("/api/posts/:id", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const row = await fetchPost(db, c.req.param("id"));
  if (!row || row.deleted_at !== null || row.user_id !== auth.user.id) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  await db
    .prepare("UPDATE posts SET deleted_at = ? WHERE id = ?")
    .bind(nowSeconds(), row.id)
    .run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// TAHAP 4 — Follow, feed, jelajah, pencarian.
// Bentuk PublicUser sama seperti profil di GET /api/users/:username (tanpa
// email). Post memakai postJson tahap 2+3. Visibilitas memakai
// helper visibility.ts (isBlocked/isFollowing); filter blokir & bisu juga
// ditegakkan di SQL feed agar tidak bocor lewat daftar.
// ---------------------------------------------------------------------------
const FOLLOWS_PER_DAY = 100;
const FEED_PAGE_SIZE = 20;

/** Bentuk pengguna publik — sama seperti profil di GET /api/users/:username. */
async function publicUserJson(db: D1Database, user: UserRow, viewerId: string | null) {
  const visSql = await visiblePostsSql(db, user.id, viewerId);
  const postCount = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM posts p WHERE p.user_id = ? AND p.deleted_at IS NULL AND ${visSql}`,
    )
    .bind(user.id)
    .first<{ n: number }>();
  // Tahap 8 — hitungan MENGECUALIKAN pengguna suspended (perbaikan
  // off-by-one tahap 4: daftar followers/following sudah mengecualikan
  // mereka sejak tahap 4, tetapi hitungannya belum; kini keduanya sama).
  const followerCount = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.following_id = ? AND u.status = 'active'",
    )
    .bind(user.id)
    .first<{ n: number }>();
  const followingCount = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM follows f JOIN users u ON u.id = f.following_id WHERE f.follower_id = ? AND u.status = 'active'",
    )
    .bind(user.id)
    .first<{ n: number }>();
  // Apakah viewer yang sedang login mengikuti pengguna ini (false untuk
  // anonim / diri sendiri — isFollowing sudah mengembalikan false bila
  // followerId === followingId). Dipakai frontend sebagai keadaan awal
  // FollowButton agar tidak berkedip ke "Ikuti" sesaat.
  const following = viewerId ? await isFollowing(db, viewerId, user.id) : false;
  return {
    id: user.id,
    displayName: user.display_name,
    username: user.username,
    avatarKey: user.avatar_key ?? null,
    bio: user.bio ?? "",
    postCount: postCount?.n ?? 0,
    followerCount: followerCount?.n ?? 0,
    followingCount: followingCount?.n ?? 0,
    following,
    createdAt: user.created_at,
  };
}

async function followerCountOf(db: D1Database, userId: string): Promise<number> {
  // Tahap 8: hanya pengikut berstatus active yang dihitung (konsisten
  // dengan daftar followers yang mengecualikan suspended sejak tahap 4).
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.following_id = ? AND u.status = 'active'",
    )
    .bind(userId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Halaman daftar Post (keyset created_at:id, 20/halaman) -> respons feed. */
async function postPageResponse(
  db: D1Database,
  rows: PostRow[],
  viewerId: string | null,
  encodeNext: (last: PostRow) => string,
) {
  const hasMore = rows.length > FEED_PAGE_SIZE;
  const page = hasMore ? rows.slice(0, FEED_PAGE_SIZE) : rows;
  const nextCursor =
    hasMore && page.length > 0 ? encodeNext(page[page.length - 1]) : null;
  const items = [];
  for (const row of page) items.push(await postJson(db, row, viewerId));
  return { items, nextCursor };
}

/** Cursor tab hot: base64url dari "skor:created_at:id". */
function encodeHotCursor(score: number, createdAt: number, id: string): string {
  return btoa(`${score}:${createdAt}:${id}`)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function decodeHotCursor(
  cursor: string,
): { score: number; createdAt: number; id: string } | null {
  try {
    const b64 =
      cursor.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (cursor.length % 4)) % 4);
    const raw = atob(b64);
    const parts = raw.split(":");
    if (parts.length !== 3) return null;
    const score = Number(parts[0]);
    const createdAt = Number(parts[1]);
    const id = parts[2];
    if (!Number.isFinite(score) || !Number.isFinite(createdAt) || !id) return null;
    return { score, createdAt, id };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// POST /api/users/:id/follow — ikuti (idempotent; sudah mengikuti -> 200)
// ---------------------------------------------------------------------------
app.post("/api/users/:id/follow", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const targetId = c.req.param("id");
  if (targetId === viewerId) {
    return c.json(err("Tidak bisa mengikuti diri sendiri", 400), 400);
  }
  const target = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(targetId)
    .first<UserRow>();
  if (!target || target.status === "suspended" || target.status === "deleted") {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  // Diblokir dua arah -> 404, seolah pengguna tidak ada.
  if (await isBlocked(db, viewerId, target.id)) {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  if (await isFollowing(db, viewerId, target.id)) {
    return c.json({ following: true, followerCount: await followerCountOf(db, target.id) });
  }
  if (!rateLimit(`follow:${viewerId}`, FOLLOWS_PER_DAY, 24 * 60 * 60 * 1000)) {
    return c.json(err("Batas 100 follow per hari tercapai", 429), 429);
  }
  const now = nowSeconds();
  await db
    .prepare("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)")
    .bind(viewerId, target.id, now)
    .run();
  // Baris notifikasi dibuat sekarang; UI notifikasi menyusul tahap 7.
  await db
    .prepare(
      "INSERT INTO notifications (id, user_id, type, actor_id, post_id, comment_id, read_at, created_at) VALUES (?, ?, 'follow', ?, NULL, NULL, NULL, ?)",
    )
    .bind(crypto.randomUUID(), target.id, viewerId, now)
    .run();
  return c.json({ following: true, followerCount: await followerCountOf(db, target.id) });
});

// ---------------------------------------------------------------------------
// DELETE /api/users/:id/follow — berhenti mengikuti (idempotent)
// ---------------------------------------------------------------------------
app.delete("/api/users/:id/follow", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const targetId = c.req.param("id");
  const target = await db
    .prepare("SELECT id FROM users WHERE id = ?")
    .bind(targetId)
    .first<{ id: string }>();
  if (!target) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  await db
    .prepare("DELETE FROM follows WHERE follower_id = ? AND following_id = ?")
    .bind(auth.user.id, targetId)
    .run();
  return c.json({ following: false, followerCount: await followerCountOf(db, targetId) });
});

// ---------------------------------------------------------------------------
// TAHAP 8 — Blokir & bisukan.
// POST /api/users/:id/block|mute — idempotent (sudah ada -> 200).
//   Diri sendiri -> 400; target tak ada / suspended / deleted -> 404
//   (konsisten dengan follow: akun yang tak terlihat tak bisa diblokir).
// DELETE /api/users/:id/block|mute — relasi yang tak ada -> 404. INI
//   PERILAKU YANG DISENGAJA (berbeda dari DELETE follow yang idempotent):
//   frontend memakai 404 untuk membedakan "belum diblokir/dibisukan"
//   dari "berhasil membuka blokir/bisukan".
// Penegakan: isBlocked/canViewPost dipakai profil, detail status,
//   komentar, follow, feed, pencarian, dan notifikasi (tahap 4–7);
//   feed home + jelajah juga menyaring penulis yang dibisukan viewer
//   (lihat GET /api/feed/home dan /api/feed/explore).
// ---------------------------------------------------------------------------
type BlockMuteKind = "block" | "mute";

function blockMuteColumns(kind: BlockMuteKind) {
  // Nama tabel/kolom dari konstanta internal (bukan input pengguna),
  // jadi aman diinterpolasi ke SQL.
  return kind === "block"
    ? { table: "blocks", actorCol: "blocker_id", targetCol: "blocked_id" }
    : { table: "mutes", actorCol: "muter_id", targetCol: "muted_id" };
}

async function blockMuteAction(
  c: Context<{ Bindings: Env }>,
  kind: BlockMuteKind,
  create: boolean,
) {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const targetId = c.req.param("id");
  const label = kind === "block" ? "blokir" : "bisukan";
  if (targetId === viewerId) {
    return c.json(err(`Tidak bisa mem${label} diri sendiri`, 400), 400);
  }
  const target = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(targetId)
    .first<UserRow>();
  if (!target || target.status === "suspended" || target.status === "deleted") {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  const { table, actorCol, targetCol } = blockMuteColumns(kind);
  const key = kind === "block" ? "blocked" : "muted";
  const existing = await db
    .prepare(`SELECT 1 AS x FROM ${table} WHERE ${actorCol} = ? AND ${targetCol} = ?`)
    .bind(viewerId, targetId)
    .first<{ x: number }>();
  if (create) {
    if (!existing) {
      await db
        .prepare(
          `INSERT INTO ${table} (${actorCol}, ${targetCol}, created_at) VALUES (?, ?, ?)`,
        )
        .bind(viewerId, targetId, nowSeconds())
        .run();
    }
    return c.json({ ok: true, [key]: true });
  }
  // DELETE relasi yang tak ada -> 404 (disengaja — lihat catatan di atas).
  if (!existing) {
    return c.json(err(`Pengguna ini belum di${label}`, 404), 404);
  }
  await db
    .prepare(`DELETE FROM ${table} WHERE ${actorCol} = ? AND ${targetCol} = ?`)
    .bind(viewerId, targetId)
    .run();
  return c.json({ ok: true, [key]: false });
}

app.post("/api/users/:id/block", async (c) => blockMuteAction(c, "block", true));
app.delete("/api/users/:id/block", async (c) => blockMuteAction(c, "block", false));
app.post("/api/users/:id/mute", async (c) => blockMuteAction(c, "mute", true));
app.delete("/api/users/:id/mute", async (c) => blockMuteAction(c, "mute", false));

// ---------------------------------------------------------------------------
// GET /api/users/:id/followers | /following — keyset created_at+id, 20/hlm.
// Akun suspended/deleted dikecualikan dari daftar; pemilik profil yang
// memblokir viewer -> 404 (perbaikan B2 tahap 8: pemblokir justru
// mendapat 200 dengan daftar kosong, supaya halaman profilnya tetap bisa
// dimuat untuk membatalkan blokir).
// ---------------------------------------------------------------------------
type FollowListRow = UserRow & { follow_created_at: number };

async function listFollowUsers(
  c: {
    req: { param: (name: string) => string; query: (name: string) => string | undefined };
    json: (data: unknown, status?: number) => Response;
    env: Env;
  },
  kind: "followers" | "following",
) {
  const db = c.env.DB;
  const ownerId = c.req.param("id");
  const owner = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(ownerId)
    .first<UserRow>();
  if (!owner || owner.status === "deleted" || owner.status === "suspended") {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  const auth = await getAuth(c as never);
  const viewerId = auth?.user.id ?? null;
  // Tahap 8 (perbaikan B2): yang diblokir OLEH pemilik -> 404; pemblokir
  // -> 200 dengan daftar kosong (sama seperti daftar status profil).
  if (viewerId && (await isBlockedBy(db, viewerId, owner.id))) {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  if (viewerId && (await isBlocked(db, viewerId, owner.id))) {
    return c.json({ items: [], nextCursor: null });
  }
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const otherCol = kind === "followers" ? "f.follower_id" : "f.following_id";
  const whereCol = kind === "followers" ? "f.following_id" : "f.follower_id";
  const args: unknown[] = [ownerId];
  let cursorSql = "";
  if (cursor) {
    cursorSql = ` AND (f.created_at < ? OR (f.created_at = ? AND ${otherCol} < ?))`;
    args.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db
    .prepare(
      `SELECT u.*, f.created_at AS follow_created_at FROM follows f JOIN users u ON u.id = ${otherCol} WHERE ${whereCol} = ? AND u.status = 'active'${cursorSql} ORDER BY f.created_at DESC, ${otherCol} DESC LIMIT 21`,
    )
    .bind(...args)
    .all<FollowListRow>();
  const items = rows.results ?? [];
  const hasMore = items.length > FEED_PAGE_SIZE;
  const page = hasMore ? items.slice(0, FEED_PAGE_SIZE) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].follow_created_at, page[page.length - 1].id)
      : null;
  const out = [];
  for (const row of page) out.push(await publicUserJson(db, row, viewerId));
  return c.json({ items: out, nextCursor });
}

app.get("/api/users/:id/followers", async (c) => listFollowUsers(c, "followers"));
app.get("/api/users/:id/following", async (c) => listFollowUsers(c, "following"));

// ---------------------------------------------------------------------------
// GET /api/feed/home?cursor= — auth wajib. Status sendiri (semua visibilitas)
// + status orang yang diikuti (publik + followers). Kecuali soft-delete,
// diblokir dua arah, dan dibisukan viewer.
// ---------------------------------------------------------------------------
app.get("/api/feed/home", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const args: unknown[] = [viewerId, viewerId, viewerId, viewerId, viewerId];
  let cursorSql = "";
  if (cursor) {
    cursorSql = " AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))";
    args.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db
    .prepare(
      `${POST_SELECT} WHERE p.deleted_at IS NULL AND u.status = 'active' AND (p.user_id = ? OR (p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?) AND p.visibility IN ('public', 'followers'))) AND p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?) AND p.user_id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?) AND p.user_id NOT IN (SELECT muted_id FROM mutes WHERE muter_id = ?)${cursorSql} ORDER BY p.created_at DESC, p.id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<PostRow>();
  return c.json(
    await postPageResponse(db, rows.results ?? [], viewerId, (last) =>
      encodeCursor(last.created_at, last.id),
    ),
  );
});

// ---------------------------------------------------------------------------
// GET /api/feed/explore?tab=latest|hot&cursor=&topic= — HANYA status publik.
// latest = terbaru dulu; hot = (reaksi+komentar) terbanyak 24 jam terakhir,
// terbaru sebagai tie-break. Kecuali soft-delete, diblokir dua arah, dibisukan.
// Boleh anonim (tanpa filter blokir/bisu bila tidak ada viewer).
// topic (tahap 3b): filter topik bebas — cocok persis, case-insensitive;
// tanpa topic, perilaku tidak berubah.
// ---------------------------------------------------------------------------
app.get("/api/feed/explore", async (c) => {
  const db = c.env.DB;
  const tab = c.req.query("tab") ?? "latest";
  if (tab !== "latest" && tab !== "hot") {
    return c.json(err("tab harus latest atau hot", 400), 400);
  }
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  const now = nowSeconds();
  const filters: string[] = [
    "p.deleted_at IS NULL",
    "p.visibility = 'public'",
    // Tahap 8: penulis suspended tidak muncul di jelajah (juga tidak di
    // beranda — lihat GET /api/feed/home; u = penulis via POST_SELECT).
    "u.status = 'active'",
  ];
  const args: unknown[] = [];
  if (viewerId) {
    filters.push("p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)");
    filters.push("p.user_id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)");
    filters.push("p.user_id NOT IN (SELECT muted_id FROM mutes WHERE muter_id = ?)");
    args.push(viewerId, viewerId, viewerId);
  }
  const topicParam = (c.req.query("topic") ?? "").trim();
  if (topicParam) {
    filters.push("LOWER(p.topic) = ?");
    args.push(topicParam.toLowerCase());
  }
  if (tab === "hot") {
    filters.push("p.created_at >= ?");
    args.push(now - 24 * 60 * 60);
  }
  const cursorParam = c.req.query("cursor");
  if (tab === "latest") {
    let cursor: { createdAt: number; id: string } | null = null;
    if (cursorParam) {
      cursor = decodeCursor(cursorParam);
      if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
    }
    let cursorSql = "";
    if (cursor) {
      cursorSql = " AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))";
      args.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const rows = await db
      .prepare(
        `${POST_SELECT} WHERE ${filters.join(" AND ")}${cursorSql} ORDER BY p.created_at DESC, p.id DESC LIMIT 21`,
      )
      .bind(...args)
      .all<PostRow>();
    return c.json(
      await postPageResponse(db, rows.results ?? [], viewerId, (last) =>
        encodeCursor(last.created_at, last.id),
      ),
    );
  }
  // tab === "hot"
  let hotCursor: { score: number; createdAt: number; id: string } | null = null;
  if (cursorParam) {
    hotCursor = decodeHotCursor(cursorParam);
    if (!hotCursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  let cursorSql = "";
  if (hotCursor) {
    cursorSql =
      " AND ((p.reaction_count + p.comment_count) < ? OR ((p.reaction_count + p.comment_count) = ? AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))))";
    args.push(
      hotCursor.score,
      hotCursor.score,
      hotCursor.createdAt,
      hotCursor.createdAt,
      hotCursor.id,
    );
  }
  const rows = await db
    .prepare(
      `${POST_SELECT} WHERE ${filters.join(" AND ")}${cursorSql} ORDER BY (p.reaction_count + p.comment_count) DESC, p.created_at DESC, p.id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<PostRow>();
  return c.json(
    await postPageResponse(db, rows.results ?? [], viewerId, (last) =>
      encodeHotCursor(last.reaction_count + last.comment_count, last.created_at, last.id),
    ),
  );
});

// ---------------------------------------------------------------------------
// GET /api/search/users?q= — cari display_name/username (LIKE case-insensitive).
// q kosong -> []. Kecuali suspended/deleted dan yang memblokir/diblokir viewer.
// Boleh anonim (tanpa filter blokir).
// ---------------------------------------------------------------------------
app.get("/api/search/users", async (c) => {
  const db = c.env.DB;
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (!q) return c.json({ users: [] });
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  const escaped = q
    .toLowerCase()
    .replace(/\\/g, "\\\\")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_");
  const pattern = `%${escaped}%`;
  const args: unknown[] = [pattern, pattern];
  let blockSql = "";
  if (viewerId) {
    blockSql =
      " AND u.id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?) AND u.id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)";
    args.push(viewerId, viewerId);
  }
  const rows = await db
    .prepare(
      `SELECT * FROM users u WHERE u.status = 'active' AND (LOWER(u.display_name) LIKE ? ESCAPE '\\' OR LOWER(u.username) LIKE ? ESCAPE '\\')${blockSql} ORDER BY u.username ASC LIMIT 20`,
    )
    .bind(...args)
    .all<UserRow>();
  const users = [];
  for (const row of rows.results ?? []) {
    users.push(await publicUserJson(db, row, viewerId));
  }
  return c.json({ users });
});

// ---------------------------------------------------------------------------
// TAHAP 5+6 — Komentar & reaksi (blueprint §3.6, §3.7).
//
// KEPUTUSAN URUTAN (didokumentasikan di sini, bukan di PLAN — kontrak API):
// - Komentar tingkat atas diurutkan TERBARU dulu (konsisten dengan feed),
//   paginasi kursor keyset (created_at DESC, id DESC), 20/halaman.
// - Balasan di dalam tiap thread diurutkan TERLAMA dulu (percakapan terbaca
//   berurutan), maks 50 balasan per thread, tanpa paginasi.
// - Komentar yang di-soft-delete TIDAK muncul di daftar — KECUALI bila masih
//   punya balasan yang hidup: thread-nya tetap tampil dengan induk berupa
//   "tombstone" (content "[Komentar ini telah dihapus]") supaya balasannya
//   tidak hilang begitu saja. Balasan atas komentar yang terhapus tetap
//   tampil dengan replyTo menunjuk penulis aslinya.
// - Balasan atas balasan disimpan DATAR: parent_id = komentar tingkat atas,
//   reply_to_user_id = penulis komentar yang dibalas langsung (kolom baru
//   migrasi 0003). Bila balasan langsung atas komentar tingkat atas,
//   reply_to_user_id NULL dan replyTo diambil dari penulis induk.
// - Notifikasi dibuat sekarang (baris DB); UI notifikasi menyusul tahap 7.
//   Dedupe: satu baris per (user, type, actor, post, comment); sebutan
//   @username dilewati bila pengguna itu sudah dapat notifikasi 'reply'
//   untuk komentar yang sama; reaksi hanya memberi notifikasi pada reaksi
//   PERTAMA dari aktor itu pada target itu (ganti tipe tidak membuat baru).
// ---------------------------------------------------------------------------
const COMMENTS_PAGE_SIZE = 20;
const MAX_REPLIES_PER_THREAD = 50;
const COMMENTS_PER_HOUR = 60;
const REACTIONS_PER_HOUR = 120;
const REACTION_TYPES = ["suka", "peluk", "semangat", "aku-juga"] as const;

type CommentRow = {
  id: string;
  post_id: string;
  user_id: string;
  parent_id: string | null;
  reply_to_user_id: string | null;
  content: string;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
  author_id: string;
  author_display_name: string;
  author_username: string;
  author_avatar_key: string | null;
  reply_to_username: string | null;
  reply_to_display_name: string | null;
  parent_author_username: string | null;
  parent_author_display_name: string | null;
};

const COMMENT_SELECT = `SELECT c.*, u.id AS author_id, u.display_name AS author_display_name,
  u.username AS author_username, u.avatar_key AS author_avatar_key,
  rtu.username AS reply_to_username, rtu.display_name AS reply_to_display_name,
  pu.username AS parent_author_username, pu.display_name AS parent_author_display_name
  FROM comments c JOIN users u ON u.id = c.user_id
  LEFT JOIN users rtu ON rtu.id = c.reply_to_user_id
  LEFT JOIN comments pc ON pc.id = c.parent_id
  LEFT JOIN users pu ON pu.id = pc.user_id`;

/** Bentuk Comment publik (kontrak tahap 5). */
function commentJson(row: CommentRow) {
  let replyTo: { username: string; displayName: string } | null = null;
  if (row.reply_to_username && row.reply_to_display_name) {
    // Balasan atas balasan: yang dibalas langsung disimpan di reply_to_user_id.
    replyTo = { username: row.reply_to_username, displayName: row.reply_to_display_name };
  } else if (row.parent_id && row.parent_author_username && row.parent_author_display_name) {
    // Balasan langsung: yang dibalas adalah penulis komentar induk.
    replyTo = {
      username: row.parent_author_username,
      displayName: row.parent_author_display_name,
    };
  }
  return {
    id: row.id,
    postId: row.post_id,
    author: {
      id: row.author_id,
      displayName: row.author_display_name,
      username: row.author_username,
      avatarKey: row.author_avatar_key ?? null,
    },
    parentId: row.parent_id ?? null,
    replyTo,
    content: row.content,
    createdAt: row.created_at,
    editedAt: row.edited_at ?? null,
  };
}

type NotificationInput = {
  userId: string;
  type: "follow" | "reaction" | "comment" | "reply" | "mention" | "dm";
  actorId: string;
  postId: string | null;
  commentId: string | null;
  /** Tahap 8b — DM: id percakapan notifikasi ini (NULL untuk tipe lain). */
  conversationId?: string | null;
};

/**
 * Sisipkan baris notifikasi bila belum ada baris yang sama persis
 * (dedupe per user + type + actor + post + comment). Mengembalikan true
 * bila baris baru dibuat. Penyisipan dilakukan dalam SATU pernyataan
 * (INSERT ... SELECT ... WHERE NOT EXISTS) supaya dua request paralel
 * yang membuat notifikasi yang sama tidak bisa lolos berbarengan
 * (cek-lalu-sisip biasa balapan di situ).
 *
 * Pengecualian tahap 8b — tipe 'dm': SATU BARIS PER PESAN, tanpa dedupe.
 * Setiap pesan DM adalah peristiwa baru (waktu + isi berbeda) dan badge
 * belum dibaca harus bertambah per pesan; dedupe per percakapan akan
 * menahan notifikasi kedua dst. (dan menampilkan createdAt basi).
 */
async function insertNotification(db: D1Database, n: NotificationInput): Promise<boolean> {
  const conversationId = n.conversationId ?? null;
  if (n.type === "dm") {
    const inserted = await db
      .prepare(
        `INSERT INTO notifications (id, user_id, type, actor_id, post_id, comment_id, conversation_id, read_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        n.userId,
        n.type,
        n.actorId,
        n.postId,
        n.commentId,
        conversationId,
        nowSeconds(),
      )
      .run();
    return (inserted.meta?.changes ?? 0) > 0;
  }
  const conds: string[] = ["user_id = ?", "type = ?", "actor_id = ?"];
  const args: unknown[] = [n.userId, n.type, n.actorId];
  if (n.postId === null) {
    conds.push("post_id IS NULL");
  } else {
    conds.push("post_id = ?");
    args.push(n.postId);
  }
  if (n.commentId === null) {
    conds.push("comment_id IS NULL");
  } else {
    conds.push("comment_id = ?");
    args.push(n.commentId);
  }
  // Tipe non-DM tidak pernah membawa conversation_id.
  conds.push("conversation_id IS NULL");
  const inserted = await db
    .prepare(
      `INSERT INTO notifications (id, user_id, type, actor_id, post_id, comment_id, conversation_id, read_at, created_at)
       SELECT ?, ?, ?, ?, ?, ?, NULL, NULL, ? WHERE NOT EXISTS (
         SELECT 1 FROM notifications WHERE ${conds.join(" AND ")}
       )`,
    )
    .bind(
      crypto.randomUUID(),
      n.userId,
      n.type,
      n.actorId,
      n.postId,
      n.commentId,
      nowSeconds(),
      ...args,
    )
    .run();
  return (inserted.meta?.changes ?? 0) > 0;
}

/** Sebutan @username di isi komentar (unik, huruf kecil). */
const MENTION_RE = /(?:^|[\s(.,;:!?])@([a-z][a-z0-9_]{2,30})/g;

function parseMentions(content: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of content.matchAll(MENTION_RE)) {
    const u = m[1].toLowerCase();
    if (!seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// GET /api/posts/:id/comments?cursor= — thread komentar (boleh anonim bila
// status publik). Status tak ada / tak bisa dilihat / soft-delete -> 404.
// ---------------------------------------------------------------------------
app.get("/api/posts/:id/comments", async (c) => {
  const db = c.env.DB;
  const postId = c.req.param("id");
  const post = await fetchPost(db, postId);
  if (!post || post.deleted_at !== null) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  if (!(await canViewPost(db, viewerId, post))) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const args: unknown[] = [postId];
  let cursorSql = "";
  if (cursor) {
    cursorSql = " AND (c.created_at < ? OR (c.created_at = ? AND c.id < ?))";
    args.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db
    .prepare(
      // Tahap 9: komentar penulis non-'active' (suspended / dalam masa
      // tenggang hapus akun) tidak tampil — sama seperti statusnya yang
      // sudah disembunyikan feed/profil via u.status='active'.
      `${COMMENT_SELECT} WHERE c.post_id = ? AND c.parent_id IS NULL AND u.status = 'active'${cursorSql} ORDER BY c.created_at DESC, c.id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<CommentRow>();
  const items = rows.results ?? [];
  const hasMore = items.length > COMMENTS_PAGE_SIZE;
  const page = hasMore ? items.slice(0, COMMENTS_PAGE_SIZE) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].created_at, page[page.length - 1].id)
      : null;
  const threads = [];
  for (const row of page) {
    const replies = await db
      .prepare(
        `${COMMENT_SELECT} WHERE c.post_id = ? AND c.parent_id = ? AND c.deleted_at IS NULL AND u.status = 'active' ORDER BY c.created_at ASC, c.id ASC LIMIT ?`,
      )
      .bind(postId, row.id, MAX_REPLIES_PER_THREAD)
      .all<CommentRow>();
    const replyRows = replies.results ?? [];
    // Induk terhapus tanpa balasan hidup: tidak tampil sama sekali.
    if (row.deleted_at !== null && replyRows.length === 0) continue;
    // Induk terhapus DENGAN balasan hidup: tampil sebagai tombstone supaya
    // balasannya tetap terbaca (lihat catatan di kepala bagian ini).
    const parent =
      row.deleted_at !== null
        ? { ...commentJson(row), content: "[Komentar ini telah dihapus]" }
        : commentJson(row);
    threads.push({ ...parent, replies: replyRows.map(commentJson) });
  }
  return c.json({ items: threads, nextCursor });
});

// ---------------------------------------------------------------------------
// POST /api/posts/:id/comments — buat komentar / balasan (auth, HANYA JSON).
// ---------------------------------------------------------------------------
app.post("/api/posts/:id/comments", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  // Komentar hanya teks: tolak multipart di server, bukan sekadar di UI.
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    return c.json(err("Komentar hanya berupa teks, lampiran tidak diizinkan", 400), 400);
  }
  const body = await readJson(c);
  for (const f of FILEISH_FIELDS) {
    if (body[f] !== undefined) {
      return c.json(err("Komentar hanya berupa teks, lampiran tidak diizinkan", 400), 400);
    }
  }
  const db = c.env.DB;
  const postId = c.req.param("id");
  const post = await fetchPost(db, postId);
  if (!post || post.deleted_at !== null) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  const viewerId = auth.user.id;
  // canViewPost sudah menolak dua arah blokir -> 404 (seolah status tak ada).
  if (!(await canViewPost(db, viewerId, post))) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  if (post.comments_enabled !== 1) {
    return c.json(err("Komentar dimatikan pemilik status", 403), 403);
  }
  if (!rateLimit(`comments:${viewerId}`, COMMENTS_PER_HOUR, 60 * 60 * 1000)) {
    return c.json(err("Batas 60 komentar per jam tercapai", 429), 429);
  }
  const contentCheck = validateCommentContent(body.content);
  if (!contentCheck.ok) return c.json(err(contentCheck.error!, 400), 400);
  const content = body.content as string;
  const now = nowSeconds();
  // Akun berumur < 7 hari tidak boleh memasang tautan (sama seperti status).
  if (
    now - auth.user.created_at < ACCOUNT_MIN_AGE_FOR_LINKS_SEC &&
    containsUrl(content)
  ) {
    return c.json(err("Akun baru belum bisa memasang tautan (minimal 7 hari)", 400), 400);
  }
  // parentId: harus komentar yang sudah ada DI status yang sama (dan belum
  // terhapus). Balasan atas balasan DIRATAKAN ke induk tingkat atas.
  let parentId: string | null = null;
  let replyToUserId: string | null = null;
  let directParent: CommentRow | null = null;
  if (body.parentId !== undefined && body.parentId !== null) {
    if (typeof body.parentId !== "string" || !body.parentId) {
      return c.json(err("parentId tidak valid", 400), 400);
    }
    directParent = await db
      .prepare(`${COMMENT_SELECT} WHERE c.id = ? AND c.post_id = ? AND c.deleted_at IS NULL`)
      .bind(body.parentId, postId)
      .first<CommentRow>();
    if (!directParent) {
      return c.json(err("Komentar induk tidak ditemukan di status ini", 400), 400);
    }
    if (directParent.parent_id === null) {
      parentId = directParent.id;
      replyToUserId = null; // replyTo = penulis induk (diambil dari parent_id).
    } else {
      parentId = directParent.parent_id;
      replyToUserId = directParent.user_id;
    }
  }
  const commentId = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO comments (id, post_id, user_id, parent_id, reply_to_user_id, content, created_at, edited_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)",
    )
    .bind(commentId, postId, viewerId, parentId, replyToUserId, content, now)
    .run();
  await db
    .prepare("UPDATE posts SET comment_count = comment_count + 1 WHERE id = ?")
    .bind(postId)
    .run();
  // Tahap 8 — filter kata kasar/SARA (sama seperti status): komentar TETAP
  // terkirim, tetapi masuk antrean admin sebagai reports (reason 'filter').
  const commentProfanity = detectProfanity(content);
  if (commentProfanity.length > 0) {
    await insertSystemReport(
      db,
      viewerId,
      "comment",
      commentId,
      "filter",
      `Otomatis: filter mendeteksi kategori: ${commentProfanity.join(", ")}`,
    );
  }
  // Notifikasi (baris dibuat sekarang; UI tahap 7). Jangan notifikasi diri
  // sendiri. Komentar tingkat atas -> 'comment' ke pemilik status. Balasan
  // -> 'reply' ke penulis komentar yang dibalas langsung; bila pemilik
  // status orang lain (bukan penulis induk & bukan aktor), ia tetap dapat
  // 'comment' karena ada komentar baru di statusnya.
  if (parentId === null) {
    if (post.user_id !== viewerId) {
      await insertNotification(db, {
        userId: post.user_id,
        type: "comment",
        actorId: viewerId,
        postId,
        commentId,
      });
    }
  } else {
    if (directParent && directParent.user_id !== viewerId) {
      await insertNotification(db, {
        userId: directParent.user_id,
        type: "reply",
        actorId: viewerId,
        postId,
        commentId,
      });
    }
    if (
      post.user_id !== viewerId &&
      (!directParent || directParent.user_id !== post.user_id)
    ) {
      await insertNotification(db, {
        userId: post.user_id,
        type: "comment",
        actorId: viewerId,
        postId,
        commentId,
      });
    }
  }
  // Sebutan @username -> 'mention' (lewati diri sendiri; lewati yang sudah
  // dapat 'reply' untuk komentar yang sama; dedupe per (user, type, comment)).
  const mentioned = parseMentions(content);
  if (mentioned.length > 0) {
    const placeholders = mentioned.map(() => "?").join(",");
    const users = await db
      .prepare(
        `SELECT id FROM users WHERE username IN (${placeholders}) AND status = 'active'`,
      )
      .bind(...mentioned)
      .all<{ id: string }>();
    for (const u of users.results ?? []) {
      if (u.id === viewerId) continue;
      const gotReply = await db
        .prepare(
          "SELECT 1 AS x FROM notifications WHERE user_id = ? AND type = 'reply' AND comment_id = ? LIMIT 1",
        )
        .bind(u.id, commentId)
        .first<{ x: number }>();
      if (gotReply) continue;
      await insertNotification(db, {
        userId: u.id,
        type: "mention",
        actorId: viewerId,
        postId,
        commentId,
      });
    }
  }
  const row = await db
    .prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
    .bind(commentId)
    .first<CommentRow>();
  if (!row) return c.json(err("Gagal membuat komentar", 500), 500);
  return c.json({ comment: commentJson(row) }, 201);
});

// ---------------------------------------------------------------------------
// PATCH /api/comments/:id — edit komentar (pemilik saja; bukan pemilik -> 404)
// ---------------------------------------------------------------------------
app.patch("/api/comments/:id", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    return c.json(err("Komentar hanya berupa teks, lampiran tidak diizinkan", 400), 400);
  }
  const body = await readJson(c);
  for (const f of FILEISH_FIELDS) {
    if (body[f] !== undefined) {
      return c.json(err("Komentar hanya berupa teks, lampiran tidak diizinkan", 400), 400);
    }
  }
  const db = c.env.DB;
  const row = await db
    .prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
    .bind(c.req.param("id"))
    .first<CommentRow>();
  if (!row || row.deleted_at !== null || row.user_id !== auth.user.id) {
    return c.json(err("Komentar tidak ditemukan", 404), 404);
  }
  const check = validateCommentContent(body.content);
  if (!check.ok) return c.json(err(check.error!, 400), 400);
  await db
    .prepare("UPDATE comments SET content = ?, edited_at = ? WHERE id = ?")
    .bind(body.content as string, nowSeconds(), row.id)
    .run();
  const updated = await db
    .prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
    .bind(row.id)
    .first<CommentRow>();
  if (!updated) return c.json(err("Komentar tidak ditemukan", 404), 404);
  return c.json({ comment: commentJson(updated) });
});

// ---------------------------------------------------------------------------
// DELETE /api/comments/:id — hapus komentar (soft delete). Pemilik komentar
// ATAU pemilik status (moderasi mandiri); selain itu -> 404.
// ---------------------------------------------------------------------------
app.delete("/api/comments/:id", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const row = await db
    .prepare(
      "SELECT c.*, p.user_id AS post_user_id FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ?",
    )
    .bind(c.req.param("id"))
    .first<CommentRow & { post_user_id: string }>();
  if (
    !row ||
    row.deleted_at !== null ||
    (row.user_id !== auth.user.id && row.post_user_id !== auth.user.id)
  ) {
    return c.json(err("Komentar tidak ditemukan", 404), 404);
  }
  await db
    .prepare("UPDATE comments SET deleted_at = ? WHERE id = ?")
    .bind(nowSeconds(), row.id)
    .run();
  await db
    .prepare("UPDATE posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?")
    .bind(row.post_id)
    .run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// TAHAP 6 — Reaksi suportif (blueprint §3.7): Suka, Peluk, Semangat, Aku juga.
// Satu reaksi per pengguna per target (unik user+target di skema); ganti tipe
// = update baris yang sama. posts.reaction_count hanya untuk target post
// (komentar tidak punya counter — dihitung saat baca).
// ---------------------------------------------------------------------------
type ReactionCounts = {
  suka: number;
  peluk: number;
  semangat: number;
  akuJuga: number;
  total: number;
};

async function reactionCounts(
  db: D1Database,
  targetType: string,
  targetId: string,
): Promise<ReactionCounts> {
  const rows = await db
    .prepare(
      "SELECT type, COUNT(*) AS n FROM reactions WHERE target_type = ? AND target_id = ? GROUP BY type",
    )
    .bind(targetType, targetId)
    .all<{ type: string; n: number }>();
  const counts: ReactionCounts = { suka: 0, peluk: 0, semangat: 0, akuJuga: 0, total: 0 };
  for (const r of rows.results ?? []) {
    if (r.type === "suka") counts.suka = r.n;
    else if (r.type === "peluk") counts.peluk = r.n;
    else if (r.type === "semangat") counts.semangat = r.n;
    else if (r.type === "aku-juga") counts.akuJuga = r.n;
  }
  counts.total = counts.suka + counts.peluk + counts.semangat + counts.akuJuga;
  return counts;
}

/**
 * Resolve target reaksi. null bila target tak ada / terhapus / tak bisa
 * dilihat viewer (canViewPost pada post induknya). Untuk target comment,
 * post induknya yang menentukan hak lihat.
 */
async function resolveReactionTarget(
  db: D1Database,
  viewerId: string | null,
  targetType: string,
  targetId: string,
): Promise<{ post: PostRow; comment: CommentRow | null } | null> {
  if (targetType === "post") {
    const post = await fetchPost(db, targetId);
    if (!post || post.deleted_at !== null) return null;
    if (!(await canViewPost(db, viewerId, post))) return null;
    return { post, comment: null };
  }
  const comment = await db
    .prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
    .bind(targetId)
    .first<CommentRow>();
  if (!comment || comment.deleted_at !== null) return null;
  const post = await fetchPost(db, comment.post_id);
  if (!post || post.deleted_at !== null) return null;
  if (!(await canViewPost(db, viewerId, post))) return null;
  return { post, comment };
}

// ---------------------------------------------------------------------------
// PUT /api/reactions — beri / ganti reaksi (auth, JSON).
// ---------------------------------------------------------------------------
app.put("/api/reactions", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const body = await readJson(c);
  const targetType = body.targetType;
  const targetId = body.targetId;
  const type = body.type;
  if (targetType !== "post" && targetType !== "comment") {
    return c.json(err("targetType harus post atau comment", 400), 400);
  }
  if (typeof targetId !== "string" || !targetId) {
    return c.json(err("targetId wajib diisi", 400), 400);
  }
  if (typeof type !== "string" || !(REACTION_TYPES as readonly string[]).includes(type)) {
    return c.json(err("type reaksi tidak valid", 400), 400);
  }
  if (!rateLimit(`reactions:${auth.user.id}`, REACTIONS_PER_HOUR, 60 * 60 * 1000)) {
    return c.json(err("Batas 120 reaksi per jam tercapai", 429), 429);
  }
  const db = c.env.DB;
  const target = await resolveReactionTarget(db, auth.user.id, targetType, targetId);
  if (!target) return c.json(err("Target tidak ditemukan", 404), 404);
  const now = nowSeconds();
  const existing = await db
    .prepare(
      "SELECT type FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?",
    )
    .bind(auth.user.id, targetType, targetId)
    .first<{ type: string }>();
  let isNew = !existing;
  if (existing) {
    if (existing.type !== type) {
      await db
        .prepare(
          "UPDATE reactions SET type = ?, created_at = ? WHERE user_id = ? AND target_type = ? AND target_id = ?",
        )
        .bind(type, now, auth.user.id, targetType, targetId)
        .run();
    }
  } else {
    try {
      await db
        .prepare(
          "INSERT INTO reactions (user_id, target_type, target_id, type, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(auth.user.id, targetType, targetId, type, now)
        .run();
      if (targetType === "post") {
        await db
          .prepare("UPDATE posts SET reaction_count = reaction_count + 1 WHERE id = ?")
          .bind(targetId)
          .run();
      }
    } catch (e) {
      // Balapan: request paralel yang sama menyisipkan reaksi ini di antara
      // SELECT dan INSERT (UNIQUE user+target). Baca ulang: baris itu kini
      // ada — perlakukan sebagai reaksi yang sudah ada (ganti tipe bila
      // beda, TANPA +counter dan TANPA notifikasi baru). Bila baris tetap
      // tidak ada, galatnya bukan soal balapan — lempar ulang.
      isNew = false;
      const raced = await db
        .prepare(
          "SELECT type FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?",
        )
        .bind(auth.user.id, targetType, targetId)
        .first<{ type: string }>();
      if (!raced) throw e;
      if (raced.type !== type) {
        await db
          .prepare(
            "UPDATE reactions SET type = ?, created_at = ? WHERE user_id = ? AND target_type = ? AND target_id = ?",
          )
          .bind(type, now, auth.user.id, targetType, targetId)
          .run();
      }
    }
  }
  // Notifikasi 'reaction' hanya pada reaksi PERTAMA aktor itu pada target
  // ini (ganti tipe tidak membuat baris baru); abaikan bila diri sendiri.
  if (isNew) {
    const ownerId = targetType === "post" ? target.post.user_id : target.comment!.user_id;
    if (ownerId !== auth.user.id) {
      await insertNotification(db, {
        userId: ownerId,
        type: "reaction",
        actorId: auth.user.id,
        postId: target.post.id,
        commentId: targetType === "comment" ? targetId : null,
      });
    }
  }
  return c.json({
    myReaction: type,
    counts: await reactionCounts(db, targetType, targetId),
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/reactions — cabut reaksi (auth, JSON). Tidak ada reaksi ->
// tetap 200 (idempotent). Target tak ada / tak bisa dilihat -> 404
// (konsisten dengan PUT/GET: reaksi pada target yang tak terlihat tidak
// bisa dimanipulasi).
// ---------------------------------------------------------------------------
app.delete("/api/reactions", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const body = await readJson(c);
  const targetType = body.targetType;
  const targetId = body.targetId;
  if (targetType !== "post" && targetType !== "comment") {
    return c.json(err("targetType harus post atau comment", 400), 400);
  }
  if (typeof targetId !== "string" || !targetId) {
    return c.json(err("targetId wajib diisi", 400), 400);
  }
  const db = c.env.DB;
  const target = await resolveReactionTarget(db, auth.user.id, targetType, targetId);
  if (!target) return c.json(err("Target tidak ditemukan", 404), 404);
  const existing = await db
    .prepare(
      "SELECT 1 AS x FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?",
    )
    .bind(auth.user.id, targetType, targetId)
    .first<{ x: number }>();
  if (existing) {
    await db
      .prepare(
        "DELETE FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?",
      )
      .bind(auth.user.id, targetType, targetId)
      .run();
    if (targetType === "post") {
      await db
        .prepare("UPDATE posts SET reaction_count = MAX(0, reaction_count - 1) WHERE id = ?")
        .bind(targetId)
        .run();
    }
  }
  return c.json({
    myReaction: null,
    counts: await reactionCounts(db, targetType, targetId),
  });
});

// ---------------------------------------------------------------------------
// GET /api/reactions?targetType=&targetId= — hitungan + reaksi viewer.
// Boleh anonim (myReaction null). Target tak bisa dilihat -> 404.
// ---------------------------------------------------------------------------
app.get("/api/reactions", async (c) => {
  const targetType = c.req.query("targetType");
  const targetId = c.req.query("targetId");
  if (targetType !== "post" && targetType !== "comment") {
    return c.json(err("targetType harus post atau comment", 400), 400);
  }
  if (!targetId) return c.json(err("targetId wajib diisi", 400), 400);
  const db = c.env.DB;
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  const target = await resolveReactionTarget(db, viewerId, targetType, targetId);
  if (!target) return c.json(err("Target tidak ditemukan", 404), 404);
  let myReaction: string | null = null;
  if (viewerId) {
    const r = await db
      .prepare(
        "SELECT type FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?",
      )
      .bind(viewerId, targetType, targetId)
      .first<{ type: string }>();
    myReaction = r?.type ?? null;
  }
  return c.json({ counts: await reactionCounts(db, targetType, targetId), myReaction });
});

// ---------------------------------------------------------------------------
// GET /api/reactions/users?targetType=&targetId=&type=&cursor= — siapa yang
// bereaksi, terbaru dulu, 20/halaman. type opsional (tanpa type = semua).
// Target tak bisa dilihat -> 404.
// ---------------------------------------------------------------------------
app.get("/api/reactions/users", async (c) => {
  const targetType = c.req.query("targetType");
  const targetId = c.req.query("targetId");
  const type = c.req.query("type");
  if (targetType !== "post" && targetType !== "comment") {
    return c.json(err("targetType harus post atau comment", 400), 400);
  }
  if (!targetId) return c.json(err("targetId wajib diisi", 400), 400);
  if (type !== undefined && !(REACTION_TYPES as readonly string[]).includes(type)) {
    return c.json(err("type reaksi tidak valid", 400), 400);
  }
  const db = c.env.DB;
  const auth = await getAuth(c);
  const viewerId = auth?.user.id ?? null;
  const target = await resolveReactionTarget(db, viewerId, targetType, targetId);
  if (!target) return c.json(err("Target tidak ditemukan", 404), 404);
  // Cursor reaksi: base64url dari "created_at:user_id" (keyset, terbaru dulu).
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; userId: string } | null = null;
  if (cursorParam) {
    try {
      const b64 =
        cursorParam.replace(/-/g, "+").replace(/_/g, "/") +
        "=".repeat((4 - (cursorParam.length % 4)) % 4);
      const raw = atob(b64);
      const idx = raw.indexOf(":");
      const createdAt = Number(raw.slice(0, idx));
      const userId = raw.slice(idx + 1);
      if (idx <= 0 || !Number.isFinite(createdAt) || !userId) throw new Error("bad cursor");
      cursor = { createdAt, userId };
    } catch {
      return c.json(err("Cursor tidak valid", 400), 400);
    }
  }
  const args: unknown[] = [targetType, targetId];
  let typeSql = "";
  if (type !== undefined) {
    typeSql = " AND r.type = ?";
    args.push(type);
  }
  let cursorSql = "";
  if (cursor) {
    cursorSql = " AND (r.created_at < ? OR (r.created_at = ? AND r.user_id < ?))";
    args.push(cursor.createdAt, cursor.createdAt, cursor.userId);
  }
  const rows = await db
    .prepare(
      `SELECT u.*, r.created_at AS reaction_created_at FROM reactions r JOIN users u ON u.id = r.user_id WHERE r.target_type = ? AND r.target_id = ? AND u.status = 'active'${typeSql}${cursorSql} ORDER BY r.created_at DESC, r.user_id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<UserRow & { reaction_created_at: number }>();
  const items = rows.results ?? [];
  const hasMore = items.length > 20;
  const page = hasMore ? items.slice(0, 20) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? btoa(`${page[page.length - 1].reaction_created_at}:${page[page.length - 1].id}`)
          .replace(/\+/g, "-")
          .replace(/\//g, "_")
          .replace(/=/g, "")
      : null;
  const users = [];
  for (const row of page) users.push(await publicUserJson(db, row, viewerId));
  return c.json({ users, nextCursor });
});

// ---------------------------------------------------------------------------
// Tahap 7 — Notifikasi.
// GET /api/notifications?cursor= — auth wajib. Notifikasi milik viewer saja,
// terbaru dulu, 20/halaman (cursor keyset created_at:id seperti feed).
// Respons: { notifications, nextCursor, unreadCount }.
//   notifications: [{ id, type, actor: { id, displayName, username,
//     avatarUrl } | null, postId, commentId, readAt, createdAt }]
//   actor null bila actor_id null (tidak terjadi di praktik — semua
//   insertNotification tahap 4–6 selalu mengisi actor_id).
//   unreadCount = jumlah notifikasi viewer yang read_at IS NULL, dengan
//   filter bisu/blokir yang SAMA seperti daftar (supaya badge cocok
//   dengan daftar — perbaikan B1 tahap 7).
// Filter: notifikasi dari aktor yang dibisukan viewer (mutes) atau diblokir
// dua arah (blocks) TIDAK dikembalikan. Dipakai NOT EXISTS (bukan NOT IN)
// supaya baris dengan actor_id NULL tetap lolos filter.
// POST /api/notifications/read — auth wajib. Body { ids?: string[] }:
//   ids diberikan -> tandai hanya id-id itu (milik viewer saja);
//   ids = [] (array kosong) -> tidak menandai apa-apa;
//   tanpa ids -> tandai SEMUA notifikasi viewer. Kembalikan { unreadCount }
//   (sisa belum dibaca, dengan filter bisu/blokir yang sama).
//   Id yang tidak ada / bukan milik viewer diabaikan
//   diam-diam (jangan bocorkan keberadaan data orang lain).
// ---------------------------------------------------------------------------
const NOTIFICATIONS_PAGE_SIZE = 20;

type NotificationRow = {
  id: string;
  user_id: string;
  type: "follow" | "reaction" | "comment" | "reply" | "mention" | "dm";
  actor_id: string | null;
  post_id: string | null;
  comment_id: string | null;
  /** Tahap 8b — DM: id percakapan (NULL untuk tipe lain). */
  conversation_id: string | null;
  read_at: number | null;
  created_at: number;
  actor_display_name: string | null;
  actor_username: string | null;
  actor_avatar_key: string | null;
};

function notificationJson(row: NotificationRow) {
  return {
    id: row.id,
    type: row.type,
    actor:
      row.actor_id === null
        ? null
        : {
            id: row.actor_id,
            displayName: row.actor_display_name ?? "",
            username: row.actor_username ?? "",
            avatarUrl:
              row.actor_avatar_key !== null
                ? `/api/avatars/${encodeURIComponent(row.actor_avatar_key)}`
                : null,
          },
    postId: row.post_id ?? null,
    commentId: row.comment_id ?? null,
    // Tahap 8b: notifikasi 'dm' membawa id percakapan supaya frontend
    // bisa navigasi ke /chat/:id (NULL untuk tipe lain).
    conversationId: row.conversation_id ?? null,
    readAt: row.read_at ?? null,
    createdAt: row.created_at,
  };
}

async function unreadNotificationCount(db: D1Database, userId: string): Promise<number> {
  // Filter bisu/blokir dua arah SAMA seperti daftar GET /api/notifications,
  // supaya badge/header cocok dengan daftar (B1 tahap 7): notifikasi dari
  // aktor yang dibisukan/diblokir tidak dihitung. NOT EXISTS (bukan NOT IN)
  // supaya baris dengan actor_id NULL tetap lolos filter.
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM notifications
       WHERE user_id = ?
         AND read_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM mutes WHERE muter_id = ? AND muted_id = notifications.actor_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = notifications.actor_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = notifications.actor_id AND blocked_id = ?)`,
    )
    .bind(userId, userId, userId, userId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// GET /api/notifications/count — jumlah belum dibaca saja (tahap 9).
// Endpoint ringan untuk Layout: polling tiap 60 detik tidak perlu lagi
// mengambil GET penuh 20 item. unreadCount memakai filter bisu/blokir
// yang SAMA seperti daftar (unreadNotificationCount, B1 tahap 7) supaya
// badge cocok dengan daftar. Respons: { unreadCount }.
app.get("/api/notifications/count", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  return c.json({ unreadCount: await unreadNotificationCount(c.env.DB, auth.user.id) });
});

app.get("/api/notifications", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const args: unknown[] = [viewerId, viewerId, viewerId, viewerId];
  let cursorSql = "";
  if (cursor) {
    cursorSql = " AND (n.created_at < ? OR (n.created_at = ? AND n.id < ?))";
    args.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const rows = await db
    .prepare(
      `SELECT n.*, a.display_name AS actor_display_name, a.username AS actor_username,
              a.avatar_key AS actor_avatar_key
       FROM notifications n
       LEFT JOIN users a ON a.id = n.actor_id
       WHERE n.user_id = ?
         AND NOT EXISTS (SELECT 1 FROM mutes WHERE muter_id = ? AND muted_id = n.actor_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = n.actor_id)
         AND NOT EXISTS (SELECT 1 FROM blocks WHERE blocker_id = n.actor_id AND blocked_id = ?)
         ${cursorSql}
       ORDER BY n.created_at DESC, n.id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<NotificationRow>();
  const items = rows.results ?? [];
  const hasMore = items.length > NOTIFICATIONS_PAGE_SIZE;
  const page = hasMore ? items.slice(0, NOTIFICATIONS_PAGE_SIZE) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].created_at, page[page.length - 1].id)
      : null;
  return c.json({
    notifications: page.map(notificationJson),
    nextCursor,
    unreadCount: await unreadNotificationCount(db, viewerId),
  });
});

app.post("/api/notifications/read", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const body = await readJson(c);
  const now = nowSeconds();
  if (body.ids !== undefined) {
    if (!Array.isArray(body.ids)) {
      return c.json(err("ids harus berupa array", 400), 400);
    }
    // Hanya string, unik; id orang lain / tidak ada diabaikan diam-diam
    // oleh klausa user_id di UPDATE (tidak bocor via respons).
    const ids = [...new Set(body.ids.filter((x): x is string => typeof x === "string"))];
    if (ids.length > 0) {
      const placeholders = ids.map(() => "?").join(",");
      await db
        .prepare(
          `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${placeholders})`,
        )
        .bind(now, viewerId, ...ids)
        .run();
    }
  } else {
    await db
      .prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL")
      .bind(now, viewerId)
      .run();
  }
  return c.json({ unreadCount: await unreadNotificationCount(db, viewerId) });
});

// ---------------------------------------------------------------------------
// TAHAP 1b — Admin: reset password anggota (Amandemen Pendaftaran & Reset
// Password). UI admin untuk endpoint ini dikerjakan tahap 8.
// Buat baris password_resets (token acak, SHA-256 seperti alur forgot,
// berlaku 15 menit) dan kembalikan resetLink untuk dibagikan admin
// langsung ke anggota. Akun Google-only (password_hash NULL) -> 409.
// Tahap 8: tindakan ini dicatat ke moderation_log (logModeration di bawah;
// function declaration jadi bisa dipakai meski didefinisikan di bawah).
// ---------------------------------------------------------------------------
app.post("/api/admin/users/:id/reset-password", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  if (auth.user.role !== "admin") return c.json(err("Akses ditolak", 403), 403);
  const db = c.env.DB;
  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(c.req.param("id"))
    .first<UserRow>();
  if (!user) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  if (!user.password_hash) {
    return c.json(err("masuk lagi dengan Google", 409), 409);
  }
  const resetToken = randomToken();
  const now = nowSeconds();
  await db
    .prepare("DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL")
    .bind(user.id)
    .run();
  await db
    .prepare(
      "INSERT INTO password_resets (id, token_hash, user_id, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)",
    )
    .bind(crypto.randomUUID(), await sha256Hex(resetToken), user.id, now + RESET_TTL_SEC)
    .run();
  await logModeration(db, auth.user.id, "reset_password", "user", user.id, "");
  return c.json({ resetLink: `/reset-password?token=${resetToken}` });
});

// ---------------------------------------------------------------------------
// TAHAP 8 — Laporan + panel admin.
//
// Kontrak (jangan diubah sepihak — frontend paralel memakai kontrak ini):
// - Alasan laporan dari pengguna: spam, pelecehan, ujaran-kebencian,
//   akun-palsu, konten-dewasa, ancaman, menyakiti-diri, lainnya (persis
//   delapan nilai kanonik ini — sama dengan REPORT_REASONS di
//   web/src/api.ts). Reason sistem 'krisis' dan 'filter' HANYA dibuat
//   server (insertSystemReport) dan TIDAK diterima dari input pengguna
//   (keduanya tidak ada di REPORT_REASONS, jadi POST /api/reports
//   dengan reason itu -> 400).
// - Semua route /api/admin/* memeriksa user.role === 'admin' (selain itu
//   -> 403) dan mencatat tindakan ke moderation_log.
// - suspend/unsuspend/delete/reset mengembalikan objek hasil.
// ---------------------------------------------------------------------------
const REPORTS_PER_HOUR = 30;
// Alasan laporan kanonik (kontrak tahap 8 — sama persis dengan
// REPORT_REASONS di web/src/api.ts). Hanya delapan nilai ini yang
// diterima POST /api/reports; yang lain -> 400.
const REPORT_REASONS = [
  "spam",
  "pelecehan",
  "ujaran-kebencian",
  "akun-palsu",
  "konten-dewasa",
  "ancaman",
  "menyakiti-diri",
  "lainnya",
] as const;

/** Sisipkan satu baris reports (dipakai laporan pengguna DAN laporan sistem). */
async function insertSystemReport(
  db: D1Database,
  reporterId: string,
  targetType: "post" | "comment" | "user" | "message",
  targetId: string,
  reason: string,
  note: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO reports (id, reporter_id, target_type, target_id, reason, note, status, handled_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', NULL, ?)",
    )
    .bind(id, reporterId, targetType, targetId, reason, note, nowSeconds())
    .run();
  return id;
}

/** Catat tindakan admin ke moderation_log (dipakai semua route admin). */
async function logModeration(
  db: D1Database,
  adminId: string,
  action: string,
  targetType: string,
  targetId: string,
  note: string,
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO moderation_log (id, admin_id, action, target_type, target_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(crypto.randomUUID(), adminId, action, targetType, targetId, note ?? "", nowSeconds())
    .run();
}

/**
 * Kembalikan admin yang login, atau Response 401/403 untuk dikembalikan
 * langsung oleh route. Semua route /api/admin/* wajib memakai ini.
 */
async function requireAdmin(c: Context<{ Bindings: Env }>): Promise<UserRow | Response> {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  if (auth.user.role !== "admin") return c.json(err("Akses ditolak", 403), 403);
  return auth.user;
}

/** Bentuk anggota untuk panel admin (BOLEH berisi email — hanya admin). */
function adminUserJson(u: UserRow) {
  return {
    id: u.id,
    displayName: u.display_name,
    username: u.username,
    email: u.email,
    role: u.role,
    status: u.status,
    createdAt: u.created_at,
  };
}

/** Validasi note opsional admin/pelapor (maks 500 karakter). */
function validNote(body: Record<string, unknown>): { ok: true; note: string } | { ok: false; error: string } {
  if (body.note === undefined || body.note === null) return { ok: true, note: "" };
  if (typeof body.note !== "string" || body.note.length > 500) {
    return { ok: false, error: "note maksimal 500 karakter" };
  }
  return { ok: true, note: body.note };
}

type ReportRow = {
  id: string;
  reporter_id: string;
  target_type: string;
  target_id: string;
  reason: string;
  note: string;
  status: string;
  handled_by: string | null;
  created_at: number;
  reporter_display_name: string | null;
  reporter_username: string | null;
};

/** Konteks target laporan untuk antrean admin (kutipan konten + penulis). */
async function reportTargetJson(
  db: D1Database,
  targetType: string,
  targetId: string,
): Promise<Record<string, unknown> | null> {
  if (targetType === "post") {
    const post = await fetchPost(db, targetId);
    if (!post) return null;
    return {
      type: "post",
      id: post.id,
      content: post.content.slice(0, 500),
      deleted: post.deleted_at !== null,
      author: {
        id: post.author_id,
        displayName: post.author_display_name,
        username: post.author_username,
      },
    };
  }
  if (targetType === "comment") {
    const comment = await db
      .prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
      .bind(targetId)
      .first<CommentRow>();
    if (!comment) return null;
    return {
      type: "comment",
      id: comment.id,
      postId: comment.post_id,
      content: comment.content.slice(0, 500),
      deleted: comment.deleted_at !== null,
      author: {
        id: comment.author_id,
        displayName: comment.author_display_name,
        username: comment.author_username,
      },
    };
  }
  // Tahap 8b — laporan pesan DM: admin melihat ISI PESAN yang dilaporkan
  // (satu-satunya DM yang boleh dibaca admin) + pengirimnya. Field datar
  // di reportJson mengikuti pola target lain: targetContent = isi pesan,
  // targetAuthor = pengirim, targetPostId = null, targetUsername =
  // username pengirim.
  if (targetType === "message") {
    const msg = await db
      .prepare(
        `SELECT m.id, m.conversation_id, m.content, m.deleted_at,
                u.id AS sender_id, u.display_name AS sender_display_name,
                u.username AS sender_username
         FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE m.id = ?`,
      )
      .bind(targetId)
      .first<{
        id: string;
        conversation_id: string;
        content: string;
        deleted_at: number | null;
        sender_id: string;
        sender_display_name: string;
        sender_username: string;
      }>();
    if (!msg) return null;
    return {
      type: "message",
      id: msg.id,
      conversationId: msg.conversation_id,
      content: msg.content.slice(0, 500),
      deleted: msg.deleted_at !== null,
      author: {
        id: msg.sender_id,
        displayName: msg.sender_display_name,
        username: msg.sender_username,
      },
    };
  }
  const user = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(targetId)
    .first<UserRow>();
  if (!user) return null;
  return {
    type: "user",
    id: user.id,
    displayName: user.display_name,
    username: user.username,
    status: user.status,
  };
}

function reportJson(
  row: ReportRow,
  target: Record<string, unknown> | null,
  handledBy: { id: string; displayName: string; username: string } | null,
) {
  // Field datar targetContent/targetAuthor/targetPostId/targetUsername
  // (di samping objek `target`) mengikuti interface AdminReport di
  // web/src/api.ts supaya frontend bisa memakai antrean tanpa pemetaan
  // tambahan; objek `target` tetap dipertahankan sesuai kontrak.
  const targetAuthor =
    target !== null && target.type !== "user"
      ? (target.author as { id: string; displayName: string; username: string })
      : null;
  return {
    id: row.id,
    reporter:
      row.reporter_display_name === null
        ? null
        : {
            id: row.reporter_id,
            displayName: row.reporter_display_name,
            username: row.reporter_username ?? "",
          },
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    note: row.note ?? "",
    status: row.status,
    handledBy,
    createdAt: row.created_at,
    target,
    targetContent:
      target === null
        ? null
        : target.type === "user"
          ? (target.displayName as string)
          : (target.content as string),
    targetAuthor,
    targetPostId:
      target === null
        ? null
        : target.type === "comment"
          ? (target.postId as string)
          : target.type === "post"
            ? (target.id as string)
            : null,
    targetUsername:
      target === null
        ? null
        : target.type === "user"
          ? (target.username as string)
          : (targetAuthor?.username ?? null),
  };
}

/** Cursor antrean laporan: base64url dari "krisis:created_at:id". */
function encodeReportCursor(crisis: number, createdAt: number, id: string): string {
  return btoa(`${crisis}:${createdAt}:${id}`)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function decodeReportCursor(
  cursor: string,
): { crisis: number; createdAt: number; id: string } | null {
  try {
    const b64 =
      cursor.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (cursor.length % 4)) % 4);
    const raw = atob(b64);
    const parts = raw.split(":");
    if (parts.length !== 3) return null;
    const crisis = Number(parts[0]);
    const createdAt = Number(parts[1]);
    const id = parts[2];
    if ((crisis !== 0 && crisis !== 1) || !Number.isFinite(createdAt) || !id) return null;
    return { crisis, createdAt, id };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// POST /api/reports — laporkan status/komentar/pengguna (auth).
// Rate limit 30/jam/akun. Target harus ada + terlihat pelapor -> 404.
// Respons: { id } (201).
// ---------------------------------------------------------------------------
app.post("/api/reports", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const body = await readJson(c);
  // Tahap 8 — Turnstile: dilewati bila TURNSTILE_SECRET kosong.
  if (!(await verifyTurnstile(c.env, body.turnstileToken))) {
    return c.json(err("Verifikasi Turnstile gagal, coba lagi", 400), 400);
  }
  const targetType = body.targetType;
  const targetId = body.targetId;
  const reason = body.reason;
  if (targetType !== "post" && targetType !== "comment" && targetType !== "user") {
    return c.json(err("targetType harus post, comment, atau user", 400), 400);
  }
  if (typeof targetId !== "string" || !targetId) {
    return c.json(err("targetId wajib diisi", 400), 400);
  }
  if (typeof reason !== "string" || !(REPORT_REASONS as readonly string[]).includes(reason)) {
    return c.json(err("reason laporan tidak valid", 400), 400);
  }
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  if (!rateLimit(`reports:${auth.user.id}`, REPORTS_PER_HOUR, 60 * 60 * 1000)) {
    return c.json(err("Batas 30 laporan per jam tercapai", 429), 429);
  }
  const db = c.env.DB;
  const viewerId = auth.user.id;
  // Target harus ada DAN terlihat oleh pelapor, kalau tidak -> 404.
  if (targetType === "post") {
    const post = await fetchPost(db, targetId);
    if (!post || post.deleted_at !== null) {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
    if (!(await canViewPost(db, viewerId, post))) {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
  } else if (targetType === "comment") {
    const comment = await db
      .prepare(`${COMMENT_SELECT} WHERE c.id = ?`)
      .bind(targetId)
      .first<CommentRow>();
    if (!comment || comment.deleted_at !== null) {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
    const post = await fetchPost(db, comment.post_id);
    if (!post || post.deleted_at !== null) {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
    if (!(await canViewPost(db, viewerId, post))) {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
  } else {
    if (targetId === viewerId) {
      return c.json(err("Tidak bisa melaporkan diri sendiri", 400), 400);
    }
    const target = await db
      .prepare("SELECT * FROM users WHERE id = ?")
      .bind(targetId)
      .first<UserRow>();
    if (!target || target.status !== "active") {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
    if (await isBlocked(db, viewerId, target.id)) {
      return c.json(err("Target tidak ditemukan", 404), 404);
    }
  }
  const id = await insertSystemReport(
    db,
    viewerId,
    targetType,
    targetId,
    reason,
    noteCheck.note,
  );
  return c.json({ id }, 201);
});

// ---------------------------------------------------------------------------
// GET /api/admin/reports?status=&cursor= — antrean moderasi (admin saja).
// Urutan: reason='krisis' PALING ATAS (prioritas), lalu terbaru dulu.
// status dihilangkan = semua status; status tak valid -> 400. 20/halaman.
// Setiap laporan membawa info pelapor + konteks target (kutipan + penulis).
// ---------------------------------------------------------------------------
app.get("/api/admin/reports", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const db = c.env.DB;
  const statusParam = c.req.query("status");
  if (
    statusParam !== undefined &&
    statusParam !== "open" &&
    statusParam !== "resolved" &&
    statusParam !== "dismissed"
  ) {
    return c.json(err("status harus open, resolved, atau dismissed", 400), 400);
  }
  const cursorParam = c.req.query("cursor");
  let cursor: { crisis: number; createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeReportCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const filters: string[] = [];
  const args: unknown[] = [];
  if (statusParam !== undefined) {
    filters.push("r.status = ?");
    args.push(statusParam);
  }
  if (cursor) {
    // Keyset di atas urutan (krisis DESC, created_at DESC, id DESC).
    filters.push(
      "((r.reason = 'krisis') < ? OR ((r.reason = 'krisis') = ? AND (r.created_at < ? OR (r.created_at = ? AND r.id < ?))))",
    );
    args.push(cursor.crisis, cursor.crisis, cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const where = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
  const rows = await db
    .prepare(
      `SELECT r.*, u.display_name AS reporter_display_name, u.username AS reporter_username
       FROM reports r LEFT JOIN users u ON u.id = r.reporter_id
       ${where}
       ORDER BY (r.reason = 'krisis') DESC, r.created_at DESC, r.id DESC LIMIT 21`,
    )
    .bind(...args)
    .all<ReportRow>();
  const items = rows.results ?? [];
  const hasMore = items.length > 20;
  const page = hasMore ? items.slice(0, 20) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeReportCursor(
          page[page.length - 1].reason === "krisis" ? 1 : 0,
          page[page.length - 1].created_at,
          page[page.length - 1].id,
        )
      : null;
  // handled_by di-resolve sekali (satu query IN) supaya respons membawa
  // nama admin yang menangani, bukan hanya id.
  const handledIds = [...new Set(page.map((r) => r.handled_by).filter((x): x is string => !!x))];
  const handledByMap = new Map<string, { id: string; displayName: string; username: string }>();
  if (handledIds.length > 0) {
    const placeholders = handledIds.map(() => "?").join(",");
    const admins = await db
      .prepare(`SELECT id, display_name, username FROM users WHERE id IN (${placeholders})`)
      .bind(...handledIds)
      .all<{ id: string; display_name: string; username: string }>();
    for (const a of admins.results ?? []) {
      handledByMap.set(a.id, { id: a.id, displayName: a.display_name, username: a.username });
    }
  }
  const out = [];
  for (const row of page) {
    out.push(
      reportJson(
        row,
        await reportTargetJson(db, row.target_type, row.target_id),
        row.handled_by ? (handledByMap.get(row.handled_by) ?? null) : null,
      ),
    );
  }
  return c.json({ reports: out, nextCursor });
});

// ---------------------------------------------------------------------------
// POST /api/admin/reports/:id/resolve — tandai selesai/ditolak (admin saja).
// Body { action: 'resolved'|'dismissed', note? }. Set status + handled_by,
// catat ke moderation_log. Respons: { ok: true, report } (laporan lengkap
// dalam bentuk antrean admin, supaya frontend memperbarui itemnya langsung).
// ---------------------------------------------------------------------------
app.post("/api/admin/reports/:id/resolve", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const admin = adminOrRes;
  const body = await readJson(c);
  const action = body.action;
  if (action !== "resolved" && action !== "dismissed") {
    return c.json(err("action harus resolved atau dismissed", 400), 400);
  }
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const row = await db
    .prepare("SELECT * FROM reports WHERE id = ?")
    .bind(c.req.param("id"))
    .first<{ id: string }>();
  if (!row) return c.json(err("Laporan tidak ditemukan", 404), 404);
  await db
    .prepare("UPDATE reports SET status = ?, handled_by = ? WHERE id = ?")
    .bind(action, admin.id, row.id)
    .run();
  await logModeration(
    db,
    admin.id,
    action === "resolved" ? "report_resolved" : "report_dismissed",
    "report",
    row.id,
    noteCheck.note,
  );
  // Kembalikan laporan LENGKAP (bentuk antrean admin) supaya frontend bisa
  // memperbarui itemnya langsung dari respons ini.
  const updatedRow = await db
    .prepare(
      `SELECT r.*, u.display_name AS reporter_display_name, u.username AS reporter_username
       FROM reports r LEFT JOIN users u ON u.id = r.reporter_id WHERE r.id = ?`,
    )
    .bind(row.id)
    .first<ReportRow>();
  if (!updatedRow) return c.json(err("Laporan tidak ditemukan", 404), 404);
  return c.json({
    ok: true,
    report: reportJson(
      updatedRow,
      await reportTargetJson(db, updatedRow.target_type, updatedRow.target_id),
      { id: admin.id, displayName: admin.display_name, username: admin.username },
    ),
  });
});

// ---------------------------------------------------------------------------
// TAHAP 8b — DM 1 lawan 1 (Amandemen DM, disetujui Hendra 2026-12-05).
//
// Aturan (kontrak — jangan diubah sepihak; frontend paralel memakai
// kontrak ini):
// - 1 lawan 1, HANYA bila kedua pihak saling follow — dicek server di
//   SETIAP pengiriman pesan; bila salah satu unfollow, percakapan lama
//   hanya bisa dibaca (kirim baru -> 403).
// - Hanya teks maks 2.000 karakter, tanpa lampiran (server menolak
//   multipart/form-data dan field file).
// - Blokir berlaku dua arah (kirim -> 403); bisukan menyembunyikan
//   notifikasi DM dari yang dibisukan (pesan tetap terkirim).
// - Pesan bisa dilaporkan (POST /api/dm/messages/:id/report); isi pesan
//   yang dilaporkan masuk antrean admin — admin TIDAK membaca DM lain.
// - Notifikasi type='dm' + badge belum dibaca (totalUnread di daftar
//   percakapan; unreadCount di GET /api/notifications).
// - Rate limit 60 pesan/jam/akun pengirim.
// - Tautan dari akun < 7 hari tetap dilarang di DM (400, seperti
//   status/komentar).
// - Bukan peserta percakapan -> 404 di semua endpoint percakapan (jangan
//   bocorkan keberadaan percakapan orang lain).
// - Pasangan disimpan user_a = id yang lebih kecil (UNIQUE + CHECK di
//   migrasi 0005) supaya satu pasangan hanya punya satu percakapan.
// ---------------------------------------------------------------------------
const DM_MAX_LENGTH = 2000;
const DM_MESSAGES_PAGE_SIZE = 20;
const DM_PER_HOUR = 60;

type ConversationRow = {
  id: string;
  user_a: string;
  user_b: string;
  created_at: number;
  updated_at: number;
};

type MessageRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  created_at: number;
  read_at: number | null;
  deleted_at: number | null;
};

/** Pasangan kanonis (user_a < user_b) untuk satu percakapan. */
function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/** Apakah A dan B saling follow (dua arah)? */
async function isMutualFollow(db: D1Database, a: string, b: string): Promise<boolean> {
  return (await isFollowing(db, a, b)) && (await isFollowing(db, b, a));
}

/** Satu arah: apakah `muterId` membisukan `mutedId`? */
async function isMuted(db: D1Database, muterId: string, mutedId: string): Promise<boolean> {
  if (muterId === mutedId) return false;
  const row = await db
    .prepare("SELECT 1 AS x FROM mutes WHERE muter_id = ? AND muted_id = ? LIMIT 1")
    .bind(muterId, mutedId)
    .first<{ x: number }>();
  return !!row;
}

/** Percakapan bila viewer adalah salah satu pesertanya, kalau tidak null. */
async function fetchConversationFor(
  db: D1Database,
  conversationId: string,
  viewerId: string,
): Promise<ConversationRow | null> {
  const row = await db
    .prepare("SELECT * FROM conversations WHERE id = ?")
    .bind(conversationId)
    .first<ConversationRow>();
  if (!row || (row.user_a !== viewerId && row.user_b !== viewerId)) return null;
  return row;
}

/** Id lawan bicara viewer di sebuah percakapan. */
function otherUserId(conv: ConversationRow, viewerId: string): string {
  return conv.user_a === viewerId ? conv.user_b : conv.user_a;
}

/** Jumlah pesan dari LAWAN yang belum dibaca viewer di satu percakapan. */
async function unreadDmCount(
  db: D1Database,
  conversationId: string,
  viewerId: string,
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL AND deleted_at IS NULL",
    )
    .bind(conversationId, viewerId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

function messageJson(row: MessageRow) {
  return {
    id: row.id,
    senderId: row.sender_id,
    content: row.content,
    createdAt: row.created_at,
    readAt: row.read_at ?? null,
  };
}

/** Bentuk satu percakapan untuk daftar / buat (kontrak tahap 8b). */
async function conversationJson(
  db: D1Database,
  conv: ConversationRow,
  viewerId: string,
) {
  const otherId = otherUserId(conv, viewerId);
  const other = await db
    .prepare("SELECT id, display_name, username, avatar_key FROM users WHERE id = ?")
    .bind(otherId)
    .first<{ id: string; display_name: string; username: string; avatar_key: string | null }>();
  // NB1 tahap 9: tiebreak rowid (bukan id UUID acak) supaya dua pesan
  // dalam detik yang sama tetap terurut sesuai urutan kirim — rowid
  // SQLite monoton naik seiring INSERT, UUID tidak. Tanpa ini pesan
  // terakhir bisa tertukar dengan pesan sebelumnya yang sedetik.
  const last = await db
    .prepare(
      "SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
    )
    .bind(conv.id)
    .first<MessageRow>();
  return {
    id: conv.id,
    otherUser: other
      ? {
          id: other.id,
          displayName: other.display_name,
          username: other.username,
          avatarUrl:
            other.avatar_key !== null
              ? `/api/avatars/${encodeURIComponent(other.avatar_key)}`
              : null,
        }
      : null,
    lastMessage: last ? messageJson(last) : null,
    unreadCount: await unreadDmCount(db, conv.id, viewerId),
    updatedAt: conv.updated_at,
  };
}

// ---------------------------------------------------------------------------
// GET /api/dm/conversations — daftar percakapan viewer, urut updated_at
// menurun. Respons: { conversations, totalUnread }.
// totalUnread = semua pesan belum dibaca viewer di semua percakapannya.
// ---------------------------------------------------------------------------
app.get("/api/dm/conversations", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const viewerId = auth.user.id;
  const rows = await db
    .prepare(
      "SELECT * FROM conversations WHERE user_a = ? OR user_b = ? ORDER BY updated_at DESC, id DESC",
    )
    .bind(viewerId, viewerId)
    .all<ConversationRow>();
  const convs = rows.results ?? [];
  const out = [];
  for (const conv of convs) {
    out.push(await conversationJson(db, conv, viewerId));
  }
  const totalRow = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages m
       JOIN conversations cv ON cv.id = m.conversation_id
       WHERE (cv.user_a = ? OR cv.user_b = ?) AND m.sender_id != ?
         AND m.read_at IS NULL AND m.deleted_at IS NULL`,
    )
    .bind(viewerId, viewerId, viewerId)
    .first<{ n: number }>();
  return c.json({ conversations: out, totalUnread: totalRow?.n ?? 0 });
});

// ---------------------------------------------------------------------------
// POST /api/dm/conversations — buat atau kembalikan percakapan yang sudah
// ada (201 baru, 200 sudah ada). Body { user_id }.
// Validasi: diri sendiri -> 400; target tak ada / tak aktif -> 404;
// TIDAK saling follow -> 403; salah satu memblokir yang lain -> 403.
// Respons: { conversation } (bentuk yang sama dengan daftar).
// ---------------------------------------------------------------------------
app.post("/api/dm/conversations", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const body = await readJson(c);
  const targetId = body.user_id;
  if (typeof targetId !== "string" || !targetId) {
    return c.json(err("user_id wajib diisi", 400), 400);
  }
  const viewerId = auth.user.id;
  if (targetId === viewerId) {
    return c.json(err("Tidak bisa mengirim DM ke diri sendiri", 400), 400);
  }
  const db = c.env.DB;
  const target = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(targetId)
    .first<UserRow>();
  if (!target || target.status !== "active") {
    return c.json(err("Pengguna tidak ditemukan", 404), 404);
  }
  if (!(await isMutualFollow(db, viewerId, targetId))) {
    return c.json(err("DM hanya bisa dengan pengguna yang saling mengikuti", 403), 403);
  }
  if (await isBlocked(db, viewerId, targetId)) {
    return c.json(err("Tidak bisa mengirim DM ke pengguna ini", 403), 403);
  }
  const [userA, userB] = canonicalPair(viewerId, targetId);
  const existing = await db
    .prepare("SELECT * FROM conversations WHERE user_a = ? AND user_b = ?")
    .bind(userA, userB)
    .first<ConversationRow>();
  if (existing) {
    return c.json({ conversation: await conversationJson(db, existing, viewerId) }, 200);
  }
  const now = nowSeconds();
  const id = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO conversations (id, user_a, user_b, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id, userA, userB, now, now)
    .run();
  const created = await db
    .prepare("SELECT * FROM conversations WHERE id = ?")
    .bind(id)
    .first<ConversationRow>();
  if (!created) return c.json(err("Gagal membuat percakapan", 500), 500);
  return c.json({ conversation: await conversationJson(db, created, viewerId) }, 201);
});

// ---------------------------------------------------------------------------
// GET /api/dm/conversations/:id/messages?cursor= — pesan di percakapan,
// terbaru dulu, 20/halaman, cursor keyset created_at:rowid (NB1 tahap 9:
// cursor membawa rowid, bukan id UUID — supaya paginasi konsisten dengan
// urutan ORDER BY created_at DESC, rowid DESC; memakai id UUID di cursor
// sambil mengurutkan rowid bisa melompati/menduplikasi pesan sedetik).
// Bukan peserta -> 404. Respons: { messages, nextCursor }.
// ---------------------------------------------------------------------------
app.get("/api/dm/conversations/:id/messages", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const conv = await fetchConversationFor(db, c.req.param("id"), auth.user.id);
  if (!conv) return c.json(err("Percakapan tidak ditemukan", 404), 404);
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const args: unknown[] = [conv.id];
  let cursorSql = "";
  if (cursor) {
    // Bagian kedua cursor adalah rowid (angka); cursor lama berbentuk
    // created_at:uuid tidak akan lolos Number.isInteger -> 400 (cursor
    // bersifat sekali jalan per sesi, tidak disimpan permanen).
    const seq = Number(cursor.id);
    if (!Number.isInteger(seq) || seq < 0) {
      return c.json(err("Cursor tidak valid", 400), 400);
    }
    cursorSql = " AND (created_at < ? OR (created_at = ? AND rowid < ?))";
    args.push(cursor.createdAt, cursor.createdAt, seq);
  }
  const rows = await db
    .prepare(
      `SELECT rowid AS _seq, * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL${cursorSql} ORDER BY created_at DESC, _seq DESC LIMIT 21`,
    )
    .bind(...args)
    .all<MessageRow & { _seq: number }>();
  const items = rows.results ?? [];
  const hasMore = items.length > DM_MESSAGES_PAGE_SIZE;
  const page = hasMore ? items.slice(0, DM_MESSAGES_PAGE_SIZE) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].created_at, String(page[page.length - 1]._seq))
      : null;
  return c.json({ messages: page.map(messageJson), nextCursor });
});

// ---------------------------------------------------------------------------
// POST /api/dm/conversations/:id/messages — kirim pesan (teks saja).
// Cek BERURUTAN (kontrak): saling follow masih berlaku (403) -> blokir
// dua arah (403) -> isi 1–2000 karakter (400) -> tautan dari akun < 7
// hari (400) -> rate limit 60/jam/akun (429). Bila lolos: simpan pesan,
// update conversations.updated_at, buat notifikasi type='dm' untuk
// penerima KECUALI penerima membisukan pengirim (pesan tetap terkirim).
// Respons: { message } (201).
// ---------------------------------------------------------------------------
app.post("/api/dm/conversations/:id/messages", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  // DM hanya teks: tolak multipart di server, bukan sekadar di UI
  // (sama seperti status/komentar).
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    return c.json(err("DM hanya berupa teks, lampiran tidak diizinkan", 400), 400);
  }
  const body = await readJson(c);
  for (const f of FILEISH_FIELDS) {
    if (body[f] !== undefined) {
      return c.json(err("DM hanya berupa teks, lampiran tidak diizinkan", 400), 400);
    }
  }
  const db = c.env.DB;
  const conv = await fetchConversationFor(db, c.req.param("id"), auth.user.id);
  if (!conv) return c.json(err("Percakapan tidak ditemukan", 404), 404);
  const viewerId = auth.user.id;
  const otherId = otherUserId(conv, viewerId);
  // 1. Saling follow masih berlaku? Bila salah satu unfollow, percakapan
  //    lama hanya bisa dibaca — kirim baru ditolak.
  if (!(await isMutualFollow(db, viewerId, otherId))) {
    return c.json(err("DM hanya bisa dengan pengguna yang saling mengikuti", 403), 403);
  }
  // 2. Blokir dua arah.
  if (await isBlocked(db, viewerId, otherId)) {
    return c.json(err("Tidak bisa mengirim DM ke pengguna ini", 403), 403);
  }
  // 3. Isi: teks 1–2000 karakter (panjang dihitung dari isi mentah,
  //    seperti status; kosong setelah trim ditolak).
  const content = body.content;
  if (typeof content !== "string" || content.trim().length < 1) {
    return c.json(err("Pesan tidak boleh kosong", 400), 400);
  }
  if (content.length > DM_MAX_LENGTH) {
    return c.json(err(`Pesan maksimal ${DM_MAX_LENGTH} karakter`, 400), 400);
  }
  // 4. Akun berumur < 7 hari tidak boleh memasang tautan.
  const now = nowSeconds();
  if (
    now - auth.user.created_at < ACCOUNT_MIN_AGE_FOR_LINKS_SEC &&
    containsUrl(content)
  ) {
    return c.json(err("Akun baru belum bisa memasang tautan (minimal 7 hari)", 400), 400);
  }
  // 5. Rate limit 60 pesan/jam/akun pengirim.
  if (!rateLimit(`dm:${viewerId}`, DM_PER_HOUR, 60 * 60 * 1000)) {
    return c.json(err("Batas 60 pesan DM per jam tercapai", 429), 429);
  }
  const messageId = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO messages (id, conversation_id, sender_id, content, created_at, read_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL, NULL)",
    )
    .bind(messageId, conv.id, viewerId, content, now)
    .run();
  await db
    .prepare("UPDATE conversations SET updated_at = ? WHERE id = ?")
    .bind(now, conv.id)
    .run();
  // Notifikasi ke penerima — KECUALI penerima membisukan pengirim.
  // (Bisukan menyembunyikan notifikasi; pesan tetap terkirim.)
  if (!(await isMuted(db, otherId, viewerId))) {
    await insertNotification(db, {
      userId: otherId,
      type: "dm",
      actorId: viewerId,
      postId: null,
      commentId: null,
      conversationId: conv.id,
    });
  }
  const row = await db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .bind(messageId)
    .first<MessageRow>();
  if (!row) return c.json(err("Gagal mengirim pesan", 500), 500);
  return c.json({ message: messageJson(row) }, 201);
});

// ---------------------------------------------------------------------------
// POST /api/dm/conversations/:id/read — tandai semua pesan dari LAWAN di
// percakapan itu sebagai dibaca (read_at = sekarang, hanya yang masih
// NULL). Respons: { unreadCount } (sisa belum dibaca di percakapan itu).
// ---------------------------------------------------------------------------
app.post("/api/dm/conversations/:id/read", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const db = c.env.DB;
  const conv = await fetchConversationFor(db, c.req.param("id"), auth.user.id);
  if (!conv) return c.json(err("Percakapan tidak ditemukan", 404), 404);
  await db
    .prepare(
      "UPDATE messages SET read_at = ? WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL AND deleted_at IS NULL",
    )
    .bind(nowSeconds(), conv.id, auth.user.id)
    .run();
  return c.json({ unreadCount: await unreadDmCount(db, conv.id, auth.user.id) });
});

// ---------------------------------------------------------------------------
// POST /api/dm/messages/:id/report — laporkan sebuah pesan DM (auth).
// reason dari 8 alasan kanonik yang sama dengan laporan biasa (selain itu
// 400); pesan harus ada + terlihat pelapor (pelapor peserta percakapan
// itu; bukan peserta -> 404). Masuk ke reports (target_type='message').
// Respons: { id } (201).
// ---------------------------------------------------------------------------
app.post("/api/dm/messages/:id/report", async (c) => {
  const auth = await getAuth(c);
  if (!auth) return c.json(err("Belum masuk", 401), 401);
  const body = await readJson(c);
  const reason = body.reason;
  if (typeof reason !== "string" || !(REPORT_REASONS as readonly string[]).includes(reason)) {
    return c.json(err("reason laporan tidak valid", 400), 400);
  }
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const msg = await db
    .prepare("SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL")
    .bind(c.req.param("id"))
    .first<MessageRow>();
  if (!msg) return c.json(err("Pesan tidak ditemukan", 404), 404);
  const conv = await fetchConversationFor(db, msg.conversation_id, auth.user.id);
  if (!conv) return c.json(err("Pesan tidak ditemukan", 404), 404);
  const id = await insertSystemReport(db, auth.user.id, "message", msg.id, reason, noteCheck.note);
  return c.json({ id }, 201);
});

// ---------------------------------------------------------------------------
// GET /api/admin/users?search=&cursor= — daftar anggota (admin saja).
// Cari berdasarkan username/displayName/email (LIKE case-insensitive).
// 20/halaman, terbaru dulu. Respons: { users, nextCursor }.
// ---------------------------------------------------------------------------
app.get("/api/admin/users", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const db = c.env.DB;
  const search = (c.req.query("search") ?? "").trim().slice(0, 100);
  const cursorParam = c.req.query("cursor");
  let cursor: { createdAt: number; id: string } | null = null;
  if (cursorParam) {
    cursor = decodeCursor(cursorParam);
    if (!cursor) return c.json(err("Cursor tidak valid", 400), 400);
  }
  const filters: string[] = [];
  const args: unknown[] = [];
  if (search) {
    const escaped = search
      .toLowerCase()
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    const pattern = `%${escaped}%`;
    filters.push(
      "(LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\' OR LOWER(u.email) LIKE ? ESCAPE '\\')",
    );
    args.push(pattern, pattern, pattern);
  }
  if (cursor) {
    filters.push("(u.created_at < ? OR (u.created_at = ? AND u.id < ?))");
    args.push(cursor.createdAt, cursor.createdAt, cursor.id);
  }
  const where = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
  const rows = await db
    .prepare(`SELECT * FROM users u ${where} ORDER BY u.created_at DESC, u.id DESC LIMIT 21`)
    .bind(...args)
    .all<UserRow>();
  const items = rows.results ?? [];
  const hasMore = items.length > 20;
  const page = hasMore ? items.slice(0, 20) : items;
  const nextCursor =
    hasMore && page.length > 0
      ? encodeCursor(page[page.length - 1].created_at, page[page.length - 1].id)
      : null;
  return c.json({ users: page.map(adminUserJson), nextCursor });
});

// ---------------------------------------------------------------------------
// POST /api/admin/users/:id/suspend — tangguhkan anggota (admin saja).
// Diri sendiri -> 400; admin lain -> 400; akun deleted -> 400. Set
// status='suspended', hapus SEMUA sesi mereka (langsung logout di semua
// perangkat), catat ke moderation_log. Respons: { user }.
// ---------------------------------------------------------------------------
app.post("/api/admin/users/:id/suspend", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const admin = adminOrRes;
  const body = await readJson(c);
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const target = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(c.req.param("id"))
    .first<UserRow>();
  if (!target) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  if (target.id === admin.id) {
    return c.json(err("Tidak bisa menangguhkan diri sendiri", 400), 400);
  }
  if (target.role === "admin") {
    return c.json(err("Tidak bisa menangguhkan admin lain", 400), 400);
  }
  if (target.status === "deleted") {
    return c.json(err("Akun yang sudah dihapus tidak bisa ditangguhkan", 400), 400);
  }
  await db
    .prepare("UPDATE users SET status = 'suspended' WHERE id = ?")
    .bind(target.id)
    .run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(target.id).run();
  await logModeration(db, admin.id, "suspend_user", "user", target.id, noteCheck.note);
  const updated = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(target.id)
    .first<UserRow>();
  if (!updated) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  return c.json({ ok: true, user: adminUserJson(updated) });
});

// ---------------------------------------------------------------------------
// POST /api/admin/users/:id/unsuspend — pulihkan anggota (admin saja).
// Akun deleted -> 400 (tidak bisa dipulihkan). Sudah active -> 200 tanpa
// mencatat log baru (tidak ada perubahan). Respons: { user }.
// ---------------------------------------------------------------------------
app.post("/api/admin/users/:id/unsuspend", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const admin = adminOrRes;
  const body = await readJson(c);
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const target = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(c.req.param("id"))
    .first<UserRow>();
  if (!target) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  if (target.status === "deleted") {
    return c.json(err("Akun yang sudah dihapus tidak bisa dipulihkan", 400), 400);
  }
  if (target.status !== "active") {
    await db
      .prepare("UPDATE users SET status = 'active' WHERE id = ?")
      .bind(target.id)
      .run();
    await logModeration(db, admin.id, "unsuspend_user", "user", target.id, noteCheck.note);
  }
  const updated = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(target.id)
    .first<UserRow>();
  if (!updated) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  return c.json({ ok: true, user: adminUserJson(updated) });
});

// ---------------------------------------------------------------------------
// DELETE /api/admin/users/:id — hapus akun + SEMUA datanya (admin saja).
// Diri sendiri -> 400; admin lain -> 400. Cascade penghapusan (semua
// status beserta komentar orang lain di status itu + reaksinya, semua
// komentar miliknya BESERTA BALASAN atas komentarnya, semua reaksi
// miliknya dan pada kontennya, foto profil di R2, sesi, token reset,
// follows, blocks, mutes, notifikasi, DM, laporan YANG IA BUAT) tinggal
// di purgeUserAccount() (purge-user.ts) — implementasi yang SAMA dipakai
// cron tahap 9 untuk akun yang masa tenggang 30 harinya sudah habis.
// Laporan yang MENARGETKAN dia/kontennya tetap ada sebagai riwayat
// moderasi. Catat ke moderation_log (dalam batch yang sama). Respons:
// { ok: true, id }.
// ---------------------------------------------------------------------------
app.delete("/api/admin/users/:id", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const admin = adminOrRes;
  const body = await readJson(c);
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const targetId = c.req.param("id");
  const target = await db
    .prepare("SELECT * FROM users WHERE id = ?")
    .bind(targetId)
    .first<UserRow>();
  if (!target) return c.json(err("Pengguna tidak ditemukan", 404), 404);
  if (target.id === admin.id) {
    return c.json(err("Tidak bisa menghapus diri sendiri", 400), 400);
  }
  if (target.role === "admin") {
    return c.json(err("Tidak bisa menghapus admin lain", 400), 400);
  }
  const moderationStmt = db
    .prepare(
      "INSERT INTO moderation_log (id, admin_id, action, target_type, target_id, note, created_at) VALUES (?, ?, 'delete_user', 'user', ?, ?, ?)",
    )
    .bind(crypto.randomUUID(), admin.id, targetId, noteCheck.note, nowSeconds());
  await purgeUserAccount(db, c.env.AVATARS, targetId, [moderationStmt]);
  return c.json({ ok: true, id: targetId });
});

// ---------------------------------------------------------------------------
// DELETE /api/admin/posts/:id — hapus status + komentar/reaksinya (admin).
// Hard delete (bukan soft delete seperti DELETE /api/posts/:id milik
// pemilik). Status sudah soft-delete -> 404. Notifikasi yang menunjuk
// status/komentar itu ikut dihapus; laporan yang menargetkannya tetap ada
// sebagai riwayat. Catat ke moderation_log. Respons: { ok: true, id }.
// ---------------------------------------------------------------------------
app.delete("/api/admin/posts/:id", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const admin = adminOrRes;
  const body = await readJson(c);
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const postId = c.req.param("id");
  const post = await fetchPost(db, postId);
  if (!post || post.deleted_at !== null) {
    return c.json(err("Status tidak ditemukan", 404), 404);
  }
  const commentRows = await db
    .prepare("SELECT id FROM comments WHERE post_id = ?")
    .bind(postId)
    .all<{ id: string }>();
  const commentIds = (commentRows.results ?? []).map((r) => r.id);
  await db
    .prepare("DELETE FROM reactions WHERE target_type = 'post' AND target_id = ?")
    .bind(postId)
    .run();
  if (commentIds.length > 0) {
    const inList = commentIds.map(() => "?").join(",");
    await db
      .prepare(`DELETE FROM reactions WHERE target_type = 'comment' AND target_id IN (${inList})`)
      .bind(...commentIds)
      .run();
    await db
      .prepare(`DELETE FROM notifications WHERE comment_id IN (${inList})`)
      .bind(...commentIds)
      .run();
  }
  await db.prepare("DELETE FROM notifications WHERE post_id = ?").bind(postId).run();
  await db.prepare("DELETE FROM comments WHERE post_id = ?").bind(postId).run();
  await db.prepare("DELETE FROM posts WHERE id = ?").bind(postId).run();
  await logModeration(db, admin.id, "delete_post", "post", postId, noteCheck.note);
  return c.json({ ok: true, id: postId });
});

// ---------------------------------------------------------------------------
// DELETE /api/admin/comments/:id — hapus komentar (admin saja). Hard delete.
// Balasan langsung atas komentar itu ikut terhapus agar tidak yatim
// (parent_id menunjuk komentar yang sudah tidak ada). Counter komentar di
// status dikurangi sejumlah yang dihapus. Komentar sudah soft-delete ->
// 404. Catat ke moderation_log. Respons: { ok: true, id }.
// ---------------------------------------------------------------------------
app.delete("/api/admin/comments/:id", async (c) => {
  const adminOrRes = await requireAdmin(c);
  if (adminOrRes instanceof Response) return adminOrRes;
  const admin = adminOrRes;
  const body = await readJson(c);
  const noteCheck = validNote(body);
  if (!noteCheck.ok) return c.json(err(noteCheck.error, 400), 400);
  const db = c.env.DB;
  const commentId = c.req.param("id");
  const row = await db
    .prepare("SELECT * FROM comments WHERE id = ?")
    .bind(commentId)
    .first<{ id: string; post_id: string; deleted_at: number | null }>();
  if (!row || row.deleted_at !== null) {
    return c.json(err("Komentar tidak ditemukan", 404), 404);
  }
  const replyRows = await db
    .prepare("SELECT id FROM comments WHERE parent_id = ? AND deleted_at IS NULL")
    .bind(commentId)
    .all<{ id: string }>();
  const allIds = [commentId, ...(replyRows.results ?? []).map((r) => r.id)];
  const inList = allIds.map(() => "?").join(",");
  await db
    .prepare(`DELETE FROM reactions WHERE target_type = 'comment' AND target_id IN (${inList})`)
    .bind(...allIds)
    .run();
  await db
    .prepare(`DELETE FROM notifications WHERE comment_id IN (${inList})`)
    .bind(...allIds)
    .run();
  await db
    .prepare(`DELETE FROM comments WHERE id IN (${inList})`)
    .bind(...allIds)
    .run();
  await db
    .prepare("UPDATE posts SET comment_count = MAX(0, comment_count - ?) WHERE id = ?")
    .bind(allIds.length, row.post_id)
    .run();
  await logModeration(db, admin.id, "delete_comment", "comment", commentId, noteCheck.note);
  return c.json({ ok: true, id: commentId });
});

// ---------------------------------------------------------------------------
// TAHAP 9 — POST /api/cron/cleanup — jalankan pembersihan manual (dipakai
// pengujian lokal + pemicu darurat; cron terjadwal tetap jalan via
// scheduled() di pages-entry.ts). Dilindungi CRON_SECRET lewat header
// `X-Cron-Secret` (perbandingan waktu-konstan; nilai secret TIDAK PERNAH
// di-log). Tanpa secret yang benar -> 401; bila CRON_SECRET belum
// dikonfigurasi sama sekali -> 503 (fail-closed). Respons:
// { ok: true, pendingExpiredDeleted, postsPurged, commentsPurged,
//   accountsPurged, avatarsDeleted } (lihat cleanup.ts).
// ---------------------------------------------------------------------------
app.post("/api/cron/cleanup", async (c) => {
  const secret = c.env.CRON_SECRET;
  if (!secret) {
    return c.json(err("Pembersihan manual belum dikonfigurasi", 503), 503);
  }
  const provided = c.req.header("X-Cron-Secret") ?? "";
  if (!timingSafeEqual(provided, secret)) {
    return c.json(err("Tidak diizinkan", 401), 401);
  }
  const result = await runCleanup(c.env);
  return c.json({ ok: true, ...result });
});

// ---------------------------------------------------------------------------
// Fallback API 404 (route lain dilayani aset statis oleh pages-entry.ts)
// ---------------------------------------------------------------------------
app.all("/api/*", (c) => c.json(err("Route tidak ditemukan", 404), 404));

export default app;
