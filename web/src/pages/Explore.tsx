// Jelajah — Pikiran v2 (tahap 4).
// Tab Terbaru / Ramai (state di URL ?tab= agar bisa dibagikan),
// daftar status publik via GET /api/feed/explore, infinite scroll.
// Panel "Saran untuk diikuti" (GET /api/users/suggestions): di atas
// daftar pada mobile, di samping kanan pada desktop lebar.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { Post, PublicUser } from "../api";
import { ApiError } from "../api";
import { navigate } from "../navigate";
import { PostFeed } from "../components/PostFeed";
import { UserRow } from "../components/UserRow";
import { useInfiniteScroll } from "../hooks/useInfiniteScroll";

type ExploreTab = "latest" | "hot";

const TABS: { value: ExploreTab; label: string }[] = [
  { value: "latest", label: "Terbaru" },
  { value: "hot", label: "Ramai" },
];

export function Explore() {
  const tab: ExploreTab =
    new URLSearchParams(window.location.search).get("tab") === "hot" ? "hot" : "latest";
  // Filter topik bebas (tahap 3b): cocok persis, case-insensitive di server.
  const topic = new URLSearchParams(window.location.search).get("topik") ?? "";
  const [posts, setPosts] = useState<Post[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState<PublicUser[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);

  const loadFeed = useCallback(
    async (cursor?: string | null) => api.feed.explore(tab, cursor ?? undefined, topic || undefined),
    [tab, topic],
  );

  const loadFirst = useCallback(async () => {
    setFeedLoading(true);
    setError("");
    try {
      const p = await loadFeed();
      setPosts(p.items);
      setNextCursor(p.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Jelajah tidak bisa dimuat.");
    } finally {
      setFeedLoading(false);
    }
  }, [loadFeed]);

  useEffect(() => {
    let alive = true;
    setFeedLoading(true);
    setError("");
    setPosts([]);
    setNextCursor(null);
    loadFeed()
      .then((p) => {
        if (!alive) return;
        setPosts(p.items);
        setNextCursor(p.nextCursor);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : "Jelajah tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setFeedLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [loadFeed]);

  useEffect(() => {
    let alive = true;
    setSuggestionsLoading(true);
    api.users
      .suggestions()
      .then((r) => {
        if (alive) setSuggestions(r.users);
      })
      .catch(() => {
        // Saran bersifat pelengkap — gagal memuat tidak menggagalkan halaman.
        if (alive) setSuggestions([]);
      })
      .finally(() => {
        if (alive) setSuggestionsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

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

  const sentinelRef = useInfiniteScroll(loadMore, !!nextCursor && !loadingMore && !feedLoading);

  function switchTab(next: ExploreTab) {
    if (next === tab) return;
    const params = new URLSearchParams();
    if (next === "hot") params.set("tab", "hot");
    if (topic) params.set("topik", topic);
    const qs = params.toString();
    navigate(qs ? `/jelajah?${qs}` : "/jelajah");
  }

  function clearTopicFilter() {
    navigate(tab === "hot" ? "/jelajah?tab=hot" : "/jelajah");
  }

  return (
    <div className="page explore-layout">
      <aside className="card suggestions-panel" aria-label="Saran untuk diikuti">
        <h2 className="suggestions-title">Saran untuk diikuti</h2>
        {suggestionsLoading ? (
          <div className="skeleton-card" aria-label="Memuat saran">
            <div className="skeleton skeleton-line short" />
            <div className="skeleton skeleton-line medium" />
          </div>
        ) : suggestions.length === 0 ? (
          <p className="muted small suggestions-empty">
            Belum ada saran saat ini. Cerita dari banyak orang akan muncul di sini.
          </p>
        ) : (
          <ul className="user-list suggestion-list">
            {suggestions.map((u) => (
              <UserRow key={u.id} user={u} showBio={false} />
            ))}
          </ul>
        )}
      </aside>

      <section aria-label="Jelajah cerita">
        <h1 className="page-title">Jelajah</h1>
        {topic ? (
          <div className="topic-filter" role="status">
            <span>
              Topik: <strong>{topic}</strong>
            </span>
            <button
              type="button"
              className="topic-filter-clear"
              onClick={clearTopicFilter}
              aria-label={`Hapus filter topik ${topic}`}
            >
              ✕ Hapus filter
            </button>
          </div>
        ) : null}
        <div className="tabs" role="tablist" aria-label="Urutkan cerita">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              className={`tab${tab === t.value ? " tab-active" : ""}`}
              onClick={() => switchTab(t.value)}
            >
              {t.label}
            </button>
          ))}
        </div>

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
              <h2>
                {topic
                  ? `Belum ada cerita dengan topik “${topic}”.`
                  : tab === "hot"
                    ? "Belum ada cerita ramai."
                    : "Belum ada cerita publik."}
              </h2>
              <p className="muted">
                {topic
                  ? "Coba topik lain, atau jadilah yang pertama bercerita dengan topik ini."
                  : tab === "hot"
                    ? "Cerita dengan reaksi dan komentar terbanyak 24 jam terakhir akan muncul di sini."
                    : "Jadilah yang pertama membagikan cerita."}
              </p>
              <button type="button" className="btn btn-primary" onClick={() => navigate("/")}>
                Tulis cerita
              </button>
            </div>
          }
        />
      </section>
    </div>
  );
}
