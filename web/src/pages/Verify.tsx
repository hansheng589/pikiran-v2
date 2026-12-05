// Halaman verifikasi kode — Pikiran v2 (tahap 1).
// Kode 6 digit, hitung mundur 10 menit, kirim ulang (jeda 60 detik,
// maks 3x). Salah 5x → terkunci (423), kedaluwarsa → 410. Sukses → beranda.
// pendingId diambil dari state router (?pid=) atau sessionStorage
// (disimpan saat register agar refresh tidak kehilangan).

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import {
  AuthShell,
  Field,
  FormError,
  Notice,
  clearPendingDraft,
  formatCountdown,
  readPendingDraft,
} from "./auth-shared";

type Status = "form" | "expired" | "locked";

export function Verify() {
  const { setMember } = useAuth();
  const [pending, setPending] = useState(() => {
    const fromState = window.history.state as
      | { pendingId?: string; email?: string; expiresInSec?: number; code?: string }
      | null;
    const pid = new URLSearchParams(window.location.search).get("pid");
    const draft = readPendingDraft();
    const pendingId = fromState?.pendingId ?? pid ?? draft?.pendingId ?? "";
    const email = fromState?.email ?? draft?.email ?? "";
    const expiresAt =
      fromState?.expiresInSec !== undefined
        ? Date.now() + fromState.expiresInSec * 1000
        : (draft?.expiresAt ?? 0);
    return {
      pendingId,
      email,
      expiresAt,
      devCode: fromState?.code ?? draft?.code,
    };
  });
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>("form");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendsLeft, setResendsLeft] = useState<number | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNote, setResendNote] = useState("");
  const timerRef = useRef<number | null>(null);

  // Detik berjalan: hitung mundur kode + jeda kirim ulang.
  useEffect(() => {
    timerRef.current = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  useEffect(() => {
    setResendCooldown((c) => Math.max(0, c - 1));
  }, [now]);

  const msLeft = pending.expiresAt ? pending.expiresAt - now : 0;
  const expiredByClock = pending.expiresAt > 0 && msLeft <= 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setAttemptsLeft(null);
    if (!/^\d{6}$/.test(code.trim())) {
      setError("Kode berisi 6 angka. Periksa lagi, ya.");
      return;
    }
    setBusy(true);
    try {
      const r = await api.auth.verify({ pendingId: pending.pendingId, code: code.trim() });
      clearPendingDraft();
      setMember(r.member);
      navigate("/");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 410) setStatus("expired");
        else if (err.status === 423) setStatus("locked");
        else if (err.status === 400) {
          setError("Kode salah. Coba lagi, ya.");
          if (typeof err.attemptsLeft === "number") setAttemptsLeft(err.attemptsLeft);
        } else if (err.status === 404) {
          setError("Pendaftaran ini tidak ditemukan. Mungkin sudah kedaluwarsa — daftar ulang, ya.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Tidak bisa memeriksa kode saat ini. Coba lagi nanti.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setResendNote("");
    setError("");
    setResendBusy(true);
    try {
      const r = await api.auth.resend({ pendingId: pending.pendingId });
      setResendsLeft(r.resendsLeft);
      setResendCooldown(r.nextResendInSec);
      setResendNote("Kode baru sudah dikirim. Kode lama tidak berlaku lagi.");
      // Kode baru menggantikan yang lama — perbarui masa berlaku.
      setPending((p) => ({ ...p, expiresAt: Date.now() + 600 * 1000, devCode: undefined }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setResendCooldown(err.retryAfterSec ?? 60);
        setError("Terlalu cepat. Tunggu sebentar sebelum minta kode baru.");
      } else if (err instanceof ApiError && err.status === 409) {
        setError("Kamu sudah minta kode baru 3 kali. Daftar ulang untuk mendapat kode baru.");
      } else if (err instanceof ApiError && err.status === 410) {
        setStatus("expired");
      } else {
        setError(err instanceof ApiError ? err.message : "Tidak bisa mengirim ulang kode saat ini.");
      }
    } finally {
      setResendBusy(false);
    }
  }

  if (!pending.pendingId) {
    return (
      <AuthShell title="Verifikasi email" subtitle="Kami perlu memastikan email itu milikmu.">
        <Notice>
          Tautan verifikasi tidak lengkap. Daftar dulu, lalu masukkan kode 6 digit yang dikirim ke
          emailmu.
        </Notice>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/daftar")}>
          Kembali ke pendaftaran
        </button>
      </AuthShell>
    );
  }

  if (status === "expired" || expiredByClock) {
    return (
      <AuthShell title="Kode kedaluwarsa" subtitle="Waktu 10 menit untuk kode ini sudah habis.">
        <Notice>
          Pendaftaran ini batal otomatis dan datanya dihapus, sesuai aturan kami. Tenang — daftar
          ulang hanya butuh semenit.
        </Notice>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/daftar")}>
          Daftar ulang
        </button>
      </AuthShell>
    );
  }

  if (status === "locked") {
    return (
      <AuthShell title="Pendaftaran terkunci" subtitle="Kode salah 5 kali berturut-turut.">
        <Notice>
          Demi keamanan, pendaftaran ini dikunci dan harus dimulai dari awal. Data yang tadi kamu isi
          tidak disimpan.
        </Notice>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/daftar")}>
          Daftar ulang
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Periksa emailmu"
      subtitle={
        pending.email
          ? `Kami mengirim kode 6 digit ke ${pending.email}. Masukkan di bawah, ya.`
          : "Masukkan kode 6 digit yang kami kirim ke emailmu."
      }
    >
      <p className="countdown-line">
        Kode berlaku{" "}
        <span className="countdown" aria-live="polite">
          {pending.expiresAt ? formatCountdown(msLeft) : "10:00"}
        </span>
      </p>
      {pending.devCode ? (
        <Notice>
          <strong>Kode dev (hanya lokal): {pending.devCode}</strong> — tampil karena DEV_SHOW_CODE
          aktif di server lokal. Di produksi kode hanya dikirim lewat email.
        </Notice>
      ) : null}
      <FormError message={error} />
      {attemptsLeft !== null ? (
        <p className="muted small" role="status">
          Sisa percobaan: {attemptsLeft} kali.
        </p>
      ) : null}
      <form onSubmit={submit} className="form" noValidate>
        <Field label="Kode verifikasi">
          <input
            className="field-input code-input"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="••••••"
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={6}
            required
          />
        </Field>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Memeriksa…" : "Verifikasi dan masuk"}
        </button>
      </form>
      {resendNote ? <p className="muted small" role="status">{resendNote}</p> : null}
      <p className="auth-links">
        Tidak menerima kode?{" "}
        <button
          type="button"
          className="link-btn"
          onClick={() => void resend()}
          disabled={resendBusy || resendCooldown > 0 || (resendsLeft !== null && resendsLeft <= 0)}
        >
          {resendBusy
            ? "Mengirim…"
            : resendCooldown > 0
              ? `Kirim ulang (${resendCooldown} dtk)`
              : "Kirim ulang kode"}
        </button>
        {resendsLeft !== null ? (
          <span className="muted small"> · sisa {resendsLeft} kali</span>
        ) : null}
      </p>
      <p className="auth-links muted small">
        Salah email?{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/daftar")}>
          Daftar ulang dengan email lain
        </button>
      </p>
    </AuthShell>
  );
}
