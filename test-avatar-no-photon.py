#!/usr/bin/env python3
"""Uji target alur avatar v2 pasca-hapus Photon (2026-12-05).

Server kini TIDAK me-resize (validasi saja): magic bytes + tipe + ukuran.
Klien (canvas) yang me-resize — diuji di sini lewat file yang sudah
berukuran avatar (seperti hasil resize klien).

Jalankan dengan wrangler dev lokal aktif di :8790 (DEV_SHOW_CODE=1).
"""
import json
import struct
import urllib.error
import urllib.request
import zlib

BASE = "http://localhost:8790"
passed = failed = 0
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


def req(method, path, body=None, headers=None, raw=None):
    r = urllib.request.Request(BASE + path, data=raw if raw is not None else
                               (json.dumps(body).encode() if body is not None else None),
                               method=method)
    if body is not None:
        r.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.getcode(), resp.read(), resp.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def make_png(w=8, h=8, r=255, g=0, b=0):
    def chunk(t, data):
        c = struct.pack(">I", len(data)) + t + data
        return c + struct.pack(">I", zlib.crc32(t + data) & 0xFFFFFFFF)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    raw = b"".join(b"\x00" + bytes([r, g, b]) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def make_webp_minimal():
    # RIFF....WEBP + VP8L 1x1 (hanya magic bytes + header valid;
    # server tidak men-decode, jadi ini cukup untuk uji validasi).
    vp8l = bytes([0x2F, 0x00, 0x00, 0x00, 0x00])
    chunk = b"VP8L" + struct.pack("<I", len(vp8l)) + vp8l
    body = b"WEBP" + chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


def upload(cookie, data, filename):
    boundary = "----testboundary1234"
    body = (f"--{boundary}\r\nContent-Disposition: form-data; "
            f"name=\"avatar\"; filename=\"{filename}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + data + f"\r\n--{boundary}--\r\n".encode()
    sc, raw, _ = req("POST", "/api/me/avatar", raw=body,
                     headers={"Cookie": cookie, "Content-Type": f"multipart/form-data; boundary={boundary}"})
    return sc, json.loads(raw or b"{}")


# --- daftar + verifikasi pengguna uji ---
sc, raw, _ = req("POST", "/api/auth/register", body={
    "displayName": "Avatar Uji", "username": "avtest1",
    "email": "avtest1@example.test", "password": "kata-sandi-uji-1",
    "acceptTerms": True})
check("register", sc == 201, f"{sc} {raw[:200]}")
reg = json.loads(raw)
sc, raw, hdrs = req("POST", "/api/auth/verify",
                    body={"pendingId": reg["pendingId"], "code": reg["code"]})
check("verify", sc == 200, f"{sc} {raw[:200]}")
cookie = hdrs.get("Set-Cookie", "").split(";")[0]
check("cookie sesi didapat", bool(cookie))

# 1. Upload PNG kecil -> 200, key .png, GET kembali 200 + isi sama
png = make_png()
sc, r = upload(cookie, png, "a.png")
check("upload PNG 8x8 -> 200", sc == 200, f"{sc} {r}")
key1 = r.get("avatarKey", "")
check("avatarKey berakhiran .png", key1.endswith(".png"), key1)
sc, raw, h = req("GET", f"/api/avatars/{key1}")
check("GET avatar PNG -> 200 + isi sama + content-type image/png",
      sc == 200 and raw == png and "image/png" in h.get("Content-Type", ""), f"{sc} {h.get('Content-Type')}")

# 2. Upload WebP (seperti hasil resize klien) -> 200, key .webp
webp = make_webp_minimal()
sc, r = upload(cookie, webp, "avatar.webp")
check("upload WebP -> 200", sc == 200, f"{sc} {r}")
key2 = r.get("avatarKey", "")
check("avatarKey berakhiran .webp", key2.endswith(".webp"), key2)
sc, raw, h = req("GET", f"/api/avatars/{key2}")
check("GET avatar WebP -> 200 + content-type image/webp",
      sc == 200 and "image/webp" in h.get("Content-Type", ""), f"{sc} {h.get('Content-Type')}")

# 3. Ganti avatar -> foto lama terhapus dari R2 (GET key lama -> 404)
sc, raw, _ = req("GET", f"/api/avatars/{key1}")
check("avatar lama terhapus setelah ganti (GET -> 404)", sc == 404, f"{sc}")

# 4. File bukan gambar -> 400
sc, r = upload(cookie, b"ini bukan gambar sama sekali", "a.png")
check("file teks -> 400", sc == 400, f"{sc} {r}")

# 5. GIF (gambar tapi tipe tidak diizinkan) -> 400
gif = b"GIF89a" + b"\x00" * 20
sc, r = upload(cookie, gif, "a.gif")
check("GIF -> 400", sc == 400, f"{sc} {r}")

# 6. File valid tapi > 512 KB -> 400
big = make_png() + b"\x00" * (600 * 1024)
sc, r = upload(cookie, big, "besar.png")
check("PNG 600 KB -> 400", sc == 400, f"{sc} {r}")

# 7. File kosong -> 400
sc, r = upload(cookie, b"", "kosong.png")
check("file kosong -> 400", sc == 400, f"{sc} {r}")

# 8. Tanpa sesi -> 401
sc, r = upload("", png, "a.png")
check("upload tanpa login -> 401", sc == 401, f"{sc} {r}")

print(f"\nHASIL: {passed} lolos, {failed} gagal")
if failures:
    print("Gagal:", failures)
    raise SystemExit(1)
