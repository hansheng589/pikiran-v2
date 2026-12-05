// Pengiriman kode verifikasi email — Pikiran v2 (PLAN.md §3).
//
// Fakta free-tier: Workers Paid TIDAK aktif, dan Email Sending di paket
// gratis hanya bisa mengirim ke alamat tujuan yang sudah diverifikasi
// pemilik, serta butuh domain pengirim dengan DNS (SPF/DKIM) —
// pikiran.pages.dev tidak bisa dipakai sebagai domain pengirim.
//
// Karena itu pengiriman dikendalikan env EMAIL_MODE:
// - "live"     → kirim via binding Email Sending (env.EMAIL.send).
//                Butuh Workers Paid + domain pengirim terverifikasi.
// - "deferred" → (default) kode dibuat & di-hash normal, tetapi pengiriman
//                dilewati; respons register mengembalikan
//                { emailPending: true, verificationDeferred: true } dan UI
//                menjelaskan pendaftaran manual aktif penuh setelah
//                Workers Paid + domain pengirim siap. Google OAuth tetap
//                jalur utama dan berfungsi penuh di paket gratis.

import type { Env } from "./env";

export type EmailSendResult =
  | { mode: "live"; sent: true }
  | { mode: "deferred"; sent: false };

/** Kode verifikasi 6 digit, nol di depan dipertahankan ("004821"). */
export function generateVerificationCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, "0");
}

// `EmailMessage` tersedia sebagai global di runtime workerd, tetapi
// @cloudflare/workers-types hanya mengekspornya sebagai tipe — jadi
// konstruktor diambil dari globalThis (tanpa mengubah perilaku runtime).
const EmailMessageCtor = (
  globalThis as unknown as {
    EmailMessage: new (from: string, to: string, raw: string | ReadableStream) => EmailMessage;
  }
).EmailMessage;

function verificationEmailBody(code: string): string {
  return [
    "Halo,",
    "",
    `Kode verifikasi Pikiran kamu adalah: ${code}`,
    "",
    "Kode ini berlaku 10 menit. Jangan berikan kode ini kepada siapa pun.",
    "Kalau kamu tidak merasa mendaftar di Pikiran, abaikan email ini.",
    "",
    "— Pikiran",
  ].join("\n");
}

/**
 * Kirim kode verifikasi ke email tujuan.
 * Mengembalikan { mode, sent } agar pemanggil bisa membedakan pengiriman
 * sungguhan vs deferred (untuk respons API dan log).
 */
export async function sendVerificationCode(
  env: Env,
  toEmail: string,
  code: string,
): Promise<EmailSendResult> {
  if (env.EMAIL_MODE !== "live") {
    return { mode: "deferred", sent: false };
  }
  if (!env.EMAIL) {
    throw new Error("Binding Email Sending (EMAIL) belum dikonfigurasi");
  }
  const from = (env.EMAIL_FROM || "").trim();
  if (!from) {
    throw new Error("EMAIL_FROM belum diisi — domain pengirim belum siap");
  }
  const raw = [
    `From: Pikiran <${from}>`,
    `To: ${toEmail}`,
    "Subject: Kode verifikasi Pikiran",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    verificationEmailBody(code),
  ].join("\r\n");
  await env.EMAIL.send(new EmailMessageCtor(from, toEmail, raw));
  return { mode: "live", sent: true };
}
