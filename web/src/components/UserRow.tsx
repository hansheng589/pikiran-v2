// Baris pengguna — dipakai daftar pengikut/mengikuti, saran untuk
// diikuti, dan hasil pencarian (tahap 4).
// Avatar + nama + @username (klik ke profil) + bio singkat + FollowButton.

import type { PublicUser } from "../api";
import { navigate } from "../navigate";
import { Avatar } from "./Avatar";
import { FollowButton } from "./FollowButton";

export function UserRow({
  user,
  showBio = true,
  onFollowChange,
}: {
  user: PublicUser;
  showBio?: boolean;
  onFollowChange?: (following: boolean, followerCount: number) => void;
}) {
  return (
    <li className="user-row">
      <button
        type="button"
        className="user-row-main"
        onClick={() => navigate(`/@${user.username}`)}
        aria-label={`Lihat profil ${user.displayName}`}
      >
        <Avatar avatarKey={user.avatarKey} name={user.displayName} size="md" />
        <span className="user-row-text">
          <span className="user-row-name">{user.displayName}</span>
          <span className="user-row-handle muted small">@{user.username}</span>
          {showBio && user.bio ? <span className="user-row-bio muted small">{user.bio}</span> : null}
        </span>
      </button>
      <FollowButton
        userId={user.id}
        initialFollowing={user.following}
        followerCount={user.followerCount}
        onFollowChange={onFollowChange}
      />
    </li>
  );
}
