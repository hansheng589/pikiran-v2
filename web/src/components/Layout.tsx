// Layout aplikasi — Pikiran v2 (tahap 0: kerangka saja).
// Mobile-first: bottom navigation di ponsel, sidebar di desktop (≥900px).
// Komponen detail (Avatar, PostCard, Composer, ...) menyusul tahap 1+.

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { useTheme } from "../theme";
import { useAuth } from "../auth";
import { api, ApiError } from "../api";
import { navigate } from "../navigate";
import { ToastHost } from "./Toast";
import { UNREAD_COUNT_EVENT } from "../unreadCount";
import { DM_UNREAD_COUNT_EVENT } from "../dmUnreadCount";

export type NavKey = "home" | "explore" | "compose" | "chat" | "notifications" | "profile";

/** Ikon lonceng (SVG inline, bukan emoji) — dipakai nav + state kosong
 *  halaman Notifikasi. */
export function BellIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  );
}

/** Ikon gelembung chat (SVG inline, bukan emoji) — dipakai nav + state
 *  kosong halaman Chat. */
export function ChatIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

const NAV_ITEMS: { key: NavKey; label: string; path: string; icon: ReactNode }[] = [
  { key: "home", label: "Beranda", path: "/", icon: "⌂" },
  { key: "explore", label: "Jelajah", path: "/jelajah", icon: "◎" },
  // "Tulis" membuka Beranda + memfokuskan Composer (?compose=1).
  { key: "compose", label: "Tulis", path: "/?compose=1", icon: "+" },
  { key: "chat", label: "Chat", path: "/chat", icon: <ChatIcon /> },
  { key: "notifications", label: "Notifikasi", path: "/notifikasi", icon: <BellIcon /> },
  { key: "profile", label: "Profil", path: "/pengaturan", icon: "○" },
];

function ThemeToggle() {
  const { resolved, toggle } = useTheme();
  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggle}
      aria-label={resolved === "dark" ? "Beralih ke mode terang" : "Beralih ke mode gelap"}
      title={resolved === "dark" ? "Mode terang" : "Mode gelap"}
    >
      {resolved === "dark" ? "☀" : "☾"}
    </button>
  );
}

