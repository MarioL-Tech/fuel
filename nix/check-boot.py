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


def wait_for_replacement(package, previous):
    for _ in range(150):
        # A successful signal request does not mean the old listener is gone.
        if (Path("/proc") / previous).exists():
            time.sleep(0.1)
            continue
        try:
            with socket.create_connection(address, timeout=1):
                pid = check_process(package)
                assert pid != previous
                return pid
        except ConnectionRefusedError:
            time.sleep(0.1)
    raise TimeoutError("Fuel did not resume listening")


def automatic_restarts():
    return int(subprocess.check_output(["systemctl", "show", "fuel", "-p", "NRestarts", "--value"]))


def check_wal_backup(cli, path, days):
    def run(*args):
        subprocess.run([cli, *args], check=True, user="fuel", group="fuel", extra_groups=[], timeout=10)

    run("--db", path, "--backup-now")
    snapshot, = (state / "fuel.db.backups").glob("manual-*.sqlite3")
    private(snapshot)
    restored = state / "restored.db"
    assert not restored.exists()
    run("--db", restored, "--restore-backup", snapshot, "--confirm-restore")
    private(restored)
    with closing(sqlite3.connect(restored.as_uri() + "?mode=ro", uri=True)) as db:
        assert {k: json.loads(v) for k, v in db.execute("SELECT date, value_json FROM days")} == days
        assert not db.execute("SELECT 1 FROM sqlite_schema WHERE name='sync_log'").fetchone()
    print("Live manual snapshot restored 500 ml without local sync receipts")


def crash_with_wal(package, pid, op, auth, revoked):
    path = state / "fuel.db"
    lock = state / "fuel.db.server.lock"
    private(lock)
    inode = lock.stat().st_ino
    restarts = automatic_restarts()
    # Fuel closes SQLite after each request. Pin an older snapshot as the
    # service user so the last writer cannot checkpoint on close. Stop the
    # reader without SQLite cleanup, leaving no connection to aid recovery.
    pin = """
import sqlite3, sys
db = sqlite3.connect(sys.argv[1] + '?mode=ro', uri=True)
db.execute('BEGIN')
assert db.execute('PRAGMA journal_mode').fetchone() == ('wal',)
assert db.execute('SELECT count(*) FROM days').fetchone() == (1,)
print('ready', flush=True)
sys.stdin.read()
"""
    with subprocess.Popen([sys.executable, "-IB", "-c", pin, path.as_uri()],
                          user="fuel", group="fuel", extra_groups=[],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as reader:
        try:
            assert select.select([reader.stdout], [], [], 10)[0] and reader.stdout.readline() == b"ready\n"
            before = path.read_bytes()
            receipt, _ = request("diary/sync", 200, op, auth)
            assert receipt["id"] == op["id"]
            assert receipt["data"]["days"] == {op["date"]: {"water": 500, "meals": []}}
            check_wal_backup(package / "bin/fuel", path, receipt["data"]["days"])
            assert reader.poll() is None
        finally:
            reader.kill()

    wal = state / "fuel.db-wal"
    private(wal)
    private(state / "fuel.db-shm")
    assert wal.stat().st_size > 32 and path.read_bytes() == before
    assert check_process(package) == pid
    subprocess.run(["systemctl", "kill", "--kill-whom=main", "--signal=KILL", "fuel"],
                   check=True, timeout=10)
    wait_for_replacement(package, pid)
    assert automatic_restarts() == restarts + 1
    assert lock.stat().st_ino == inode
    for session in revoked:
        request("data", 401, headers=session)
    recovered, meta = request("data", 200, headers=auth)
    assert meta["X-Fuel-Generation"] == op["generation"] and recovered == receipt["data"]
    request("diary/sync", 409, dict(op, value=126), auth)
    assert request("diary/sync", 200, op, auth)[0] == receipt
    assert request("data", 200, headers=auth)[0] == recovered
    print("Automatic restart recovered the WAL, 500 ml and receipt; revoked sessions stayed revoked")


def main():
    if (not __debug__ or __file__ != "/etc/fuel-boot-test.py" or os.listdir("/sys/class/net") != ["lo"]
            or "fuel.test_guest=1" not in Path("/proc/cmdline").read_text().split()):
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
    pid = wait_for_replacement(package, pid)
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
    current, csrf = login(replacement)
    assert request("data", 200, headers=current)[0] == stored
    print("Scheduled snapshot, exact saved day and password-reset revocation passed")

    change = dict(op, id=secrets.token_hex(16), value=125)
    original = snapshot.read_bytes()
    crash_with_wal(package, pid, change, {**current, "X-CSRF-Token": csrf}, [session, fresh])
    backup_status(current, "verified")
    assert snapshot.read_bytes() == original
    print("Earlier daily snapshot still contains the original 375 ml")


if __name__ == "__main__":
    main()
