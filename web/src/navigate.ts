// Navigasi History API — dipakai router, Layout, dan halaman auth.
// Memicu event popstate agar Router membaca rute baru.

export function navigate(path: string, state?: unknown) {
  window.history.pushState(state ?? null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
