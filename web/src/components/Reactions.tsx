// Baris reaksi suportif — Pikiran v2 (tahap 6, blueprint §3.7).
// Suka, Peluk, Semangat, Aku juga (tanpa tombol tidak suka). Satu pengguna
// memegang satu reaksi per target; klik tipe yang sama mencabut, klik tipe
// lain mengganti. Jumlah per tipe + total; klik total membuka dialog daftar
// siapa yang bereaksi (per tipe). Optimistis + rollback bila gagal + toast.

import { useEffect, useRef, useState } from "react";
import { api, emptyReactionCounts, REACTION_TYPES } from "../api";
import type { PublicUser, ReactionCounts, ReactionType } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { Avatar } from "./Avatar";
import { toast } from "./Toast";

const REACTION_META: Record<ReactionType, { label: string; icon: string; countKey: keyof ReactionCounts }> = {
  suka: { label: "Suka", icon: "♥", countKey: "suka" },
  peluk: { label: "Peluk", icon: "🤗", countKey: "peluk" },
  semangat: { label: "Semangat", icon: "💪", countKey: "semangat" },
  "aku-juga": { label: "Aku juga", icon: "🙋", countKey: "akuJuga" },
};

/** Hitung keadaan berikutnya secara optimistis sebelum respons server. */
function optimisticNext(counts: ReactionCounts, myReaction: string | null, type: ReactionType) {
  const next: ReactionCounts = { ...counts };
  if (myReaction === type) {
    next[REACTION_META[type].countKey] = Math.max(0, next[REACTION_META[type].countKey] - 1);
    next.total = Math.max(0, next.total - 1);
    return { counts: next, myReaction: null as string | null };
  }
  if (myReaction && myReaction in REACTION_META) {
    const oldKey = REACTION_META[myReaction as ReactionType].countKey;
    next[oldKey] = Math.max(0, next[oldKey] - 1);
  } else {
    next.total += 1;
  }
  next[REACTION_META[type].countKey] += 1;
  return { counts: next, myReaction: type as string };
}

export function Reactions({
  targetType,
  targetId,
  initialCounts,
  initialMyReaction = null,
  compact = false,
  /** Dipanggil saat total berubah (mis. kartu status memperbarui reactionCount). */
  onTotalChange,
}: {
  targetType: "post" | "comment";
  targetId: string;
  /** Jumlah awal bila induk sudah tahu (mis. Post.reactionCount = total). */
  initialCounts?: ReactionCounts;
  initialMyReaction?: string | null;
  /** Baris lebih ringkas untuk komentar. */
  compact?: boolean;
  onTotalChange?: (total: number) => void;
}) {
  const { member } = useAuth();
  const [counts, setCounts] = useState<ReactionCounts>(initialCounts ?? emptyReactionCounts());
  const [myReaction, setMyReaction] = useState<string | null>(initialMyReaction);
  const [busyType, setBusyType] = useState<ReactionType | null>(null);
  const [showUsers, setShowUsers] = useState(false);

  // Segarkan jumlah per tipe + reaksi aktif dari server (induk hanya tahu
  // total). Gagal dimuat (mis. tamu) bukan error — pakai nilai awal.
  useEffect(() => {
    let alive = true;
    api.reactions
      .get(targetType, targetId)
      .then((r) => {
        if (!alive) return;
        setCounts(r.counts);
        setMyReaction(r.myReaction);
      })
      .catch(() => {
        // Tetap tampilkan jumlah awal; tombol tetap bisa dipakai.
      });
    return () => {
      alive = false;
    };
  }, [targetType, targetId]);

  async function toggle(type: ReactionType) {
    if (!member) {
      toast.error("Masuk dulu untuk memberi reaksi.");
      navigate("/masuk");
      return;
    }
    if (busyType) return;
    const prevCounts = counts;
    const prevMy = myReaction;
    const next = optimisticNext(counts, myReaction, type);
    setCounts(next.counts);
    setMyReaction(next.myReaction);
    onTotalChange?.(next.counts.total);
    setBusyType(type);
    try {
      const r =
        prevMy === type
          ? await api.reactions.remove(targetType, targetId)
          : await api.reactions.set(targetType, targetId, type);
      setCounts(r.counts);
      setMyReaction(r.myReaction);
      onTotalChange?.(r.counts.total);
    } catch (err) {
      setCounts(prevCounts);
      setMyReaction(prevMy);
      onTotalChange?.(prevCounts.total);
      toast.error(err instanceof ApiError ? err.message : "Reaksi tidak bisa disimpan. Coba lagi nanti.");
    } finally {
      setBusyType(null);
    }
  }

  return (
    <div className={`reactions-row${compact ? " reactions-compact" : ""}`}>
      {REACTION_TYPES.map((type) => {
        const meta = REACTION_META[type];
        const active = myReaction === type;
        const count = counts[meta.countKey];
        return (
          <button
            key={type}
            type="button"
            className={`reaction-btn${active ? " reaction-active" : ""}`}
            aria-pressed={active}
            aria-label={`${meta.label}${count > 0 ? `, ${count}` : ""}${active ? " (reaksi kamu, ketuk untuk mencabut)" : ""}`}
            disabled={busyType !== null}
            onClick={() => void toggle(type)}
          >
            <span className="reaction-icon" aria-hidden="true">
              {meta.icon}
            </span>
            <span className="reaction-label">{meta.label}</span>
            {count > 0 ? <span className="reaction-count">{count}</span> : null}
          </button>
        );
      })}
      <button
        type="button"
        className="reactions-total muted small"
        onClick={() => setShowUsers(true)}
        aria-label={`${counts.total} reaksi — lihat siapa yang bereaksi`}
      >
        {counts.total > 0 ? `${counts.total} reaksi` : "Belum ada reaksi"}
      </button>
      {showUsers ? (
        <ReactionUsersDialog
          targetType={targetType}
          targetId={targetId}
          counts={counts}
          onClose={() => setShowUsers(false)}
        />
      ) : null}
    </div>
  );
}

