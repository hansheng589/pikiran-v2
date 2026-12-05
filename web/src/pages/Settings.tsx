// Pengaturan — Pikiran v2 (tahap 2).
// Rute /pengaturan. Ubah profil (nama tampil, bio), upload foto profil
// (satu-satunya upload gambar, blueprint §0), daftar sesi aktif +
// "Keluar dari semua perangkat". v2 tidak mengenal WhatsApp (tahap 1b).

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { api, timeAgo } from "../api";
import type { SessionItem } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { Avatar } from "../components/Avatar";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { toast } from "../components/Toast";

const MAX_BIO = 160;

export function Settings() {
  const { member, loading, setMember, logout } = useAuth();
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [saving, setSaving] = useState(false);
  const [initialized, setInitialized] = useState(false);

  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [revokingSession, setRevokingSession] = useState<string | null>(null);
  const [confirmingSession, setConfirmingSession] = useState<SessionItem | null>(null);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);

  // Data & akun (tahap 9): unduh data + hapus akun (tenggang 30 hari).
  const [exporting, setExporting] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Akun dalam masa tenggang penghapusan: backend menandainya lewat
  // member.status === "deleted" + member.deletedAt di GET /api/auth/me
  // (perbaikan B2 — field ini kini diisi backend; lihat api.ts).
  // Dalam praktik banner ini hampir tidak pernah tampil: DELETE /api/me
  // mencabut semua sesi, jadi pengguna yang menghapus akun langsung
  // keluar dan membatalkannya lewat halaman /batalkan-penghapusan.
  // Banner dipertahankan untuk jaga-jaga bila suatu sesi masih hidup.
  const deletionPending = member?.status === "deleted" && typeof member.deletedAt === "number";
  const permanentlyDeletedAt = deletionPending && member.deletedAt ? member.deletedAt + 30 * 24 * 3600 : null;

  // Teks dialog konfirmasi hapus akun (pengguna biasa). Akun admin TIDAK
  // BISA membuka dialog ini: tombol "Hapus akun" disembunyikan untuk
  // admin (lihat bawah) dan API DELETE /api/me menolak admin dengan 403
  // (pengamanan admin, 2026-12-05 — forum tidak boleh kehilangan
  // satu-satunya admin; penghapusan admin hanya lewat serah-terima yang
  // mekanismenya belum ada).
  const deleteAccountBody =
    "Akunmu beserta seluruh cerita, komentar, dan reaksimu akan dihapus. Kamu punya masa tenggang 30 hari untuk membatalkannya — setelah itu semuanya hilang permanen dan tidak bisa dikembalikan.";

  useEffect(() => {
    if (!member) return;
    setDisplayName(member.displayName);
    setBio(member.bio ?? "");
    setInitialized(true);
  }, [member]);

  useEffect(() => {
    if (!member) return;
    let alive = true;
    api.auth
      .sessions()
      .then((r) => {
        if (alive) setSessions(r.sessions);
      })
      .catch(() => {
        if (alive) toast.error("Daftar sesi tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setSessionsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [member]);

  useEffect(() => {
    return () => {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    };
  }, [avatarPreview]);

  if (loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat pengaturan">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      </div>
    );
  }

  if (!member || !initialized) {
    return (
      <div className="page">
        <section className="card empty-state" aria-label="Masuk dulu">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <h1>Pengaturan untuk anggota</h1>
          <p className="muted">Masuk dulu untuk mengubah profil dan melihat perangkatmu.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate("/masuk")}>
            Masuk
          </button>
        </section>
      </div>
    );
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!member) return;
    const name = displayName.trim();
    if (name.length < 2) {
      toast.error("Nama tampil minimal 2 karakter, ya.");
      return;
    }
    setSaving(true);
    try {
      const body: { displayName?: string; bio?: string | null } = {};
      if (name !== member.displayName) body.displayName = name;
      const bioTrimmed = bio.trim();
      if (bioTrimmed !== (member.bio ?? "")) body.bio = bioTrimmed === "" ? null : bioTrimmed;
      if (Object.keys(body).length === 0) {
        toast.success("Tidak ada perubahan untuk disimpan.");
        return;
      }
      const r = await api.me.update(body);
      setMember(r.member);
      toast.success("Profil sudah diperbarui.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Profil tidak bisa disimpan. Coba lagi nanti.");
    } finally {
      setSaving(false);
    }
  }

  function pickAvatar(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Pilih file gambar (JPG, PNG, atau WebP), ya.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Ukuran foto maksimal 2 MB.");
      return;
    }
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  }

// ---------------------------------------------------------------------------
// Resize foto profil di browser (pengganti Photon WASM server — lihat
// api/src/avatar.ts): potong persegi tengah, resize ke 512×512, WebP
// (fallback JPEG bila browser tidak bisa encode WebP), target maks
// ~200 KB lewat tangga kualitas. Mengembalikan File siap upload.
// ---------------------------------------------------------------------------
const AVATAR_TARGET_BYTES = 200 * 1024;

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), type, quality);
  });
}

