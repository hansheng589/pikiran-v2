// Avatar lawan bicara DM — Pikiran v2 (tahap 8b).
// Kontrak DM mengembalikan `avatarUrl` (URL foto siap pakai), bukan
// `avatarKey` seperti PublicUser — karena itu komponen Avatar biasa
// (yang membangun /api/avatars/:key) tidak bisa dipakai di sini.
// Bila belum ada foto, tampilkan lingkaran inisial nama (gaya yang sama).

export function DmAvatar({
  avatarUrl,
  name,
  size = "md",
}: {
  /** URL foto profil siap pakai dari kontrak DM (null bila belum ada). */
  avatarUrl: string | null | undefined;
  name: string;
  size?: "sm" | "md" | "lg";
}) {
  const sizeClass = size === "sm" ? "avatar-sm" : size === "lg" ? "avatar-lg" : "avatar-md";
  const cls = `avatar ${sizeClass}`;
  const initial = (name.trim().charAt(0) || "?").toUpperCase();
  if (avatarUrl) {
    return <img className={cls} src={avatarUrl} alt={`Foto profil ${name}`} loading="lazy" />;
  }
  return (
    <span className={`${cls} avatar-initial`} aria-hidden="true">
      {initial}
    </span>
  );
}
