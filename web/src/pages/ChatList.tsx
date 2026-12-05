// Daftar percakapan DM — Pikiran v2 (tahap 8b).
// Rute /chat. Avatar + nama lawan bicara, pratinjau pesan terakhir,
// waktu relatif, badge belum dibaca per percakapan, totalUnread di
// header. Klik percakapan → /chat/:id.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { DmConversation } from "../api";
import { ApiError, timeAgo } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { DmAvatar } from "../components/DmAvatar";
import { ChatIcon } from "../components/Layout";
import { emitDmUnreadCount } from "../dmUnreadCount";

export function ChatList() {
  const { member, loading: authLoading } = useAuth();
  const [items, setItems] = useState<DmConversation[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.dm.listConversations();
      setItems(r.conversations);
      setTotalUnread(r.totalUnread);
      emitDmUnreadCount(r.totalUnread);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate("/masuk");
        return;
      }
      setError(err instanceof ApiError ? err.message : "Percakapan tidak bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!member) {
      navigate("/masuk");
      return;
    }
    void load();
  }, [authLoading, member, load]);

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

  return (
    <div className="page">
      <header className="chat-header">
        <h1 className="page-title">Chat</h1>
        {totalUnread > 0 ? (
          <p className="muted small">
            {totalUnread} pesan belum dibaca
          </p>
        ) : null}
      </header>

      {error ? (
        <div className="card empty-state">
          <p>
            <strong>{error}</strong>
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void load()}>
            Coba lagi
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="card empty-state">
          <p className="empty-emoji" aria-hidden="true">
            <ChatIcon />
          </p>
          <p>
            <strong>Belum ada percakapan</strong>
          </p>
          <p className="muted small">
            Belum ada percakapan — kirim pesan ke teman yang saling mengikuti denganmu, mulai dari
            profil mereka.
          </p>
        </div>
      ) : (
        <ul className="chat-list card">
          {items.map((c) => {
            const isMine = member && c.lastMessage ? c.lastMessage.senderId === member.id : false;
            const preview = c.lastMessage
              ? isMine
                ? `Kamu: ${c.lastMessage.content}`
                : c.lastMessage.content
              : "Belum ada pesan";
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className="chat-item"
                  onClick={() => navigate(`/chat/${c.id}`)}
                  aria-label={`${c.otherUser.displayName}, ${preview}, ${timeAgo(c.updatedAt)}${c.unreadCount > 0 ? `, ${c.unreadCount} belum dibaca` : ""}`}
                >
                  <DmAvatar avatarUrl={c.otherUser.avatarUrl} name={c.otherUser.displayName} size="md" />
                  <span className="chat-item-body">
                    <span className="chat-item-top">
                      <span className="chat-item-name">{c.otherUser.displayName}</span>
                      <span className="chat-item-time">{timeAgo(c.updatedAt)}</span>
                    </span>
                    <span
                      className={`chat-item-preview${c.unreadCount > 0 ? " chat-item-preview-unread" : ""}`}
                    >
                      {preview}
                    </span>
                  </span>
                  {c.unreadCount > 0 ? (
                    <span className="chat-unread-badge" aria-hidden="true">
                      {c.unreadCount > 99 ? "99+" : c.unreadCount}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
