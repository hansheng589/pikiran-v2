// Klien API — Pikiran v2.
// Sesi memakai cookie httpOnly dari server, jadi semua request memakai
// credentials: "include". Kontrak auth: PLAN.md §5 + tugas tahap 1.

export interface ConfigResponse {
  googleClientId: string | null;
  emailMode: "deferred" | "live";
}

export interface HealthResponse {
  ok: boolean;
  now: number;
}

/** Anggota (member) sesuai kontrak: tidak pernah memuat email di
 *  respons publik — di sini hanya respons auth milik sendiri.
 *  v2 tidak mengenal WhatsApp sama sekali (tahap 1b).
 *  `status` + `deletedAt` (tahap 9): diisi backend di GET /api/auth/me —
 *  'active'/null untuk akun normal, 'deleted'/epoch-detik untuk akun
 *  dalam masa tenggang 30 hari penghapusan. */
export interface Member {
  id: string;
  displayName: string;
  username: string;
  email: string;
  avatarKey: string | null;
  bio: string | null;
  role: string;
  createdAt: number;
  /** Status akun (tahap 9): 'active' biasa; 'deleted' = sedang dalam
   *  masa tenggang 30 hari penghapusan akun, diisi bersama `deletedAt`. */
  status?: string;
  /** Epoch DETIK saat penghapusan akun diminta (masa tenggang 30 hari
   *  berjalan dari sini); null/undefined bila akun tidak dihapus. */
  deletedAt?: number | null;
}

/** Hasil POST /api/auth/register — pendaftaran masih pending sampai
 *  kode diverifikasi. `code` hanya ada bila DEV_SHOW_CODE=1 (lokal). */
export interface PendingRegistration {
  pendingId: string;
  email: string;
  expiresInSec: number;
  emailMode: "live" | "deferred";
  verificationDeferred: boolean;
  code?: string;
}

export interface SessionItem {
  id: string;
  userAgent: string;
  createdAt: number;
  expiresAt: number;
  current: boolean;
}

/** Perasaan status (blueprint §3.4) — 8 nilai tetap, huruf kapital
 *  sesuai kanon backend (api/src/validate.ts) dan skema D1. */
export type Feeling =
  | "Senang"
  | "Sedih"
  | "Lega"
  | "Cemas"
  | "Marah"
  | "Lelah"
  | "Bersyukur"
  | "Bingung";

export const FEELINGS: { value: Feeling; label: string }[] = [
  { value: "Senang", label: "Senang" },
  { value: "Sedih", label: "Sedih" },
  { value: "Lega", label: "Lega" },
  { value: "Cemas", label: "Cemas" },
  { value: "Marah", label: "Marah" },
  { value: "Lelah", label: "Lelah" },
  { value: "Bersyukur", label: "Bersyukur" },
  { value: "Bingung", label: "Bingung" },
];

export function feelingLabel(f: Feeling | null | undefined): string | null {
  if (!f) return null;
  return FEELINGS.find((x) => x.value === f)?.label ?? f;
}

/** Profil publik — tidak pernah memuat email (blueprint §3.9).
 *  `following` (opsional) diisi server bila penonton sedang mengikuti
 *  pengguna ini — dipakai FollowButton sebagai keadaan awal.
 *  `viewerBlocked` / `viewerMuted` (opsional, tahap 8 — perbaikan B2):
 *  penonton yang login memblokir / membisukan pengguna ini; dipakai
 *  halaman Profil sebagai keadaan awal tombol "Batalkan blokir" /
 *  "Batal bisukan" supaya tetap tampil setelah refresh. Anonim dan
 *  profil sendiri selalu false; yang diblokir OLEH pengguna ini tidak
 *  mendapat profil sama sekali (404). */
export interface PublicUser {
  id: string;
  displayName: string;
  username: string;
  avatarKey: string | null;
  bio: string | null;
  postCount: number;
  followerCount: number;
  followingCount: number;
  createdAt: number;
  following?: boolean;
  viewerBlocked?: boolean;
  viewerMuted?: boolean;
}

