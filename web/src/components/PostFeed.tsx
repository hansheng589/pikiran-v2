// Daftar status bersama — dipakai Beranda & Jelajah (tahap 4).
// Induk memegang state (items, kursor, loading); komponen ini hanya
// merender daftar + skeleton + empty state + sentinel infinite scroll.

import type { ReactNode, RefObject } from "react";
import type { Post } from "../api";
import { PostCard } from "./PostCard";

export function PostFeed({
  posts,
  loading,
  loadingMore,
  error,
  emptyState,
  onRetry,
  onDeleted,
  onUpdated,
  sentinelRef,
}: {
  posts: Post[];
  /** Memuat halaman pertama. */
  loading: boolean;
  /** Memuat halaman berikutnya (infinite scroll). */
  loadingMore: boolean;
  error: string;
  emptyState: ReactNode;
  onRetry?: () => void;
  onDeleted?: (id: string) => void;
  onUpdated?: (post: Post) => void;
  /** Elemen sentinel untuk IntersectionObserver (induk). */
  sentinelRef?: RefObject<HTMLDivElement>;
}) {
  if (loading) {
    return (
      <div className="post-list" aria-label="Memuat cerita">
        {[0, 1].map((i) => (
          <div key={i} className="card skeleton-card" aria-hidden="true">
            <div className="skeleton skeleton-line short" />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line medium" />
          </div>
        ))}
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <>
        {emptyState}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {onRetry && error ? (
          <button type="button" className="btn btn-secondary btn-block load-more" onClick={onRetry}>
            Coba lagi
          </button>
        ) : null}
      </>
    );
  }

  return (
    <div className="post-list">
      {posts.map((p) => (
        <PostCard key={p.id} post={p} onDeleted={onDeleted} onUpdated={onUpdated} />
      ))}
      {loadingMore ? (
        <div className="card skeleton-card" aria-label="Memuat cerita lainnya">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div ref={sentinelRef} className="feed-sentinel" aria-hidden="true" />
    </div>
  );
}
