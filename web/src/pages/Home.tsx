// Beranda — Pikiran v2 (tahap 4).
// Anggota: Composer di atas + feed beranda sesungguhnya
// (GET /api/feed/home: status sendiri + yang diikuti, terbaru dulu,
// infinite scroll). Tamu: kartu sambutan hangat.
// Nav "Tulis" memakai ?compose=1 — Home memfokuskan Composer lalu
// membersihkan query dari URL.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Post } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { Composer } from "../components/Composer";
import { PostFeed } from "../components/PostFeed";
import { useInfiniteScroll } from "../hooks/useInfiniteScroll";

export function Home() {
  const { member, loading } = useAuth();
  const [posts, setPosts] = useState<Post[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [focusSignal, setFocusSignal] = useState(0);

  // ?compose=1 dari nav "Tulis": fokuskan Composer tiap kali query
  // muncul (juga saat sudah di Beranda), lalu bersihkan query agar
  // refresh tidak memfokuskan lagi.
  const composeRequested = new URLSearchParams(window.location.search).get("compose") === "1";
  useEffect(() => {
    if (!composeRequested) return;
    setFocusSignal((n) => n + 1);
    window.history.replaceState(null, "", "/");
  }, [composeRequested]);

  const loadFeed = useCallback(async (cursor?: string | null) => {
    return api.feed.home(cursor ?? undefined);
  }, []);

  const loadFirst = useCallback(async () => {
    setFeedLoading(true);
    setError("");
    try {
      const p = await loadFeed();
      setPosts(p.items);
      setNextCursor(p.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Beranda tidak bisa dimuat.");
    } finally {
      setFeedLoading(false);
    }
  }, [loadFeed]);

  useEffect(() => {
    if (!member) return;
    let alive = true;
    void (async () => {
      setFeedLoading(true);
      setError("");
      try {
        const p = await loadFeed();
        if (!alive) return;
        setPosts(p.items);
        setNextCursor(p.nextCursor);
      } catch (err) {
        if (alive) setError(err instanceof ApiError ? err.message : "Beranda tidak bisa dimuat.");
      } finally {
        if (alive) setFeedLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [member, loadFeed]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const p = await loadFeed(nextCursor);
      setPosts((prev) => [...prev, ...p.items]);
      setNextCursor(p.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Cerita tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, loadFeed]);

  const sentinelRef = useInfiniteScroll(loadMore, !!member && !!nextCursor && !loadingMore && !feedLoading);

  if (loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat beranda">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      </div>
    );
  }

  if (!member) {
    return (
      <div className="page">
        <section className="hero card">
          <p className="hero-eyebrow">Selamat datang di Pikiran</p>
          <h1>Ceritakan apa yang kamu rasakan.</h1>
          <p className="hero-sub">
            Ruang yang tenang untuk berbagi cerita dan keluh kesah — hanya teks, tanpa keramaian, tanpa
            penilaian. Namamu tampil apa adanya.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-primary" onClick={() => navigate("/daftar")}>
              Mulai bercerita
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => navigate("/masuk")}>
              Masuk
            </button>
          </div>
        </section>
        <section className="card empty-state" aria-label="Belum ada cerita">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <h2>Belum ada cerita.</h2>
          <p>Jadilah yang pertama.</p>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <Composer focusSignal={focusSignal} onPosted={(post) => setPosts((prev) => [post, ...prev])} />

      <section aria-label="Beranda">
        <PostFeed
          posts={posts}
          loading={feedLoading}
          loadingMore={loadingMore}
          error={error}
          onRetry={() => void loadFirst()}
          onDeleted={(id) => setPosts((prev) => prev.filter((x) => x.id !== id))}
          onUpdated={(updated) => setPosts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))}
          sentinelRef={sentinelRef}
          emptyState={
            <div className="card empty-state">
              <p className="empty-emoji" aria-hidden="true">
                ✦
              </p>
              <h2>Beranda masih sepi.</h2>
              <p className="muted">Ikuti orang lain untuk melihat cerita mereka di sini.</p>
              <button type="button" className="btn btn-primary" onClick={() => navigate("/jelajah")}>
                Jelajah cerita
              </button>
            </div>
          }
        />
      </section>
    </div>
  );
}