export interface PostAuthor {
  id: string;
  displayName: string;
  username: string;
  avatarKey: string | null;
}

export interface Post {
  id: string;
  author: PostAuthor;
  content: string;
  /** Topik bebas penulis (teks bebas maks 50 karakter, tahap 3b) —
   *  null bila status tanpa topik. */
  topic: string | null;
  feeling: Feeling | null;
  /** 0/1 dari server (kolom D1 content_warning). */
  contentWarning: number;
  visibility: "public" | "followers";
  /** 0/1 dari server (kolom D1 comments_enabled). */
  commentsEnabled: number;
  reactionCount: number;
  commentCount: number;
  myReaction: string | null;
  createdAt: number;
  editedAt: number | null;
}

export interface PaginatedPosts {
  items: Post[];
  nextCursor: string | null;
}

/** Jenis reaksi suportif (blueprint §3.7) — satu pengguna memegang satu
 *  reaksi per target, bisa diganti atau dicabut. */
export type ReactionType = "suka" | "peluk" | "semangat" | "aku-juga";

export const REACTION_TYPES: ReactionType[] = ["suka", "peluk", "semangat", "aku-juga"];

/** Jumlah reaksi per tipe + total (kontrak tahap 6). */
export interface ReactionCounts {
  suka: number;
  peluk: number;
  semangat: number;
  akuJuga: number;
  total: number;
}

export function emptyReactionCounts(total = 0): ReactionCounts {
  return { suka: 0, peluk: 0, semangat: 0, akuJuga: 0, total };
}

export interface CommentAuthor {
  id: string;
  displayName: string;
  username: string;
  avatarKey: string | null;
}

/** Komentar (kontrak tahap 5). `replyTo` diisi server untuk balasan —
 *  penulis komentar yang dibalas. `editedAt` null bila belum pernah
 *  diedit. Waktu epoch DETIK (v2). */
export interface Comment {
  id: string;
  postId: string;
  author: CommentAuthor;
  parentId: string | null;
  replyTo: { username: string; displayName: string } | null;
  content: string;
  createdAt: number;
  editedAt: number | null;
}

/** Thread komentar tingkat atas + balasannya (1 level, balasan terlama
 *  dulu; tingkat atas terbaru dulu). */
export interface CommentThread extends Comment {
  replies: Comment[];
}

export interface PaginatedComments {
  items: CommentThread[];
  nextCursor: string | null;
}

/** Alasan laporan (kontrak tahap 8). Nilai dikirim apa adanya ke
 *  POST /api/reports. CATATAN: komentar skema D1 (migrations/
 *  0001_schema.sql) menulis "dewasa" dan "menyakit-diri", sedangkan
 *  kontrak tahap 8 memakai "konten-dewasa" dan "menyakiti-diri" —
 *  kontrak tahap 8 yang dipakai di sini; backend wajib menerima nilai
 *  kontrak ini (kolom reason tidak punya CHECK constraint). */
export type ReportReason =
  | "spam"
  | "pelecehan"
  | "ujaran-kebencian"
  | "akun-palsu"
  | "konten-dewasa"
  | "ancaman"
  | "menyakiti-diri"
  | "lainnya";

/** 8 alasan laporan + label Bahasa Indonesia (tahap 8). */
export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: "spam", label: "Spam" },
  { value: "pelecehan", label: "Pelecehan" },
  { value: "ujaran-kebencian", label: "Ujaran kebencian" },
  { value: "akun-palsu", label: "Akun palsu" },
  { value: "konten-dewasa", label: "Konten dewasa" },
  { value: "ancaman", label: "Ancaman" },
  { value: "menyakiti-diri", label: "Menyakiti diri" },
  { value: "lainnya", label: "Lainnya" },
];

