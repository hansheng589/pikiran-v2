// Detail status — Pikiran v2 (tahap 3 + 5/6).
// Rute /status/:id. Kartu status penuh (dengan reaksi) + komentar & balasan.

import { useEffect, useState } from "react";
import { api } from "../api";
import type { Post } from "../api";
import { ApiError } from "../api";
import { navigate } from "../navigate";
import { Comments } from "../components/Comments";
import { PostCard } from "../components/PostCard";

export function PostDetail({ id }: { id: string }) {
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setNotFound(false);
    setError("");
    api.posts
      .get(id)
      .then((r) => {
        if (alive) setPost(r.post);
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
        else setError(err instanceof ApiError ? err.message : "Status tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat status">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      </div>
    );
  }

  if (notFound || !post) {
    return (
      <div className="page">
        <section className="card empty-state" aria-label="Status tidak ditemukan">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <h1>Status tidak ditemukan</h1>
          <p className="muted">
            {error || "Mungkin status ini sudah dihapus, atau hanya bisa dilihat pengikut penulisnya."}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => navigate("/")}>
            Kembali ke Beranda
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <PostCard post={post} onDeleted={() => navigate("/")} onUpdated={(updated) => setPost(updated)} />
      <Comments
        postId={post.id}
        postAuthorId={post.author.id}
        commentsEnabled={post.commentsEnabled}
        onCommentCountChange={(delta) =>
          setPost((p) => (p ? { ...p, commentCount: Math.max(0, p.commentCount + delta) } : p))
        }
      />
    </div>
  );
}
