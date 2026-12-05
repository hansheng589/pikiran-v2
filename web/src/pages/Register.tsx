// Halaman daftar — Pikiran v2 (tahap 1).
// Nama asli wajib (blueprint §6), username, email, kata sandi, centang
// Syarat & Privasi. v2 TIDAK meminta nomor WhatsApp (tahap 1b).
// Sukses → /verifikasi. Bila emailMode=deferred, tampilkan pemberitahuan
// jujur bahwa kode email aktif penuh setelah Workers Paid aktif.

import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { navigate } from "../navigate";
import {
  AuthShell,
  Field,
  FormError,
  GoogleSection,
  Notice,
  savePendingDraft,
  useConfig,
  useGoogleAuth,
  validEmail,
  validUsername,
} from "./auth-shared";

export function Register() {
  const { config } = useConfig();
  const google = useGoogleAuth();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const onGoogleError = useCallback(
    (msg: string) => google.setError(msg),
    [google],
  );

  function validate(): boolean {
    const next: Record<string, string> = {};
    const name = displayName.trim();
    if (name.length < 2 || name.length > 60) next.displayName = "Nama asli diisi 2–60 karakter.";
    if (!validUsername(username.trim())) {
      next.username = "Username 3–30 karakter, huruf kecil, angka, titik, atau garis bawah.";
    }
    if (!validEmail(email)) next.email = "Tulis alamat email yang benar, ya.";
    if (password.length < 8) next.password = "Kata sandi minimal 8 karakter.";
    if (!acceptTerms) next.acceptTerms = "Centang persetujuan dulu untuk lanjut.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    google.setError("");
    if (!validate()) return;
    setBusy(true);
    try {
      const r = await api.auth.register({
        displayName: displayName.trim(),
        username: username.trim().toLowerCase(),
        email: email.trim(),
        password,
        acceptTerms,
      });
      savePendingDraft(r);
      navigate(`/verifikasi?pid=${encodeURIComponent(r.pendingId)}`, {
        pendingId: r.pendingId,
        email: r.email,
        expiresInSec: r.expiresInSec,
        code: r.code,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError("Email atau username itu sudah dipakai. Coba yang lain, atau masuk saja.");
      } else if (err instanceof ApiError && err.status === 429) {
        setError("Terlalu sering mencoba. Istirahat sebentar, lalu coba lagi.");
      } else {
        setError(err instanceof ApiError ? err.message : "Tidak bisa mendaftar saat ini. Coba lagi nanti.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Gabung ke Pikiran" subtitle="Satu langkah lagi menuju ruang yang tenang untuk bercerita.">
      {config?.emailMode === "deferred" ? (
        <Notice>
          <strong>Pendaftaran lewat kode email akan aktif penuh setelah Workers Paid aktif.</strong>
          <br />
          Saat ini cara tercepat masuk adalah dengan Google di bawah — langsung jadi, tanpa menunggu
          kode.
        </Notice>
      ) : null}
      <GoogleSection
        clientId={config?.googleClientId ?? null}
        text="signup_with"
        onCredential={google.handleCredential}
        onError={onGoogleError}
      />
      <FormError message={error || google.error} />
      <form onSubmit={submit} className="form" noValidate>
        <Field
          label="Nama asli"
          hint="Nama ini tampil di samping @username-mu di mana pun."
          error={errors.displayName}
        >
          <input
            className={`field-input${errors.displayName ? " input-error" : ""}`}
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Nama aslimu"
            autoComplete="name"
            maxLength={60}
            required
          />
        </Field>
        <Field label="Username" hint="Huruf kecil saja, tanpa spasi. Contoh: kirana_92." error={errors.username}>
          <input
            className={`field-input${errors.username ? " input-error" : ""}`}
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ""))}
            placeholder="username"
            autoComplete="username"
            maxLength={30}
            required
          />
        </Field>
        <Field label="Email" error={errors.email}>
          <input
            className={`field-input${errors.email ? " input-error" : ""}`}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@email.com"
            autoComplete="email"
            inputMode="email"
            required
          />
        </Field>
        <Field label="Kata sandi" hint="Minimal 8 karakter. Jaga baik-baik, ya." error={errors.password}>
          <input
            className={`field-input${errors.password ? " input-error" : ""}`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Buat kata sandi"
            autoComplete="new-password"
            required
          />
        </Field>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={acceptTerms}
            onChange={(e) => setAcceptTerms(e.target.checked)}
          />
          <span>
            Saya menyetujui{" "}
            <button type="button" className="link-btn" onClick={() => navigate("/syarat")}>
              Syarat &amp; Ketentuan
            </button>{" "}
            dan{" "}
            <button type="button" className="link-btn" onClick={() => navigate("/privasi")}>
              Kebijakan Privasi
            </button>{" "}
            Pikiran.
          </span>
        </label>
        {errors.acceptTerms ? (
          <span className="field-error" role="alert">
            {errors.acceptTerms}
          </span>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || google.busy}>
          {busy ? "Mendaftar…" : "Daftar dan kirim kode"}
        </button>
      </form>
      <p className="auth-links muted">
        Sudah punya akun?{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/masuk")}>
          Masuk
        </button>
      </p>
    </AuthShell>
  );
}
