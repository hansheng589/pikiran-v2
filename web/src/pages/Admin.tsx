// Panel admin — Pikiran v2 (tahap 8).
// Rute /admin. Guard: hanya role admin (dari /api/auth/me via useAuth).
// Bukan admin → halaman "Hanya admin", TANPA memanggil endpoint admin.
// Dua tab: Laporan (antrean moderasi) dan Anggota (daftar pengguna).
// Semua aksi destruktif memakai ConfirmDialog + toast sukses/gagal.
// CATATAN: bentuk item laporan/anggota mengikuti kata-kata kontrak tahap 8
// (pelapor, reason, konteks target, resetLink); bila nama field backend
// berbeda, sesuaikan tipe AdminReport/AdminUser di api.ts saja.

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, reportReasonLabel, timeAgo } from "../api";
import type { AdminReport, AdminUser } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { toast } from "../components/Toast";

type ReportFilter = "" | "open" | "resolved" | "dismissed";

const REPORT_FILTERS: { value: ReportFilter; label: string }[] = [
  { value: "", label: "Semua" },
  { value: "open", label: "Dibuka" },
  { value: "resolved", label: "Diselesaikan" },
  { value: "dismissed", label: "Ditolak" },
];

const REPORT_STATUS_LABEL: Record<string, string> = {
  open: "Dibuka",
  resolved: "Diselesaikan",
  dismissed: "Ditolak",
};

/** Krisis selalu di atas, lalu terbaru dulu (jaring pengaman di sisi
 *  klien — server juga memprioritaskan krisis per kontrak tahap 8). */
function sortReports(items: AdminReport[]): AdminReport[] {
  return [...items].sort((a, b) => {
    const aCrisis = a.reason === "krisis" ? 1 : 0;
    const bCrisis = b.reason === "krisis" ? 1 : 0;
    if (bCrisis !== aCrisis) return bCrisis - aCrisis;
    return b.createdAt - a.createdAt;
  });
}

/** Tautan ke konten yang dilaporkan, bila bisa ditentukan. Komentar butuh
 *  targetPostId dari backend; bila tidak ada, tampilkan kutipan saja. */
function reportTargetLink(report: AdminReport): { href: string; label: string } | null {
  if (report.targetType === "post") return { href: `/status/${report.targetId}`, label: "Lihat status" };
  if (report.targetType === "comment" && report.targetPostId) {
    return { href: `/status/${report.targetPostId}`, label: "Lihat status" };
  }
  if (report.targetType === "user" && report.targetUsername) {
    return { href: `/@${report.targetUsername}`, label: "Lihat profil" };
  }
  return null;
}

/** Id pengguna yang bisa ditangguhkan dari sebuah laporan: penulis konten
 *  yang dilaporkan, atau pengguna itu sendiri bila targetnya pengguna. */
function reportSubjectUserId(report: AdminReport): string | null {
  if (report.targetType === "user") return report.targetId;
  return report.targetAuthor?.id ?? null;
}

export function Admin() {
  const { member, loading } = useAuth();
  const [tab, setTab] = useState<"reports" | "users">("reports");

  if (loading) {
    return (
      <div className="page">
        <div className="card skeleton-card" aria-label="Memuat panel admin">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      </div>
    );
  }

  if (!member) {
    return (
      <div className="page">
        <section className="card empty-state" aria-label="Harus masuk dulu">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <h1>Panel admin</h1>
          <p className="muted">Masuk dulu untuk membuka panel admin.</p>
          <button type="button" className="btn btn-primary" onClick={() => navigate("/masuk")}>
            Masuk
          </button>
        </section>
      </div>
    );
  }

  // Guard: bukan admin → halaman "Hanya admin", endpoint admin TIDAK
  // dipanggil (komponen tab di bawah hanya dirender bila admin).
  if (member.role !== "admin") {
    return (
      <div className="page">
        <section className="card empty-state" aria-label="Hanya admin">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <h1>Hanya admin</h1>
          <p className="muted">
            Halaman ini hanya bisa dibuka admin Pikiran. Kalau kamu merasa ini keliru, hubungi admin.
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
      <h1 className="page-title">Panel admin</h1>
      <p className="muted">Antrean laporan dan anggota Pikiran.</p>
      <div className="tabs" role="tablist" aria-label="Panel admin">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "reports"}
          className={`tab${tab === "reports" ? " tab-active" : ""}`}
          onClick={() => setTab("reports")}
        >
          Laporan
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "users"}
          className={`tab${tab === "users" ? " tab-active" : ""}`}
          onClick={() => setTab("users")}
        >
          Anggota
        </button>
      </div>
      {tab === "reports" ? <ReportsTab adminId={member.id} /> : <UsersTab adminId={member.id} />}
    </div>
  );
}

