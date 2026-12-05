// Tombol Ikuti/Mengikuti — Pikiran v2 (tahap 4).
// Toggle langsung via API (tanpa persetujuan, blueprint §3.5).
// Perubahan optimistis: label + jumlah pengikut langsung berubah, lalu
// dikoreksi dengan angka server; bila gagal, dikembalikan + toast.
// Tidak tampil untuk profil sendiri (atau bila belum masuk — klik
// mengarah ke halaman masuk).

import { useEffect, useState } from "react";
import { api } from "../api";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { navigate } from "../navigate";
import { toast } from "./Toast";

export function FollowButton({
  userId,
  initialFollowing,
  followerCount,
  onFollowChange,
}: {
  userId: string;
  /** Keadaan awal dari server (PublicUser.following). Bila tidak ada,
   *  diasumsikan belum mengikuti. */
  initialFollowing?: boolean;
  /** Jumlah pengikut saat ini — dipakai untuk update optimistis. */
  followerCount?: number;
  /** Dipanggil tiap perubahan (optimistis, lalu angka server, lalu
   *  rollback bila gagal). */
  onFollowChange?: (following: boolean, followerCount: number) => void;
}) {
  const { member } = useAuth();
  const [following, setFollowing] = useState<boolean>(initialFollowing ?? false);
  const [busy, setBusy] = useState(false);

  // Sinkronkan bila induk memuat ulang data pengguna (mis. ganti profil).
  useEffect(() => {
    if (initialFollowing !== undefined) setFollowing(initialFollowing);
  }, [initialFollowing]);

  const isSelf = !!member && member.id === userId;
  if (isSelf) return null;

  async function toggle() {
    if (busy) return;
    if (!member) {
      navigate("/masuk");
      return;
    }
    const next = !following;
    const prev = following;
    const baseCount = followerCount ?? 0;
    const optimisticCount = baseCount + (next ? 1 : -1);
    setFollowing(next);
    setBusy(true);
    if (onFollowChange) onFollowChange(next, optimisticCount);
    try {
      const r = next ? await api.users.follow(userId) : await api.users.unfollow(userId);
      setFollowing(r.following);
      if (onFollowChange) onFollowChange(r.following, r.followerCount);
    } catch (err) {
      setFollowing(prev);
      if (onFollowChange) onFollowChange(prev, baseCount);
      toast.error(err instanceof ApiError ? err.message : "Tidak bisa mengubah ikuti. Coba lagi nanti.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`btn follow-btn${following ? " btn-secondary follow-btn-following" : " btn-primary"}`}
      aria-pressed={following}
      aria-busy={busy}
      disabled={busy}
      onClick={() => void toggle()}
    >
      {busy ? "Menyimpan…" : following ? "Mengikuti" : "Ikuti"}
    </button>
  );
}
