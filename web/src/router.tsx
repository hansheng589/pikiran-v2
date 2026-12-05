// Router History API — Pikiran v2 (PLAN.md §1, blueprint §4).
// BUKAN hash routing seperti v1. Rute yang isinya belum ada memakai
// halaman placeholder sampai tahapnya tiba.

import { useEffect, useState } from "react";
import { Layout } from "./components/Layout";
import type { NavKey } from "./components/Layout";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { CancelDeletion } from "./pages/CancelDeletion";
import { Register } from "./pages/Register";
import { Verify } from "./pages/Verify";
import { ForgotPassword } from "./pages/ForgotPassword";
import { ResetPassword } from "./pages/ResetPassword";
import { CompleteProfile } from "./pages/CompleteProfile";
import { Explore } from "./pages/Explore";
import { Search } from "./pages/Search";
import { FollowList } from "./pages/FollowList";
import { Notifications } from "./pages/Notifications";
import { ChatList } from "./pages/ChatList";
import { ChatRoom } from "./pages/ChatRoom";
import { PostDetail } from "./pages/PostDetail";
import { Profile } from "./pages/Profile";
import { Settings } from "./pages/Settings";
import { Admin } from "./pages/Admin";
import { ContactPage, CommunityRulesPage, HelpPage, PrivacyPage, TermsPage } from "./pages/Legal";
import { Placeholder } from "./pages/Placeholder";

type Route =
  | { name: "home" }
  | { name: "login" }
  | { name: "cancel-deletion" }
  | { name: "register" }
  | { name: "verify" }
  | { name: "forgot" }
  | { name: "reset" }
  | { name: "complete-profile" }
  | { name: "explore" }
  | { name: "search" }
  | { name: "profile"; username: string }
  | { name: "follow-list"; username: string; kind: "followers" | "following" }
  | { name: "post"; id: string }
  | { name: "notifications" }
  | { name: "chat-list" }
  | { name: "chat-room"; id: string }
  | { name: "settings" }
  | { name: "legal"; page: "aturan-komunitas" | "syarat" | "privasi" | "bantuan" | "kontak" }
  | { name: "admin" }
  | { name: "not-found" };

const LEGAL_PAGES = ["aturan-komunitas", "syarat", "privasi", "bantuan", "kontak"] as const;

function parsePath(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { name: "home" };
  if (path === "/masuk") return { name: "login" };
  if (path === "/batalkan-penghapusan") return { name: "cancel-deletion" };
  if (path === "/daftar") return { name: "register" };
  if (path === "/verifikasi") return { name: "verify" };
  if (path === "/lupa-password") return { name: "forgot" };
  if (path === "/reset-password") return { name: "reset" };
  if (path === "/lengkapi-profil") return { name: "complete-profile" };
  if (path === "/jelajah") return { name: "explore" };
  if (path === "/cari") return { name: "search" };
  if (path === "/notifikasi") return { name: "notifications" };
  if (path === "/chat") return { name: "chat-list" };
  const chat = path.match(/^\/chat\/([^/]+)$/);
  if (chat) return { name: "chat-room", id: decodeURIComponent(chat[1]) };
  if (path === "/pengaturan") return { name: "settings" };
  if (path === "/admin") return { name: "admin" };
  const legal = LEGAL_PAGES.find((p) => path === `/${p}`);
  if (legal) return { name: "legal", page: legal };
  const status = path.match(/^\/status\/([^/]+)$/);
  if (status) return { name: "post", id: decodeURIComponent(status[1]) };
  // Daftar pengikut/mengikuti HARUS dicek SEBELUM regex /@username.
  const followList = path.match(/^\/@([^/]+)\/(pengikut|mengikuti)$/);
  if (followList) {
    return {
      name: "follow-list",
      username: decodeURIComponent(followList[1]),
      kind: followList[2] === "pengikut" ? "followers" : "following",
    };
  }
  const user = path.match(/^\/@([^/]+)$/);
  if (user) return { name: "profile", username: decodeURIComponent(user[1]) };
  return { name: "not-found" };
}

