// Badge belum dibaca untuk DM — event in-app (tahap 8b).
// Pola yang sama dengan badge notifikasi di unreadCount.ts: halaman
// Chat/ChatRoom mengirim event ini setiap kali totalUnread berubah
// (mis. setelah menandai dibaca); Layout mendengarkannya agar badge nav
// diperbarui seketika, tanpa menunggu polling 60 detik.

export const DM_UNREAD_COUNT_EVENT = "pikiran-dm-unread-count";

export function emitDmUnreadCount(totalUnread: number) {
  window.dispatchEvent(
    new CustomEvent(DM_UNREAD_COUNT_EVENT, { detail: { totalUnread } }),
  );
}
