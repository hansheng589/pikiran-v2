// Komponen & util bersama halaman auth — Pikiran v2 (tahap 1).
// Kartu auth, field dengan error inline, pemisah "atau", pengambilan
// /api/config (googleClientId + emailMode), dan penanganan hasil
// Google login (member langsung masuk, atau needsProfile → lengkapi profil).

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../api";
import type { ConfigResponse, GoogleLoginResponse, Member, PendingRegistration } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { GoogleButton } from "../components/GoogleButton";
import { navigate } from "../navigate";

// --- Config (di-cache per sesi halaman) -----------------------------------

let configCache: ConfigResponse | null = null;

export function useConfig(): { config: ConfigResponse | null; loading: boolean } {
  const [config, setConfig] = useState<ConfigResponse | null>(configCache);
  const [loading, setLoading] = useState(configCache === null);
  useEffect(() => {
    if (configCache) return;
    let alive = true;
    api
      .config()
      .then((c) => {
        configCache = c;
        if (alive) setConfig(c);
      })
      .catch(() => {
        // Tanpa config, halaman auth tetap jalan (form email).
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { config, loading };
}

// --- Hasil Google login ----------------------------------------------------

const PROFILE_KEY = "pikiran-profile";

/** Simpan data lengkapi-profil agar refresh halaman tidak kehilangan token. */
export function saveProfileDraft(d: { profileToken: string; googleEmail: string; googleName: string }) {
  try {
    sessionStorage.setItem(PROFILE_KEY, JSON.stringify(d));
  } catch {
    // Abaikan — state router tetap jadi sumber utama.
  }
}

export function readProfileDraft(): {
  profileToken: string;
  googleEmail: string;
  googleName: string;
} | null {
  try {
    const raw = sessionStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as { profileToken?: string; googleEmail?: string; googleName?: string };
    if (!d.profileToken) return null;
    return {
      profileToken: d.profileToken,
      googleEmail: d.googleEmail ?? "",
      googleName: d.googleName ?? "",
    };
  } catch {
    return null;
  }
}

export function clearProfileDraft() {
  try {
    sessionStorage.removeItem(PROFILE_KEY);
  } catch {
    // Abaikan.
  }
}

/** Hook untuk menangani credential Google: sukses → beranda,
 *  pengguna baru → /lengkapi-profil. Mengembalikan handler + status sibuk. */
export function useGoogleAuth() {
  const { setMember } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleCredential = useCallback(
    async (credential: string) => {
      setBusy(true);
      setError("");
      try {
        const r: GoogleLoginResponse = await api.auth.googleLogin(credential);
        if (r.member) {
          setMember(r.member);
          navigate("/");
          return;
        }
        if (r.needsProfile && r.profileToken) {
          const draft = {
            profileToken: r.profileToken,
            googleEmail: r.googleEmail ?? "",
            googleName: r.googleName ?? "",
          };
          saveProfileDraft(draft);
          navigate("/lengkapi-profil", draft);
          return;
        }
        setError("Login Google gagal. Silakan coba lagi.");
      } catch (e) {
        // Akun ditangguhkan (tahap 8): Google login menolak dengan 403.
        if (e instanceof ApiError && e.status === 403) {
          setError("Akunmu ditangguhkan. Hubungi admin bila ini keliru.");
        } else {
          setError(e instanceof ApiError ? e.message : "Login Google gagal. Silakan coba lagi.");
        }
      } finally {
        setBusy(false);
      }
    },
    [setMember],
  );

  return { handleCredential, busy, error, setError };
}

// --- Penyimpanan pending registrasi (untuk halaman verifikasi) -------------

const PENDING_KEY = "pikiran-pending";

export interface PendingDraft {
  pendingId: string;
  email: string;
  /** Epoch ms saat kode kedaluwarsa. */
  expiresAt: number;
  code?: string;
}

export function savePendingDraft(p: PendingRegistration) {
  const draft: PendingDraft = {
    pendingId: p.pendingId,
    email: p.email,
    expiresAt: Date.now() + p.expiresInSec * 1000,
    code: p.code,
  };
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(draft));
  } catch {
    // Abaikan.
  }
}

export function readPendingDraft(): PendingDraft | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PendingDraft;
  } catch {
    return null;
  }
}

export function clearPendingDraft() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Abaikan.
  }
}

// --- Validasi ringan sisi klien (server tetap sumber kebenaran) -----------

export function validEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
}

export function validUsername(v: string): boolean {
  return /^[a-z0-9_.]{3,30}$/.test(v);
}

export function formatCountdown(msLeft: number): string {
  const total = Math.max(0, Math.floor(msLeft / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// --- Komponen ---------------------------------------------------------------

export function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="page auth-page">
      <section className="card auth-card" aria-label={title}>
        <p className="hero-eyebrow">Pikiran</p>
        <h1>{title}</h1>
        {subtitle ? <p className="hero-sub">{subtitle}</p> : null}
        {children}
      </section>
    </div>
  );
}

export function FormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="form-error" role="alert">
      {message}
    </p>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="notice">{children}</div>;
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && !error ? <span className="field-hint">{hint}</span> : null}
      {error ? (
        <span className="field-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** Blok tombol Google + pemisah "atau" — dipakai /masuk dan /daftar. */
export function GoogleSection({
  clientId,
  text,
  onCredential,
  onError,
}: {
  clientId: string | null;
  text: "signin_with" | "signup_with" | "continue_with";
  onCredential: (credential: string) => void;
  onError: (message: string) => void;
}) {
  if (!clientId) return null;
  return (
    <>
      <GoogleButton clientId={clientId} text={text} onCredential={onCredential} onError={onError} />
      <div className="divider" aria-hidden="true">
        <span>atau</span>
      </div>
    </>
  );
}

export type { Member };
