// Halaman Notifikasi — Pikiran v2 (tahap 7).
// Rute /notifikasi. Daftar notifikasi (pengikut baru, reaksi, komentar,
// balasan, sebutan), terbaru dulu, halaman 20, tombol "Muat lagi".
// Daftar dimuat ulang tiap 30 detik saat halaman terbuka; klik item
// menandainya dibaca lalu mengarah ke targetnya.
// Tahap 9 (NB2 verifikasi 8b): notifikasi DM dikelompokkan DI UI SAJA
// per percakapan ("Ali mengirimimu 25 pesan" + pratinjau pesan terakhir
// → klik ke /chat/:id). Cara insert di DB TIDAK diubah — satu baris per
// pesan tetap, supaya badge/lonceng tetap cocok dengan jumlah pesan
// belum dibaca.

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { NotificationActor, NotificationItem, NotificationType } from "../api";
import { ApiError, timeAgo } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { toast } from "../components/Toast";
import { BellIcon } from "../components/Layout";
import { emitUnreadCount } from "../unreadCount";

/** Teks per jenis notifikasi, Bahasa Indonesia. */
const TYPE_TEXT: Record<NotificationType, string> = {
  follow: "mengikutimu",
  reaction: "menyukai statusmu",
  comment: "mengomentari statusmu",
  reply: "membalas komentarmu",
  mention: "menyebutmu",
  dm: "mengirimimu pesan",
};

const POLL_MS = 30000;

/** Notifikasi tanpa aktor tidak bisa ditampilkan (tanpa nama/avatar) —
 *  backend menjamin ini tidak terjadi di praktik, tapi saring defensif
 *  supaya render tidak crash bila suatu saat muncul. */
type DisplayNotification = NotificationItem & { actor: NotificationActor };

function hasActor(n: NotificationItem): n is DisplayNotification {
  return n.actor !== null;
}

function ActorAvatar({ actor }: { actor: NotificationActor }) {
  if (actor.avatarUrl) {
    return (
      <img
        className="avatar avatar-md"
        src={actor.avatarUrl}
        alt={`Foto profil ${actor.displayName}`}
        loading="lazy"
      />
    );
  }
  const initial = (actor.displayName.trim().charAt(0) || "?").toUpperCase();
  return (
    <span className="avatar avatar-md avatar-initial" aria-hidden="true">
      {initial}
    </span>
  );
}

/** Baris tampilan: satu notifikasi biasa, atau satu grup DM per
 *  percakapan (UI saja — item-item di dalamnya tetap notifikasi
 *  tersendiri di DB dan di state `items`). */
type NotificationRow =
  | { kind: "single"; item: DisplayNotification }
  | {
      kind: "dm-group";
      conversationId: string;
      actor: NotificationActor;
      items: DisplayNotification[];
    };

/** Kelompokkan notifikasi DM per conversationId, sisanya satu-satu.
 *  Urutan keseluruhan dipertahankan (grup muncul di posisi notifikasi
 *  DM terbarunya); di dalam grup, item tetap terbaru dulu. */
function groupRows(items: DisplayNotification[]): NotificationRow[] {
  const out: NotificationRow[] = [];
  const groups = new Map<string, Extract<NotificationRow, { kind: "dm-group" }>>();
  for (const n of items) {
    if (n.type === "dm" && n.conversationId) {
      const g = groups.get(n.conversationId);
      if (g) {
        g.items.push(n);
      } else {
        const row: Extract<NotificationRow, { kind: "dm-group" }> = {
          kind: "dm-group",
          conversationId: n.conversationId,
          actor: n.actor,
          items: [n],
        };
        groups.set(n.conversationId, row);
        out.push(row);
      }
    } else {
      out.push({ kind: "single", item: n });
    }
  }
  return out;
}

