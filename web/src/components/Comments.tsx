// Daftar komentar — Pikiran v2 (tahap 5, blueprint §3.6).
// Thread tingkat atas (terbaru dulu) + balasan 1 level (terlama dulu).
// Balasan atas balasan ditampilkan datar dengan penyebutan @username
// (replyTo dari server). Komentar hanya teks, maks 1.000 karakter.
// Pemilik komentar bisa edit/hapus; pemilik status boleh menghapus
// komentar di statusnya. Hapus selalu lewat ConfirmDialog bersama.

import { useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { api, timeAgo } from "../api";
import type { Comment, CommentThread, ReportReason } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { Avatar } from "./Avatar";
import { ConfirmDialog } from "./ConfirmDialog";
import { Reactions } from "./Reactions";
import { ReportDialog } from "./ReportDialog";
import { toast } from "./Toast";

export const MAX_COMMENT = 1000;

/** Teks tombstone yang dikembalikan API untuk komentar yang dihapus
 * (api/src/index.ts — GET komentar mengganti content induk terhapus yang
 * masih punya balasan hidup dengan string ini). Dipakai untuk mendeteksi
 * tombstone di state lokal agar tampilannya sama dengan dari server. */
export const DELETED_COMMENT_TEXT = "[Komentar ini telah dihapus]";

const URL_RE = /(https?:\/\/[^\s<]+)/g;

/** Render isi komentar: sebutan @username (bila balasan) + tautan sebagai <a>. */
function renderCommentContent(comment: Comment): ReactNode {
  const parts = comment.content.split(URL_RE).map((part, j) =>
    part.startsWith("http://") || part.startsWith("https://") ? (
      <a key={j} href={part} target="_blank" rel="nofollow ugc noopener">
        {part}
      </a>
    ) : (
      <span key={j}>{part}</span>
    ),
  );
  return (
    <>
      {comment.replyTo ? (
        <span className="comment-mention">@{comment.replyTo.username} </span>
      ) : null}
      {parts}
    </>
  );
}

interface ReplyTarget {
  threadId: string;
  commentId: string;
  username: string;
  displayName: string;
}

export function Comments({
  postId,
  postAuthorId,
  commentsEnabled,
  /** Dipanggil dengan selisih jumlah komentar (mis. +1 saat tambah, -1 saat hapus). */
  onCommentCountChange,
}: {
  postId: string;
  postAuthorId: string;
  /** 0/1 dari server (kolom D1 comments_enabled). */
  commentsEnabled: number;
  onCommentCountChange?: (delta: number) => void;
}) {
  const { member } = useAuth();
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const [content, setContent] = useState("");
  const [posting, setPosting] = useState(false);

  const [replyingTo, setReplyingTo] = useState<ReplyTarget | null>(null);
  const [replyContent, setReplyContent] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);

  const commentsOpen = Boolean(commentsEnabled);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api.comments
      .list(postId)
      .then((r) => {
        if (!alive) return;
        setThreads(r.items);
        setNextCursor(r.nextCursor);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : "Komentar tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [postId]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.comments.list(postId, nextCursor);
      setThreads((prev) => [...prev, ...r.items]);
      setNextCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Komentar tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }

  function handleEdited(updated: Comment) {
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id === updated.id) return { ...t, ...updated, replies: t.replies };
        return { ...t, replies: t.replies.map((r) => (r.id === updated.id ? updated : r)) };
      }),
    );
  }

  function handleDeleted(comment: Comment, threadId: string) {
    // Counter server hanya berkurang 1 per komentar yang dihapus
    // (DELETE /api/comments/:id: comment_count - 1), walau induk yang
    // dihapus masih punya balasan hidup — balasan itu tetap tampil di
    // bawah tombstone. Jadi delta selalu -1; yang dihitung dari state
    // hanyalah apakah ada yang berubah.
    //
    // Perhitungan dilakukan DI LUAR updater setThreads, dari state
    // `threads` saat ini — handler ini dipanggil dari klik, jadi
    // closure-nya segar; menghitung di dalam updater berisiko efek
    // samping bila React memanggil updater dua kali (StrictMode).
    const thread = threads.find((t) => t.id === threadId);
    if (!thread) return;
    let next: CommentThread[];
    if (comment.id === threadId) {
      if (thread.replies.length > 0) {
        // Induk terhapus tapi balasan hidup: PERTAHANKAN thread sebagai
        // tombstone (konten sama persis dengan yang dikembalikan API)
        // supaya balasan tidak hilang dari tampilan sampai refresh.
        next = threads.map((t) => (t.id === threadId ? { ...t, content: DELETED_COMMENT_TEXT } : t));
      } else {
        next = threads.filter((t) => t.id !== threadId);
      }
    } else {
      if (!thread.replies.some((r) => r.id === comment.id)) return;
      const replies = thread.replies.filter((r) => r.id !== comment.id);
      // Balasan terakhir di bawah thread tombstone terhapus: tombstone
      // kosong tidak ada gunanya — hapus thread dari state langsung,
      // jangan menunggu refresh.
      next =
        replies.length === 0 && thread.content === DELETED_COMMENT_TEXT
          ? threads.filter((t) => t.id !== threadId)
          : threads.map((t) => (t.id === threadId ? { ...t, replies } : t));
    }
    setThreads(next);
    onCommentCountChange?.(-1);
  }

  function requestReply(threadId: string, comment: Comment) {
    if (!member) {
      toast.error("Masuk dulu untuk membalas komentar.");
      navigate("/masuk");
      return;
    }
    setReplyingTo({
      threadId,
      commentId: comment.id,
      username: comment.author.username,
      displayName: comment.author.displayName,
    });
    setReplyContent("");
  }

  async function submitTop(e: FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed) {
      toast.error("Tulis dulu komentarmu, ya.");
      return;
    }
    setPosting(true);
    try {
      const r = await api.comments.create(postId, { content: trimmed });
      setThreads((prev) => [{ ...r.comment, replies: [] }, ...prev]);
      setContent("");
      onCommentCountChange?.(1);
      toast.success("Komentar sudah terkirim.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Komentar tidak bisa dikirim. Coba lagi nanti.");
    } finally {
      setPosting(false);
    }
  }

  async function submitReply(e: FormEvent) {
    e.preventDefault();
    if (!replyingTo) return;
    const trimmed = replyContent.trim();
    if (!trimmed) {
      toast.error("Tulis dulu balasanmu, ya.");
      return;
    }
    setReplyBusy(true);
    try {
      // parentId = id komentar yang langsung dibalas (tingkat atas maupun
      // balasan); backend yang meratakan ke thread tingkat atas dan mengisi
      // replyTo dengan penulis komentar yang langsung dibalas.
      const r = await api.comments.create(postId, { content: trimmed, parentId: replyingTo.commentId });
      const threadId = replyingTo.threadId;
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, replies: [...t.replies, r.comment] } : t)),
      );
      setReplyingTo(null);
      setReplyContent("");
      onCommentCountChange?.(1);
      toast.success("Balasan sudah terkirim.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Balasan tidak bisa dikirim. Coba lagi nanti.");
    } finally {
      setReplyBusy(false);
    }
  }

  function replyBox(threadId: string): ReactNode {
    if (!replyingTo || replyingTo.threadId !== threadId) return null;
    return (
      <form onSubmit={submitReply} className="comment-reply-box" aria-label={`Balas ${replyingTo.displayName}`}>
        <p className="muted small comment-reply-label">
          Membalas <strong>@{replyingTo.username}</strong>
        </p>
        <label className="field">
          <span className="field-label sr-only">Tulis balasanmu</span>
          <textarea
            className="field-input comment-textarea"
            value={replyContent}
            onChange={(e) => setReplyContent(e.target.value.slice(0, MAX_COMMENT))}
            placeholder={`Balas ${replyingTo.displayName}…`}
            rows={3}
            maxLength={MAX_COMMENT}
            autoFocus
          />
        </label>
        <div className="composer-counter muted small" aria-live="polite">
          {replyContent.length}/{MAX_COMMENT} karakter
        </div>
        <div className="comment-form-actions">
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={() => setReplyingTo(null)}
            disabled={replyBusy}
          >
            Batal
          </button>
          <button type="submit" className="btn btn-primary btn-compact" disabled={replyBusy || replyContent.trim().length === 0}>
            {replyBusy ? "Mengirim…" : "Kirim balasan"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <section className="card comments-section" aria-label="Komentar">
      <h2>Komentar</h2>

      {loading ? (
        <div className="skeleton-card" aria-label="Memuat komentar">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      ) : (
        <>
          {commentsOpen && member ? (
            <form onSubmit={submitTop} className="comment-composer" aria-label="Tulis komentar">
              <label className="field">
                <span className="field-label sr-only">Tulis komentarmu</span>
                <textarea
                  className="field-input comment-textarea"
                  value={content}
                  onChange={(e) => setContent(e.target.value.slice(0, MAX_COMMENT))}
                  placeholder="Tulis tanggapanmu dengan hangat…"
                  rows={3}
                  maxLength={MAX_COMMENT}
                />
              </label>
              <div className="composer-counter muted small" aria-live="polite">
                {content.length}/{MAX_COMMENT} karakter
              </div>
              <div className="comment-form-actions">
                <span className="muted small">Hanya teks — tanpa foto atau file.</span>
                <button type="submit" className="btn btn-primary" disabled={posting || content.trim().length === 0}>
                  {posting ? "Mengirim…" : "Kirim komentar"}
                </button>
              </div>
            </form>
          ) : null}

          {!commentsOpen ? (
            <p className="comment-note muted">Komentar dimatikan oleh pemilik status.</p>
          ) : !member ? (
            <div className="comment-login-prompt">
              <p className="muted">Masuk dulu untuk ikut menanggapi cerita ini.</p>
              <button type="button" className="btn btn-primary" onClick={() => navigate("/masuk")}>
                Masuk
              </button>
            </div>
          ) : null}

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          {threads.length === 0 && !error ? (
            <div className="empty-state">
              <p className="empty-emoji" aria-hidden="true">
                ✦
              </p>
              <p>
                <strong>Belum ada komentar.</strong>
              </p>
              <p className="muted small">
                {commentsOpen && member
                  ? "Jadilah yang pertama menanggapi dengan hangat."
                  : "Belum ada yang menanggapi cerita ini."}
              </p>
            </div>
          ) : (
            <ul className="comment-list">
              {threads.map((thread) => (
                <li key={thread.id} className="comment-thread">
                  <CommentItem
                    comment={thread}
                    isOwn={!!member && member.id === thread.author.id}
                    canDelete={(!!member && member.id === thread.author.id) || (!!member && member.id === postAuthorId)}
                    canReport={!!member && member.id !== thread.author.id}
                    onReply={() => requestReply(thread.id, thread)}
                    onEdited={handleEdited}
                    onDeleted={(c) => handleDeleted(c, thread.id)}
                    replyBox={replyingTo?.commentId === thread.id ? replyBox(thread.id) : undefined}
                  />
                  {thread.replies.length > 0 ? (
                    <ul className="comment-replies">
                      {thread.replies.map((reply) => (
                        <li key={reply.id}>
                          <CommentItem
                            comment={reply}
                            isReply
                            isOwn={!!member && member.id === reply.author.id}
                            canDelete={(!!member && member.id === reply.author.id) || (!!member && member.id === postAuthorId)}
                            canReport={!!member && member.id !== reply.author.id}
                            onReply={() => requestReply(thread.id, reply)}
                            onEdited={handleEdited}
                            onDeleted={(c) => handleDeleted(c, thread.id)}
                            replyBox={replyingTo?.commentId === reply.id ? replyBox(thread.id) : undefined}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          {nextCursor ? (
            <button type="button" className="btn btn-secondary btn-block load-more" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "Memuat…" : "Muat lagi"}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Satu komentar (tingkat atas atau balasan) + aksi + reaksi. */
function CommentItem({
  comment,
  isReply = false,
  isOwn,
  canDelete,
  canReport,
  onReply,
  onEdited,
  onDeleted,
  replyBox,
}: {
  comment: Comment;
  isReply?: boolean;
  isOwn: boolean;
  canDelete: boolean;
  /** Penonton masuk dan bukan penulis komentar — boleh melaporkan. */
  canReport: boolean;
  onReply: () => void;
  onEdited: (comment: Comment) => void;
  onDeleted: (comment: Comment) => void;
  replyBox?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState(comment.content);
  const [editBusy, setEditBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [reporting, setReporting] = useState(false);

  // Tombstone (induk terhapus yang balasannya masih hidup): tidak ada aksi
  // Balas/Edit/Hapus — PATCH/DELETE pada komentar terhapus dijawab API
  // dengan 404, jadi tombolnya disembunyikan saja.
  const isDeleted = comment.content === DELETED_COMMENT_TEXT;

  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    const trimmed = editContent.trim();
    if (!trimmed) {
      toast.error("Komentar tidak boleh kosong.");
      return;
    }
    setEditBusy(true);
    try {
      const r = await api.comments.update(comment.id, { content: trimmed });
      setEditing(false);
      onEdited(r.comment);
      toast.success("Komentar sudah diperbarui.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Komentar tidak bisa diperbarui. Coba lagi nanti.");
    } finally {
      setEditBusy(false);
    }
  }

  async function handleReport(reason: ReportReason, note: string) {
    try {
      await api.reports.create({
        targetType: "comment",
        targetId: comment.id,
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

  async function handleDelete() {
    setDeleteBusy(true);
    try {
      await api.comments.remove(comment.id);
      toast.success("Komentar sudah dihapus.");
      onDeleted(comment);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Komentar tidak bisa dihapus. Coba lagi nanti.");
    } finally {
      setDeleteBusy(false);
      setConfirmingDelete(false);
    }
  }

  return (
    <article className={`comment-item${isReply ? " comment-reply" : ""}`} aria-label={`Komentar dari ${comment.author.displayName}`}>
      <button
        type="button"
        className="comment-author"
        onClick={() => navigate(`/@${comment.author.username}`)}
        aria-label={`Lihat profil ${comment.author.displayName}`}
      >
        <Avatar avatarKey={comment.author.avatarKey} name={comment.author.displayName} size="sm" />
        <span className="comment-author-text">
          <span className="comment-author-name">{comment.author.displayName}</span>
          <span className="comment-author-meta muted small">
            @{comment.author.username} · {timeAgo(comment.createdAt)}
            {comment.editedAt ? " · diedit" : ""}
          </span>
        </span>
      </button>

      {editing && !isDeleted ? (
        <form onSubmit={submitEdit} className="comment-editor" aria-label="Edit komentar">
          <label className="field">
            <span className="field-label sr-only">Edit komentarmu</span>
            <textarea
              className="field-input comment-textarea"
              value={editContent}
              onChange={(e) => setEditContent(e.target.value.slice(0, MAX_COMMENT))}
              rows={3}
              maxLength={MAX_COMMENT}
              autoFocus
            />
          </label>
          <div className="composer-counter muted small" aria-live="polite">
            {editContent.length}/{MAX_COMMENT} karakter
          </div>
          <div className="comment-form-actions">
            <button
              type="button"
              className="btn btn-secondary btn-compact"
              onClick={() => {
                setEditing(false);
                setEditContent(comment.content);
              }}
              disabled={editBusy}
            >
              Batal
            </button>
            <button type="submit" className="btn btn-primary btn-compact" disabled={editBusy || editContent.trim().length === 0}>
              {editBusy ? "Menyimpan…" : "Simpan"}
            </button>
          </div>
        </form>
      ) : (
        <div className="comment-content">{renderCommentContent(comment)}</div>
      )}

      {/* Tombstone (induk terhapus): tidak ada aksi sama sekali — reaksi
          pun disembunyikan, karena PUT /api/reactions pada komentar
          terhapus dijawab API dengan 404 + toast error. */}
      {isDeleted ? null : (
        <div className="comment-actions">
          <Reactions targetType="comment" targetId={comment.id} compact />
          <button type="button" className="link-btn small" onClick={onReply}>
            Balas
          </button>
          {isOwn && !editing ? (
            <button
              type="button"
              className="link-btn small"
              onClick={() => {
                setEditContent(comment.content);
                setEditing(true);
              }}
            >
              Edit
            </button>
          ) : null}
          {canDelete ? (
            <button type="button" className="link-btn link-danger small" onClick={() => setConfirmingDelete(true)}>
              Hapus
            </button>
          ) : null}
          {canReport ? (
            <button type="button" className="link-btn small" onClick={() => setReporting(true)}>
              Laporkan
            </button>
          ) : null}
        </div>
      )}

      {replyBox}

      {confirmingDelete ? (
        <ConfirmDialog
          title="Hapus komentar ini?"
          body="Komentar akan dihapus dan tidak bisa dikembalikan."
          confirmLabel="Hapus komentar"
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => void handleDelete()}
          busy={deleteBusy}
        />
      ) : null}

      {reporting ? (
        <ReportDialog
          title="Laporkan komentar ini?"
          targetLabel={`Komentar dari ${comment.author.displayName} (@${comment.author.username})`}
          onCancel={() => setReporting(false)}
          onSubmit={handleReport}
        />
      ) : null}
    </article>
  );
}
