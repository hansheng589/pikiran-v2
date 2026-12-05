// Dialog laporan in-page — Pikiran v2 (tahap 8).
// Modal in-page (bukan dialog bawaan browser): 8 alasan laporan + catatan
// opsional. Dipakai PostCard (status), Comments (komentar), dan Profile
// (pengguna). Selalu disertai toast sukses/gagal dari pemanggil —
// onSubmit melempar bila gagal supaya dialog tetap terbuka.

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { REPORT_REASONS } from "../api";
import type { ReportReason } from "../api";

const MAX_NOTE = 500;

export function ReportDialog({
  title,
  targetLabel,
  onCancel,
  onSubmit,
}: {
  /** Judul dialog, mis. "Laporkan status ini?". */
  title: string;
  /** Label target yang dilaporkan, mis. "Status dari Andi". */
  targetLabel: string;
  onCancel: () => void;
  /** Mengirim laporan; lempar bila gagal (dialog tetap terbuka). */
  onSubmit: (reason: ReportReason, note: string) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState<ReportReason | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Fokus otomatis ke dialog saat muncul (aksesibilitas).
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  // Tutup dengan tombol Escape (kecuali laporan sedang dikirim).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [busy, onCancel]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit(reason, note.trim());
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Laporan tidak bisa dikirim. Coba lagi nanti.");
    } finally {
      setBusy(false);
    }
  }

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
        <p className="muted">{targetLabel}</p>
        <form onSubmit={submit}>
          <fieldset className="report-reasons">
            <legend className="field-label">Kenapa kamu melaporkan ini?</legend>
            {REPORT_REASONS.map((r) => (
              <label key={r.value} className="report-reason">
                <input
                  type="radio"
                  name="report-reason"
                  value={r.value}
                  checked={reason === r.value}
                  onChange={() => setReason(r.value)}
                />
                <span>{r.label}</span>
              </label>
            ))}
          </fieldset>
          <label className="field">
            <span className="field-label">Catatan (opsional)</span>
            <textarea
              className="field-input report-note"
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, MAX_NOTE))}
              placeholder="Ceritakan sedikit konteksnya bila perlu…"
              rows={3}
              maxLength={MAX_NOTE}
            />
            <span className="field-hint">{MAX_NOTE - note.length} karakter tersisa.</span>
          </label>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <p className="muted small">
            Laporanmu dibaca admin. Identitas pelapor tidak ditampilkan ke pengguna yang dilaporkan.
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || !reason}>
              {busy ? "Mengirim…" : "Kirim laporan"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