async function resizeAvatar(file: File): Promise<File> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("File bukan gambar yang valid"));
    };
    image.src = url;
  });
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas tidak didukung di peramban ini");
  const s = Math.min(img.width, img.height);
  const sx = (img.width - s) / 2;
  const sy = (img.height - s) / 2;
  ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
  // Tangga kualitas: ambil hasil pertama yang ≤ target; bila semuanya
  // di atas target, pakai yang paling kecil.
  for (const [type, quality] of [
    ["image/webp", 0.85],
    ["image/webp", 0.7],
    ["image/webp", 0.55],
  ] as const) {
    const blob = await canvasToBlob(canvas, type, quality);
    if (blob) {
      if (blob.size <= AVATAR_TARGET_BYTES) return new File([blob], "avatar.webp", { type: blob.type });
      if (quality === 0.55) return new File([blob], "avatar.webp", { type: blob.type });
    }
  }
  // Browser tidak bisa encode WebP (jarang di browser modern): JPEG.
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await canvasToBlob(canvas, "image/jpeg", quality);
    if (blob) {
      if (blob.size <= AVATAR_TARGET_BYTES) return new File([blob], "avatar.jpg", { type: blob.type });
      if (quality === 0.55) return new File([blob], "avatar.jpg", { type: blob.type });
    }
  }
  throw new Error("Gagal mengompres foto");
}

  async function saveAvatar() {
    if (!avatarFile) return;
    if (!member) return;
    setUploadingAvatar(true);
    try {
      // Resize di browser SEBELUM upload (pola yang sama dengan v1):
      // potong persegi tengah, resize ke 512×512, WebP (fallback JPEG),
      // target maks ~200 KB. Server TIDAK lagi me-resize (Photon WASM
      // dihapus supaya _worker.js muat di batas 1 MB Workers Free) —
      // server hanya memvalidasi tipe + ukuran file.
      const resized = await resizeAvatar(avatarFile);
      const r = await api.me.uploadAvatar(resized);
      setMember({ ...member, avatarKey: r.avatarKey });
      setAvatarFile(null);
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
      setAvatarPreview(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      toast.success("Foto profil sudah diperbarui.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Foto tidak bisa diunggah. Coba lagi nanti.");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function deleteSession(id: string) {
    setRevokingSession(id);
    try {
      await api.auth.deleteSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      toast.success("Sesi sudah diakhiri.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Sesi tidak bisa diakhiri. Coba lagi nanti.");
    } finally {
      setRevokingSession(null);
      setConfirmingSession(null);
    }
  }

  async function logoutAll() {
    setLogoutAllBusy(true);
    try {
      await api.auth.logoutAll();
      toast.success("Kamu sudah keluar dari semua perangkat.");
      await logout();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Tidak bisa keluar dari semua perangkat. Coba lagi nanti.");
    } finally {
      setLogoutAllBusy(false);
      setConfirmLogoutAll(false);
    }
  }

  async function exportData() {
    if (!member) return;
    setExporting(true);
    try {
      const blob = await api.me.exportData();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pikiran-data-${member.username}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success("Datamu sudah diunduh.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Data tidak bisa diunduh. Coba lagi nanti.");
    } finally {
      setExporting(false);
    }
  }

  async function deleteAccount() {
    setDeletingAccount(true);
    try {
      const r = await api.me.deleteAccount();
      toast.success(
        `Akunmu akan dihapus permanen pada ${new Date(r.permanentlyDeletedAt * 1000).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}. Kamu masih bisa membatalkannya sampai tanggal itu — bila berubah pikiran, buka halaman Masuk lalu pilih "Batalkan penghapusan".`,
      );
      // Sesi dicabut server saat akun dihapus — keluar sebagai tamu.
      await logout();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Akun tidak bisa dihapus. Coba lagi nanti.");
    } finally {
      setDeletingAccount(false);
      setConfirmDeleteAccount(false);
    }
  }

  // Pembatalan dari Settings: sesi sudah dicabut saat akun dihapus, jadi
  // tombol ini hanya muncul bila suatu sesi masih hidup (hampir tidak
  // pernah dalam praktik). Jalur yang benar-benar jalan adalah halaman
  // /batalkan-penghapusan (email + kata sandi / Google) — tombol di sini
  // mengarah ke sana (perbaikan B1).
  function goCancelDeletion() {
    navigate("/batalkan-penghapusan");
  }

  return (
    <div className="page">
      <h1>Pengaturan</h1>

      <section className="card" aria-label="Foto profil">
        <h2>Foto profil</h2>
        <div className="avatar-edit">
          {avatarPreview ? (
            <img className="avatar avatar-lg avatar-preview" src={avatarPreview} alt="Pratinjau foto profil baru" />
          ) : (
            <Avatar avatarKey={member.avatarKey} name={member.displayName} size="lg" />
          )}
          <div className="avatar-edit-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={pickAvatar}
              className="sr-only"
              id="avatar-input"
              aria-label="Pilih foto profil"
            />
            <label htmlFor="avatar-input" className="btn btn-secondary">
              Pilih foto
            </label>
            {avatarFile ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void saveAvatar()}
                disabled={uploadingAvatar}
              >
                {uploadingAvatar ? "Mengunggah…" : "Simpan foto"}
              </button>
            ) : null}
            <p className="muted small">
              JPG, PNG, atau WebP, maksimal 2 MB. Foto otomatis dipotong persegi dan diubah ke 512×512
              (maks ~200 KB) di perambanmu sebelum diunggah. Foto lama diganti otomatis.
            </p>
          </div>
        </div>
      </section>

      <section className="card" aria-label="Profil">
        <h2>Profil</h2>
        <form onSubmit={saveProfile} className="form">
          <div className="field">
            <label className="field-label" htmlFor="settings-name">
              Nama tampil
            </label>
            <input
              id="settings-name"
              className="field-input"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={60}
              autoComplete="name"
            />
            <span className="field-hint">
              Nama asli tampil di samping @username di mana pun. Nama hanya bisa diubah sekali setiap 30 hari.
            </span>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="settings-bio">
              Bio
            </label>
            <textarea
              id="settings-bio"
              className="field-input"
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, MAX_BIO))}
              placeholder="Ceritakan sedikit tentang dirimu…"
              rows={3}
              maxLength={MAX_BIO}
            />
            <span className="field-hint">
              {bio.length}/{MAX_BIO} karakter
            </span>
          </div>
          <p className="muted small">
            Email: {member.email} · @{member.username} · Bergabung{" "}
            {new Date(member.createdAt * 1000).toLocaleDateString("id-ID", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </p>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Menyimpan…" : "Simpan profil"}
          </button>
        </form>
      </section>

      <section className="card" aria-label="Sesi aktif">
        <h2>Sesi aktif</h2>
        <p className="muted small">Perangkat yang sedang masuk dengan akunmu.</p>
        {sessionsLoading ? (
          <div className="skeleton-card" aria-label="Memuat sesi">
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line medium" />
          </div>
        ) : sessions.length === 0 ? (
          <p className="muted">Tidak ada sesi aktif selain yang ini.</p>
        ) : (
          <ul className="session-list">
            {sessions.map((s) => (
              <li key={s.id} className="session-item">
                <div className="session-info">
                  <span className="session-agent">{s.userAgent || "Perangkat tidak dikenal"}</span>
                  <span className="muted small">
                    Masuk {timeAgo(s.createdAt)}
                    {s.current ? " · Sesi ini" : ""}
                  </span>
                </div>
                {!s.current ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-compact"
                    onClick={() => setConfirmingSession(s)}
                    disabled={revokingSession === s.id}
                  >
                    {revokingSession === s.id ? "Mengakhiri…" : "Akhiri"}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {confirmingSession ? (
          <ConfirmDialog
            title="Akhiri sesi ini?"
            body={`Sesi di "${confirmingSession.userAgent || "Perangkat tidak dikenal"}" akan diakhiri. Perangkat itu harus masuk lagi untuk memakai akunmu.`}
            confirmLabel="Akhiri sesi"
            busyLabel="Mengakhiri…"
            onCancel={() => setConfirmingSession(null)}
            onConfirm={() => void deleteSession(confirmingSession.id)}
            busy={revokingSession === confirmingSession.id}
          />
        ) : null}
        {confirmLogoutAll ? (
          <div className="notice" role="alert">
            <p>
              <strong>Keluar dari semua perangkat?</strong> Semua sesi di semua perangkat akan diakhiri, termasuk
              yang ini.
            </p>
            <div className="dialog-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmLogoutAll(false)}>
                Batal
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void logoutAll()} disabled={logoutAllBusy}>
                {logoutAllBusy ? "Keluar…" : "Ya, keluar dari semua"}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmLogoutAll(true)}>
            Keluar dari semua perangkat
          </button>
        )}
      </section>

      <section className="card" aria-label="Data dan akun">
        <h2>Data &amp; akun</h2>
        <p className="muted small">
          Unduh salinan datamu, atau hapus akunmu. Hak-hakmu atas data dijelaskan di{" "}
          <button type="button" className="link-btn" onClick={() => navigate("/privasi")}>
            Kebijakan Privasi
          </button>
          .
        </p>
        <div className="account-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void exportData()} disabled={exporting}>
            {exporting ? "Mengunduh…" : "Unduh data saya"}
          </button>
          <span className="muted small">Salinan akun, status, komentar, dan datamu dalam format JSON.</span>
        </div>

        {deletionPending && permanentlyDeletedAt ? (
          <div className="notice" role="alert">
            <p>
              <strong>Akunmu sedang dalam masa tenggang penghapusan.</strong> Akun beserta seluruh cerita,
              komentar, dan reaksimu akan dihapus permanen pada{" "}
              {new Date(permanentlyDeletedAt * 1000).toLocaleDateString("id-ID", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
              .
            </p>
            <button type="button" className="btn btn-primary" onClick={() => goCancelDeletion()}>
              Batalkan penghapusan akun
            </button>
          </div>
        ) : member?.role === "admin" ? (
          <div className="notice" role="note">
            <p>
              <strong>Akun admin tidak bisa dihapus sendiri.</strong> Forum tidak boleh kehilangan
              satu-satunya admin — penghapusan akun admin hanya bisa dilakukan setelah ada admin
              lain yang meneruskan tugasnya (mekanisme serah-terima belum tersedia).
            </p>
          </div>
        ) : (
          <div className="account-actions">
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setConfirmDeleteAccount(true)}
              disabled={deletingAccount}
            >
              Hapus akun
            </button>
            <span className="muted small">
              Akunmu masuk masa tenggang 30 hari dulu — selama itu kamu masih bisa membatalkannya.
            </span>
          </div>
        )}
        {confirmDeleteAccount ? (
          <ConfirmDialog
            title="Hapus akunmu?"
            body={deleteAccountBody}
            confirmLabel="Ya, hapus akunku"
            busyLabel="Menghapus…"
            onCancel={() => setConfirmDeleteAccount(false)}
            onConfirm={() => void deleteAccount()}
            busy={deletingAccount}
          />
        ) : null}
      </section>
    </div>
  );
}
