// Deteksi konten krisis — Pikiran v2 (tahap 3).
//
// Dipakai POST /api/posts: mengembalikan `crisisDetected: boolean` di
// respons, supaya UI bisa menampilkan banner dukungan yang lembut kepada
// penulisnya sesudah mengirim (blueprint §9: kalimat empatik + layanan
// 119 ekstensi 8 Kemenkes). Banner UI + antrean prioritas admin dikerjakan
// tahap 8; di sini hanya deteksinya yang disiapkan.
//
// Prinsip: deteksi TIDAK PERNAH memblokir pengiriman status — hanya
// menandai. Daftar kata kunci sengaja dibatasi pada frasa eksplisit
// keinginan menyakiti diri / mengakhiri hidup (bukan kata sedih umum
// seperti "sedih", "lelah", atau "putus asa" saja) agar positif palsu
// pada curhat biasa tetap rendah. Pencocokan case-insensitive pada teks
// yang sudah di-lowercase; frasa multi-kata dicocokkan apa adanya.

/** Frasa yang mengarah ke keinginan menyakiti diri / mengakhiri hidup. */
export const CRISIS_KEYWORDS: readonly string[] = [
  "bunuh diri",
  "bunuh diriku",
  "mengakhiri hidup",
  "akhiri hidup",
  "mengakhiri nyawa",
  "akhiri nyawa",
  "ingin mati",
  "pengen mati",
  "mau mati",
  "ingin menghilang",
  "pengen menghilang",
  "menyakiti diri",
  "melukai diri",
  "sakiti diri",
  "lukai diri",
  "sayat diri",
  "menyayat",
  "gantung diri",
  "minum racun",
  "tidak ingin hidup",
  "tidak mau hidup",
  "nggak ingin hidup",
  "nggak mau hidup",
  "gak ingin hidup",
  "gak mau hidup",
  "lebih baik mati",
  "hidup tidak ada gunanya",
  "tidak ada gunanya hidup",
  "self-harm",
  "self harm",
];

/** True bila teks mengandung salah satu frasa krisis di atas. */
export function detectCrisis(text: string): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  const lower = text.toLowerCase();
  return CRISIS_KEYWORDS.some((kw) => lower.includes(kw));
}
