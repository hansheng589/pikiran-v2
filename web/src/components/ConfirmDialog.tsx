// Dialog konfirmasi in-page bersama — Pikiran v2.
// SATU-SATUNYA cara konfirmasi aksi destruktif (hapus status/komentar/foto/
// akun, akhiri sesi, keluar perangkat). JANGAN PERNAH pakai dialog bawaan
// browser (confirm/alert/prompt) — di v1 dialog bawaan tidak muncul di
// browser sehingga tombol "Hapus Cerita" tidak merespons sama sekali.
// Dialog ini selalu tampil (overlay in-page), selalu disertai toast
// sukses/gagal dari pemanggil, dan wajib dipakai tahap 5 (hapus komentar),
// tahap 8 (admin hapus status/komentar) dan tahap 9 (hapus akun).

import { useEffect, useRef } from "react";

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onCancel,
  onConfirm,
  busy,
  /** Teks tombol konfirmasi saat aksi berjalan. Default "Menghapus…". */
  busyLabel = "Menghapus…",
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy: boolean;
  busyLabel?: string;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  // Fokus otomatis ke dialog saat muncul (aksesibilitas).
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  // Tutup dengan tombol Escape (kecuali aksi sedang berjalan).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [busy, onCancel]);

  return (
    <div className="dialog-overlay" role="presentation" onClick={onCancel}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="dialog card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        <p className="muted">{body}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
            Batal
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
