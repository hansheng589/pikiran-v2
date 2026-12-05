// Halaman reset kata sandi — Pikiran v2 (tahap 1).
// Dibuka dari tautan email: /reset-password?token=... Token sekali pakai,
// berlaku 15 menit. Sukses → arahkan ke /masuk.

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { navigate } from "../navigate";
import { AuthShell, Field, FormError, Notice } from "./auth-shared";

export function ResetPassword() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get("token") ?? "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => navigate("/masuk"), 2500);
    return () => window.clearTimeout(t);
  }, [done]);

  if (!token) {
    return (
      <AuthShell title="Tautan tidak lengkap" subtitle="Tautan reset ini kehilangan tokennya.">
        <Notice>
          Minta tautan baru dari halaman lupa kata sandi. Tautan berlaku 15 menit dan hanya bisa
          dipakai sekali.
        </Notice>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/lupa-password")}>
          Minta tautan baru
        </button>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Kata sandi diganti" subtitle="Semua perangkat lain sudah keluar otomatis.">
        <Notice>Kata sandi barumu sudah tersimpan. Sebentar lagi kamu diarahkan ke halaman masuk.</Notice>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/masuk")}>
          Masuk sekarang
        </button>
      </AuthShell>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Kata sandi baru minimal 8 karakter.");
      return;
    }
    if (password !== confirm) {
      setError("Konfirmasi kata sandi tidak sama. Periksa lagi, ya.");
      return;
    }
    setBusy(true);
    try {
      await api.auth.reset({ token, newPassword: password });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 400 || err.status === 410 || err.status === 404)) {
        setError("Tautan ini sudah tidak berlaku. Minta tautan baru, ya.");
      } else {
        setError(err instanceof ApiError ? err.message : "Tidak bisa mengganti kata sandi saat ini.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Buat kata sandi baru" subtitle="Pilih kata sandi yang kuat dan mudah kamu ingat.">
      <FormError message={error} />
      <form onSubmit={submit} className="form" noValidate>
        <Field label="Kata sandi baru" hint="Minimal 8 karakter.">
          <input
            className="field-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Kata sandi baru"
            autoComplete="new-password"
            required
          />
        </Field>
        <Field label="Ulangi kata sandi baru">
          <input
            className="field-input"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Ulangi kata sandi baru"
            autoComplete="new-password"
            required
          />
        </Field>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Menyimpan…" : "Simpan kata sandi baru"}
        </button>
      </form>
    </AuthShell>
  );
}
