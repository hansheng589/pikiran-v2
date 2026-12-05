# Pikiran v2 — Deploy Preview

- **URL preview:** https://pikiran-v2.pages.dev
- **Proyek Cloudflare Pages:** `pikiran-v2` (git-connected ke repo ini, branch `main`)
- **D1 preview:** `pikiran-v2-preview-db` (`6120b9bd-0354-4e09-8b35-5a6813f143b3`) — migrasi 0001–0005 diterapkan
- **R2 preview:** `pikiran-v2-preview-avatars`
- **Build:** `npm --prefix api install && cd web && npm ci && npm run build && npx esbuild ../api/src/pages-entry.ts --bundle --minify --format=esm --outfile=dist/_worker.js`, output `web/dist`, `NODE_VERSION=22`
- **Email:** mode `deferred` (pendaftaran manual menunggu Workers Paid + domain pengirim); Google login jalur utama
- **Pengamanan admin (2026-12-05):** `DELETE /api/me` mengembalikan 403 untuk role `admin`; tombol "Hapus akun" disembunyikan di Settings untuk admin

## Cutover produksi — SELESAI 2026-12-05

Deploy ke `pikiran.pages.dev` (proyek Pages `pikiran`) selesai 2026-12-05:
koneksi git proyek `pikiran` dipindah ke repo ini (branch `main`),
binding D1 diganti ke `pikiran-v2-db` (baru, `197220d1-…`), R2 tetap
`pikiran-avatars`, migrasi 0001–0005 diterapkan + data v1 dimigrasikan
(2 pengguna, 2 postingan, 2 komentar, 2 reaksi, 1 follow — backup SQL v1
di `backup-v1-2026-12-05.sql`). `wrangler.toml` kini menunjuk resource
produksi. Preview (`pikiran-v2.pages.dev`) tetap hidup sebagai cadangan
rollback — Hendra minta preview DIHAPUS setelah produksi terverifikasi
stabil (keputusan waktu penghapusan di parent).
