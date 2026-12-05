// Halaman masuk — Pikiran v2 (tahap 1).
// Email + kata sandi, atau Lanjutkan dengan Google. Pesan error login
// dibuat generik (anti-enumerasi, blueprint §8).

import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import {
  AuthShell,
  Field,
  FormError,
  GoogleSection,
  useConfig,
  useGoogleAuth,
  validEmail,
} from "./auth-shared";

export function Login() {
  const { config } = useConfig();
  const { setMember } = useAuth();
  const google = useGoogleAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const onGoogleError = useCallback(
    (msg: string) => google.setError(msg),
    [google],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    google.setError("");
    if (!validEmail(email)) {
      setEmailError("Tulis alamat email yang benar, ya.");
      return;
    }
    setEmailError("");
    setBusy(true);
    try {
      const r = await api.auth.login({ email: email.trim(), password });
      setMember(r.member);
      navigate("/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError("Email atau kata sandi salah. Coba lagi, ya.");
      } else if (err instanceof ApiError && err.status === 403) {
        // Akun ditangguhkan (tahap 8): login menolak dengan 403.
        setError("Akunmu ditangguhkan. Hubungi admin bila ini keliru.");
      } else if (err instanceof ApiError && err.status === 429) {
        setError("Terlalu sering mencoba. Istirahat sebentar, lalu coba lagi.");
      } else {
        setError(err instanceof ApiError ? err.message : "Tidak bisa masuk saat ini. Coba lagi nanti.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Selamat datang kembali" subtitle="Masuk untuk melanjutkan ceritamu di Pikiran.">
      <GoogleSection
        clientId={config?.googleClientId ?? null}
        text="signin_with"
        onCredential={google.handleCredential}
        onError={onGoogleError}
      />
      <FormError message={error || google.error} />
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
        <Field label="Kata sandi">
          <input
            className="field-input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Kata sandimu"
            autoComplete="current-password"
            required
          />
        </Field>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || google.busy}>
          {busy ? "Masuk…" : "Masuk"}
        </button>
      </form>
      <p className="auth-links">
        <button type="button" className="link-btn" onClick={() => navigate("/lupa-password")}>
          Lupa kata sandi?
        </button>
      </p>
      <p className="auth-links muted">
        Akun dalam masa tenggang penghapusan?{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/batalkan-penghapusan")}>
          Batalkan penghapusan
        </button>
      </p>
      <p className="auth-links muted">
        Belum punya akun?{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/daftar")}>
          Daftar dulu
        </button>
      </p>
    </AuthShell>
  );
}
