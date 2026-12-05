// Toast ringan — Pikiran v2 (tahap 2/3).
// `toast.success()` / `toast.error()` bisa dipanggil dari mana saja;
// <ToastHost /> dipasang sekali di Layout dan menampilkan antrean toast.

import { useEffect, useState } from "react";

export type ToastKind = "success" | "error";

interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

let nextId = 1;

const EVENT = "pikiran-toast";

export const toast = {
  success(message: string) {
    window.dispatchEvent(new CustomEvent<ToastItem>(EVENT, { detail: { id: nextId++, message, kind: "success" } }));
  },
  error(message: string) {
    window.dispatchEvent(new CustomEvent<ToastItem>(EVENT, { detail: { id: nextId++, message, kind: "error" } }));
  },
};

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onToast = (e: Event) => {
      const item = (e as CustomEvent<ToastItem>).detail;
      setItems((prev) => [...prev.slice(-2), item]);
      window.setTimeout(() => {
        setItems((prev) => prev.filter((t) => t.id !== item.id));
      }, 4500);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);

  if (items.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
          <span aria-hidden="true">{t.kind === "error" ? "!" : "✓"}</span>
          {t.message}
        </div>
      ))}
    </div>
  );
}