/** Label alasan laporan, termasuk alasan sistem ('krisis' dari deteksi
 *  krisis, 'filter' dari filter kata) yang hanya muncul di antrean admin. */
export function reportReasonLabel(reason: string): string {
  if (reason === "krisis") return "Krisis (terdeteksi sistem)";
  if (reason === "filter") return "Filter kata (terdeteksi sistem)";
  return REPORT_REASONS.find((r) => r.value === reason)?.label ?? reason;
}

/** Jenis target laporan (kontrak tahap 8). */
export type ReportTargetType = "post" | "comment" | "user";

/** Satu laporan di antrean admin (kontrak tahap 8). Nama field mengikuti
 *  kata-kata kontrak ("item membawa pelapor, reason, konteks target");
 *  bila backend memakai nama lain, sesuaikan di sini saja. */
export interface AdminReport {
  id: string;
  reporter: { id: string; displayName: string; username: string } | null;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  note: string | null;
  status: "open" | "resolved" | "dismissed";
  createdAt: number;
  /** Kutipan isi target (status/komentar) atau nama pengguna yang dilaporkan. */
  targetContent: string | null;
  /** Penulis konten yang dilaporkan (null bila targetnya pengguna). */
  targetAuthor: { id: string; displayName: string; username: string } | null;
  /** Id status pemilik komentar (bila backend mengembalikannya) — untuk tautan. */
  targetPostId?: string | null;
  /** Username pengguna yang dilaporkan (bila backend mengembalikannya). */
  targetUsername?: string | null;
}

/** Satu anggota di daftar admin (kontrak tahap 8). */
export interface AdminUser {
  id: string;
  displayName: string;
  username: string;
  email: string;
  role: string;
  status: string;
  createdAt: number;
}

/** Daftar pengguna berpaginasi (pengikut / mengikuti). */
export interface PaginatedUsers {
  items: PublicUser[];
  nextCursor: string | null;
}

/** Jenis notifikasi (kontrak tahap 7 + DM tahap 8b). */
export type NotificationType = "follow" | "reaction" | "comment" | "reply" | "mention" | "dm";

export interface NotificationActor {
  id: string;
  displayName: string;
  username: string;
  /** URL foto profil siap pakai (bisa null bila belum ada foto). */
  avatarUrl: string | null;
}

/** Satu notifikasi. `readAt` null = belum dibaca. `postId`/`commentId`
 *  null bila jenisnya tidak menunjuk ke status/komentar (mis. follow).
 *  `conversationId` (tahap 8b) diisi bila jenisnya 'dm' — percakapan
 *  yang dituju. Waktu epoch DETIK (v2). */
export interface NotificationItem {
  id: string;
  type: NotificationType;
  /** Null bila actor_id null — backend menjamin tidak terjadi di praktik
   *  (semua insert notifikasi selalu mengisi actor_id); frontend menyaring
   *  defensif supaya render tidak crash bila suatu saat muncul. */
  actor: NotificationActor | null;
  postId: string | null;
  commentId: string | null;
  conversationId?: string | null;
  readAt: number | null;
  createdAt: number;
}

/** Hasil GET /api/notifications — terbaru dulu, halaman 20. */
export interface NotificationsResponse {
  notifications: NotificationItem[];
  nextCursor: string | null;
  unreadCount: number;
}

/** Hasil POST/DELETE /api/users/:id/follow (kontrak tahap 4). */
export interface FollowResult {
  following: boolean;
  followerCount: number;
}

/** --- DM 1 lawan 1 (kontrak tahap 8b) ---------------------------------- */

/** Lawan bicara dalam percakapan DM. `avatarUrl` adalah URL foto profil
 *  siap pakai (bukan avatarKey seperti di PublicUser). */
export interface DmUser {
  id: string;
  displayName: string;
  username: string;
  avatarUrl: string | null;
}

/** Pesan terakhir sebuah percakapan (ringkasan di daftar). */
export interface DmLastMessage {
  id: string;
  content: string;
  senderId: string;
  createdAt: number;
}

