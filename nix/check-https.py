"""Guest-only HTTPS checks. No logging of URLs, headers or bodies."""

import base64
import hashlib
import http.client
import json
import os
import re
import runpy
import secrets
import ssl
import sys
import time
from contextlib import closing, nullcontext
from functools import partial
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
    return saved


def session_cookie(meta, max_age=None):
    cookie, = meta.get_all("Set-Cookie")
    session, *attributes = cookie.split("; ")
    expected = ["Path=/", "HttpOnly", "SameSite=Strict", "Secure"]
    if max_age is not None:
        expected.append(f"Max-Age={max_age}")
    assert sorted(attributes) == sorted(expected)
    if max_age == 0:
        assert session == "fuel_session="
    else:
        assert re.fullmatch(r"fuel_session=[A-Za-z0-9_-]+", session)
    return session


def login(request, password, remember=False):
    body = {"password": password}
    if remember:
        body["remember"] = True
    raw, meta = request("/api/auth/login", 200, encode(body), {"Origin": origin})
    session = session_cookie(meta, 30 * 24 * 60 * 60 if remember else None)
    return {"Cookie": session, "X-CSRF-Token": json.loads(raw)["csrf_token"]}


def interrupted_upload(connect, route, auth, wire, chunked):
    # The guest proxy records only status, selected upstream and byte count
    # for sync requests. Wait for a terminal record, not a quiet interval.
    log = Path("/run/fuel-edge/delivery")
    before = log.read_text().splitlines()
    assert before[0].startswith("200 127.0.0.1:8123 ")  # successful start-only check
    headers = {"Host": "fuel.test:8443", "Accept-Encoding": "identity",
               "Content-Type": "application/json", **auth}
    # The entire JSON object is readable. Only HTTP framing is incomplete.
    assert len(wire) == 65536 and wire.endswith(b" ")
    if chunked:
        headers["Transfer-Encoding"] = "chunked"
        # Eight complete 8 KiB chunks, no terminating zero chunk.
        body = b"".join(b"2000\r\n" + wire[i:i+8192] + b"\r\n" for i in range(0, len(wire), 8192))
    else:
        headers["Content-Length"] = str(len(wire))
        body = wire[:-1]
    with closing(connect()) as upload:
        upload.request("POST", route, body, headers)
    for _ in range(50):
        after = log.read_text().splitlines()
        if after != before:
            break
        time.sleep(0.05)
    assert after[:-1] == before
    status, upstream, size = after[-1].split()
    assert status == "400" and upstream == "-"
    # All fields are ASCII and explicit, including Host and Accept-Encoding.
    head = len(f"POST {route} HTTP/1.1\r\n\r\n") + sum(len(k) + len(v) + 4 for k, v in headers.items())
    assert int(size) == head + (65600 if chunked else 65535)


