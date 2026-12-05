// Kartu status — Pikiran v2 (tahap 3).
// Teks saja (tanpa lampiran, blueprint §0). Tautan dirender sebagai teks
// dengan rel="nofollow ugc noopener". Pemilik bisa edit inline & hapus
// (dialog konfirmasi). Reaksi tampil sebagai jumlah saja — tombol reaksi
// dikerjakan tahap 6; komentar lengkap tahap 5.

import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { api, feelingLabel, timeAgo } from "../api";
import type { Feeling, Post, ReportReason } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { Avatar } from "./Avatar";
import { ComposerFields } from "./Composer";
import { ConfirmDialog } from "./ConfirmDialog";
import { Reactions } from "./Reactions";
import { ReportDialog } from "./ReportDialog";
import { toast } from "./Toast";

const URL_RE = /(https?:\/\/[^\s<]+)/g;

/** Render teks dengan baris baru + tautan sebagai <a>. React meng-escape
 *  teks biasa, jadi tidak ada HTML dari pengguna yang lolos. */
function renderContent(content: string): ReactNode {
  const paragraphs = content.split(/\n+/).filter((p) => p.trim() !== "");
  return paragraphs.map((para, i) => (
    <p key={i} className="post-content-para">
      {para.split(URL_RE).map((part, j) =>
        part.startsWith("http://") || part.startsWith("https://") ? (
          <a key={j} href={part} target="_blank" rel="nofollow ugc noopener">
            {part}
          </a>
        ) : (
          <span key={j}>{part}</span>
        ),
      )}
    </p>
  ));
}

