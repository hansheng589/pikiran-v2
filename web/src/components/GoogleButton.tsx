// Tombol "Lanjutkan dengan Google" (Google Identity Services).
// Pola diadaptasi dari v1 (AuthModal): muat script gsi/client sekali,
// initialize + renderButton bila googleClientId tersedia. Callback
// mengembalikan ID token (credential); halaman pemanggil yang menukarnya
// ke /api/auth/google dan menangani needsProfile.

import { useEffect, useRef, useState } from "react";
import { useTheme } from "../theme";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (opts: {
            client_id: string;
            callback: (res: { credential: string }) => void;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme: "outline" | "filled_blue" | "filled_black";
              size: "large" | "medium";
              width: number;
              text: "signin_with" | "signup_with" | "continue_with";
            },
          ) => void;
        };
      };
    };
  }
}

let gsiScriptPromise: Promise<void> | null = null;

function loadGsiScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gsiScriptPromise) {
    gsiScriptPromise = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gsiScriptPromise = null;
        reject(new Error("Gagal memuat Google Sign-In."));
      };
      document.head.appendChild(s);
    });
  }
  return gsiScriptPromise;
}

export function GoogleButton({
  clientId,
  text = "signin_with",
  onCredential,
  onError,
}: {
  clientId: string | null;
  text?: "signin_with" | "signup_with" | "continue_with";
  onCredential: (credential: string) => void;
  onError: (message: string) => void;
}) {
  const btnRef = useRef<HTMLDivElement>(null);
  const [scriptFailed, setScriptFailed] = useState(false);
  const { resolved } = useTheme();

  useEffect(() => {
    if (!clientId) return;
    let alive = true;
    loadGsiScript()
      .then(() => {
        if (!alive || !window.google?.accounts?.id || !btnRef.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (res) => onCredential(res.credential),
        });
        btnRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(btnRef.current, {
          theme: resolved === "dark" ? "filled_black" : "outline",
          size: "large",
          width: 320,
          text,
        });
      })
      .catch(() => {
        if (alive) {
          setScriptFailed(true);
          onError("Tidak dapat memuat tombol Google. Periksa koneksi, lalu coba lagi.");
        }
      });
    return () => {
      alive = false;
    };
    // onCredential/onError stabil dari pemanggil (useCallback) — render
    // ulang hanya saat clientId / tema / teks berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, resolved, text]);

  if (!clientId) return null;
  if (scriptFailed) {
    return (
      <p className="muted small" role="alert">
        Tombol Google tidak dapat dimuat saat ini. Silakan pakai email dan kata sandi di bawah.
      </p>
    );
  }
  return <div className="google-btn-wrap" ref={btnRef} aria-label="Tombol Lanjutkan dengan Google" />;
}
