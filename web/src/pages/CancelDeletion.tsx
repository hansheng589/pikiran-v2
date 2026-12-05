// Halaman batalkan penghapusan akun — Pikiran v2 (tahap 9, perbaikan B1).
// Rute /batalkan-penghapusan (noindex).
//
// Kenapa halaman ini ada: DELETE /api/me mencabut SEMUA sesi dan login
// akun dalam tenggang ditolak (403), jadi pengguna yang berubah pikiran
// sudah keluar dan tidak bisa membuka /pengaturan. Endpoint
// POST /api/me/cancel-deletion memang TIDAK memakai cookie sesi — ia
// mengautentikasi dengan kredensial yang sama seperti login (email +
// kata sandi, atau email + ID token Google untuk akun Google-only).
// Halaman ini adalah satu-satunya jalur batal-hapus yang bisa dijangkau
// saat logout. Sukses → sesi baru dibuat backend → langsung masuk lagi.

import { useCallback, useState } from "react";
import type { FormEvent } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { toast } from "../components/Toast";
import {
  AuthShell,
  Field,
  FormError,
  GoogleSection,
  useConfig,
  validEmail,
} from "./auth-shared";

/** Ambil email dari payload ID token Google (JWT). Payload JWT bukan
 *  rahasia — hanya dipakai sebagai `email` pendamping `credential` untuk
 *  POST /api/me/cancel-deletion; server yang memverifikasi tokennya. */
function emailFromIdToken(credential: string): string | null {
  try {
    const part = credential.split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { email?: unknown };
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

function cancelErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.status) {
      case 401:
        return "Email atau kata sandi salah. Coba lagi, ya.";
      case 403:
        return "Akunmu ditangguhkan. Hubungi admin bila ini keliru.";
      case 404:
        return "Akun tidak ditemukan, atau tidak sedang dalam masa tenggang penghapusan.";
      case 409:
        return "Akun ini tidak sedang dalam masa tenggang penghapusan — mungkin sudah aktif kembali. Coba masuk seperti biasa.";
      case 410:
        return "Masa tenggang 30 hari sudah berakhir — akun sudah dihapus permanen dan tidak bisa dikembalikan.";
      case 429:
        return "Terlalu sering mencoba. Istirahat sebentar, lalu coba lagi.";
      case 503:
        return "Login Google belum diaktifkan saat ini.";
      default:
        return err.message;
    }
  }
  return "Tidak bisa membatalkan saat ini. Coba lagi nanti.";
}

export function CancelDeletion() {
  const { config, loading: configLoading } = useConfig();
  const { member, loading: authLoading, setMember } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState("");

  const onGoogleError = useCallback((msg: string) => setGoogleError(msg), []);

  const handleGoogleCredential = useCallback(
    async (credential: string) => {
      const googleEmail = emailFromIdToken(credential);
      if (!googleEmail) {
        setGoogleError("Tidak bisa membaca akun Googlemu. Coba lagi, ya.");
        return;
      }
      setGoogleBusy(true);
      setGoogleError("");
      setError("");
      try {
        const r = await api.me.cancelDeletion({ email: googleEmail, credential });
        setMember(r.member);
        toast.success("Penghapusan akun dibatalkan. Selamat datang kembali.");
        navigate("/");
      } catch (err) {
        setGoogleError(cancelErrorMessage(err));
      } finally {
        setGoogleBusy(false);
      }
    },
    [setMember],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setGoogleError("");
    if (!validEmail(email)) {
      setEmailError("Tulis alamat email yang benar, ya.");
      return;
    }
    setEmailError("");
    setBusy(true);
    try {
      const r = await api.me.cancelDeletion({ email: email.trim(), password });
      setMember(r.member);
      toast.success("Penghapusan akun dibatalkan. Selamat datang kembali.");
      navigate("/");
    } catch (err) {
      setError(cancelErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // Sudah masuk = akun aktif — tidak ada penghapusan yang perlu dibatalkan.
  if (!authLoading && member) {
    return (
      <AuthShell
        title="Batalkan penghapusan akun"
        subtitle="Akunmu sudah aktif — tidak ada penghapusan yang perlu dibatalkan."
      >
        <p className="muted">
          Kamu sedang masuk sebagai <strong>@{member.username}</strong>. Bila kamu baru saja menghapus akunmu,
          penghapusan itu sudah dibatalkan (atau belum terjadi).
        </p>
        <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/")}>
          Kembali ke Beranda
        </button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Batalkan penghapusan akun"
      subtitle="Akun yang diminta dihapus punya masa tenggang 30 hari. Selama itu kamu masih bisa membatalkannya di sini — masuk dengan email dan kata sandi yang sama seperti biasa."
    >
      <GoogleSection
        clientId={config?.googleClientId ?? null}
        text="continue_with"
        onCredential={handleGoogleCredential}
        onError={onGoogleError}
      />
      {!configLoading && !config?.googleClientId ? (
        <p className="muted small">
          Login Google tidak tersedia di sini — bila akunmu dibuat lewat Google (tanpa kata sandi), batalkan dari
          tempat login Google tersedia, atau hubungi admin.
        </p>
      ) : (
        <p className="muted small">
          Akun Google-only (tanpa kata sandi): pakai tombol Google di atas.
        </p>
      )}
      <FormError message={error || googleError} />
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
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || googleBusy}>
          {busy ? "Membatalkan…" : "Batalkan penghapusan"}
        </button>
      </form>
      <p className="auth-links muted">
        Berubah pikiran lagi?{" "}
        <button type="button" className="link-btn" onClick={() => navigate("/masuk")}>
          Masuk seperti biasa
        </button>
      </p>
    </AuthShell>
  );
}
