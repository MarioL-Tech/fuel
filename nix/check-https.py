"""Guest-only HTTPS acceptance checks. No request or response logging."""

import base64
import http.client
import json
import os
import re
import runpy
import ssl
import sys
from contextlib import closing
from pathlib import Path


origin = "https://fuel.test:8443"


def encode(value):
    return json.dumps(value, ensure_ascii=False).encode("utf-8")


def check_shell(request, root):
    worker = (root / "static/sw.js").read_text()
    version = re.search(r"^const CACHE_NAME = '(fuel-v[0-9]+)';", worker)[1]
    paths = re.findall(r"'(/[^']+)'", worker.split("const APP_SHELL = [", 1)[1].split("];", 1)[0])
    assert {"/nutrition-overlay.html", "/manifest.webmanifest", "/static/workspace.css"} <= set(paths)
    for path in ["/sw.js", *paths]:
        body, headers = request(path, 200)
        assert headers.get_all("X-Fuel-Shell") == [version], path
        local = path if path.startswith("/static/") or path == "/nutrition-overlay.html" else "/static" + path
        assert body == (root / local[1:]).read_bytes(), path
        if path == "/nutrition-overlay.html":
            with closing(http.client.HTTPConnection("127.0.0.1", 8123, timeout=5)) as backend:
                backend.request("GET", path)
                direct = backend.getresponse()
                assert direct.status == 200 and direct.read() == body
                for key in ("Content-Security-Policy", "Permissions-Policy"):
                    assert direct.getheader(key) and headers.get_all(key) == [direct.getheader(key)]
    print("HTTPS: exact installed worker and", len(paths), "shell files, version and dashboard policies")


def check_uploads(request, auth, generation):
    date, note = "2026-03-26", "Äpfel · 水 · 🍐"
    edit = encode({"generation": generation, "noteEdit": {"date": date, "expected": None, "value": note}})
    assert len(edit) > len(edit.decode())
    for supplied in (None, "https://fuel.test", "https://other.test:8443"):
        headers = {**auth, "X-Forwarded-Proto": "https", "X-Forwarded-Host": "fuel.test:8443"}
        if supplied:
            headers["Origin"] = supplied
        raw, _ = request("/api/data", 403, edit, headers)
        assert json.loads(raw) == {"error": "invalid host or origin"}
    headers = {"Origin": origin, "Cookie": auth["Cookie"]}
    raw, _ = request("/api/data", 403, edit, headers)
    assert json.loads(raw) == {"error": "invalid CSRF token"}
    assert not json.loads(request("/api/data", 200, headers=auth)[0])["days"]
    print("HTTPS: missing and wrong Origin and missing CSRF refused without a write")

    auth = {**auth, "Origin": origin}
    saved = json.loads(request("/api/data", 200, edit, auth)[0])
    assert saved["days"][date]["note"] == note
    print("HTTPS: non-ASCII note stored without truncation")
    assert json.loads(request("/api/vision", 200, headers=auth)[0]) == {"model": None}
    # JPEG-shaped filler, not a decodable photo. With vision disabled,
    # Fuel still requires a complete JSON object before refusing analysis.
    image = base64.b64encode(b"\xff\xd8\xff" + bytes(674_995) + b"\xff\xd9").decode("ascii")
    payload = encode(dict(model="fixture", task="plate", language="de", confirmed=True,
                          generation=generation, image=image))
    assert len(image) == 900_000
    limit = payload[:-1].ljust(999_999) + b"}"
    for chunked in (False, True):
        for data in (payload, limit):
            raw, _ = request("/api/vision", 403, data, auth, chunked=chunked)
            assert json.loads(raw) == {"error": "photo analysis disabled"}
        raw, _ = request("/api/vision", 400, limit[:-1], auth, chunked=chunked)
        assert json.loads(raw) == {"error": "invalid JSON"}
        print("HTTPS:", "chunked" if chunked else "fixed-length",
              "large uploads parsed through byte 1000000; missing final brace refused")
    # Expect a rejection before sending any bytes for a known oversized
    # body. With chunked encoding the proxy must count bytes as they arrive.
    request("/api/vision", 413, b"", {**auth, "Expect": "100-continue", "Content-Length": "1000001"},
            edge=True)
    request("/api/vision", 413, limit + b" ", auth, chunked=True, edge=True)
    print("HTTPS: proxy rejected both declared and chunked 1000001-byte uploads")
    diary, meta = request("/api/data", 200, headers=auth)
    assert meta.get_all("X-Fuel-Generation") == [generation] and json.loads(diary) == saved


def main():
    if (not __debug__ or __file__ != "/etc/fuel-https-test.py" or os.listdir("/sys/class/net") != ["lo"]
            or "fuel.https_guest=1" not in Path("/proc/cmdline").read_text().split()):
        raise SystemExit("only for the isolated Fuel HTTPS guest")
    package = Path(sys.argv[1])
    context = ssl.create_default_context(cafile="/run/fuel-edge/cert.pem")

    def request(path, status, body=None, headers=None, *, source="127.0.0.1", chunked=False, edge=False):
        with closing(http.client.HTTPSConnection("fuel.test", 8443, timeout=10, context=context,
                                                source_address=(source, 0))) as conn:
            fields = dict(headers or {})
            if body is not None:
                fields["Content-Type"] = "application/json"
            if chunked:
                fields["Transfer-Encoding"] = "chunked"
                body = [body[i:i+8192] for i in range(0, len(body), 8192)]
            conn.request("GET" if body is None else "POST", path, body, fields, encode_chunked=chunked)
            response = conn.getresponse()
            assert response.status == status, (path, response.status, status)
            if not edge:
                for key, value in (("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer"),
                                   ("X-Frame-Options", "DENY"), ("X-Content-Type-Options", "nosniff")):
                    assert response.headers.get_all(key) == [value], (path, key)
            return response.read(), response.headers

    # This route is public on Fuel: refusals must happen upstream.
    request("/", 403, headers={"Host": "fuel.test"}, edge=True)
    request("/", 403, headers={"Host": "other.test:8443"}, edge=True)
    request("/", 403, source="127.0.0.2", edge=True)
    print("HTTPS: upstream refused wrong host, missing port and excluded client")
    check_shell(request, package / "share/fuel")
    assert not Path("/var/lib/fuel/auth").exists()
    provision = runpy.run_path("/etc/fuel-boot-test.py")["provision"]
    password = provision(package / "bin/fuel")
    request("/api/data", 401)
    raw, meta = request("/api/auth/login", 200, encode({"password": password}), {"Origin": origin})
    cookie, = meta.get_all("Set-Cookie")
    session, *attributes = cookie.split("; ")
    assert set(attributes) == {"Path=/", "HttpOnly", "SameSite=Strict", "Secure"}
    auth = {"Cookie": session, "X-CSRF-Token": json.loads(raw)["csrf_token"]}
    diary, meta = request("/api/data", 200, headers=auth)
    assert not json.loads(diary)["days"]
    generation, = meta.get_all("X-Fuel-Generation")
    start, _ = request("/api/diary/sync", 200, b'{"start":true}', {**auth, "Origin": origin})
    assert json.loads(start) == {"generation": generation}
    print("HTTPS: authenticated session, secure cookie attributes and matching diary generation")
    check_uploads(request, auth, generation)
    request("/api/auth/logout", 200, b"{}", {**auth, "Origin": origin})
    request("/api/data", 401, headers=auth)
    print("HTTPS: exact diary retained and signed-out session refused")


if __name__ == "__main__":
    main()
