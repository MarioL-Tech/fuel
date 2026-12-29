"""Exercise the evaluated NixOS launch commands, not systemd or a real proxy."""

import http.client
import json
import os
from pathlib import Path
import re
import shlex
import signal
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit


def get(port, path, origin):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        conn.request("GET", path, headers={"Host": urlsplit(origin).netloc, "Origin": origin})
        response = conn.getresponse()
        return response.status, response.read()
    finally:
        conn.close()


def check(unit, home, public_origin=None):
    # Keep the module's Fuel environment except the state location and port.
    # Do not supply --db or FUEL_DB_FILE: exercise the installed default path.
    root = home / "private state"
    root.mkdir(mode=0o700)
    env = dict(unit["environment"], HOME=str(home), FUEL_DATA_DIR=str(root), FUEL_PORT="0")
    db = root / "fuel.db"
    with subprocess.Popen(shlex.split(unit["ExecStart"]), env=env, umask=int(unit["UMask"], 8),
                          stdout=subprocess.PIPE, text=True) as server:
        try:
            line = server.stdout.readline().strip()
            match = re.fullmatch(r"Fuel listening on http://127\.0\.0\.1:(\d+) \(database: (.+)\)", line)
            assert match and Path(match[2]) == db, line
            assert stat.S_IMODE(db.stat().st_mode) == 0o600
            port = int(match[1])
            local = f"http://127.0.0.1:{port}"
            origin = public_origin or local
            assert get(port, "/", origin) == (200, dashboard)
            # The correct origin reaches the unprovisioned authentication gate.
            status, body = get(port, "/api/auth/session", origin)
            assert status == 503 and json.loads(body) == {"error": "authentication unavailable"}
            if public_origin:
                assert get(port, "/api/auth/session", local)[0] == 403
            server.send_signal(signal.SIGINT)
            assert server.wait(timeout=5) == 0
        finally:
            if server.poll() is None:
                server.kill()
    print("Packaged service command passed:", public_origin or "loopback")


dashboard = (Path(sys.argv[1]) / "share/fuel/nutrition-overlay.html").read_bytes()
direct, proxied = json.loads(os.environ["units"])
with tempfile.TemporaryDirectory() as home:
    check(direct, Path(home))
with tempfile.TemporaryDirectory() as home:
    check(proxied, Path(home), "https://fuel.example.com:8443")
