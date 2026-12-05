# Pikiran v2 — Deploy Preview

- **URL preview:** https://pikiran-v2.pages.dev
- **Proyek Cloudflare Pages:** `pikiran-v2` (git-connected ke repo ini, branch `main`)
- **D1 preview:** `pikiran-v2-preview-db` (`6120b9bd-0354-4e09-8b35-5a6813f143b3`) — migrasi 0001–0005 diterapkan
- **R2 preview:** `pikiran-v2-preview-avatars`
- **Build:** `npm --prefix api install && cd web && npm ci && npm run build && npx esbuild ../api/src/pages-entry.ts --bundle --minify --format=esm --outfile=dist/_worker.js`, output `web/dist`, `NODE_VERSION=22`
- **Email:** mode `deferred` (pendaftaran manual menunggu Workers Paid + domain pengirim); Google login jalur utama
- **Pengamanan admin (2026-12-05):** `DELETE /api/me` mengembalikan 403 untuk role `admin`; tombol "Hapus akun" disembunyikan di Settings untuk admin

## Cutover produksi (BELUM dilakukan)

Saat preview lolos tes browser, deploy ke `pikiran.pages.dev` (proyek Pages
`pikiran`) + migrasi akun live per `MIGRATION.md`. Sebelum itu, `wrangler.toml`
di repo ini HARUS diganti ke binding produksi (D1 `pikiran-v2-db` baru +
R2 `pikiran-avatars`), karena file ini sekarang menunjuk ke resource preview.
JANGAN deploy produksi dengan binding preview.