export function Layout({ active, children }: { active: NavKey | null; children: ReactNode }) {
  const { member, loading, logout } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const [dmUnreadCount, setDmUnreadCount] = useState(0);

  // Badge belum dibaca di nav Notifikasi — polling endpoint ringan
  // GET /api/notifications/count tiap 60 detik saat login (tidak polling
  // bila belum login). Jumlah juga diperbarui seketika lewat event
  // pikiran-unread-count yang dikirim halaman Notifikasi setiap kali ada
  // yang ditandai dibaca.
  // CATATAN (NB3): endpoint /count SUDAH ada di backend sejak tahap 9.
  // Fallback ke GET /api/notifications penuh bila /count 404
  // dipertahankan sebagai pertahanan bila endpoint suatu saat tidak
  // tersedia — bukan karena endpoint belum dibuat.
  useEffect(() => {
    if (!member) {
      setUnreadCount(0);
      return;
    }
    let alive = true;
    const fetchCount = async () => {
      try {
        const r = await api.notifications.count();
        if (alive) setUnreadCount(r.unreadCount);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          try {
            const r = await api.notifications.list();
            if (alive) setUnreadCount(r.unreadCount);
          } catch {
            // Gagal diam-diam — badge hilang, polling berikutnya mencoba lagi.
          }
          return;
        }
        // Gagal diam-diam — badge hilang, polling berikutnya mencoba lagi.
      }
    };
    void fetchCount();
    const timer = window.setInterval(fetchCount, 60000);
    const onUnread = (e: Event) => {
      const n = (e as CustomEvent<{ unreadCount: number }>).detail.unreadCount;
      setUnreadCount(n);
    };
    window.addEventListener(UNREAD_COUNT_EVENT, onUnread);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(UNREAD_COUNT_EVENT, onUnread);
    };
  }, [member]);

  // Badge belum dibaca di nav Chat — polling GET /api/dm/conversations
  // tiap 60 detik saat login (pola yang sama dengan badge notifikasi).
  // Jumlah juga diperbarui seketika lewat event pikiran-dm-unread-count
  // yang dikirim halaman Chat/ChatRoom setiap kali ada yang ditandai dibaca.
  useEffect(() => {
    if (!member) {
      setDmUnreadCount(0);
      return;
    }
    let alive = true;
    const fetchCount = async () => {
      try {
        const r = await api.dm.listConversations();
        if (alive) setDmUnreadCount(r.totalUnread);
      } catch {
        // Gagal diam-diam — badge hilang, polling berikutnya mencoba lagi.
      }
    };
    void fetchCount();
    const timer = window.setInterval(fetchCount, 60000);
    const onDmUnread = (e: Event) => {
      const n = (e as CustomEvent<{ totalUnread: number }>).detail.totalUnread;
      setDmUnreadCount(n);
    };
    window.addEventListener(DM_UNREAD_COUNT_EVENT, onDmUnread);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(DM_UNREAD_COUNT_EVENT, onDmUnread);
    };
  }, [member]);

  const badge =
    unreadCount > 0 ? (
      <span className="nav-badge" aria-hidden="true">
        {unreadCount > 99 ? "99+" : unreadCount}
      </span>
    ) : null;

  const dmBadge =
    dmUnreadCount > 0 ? (
      <span className="nav-badge" aria-hidden="true">
        {dmUnreadCount > 99 ? "99+" : dmUnreadCount}
      </span>
    ) : null;

  /** Badge per item nav (Notifikasi / Chat), null bila tidak ada. */
  const itemBadge = (key: NavKey) =>
    key === "notifications" ? badge : key === "chat" ? dmBadge : null;

  /** Label aksesibel item nav — menyebut jumlah belum dibaca bila ada. */
  const itemAriaLabel = (item: { key: NavKey; label: string }) =>
    item.key === "notifications" && unreadCount > 0
      ? `Notifikasi, ${unreadCount} belum dibaca`
      : item.key === "chat" && dmUnreadCount > 0
        ? `Chat, ${dmUnreadCount} pesan belum dibaca`
        : item.label;

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Navigasi utama">
        <button type="button" className="brand" onClick={() => navigate("/")}>
          <span className="brand-mark">P</span>
          <span className="brand-name">Pikiran</span>
        </button>
        <nav className="side-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`side-nav-item${active === item.key ? " active" : ""}`}
              aria-current={active === item.key ? "page" : undefined}
              aria-label={itemAriaLabel(item)}
              onClick={() => navigate(item.path)}
            >
              <span className="side-nav-icon" aria-hidden="true">
                {item.icon}
                {itemBadge(item.key)}
              </span>
              {item.label}
            </button>
          ))}
          {member?.role === "admin" ? (
            <button
              type="button"
              className="side-nav-item"
              aria-label="Panel admin"
              onClick={() => navigate("/admin")}
            >
              <span className="side-nav-icon" aria-hidden="true">
                ✦
              </span>
              Admin
            </button>
          ) : null}
        </nav>
        <div className="sidebar-foot">
          <ThemeToggle />
          {!loading &&
            (member ? (
              <div className="sidebar-auth">
                <button type="button" className="sidebar-user" onClick={() => navigate(`/@${member.username}`)}>
                  <span className="avatar-dot" aria-hidden="true">
                    {member.displayName.charAt(0).toUpperCase()}
                  </span>
                  <span className="sidebar-user-text">
                    <span className="sidebar-user-name">{member.displayName}</span>
                    <span className="sidebar-user-handle muted small">@{member.username}</span>
                  </span>
                </button>
                <button type="button" className="link-btn small" onClick={() => void logout()}>
                  Keluar
                </button>
              </div>
            ) : (
              <div className="sidebar-auth">
                <button type="button" className="btn btn-primary btn-block" onClick={() => navigate("/masuk")}>
                  Masuk
                </button>
                <button type="button" className="btn btn-secondary btn-block" onClick={() => navigate("/daftar")}>
                  Daftar
                </button>
              </div>
            ))}
          <span className="sidebar-tagline">Ruang yang tenang untuk bercerita.</span>
        </div>
      </aside>

      <main className="main-col">
        <header className="mobile-header">
          <button type="button" className="brand" onClick={() => navigate("/")}>
            <span className="brand-mark">P</span>
            <span className="brand-name">Pikiran</span>
          </button>
          <div className="mobile-header-actions">
            {!loading &&
              (member ? (
                <button
                  type="button"
                  className="avatar-dot"
                  onClick={() => navigate(`/@${member.username}`)}
                  aria-label={`Profil ${member.displayName}`}
                  title={member.displayName}
                >
                  {member.displayName.charAt(0).toUpperCase()}
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-compact" onClick={() => navigate("/masuk")}>
                  Masuk
                </button>
              ))}
            <ThemeToggle />
          </div>
        </header>
        {children}
        <footer className="site-footer" aria-label="Tautan informasi">
          <nav className="site-footer-links">
            <button type="button" className="link-btn small" onClick={() => navigate("/syarat")}>
              Syarat &amp; Ketentuan
            </button>
            <button type="button" className="link-btn small" onClick={() => navigate("/privasi")}>
              Kebijakan Privasi
            </button>
            <button type="button" className="link-btn small" onClick={() => navigate("/aturan-komunitas")}>
              Aturan Komunitas
            </button>
            <button type="button" className="link-btn small" onClick={() => navigate("/bantuan")}>
              Bantuan
            </button>
            <button type="button" className="link-btn small" onClick={() => navigate("/kontak")}>
              Kontak
            </button>
          </nav>
          <p className="muted small">Pikiran — ruang yang tenang untuk bercerita.</p>
        </footer>
      </main>

      <nav className="bottom-nav" aria-label="Navigasi utama">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`bottom-nav-item${active === item.key ? " active" : ""}`}
            aria-current={active === item.key ? "page" : undefined}
            aria-label={itemAriaLabel(item)}
            onClick={() => navigate(item.path)}
          >
            <span className="bottom-nav-icon" aria-hidden="true">
              {item.icon}
              {itemBadge(item.key)}
            </span>
            <span className="bottom-nav-label">{item.label}</span>
          </button>
        ))}
      </nav>
      <ToastHost />
    </div>
  );
}
