// Daftar pengikut / mengikuti — Pikiran v2 (tahap 4).
// Rute /@username/pengikut dan /@username/mengikuti.
// Avatar + nama + username + FollowButton, paginasi tombol "Muat lagi".

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { PublicUser } from "../api";
import { ApiError } from "../api";
import { navigate } from "../navigate";
import { UserRow } from "../components/UserRow";

export function FollowList({
  username,
  kind,
}: {
  username: string;
  kind: "followers" | "following";
}) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [items, setItems] = useState<PublicUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");

  const title = kind === "followers" ? "Pengikut" : "Mengikuti";

  const loadList = useCallback(
    async (id: string, cursor?: string | null) =>
      kind === "followers" ? api.users.followers(id, cursor ?? undefined) : api.users.following(id, cursor ?? undefined),
    [kind],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setNotFound(false);
    setError("");
    setUser(null);
    setItems([]);
    setNextCursor(null);
    api.users
      .getByUsername(username)
      .then((r) => {
        if (!alive) return;
        setUser(r.user);
        return loadList(r.user.id).then((p) => {
          if (!alive) return;
          setItems(p.items);
          setNextCursor(p.nextCursor);
        });
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else setError(err instanceof ApiError ? err.message : "Daftar tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [username, loadList]);

  const loadMore = useCallback(async () => {
    if (!user || !nextCursor) return;
    setLoadingMore(true);
    try {
      const p = await loadList(user.id, nextCursor);
      setItems((prev) => [...prev, ...p.items]);
      setNextCursor(p.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Daftar tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }, [user, nextCursor, loadList]);

  if (loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat daftar">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line medium" />
          <div className="skeleton skeleton-line" />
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
          <p className="muted">{error || `Tidak ada pengguna dengan nama @${username} di Pikiran.`}</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate("/")}>
            Kembali ke Beranda
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <header>
        <button type="button" className="link-btn" onClick={() => navigate(`/@${user.username}`)}>
          ← Kembali ke profil {user.displayName}
        </button>
        <h1 className="page-title">
          {title} {user.displayName}
        </h1>
        <p className="muted small">@{user.username}</p>
      </header>

      {items.length === 0 ? (
        <div className="card empty-state">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <p>
            <strong>
              {kind === "followers"
                ? `${user.displayName} belum punya pengikut.`
                : `${user.displayName} belum mengikuti siapa pun.`}
            </strong>
          </p>
          <p className="muted small">
            {kind === "followers"
              ? "Saat ada yang mengikuti, mereka akan muncul di sini."
              : "Orang yang diikuti akan muncul di sini."}
          </p>
        </div>
      ) : (
        <ul className="user-list card">
          {items.map((u) => (
            <UserRow key={u.id} user={u} />
          ))}
        </ul>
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
    </div>
  );
}
