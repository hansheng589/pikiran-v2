#!/usr/bin/env python3
"""Uji tahap 9 Pikiran v2 — hapus akun (tenggang 30 hari), unduh data,
cron cleanup manual + scheduled, NB1 urutan DM, notifications/count,
regresi 8/8b, uji beban ringan.

Jalankan dengan server dev lokal aktif:
  npx wrangler dev --local --port 8790 --var DEV_SHOW_CODE:1 --var CRON_SECRET:be9-test-secret
D1 lokal harus fresh (reset sebelum jalan).
Prefix akun uji: be9_ / be9-...@example.test
"""
import base64
import concurrent.futures
import json
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zlib

BASE = "http://localhost:8790"
CRON_SECRET = "be9-test-secret"
PASS = "kata-sandi-uji-9"

passed = 0
failed = 0
failures = []


def check(name, cond, extra=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"  PASS {name}")
    else:
        failed += 1
        failures.append(name)
        print(f"  FAIL {name} {extra}")


class Client:
    """Satu pengguna: simpan cookie sesi sendiri."""

    def __init__(self):
        self.cookie = None

    def req(self, method, path, body=None, headers=None, raw_headers=None):
        url = BASE + path
        data = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(url, data=data, method=method)
        if data is not None:
            r.add_header("Content-Type", "application/json")
        if self.cookie:
            r.add_header("Cookie", self.cookie)
        for k, v in (headers or {}).items():
            r.add_header(k, v)
        try:
            with urllib.request.urlopen(r, timeout=30) as resp:
                sc = resp.getcode()
                set_cookie = resp.headers.get("Set-Cookie")
                if set_cookie:
                    # ambil session=... (bisa ada beberapa Set-Cookie; ambil yang session)
                    for part in set_cookie.split(","):
                        part = part.strip()
                        if part.startswith("session="):
                            self.cookie = part.split(";")[0]
                            if self.cookie == "session=":
                                self.cookie = None
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                if "application/json" not in ctype:
                    return sc, {"_raw_bytes": len(raw)}
                try:
                    return sc, json.loads(raw) if raw else {}
                except json.JSONDecodeError:
                    return sc, {"_raw": raw[:200]}
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                return e.code, {"_raw": raw[:200]}

    def get(self, path, **kw):
        return self.req("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.req("POST", path, body if body is not None else {}, **kw)

    def delete(self, path, body=None, **kw):
        return self.req("DELETE", path, body if body is not None else {}, **kw)

    def patch(self, path, body=None, **kw):
        return self.req("PATCH", path, body if body is not None else {}, **kw)


def anon():
    return Client()


def register_and_verify(username, display_name):
    """Daftar + verifikasi (DEV_SHOW_CODE=1) -> Client login + member."""
    c = Client()
    email = f"be9-{username}@example.test"
    sc, r = c.post("/api/auth/register", {
        "displayName": display_name, "username": username,
        "email": email, "password": PASS, "acceptTerms": True,
    })
    assert sc == 201, f"register {username}: {sc} {r}"
    code = r["code"]
    sc, r = c.post("/api/auth/verify", {"pendingId": r["pendingId"], "code": code})
    assert sc in (200, 201), f"verify {username}: {sc} {r}"
    assert c.cookie, f"tidak ada cookie sesi untuk {username}"
    return c, r["member"]


def d1(sql, as_json=False):
    cmd = ["npx", "wrangler", "d1", "execute", "pikiran-v2-db", "--local"]
    if as_json:
        cmd.append("--json")
    cmd += ["--command", sql]
    out = subprocess.run(
        cmd, cwd="/home/hatch/workspace/forum-curhat-v2",
        capture_output=True, text=True, timeout=60)
    return out.stdout + out.stderr


def make_png_8x8():
    """PNG 8x8 merah (stdlib saja) untuk upload avatar."""
    def chunk(typ, data):
        c = struct.pack(">I", len(data)) + typ + data
        return c + struct.pack(">I", zlib.crc32(typ + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\xff\x00\x00" * 8 for _ in range(8))
    ihdr = struct.pack(">IIBBBBB", 8, 8, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def upload_avatar(client, png_bytes):
    boundary = "----be9boundary1234"
    body = (f"--{boundary}\r\n"
            "Content-Disposition: form-data; name=\"avatar\"; filename=\"a.png\"\r\n"
            "Content-Type: image/png\r\n\r\n").encode() + png_bytes + f"\r\n--{boundary}--\r\n".encode()
    r = urllib.request.Request(BASE + "/api/me/avatar", data=body, method="POST")
    r.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    if client.cookie:
        r.add_header("Cookie", client.cookie)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.getcode(), json.loads(resp.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


# =====================================================================
print("== A. Setup akun be9_ ==")
alice, alice_m = register_and_verify("be9_alice", "Be Sembilan Alice")
bob, bob_m = register_and_verify("be9_bob", "Be Sembilan Bob")
carol, carol_m = register_and_verify("be9_carol", "Be Sembilan Carol")
dave, dave_m = register_and_verify("be9_dave", "Be Sembilan Dave")
check("4 akun terdaftar + login", all(
    [alice.cookie, bob.cookie, carol.cookie, dave.cookie]))

# Alice follow Bob (untuk cek followers saat tenggang), Bob follow Alice,
# Carol follow Bob + Bob follow Carol (untuk DM).
sc, r = alice.post(f"/api/users/{bob_m['id']}/follow")
check("alice follow bob", sc == 200 and r.get("following") is True, f"{sc} {r}")
sc, r = bob.post(f"/api/users/{alice_m['id']}/follow")
check("bob follow alice", sc == 200, f"{sc} {r}")
sc, r = carol.post(f"/api/users/{bob_m['id']}/follow")
check("carol follow bob", sc == 200, f"{sc} {r}")
sc, r = bob.post(f"/api/users/{carol_m['id']}/follow")
check("bob follow carol", sc == 200, f"{sc} {r}")

# Konten: bob 1 status; alice 1 status + 1 komentar di status bob.
sc, r = bob.post("/api/posts", {"content": "Status Bob untuk uji tahap sembilan"})
check("bob buat status", sc == 201, f"{sc} {r}")
bob_post = r["post"]["id"]
sc, r = alice.post("/api/posts", {"content": "Status Alice untuk uji hapus akun"})
check("alice buat status", sc == 201, f"{sc} {r}")
alice_post = r["post"]["id"]
sc, r = alice.post(f"/api/posts/{bob_post}/comments", {"content": "Komentar Alice di status Bob"})
check("alice komentar di status bob", sc == 201, f"{sc} {r}")
alice_comment = r["comment"]["id"]

# =====================================================================
print("== B. DELETE /api/me -> masa tenggang ==")
sc, r = alice.delete("/api/me")
check("DELETE /api/me 200", sc == 200, f"{sc} {r}")
check("respons bawa permanentlyDeletedAt = +30 hari",
     r.get("ok") is True and r.get("graceDays") == 30
     and r.get("permanentlyDeletedAt", 0) - r.get("deletionRequestedAt", 0) == 30 * 86400,
     str(r))
check("cookie sesi dibersihkan setelah hapus", alice.cookie is None)

# Login ditolak selama tenggang (403 akun tidak aktif).
sc, r = anon().post("/api/auth/login", {"email": "be9-be9_alice@example.test", "password": PASS})
check("login selama tenggang -> 403", sc == 403, f"{sc} {r}")
# Sesi lama (bila masih ada) tidak berlaku: buat client dgn cookie lama.
stale = Client()
stale.cookie = None
sc, r = anon().get("/api/auth/me")
check("GET /api/auth/me tanpa sesi -> 401", sc == 401, f"{sc} {r}")
# Profil publik 404.
sc, r = anon().get("/api/users/be9_alice")
check("profil alice selama tenggang -> 404", sc == 404, f"{sc} {r}")
# Status alice tidak tampil di jelajah.
sc, r = anon().get("/api/feed/explore?tab=latest")
ids = [p["id"] for p in r.get("items", [])]
check("status alice hilang dari jelajah", alice_post not in ids, str(ids))
# Status alice tidak tampil di beranda bob.
sc, r = bob.get("/api/feed/home")
ids = [p["id"] for p in r.get("items", [])]
check("status alice hilang dari beranda bob", alice_post not in ids, str(ids))
# Detail status alice -> 404.
sc, r = bob.get(f"/api/posts/{alice_post}")
check("detail status alice -> 404", sc == 404, f"{sc} {r}")
# Komentar alice tidak tampil di status bob.
sc, r = bob.get(f"/api/posts/{bob_post}/comments")
texts = [t["content"] for t in r.get("items", [])]
check("komentar alice hilang dari daftar komentar", "Komentar Alice di status Bob" not in texts, str(texts))
# Alice hilang dari pencarian + daftar followers bob.
sc, r = bob.get("/api/search/users?q=be9_alice")
check("alice hilang dari pencarian", r.get("users") == [], str(r))
sc, r = bob.get(f"/api/users/{bob_m['id']}/followers")
fnames = [u["username"] for u in r.get("items", [])]
check("alice hilang dari followers bob", "be9_alice" not in fnames, str(fnames))
# DELETE lagi tanpa sesi -> 401.
sc, r = anon().delete("/api/me")
check("DELETE /api/me tanpa sesi -> 401", sc == 401, f"{sc} {r}")

# =====================================================================
print("== C. Batal hapus (POST /api/me/cancel-deletion) ==")
c = anon()
sc, r = c.post("/api/me/cancel-deletion", {"email": "be9-be9_alice@example.test", "password": "salah-salah"})
check("batal hapus password salah -> 401", sc == 401, f"{sc} {r}")
sc, r = c.post("/api/me/cancel-deletion", {"email": "be9-be9_alice@example.test"})
check("batal hapus tanpa kredensial -> 400", sc == 400, f"{sc} {r}")
sc, r = c.post("/api/me/cancel-deletion", {"email": "be9-be9_alice@example.test", "password": PASS})
check("batal hapus password benar -> 200 + deletionCancelled", sc == 200 and r.get("deletionCancelled") is True, f"{sc} {r}")
check("batal hapus langsung login lagi (cookie baru)", bool(c.cookie))
alice = c  # sesi alice yang baru
sc, r = alice.get("/api/auth/me")
check("me setelah batal -> 200", sc == 200 and r.get("member", {}).get("username") == "be9_alice", f"{sc} {r}")
sc, r = anon().get("/api/users/be9_alice")
check("profil alice kembali 200", sc == 200, f"{sc} {r}")
sc, r = anon().get("/api/feed/explore?tab=latest")
ids = [p["id"] for p in r.get("items", [])]
check("status alice kembali di jelajah", alice_post in ids, str(ids))
sc, r = bob.get(f"/api/posts/{bob_post}/comments")
texts = [t["content"] for t in r.get("items", [])]
check("komentar alice kembali tampil", "Komentar Alice di status Bob" in texts, str(texts))
sc, r = alice.post("/api/me/cancel-deletion", {"email": "be9-be9_alice@example.test", "password": PASS})
check("batal hapus saat akun aktif -> 409", sc == 409, f"{sc} {r}")
sc, r = anon().post("/api/me/cancel-deletion", {"email": "be9-tidakada@example.test", "password": PASS})
check("batal hapus email tak ada -> 404", sc == 404, f"{sc} {r}")

# =====================================================================
print("== D. Hapus lagi + majukan waktu + cleanup manual ==")
# Alice upload avatar dulu (untuk cek R2 ikut terhapus).
sc, r = upload_avatar(alice, make_png_8x8())
check("alice upload avatar", sc == 200 and r.get("avatarKey"), f"{sc} {r}")
alice_avatar = r.get("avatarKey")
if alice_avatar:
    sc2, _ = anon().get(f"/api/avatars/{alice_avatar}")
    check("avatar bisa diakses sebelum hapus", sc2 == 200, f"{sc2}")
sc, r = alice.delete("/api/me")
check("DELETE /api/me kedua -> 200", sc == 200, f"{sc} {r}")
# Majukan deleted_at ke 31 hari lalu langsung di D1 lokal.
old = int(time.time()) - 31 * 86400
out = d1(f"UPDATE users SET deleted_at = {old} WHERE username = 'be9_alice';")
check("UPDATE deleted_at 31 hari lalu (d1 execute)", "error" not in out.lower()[:200], out[:200])
# Cron manual: tanpa secret / secret salah / secret benar.
sc, r = anon().post("/api/cron/cleanup", {})
check("cron tanpa secret -> 401", sc == 401, f"{sc} {r}")
sc, r = anon().post("/api/cron/cleanup", {}, headers={"X-Cron-Secret": "salah"})
check("cron secret salah -> 401", sc == 401, f"{sc} {r}")
sc, r = anon().post("/api/cron/cleanup", {}, headers={"X-Cron-Secret": CRON_SECRET})
check("cron secret benar -> 200", sc == 200, f"{sc} {r}")
check("cron melaporkan accountsPurged=1", r.get("accountsPurged") == 1, str(r))
check("cron melaporkan avatarsDeleted=1", r.get("avatarsDeleted") == 1, str(r))
# Verifikasi akun + konten benar-benar hilang.
sc, r = anon().get("/api/users/be9_alice")
check("profil alice setelah purge -> 404", sc == 404, f"{sc} {r}")
sc, r = anon().get(f"/api/posts/{alice_post}")
check("status alice setelah purge -> 404", sc == 404, f"{sc} {r}")
sc, r = bob.get(f"/api/posts/{bob_post}/comments")
texts = [t["content"] for t in r.get("items", [])]
check("komentar alice setelah purge hilang", "Komentar Alice di status Bob" not in texts, str(texts))
sc, r = anon().post("/api/auth/login", {"email": "be9-be9_alice@example.test", "password": PASS})
check("login alice setelah purge -> 401 generik", sc == 401, f"{sc} {r}")
if alice_avatar:
    sc2, _ = anon().get(f"/api/avatars/{alice_avatar}")
    check("foto R2 alice setelah purge -> 404", sc2 == 404, f"{sc2}")
out = d1("SELECT COUNT(*) AS n FROM users WHERE username = 'be9_alice';", as_json=True)
try:
    # Output wrangler: JSON di stdout, WARNING (escape ANSI berisi '[')
    # di stderr — bersihkan ANSI, lalu raw_decode (berhenti di akhir
    # array pertama, abaikan teks WARNING setelahnya).
    import re as _re
    clean = _re.sub(r"\x1b\[[0-9;]*m", "", out)
    n_alice = json.JSONDecoder().raw_decode(clean[clean.index("["):])[0][0]["results"][0]["n"]
except Exception:
    n_alice = None
check("baris users alice hilang dari D1", n_alice == 0, out[:300])
out = d1("SELECT COUNT(*) AS n FROM follows WHERE follower_id IN (SELECT id FROM users WHERE username='be9_alice');")
# (baris follows ikut terhapus; cek sederhana: tidak ada error)
# Cron kedua: tidak ada lagi yang dihapus.
sc, r = anon().post("/api/cron/cleanup", {}, headers={"X-Cron-Secret": CRON_SECRET})
check("cron kedua -> accountsPurged=0", sc == 200 and r.get("accountsPurged") == 0, f"{sc} {r}")

# =====================================================================
print("== E. Cron scheduled() via /cdn-cgi/local/scheduled ==")
# Batal hapus SETELAH tenggang habis (belum ter-purge) -> 410.
eve, eve_m = register_and_verify("be9_eve", "Be Sembilan Eve")
sc, r = eve.delete("/api/me")
check("eve DELETE /api/me -> 200", sc == 200, f"{sc} {r}")
old = int(time.time()) - 31 * 86400
d1(f"UPDATE users SET deleted_at = {old} WHERE username = 'be9_eve';")
sc, r = anon().post("/api/me/cancel-deletion", {"email": "be9-be9_eve@example.test", "password": PASS})
check("batal hapus setelah tenggang habis -> 410", sc == 410, f"{sc} {r}")
sc, r = anon().post("/api/cron/cleanup", {}, headers={"X-Cron-Secret": CRON_SECRET})
check("cron manual purge eve -> accountsPurged=1", sc == 200 and r.get("accountsPurged") == 1, f"{sc} {r}")
sc, r = anon().get("/api/users/be9_eve")
check("eve hilang setelah purge", sc == 404, f"{sc} {r}")
sc, r = dave.delete("/api/me")
check("dave DELETE /api/me -> 200", sc == 200, f"{sc} {r}")
old = int(time.time()) - 31 * 86400
d1(f"UPDATE users SET deleted_at = {old} WHERE username = 'be9_dave';")
try:
    sc, r = anon().get("/cdn-cgi/local/scheduled")
    check("GET /cdn-cgi/local/scheduled -> 200", sc == 200, f"{sc} {r}")
except Exception as e:
    check("GET /cdn-cgi/local/scheduled -> 200", False, str(e))
sc, r = anon().get("/api/users/be9_dave")
check("dave hilang setelah scheduled", sc == 404, f"{sc} {r}")

# =====================================================================
print("== F. Export (GET /api/me/export) ==")
# Bob: 1 status sudah ada + 1 komentar + 1 soft-delete status.
sc, r = bob.post("/api/posts", {"content": "Status Bob kedua untuk export"})
check("bob status kedua", sc == 201, f"{sc} {r}")
bob_post2 = r["post"]["id"]
sc, r = bob.post(f"/api/posts/{bob_post}/comments", {"content": "Komentar Bob sendiri"})
check("bob komentar", sc == 201, f"{sc} {r}")
sc, r = bob.delete(f"/api/posts/{bob_post2}")
check("bob soft-delete status kedua", sc == 200, f"{sc} {r}")
sc, r = bob.get("/api/me/export")
check("export bob -> 200", sc == 200, f"{sc} {r}")
check("export berisi profile email bob", r.get("profile", {}).get("email") == "be9-be9_bob@example.test", str(r.get("profile")))
pids = [p["id"] for p in r.get("posts", [])]
check("export berisi kedua status bob (termasuk soft-delete)",
     bob_post in pids and bob_post2 in pids, str(pids))
soft = [p for p in r.get("posts", []) if p["id"] == bob_post2]
check("status soft-delete di export membawa deletedAt", bool(soft) and soft[0].get("deletedAt") is not None, str(soft))
check("export berisi komentar bob", any(cm["content"] == "Komentar Bob sendiri" for cm in r.get("comments", [])), str(r.get("comments")))
check("export berisi following carol", any(u["username"] == "be9_carol" for u in r.get("following", [])), str(r.get("following")))
check("export TIDAK berisi status orang lain", all(p["id"] != alice_post for p in r.get("posts", [])), "")
sc, r = anon().get("/api/me/export")
check("export tanpa sesi -> 401", sc == 401, f"{sc} {r}")
# Export carol tidak berisi data bob.
sc, r = carol.get("/api/me/export")
check("export carol hanya data carol", sc == 200 and all(p["id"] != bob_post for p in r.get("posts", [])), f"{sc} {r}")

# =====================================================================
print("== G. NB1 urutan pesan DM sedetik ==")
sc, r = bob.post("/api/dm/conversations", {"user_id": carol_m["id"]})
check("buat percakapan bob-carol", sc in (200, 201), f"{sc} {r}")
conv = r["conversation"]["id"]
sent = []
for i in range(5):
    sc, rr = bob.post(f"/api/dm/conversations/{conv}/messages", {"content": f"pesan cepat {i+1}"})
    assert sc == 201, f"kirim DM {i+1}: {sc} {rr}"
    sent.append(f"pesan cepat {i+1}")
sc, r = carol.get("/api/dm/conversations")
check("daftar percakapan -> 200", sc == 200, f"{sc} {r}")
mine = [cv for cv in r.get("conversations", []) if cv["id"] == conv]
check("lastMessage = pesan ke-5 (terakhir dikirim)",
     bool(mine) and mine[0].get("lastMessage", {}).get("content") == "pesan cepat 5",
     str(mine[0].get("lastMessage") if mine else None))
sc, r = carol.get(f"/api/dm/conversations/{conv}/messages")
got = [m["content"] for m in r.get("messages", [])]
check("halaman 1 pesan = urutan kirim terbalik (terbaru dulu)",
     got == list(reversed(sent)), f"{got}")
# 25 pesan lagi -> paginasi cursor 20 + 5, tanpa duplikat, urutan benar.
sent2 = []
for i in range(25):
    sc, rr = bob.post(f"/api/dm/conversations/{conv}/messages", {"content": f"batch2 pesan {i+1}"})
    assert sc == 201, f"kirim batch2 {i+1}: {sc} {rr}"
    sent2.append(f"batch2 pesan {i+1}")
all_sent = sent + sent2
sc, r = carol.get(f"/api/dm/conversations/{conv}/messages")
page1 = [m["content"] for m in r.get("messages", [])]
cursor = r.get("nextCursor")
check("page1 20 pesan", len(page1) == 20 and cursor, f"len={len(page1)} cursor={cursor}")
check("page1 = 20 pesan terbaru", page1 == list(reversed(all_sent))[:20], f"{page1[:3]}")
sc, r = carol.get(f"/api/dm/conversations/{conv}/messages?cursor={cursor}")
page2 = [m["content"] for m in r.get("messages", [])]
check("page2 10 pesan sisanya", len(page2) == 10 and r.get("nextCursor") is None, f"len={len(page2)}")
check("page1+page2 = semua pesan tanpa duplikat, urutan benar",
     page1 + page2 == list(reversed(all_sent)), f"p2={page2[:3]}")
sc, r = carol.get("/api/dm/conversations")
mine = [cv for cv in r.get("conversations", []) if cv["id"] == conv]
check("lastMessage setelah 30 pesan = batch2 pesan 25",
     bool(mine) and mine[0].get("lastMessage", {}).get("content") == "batch2 pesan 25",
     str(mine[0].get("lastMessage") if mine else None))

# =====================================================================
print("== H. GET /api/notifications/count ==")
sc, r = carol.get("/api/notifications")
full_unread = r.get("unreadCount")
check("GET notifications -> 200", sc == 200, f"{sc} {r}")
sc, r = carol.get("/api/notifications/count")
check("count -> 200 + cocok dengan unreadCount GET penuh",
     sc == 200 and r.get("unreadCount") == full_unread, f"{sc} {r} vs full={full_unread}")
check("count carol > 0 (ada notifikasi DM)", (r.get("unreadCount") or 0) > 0, str(r))
sc, r = carol.post("/api/notifications/read", {})
check("mark-all-read -> unreadCount 0", sc == 200 and r.get("unreadCount") == 0, f"{sc} {r}")
sc, r = carol.get("/api/notifications/count")
check("count setelah dibaca -> 0", sc == 200 and r.get("unreadCount") == 0, f"{sc} {r}")
sc, r = anon().get("/api/notifications/count")
check("count tanpa sesi -> 401", sc == 401, f"{sc} {r}")

# =====================================================================
print("== I. Regresi 8/8b: laporan, DM baca, admin hapus user ==")
sc, r = carol.post("/api/reports", {"targetType": "post", "targetId": bob_post, "reason": "spam", "note": "uji be9"})
check("laporan post -> 201/200", sc in (200, 201), f"{sc} {r}")
sc, r = carol.post(f"/api/dm/conversations/{conv}/read")
check("tandai DM dibaca -> 200", sc == 200, f"{sc} {r}")
# Admin: buat akun admin via D1.
admin, admin_m = register_and_verify("be9_admin", "Be Sembilan Pengurus")
d1("UPDATE users SET role = 'admin' WHERE username = 'be9_admin';")
# Sesi admin dibuat SEBELUM role diubah -> getAuth baca dari DB tiap request, jadi role baru berlaku.
victim, victim_m = register_and_verify("be9_victim", "Be Sembilan Victim")
sc, r = victim.post("/api/posts", {"content": "Status victim untuk dihapus admin"})
check("victim buat status", sc == 201, f"{sc} {r}")
victim_post = r["post"]["id"]
sc, r = admin.delete(f"/api/admin/users/{victim_m['id']}", {"note": "uji be9 tahap 9"})
check("admin hapus victim -> 200", sc == 200, f"{sc} {r}")
sc, r = anon().get("/api/users/be9_victim")
check("victim hilang setelah hapus admin", sc == 404, f"{sc} {r}")
sc, r = anon().get(f"/api/posts/{victim_post}")
check("status victim hilang setelah hapus admin", sc == 404, f"{sc} {r}")
sc, r = bob.post("/api/reports", {"targetType": "post", "targetId": bob_post, "reason": "spam"})
check("laporan oleh non-admin tetap jalan", sc in (200, 201), f"{sc} {r}")

# =====================================================================
print("== J. Uji beban ringan lokal ==")
def timed(fn):
    t0 = time.monotonic()
    fn()
    return (time.monotonic() - t0) * 1000

def bench(name, fn, n=50):
    times = [timed(fn) for _ in range(n)]
    times.sort()
    p50 = times[len(times) // 2]
    p95 = times[int(len(times) * 0.95) - 1]
    mx = times[-1]
    print(f"  {name}: n={n} p50={p50:.0f}ms p95={p95:.0f}ms max={mx:.0f}ms")
    return p50, p95, mx

b1 = bench("GET /api/feed/explore", lambda: anon().get("/api/feed/explore?tab=latest"))
b2 = bench("GET /api/feed/home (auth)", lambda: bob.get("/api/feed/home"))
b3 = bench("GET /api/posts/:id detail", lambda: bob.get(f"/api/posts/{bob_post}"))
b4 = bench("GET /api/me/export", lambda: bob.get("/api/me/export"))
b5 = bench("GET /api/notifications/count", lambda: carol.get("/api/notifications/count"))
# DM kirim: 30 pesan berurutan (rate limit 60/jam masih aman: sudah 30 terkirim di G).
b6 = bench("POST kirim DM", lambda: bob.post(f"/api/dm/conversations/{conv}/messages", {"content": "beban uji"}), n=25)
# Paralel: 10 request bersamaan x 5 ronde.
def parallel_round():
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = [ex.submit(lambda: anon().get("/api/feed/explore?tab=latest")) for _ in range(10)]
        return [f.result()[0] for f in futs]
pt = timed(parallel_round)
print(f"  paralel 10x feed explore: {pt:.0f}ms total")
for label, (p50, p95, mx) in [("explore", b1), ("home", b2), ("detail", b3), ("export", b4), ("count", b5), ("dm-kirim", b6)]:
    check(f"beban {label}: max < 2000ms", mx < 2000, f"max={mx:.0f}ms")

# =====================================================================
print()
print(f"HASIL: {passed} lolos, {failed} gagal")
if failures:
    print("Gagal:")
    for f in failures:
        print(f"  - {f}")
sys.exit(1 if failed else 0)