export function Notifications() {
  const { member, loading: authLoading } = useAuth();
  const [items, setItems] = useState<DisplayNotification[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  /** Pratinjau pesan terakhir per percakapan DM (isi pesan tidak ada di
   *  payload notifikasi — diambil dari daftar percakapan DM). Opsional:
   *  bila gagal dimuat, grup DM tetap tampil tanpa pratinjau. */
  const [dmPreviews, setDmPreviews] = useState<Map<string, string>>(new Map());

  const loadDmPreviews = useCallback(async () => {
    try {
      const r = await api.dm.listConversations();
      const m = new Map<string, string>();
      for (const c of r.conversations) {
        if (c.lastMessage) m.set(c.id, c.lastMessage.content);
      }
      setDmPreviews(m);
    } catch {
      // Pratinjau opsional — grup DM tetap tampil tanpa pratinjau.
    }
  }, []);

  /** Muat ulang halaman pertama dan gabungkan yang baru ke atas daftar
   *  (tanpa membuang halaman yang sudah dimuat lewat "Muat lagi"). */
  const refresh = useCallback(async () => {
    try {
      const r = await api.notifications.list();
      setUnreadCount(r.unreadCount);
      emitUnreadCount(r.unreadCount);
      setItems((prev) => {
        const known = new Set(prev.map((n) => n.id));
        const fresh = r.notifications.filter(hasActor).filter((n) => !known.has(n.id));
        if (fresh.length === 0) {
          // Tidak ada yang baru — perbarui readAt item yang sudah ada
          // (mis. dibaca dari tab lain).
          const byId = new Map(r.notifications.filter(hasActor).map((n) => [n.id, n]));
          return prev.map((n) => byId.get(n.id) ?? n);
        }
        return [...fresh, ...prev];
      });
      void loadDmPreviews();
    } catch (err) {
      // Polling gagal diam-diam (kecuali sesi habis) — daftar lama tetap
      // tampil, polling berikutnya mencoba lagi.
      if (err instanceof ApiError && err.status === 401) navigate("/masuk");
    }
  }, [loadDmPreviews]);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.notifications.list();
      setItems(r.notifications.filter(hasActor));
      setNextCursor(r.nextCursor);
      setUnreadCount(r.unreadCount);
      emitUnreadCount(r.unreadCount);
      void loadDmPreviews();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate("/masuk");
        return;
      }
      setError(err instanceof ApiError ? err.message : "Notifikasi tidak bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [loadDmPreviews]);

  useEffect(() => {
    if (authLoading) return;
    if (!member) {
      navigate("/masuk");
      return;
    }
    let alive = true;
    void loadInitial();
    const timer = window.setInterval(() => {
      if (alive) void refresh();
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [authLoading, member, loadInitial, refresh]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.notifications.list(nextCursor);
      setItems((prev) => {
        const known = new Set(prev.map((n) => n.id));
        return [...prev, ...r.notifications.filter(hasActor).filter((n) => !known.has(n.id))];
      });
      setNextCursor(r.nextCursor);
      setUnreadCount(r.unreadCount);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate("/masuk");
        return;
      }
      toast.error(err instanceof ApiError ? err.message : "Daftar tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore]);

  const markAllRead = useCallback(async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      const r = await api.notifications.markRead();
      const nowSec = Math.floor(Date.now() / 1000);
      setUnreadCount(r.unreadCount);
      emitUnreadCount(r.unreadCount);
      setItems((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: nowSec })));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Tidak bisa menandai dibaca.");
    } finally {
      setMarkingAll(false);
    }
  }, [unreadCount, markingAll]);

  /** Tandai satu item dibaca, lalu arahkan ke targetnya. Follow → profil
   *  aktor; DM → ruang chat (bila conversationId ada); sisanya (bila ada
   *  postId) → status; tanpa target, cukup tandai dibaca. Navigasi tetap
   *  jalan walau tandai-baca gagal. */
  const openNotification = useCallback(async (n: DisplayNotification) => {
    if (!n.readAt) {
      const nowSec = Math.floor(Date.now() / 1000);
      try {
        const r = await api.notifications.markRead([n.id]);
        setUnreadCount(r.unreadCount);
        emitUnreadCount(r.unreadCount);
      } catch {
        // Abaikan — navigasi tetap jalan.
      }
      setItems((prev) =>
        prev.map((x) => (x.id === n.id && !x.readAt ? { ...x, readAt: nowSec } : x)),
      );
    }
    if (n.type === "follow") {
      navigate(`/@${n.actor.username}`);
    } else if (n.type === "dm" && n.conversationId) {
      navigate(`/chat/${n.conversationId}`);
    } else if (n.postId) {
      navigate(`/status/${n.postId}`);
    }
  }, []);

  /** Buka satu grup DM: tandai SEMUA notifikasi dalam grup itu dibaca
   *  (satu panggilan markRead dengan semua id — badge tetap cocok dengan
   *  jumlah pesan belum dibaca karena tiap pesan tetap satu baris di DB),
   *  lalu arahkan ke ruang chat. Navigasi tetap jalan walau tandai-baca
   *  gagal. */
  const openDmGroup = useCallback(async (g: Extract<NotificationRow, { kind: "dm-group" }>) => {
    const unreadIds = g.items.filter((n) => !n.readAt).map((n) => n.id);
    if (unreadIds.length > 0) {
      const nowSec = Math.floor(Date.now() / 1000);
      try {
        const r = await api.notifications.markRead(unreadIds);
        setUnreadCount(r.unreadCount);
        emitUnreadCount(r.unreadCount);
      } catch {
        // Abaikan — navigasi tetap jalan.
      }
      setItems((prev) =>
        prev.map((x) => (unreadIds.includes(x.id) && !x.readAt ? { ...x, readAt: nowSec } : x)),
      );
    }
    navigate(`/chat/${g.conversationId}`);
  }, []);

  /** Baris tampilan — notifikasi DM dikelompokkan per percakapan, hanya
   *  di UI. Bila percakapan yang sama terbelah oleh paginasi ("Muat
   *  lagi"), grupnya muncul dua kali sampai halaman berikutnya dimuat. */
  const rows = useMemo(() => groupRows(items), [items]);

  if (authLoading || loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat notifikasi">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line medium" />
          <div className="skeleton skeleton-line" />
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="notifications-header">
        <div>
          <h1 className="page-title">Notifikasi</h1>
          {items.length > 0 ? (
            <p className="muted small">
              {unreadCount > 0
                ? `${unreadCount} belum dibaca`
                : "Semua sudah dibaca"}
            </p>
          ) : null}
        </div>
        {items.length > 0 ? (
          <button
            type="button"
            className="btn btn-secondary btn-compact"
            onClick={() => void markAllRead()}
            disabled={unreadCount === 0 || markingAll}
          >
            {markingAll ? "Menandai…" : "Tandai semua dibaca"}
          </button>
        ) : null}
      </header>

      {error ? (
        <div className="card empty-state">
          <p>
            <strong>{error}</strong>
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void loadInitial()}>
            Coba lagi
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="card empty-state">
          <p className="empty-emoji" aria-hidden="true">
            <BellIcon />
          </p>
          <p>
            <strong>Belum ada notifikasi</strong>
          </p>
          <p className="muted small">
            Saat ada yang mengikutimu, menyukai, atau mengomentari statusmu, kabarnya akan muncul di sini.
          </p>
        </div>
      ) : (
        <ul className="notification-list card">
          {rows.map((row) => {
            if (row.kind === "dm-group") {
              const latest = row.items[0];
              const unreadInGroup = row.items.filter((n) => !n.readAt).length;
              const preview = dmPreviews.get(row.conversationId);
              const text =
                row.items.length === 1
                  ? `${row.actor.displayName} mengirimimu pesan`
                  : `${row.actor.displayName} mengirimimu ${row.items.length} pesan`;
              return (
                <li key={`dm-${row.conversationId}`}>
                  <button
                    type="button"
                    className={`notification-item${unreadInGroup > 0 ? " notification-unread" : ""}`}
                    onClick={() => void openDmGroup(row)}
                    aria-label={`${text}, ${timeAgo(latest.createdAt)}${unreadInGroup > 0 ? `, ${unreadInGroup} belum dibaca` : ""}`}
                  >
                    <ActorAvatar actor={row.actor} />
                    <span className="notification-body">
                      <span className="notification-text">
                        <strong>{row.actor.displayName}</strong>{" "}
                        {row.items.length === 1 ? "mengirimimu pesan" : `mengirimimu ${row.items.length} pesan`}
                      </span>
                      {preview ? <span className="notification-preview">{preview}</span> : null}
                      <span className="notification-time">{timeAgo(latest.createdAt)}</span>
                    </span>
                    {unreadInGroup > 0 ? <span className="notification-dot" aria-hidden="true" /> : null}
                  </button>
                </li>
              );
            }
            const n = row.item;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  className={`notification-item${n.readAt ? "" : " notification-unread"}`}
                  onClick={() => void openNotification(n)}
                  aria-label={`${n.actor.displayName} ${TYPE_TEXT[n.type]}, ${timeAgo(n.createdAt)}${n.readAt ? "" : ", belum dibaca"}`}
                >
                  <ActorAvatar actor={n.actor} />
                  <span className="notification-body">
                    <span className="notification-text">
                      <strong>{n.actor.displayName}</strong> {TYPE_TEXT[n.type]}
                    </span>
                    <span className="notification-time">{timeAgo(n.createdAt)}</span>
                  </span>
                  {!n.readAt ? <span className="notification-dot" aria-hidden="true" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}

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
