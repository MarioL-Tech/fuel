"""Guest-only checks for the default NixOS unit, using a fresh VM diary."""

import http.client
import json
import os
import pty
import secrets
import select
import socket
import sqlite3
import stat
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path


state = Path("/var/lib/fuel")
address = ("127.0.0.1", 8123)
origin = "http://127.0.0.1:8123"


def private(path, directory=False):
    info = path.lstat()
    assert path.owner() == path.group() == "fuel", path
    assert info.st_mode == (stat.S_IFDIR | 0o700 if directory else stat.S_IFREG | 0o600), path


def check_process(package):
    pid = subprocess.check_output(["systemctl", "show", "fuel", "-p", "MainPID", "--value"],
                                  text=True).strip()
    proc = Path("/proc") / pid
    assert proc.owner() == proc.group() == "fuel"
    assert bytes(package / "share/fuel/server.py") in (proc / "cmdline").read_bytes().split(b"\0")
    status = dict(line.split(":", 1) for line in (proc / "status").read_text().splitlines())
    assert status["NoNewPrivs"].strip() == "1"
    assert status["Umask"].strip() == "0077"
    # Inspect the running service's mount namespace, not just unit options.
    for folder in ("tmp", "home"):
        assert not (proc / "root" / folder / "outside-fuel").exists()
    assert os.statvfs(proc / "root/etc").f_flag & os.ST_RDONLY
    assert not os.statvfs(proc / "root" / state.relative_to("/")).f_flag & os.ST_RDONLY
    listener, = subprocess.check_output(["ss", "-Hlnpt", "sport = :8123"], text=True).splitlines()
    assert listener.split()[3] == "127.0.0.1:8123" and f"pid={pid}," in listener
    return pid


def provision(cli):
    # Exercise getpass as the actual service user. No fixture password in
    # the store, command arguments, process environment or test-driver logs.
    password = secrets.token_hex(24)
    master, slave = pty.openpty()
    try:
        with subprocess.Popen([cli, "--set-password"], stdin=slave, stdout=slave, stderr=slave,
                              start_new_session=True, user="fuel", group="fuel", extra_groups=[],
                              env={"HOME": str(state), "FUEL_DATA_DIR": str(state)}) as child:
            try:
                for prompt in (b"New password: ", b"Confirm password: "):
                    output = b""
                    while prompt not in output:
                        if len(output) > 4096 or not select.select([master], [], [], 10)[0]:
                            raise TimeoutError("password prompt unavailable")
                        output += os.read(master, 1024)
                    os.write(master, password.encode() + b"\n")
                assert child.wait(timeout=10) == 0
            finally:
                if child.poll() is None:
                    child.kill()
    finally:
        os.close(slave)
        os.close(master)
    return password


def request(path, status, payload=None, headers=None):
    conn = http.client.HTTPConnection(*address, timeout=5)
    try:
        body = None if payload is None else json.dumps(payload)
        conn.request("GET" if body is None else "POST", "/api/" + path, body,
                     {"Content-Type": "application/json", "Origin": origin, **(headers or {})})
        response = conn.getresponse()
        assert response.status == status, (path, response.status, status)
        return json.loads(response.read()), response.headers
    finally:
        conn.close()


def login(password):
    body, meta = request("auth/login", 200, {"password": password})
    return {"Cookie": meta["Set-Cookie"].split(";", 1)[0]}, body["csrf_token"]


def backup_status(headers, expected):
    for _ in range(100):
        body, meta = request("backups/status", 200, headers=headers)
        if body["state"] != "checking":
            assert body["state"] == expected and body["keep"] == 7
            assert meta.get("X-Fuel-Backup-Checked")
            return body
        time.sleep(0.1)
    raise TimeoutError("scheduled backup check did not finish")


def main():
    if not __debug__ or __file__ != "/etc/fuel-boot-test.py" or os.listdir("/sys/class/net") != ["lo"]:
        raise SystemExit("only for the isolated Fuel test guest")
    package = Path(sys.argv[1])
    cli = package / "bin/fuel"
    for folder in ("/tmp", "/home"):
        (Path(folder) / "outside-fuel").touch(exist_ok=False)
    pid = check_process(package)
    private(state, directory=True)
    private(state / "fuel.db")
    assert not (state / "auth").exists()
    request("data", 503)
    print("Default service: private state, sandbox, loopback and unprovisioned gate passed")

    password = provision(cli)
    private(state / "auth", directory=True)
    private(state / "auth/auth.sqlite3")
    request("data", 401)
    session, csrf = login(password)
    backup_status(session, "waiting")
    data, meta = request("data", 200, headers=session)
    assert data["days"] == {}
    op = dict(generation=meta["X-Fuel-Generation"], id=secrets.token_hex(16),
              date="2026-03-26", field="water", expected=None, value=375)
    request("diary/sync", 403, op, session)
    auth = {**session, "X-CSRF-Token": csrf}
    request("diary/sync", 403, op, {**auth, "Origin": "https://other.invalid"})
    request("diary/sync", 403, op, {**auth, "Host": "other.invalid"})
    assert request("data", 200, headers=session)[0]["days"] == {}
    receipt, _ = request("diary/sync", 200, op, auth)
    days = {op["date"]: {"water": 375, "meals": []}}
    assert receipt["id"] == op["id"] and receipt["data"]["days"] == days
    print("Interactive setup, login, rejected writes and first receipt passed")

    subprocess.run(["systemctl", "restart", "fuel"], check=True, timeout=20)
    for _ in range(100):
        try:
            with socket.create_connection(address, timeout=1):
                break
        except ConnectionRefusedError:
            time.sleep(0.1)
    else:
        raise TimeoutError("Fuel did not resume listening")
    assert check_process(package) != pid
    stored, meta = request("data", 200, headers=session)
    assert meta["X-Fuel-Generation"] == op["generation"] and stored == receipt["data"]
    assert request("diary/sync", 200, op, auth)[0] == receipt
    assert request("data", 200, headers=session)[0]["days"] == days
    print("Restart preserved diary, session and generation; receipt replay did not add water")

    result = backup_status(session, "verified")
    folder = state / "fuel.db.backups"
    snapshot = folder / ("daily-" + result["date"] + ".sqlite3")
    private(folder, directory=True)
    private(snapshot)
    subprocess.run([cli, "--check-backup", snapshot], check=True, user="fuel",
                   group="fuel", extra_groups=[], timeout=10)
    with closing(sqlite3.connect(snapshot.as_uri() + "?mode=ro", uri=True)) as db:
        assert {k: json.loads(v) for k, v in db.execute("SELECT date, value_json FROM days")} == days

    fresh, _ = login(password)
    assert fresh != session
    request("data", 200, headers=fresh)
    replacement = provision(cli)
    request("data", 401, headers=session)
    request("data", 401, headers=fresh)
    current, _ = login(replacement)
    assert request("data", 200, headers=current)[0] == stored
    print("Scheduled snapshot, exact saved day and password-reset revocation passed")


if __name__ == "__main__":
    main()
