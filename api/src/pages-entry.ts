// Entri untuk Cloudflare Pages (advanced mode, _worker.js).
// Route /api/* dilayani aplikasi Hono; sisanya dilayani aset statis
// (dengan fallback SPA ke /index.html).
// Cron (scheduled) menjalankan pembersihan — lihat cleanup.ts.
import app from "./index";
import { runCleanup } from "./cleanup";
import type { Env } from "./env";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return app.fetch(request, env, ctx);
    }
    let res = await env.ASSETS.fetch(request);
    if (res.status === 404) {
      const indexReq = new Request(new URL("/index.html", request.url), request);
      res = await env.ASSETS.fetch(indexReq);
    }
    return res;
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      runCleanup(env).catch((e) => console.error("cleanup gagal:", e)),
    );
  },
};
