// Validasi input — Pikiran v2 (blueprint §6, PLAN.md §5).
// Nama asli wajib (tanpa anonim), username terpisah, status hanya teks.

export const FEELINGS = [
  "Senang",
  "Sedih",
  "Lega",
  "Cemas",
  "Marah",
  "Lelah",
  "Bersyukur",
  "Bingung",
] as const;
export type Feeling = (typeof FEELINGS)[number];

export const MAX_POST_LENGTH = 2000;
export const MAX_COMMENT_LENGTH = 1000;
export const MAX_BIO_LENGTH = 160;

/** Kata yang jelas menandakan nama palsu / bukan nama orang. */
const BANNED_NAME_WORDS = [
  "admin",
  "pikiran",
  "anonim",
  "anonymous",
  "test",
  "testing",
  "coba",
  "user",
  "guest",
  "tamu",
  "bot",
  "official",
  "support",
  "helpdesk",
  "xxx",
  "asdf",
  "qwerty",
];

const URL_RE = /(?:https?:\/\/|www\.)[^\s]+/i;

/** True bila teks mengandung tautan (http(s):// atau www.). */
export function containsUrl(text: string): boolean {
  return URL_RE.test(text);
}

/** True bila string mengandung emoji (rentang umum — bukan daftar lengkap). */
export function containsEmoji(text: string): boolean {
  return /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u.test(text);
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

/**
 * Nama asli (blueprint §6): wajib, 2–60 karakter, satu kata diizinkan.
 * Tolak emoji, angka berlebihan, simbol, dan pola nama jelas palsu.
 */
export function validateDisplayName(name: unknown): ValidationResult {
  if (typeof name !== "string") return { ok: false, error: "Nama wajib diisi" };
  const v = name.trim().replace(/\s+/g, " ");
  if (v.length < 2) return { ok: false, error: "Nama minimal 2 karakter" };
  if (v.length > 60) return { ok: false, error: "Nama maksimal 60 karakter" };
  if (containsEmoji(v)) return { ok: false, error: "Nama tidak boleh mengandung emoji" };
  // Hanya huruf (termasuk aksara beraksen), spasi, apostrof, dan tanda hubung.
  if (!/^[\p{L}][\p{L}\s.'-]*$/u.test(v)) {
    return { ok: false, error: "Nama hanya boleh berisi huruf, spasi, apostrof, dan tanda hubung" };
  }
  // Angka berlebihan: angka sama sekali tidak diizinkan di nama asli.
  if (/\d/.test(v)) return { ok: false, error: "Nama tidak boleh mengandung angka" };
  // Simbol berulang / pola palsu: huruf yang sama 4x berturut-turut, dll.
  if (/(.)\1{3,}/u.test(v.replace(/\s/g, ""))) {
    return { ok: false, error: "Nama tidak terlihat seperti nama asli" };
  }
  const lower = v.toLowerCase();
  if (BANNED_NAME_WORDS.some((w) => lower === w || lower.split(/\s+/).includes(w))) {
    return { ok: false, error: "Nama ini tidak bisa dipakai" };
  }
  return { ok: true };
}

/**
 * Username: huruf kecil, 3–30 karakter, alfanumerik + underscore,
 * harus diawali huruf, tanpa underscore ganda/berurutan di ujung.
 */
export function validateUsername(username: unknown): ValidationResult {
  if (typeof username !== "string") return { ok: false, error: "Username wajib diisi" };
  const v = username.trim().toLowerCase();
  if (v.length < 3) return { ok: false, error: "Username minimal 3 karakter" };
  if (v.length > 30) return { ok: false, error: "Username maksimal 30 karakter" };
  if (!/^[a-z][a-z0-9_]*$/.test(v)) {
    return { ok: false, error: "Username hanya boleh huruf kecil, angka, dan underscore, diawali huruf" };
  }
  if (v.includes("__") || v.endsWith("_")) {
    return { ok: false, error: "Username tidak boleh memakai underscore ganda atau diakhiri underscore" };
  }
  return { ok: true };
}

/** Normalisasi username ke bentuk kanonis (huruf kecil, tanpa spasi). */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

/**
 * Konten status: teks saja, maks 2000 karakter, minimal 1 karakter non-spasi.
 * Tanpa lampiran — penolakan multipart/form-data ditangani di route (tahap 3);
 * validator ini hanya memeriksa isi teksnya.
 */
export function validatePostContent(content: unknown): ValidationResult {
  if (typeof content !== "string") return { ok: false, error: "Cerita wajib berupa teks" };
  const v = content.trim();
  if (v.length < 1) return { ok: false, error: "Cerita tidak boleh kosong" };
  if (content.length > MAX_POST_LENGTH) {
    return { ok: false, error: `Cerita maksimal ${MAX_POST_LENGTH} karakter` };
  }
  return { ok: true };
}

/** Konten komentar: teks saja, maks 1000 karakter. */
export function validateCommentContent(content: unknown): ValidationResult {
  if (typeof content !== "string") return { ok: false, error: "Komentar wajib berupa teks" };
  const v = content.trim();
  if (v.length < 1) return { ok: false, error: "Komentar tidak boleh kosong" };
  if (content.length > MAX_COMMENT_LENGTH) {
    return { ok: false, error: `Komentar maksimal ${MAX_COMMENT_LENGTH} karakter` };
  }
  return { ok: true };
}

/** Bio profil: maks 160 karakter. */
export function validateBio(bio: unknown): ValidationResult {
  if (typeof bio !== "string") return { ok: false, error: "Bio wajib berupa teks" };
  if (bio.length > MAX_BIO_LENGTH) {
    return { ok: false, error: `Bio maksimal ${MAX_BIO_LENGTH} karakter` };
  }
  return { ok: true };
}

/** Email: bentuk dasar saja (verifikasi sungguhan lewat kode / Google). */
export function validateEmail(email: unknown): ValidationResult {
  if (typeof email !== "string") return { ok: false, error: "Email wajib diisi" };
  const v = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) {
    return { ok: false, error: "Alamat email tidak valid" };
  }
  return { ok: true };
}

export const MAX_TOPIC_LENGTH = 50;

/**
 * Topik status (tahap 3b): teks bebas, maks 50 karakter; string kosong
 * (setelah di-trim) diperlakukan sebagai tanpa topik (null).
 */
export function validateTopic(topic: unknown): {
  ok: boolean;
  error?: string;
  value?: string | null;
} {
  if (typeof topic !== "string") return { ok: false, error: "Topik harus berupa teks" };
  const v = topic.trim();
  if (v.length === 0) return { ok: true, value: null };
  if (v.length > MAX_TOPIC_LENGTH) {
    return { ok: false, error: `Topik maksimal ${MAX_TOPIC_LENGTH} karakter` };
  }
  return { ok: true, value: v };
}
