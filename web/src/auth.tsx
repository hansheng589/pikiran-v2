// State auth — Pikiran v2 (tahap 1).
// Provider dipasang di main.tsx; member diambil dari GET /api/auth/me
// (cookie httpOnly). Setelah login/register/verify/complete-profile
// berhasil, halaman memanggil setMember() lalu mengarahkan ke beranda.

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "./api";
import type { Member } from "./api";
import { navigate } from "./navigate";

interface AuthContextValue {
  member: Member | null;
  loading: boolean;
  /** Ambil ulang /api/auth/me (mis. setelah login di tab lain). */
  refresh: () => Promise<void>;
  setMember: (m: Member | null) => void;
  /** Logout lalu kembali ke beranda sebagai tamu. */
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  member: null,
  loading: true,
  refresh: () => Promise.resolve(),
  setMember: () => undefined,
  logout: () => Promise.resolve(),
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [member, setMember] = useState<Member | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const r = await api.auth.me();
      setMember(r.member);
    } catch {
      setMember(null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      await refresh();
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      // Sesi sudah tidak valid — tetap anggap keluar.
    }
    setMember(null);
    navigate("/");
  }, []);

  return (
    <AuthContext.Provider value={{ member, loading, refresh, setMember, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
