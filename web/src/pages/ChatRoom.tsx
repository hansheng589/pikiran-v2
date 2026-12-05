// Ruang percakapan DM — Pikiran v2 (tahap 8b).
// Rute /chat/:id. Gelembung pesan (sendiri kanan aksen, lawan kiri),
// jam per pesan, status "Terkirim"/"Dibaca" pada pesan sendiri terakhir,
// kolom kirim teks maks 2000 karakter (Enter untuk kirim), polling
// pesan baru tiap 15 detik, tandai dibaca, tombol "Muat pesan lama"
// (kursor), laporkan pesan lewat ReportDialog.
// Bila kirim ditolak 403 (unfollow/blokir): pesan lama tetap bisa
// dibaca, kolom input dinonaktifkan.

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { api } from "../api";
import type { DmConversation, DmMessage, ReportReason } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { DmAvatar } from "../components/DmAvatar";
import { ReportDialog } from "../components/ReportDialog";
import { toast } from "../components/Toast";
import { emitDmUnreadCount } from "../dmUnreadCount";

const MAX_CONTENT = 2000;
const POLL_MS = 15000;

function clockTime(tsSeconds: number): string {
  return new Date(tsSeconds * 1000).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Gabungkan pesan masuk (terbaru dulu dari API) ke daftar yang sudah
 *  ada: dedupe per id, urutkan menaik (terlama dulu di tampilan), dan
 *  perbarui readAt pesan yang sudah ada (tanda dibaca dari lawan). */
function mergeMessages(prev: DmMessage[], incoming: DmMessage[]): DmMessage[] {
  const byId = new Map(prev.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
  );
}

export function ChatRoom({ id }: { id: string }) {
  const { member, loading: authLoading } = useAuth();
  const [conversation, setConversation] = useState<DmConversation | null>(null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  /** true bila kirim terakhir ditolak 403 (unfollow/blokir). */
  const [blocked, setBlocked] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [reporting, setReporting] = useState<DmMessage | null>(null);

  // Ref pesan terbaru untuk dipakai polling tanpa memasang ulang timer.
  const messagesRef = useRef<DmMessage[]>([]);
  messagesRef.current = messages;

  /** Tandai percakapan sudah dibaca, lalu segarkan badge nav dari
   *  totalUnread terbaru (markRead hanya mengembalikan unread
   *  percakapan ini, bukan total). Gagal diam-diam — badge diperbarui
   *  polling Layout berikutnya. */
  const markRead = useCallback(async () => {
    try {
      await api.dm.markRead(id);
      const r = await api.dm.listConversations();
      emitDmUnreadCount(r.totalUnread);
    } catch {
      // Abaikan — pesan tetap tampil, badge menyusul.
    }
  }, [id]);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotFound(false);
    try {
      const [convs, page] = await Promise.all([
        api.dm.listConversations(),
        api.dm.listMessages(id),
      ]);
      const conv = convs.conversations.find((c) => c.id === id) ?? null;
      if (!conv) {
        setNotFound(true);
        return;
      }
      setConversation(conv);
      setMessages(mergeMessages([], page.messages));
      setNextCursor(page.nextCursor);
      emitDmUnreadCount(convs.totalUnread);
      await markRead();
      window.setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 0);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate("/masuk");
        return;
      }
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
        return;
      }
      setError(err instanceof ApiError ? err.message : "Percakapan tidak bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [id, markRead]);

  useEffect(() => {
    if (authLoading) return;
    if (!member) {
      navigate("/masuk");
      return;
    }
    void loadInitial();
  }, [authLoading, member, loadInitial]);

  /** Polling pesan baru tiap 15 detik saat percakapan terbuka. Pesan
   *  baru dari lawan → tandai dibaca; gulir ke bawah hanya bila pengguna
   *  sudah dekat dengan bawah (supaya tidak merebut guliran saat
   *  membaca pesan lama). */
  const poll = useCallback(async () => {
    if (!member) return;
    try {
      const r = await api.dm.listMessages(id);
      const prev = messagesRef.current;
      const freshFromOther = r.messages.filter(
        (m) => m.senderId !== member.id && !prev.some((p) => p.id === m.id),
      );
      if (r.messages.length === 0) return;
      const nearBottom =
        window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
      setMessages((cur) => mergeMessages(cur, r.messages));
      if (freshFromOther.length > 0) {
        await markRead();
        if (nearBottom) {
          window.setTimeout(
            () => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }),
            0,
          );
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) navigate("/masuk");
      // Polling gagal diam-diam — pesan lama tetap tampil, polling
      // berikutnya mencoba lagi.
    }
  }, [id, member, markRead]);

  useEffect(() => {
    if (authLoading || loading || !member || notFound) return;
    const timer = window.setInterval(() => {
      void poll();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [authLoading, loading, member, notFound, poll]);

  const loadOlder = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.dm.listMessages(id, nextCursor);
      setMessages((prev) => mergeMessages(prev, r.messages));
      setNextCursor(r.nextCursor);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate("/masuk");
        return;
      }
      toast.error(err instanceof ApiError ? err.message : "Pesan lama tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }, [id, nextCursor, loadingMore]);

  async function handleSend() {
    const content = input.trim();
    if (!content || sending || blocked || !member) return;
    setSending(true);
    try {
      const r = await api.dm.sendMessage(id, content);
      setMessages((prev) => mergeMessages(prev, [r.message]));
      setInput("");
      window.setTimeout(
        () => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }),
        0,
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        // Unfollow/blokir: pesan lama tetap bisa dibaca, input mati.
        setBlocked(true);
      } else if (err instanceof ApiError && err.status === 429) {
        toast.error("Terlalu banyak pesan, coba lagi sebentar.");
      } else if (err instanceof ApiError && err.status === 401) {
        navigate("/masuk");
      } else {
        // 400 (tautan akun baru / terlalu panjang) dan lainnya: tampilkan
        // pesan error dari server apa adanya.
        toast.error(err instanceof ApiError ? err.message : "Pesan tidak bisa dikirim. Coba lagi nanti.");
      }
    } finally {
      setSending(false);
    }
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  async function handleReport(reason: ReportReason, note: string) {
    if (!reporting) return;
    try {
      await api.dm.reportMessage(reporting.id, {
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

  if (authLoading || loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat percakapan">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line medium" />
          <div className="skeleton skeleton-line" />
        </div>
      </div>
    );
  }

  if (notFound || !conversation) {
    // Gagal muat non-404 (mis. jaringan) → kartu error + "Coba lagi";
    // 404 / percakapan tak ada di daftar → kartu "tidak ditemukan".
    return (
      <div className="page">
        <section className="card empty-state" aria-label="Percakapan tidak tersedia">
          <p>
            <strong>{error ? "Percakapan tidak bisa dimuat" : "Percakapan tidak ditemukan"}</strong>
          </p>
          <p className="muted small">
            {error ||
              "Percakapan ini mungkin sudah tidak ada, atau kamu tidak lagi punya akses ke sana."}
          </p>
          {error ? (
            <button type="button" className="btn btn-primary" onClick={() => void loadInitial()}>
              Coba lagi
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => navigate("/chat")}>
              Kembali ke Chat
            </button>
          )}
        </section>
      </div>
    );
  }

  const other = conversation.otherUser;
  const lastOwn = [...messages].reverse().find((m) => member && m.senderId === member.id);

  return (
    <div className="page chat-room">
      <header className="card chat-room-header">
        <button type="button" className="btn btn-secondary btn-compact" onClick={() => navigate("/chat")}>
          ‹ Kembali
        </button>
        <button
          type="button"
          className="chat-room-peer"
          onClick={() => navigate(`/@${other.username}`)}
          aria-label={`Lihat profil ${other.displayName}`}
        >
          <DmAvatar avatarUrl={other.avatarUrl} name={other.displayName} size="md" />
          <span className="chat-room-peer-text">
            <span className="chat-room-peer-name">{other.displayName}</span>
            <span className="muted small">@{other.username}</span>
          </span>
        </button>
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
      ) : (
        <div className="chat-messages" aria-label={`Percakapan dengan ${other.displayName}`}>
          {nextCursor ? (
            <button
              type="button"
              className="btn btn-secondary btn-compact chat-load-older"
              onClick={() => void loadOlder()}
              disabled={loadingMore}
            >
              {loadingMore ? "Memuat…" : "Muat pesan lama"}
            </button>
          ) : null}
          {messages.length === 0 ? (
            <div className="card empty-state">
              <p className="muted small">
                Belum ada pesan. Sapa {other.displayName.split(" ")[0]} dengan hangat.
              </p>
            </div>
          ) : (
            messages.map((m) => {
              const own = !!member && m.senderId === member.id;
              const isLastOwn = !!lastOwn && m.id === lastOwn.id;
              return (
                <div
                  key={m.id}
                  className={`chat-message-row${own ? " chat-message-row-own" : " chat-message-row-other"}`}
                >
                  <div className="chat-message">
                    <div className={`chat-bubble${own ? " chat-bubble-own" : " chat-bubble-other"}`}>
                      {m.content}
                    </div>
                    <div className="chat-message-meta">
                      <span>{clockTime(m.createdAt)}</span>
                      {own && isLastOwn ? (
                        <span>{m.readAt ? "Dibaca" : "Terkirim"}</span>
                      ) : null}
                    </div>
                  </div>
                  <span className="chat-menu-wrap">
                    <button
                      type="button"
                      className="chat-menu-btn"
                      aria-label="Opsi pesan"
                      aria-haspopup="menu"
                      aria-expanded={menuFor === m.id}
                      onClick={() => setMenuFor(menuFor === m.id ? null : m.id)}
                    >
                      ⋯
                    </button>
                    {menuFor === m.id ? (
                      <>
                        <span
                          className="post-menu-overlay"
                          role="presentation"
                          onClick={() => setMenuFor(null)}
                        />
                        <span className="post-menu" role="menu">
                          <button
                            type="button"
                            role="menuitem"
                            className="post-menu-item"
                            onClick={() => {
                              setMenuFor(null);
                              setReporting(m);
                            }}
                          >
                            Laporkan
                          </button>
                        </span>
                      </>
                    ) : null}
                  </span>
                </div>
              );
            })
          )}
        </div>
      )}

      {blocked ? (
        <p className="chat-notice" role="status">
          <strong>Kalian tidak lagi saling mengikuti</strong> — pesan lama masih bisa dibaca, tapi
          tidak bisa mengirim pesan baru.
        </p>
      ) : null}

      <div className="chat-composer">
        <div className="chat-input-row">
          <label className="sr-only" htmlFor="chat-input">
            Tulis pesan
          </label>
          <textarea
            id="chat-input"
            className="field-input chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value.slice(0, MAX_CONTENT))}
            onKeyDown={handleInputKeyDown}
            placeholder={
              blocked ? "Tidak bisa mengirim pesan baru" : `Tulis pesan untuk ${other.displayName}…`
            }
            rows={2}
            maxLength={MAX_CONTENT}
            disabled={blocked || sending}
          />
          <button
            type="button"
            className="btn btn-primary chat-send-btn"
            onClick={() => void handleSend()}
            disabled={blocked || sending || input.trim().length === 0}
            aria-label="Kirim pesan"
          >
            ➤
          </button>
        </div>
        <span className="field-hint chat-counter">
          {MAX_CONTENT - input.length} karakter tersisa. Enter untuk mengirim, Shift+Enter untuk baris
          baru.
        </span>
      </div>

      {reporting ? (
        <ReportDialog
          title="Laporkan pesan ini?"
          targetLabel={`Pesan dari ${reporting.senderId === member?.id ? "kamu" : other.displayName}`}
          onCancel={() => setReporting(null)}
          onSubmit={handleReport}
        />
      ) : null}
    </div>
  );
}
