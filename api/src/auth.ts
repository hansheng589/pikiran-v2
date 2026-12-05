// Auth helpers untuk Cloudflare Workers — Pikiran v2.
// - Password: argon2id via ./argon2.ts (port sinkron hash-wasm —
//   lihat argon2.ts kenapa `import { argon2id } from "hash-wasm"`
//   langsung tidak bisa jalan di workerd). BUKAN PBKDF2 (PLAN.md §4).
//   Parameter dari env (HASH_MEM_KIB / HASH_ITERATIONS / HASH_PARALLELISM).
// - Token & kode verifikasi: disimpan sebagai SHA-256, dibandingkan
//   dengan perbandingan waktu-konstan.
// - Google: verifikasi ID token (JWT RS256) terhadap JWKS Google
//   (diadaptasi dari v1 — logika yang sama, tanpa perubahan perilaku).

import { argon2id, argon2Verify } from "./argon2";
import type { Env } from "./env";

const enc = new TextEncoder();

// ---------------------------------------------------------------------------
// Token acak & hashing SHA-256
// ---------------------------------------------------------------------------

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Perbandingan waktu-konstan untuk dua string (hash/kode/token). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

// ---------------------------------------------------------------------------
// argon2id (port sinkron hash-wasm di ./argon2.ts) — satu-satunya hash
// password untuk akun baru di v2.
// Format simpan: string hash-wasm, mis.
//   $argon2id$v=19$m=19456,t=2,p=1$<salt-b64>$<hash-b64>
// ---------------------------------------------------------------------------

export interface ArgonParams {
  memorySize: number;
  iterations: number;
  parallelism: number;
}

export function argonParams(env: Env): ArgonParams {
  const memorySize = Number(env.HASH_MEM_KIB ?? 19456) || 19456;
  const iterations = Number(env.HASH_ITERATIONS ?? 2) || 2;
  const parallelism = Number(env.HASH_PARALLELISM ?? 1) || 1;
  return { memorySize, iterations, parallelism };
}

export async function hashPassword(password: string, env: Env): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const { memorySize, iterations, parallelism } = argonParams(env);
  return argon2id({
    password,
    salt,
    parallelism,
    iterations,
    memorySize,
    hashLength: 32,
    outputType: "encoded",
  }) as string;
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  return argon2Verify({ password, hash: encodedHash });
}

// ---------------------------------------------------------------------------
// Rate limiting sederhana (in-memory per isolate — best effort; cukup untuk
// menahan brute force kasar di tahap awal, seperti v1. KV dicatat sebagai
// peningkatan di PLAN.md §5.)
// ---------------------------------------------------------------------------

const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= limit) return false;
  arr.push(now);
  buckets.set(key, arr);
  return true;
}

// ---------------------------------------------------------------------------
// Google ID token (JWT) — verifikasi tanda tangan RS256 terhadap JWKS Google.
// ---------------------------------------------------------------------------

function b64decode(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function b64urlDecode(input: string): Uint8Array {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return b64decode(padded);
}

interface GooglePayload {
  iss: string;
  aud: string;
  sub: string;
  email: string;
  email_verified?: boolean | string;
  name?: string;
  exp: number;
}

let jwksCache: { keys: JsonWebKey[]; fetchedAt: number } | null = null;

async function getGoogleJwks(): Promise<JsonWebKey[]> {
  const now = Date.now();
  if (jwksCache && now - jwksCache.fetchedAt < 60 * 60 * 1000) return jwksCache.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new Error("Gagal mengambil JWKS Google");
  const data = (await res.json()) as { keys: JsonWebKey[] };
  jwksCache = { keys: data.keys, fetchedAt: now };
  return data.keys;
}

export async function verifyGoogleIdToken(
  credential: string,
  clientId: string,
): Promise<{ sub: string; email: string; name: string }> {
  const parts = credential.split(".");
  if (parts.length !== 3) throw new Error("Token Google tidak valid");
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { kid?: string; alg?: string };
  let payload: GooglePayload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(payloadB64)));
  } catch {
    throw new Error("Token Google tidak valid");
  }
  if (header.alg !== "RS256" || !header.kid) throw new Error("Token Google tidak valid");
  const keys = await getGoogleJwks();
  const jwk = keys.find((k) => (k as { kid?: string }).kid === header.kid);
  if (!jwk) throw new Error("Kunci Google tidak ditemukan");
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlDecode(sigB64),
    enc.encode(`${headerB64}.${payloadB64}`),
  );
  if (!ok) throw new Error("Tanda tangan token Google tidak valid");
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
    throw new Error("Penerbit token tidak dikenal");
  }
  if (payload.aud !== clientId) throw new Error("Token bukan untuk aplikasi ini");
  if (payload.exp * 1000 < Date.now()) throw new Error("Token Google kedaluwarsa");
  if (payload.email_verified !== true && payload.email_verified !== "true") {
    throw new Error("Email Google belum terverifikasi");
  }
  return { sub: payload.sub, email: payload.email.toLowerCase(), name: payload.name ?? "" };
}