function routeToNav(route: Route): NavKey | null {
  switch (route.name) {
    case "home":
      return "home";
    case "explore":
    case "search":
      return "explore";
    case "notifications":
      return "notifications";
    case "chat-list":
    case "chat-room":
      return "chat";
    case "profile":
    case "follow-list":
    case "settings":
      return "profile";
    default:
      return null;
  }
}

/** Halaman status, profil & daftar pengikut wajib noindex (blueprint §8).
 *  Panel admin, chat pribadi, dan halaman batalkan-penghapusan juga noindex. */
function applyRobots(route: Route) {
  const noindex =
    route.name === "post" ||
    route.name === "profile" ||
    route.name === "follow-list" ||
    route.name === "admin" ||
    route.name === "chat-list" ||
    route.name === "chat-room" ||
    route.name === "cancel-deletion";
  let meta = document.querySelector('meta[name="robots"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "robots");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", noindex ? "noindex" : "index, follow");
}

export function Router() {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname));

  useEffect(() => {
    const onPop = () => setRoute(parsePath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    applyRobots(route);
    window.scrollTo(0, 0);
  }, [route]);

  const nav = routeToNav(route);

  switch (route.name) {
    case "home":
      return (
        <Layout active={nav}>
          <Home />
        </Layout>
      );
    case "explore":
      return (
        <Layout active={nav}>
          <Explore />
        </Layout>
      );
    case "search":
      return (
        <Layout active={nav}>
          <Search />
        </Layout>
      );
    case "notifications":
      return (
        <Layout active={nav}>
          <Notifications />
        </Layout>
      );
    case "chat-list":
      return (
        <Layout active={nav}>
          <ChatList />
        </Layout>
      );
    case "chat-room":
      return (
        <Layout active={nav}>
          <ChatRoom id={route.id} />
        </Layout>
      );
    case "profile":
      return (
        <Layout active={nav}>
          <Profile username={route.username} />
        </Layout>
      );
    case "follow-list":
      return (
        <Layout active={nav}>
          <FollowList username={route.username} kind={route.kind} />
        </Layout>
      );
    case "post":
      return (
        <Layout active={nav}>
          <PostDetail id={route.id} />
        </Layout>
      );
    case "login":
      return (
        <Layout active={nav}>
          <Login />
        </Layout>
      );
    case "cancel-deletion":
      return (
        <Layout active={nav}>
          <CancelDeletion />
        </Layout>
      );
    case "register":
      return (
        <Layout active={nav}>
          <Register />
        </Layout>
      );
    case "verify":
      return (
        <Layout active={nav}>
          <Verify />
        </Layout>
      );
    case "forgot":
      return (
        <Layout active={nav}>
          <ForgotPassword />
        </Layout>
      );
    case "reset":
      return (
        <Layout active={nav}>
          <ResetPassword />
        </Layout>
      );
    case "complete-profile":
      return (
        <Layout active={nav}>
          <CompleteProfile />
        </Layout>
      );
    case "settings":
      return (
        <Layout active={nav}>
          <Settings />
        </Layout>
      );
    case "legal":
      return (
        <Layout active={nav}>
          {route.page === "syarat" ? (
            <TermsPage />
          ) : route.page === "privasi" ? (
            <PrivacyPage />
          ) : route.page === "aturan-komunitas" ? (
            <CommunityRulesPage />
          ) : route.page === "bantuan" ? (
            <HelpPage />
          ) : (
            <ContactPage />
          )}
        </Layout>
      );
    case "admin":
      return (
        <Layout active={nav}>
          <Admin />
        </Layout>
      );
    default:
      return (
        <Layout active={nav}>
          <Placeholder title="Halaman tidak ditemukan" note="Periksa lagi alamatnya, atau kembali ke Beranda." />
        </Layout>
      );
  }
}
