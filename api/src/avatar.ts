// Validasi foto profil — Pikiran v2 (tahap 2, direvisi: hapus Photon WASM).
//
// Aturan (blueprint §8): hanya JPG/PNG/WebP, tipe dicek dari ISI file
// (magic bytes, bukan ekstensi), disimpan di R2 dengan nama acak.
//
// PERUBAHAN PENDEKATAN (2026-12-05 — blocker deploy Workers Free):
// Dulu server me-resize gambar ke WebP 512×512 memakai @cf-wasm/photon.
// WASM Photon 1,57 MB (base64 2,09 MB) membuat `web/dist/_worker.js`
// hasil esbuild = 2,19 MB — di atas batas mentah 1 MB Workers Free.
// Workers Paid ($5/bulan) BUKAN pilihan (pengguna tidak punya uang), jadi
// Photon DIHAPUS dari worker. Resize kini dilakukan di sisi KLIEN
// (browser, canvas — lihat web/src/pages/Settings.tsx, pola yang sama
// dengan v1): potong persegi tengah, resize maks 512×512, format WebP
// (fallback JPEG), target maks ~200 KB. Server HANYA memvalidasi:
// magic bytes, tipe yang diizinkan, dan ukuran file — TANPA WASM.
//
// BATASAN YANG DITERIMA: server tidak lagi bisa memverifikasi dimensi
// persis gambar (butuh decode gambar = butuh WASM). Klien yang jujur
// selalu mengirim 512×512; klien nakal/teknis bisa mengirim gambar
// berdimensi lain selama tipenya valid dan ukurannya ≤ MAX_AVATAR_BYTES.
// Dampaknya terbatas: avatar ditampilkan kecil dengan CSS (object-fit),
// dan admin bisa menghapus avatar yang bermasalah. Batas ukuran file
// (512 KB) membatasi beban unduhan avatar.

export const AVATAR_SIZE = 512;
/** Batas ukuran file avatar di server (512 KB). Klien menargetkan
 *  ~200 KB lewat kompresi canvas; batas server memberi kelonggaran
 *  untuk foto detail, sekaligus mencegah file besar masuk R2. */
export const MAX_AVATAR_BYTES = 512 * 1024;

export type DetectedImage = { ext: ".jpg" | ".png" | ".webp"; mime: string };

/** Cek tipe gambar dari ISI (magic bytes), bukan ekstensi/nama file. */
export function detectImageType(bytes: Uint8Array): DetectedImage | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: ".jpg", mime: "image/jpeg" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { ext: ".png", mime: "image/png" };
  }
  // WebP: "RIFF" .... "WEBP" (ukuran file di byte 4-7, diabaikan).
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return { ext: ".webp", mime: "image/webp" };
  }
  return null;
}

export interface ValidatedAvatar {
  bytes: Uint8Array;
  ext: ".jpg" | ".png" | ".webp";
  mime: string;
}

/**
 * Validasi file avatar yang sudah di-resize klien. TIDAK mengubah isi
 * file — hanya memastikan tipenya valid (magic bytes) dan ukurannya
 * dalam batas. Melempar Error bila tidak valid; pemanggil mengubahnya
 * menjadi 400.
 */
export function validateAvatar(input: Uint8Array): ValidatedAvatar {
  if (input.length === 0) throw new Error("File gambar kosong");
  if (input.length > MAX_AVATAR_BYTES) {
    throw new Error("Foto profil maksimal 512 KB");
  }
  const detected = detectImageType(input);
  if (!detected) throw new Error("Foto profil harus JPG, PNG, atau WebP");
  return { bytes: input, ext: detected.ext, mime: detected.mime };
}
