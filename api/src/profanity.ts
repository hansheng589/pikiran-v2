// Filter kata kasar / SARA / spam — Pikiran v2 (tahap 8).
//
// Dipakai POST /api/posts dan POST /api/posts/:id/comments. Prinsip
// (sesuai kontrak tahap 8): filter TIDAK PERNAH menolak atau menghapus
// konten secara otomatis — konten TETAP terkirim, tetapi bila ada yang
// cocok, server menyisipkan satu baris reports (reason 'filter', note =
// kategori yang cocok) supaya masuk antrean admin untuk ditinjau
// manusia. Positif palsu karena itu tidak merugikan penulis.
//
// Daftar ini sengaja WAJAR (bukan lengkap): kata kasar Indonesia yang
// umum, sebutan SARA/politis yang jelas merendahkan, dan pola spam
// sederhana. Daftar boleh diperluas tanpa mengubah kontrak API —
// kategorinya tetap tiga nilai di bawah ini.

export type ProfanityCategory = "kata-kasar" | "sara" | "spam";

/** Kata tunggal (dicocokkan utuh, bukan sebagai bagian kata lain). */
export const PROFANITY_WORDS: { word: string; category: ProfanityCategory }[] = [
  // Kata kasar Indonesia yang umum.
  { word: "anjing", category: "kata-kasar" },
  { word: "bangsat", category: "kata-kasar" },
  { word: "bajingan", category: "kata-kasar" },
  { word: "tolol", category: "kata-kasar" },
  { word: "goblok", category: "kata-kasar" },
  { word: "goblog", category: "kata-kasar" },
  { word: "bego", category: "kata-kasar" },
  { word: "dungu", category: "kata-kasar" },
  { word: "dongo", category: "kata-kasar" },
  { word: "idiot", category: "kata-kasar" },
  { word: "babi", category: "kata-kasar" },
  { word: "kontol", category: "kata-kasar" },
  { word: "memek", category: "kata-kasar" },
  { word: "pepek", category: "kata-kasar" },
  { word: "ngentot", category: "kata-kasar" },
  { word: "jancok", category: "kata-kasar" },
  { word: "jancuk", category: "kata-kasar" },
  { word: "asu", category: "kata-kasar" },
  { word: "kampret", category: "kata-kasar" },
  { word: "brengsek", category: "kata-kasar" },
  { word: "sialan", category: "kata-kasar" },
  { word: "keparat", category: "kata-kasar" },
  { word: "tahi", category: "kata-kasar" },
  { word: "puki", category: "kata-kasar" },
  { word: "itil", category: "kata-kasar" },
  { word: "lonte", category: "kata-kasar" },
  { word: "lontek", category: "kata-kasar" },
  { word: "sundal", category: "kata-kasar" },
  { word: "bejat", category: "kata-kasar" },
  // Kata kasar Inggris yang sering tercampur.
  { word: "fuck", category: "kata-kasar" },
  { word: "shit", category: "kata-kasar" },
  { word: "bitch", category: "kata-kasar" },
  { word: "bastard", category: "kata-kasar" },
  { word: "dick", category: "kata-kasar" },
  { word: "pussy", category: "kata-kasar" },
];

/**
 * Frasa / sebutan SARA atau politis yang jelas merendahkan. Kata "kafir"
 * telanjang TIDAK masuk daftar (istilah teologis dalam diskusi agama
 * yang sah); yang masuk hanya pemakaiannya sebagai makian.
 */
export const SARA_PHRASES: { word: string; category: ProfanityCategory }[] = [
  { word: "cebong", category: "sara" },
  { word: "kadrun", category: "sara" },
  { word: "cina babi", category: "sara" },
  { word: "babi cina", category: "sara" },
  { word: "antek cina", category: "sara" },
  { word: "antek asing", category: "sara" },
  { word: "kafir laknat", category: "sara" },
  { word: "dasar kafir", category: "sara" },
];

/** Pola spam sederhana (regex, case-insensitive). */
const SPAM_PATTERNS: RegExp[] = [
  /klik link/i,
  /wa\.me/i,
  /t\.me\//i,
  /bit\.ly/i,
  /tinyurl/i,
  /dapatkan uang/i,
  /uang gratis/i,
  /investasi pasti untung/i,
  /pasti untung/i,
  /join grup/i,
  /follow back/i,
  /sub ?4 ?sub/i,
  /like ?4 ?like/i,
  /hubungi wa/i,
  /chat wa/i,
  /promo besar/i,
  /diskon besar/i,
  /gratis!{2,}/i,
  /dapatkan .* gratis/i,
  /(.)\1{7,}/u, // karakter yang sama 8x berturut-turut ("aaaaaaaa")
  /\b(\w{3,})(\s+\1\b){5,}/i, // kata yang sama 6x berturut-turut
];

const URL_RE = /(?:https?:\/\/|www\.)[^\s]+/gi;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Kembalikan daftar kategori yang cocok di teks (unik, urutan
 * kata-kasar -> sara -> spam). [] = tidak ada yang cocok.
 */
export function detectProfanity(text: string): ProfanityCategory[] {
  if (typeof text !== "string" || text.length === 0) return [];
  const found = new Set<ProfanityCategory>();
  const normalized = text.toLowerCase().replace(/\s+/g, " ");
  for (const r of PROFANITY_WORDS) {
    // Cocokkan kata UTUH: "anjing" tidak cocok di "anjingan".
    const re = new RegExp(`(?<![a-z])${escapeRegExp(r.word)}(?![a-z])`, "i");
    if (re.test(text)) found.add(r.category);
  }
  for (const r of SARA_PHRASES) {
    if (normalized.includes(r.word)) found.add(r.category);
  }
  // Spam: dua tautan atau lebih dalam satu konten, atau salah satu pola.
  const urls = text.match(URL_RE) ?? [];
  if (urls.length >= 2) found.add("spam");
  for (const p of SPAM_PATTERNS) {
    if (p.test(text)) {
      found.add("spam");
      break;
    }
  }
  const order: ProfanityCategory[] = ["kata-kasar", "sara", "spam"];
  return order.filter((c) => found.has(c));
}
