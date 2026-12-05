// Tipe binding Cloudflare untuk Pikiran v2 (D1 + R2 + Email Sending + ASSETS).
// Dipakai bersama oleh index.ts, auth.ts, email.ts, dan pages-entry.ts.

export interface Env {
  DB: D1Database;
  AVATARS: R2Bucket;
  /** Binding Cloudflare Email Sending (`send_email`). Opsional: hanya dipakai bila EMAIL_MODE=live. */
  EMAIL?: {
    send: (message: EmailMessage) => Promise<void>;
  };
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID: string;
  EMAIL_FROM: string;
  /** "deferred" (default) | "live" — lihat PLAN.md §3. */
  EMAIL_MODE: string;
  /** "1" hanya lokal: respons register/resend menyertakan kode. JANGAN aktif di produksi. */
  DEV_SHOW_CODE: string;
  HASH_MEM_KIB: string;
  HASH_ITERATIONS: string;
  HASH_PARALLELISM: string;
  CRON_SECRET: string;
  TURNSTILE_SECRET?: string;
}

/** Waktu sekarang sebagai epoch DETIK (v2 memakai detik, bukan milidetik seperti v1). */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