// --- Tab Laporan -----------------------------------------------------------

type ReportConfirm =
  | { kind: "delete-post"; report: AdminReport }
  | { kind: "delete-comment"; report: AdminReport }
  | { kind: "suspend"; report: AdminReport; subjectId: string; subjectName: string };

function ReportsTab({ adminId }: { adminId: string }) {
  const [filter, setFilter] = useState<ReportFilter>("");
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<ReportConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async (status: ReportFilter, cursor?: string | null) => {
    const r = await api.admin.listReports(status, cursor ?? undefined);
    return r;
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await load(filter);
      setReports(sortReports(r.reports));
      setNextCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Laporan tidak bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [filter, load]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    load(filter)
      .then((r) => {
        if (!alive) return;
        setReports(sortReports(r.reports));
        setNextCursor(r.nextCursor);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : "Laporan tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [filter, load]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await load(filter, nextCursor);
      setReports((prev) => sortReports([...prev, ...r.reports]));
      setNextCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Laporan tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleResolve(report: AdminReport, action: "resolved" | "dismissed") {
    setBusyId(`${report.id}:${action}`);
    try {
      await api.admin.resolveReport(report.id, { action });
      toast.success(action === "resolved" ? "Laporan diselesaikan." : "Laporan ditolak.");
      await refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Laporan tidak bisa diproses. Coba lagi nanti.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirm() {
    if (!confirming) return;
    setConfirmBusy(true);
    try {
      if (confirming.kind === "delete-post") {
        await api.admin.deletePost(confirming.report.targetId);
        toast.success("Status sudah dihapus.");
      } else if (confirming.kind === "delete-comment") {
        await api.admin.deleteComment(confirming.report.targetId);
        toast.success("Komentar sudah dihapus.");
      } else {
        await api.admin.suspendUser(confirming.subjectId);
        toast.success(`${confirming.subjectName} ditangguhkan.`);
      }
      await refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Tindakan tidak bisa dilakukan. Coba lagi nanti.");
    } finally {
      setConfirmBusy(false);
      setConfirming(null);
    }
  }

  return (
    <section aria-label="Antrean laporan">
      <div className="chip-row" role="group" aria-label="Saring laporan">
        {REPORT_FILTERS.map((f) => (
          <button
            key={f.value || "all"}
            type="button"
            className={`chip chip-selectable${filter === f.value ? " chip-selected" : ""}`}
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="card skeleton-card" aria-label="Memuat laporan">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      ) : error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : reports.length === 0 ? (
        <div className="card empty-state">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <p>
            <strong>Tidak ada laporan.</strong>
          </p>
          <p className="muted small">Antrean masih kosong untuk saringan ini.</p>
        </div>
      ) : (
        <ul className="report-list">
          {reports.map((report) => {
            const isCrisis = report.reason === "krisis";
            const link = reportTargetLink(report);
            const subjectId = reportSubjectUserId(report);
            const subjectName =
              report.targetType === "user"
                ? (report.targetContent ?? report.targetUsername ?? "pengguna ini")
                : (report.targetAuthor?.displayName ?? "penulis konten");
            const isOpen = report.status === "open";
            return (
              <li key={report.id} className={`card report-item${isCrisis ? " report-item-crisis" : ""}`}>
                <div className="report-badges">
                  {isCrisis ? <span className="badge badge-crisis">Prioritas: krisis</span> : null}
                  <span className="badge">{reportReasonLabel(report.reason)}</span>
                  <span className="badge badge-status">{REPORT_STATUS_LABEL[report.status] ?? report.status}</span>
                </div>
                <p className="report-meta muted small">
                  Dilaporkan oleh{" "}
                  {report.reporter ? (
                    <strong>
                      {report.reporter.displayName} (@{report.reporter.username})
                    </strong>
                  ) : (
                    "sistem"
                  )}{" "}
                  · {timeAgo(report.createdAt)}
                </p>
                {report.targetContent ? (
                  <blockquote className="report-context">“{report.targetContent}”</blockquote>
                ) : (
                  <p className="report-context muted small">
                    {report.targetType === "post"
                      ? "Status yang dilaporkan."
                      : report.targetType === "comment"
                        ? "Komentar yang dilaporkan."
                        : "Pengguna yang dilaporkan."}
                  </p>
                )}
                {report.note ? <p className="report-note-text small">Catatan pelapor: {report.note}</p> : null}
                {link ? (
                  <button type="button" className="link-btn small" onClick={() => navigate(link.href)}>
                    {link.label}
                  </button>
                ) : null}
                {isOpen ? (
                  <div className="report-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-compact"
                      disabled={busyId === `${report.id}:resolved`}
                      onClick={() => void handleResolve(report, "resolved")}
                    >
                      {busyId === `${report.id}:resolved` ? "Menyimpan…" : "Selesaikan"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      disabled={busyId === `${report.id}:dismissed`}
                      onClick={() => void handleResolve(report, "dismissed")}
                    >
                      {busyId === `${report.id}:dismissed` ? "Menyimpan…" : "Tolak"}
                    </button>
                    {report.targetType === "post" ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        onClick={() => setConfirming({ kind: "delete-post", report })}
                      >
                        Hapus konten
                      </button>
                    ) : null}
                    {report.targetType === "comment" ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        onClick={() => setConfirming({ kind: "delete-comment", report })}
                      >
                        Hapus konten
                      </button>
                    ) : null}
                    {subjectId && subjectId !== adminId ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-compact"
                        onClick={() =>
                          setConfirming({ kind: "suspend", report, subjectId, subjectName })
                        }
                      >
                        Tangguhkan pengguna
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor && !loading ? (
        <button
          type="button"
          className="btn btn-secondary btn-block load-more"
          onClick={() => void loadMore()}
          disabled={loadingMore}
        >
          {loadingMore ? "Memuat…" : "Muat lagi"}
        </button>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={
            confirming.kind === "delete-post"
              ? "Hapus status ini?"
              : confirming.kind === "delete-comment"
                ? "Hapus komentar ini?"
                : "Tangguhkan pengguna ini?"
          }
          body={
            confirming.kind === "delete-post"
              ? "Status yang dilaporkan akan dihapus dan tidak bisa dikembalikan."
              : confirming.kind === "delete-comment"
                ? "Komentar yang dilaporkan akan dihapus dan tidak bisa dikembalikan."
                : `${confirming.subjectName} tidak bisa masuk, menulis status, atau berkomentar sampai diaktifkan lagi.`
          }
          confirmLabel={
            confirming.kind === "suspend" ? "Tangguhkan" : "Hapus konten"
          }
          busyLabel={confirming.kind === "suspend" ? "Menangguhkan…" : "Menghapus…"}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void handleConfirm()}
          busy={confirmBusy}
        />
      ) : null}
    </section>
  );
}

// --- Tab Anggota -----------------------------------------------------------

type UserConfirm =
  | { kind: "suspend"; user: AdminUser }
  | { kind: "unsuspend"; user: AdminUser }
  | { kind: "delete"; user: AdminUser };

function UsersTab({ adminId }: { adminId: string }) {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<UserConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  /** Tautan reset per anggota (ditampilkan setelah dibuat, bisa disalin). */
  const [resetLinks, setResetLinks] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api.admin.listUsers(search === "" ? undefined : search);
      setUsers(r.users);
      setNextCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Anggota tidak bisa dimuat.");
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api.admin
      .listUsers(search === "" ? undefined : search)
      .then((r) => {
        if (!alive) return;
        setUsers(r.users);
        setNextCursor(r.nextCursor);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : "Anggota tidak bisa dimuat.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [search]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await api.admin.listUsers(search === "" ? undefined : search, nextCursor);
      setUsers((prev) => [...prev, ...r.users]);
      setNextCursor(r.nextCursor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Anggota tidak bisa dimuat.");
    } finally {
      setLoadingMore(false);
    }
  }

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    setSearch(searchInput.trim());
  }

  async function handleConfirm() {
    if (!confirming) return;
    setConfirmBusy(true);
    try {
      if (confirming.kind === "suspend") {
        await api.admin.suspendUser(confirming.user.id);
        toast.success(`${confirming.user.displayName} ditangguhkan.`);
      } else if (confirming.kind === "unsuspend") {
        await api.admin.unsuspendUser(confirming.user.id);
        toast.success(`${confirming.user.displayName} diaktifkan lagi.`);
      } else {
        await api.admin.deleteUser(confirming.user.id);
        toast.success(`${confirming.user.displayName} sudah dihapus beserta semua kontennya.`);
      }
      await refresh();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Tindakan tidak bisa dilakukan. Coba lagi nanti.");
    } finally {
      setConfirmBusy(false);
      setConfirming(null);
    }
  }

  async function handleResetPassword(user: AdminUser) {
    setBusyId(`reset:${user.id}`);
    try {
      const r = await api.admin.resetPassword(user.id);
      // resetLink dari server berupa path relatif — jadikan URL lengkap
      // supaya bisa dibagikan langsung ke anggota.
      const full = r.resetLink.startsWith("http") ? r.resetLink : `${window.location.origin}${r.resetLink}`;
      setResetLinks((prev) => ({ ...prev, [user.id]: full }));
      toast.success(`Tautan reset untuk ${user.displayName} sudah dibuat.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error(`${user.displayName} masuk dengan Google — tidak ada kata sandi untuk direset.`);
      } else {
        toast.error(err instanceof ApiError ? err.message : "Tautan reset tidak bisa dibuat. Coba lagi nanti.");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleCopy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Tautan reset disalin.");
    } catch {
      toast.error("Tautan tidak bisa disalin otomatis — salin manual dari kolom di atas.");
    }
  }

  return (
    <section aria-label="Daftar anggota">
      <form onSubmit={submitSearch} className="admin-search-row">
        <label className="field admin-search-field">
          <span className="field-label sr-only">Cari anggota</span>
          <input
            className="field-input"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Cari nama, username, atau email…"
            aria-label="Cari anggota"
          />
        </label>
        <button type="submit" className="btn btn-secondary">
          Cari
        </button>
      </form>

      {loading ? (
        <div className="card skeleton-card" aria-label="Memuat anggota">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-line" />
          <div className="skeleton skeleton-line medium" />
        </div>
      ) : error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : users.length === 0 ? (
        <div className="card empty-state">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <p>
            <strong>Tidak ada anggota.</strong>
          </p>
          <p className="muted small">Coba kata kunci lain, atau kosongkan pencarian.</p>
        </div>
      ) : (
        <ul className="admin-user-list">
          {users.map((user) => {
            const isSelf = user.id === adminId;
            const suspended = user.status === "suspended";
            const resetLink = resetLinks[user.id];
            return (
              <li key={user.id} className="card admin-user-row">
                <div className="admin-user-main">
                  <p className="admin-user-name">
                    <strong>{user.displayName}</strong>{" "}
                    <span className="muted small">@{user.username}</span>
                  </p>
                  <p className="muted small admin-user-email">{user.email}</p>
                  <p className="admin-user-meta muted small">
                    Bergabung {timeAgo(user.createdAt)}
                    {user.role === "admin" ? <span className="badge badge-admin">Admin</span> : null}
                    {suspended ? <span className="badge badge-suspended">Ditangguhkan</span> : null}
                  </p>
                </div>
                {isSelf ? (
                  <p className="muted small">Ini akunmu.</p>
                ) : (
                  <div className="admin-user-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      onClick={() =>
                        setConfirming(
                          suspended
                            ? { kind: "unsuspend", user }
                            : { kind: "suspend", user },
                        )
                      }
                    >
                      {suspended ? "Aktifkan lagi" : "Tangguhkan"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      disabled={busyId === `reset:${user.id}`}
                      onClick={() => void handleResetPassword(user)}
                    >
                      {busyId === `reset:${user.id}` ? "Membuat…" : "Reset kata sandi"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-compact"
                      onClick={() => setConfirming({ kind: "delete", user })}
                    >
                      Hapus pengguna
                    </button>
                  </div>
                )}
                {resetLink ? (
                  <div className="reset-link-box">
                    <label className="field">
                      <span className="field-label">Tautan reset (berlaku 15 menit)</span>
                      <input className="field-input reset-link-text" type="text" readOnly value={resetLink} />
                    </label>
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      onClick={() => void handleCopy(resetLink)}
                    >
                      Salin
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor && !loading ? (
        <button
          type="button"
          className="btn btn-secondary btn-block load-more"
          onClick={() => void loadMore()}
          disabled={loadingMore}
        >
          {loadingMore ? "Memuat…" : "Muat lagi"}
        </button>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={
            confirming.kind === "suspend"
              ? "Tangguhkan pengguna ini?"
              : confirming.kind === "unsuspend"
                ? "Aktifkan lagi pengguna ini?"
                : "Hapus pengguna ini?"
          }
          body={
            confirming.kind === "suspend"
              ? `${confirming.user.displayName} (@${confirming.user.username}) tidak bisa masuk, menulis status, atau berkomentar sampai diaktifkan lagi.`
              : confirming.kind === "unsuspend"
                ? `${confirming.user.displayName} (@${confirming.user.username}) bisa masuk dan beraktivitas lagi.`
                : `Akun ${confirming.user.displayName} (@${confirming.user.username}) beserta SEMUA status, komentar, dan reaksinya akan dihapus permanen. Tindakan ini tidak bisa dibatalkan.`
          }
          confirmLabel={
            confirming.kind === "suspend"
              ? "Tangguhkan"
              : confirming.kind === "unsuspend"
                ? "Aktifkan lagi"
                : "Hapus pengguna"
          }
          busyLabel={
            confirming.kind === "suspend"
              ? "Menangguhkan…"
              : confirming.kind === "unsuspend"
                ? "Mengaktifkan…"
                : "Menghapus…"
          }
          onCancel={() => setConfirming(null)}
          onConfirm={() => void handleConfirm()}
          busy={confirmBusy}
        />
      ) : null}
    </section>
  );
}
