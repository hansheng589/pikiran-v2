// Halaman lengkapi profil — Pikiran v2 (tahap 1).
// Untuk pengguna Google baru (blueprint §3.1): nama asli (terisi dari
// Google, boleh diubah), username, centang Syarat & Privasi. v2 TIDAK
// meminta nomor WhatsApp (tahap 1b). Foto profil dicatat sebagai tahap 2
// — di sini hanya placeholder nonaktif. Sukses → beranda.

import { useState } from "react";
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
  clearProfileDraft,
  readProfileDraft,
  validUsername,
} from "./auth-shared";

export function CompleteProfile() {
  const { setMember } = useAuth();
  const [draft] = useState(() => {
    const fromState = window.history.state as
      | { profileToken?: string; googleEmail?: string; googleName?: string }
      | null;
    const stored = readProfileDraft();
    return {
      profileToken: fromState?.profileToken ?? stored?.profileToken ?? "",
      googleEmail: fromState?.googleEmail ?? stored?.googleEmail ?? "",
      googleName: fromState?.googleName ?? stored?.googleName ?? "",
    };
  });
  const [displayName, setDisplayName] = useState(draft.googleName);
  const [username, setUsername] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function validate(): boolean {
    const next: Record<string, string> = {};
    const name = displayName.trim();
    if (name.length < 2 || name.length > 60) next.displayName = "Nama asli diisi 2–60 karakter.";
    if (!validUsername(username.trim())) {
      next.username = "Username 3–30 karakter, huruf kecil, angka, titik, atau garis bawah.";
    }
    if (!acceptTerms) next.acceptTerms = "Centang persetujuan dulu untuk lanjut.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!validate()) return;
    setBusy(true);
    try {
      const r = await api.auth.completeProfile({
        profileToken: draft.profileToken,
        displayName: displayName.trim(),
        username: username.trim().toLowerCase(),
        acceptTerms,
      });
      clearProfileDraft();
      setMember(r.member);
      navigate("/");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError("Username itu sudah dipakai. Coba yang lain.");
      } else if (err instanceof ApiError && (err.status === 400 || err.status === 410 || err.status === 404)) {
        setError("Sesi Google ini sudah tidak berlaku. Masuk lagi dengan Google, ya.");
      } else {
        setError(err instanceof ApiError ? err.message : "Tidak bisa menyimpan profil saat ini.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (!draft.profileToken) {
    return (
      <AuthShell title="Lengkapi profil" subtitle="Satu langkah singkat sebelum kamu masuk.">
        <Notice>
          Halaman ini dibuka setelah masuk dengan Google untuk pertama kali. Kalau kamu sampai di
          sini tanpa sengaja, masuk saja dengan Google dari halaman masuk.
        </Notice>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/masuk")}>
          Ke halaman masuk
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Lengkapi profilmu"
      subtitle={
        draft.googleEmail
          ? `Kamu masuk sebagai ${draft.googleEmail}. Tinggal sedikit lagi.`
          : "Tinggal sedikit lagi sebelum kamu masuk."
      }
    >
      <FormError message={error} />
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
        <div className="field">
          <span className="field-label">Foto profil</span>
          <div className="avatar-placeholder" aria-disabled="true">
            <span className="avatar-placeholder-icon" aria-hidden="true">
              ○
            </span>
            <span>
              Foto profil bisa ditambahkan nanti di Pengaturan.
            </span>
          </div>
        </div>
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
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Menyimpan…" : "Simpan dan masuk"}
        </button>
      </form>
    </AuthShell>
  );
}
