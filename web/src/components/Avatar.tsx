// Avatar — Pikiran v2 (tahap 2).
// Foto profil dari GET /api/avatars/:key; bila belum ada foto, tampilkan
// lingkaran inisial nama dengan warna netral hangat.

import { avatarUrl } from "../api";

export type AvatarSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<AvatarSize, string> = {
  sm: "avatar-sm",
  md: "avatar-md",
  lg: "avatar-lg",
};

export function Avatar({
  avatarKey,
  name,
  size = "md",
  className = "",
}: {
  avatarKey: string | null | undefined;
  name: string;
  size?: AvatarSize;
  className?: string;
}) {
  const url = avatarUrl(avatarKey);
  const initial = (name.trim().charAt(0) || "?").toUpperCase();
  const cls = `avatar ${SIZE_CLASS[size]}${className ? ` ${className}` : ""}`;
  if (url) {
    return <img className={cls} src={url} alt={`Foto profil ${name}`} loading="lazy" />;
  }
  return (
    <span className={`${cls} avatar-initial`} aria-hidden="true">
      {initial}
    </span>
  );
}
