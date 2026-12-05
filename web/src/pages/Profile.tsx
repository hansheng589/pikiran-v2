// Profil pengguna — Pikiran v2 (tahap 2/3 + 8).
// Rute /@username. Header profil + daftar status via
// GET /api/users/:id/posts dengan tombol "Muat lagi" (kursor).
// Tahap 8: laporkan pengguna, blokir (ConfirmDialog) / bisukan,
// status "Kamu memblokir pengguna ini" + batalkan blokir.
// Akun ditangguhkan: API mengembalikan 404 → halaman ramah di bawah
// (sama seperti pengguna tidak ditemukan).
// Keadaan awal blokir/bisu dibaca dari API (viewerBlocked/viewerMuted di
// GET /api/users/:username) — pemblokir mendapat 200 + flag true, jadi
// tombol "Batalkan blokir" tetap tampil setelah refresh; yang diblokir
// OLEH pengguna ini tetap mendapat 404.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Post, PublicUser, ReportReason } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { Avatar } from "../components/Avatar";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { FollowButton } from "../components/FollowButton";
import { PostCard } from "../components/PostCard";
import { ReportDialog } from "../components/ReportDialog";
import { toast } from "../components/Toast";

function formatJoined(tsSeconds: number): string {
  return new Date(tsSeconds * 1000).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function Profile({ username }: { username: string }) {
  const { member } = useAuth();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");
  // Muat ulang profil (mis. setelah batal blokir) tanpa ganti rute.
  const [reloadKey, setReloadKey] = useState(0);

  // Blokir/bisu — keadaan awal dari API (viewerBlocked/viewerMuted),
  // diperbarui saat aksi blokir/bisu/batal berhasil.
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(false);
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [dmBusy, setDmBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setNotFound(false);
    setError("");
    setUser(null);
    setPosts([]);
    setNextCursor(null);
    setBlocked(false);
    setMuted(false);
    api.users
      .getByUsername(username)
      .then((r) => {
        if (!alive) return;
        setUser(r.user);
        setBlocked(r.user.viewerBlocked ?? false);
        setMuted(r.user.viewerMuted ?? false);
        return api.users.getPosts(r.user.id).then((p) => {
          if (!alive) return;
          setPosts(p.items);
          setNextCursor(p.nextCursor);
        });
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else setError(err instanceof ApiError ? err.message : "Profil tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [username, reloadKey]);

  const loadMore = useCallback(async () => {
    if (!user || !nextCursor) return;
    setLoadingMore(true);
    try {
      const p = await api.users.getPosts(user.id, nextCursor);
      setPosts((prev) => [...prev, ...p.items]);
      setNextCursor(p.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Status tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }, [user, nextCursor]);

  async function handleBlock() {
    if (!user) return;
    setBlockBusy(true);
    try {
      await api.users.block(user.id);
      setBlocked(true);
      toast.success("Pengguna diblokir. Mereka tidak bisa melihat atau menghubungimu.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Pengguna tidak bisa diblokir. Coba lagi nanti.");
    } finally {
      setBlockBusy(false);
      setConfirmingBlock(false);
    }
  }

  async function handleUnblock() {
    if (!user) return;
    setBlockBusy(true);
    try {
      await api.users.unblock(user.id);
      setBlocked(false);
      toast.success("Blokir dibatalkan.");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Blokir tidak bisa dibatalkan. Coba lagi nanti.");
    } finally {
      setBlockBusy(false);
    }
  }

  async function handleToggleMute() {
    if (!user || muteBusy) return;
    setMuteBusy(true);
    try {
      if (muted) {
        await api.users.unmute(user.id);
        setMuted(false);
        toast.success("Bisuan dibatalkan.");
      } else {
        await api.users.mute(user.id);
        setMuted(true);
        toast.success("Pengguna dibisukan. Cerita dan notifikasinya tidak akan muncul lagi.");
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Tidak bisa mengubah bisuan. Coba lagi nanti.");
    } finally {
      setMuteBusy(false);
    }
  }

  async function handleReport(reason: ReportReason, note: string) {
    if (!user) return;
    try {
      await api.reports.create({
        targetType: "user",
        targetId: user.id,
        reason,
        note: note === "" ? undefined : note,
      });
      toast.success("Terima kasih, laporanmu sudah terkirim. Admin akan meninjaunya.");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Laporan tidak bisa dikirim. Coba lagi nanti.";
      toast.error(msg);
      throw err;
    }
  }

  /** Buka (atau buat) percakapan DM dengan pengguna ini, lalu masuk ke
   *  ruang chat. Tombol selalu tampil bila penonton login (data follow
   *  balik tidak tersedia di halaman ini) — backend menolak 403 bila
   *  kedua pihak belum saling mengikuti. */
  async function handleMessage() {
    if (!user || dmBusy) return;
    setDmBusy(true);
    try {
      const r = await api.dm.createConversation(user.id);
      navigate(`/chat/${r.conversation.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        toast.error("Kalian harus saling mengikuti untuk mengirim pesan.");
      } else if (err instanceof ApiError && err.status === 400) {
        toast.error(err.message);
      } else {
        toast.error(
          err instanceof ApiError ? err.message : "Percakapan tidak bisa dibuka. Coba lagi nanti.",
        );
      }
    } finally {
      setDmBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat profil">
          <div className="skeleton skeleton-avatar" />
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line medium" />
        </div>
        <div className="card skeleton-card" aria-hidden="true">
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      </div>
    );
  }

  if (notFound || !user) {
    return (
      <div className="page">
        <section className="card empty-state" aria-label="Pengguna tidak ditemukan">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <h1>Pengguna tidak ditemukan</h1>
          <p className="muted">
            {error ||
              `Tidak ada pengguna dengan nama @${username} di Pikiran, atau akunnya sudah tidak aktif.`}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => navigate("/")}>
            Kembali ke Beranda
          </button>
        </section>
      </div>
    );
  }

  const isOwn = !!member && member.id === user.id;

  return (
    <div className="page">
      <section className="card profile-header" aria-label={`Profil ${user.displayName}`}>
        <Avatar avatarKey={user.avatarKey} name={user.displayName} size="lg" />
        <h1>{user.displayName}</h1>
        <p className="muted profile-username">@{user.username}</p>
        {user.bio ? <p className="profile-bio">{user.bio}</p> : null}
        <p className="muted small">Bergabung {formatJoined(user.createdAt)}</p>
        <div className="profile-stats">
          <div className="profile-stat">
            <span className="profile-stat-num">{user.postCount}</span>
            <span className="muted small">Status</span>
          </div>
          <button
            type="button"
            className="profile-stat profile-stat-link"
            onClick={() => navigate(`/@${user.username}/pengikut`)}
            aria-label={`${user.followerCount} pengikut — lihat daftar`}
          >
            <span className="profile-stat-num">{user.followerCount}</span>
            <span className="muted small">Pengikut</span>
          </button>
          <button
            type="button"
            className="profile-stat profile-stat-link"
            onClick={() => navigate(`/@${user.username}/mengikuti`)}
            aria-label={`${user.followingCount} mengikuti — lihat daftar`}
          >
            <span className="profile-stat-num">{user.followingCount}</span>
            <span className="muted small">Mengikuti</span>
          </button>
        </div>
        {isOwn ? (
          <button type="button" className="btn btn-secondary" onClick={() => navigate("/pengaturan")}>
            Ubah profil
          </button>
        ) : member ? (
          blocked ? (
            <div className="blocked-notice" role="status">
              <p>
                <strong>Kamu memblokir pengguna ini.</strong>
              </p>
              <p className="muted small">Mereka tidak bisa melihat atau menghubungimu.</p>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => void handleUnblock()}
                disabled={blockBusy}
              >
                {blockBusy ? "Menyimpan…" : "Batalkan blokir"}
              </button>
            </div>
          ) : (
            <div className="profile-actions">
              <FollowButton
                userId={user.id}
                initialFollowing={user.following}
                followerCount={user.followerCount}
                onFollowChange={(following, count) =>
                  setUser((prev) => (prev ? { ...prev, followerCount: count, following } : prev))
                }
              />
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => void handleMessage()}
                disabled={dmBusy}
              >
                {dmBusy ? "Membuka…" : "Kirim pesan"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => setReporting(true)}
              >
                Laporkan
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => void handleToggleMute()}
                disabled={muteBusy}
                aria-pressed={muted}
              >
                {muteBusy ? "Menyimpan…" : muted ? "Batal bisukan" : "Bisukan"}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-compact"
                onClick={() => setConfirmingBlock(true)}
              >
                Blokir
              </button>
            </div>
          )
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => navigate("/masuk")}>
            Masuk untuk mengikuti
          </button>
        )}
      </section>

      {/* Profil yang diblokir: daftar statusnya kosong dari API (konten
          orang yang diblokir tetap tidak terlihat) — sembunyikan bagian
          cerita supaya tidak tampil "Belum ada cerita" yang menyesatkan. */}
      {blocked ? null : (
      <section aria-label="Status pengguna">
        <h2 className="section-title">Cerita {isOwn ? "saya" : user.displayName.split(" ")[0]}</h2>
        {posts.length === 0 ? (
          <div className="card empty-state">
            <p className="empty-emoji" aria-hidden="true">
              ✦
            </p>
            <p>
              <strong>Belum ada cerita.</strong>
            </p>
            <p className="muted small">
              {isOwn
                ? "Ceritakan apa yang kamu rasakan — jadilah yang pertama."
                : `${user.displayName} belum membagikan cerita apa pun.`}
            </p>
            {isOwn ? (
              <button type="button" className="btn btn-primary" onClick={() => navigate("/")}>
                Tulis cerita pertama
              </button>
            ) : null}
          </div>
        ) : (
          <div className="post-list">
            {posts.map((p) => (
              <PostCard
                key={p.id}
                post={p}
                onDeleted={(id) => setPosts((prev) => prev.filter((x) => x.id !== id))}
                onUpdated={(updated) =>
                  setPosts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
                }
              />
            ))}
          </div>
        )}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {nextCursor ? (
          <button
            type="button"
            className="btn btn-secondary btn-block load-more"
            onClick={() => void loadMore()}
            disabled={loadingMore}
          >
            {loadingMore ? "Memuat…" : "Muat lagi"}
          </button>
        ) : null}
      </section>
      )}

      {confirmingBlock ? (
        <ConfirmDialog
          title="Blokir pengguna ini?"
          body="Mereka tidak bisa melihat atau menghubungimu."
          confirmLabel="Blokir"
          busyLabel="Memblokir…"
          onCancel={() => setConfirmingBlock(false)}
          onConfirm={() => void handleBlock()}
          busy={blockBusy}
        />
      ) : null}

      {reporting ? (
        <ReportDialog
          title="Laporkan pengguna ini?"
          targetLabel={`${user.displayName} (@${user.username})`}
          onCancel={() => setReporting(false)}
          onSubmit={handleReport}
        />
      ) : null}
    </div>
  );
}