export function PostCard({
  post: initialPost,
  onDeleted,
  onUpdated,
}: {
  post: Post;
  /** Dipanggil setelah status terhapus (daftar menghapus dari state). */
  onDeleted?: (id: string) => void;
  /** Dipanggil setelah status diedit (daftar mengganti itemnya). */
  onUpdated?: (post: Post) => void;
}) {
  const { member } = useAuth();
  const [post, setPost] = useState(initialPost);
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reporting, setReporting] = useState(false);

  const isOwner = !!member && member.id === post.author.id;
  const hasWarning = Boolean(post.contentWarning);
  const hidden = hasWarning && !revealed;

  // Ikuti perubahan dari induk (mis. jumlah komentar/reaksi berubah dari
  // halaman detail) tanpa mereset keadaan edit lokal yang sedang berjalan.
  useEffect(() => {
    setPost(initialPost);
  }, [initialPost]);

  async function handleDelete() {
    setDeleteBusy(true);
    try {
      await api.posts.delete(post.id);
      toast.success("Status sudah dihapus.");
      if (onDeleted) onDeleted(post.id);
      else navigate("/");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Status tidak bisa dihapus. Coba lagi nanti.");
    } finally {
      setDeleteBusy(false);
      setConfirmingDelete(false);
    }
  }

  async function handleReport(reason: ReportReason, note: string) {
    try {
      await api.reports.create({
        targetType: "post",
        targetId: post.id,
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

  function handleUpdated(updated: Post) {
    setPost(updated);
    setEditing(false);
    if (onUpdated) onUpdated(updated);
  }

  return (
    <article className="card post-card" aria-label={`Status dari ${post.author.displayName}`}>
      <header className="post-head">
        <button
          type="button"
          className="post-author"
          onClick={() => navigate(`/@${post.author.username}`)}
          aria-label={`Lihat profil ${post.author.displayName}`}
        >
          <Avatar avatarKey={post.author.avatarKey} name={post.author.displayName} size="md" />
          <span className="post-author-text">
            <span className="post-author-name">{post.author.displayName}</span>
            <span className="post-author-meta muted small">
              @{post.author.username} · {timeAgo(post.createdAt)}
              {post.editedAt ? " · diedit" : ""}
            </span>
          </span>
        </button>
        {isOwner && !editing ? (
          <div className="post-owner-actions">
            <button type="button" className="link-btn small" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button
              type="button"
              className="link-btn link-danger small"
              onClick={() => setConfirmingDelete(true)}
            >
              Hapus
            </button>
          </div>
        ) : !isOwner && member ? (
          <div className="post-menu-wrap">
            <button
              type="button"
              className="post-menu-btn"
              aria-label="Opsi lainnya"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              ⋯
            </button>
            {menuOpen ? (
              <>
                <div className="post-menu-overlay" role="presentation" onClick={() => setMenuOpen(false)} />
                <div className="post-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="post-menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setReporting(true);
                    }}
                  >
                    Laporkan
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </header>

      {editing ? (
        <PostEditor post={post} onCancel={() => setEditing(false)} onSaved={handleUpdated} />
      ) : (
        <>
          <div className="post-tags">
            {post.topic ? (
              <button
                type="button"
                className="chip chip-topic"
                onClick={() => navigate(`/jelajah?topik=${encodeURIComponent(post.topic as string)}`)}
                aria-label={`Lihat cerita lain dengan topik ${post.topic}`}
              >
                {post.topic}
              </button>
            ) : null}
            {post.feeling ? (
              <span className="chip chip-feeling">Merasa {feelingLabel(post.feeling)}</span>
            ) : null}
            {post.visibility === "followers" ? (
              <span className="chip chip-visibility">Hanya pengikut</span>
            ) : null}
          </div>

          {hidden ? (
            <div className="content-warning">
              <p className="muted small">Cerita ini ditandai mengandung konten berat.</p>
              <button type="button" className="btn btn-secondary btn-compact" onClick={() => setRevealed(true)}>
                Tampilkan cerita ini
              </button>
            </div>
          ) : (
            <div className="post-content">{renderContent(post.content)}</div>
          )}

          <footer className="post-foot">
            <Reactions
              targetType="post"
              targetId={post.id}
              initialCounts={{
                suka: 0,
                peluk: 0,
                semangat: 0,
                akuJuga: 0,
                total: post.reactionCount,
              }}
              initialMyReaction={post.myReaction}
              onTotalChange={(total) => {
                const updated = { ...post, reactionCount: total };
                setPost(updated);
                if (onUpdated) onUpdated(updated);
              }}
            />
            <button
              type="button"
              className="post-comment-btn muted small"
              onClick={() => navigate(`/status/${post.id}`)}
              aria-label={`${post.commentCount} komentar — buka detail status`}
            >
              💬 {post.commentCount} komentar
            </button>
          </footer>
        </>
      )}

      {confirmingDelete ? (
        <ConfirmDialog
          title="Hapus status ini?"
          body="Status akan dihapus dan tidak bisa dikembalikan. Cerita yang sudah kamu bagikan akan hilang dari Pikiran."
          confirmLabel="Hapus status"
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => void handleDelete()}
          busy={deleteBusy}
        />
      ) : null}

      {reporting ? (
        <ReportDialog
          title="Laporkan status ini?"
          targetLabel={`Status dari ${post.author.displayName} (@${post.author.username})`}
          onCancel={() => setReporting(false)}
          onSubmit={handleReport}
        />
      ) : null}
    </article>
  );
}

/** Editor inline untuk pemilik status — field yang sama dengan Composer. */
function PostEditor({
  post,
  onCancel,
  onSaved,
}: {
  post: Post;
  onCancel: () => void;
  onSaved: (post: Post) => void;
}) {
  const [content, setContent] = useState(post.content);
  const [topic, setTopic] = useState(post.topic ?? "");
  const [feeling, setFeeling] = useState<Feeling | null>(post.feeling);
  const [contentWarning, setContentWarning] = useState(Boolean(post.contentWarning));
  const [visibility, setVisibility] = useState<"public" | "followers">(post.visibility);
  const [commentsEnabled, setCommentsEnabled] = useState(Boolean(post.commentsEnabled));
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) {
      toast.error("Tulis dulu ceritamu, ya.");
      return;
    }
    setBusy(true);
    try {
      const r = await api.posts.update(post.id, {
        content: trimmed,
        topic: topic.trim() === "" ? null : topic.trim(),
        feeling,
        contentWarning,
        visibility,
        commentsEnabled,
      });
      toast.success("Status sudah diperbarui.");
      onSaved(r.post);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Status tidak bisa diperbarui. Coba lagi nanti.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="post-editor">
      <ComposerFields
        content={content}
        onContentChange={setContent}
        topic={topic}
        onTopicChange={setTopic}
        feeling={feeling}
        onFeelingChange={setFeeling}
        contentWarning={contentWarning}
        onContentWarningChange={setContentWarning}
        visibility={visibility}
        onVisibilityChange={setVisibility}
      />
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={commentsEnabled}
          onChange={(e) => setCommentsEnabled(e.target.checked)}
        />
        <span>Izinkan komentar di status ini</span>
      </label>
      <div className="composer-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
          Batal
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || content.trim().length === 0}>
          {busy ? "Menyimpan…" : "Simpan perubahan"}
        </button>
      </div>
    </form>
  );
}