/** Dialog daftar siapa yang bereaksi, dengan tab per tipe reaksi. */
function ReactionUsersDialog({
  targetType,
  targetId,
  counts,
  onClose,
}: {
  targetType: "post" | "comment";
  targetId: string;
  counts: ReactionCounts;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<ReactionType | "semua">("semua");
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    setUsers([]);
    setNextCursor(null);
    api.reactions
      .users(targetType, targetId, tab === "semua" ? undefined : tab)
      .then((r) => {
        if (!alive) return;
        setUsers(r.users);
        setNextCursor(r.nextCursor);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : "Daftar tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [targetType, targetId, tab]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.reactions.users(targetType, targetId, tab === "semua" ? undefined : tab, nextCursor);
      setUsers((prev) => [...prev, ...r.users]);
      setNextCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Daftar tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="dialog-overlay" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="dialog card"
        role="dialog"
        aria-modal="true"
        aria-label="Siapa yang bereaksi"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Yang bereaksi</h2>
        <div className="tabs reaction-tabs" role="tablist" aria-label="Saring berdasarkan reaksi">
          <button
            type="button"
            className={`tab${tab === "semua" ? " tab-active" : ""}`}
            role="tab"
            aria-selected={tab === "semua"}
            onClick={() => setTab("semua")}
          >
            Semua ({counts.total})
          </button>
          {REACTION_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              className={`tab${tab === type ? " tab-active" : ""}`}
              role="tab"
              aria-selected={tab === type}
              onClick={() => setTab(type)}
            >
              {REACTION_META[type].label} ({counts[REACTION_META[type].countKey]})
            </button>
          ))}
        </div>

        {loading ? (
          <div className="skeleton-card" aria-label="Memuat daftar">
            <div className="skeleton skeleton-line short" />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line medium" />
          </div>
        ) : error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : users.length === 0 ? (
          <p className="muted">Belum ada yang memberi reaksi ini.</p>
        ) : (
          <ul className="user-list reaction-users-list">
            {users.map((u) => (
              <li key={u.id} className="user-row">
                <button
                  type="button"
                  className="user-row-main"
                  onClick={() => {
                    onClose();
                    navigate(`/@${u.username}`);
                  }}
                  aria-label={`Lihat profil ${u.displayName}`}
                >
                  <Avatar avatarKey={u.avatarKey} name={u.displayName} size="md" />
                  <span className="user-row-text">
                    <span className="user-row-name">{u.displayName}</span>
                    <span className="user-row-handle muted small">@{u.username}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {nextCursor ? (
          <button type="button" className="btn btn-secondary btn-block load-more" onClick={() => void loadMore()} disabled={loadingMore}>
            {loadingMore ? "Memuat…" : "Muat lagi"}
          </button>
        ) : null}

        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
