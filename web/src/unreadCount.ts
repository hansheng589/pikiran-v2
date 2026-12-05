// Badge belum dibaca — event in-app (tahap 7).
// Halaman Notifikasi mengirim event ini setiap kali jumlah belum dibaca
// berubah (mis. setelah menandai dibaca); Layout mendengarkannya agar
// badge nav diperbarui seketika, tanpa menunggu polling 60 detik.

export const UNREAD_COUNT_EVENT = "pikiran-unread-count";

export function emitUnreadCount(unreadCount: number) {
  window.dispatchEvent(
    new CustomEvent(UNREAD_COUNT_EVENT, { detail: { unreadCount } }),
  );
}
