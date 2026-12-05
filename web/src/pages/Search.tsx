// Cari pengguna — Pikiran v2 (tahap 4).
// Input dengan debounce ~300ms, hasil GET /api/search/users?q=
// (nama / @username). Skeleton saat mencari, empty state ramah bila
// tidak ada yang cocok.

import { useEffect, useState } from "react";
import { api } from "../api";
import type { PublicUser } from "../api";
import { ApiError } from "../api";
import { UserRow } from "../components/UserRow";

export function Search() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PublicUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const q = query.trim();
    if (q.length === 0) {
      setResults([]);
      setSearched(false);
      setSearching(false);
      setError("");
      return;
    }
    let alive = true;
    setSearching(true);
    setError("");
    const timer = window.setTimeout(() => {
      api.search
        .users(q)
        .then((r) => {
          if (!alive) return;
          setResults(r.users);
          setSearched(true);
        })
        .catch((err) => {
          if (!alive) return;
          setError(err instanceof ApiError ? err.message : "Pencarian tidak bisa dilakukan.");
          setResults([]);
          setSearched(true);
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="page">
      <h1 className="page-title">Cari pengguna</h1>
      <label className="field">
        <span className="field-label sr-only">Cari berdasarkan nama atau username</span>
        <input
          type="search"
          className="field-input search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari nama atau @username…"
          autoComplete="off"
          autoFocus
        />
      </label>

      {!searched && !searching && query.trim().length === 0 ? (
        <div className="card empty-state">
          <p className="empty-emoji" aria-hidden="true">
            ✦
          </p>
          <p className="muted">Ketik nama atau @username seseorang untuk menemukannya.</p>
        </div>
      ) : null}

      {searching ? (
        <ul className="user-list card" aria-label="Mencari pengguna">
          {[0, 1, 2].map((i) => (
            <li key={i} className="user-row user-row-skeleton" aria-hidden="true">
              <span className="skeleton skeleton-avatar-sm" />
              <span className="user-row-text">
                <span className="skeleton skeleton-line short" />
                <span className="skeleton skeleton-line medium" />
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {!searching && searched ? (
        results.length === 0 ? (
          <div className="card empty-state">
            <p className="empty-emoji" aria-hidden="true">
              ✦
            </p>
            <h2>Tidak ada pengguna yang cocok</h2>
            <p className="muted">
              {error || `Tidak ada yang bernama “${query.trim()}” di Pikiran. Coba kata lain, ya.`}
            </p>
          </div>
        ) : (
          <ul className="user-list card">
            {results.map((u) => (
              <UserRow key={u.id} user={u} />
            ))}
          </ul>
        )
      ) : null}

      {error && !searching && searched && results.length > 0 ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