/** Satu percakapan DM. `unreadCount` = pesan belum dibaca di percakapan
 *  ini; `updatedAt` = aktivitas terakhir (epoch DETIK). */
export interface DmConversation {
  id: string;
  otherUser: DmUser;
  lastMessage: DmLastMessage | null;
  unreadCount: number;
  updatedAt: number;
}

/** Hasil GET /api/dm/conversations — urut updated_at menurun. */
export interface DmConversationsResponse {
  conversations: DmConversation[];
  totalUnread: number;
}

/** Satu pesan DM. `readAt` null = belum dibaca lawan bicara.
 *  Waktu epoch DETIK (v2). */
export interface DmMessage {
  id: string;
  senderId: string;
  content: string;
  createdAt: number;
  readAt: number | null;
}

/** Hasil GET /api/dm/conversations/:id/messages — terbaru dulu,
 *  halaman 20. */
export interface DmMessagesResponse {
  messages: DmMessage[];
  nextCursor: string | null;
}

/** URL avatar — disajikan lewat GET /api/avatars/:key (biner gambar). */
export function avatarUrl(avatarKey: string | null | undefined): string | null {
  if (!avatarKey) return null;
  return `/api/avatars/${encodeURIComponent(avatarKey)}`;
}

export interface GoogleLoginResponse {
  member?: Member;
  needsProfile?: boolean;
  profileToken?: string;
  googleEmail?: string;
  googleName?: string;
}

export class ApiError extends Error {
  status: number;
  /** Sisa percobaan kode verifikasi (error 400 dari /verify). */
  attemptsLeft?: number;
  /** Jeda sebelum boleh kirim ulang (error 429 dari /resend). */
  retryAfterSec?: number;
  constructor(message: string, status: number, extra?: { attemptsLeft?: number; retryAfterSec?: number }) {
    super(message);
    this.status = status;
    this.attemptsLeft = extra?.attemptsLeft;
    this.retryAfterSec = extra?.retryAfterSec;
  }
}

/** Alias untuk error dari endpoint auth — dipakai halaman auth. */
export type AuthError = ApiError;

async function handleResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === "string" ? data.error : "Terjadi kesalahan",
      res.status,
      {
        attemptsLeft: typeof data.attemptsLeft === "number" ? data.attemptsLeft : undefined,
        retryAfterSec: typeof data.retryAfterSec === "number" ? data.retryAfterSec : undefined,
      },
    );
  }
  return data as T;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  return handleResponse<T>(res);
}

/** Request multipart (upload avatar) — TANPA header Content-Type JSON
 *  agar browser mengatur boundary FormData sendiri. */
async function reqForm<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    method: "POST",
    body: form,
  });
  return handleResponse<T>(res);
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return req<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

