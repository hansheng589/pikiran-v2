// Halaman lupa kata sandi — Pikiran v2 (tahap 1).
// Anti-enumerasi (blueprint §8): pesan sukses selalu sama, apa pun
// hasil di server — tidak membocorkan apakah email terdaftar.

import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { navigate } from "../navigate";
import { AuthShell, Field, FormError, Notice, validEmail } from "./auth-shared";

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!validEmail(email)) {
      setEmailError("Tulis alamat email yang benar, ya.");
      return;
    }
    setEmailError("");
    setBusy(true);
    try {
      await api.auth.forgot({ email: email.trim() });
      setSent(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError("Terlalu sering mencoba. Istirahat sebentar, lalu coba lagi.");
      } else {
        // Tetap tampilkan pesan yang sama — jangan bocorkan apa pun.
        setSent(true);
      }
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <AuthShell title="Periksa emailmu" subtitle="Tautan reset sedang dalam perjalanan.">
        <Notice>
          Jika email terdaftar, tautan reset sudah dikirim. Tautan berlaku 15 menit — setelah kata
          sandi diganti, semua perangkat lain akan keluar otomatis.
        </Notice>
        <p className="muted small">
          Tidak menerima apa pun? Periksa folder spam, atau tunggu sebentar lalu coba lagi.
        </p>
        <button type="button" className="btn btn-secondary btn-block" onClick={() => navigate("/masuk")}>
          Kembali masuk
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Lupa kata sandi" subtitle="Tenang, ini bisa diatasi. Kami kirim tautan reset ke emailmu.">
      <FormError message={error} />
      <form onSubmit={submit} className="form" noValidate>
        <Field label="Email" error={emailError}>
          <input
            className={`field-input${emailError ? " input-error" : ""}`}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@email.com"
            autoComplete="email"
            inputMode="email"
            required
          />
        </Field>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Mengirim…" : "Kirim tautan reset"}
        </button>
      </form>
      <p className="auth-links muted">
        Ingat kata sandinya?{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/masuk")}>
          Masuk
        </button>
      </p>
    </AuthShell>
  );
}