def check_retry(request, connect, first, second, generation, saved, local_state):
    date, sync = "2026-03-27", "/api/diary/sync"
    op = dict(generation=generation, id=secrets.token_hex(16), date=date, field="water", expected=None, value=125)
    wire = encode(op).ljust(65536)
    receipts = {"generation": generation}
    path = Path("/var/lib/fuel/fuel.db")
    assert date not in saved["days"] and local_state(path) == [saved["days"], receipts]
    assert first["Cookie"] != second["Cookie"] and first["X-CSRF-Token"] != second["X-CSRF-Token"]
    first = {**first, "Origin": origin}
    second = {**second, "Origin": origin}

    def denied(route, auth=None, body=None):
        raw, meta = request(route, 401, body, auth)
        assert json.loads(raw) == {"error": "authentication required"}
        assert "X-Fuel-Generation" not in meta and "Set-Cookie" not in meta

    def logout(auth):
        raw, meta = request("/api/auth/logout", 200, b"{}", auth)
        assert json.loads(raw) == {"authenticated": False}
        session_cookie(meta, 0)
        denied("/api/auth/session", auth)
        denied("/api/data", auth)

    # Alternate sessions on one client TLS connection. Do not silently
    # reconnect: otherwise a pass wouldn't exercise connection reuse.
    for auth, other in ((first, second), (second, first)):
        raw, _ = request("/api/auth/session", 200, headers={"Cookie": auth["Cookie"]})
        assert json.loads(raw) == {"authenticated": True, "csrf_token": auth["X-CSRF-Token"]}
        mixed = {**auth, "X-CSRF-Token": other["X-CSRF-Token"]}
        assert json.loads(request(sync, 403, wire, mixed)[0]) == {"error": "invalid CSRF token"}
    denied("/api/data")
    assert local_state(path) == [saved["days"], receipts]
    print("HTTPS: distinct session and remembered cookies; crossed CSRF refused without a receipt")

    for chunked in (False, True):
        interrupted_upload(connect, sync, first, wire, chunked)
        assert local_state(path) == [saved["days"], receipts]
        assert json.loads(request("/api/data", 200, headers=first)[0]) == saved
        print("HTTPS:", "chunked" if chunked else "fixed-length",
              "interrupted before forwarding; diary and receipts unchanged")

    # Leave the first reply entirely unread. Observe the commit independently
    # before disconnecting, not by assuming that send completion means saved.
    with closing(connect()) as upload:
        upload.request("POST", sync, wire, {**first, "Content-Type": "application/json"})
        for _ in range(50):
            days, log = local_state(path)
            if op["id"] in log:
                break
            time.sleep(0.05)
        receipts[op["id"]] = hashlib.sha256(json.dumps(op, sort_keys=True).encode()).hexdigest()
        assert log == receipts and days == {**saved["days"], date: {"meals": [], "water": 125}}
    print("HTTPS: unread reply; SQLite independently confirmed 125 ml and the original receipt")

    logout(first)
    denied(sync, first, wire)
    start, _ = request(sync, 200, encode({"start": True}), second)
    assert json.loads(start) == {"generation": generation}
    newer = dict(op, id=secrets.token_hex(16), value=25)
    assert newer["id"] != op["id"]
    days[date]["water"] = 150
    current = dict(saved, updated=date, days=days)
    raw, _ = request(sync, 200, encode(newer), second)
    assert json.loads(raw) == {"id": newer["id"], "data": current}
    receipts[newer["id"]] = hashlib.sha256(json.dumps(newer, sort_keys=True).encode()).hexdigest()
    assert local_state(path) == [days, receipts]
    raw, _ = request(sync, 200, wire, second, chunked=True)
    assert json.loads(raw) == {"id": op["id"], "data": current}
    raw, _ = request(sync, 409, encode(dict(op, value=126)), second)
    assert json.loads(raw) == {"error": "operation unavailable"}
    assert json.loads(request("/api/data", 200, headers=second)[0]) == current
    assert local_state(path) == [days, receipts]
    logout(second)
    print("HTTPS: original edit replayed after logout; newer edit kept, 150 ml and two exact receipts")


def main():
    if (not __debug__ or __file__ != "/etc/fuel-https-test.py" or os.listdir("/sys/class/net") != ["lo"]
            or "fuel.https_guest=1" not in Path("/proc/cmdline").read_text().split()):
        raise SystemExit("only for the isolated Fuel HTTPS guest")
    package = Path(sys.argv[1])
    context = ssl.create_default_context(cafile="/run/fuel-edge/cert.pem")

    def connect(source="127.0.0.1"):
        return http.client.HTTPSConnection("fuel.test", 8443, timeout=10, context=context,
                                           source_address=(source, 0))

    def request(path, status, body=None, headers=None, *, source="127.0.0.1", chunked=False, edge=False,
                connection=None):
        with nullcontext(connection) if connection is not None else closing(connect(source)) as conn:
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
    boot = runpy.run_path("/etc/fuel-boot-test.py")
    password = boot["provision"](package / "bin/fuel")
    request("/api/data", 401)
    auth = login(request, password)
    diary, meta = request("/api/data", 200, headers=auth)
    assert not json.loads(diary)["days"]
    generation, = meta.get_all("X-Fuel-Generation")
    start, _ = request("/api/diary/sync", 200, b'{"start":true}', {**auth, "Origin": origin})
    assert json.loads(start) == {"generation": generation}
    print("HTTPS: authenticated session, secure cookie attributes and matching diary generation")
    saved = check_uploads(request, auth, generation)
    remembered = login(request, password, remember=True)
    with closing(connect()) as connection:
        connection.connect()
        original = connection.sock
        check_retry(partial(request, connection=connection), connect, auth, remembered,
                    generation, saved, boot["local_state"])
        assert original is not None and connection.sock is original
    print("HTTPS: same client TLS connection throughout session checks; both logouts verified")


if __name__ == "__main__":
    main()
