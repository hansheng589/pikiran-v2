// Infinite scroll via IntersectionObserver — Pikiran v2 (tahap 4).
// Sentinel di ujung daftar; saat terlihat (dengan margin 600px),
// panggil onReachEnd. Induk mematikan `enabled` saat sedang memuat
// atau kursor habis, jadi tidak ada pemanggilan ganda.

import { useEffect, useRef } from "react";

export function useInfiniteScroll(onReachEnd: () => void, enabled: boolean) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const cbRef = useRef(onReachEnd);
  cbRef.current = onReachEnd;

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !enabled) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) cbRef.current();
      },
      { rootMargin: "600px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [enabled]);

  return sentinelRef;
}