export const api = {
  config: () => req<ConfigResponse>("/api/config"),
  health: () => req<HealthResponse>("/api/health"),

  auth: {
    register: (body: {
      displayName: string;
      username: string;
      email: string;
      password: string;
      acceptTerms: boolean;
    }) => post<PendingRegistration>("/api/auth/register", body),

    verify: (body: { pendingId: string; code: string }) =>
      post<{ member: Member }>("/api/auth/verify", body),

    resend: (body: { pendingId: string }) =>
      post<{ resent: boolean; resendsLeft: number; nextResendInSec: number }>("/api/auth/resend", body),

    login: (body: { email: string; password: string }) =>
      post<{ member: Member }>("/api/auth/login", body),

    logout: () => post<{ ok: boolean }>("/api/auth/logout"),

    logoutAll: () => post<{ ok: boolean; revokedCount: number }>("/api/auth/logout-all"),

    sessions: () => req<{ sessions: SessionItem[] }>("/api/auth/sessions"),

    deleteSession: (id: string) =>
      req<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),

    forgot: (body: { email: string }) => post<{ ok: boolean }>("/api/auth/forgot", body),

    reset: (body: { token: string; newPassword: string }) =>
      post<{ ok: boolean }>("/api/auth/reset", body),

    me: () => req<{ member: Member }>("/api/auth/me"),

    googleLogin: (credential: string) =>
      post<GoogleLoginResponse>("/api/auth/google", { credential }),

    completeProfile: (body: {
      profileToken: string;
      displayName: string;
      username: string;
      acceptTerms: boolean;
    }) => post<{ member: Member }>("/api/auth/complete-profile", body),
  },

  /** Profil publik + daftar status pengguna (tahap 2/3) + follow (tahap 4). */
  users: {
    getByUsername: (username: string) =>
      req<{ user: PublicUser }>(`/api/users/${encodeURIComponent(username)}`),

    getPosts: (id: string, cursor?: string | null) =>
      req<PaginatedPosts>(
        `/api/users/${encodeURIComponent(id)}/posts${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),

    follow: (id: string) =>
      post<FollowResult>(`/api/users/${encodeURIComponent(id)}/follow`, {}),

    unfollow: (id: string) =>
      req<FollowResult>(`/api/users/${encodeURIComponent(id)}/follow`, { method: "DELETE" }),

    /** Blokir pengguna (tahap 8). Bukan diri sendiri; POST idempotent. */
    block: (id: string) =>
      post<{ ok?: boolean }>(`/api/users/${encodeURIComponent(id)}/block`, {}),

    /** Batalkan blokir. Relasi tak ada → 404 dari server. */
    unblock: (id: string) =>
      req<{ ok?: boolean }>(`/api/users/${encodeURIComponent(id)}/block`, { method: "DELETE" }),

    /** Bisukan pengguna (tahap 8). POST idempotent. */
    mute: (id: string) =>
      post<{ ok?: boolean }>(`/api/users/${encodeURIComponent(id)}/mute`, {}),

    /** Batalkan bisu. Relasi tak ada → 404 dari server. */
    unmute: (id: string) =>
      req<{ ok?: boolean }>(`/api/users/${encodeURIComponent(id)}/mute`, { method: "DELETE" }),

    followers: (id: string, cursor?: string | null) =>
      req<PaginatedUsers>(
        `/api/users/${encodeURIComponent(id)}/followers${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),

    following: (id: string, cursor?: string | null) =>
      req<PaginatedUsers>(
        `/api/users/${encodeURIComponent(id)}/following${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),

    suggestions: () => req<{ users: PublicUser[] }>("/api/users/suggestions"),
  },

  /** Feed beranda & jelajah (tahap 4). */
  feed: {
    home: (cursor?: string | null) =>
      req<PaginatedPosts>(`/api/feed/home${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),

    explore: (tab: "latest" | "hot", cursor?: string | null, topic?: string | null) =>
      req<PaginatedPosts>(
        `/api/feed/explore?tab=${tab}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}${topic ? `&topic=${encodeURIComponent(topic)}` : ""}`,
      ),
  },

  /** Pencarian pengguna (tahap 4). */
  search: {
    users: (q: string) =>
      req<{ users: PublicUser[] }>(`/api/search/users?q=${encodeURIComponent(q)}`),
  },

  /** Profil milik sendiri (tahap 2) + hapus akun & unduh data (tahap 9).
   *  Kontrak tahap 9 (sudah disediakan backend — lihat api/src/index.ts):
   *  - DELETE /api/me → { ok: true, deletionRequestedAt: <epoch detik>,
   *    permanentlyDeletedAt: <epoch detik, deletionRequestedAt + 30 hari>,
   *    graceDays: 30 }. Akun masuk status 'deleted' (masa tenggang
   *    30 hari), semua sesi dicabut.
   *  - POST /api/me/cancel-deletion → { member: Member,
   *    deletionCancelled: true } + sesi baru. TIDAK memakai cookie sesi
   *    (sesi sudah dicabut saat hapus) — autentikasi dengan kredensial
   *    yang sama seperti login: { email, password } ATAU { email,
   *    credential } (ID token Google, untuk akun Google-only). Halaman
   *    khusus /batalkan-penghapusan memakai endpoint ini (perbaikan B1).
   *  - GET /api/me/export → JSON (akun, status, komentar, reaksi, follow,
   *    dan data milik pengguna) sebagai file unduhan. */
  me: {
    update: (body: { displayName?: string; bio?: string | null }) =>
      req<{ member: Member }>("/api/me", { method: "PATCH", body: JSON.stringify(body) }),

    uploadAvatar: (file: File) => {
      const form = new FormData();
      form.append("avatar", file);
      return reqForm<{ avatarKey: string }>("/api/me/avatar", form);
    },

    /** Minta penghapusan akun (masa tenggang 30 hari, bisa dibatalkan).
     *  Respons memakai `deletionRequestedAt` (bukan `deletedAt`) —
     *  sesuai backend (perbaikan NB1). */
    deleteAccount: () =>
      req<{ ok: boolean; deletionRequestedAt: number; permanentlyDeletedAt: number; graceDays: number }>("/api/me", {
        method: "DELETE",
      }),

    /** Batalkan penghapusan akun yang masih dalam masa tenggang.
     *  Perbaikan B1: wajib membawa kredensial (email + kata sandi, atau
     *  email + ID token Google) karena sesi sudah dicabut saat hapus —
     *  memanggil tanpa body selalu 400 dari backend. */
    cancelDeletion: (body: { email: string; password: string } | { email: string; credential: string }) =>
      post<{ member: Member; deletionCancelled: boolean }>("/api/me/cancel-deletion", body),

    /** Unduh semua data milik pengguna sebagai Blob JSON. Memakai fetch
     *  mentah (bukan handleResponse) supaya respons diperlakukan sebagai
     *  file, bukan JSON yang langsung diparse. */
    exportData: async (): Promise<Blob> => {
      const res = await fetch("/api/me/export", { credentials: "include" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        throw new ApiError(
          typeof data.error === "string" ? data.error : "Data tidak bisa diunduh.",
          res.status,
        );
      }
      return res.blob();
    },
  },

  /** Status (tahap 3). */
  posts: {
    create: (body: {
      content: string;
      topic?: string | null;
      feeling?: Feeling | null;
      contentWarning?: boolean;
      visibility?: "public" | "followers";
    }) => post<{ post: Post; crisisDetected?: boolean }>("/api/posts", body),

    get: (id: string) => req<{ post: Post }>(`/api/posts/${encodeURIComponent(id)}`),

    update: (
      id: string,
      body: {
        content?: string;
        topic?: string | null;
        feeling?: Feeling | null;
        contentWarning?: boolean;
        visibility?: "public" | "followers";
        commentsEnabled?: boolean;
      },
    ) => req<{ post: Post }>(`/api/posts/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),

    delete: (id: string) =>
      req<{ ok: boolean }>(`/api/posts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },

  /** Komentar & balasan 1 level (tahap 5). */
  comments: {
    list: (postId: string, cursor?: string | null) =>
      req<PaginatedComments>(
        `/api/posts/${encodeURIComponent(postId)}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),

    create: (postId: string, body: { content: string; parentId?: string }) =>
      post<{ comment: Comment }>(`/api/posts/${encodeURIComponent(postId)}/comments`, body),

    update: (id: string, body: { content: string }) =>
      req<{ comment: Comment }>(`/api/comments/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      }),

    remove: (id: string) =>
      req<{ ok: boolean }>(`/api/comments/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },

  /** Reaksi suportif (tahap 6). */
  reactions: {
    /** Beri atau ganti reaksi (PUT). Mengembalikan reaksi aktif + jumlah baru. */
    set: (targetType: "post" | "comment", targetId: string, type: ReactionType) =>
      req<{ myReaction: string; counts: ReactionCounts }>("/api/reactions", {
        method: "PUT",
        body: JSON.stringify({ targetType, targetId, type }),
      }),

    /** Cabut reaksi (DELETE). */
    remove: (targetType: "post" | "comment", targetId: string) =>
      req<{ myReaction: null; counts: ReactionCounts }>("/api/reactions", {
        method: "DELETE",
        body: JSON.stringify({ targetType, targetId }),
      }),

    /** Jumlah per tipe + reaksi aktif penonton (bila masuk). */
    get: (targetType: "post" | "comment", targetId: string) =>
      req<{ counts: ReactionCounts; myReaction: string | null }>(
        `/api/reactions?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}`,
      ),

    /** Siapa yang bereaksi (opsional filter per tipe), berpaginasi kursor. */
    users: (targetType: "post" | "comment", targetId: string, type?: ReactionType, cursor?: string | null) =>
      req<{ users: PublicUser[]; nextCursor: string | null }>(
        `/api/reactions/users?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}${type ? `&type=${encodeURIComponent(type)}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),
  },

  /** Notifikasi (tahap 7). */
  notifications: {
    /** Daftar notifikasi, terbaru dulu, halaman 20. */
    list: (cursor?: string | null) =>
      req<NotificationsResponse>(
        `/api/notifications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),

    /** Hitung ringan jumlah belum dibaca (tahap 9 — endpoint
     *  GET /api/notifications/count sudah ada di backend).
     *  Layout memakai ini dan jatuh kembali ke list() bila 404 — fallback
     *  itu dipertahankan sebagai pertahanan bila endpoint suatu saat
     *  tidak tersedia, bukan karena endpoint belum dibuat (NB3). */
    count: () => req<{ unreadCount: number }>("/api/notifications/count"),

    /** Tandai dibaca: id tertentu, atau SEMUA bila tanpa ids.
        `{ids: []}` (array kosong) dikirim apa adanya — backend tidak
        menandai apa-apa (NB1 tahap 7: jangan diubah jadi `{}`). */
    markRead: (ids?: string[]) =>
      post<{ unreadCount: number }>(
        "/api/notifications/read",
        ids !== undefined ? { ids } : {},
      ),
  },

  /** Laporan konten/pengguna (tahap 8). */
  reports: {
    /** Laporkan status/komentar/pengguna. Mengembalikan id laporan. */
    create: (body: {
      targetType: ReportTargetType;
      targetId: string;
      reason: ReportReason;
      note?: string;
    }) => post<{ id: string }>("/api/reports", body),
  },

  /** DM 1 lawan 1 (tahap 8b) — hanya saling follow, teks maks 2000
   *  karakter, tanpa lampiran. Kontrak: PLAN.md §5 + tugas tahap 8b. */
  dm: {
    /** Daftar percakapan + pesan terakhir + unread per percakapan +
     *  totalUnread. */
    listConversations: () => req<DmConversationsResponse>("/api/dm/conversations"),

    /** Buat (201) atau kembalikan (200) percakapan dengan pengguna ini.
     *  Bukan saling follow / diblokir → 403; diri sendiri → 400.
     *  Body memakai `user_id` (snake_case) sesuai kontrak. */
    createConversation: (userId: string) =>
      post<{ conversation: DmConversation }>("/api/dm/conversations", { user_id: userId }),

    /** Pesan sebuah percakapan, terbaru dulu, halaman 20. */
    listMessages: (id: string, cursor?: string | null) =>
      req<DmMessagesResponse>(
        `/api/dm/conversations/${encodeURIComponent(id)}/messages${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),

    /** Kirim pesan teks (1–2000 karakter). Unfollow/blokir → 403;
     *  tautan akun <7 hari / terlalu panjang → 400; rate limit → 429. */
    sendMessage: (id: string, content: string) =>
      post<{ message: DmMessage }>(`/api/dm/conversations/${encodeURIComponent(id)}/messages`, {
        content,
      }),

    /** Tandai semua pesan di percakapan ini sudah dibaca. */
    markRead: (id: string) =>
      post<{ unreadCount: number }>(`/api/dm/conversations/${encodeURIComponent(id)}/read`, {}),

    /** Laporkan satu pesan DM (8 alasan kanonik yang sama).
     *  Mengembalikan id laporan. */
    reportMessage: (id: string, body: { reason: ReportReason; note?: string }) =>
      post<{ id: string }>(`/api/dm/messages/${encodeURIComponent(id)}/report`, body),
  },

  /** Panel admin (tahap 8) — semua endpoint role admin saja (selain itu
   *  403 dari server). Frontend tidak memanggilnya bila /api/me
   *  menunjukkan role bukan admin (guard di halaman Admin). */
  admin: {
    /** Antrean laporan, terbaru dulu. `status` kosong = semua. Item
     *  krisis (reason 'krisis') diprioritaskan paling atas oleh server;
     *  frontend mengurutkan ulang sebagai jaring pengaman. */
    listReports: (status?: "" | "open" | "resolved" | "dismissed", cursor?: string | null) => {
      const q = new URLSearchParams();
      if (status) q.set("status", status);
      if (cursor) q.set("cursor", cursor);
      const suffix = q.toString();
      return req<{ reports: AdminReport[]; nextCursor: string | null }>(
        `/api/admin/reports${suffix ? `?${suffix}` : ""}`,
      );
    },

    /** Selesaikan / tolak laporan. `note` opsional. */
    resolveReport: (id: string, body: { action: "resolved" | "dismissed"; note?: string }) =>
      post<{ ok?: boolean; report?: AdminReport }>(`/api/admin/reports/${encodeURIComponent(id)}/resolve`, body),

    /** Daftar anggota (pencarian nama/username/email), terbaru dulu. */
    listUsers: (search?: string, cursor?: string | null) => {
      const q = new URLSearchParams();
      if (search) q.set("search", search);
      if (cursor) q.set("cursor", cursor);
      const suffix = q.toString();
      return req<{ users: AdminUser[]; nextCursor: string | null }>(
        `/api/admin/users${suffix ? `?${suffix}` : ""}`,
      );
    },

    /** Tangguhkan anggota (tidak bisa login/posting/komentar). */
    suspendUser: (id: string) =>
      post<{ ok?: boolean }>(`/api/admin/users/${encodeURIComponent(id)}/suspend`, {}),

    /** Aktifkan lagi anggota yang ditangguhkan. */
    unsuspendUser: (id: string) =>
      post<{ ok?: boolean }>(`/api/admin/users/${encodeURIComponent(id)}/unsuspend`, {}),

    /** Hapus anggota + semua kontennya (tidak bisa dibatalkan). */
    deleteUser: (id: string) =>
      req<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" }),

    /** Hapus status (moderasi). */
    deletePost: (id: string) =>
      req<{ ok: boolean }>(`/api/admin/posts/${encodeURIComponent(id)}`, { method: "DELETE" }),

    /** Hapus komentar (moderasi). */
    deleteComment: (id: string) =>
      req<{ ok: boolean }>(`/api/admin/comments/${encodeURIComponent(id)}`, { method: "DELETE" }),

    /** Buat tautan reset kata sandi anggota (berlaku 15 menit, tahap 1b).
     *  Akun Google-only → 409 dari server. */
    resetPassword: (id: string) =>
      post<{ resetLink: string }>(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, {}),
  },
};

/** Waktu relatif berbahasa Indonesia. `ts` dalam epoch DETIK (v2). */
export function timeAgo(tsSeconds: number): string {
  const diff = Date.now() - tsSeconds * 1000;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "baru saja";
  if (m < 60) return `${m} mnt lalu`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} jam lalu`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} hari lalu`;
  return new Date(tsSeconds * 1000).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
