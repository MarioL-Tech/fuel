"""Guest-only checks for the default NixOS unit, using a fresh VM diary."""

import errno
import hashlib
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
import tempfile
import time
from contextlib import closing, contextmanager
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


def as_fuel(*args, check=True):
    return subprocess.run(args, check=check, user="fuel", group="fuel", extra_groups=[],
                          capture_output=True, text=True, timeout=10)


def verify_copy(cli, snapshot, restored, days):
    private(snapshot)
    as_fuel(cli, "--check-backup", snapshot)
    assert not restored.exists()
    as_fuel(cli, "--db", restored, "--restore-backup", snapshot, "--confirm-restore")
    private(restored)
    with closing(sqlite3.connect(restored.as_uri() + "?mode=ro", uri=True)) as db:
        assert {k: json.loads(v) for k, v in db.execute("SELECT date, value_json FROM days")} == days
        assert not db.execute("SELECT 1 FROM sqlite_schema WHERE name='sync_log'").fetchone()


def check_wal_backup(cli, path, days):
    as_fuel(cli, "--db", path, "--backup-now")
    snapshot, = (state / "fuel.db.backups").glob("manual-*.sqlite3")
    verify_copy(cli, snapshot, state / "restored.db", days)
    print("Live manual snapshot restored 500 ml without local sync receipts")


@contextmanager
def pinned_reader(path):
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
            yield
            assert reader.poll() is None
        finally:
            reader.kill()


def crash_with_wal(package, pid, op, auth, revoked):
    path = state / "fuel.db"
    lock = state / "fuel.db.server.lock"
    private(lock)
    inode = lock.stat().st_ino
    restarts = automatic_restarts()
    with pinned_reader(path):
        before = path.read_bytes()
        receipt, _ = request("diary/sync", 200, op, auth)
        assert receipt["id"] == op["id"]
        assert receipt["data"]["days"] == {op["date"]: {"water": 500, "meals": []}}
        check_wal_backup(package / "bin/fuel", path, receipt["data"]["days"])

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
    return recovered


def local_state(path):
    # Read as the service user so SQLite cannot leave root-owned sidecars.
    result = as_fuel(sys.executable, "-IB", "-c", """
import json, sqlite3, sys
db = sqlite3.connect(sys.argv[1] + '?mode=ro', uri=True)
db.execute('BEGIN')
days = {k: json.loads(v) for k, v in db.execute('SELECT date, value_json FROM days')}
log = dict(db.execute('SELECT id, digest FROM sync_log'))
print(json.dumps([days, log]))
""", path.as_uri())
    return json.loads(result.stdout)


def expect_restore_refusal(cli, path, source):
    result = as_fuel(cli, "--db", path, "--restore-backup", source, "--confirm-restore", check=False)
    assert result.returncode == 2 and "backup operation failed" in result.stderr
    assert not list(source.parent.glob("before-restore-*.sqlite3"))


def restore_round_trip(package, snapshot, earlier, latest, op, auth, revoked):
    cli, path = package / "bin/fuel", state / "fuel.db"
    folder = snapshot.parent
    verify_copy(cli, snapshot, state / "preview.db", earlier["days"])
    pid = check_process(package)
    expect_restore_refusal(cli, path, snapshot)
    assert check_process(package) == pid
    data, meta = request("data", 200, headers=auth)
    assert data == latest and meta["X-Fuel-Generation"] == op["generation"]
    print("Running service refused replacement; 500 ml and original generation intact")

    # First restore the daily snapshot; then use the safety copy printed
    # by that restore to undo it. Never select a copy by timestamp.
    operations = [op]
    source = snapshot
    for wanted, displaced in ((earlier, latest), (latest, earlier)):
        before = set(folder.glob("before-restore-*.sqlite3"))
        subprocess.run(["systemctl", "stop", "fuel"], check=True, timeout=20)
        assert not (Path("/proc") / pid).exists()
        if source == snapshot:
            # The daily file is still readable, but Fuel cannot publish a
            # safety copy in this guest directory. Replacement must fail.
            days, log = local_state(path)
            assert days == latest["days"] and log["generation"] == op["generation"] and op["id"] in log
            private(folder, directory=True)
            folder.chmod(0o500)
            try:
                as_fuel(cli, "--check-backup", source)
                expect_restore_refusal(cli, path, source)
            finally:
                folder.chmod(0o700)
            assert local_state(path) == [days, log]
            print("Unavailable safety directory blocked restore without changing diary or receipts")

        result = as_fuel(cli, "--db", path, "--restore-backup", source, "--confirm-restore")
        safety, = set(folder.glob("before-restore-*.sqlite3")) - before
        assert result.stdout.splitlines() == [f"Pre-restore snapshot: {safety}",
                                              f"Restored nutrition database: {path}"]
        private(path)
        verify_copy(cli, safety, state / (safety.stem + ".db"), displaced["days"])
        subprocess.run(["systemctl", "start", "fuel"], check=True, timeout=20)
        pid = wait_for_replacement(package, pid)
        for session in revoked:
            request("data", 401, headers=session)
        data, meta = request("data", 200, headers=auth)
        generation = meta["X-Fuel-Generation"]
        assert data == wanted and generation and all(generation != old["generation"] for old in operations)
        assert request("diary/sync", 200, {"start": True}, auth)[0] == {"generation": generation}
        for old in operations:
            assert request("diary/sync", 409, old, auth)[0] == {"error": "operation unavailable"}
        assert request("data", 200, headers=auth)[0] == wanted
        assert local_state(path) == [wanted["days"], {"generation": generation}]
        source = safety
        operations.append(dict(op, generation=generation, id=secrets.token_hex(16), value=25))

    print("Daily restore to 375 ml and safety rollback to 500 ml passed with three distinct generations")
    # Only a new operation in the final generation may add water.
    fresh = operations[-1]
    receipt, _ = request("diary/sync", 200, fresh, auth)
    assert receipt["id"] == fresh["id"]
    assert receipt["data"]["days"] == {op["date"]: {"water": 525, "meals": []}}
    assert request("diary/sync", 200, fresh, auth)[0] == receipt
    assert request("data", 200, headers=auth)[0] == receipt["data"]
    print("Stale edits refused, sessions preserved and new 25 ml edit replayed once at 525 ml")


def start_bounded_diary(package):
    # Keep the original boot and recovery checks on the VM's normal disk.
    # Use a new, bounded filesystem and fresh credentials for this last test.
    pid = check_process(package)
    subprocess.run(["systemctl", "stop", "fuel"], check=True, timeout=20)
    assert not (Path("/proc") / pid).exists()
    # The five earlier boots can consume systemd's entire start burst.
    subprocess.run(["systemctl", "reset-failed", "fuel"], check=True, timeout=10)
    owner = state.stat()
    options = f"size=8M,mode=0700,uid={owner.st_uid},gid={owner.st_gid}"
    subprocess.run(["mount", "-t", "tmpfs", "-o", options, "fuel-test", state], check=True, timeout=10)
    assert state.is_mount() and state.stat().st_dev != owner.st_dev and not any(state.iterdir())
    private(state, directory=True)
    subprocess.run(["systemctl", "start", "fuel"], check=True, timeout=20)
    return wait_for_replacement(package, pid)


def sync_digest(operation):
    return hashlib.sha256(json.dumps(operation, sort_keys=True).encode()).hexdigest()


def full_diary(package):
    pid = start_bounded_diary(package)
    cli, path = package / "bin/fuel", state / "fuel.db"
    session, csrf = login(provision(cli))
    auth = {**session, "X-CSRF-Token": csrf}
    backup_status(session, "waiting")
    data, meta = request("data", 200, headers=session)
    assert not data["days"]
    first = dict(generation=meta["X-Fuel-Generation"], id=secrets.token_hex(16),
                 date="2026-03-26", field="water", expected=None, value=200)
    saved, _ = request("diary/sync", 200, first, auth)
    before = local_state(path)
    assert before[0] == saved["data"]["days"] == {first["date"]: {"water": 200, "meals": []}}
    assert before[1]["generation"] == first["generation"] and set(before[1]) == {"generation", first["id"]}
    change = dict(first, id=secrets.token_hex(16), value=75)
    expected_log = {**before[1], change["id"]: sync_digest(change)}
    folder = state / "fuel.db.backups"
    wal = state / "fuel.db-wal"
    with pinned_reader(path), tempfile.TemporaryFile(dir=state) as filler:
        as_fuel(cli, "--db", path, "--backup-now")
        original, = folder.glob("manual-*.sqlite3")
        contents = original.read_bytes()
        # Leave room for a partial WAL, not enough to commit this operation.
        fs = os.fstatvfs(filler.fileno())
        assert fs.f_blocks * fs.f_frsize == 8 * 1024**2 and fs.f_frsize == 4096
        assert wal.stat().st_size == 0
        os.posix_fallocate(filler.fileno(), 0, (fs.f_bavail - 2) * fs.f_frsize)
        assert os.statvfs(state).f_bavail == 2
        assert request("data", 200, headers=session)[0] == saved["data"]
        assert request("diary/sync", 500, change, auth)[0] == {"error": "data store unavailable"}
        # A 32-byte header, one complete 24+4096 byte frame without a
        # commit marker, and only part of the second frame fit.
        partial = wal.read_bytes()
        assert len(partial) == 8192 and os.statvfs(state).f_bavail == 0
        assert int.from_bytes(partial[8:12]) == 4096 and int.from_bytes(partial[36:40]) == 0
        try:
            os.pwrite(filler.fileno(), b"x", os.fstat(filler.fileno()).st_size)
        except OSError as error:
            assert error.errno == errno.ENOSPC
        else:
            raise AssertionError("test filesystem was not full")
        assert local_state(path) == before
        assert request("data", 200, headers=session)[0] == saved["data"]
        result = as_fuel(cli, "--db", path, "--backup-now", check=False)
        assert result.returncode == 2 and "backup operation failed" in result.stderr
        assert list(folder.iterdir()) == [original] and original.read_bytes() == contents
        print("Full filesystem: partial WAL, 500 response, no new receipt or published snapshot")

    assert check_process(package) == pid
    assert local_state(path) == before
    assert request("diary/sync", 200, first, auth)[0] == saved
    receipt, _ = request("diary/sync", 200, change, auth)
    assert receipt["id"] == change["id"]
    assert receipt["data"]["days"] == {first["date"]: {"water": 275, "meals": []}}
    assert request("diary/sync", 200, change, auth)[0] == receipt
    assert request("diary/sync", 409, dict(change, value=76), auth)[0] == {"error": "operation unavailable"}
    assert request("data", 200, headers=session)[0] == receipt["data"]
    days, log = local_state(path)
    assert days == receipt["data"]["days"] and log == expected_log
    as_fuel(cli, "--db", path, "--backup-now")
    snapshot, = set(folder.glob("manual-*.sqlite3")) - {original}
    verify_copy(cli, original, state / "original.db", before[0])
    verify_copy(cli, snapshot, state / "recovered.db", days)
    print("Space restored: exact retry and replay left 275 ml, both manual snapshots restored")
    check_rotation(package, auth, original, before[0], change, receipt)


def check_rotation(package, auth, original, earlier, change, receipt):
    """Rehearse a damaged retained copy, not just a damaged deletion candidate."""
    cli, path = package / "bin/fuel", state / "fuel.db"
    folder = original.parent

    def archive():
        files = {}
        for item in folder.iterdir():
            private(item)
            assert item.stat().st_nlink == 1
            files[item] = item.read_bytes()
        return files

    def stop():
        pid = check_process(package)
        subprocess.run(["systemctl", "stop", "fuel"], check=True, timeout=20)
        assert not (Path("/proc") / pid).exists()
        return pid

    def start(pid, expected):
        # A check may straddle UTC midnight. Do not change the guest clock.
        first = time.strftime("%Y-%m-%d", time.gmtime())
        subprocess.run(["systemctl", "start", "fuel"], check=True, timeout=20)
        wait_for_replacement(package, pid)
        status = backup_status(auth, expected)
        return status, {first, time.strftime("%Y-%m-%d", time.gmtime())}

    pid = stop()
    before = local_state(path)
    # This fixture's independent 200 ml manual copy is also its recovery
    # source. Only damage a separate copy, never the live diary.
    older = [folder / f"daily-2000-01-{i:02}.sqlite3" for i in range(1, 9)]
    for copy in reversed(older):
        as_fuel("cp", original, copy)
    damaged = older[-1]
    as_fuel(sys.executable, "-IB", "-c", """
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("UPDATE fuel_snapshot SET checksum = 'damaged'")
    assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
""", damaged)
    result = as_fuel(cli, "--check-backup", damaged, check=False)
    assert result.returncode == 2 and "backup operation failed" in result.stderr
    expected = archive()
    assert len(expected) == 10 and expected[damaged] != expected[original]
    failed, dates = start(pid, "failed")
    assert failed == {"state": "failed", "keep": 7}
    after = archive()
    published, = after.keys() - expected.keys()
    assert published.name in {f"daily-{day}.sqlite3" for day in dates}
    assert after == {**expected, published: after[published]}
    verify_copy(cli, published, state / "published.db", receipt["data"]["days"])
    verify_copy(cli, older[0], state / "oldest.db", earlier)
    assert local_state(path) == before
    assert request("diary/sync", 200, change, auth)[0] == receipt
    print("Failed rotation: new 275 ml snapshot, eight older copies and both manual backups preserved")

    # A failed archive check must not stop logging or turn the next check
    # into a rewrite of the snapshot already published for that UTC day.
    edit = dict(change, id=secrets.token_hex(16), value=25)
    latest, _ = request("diary/sync", 200, edit, auth)
    days = latest["data"]["days"]
    assert days == {edit["date"]: {"water": 300, "meals": []}}
    pid = stop()
    saved = local_state(path)
    assert saved == [days, {**before[1], edit["id"]: sync_digest(edit)}]
    assert archive() == after
    quarantine = state / "damaged.sqlite3"
    damaged.rename(quarantine)
    as_fuel(cli, "--check-backup", original)
    as_fuel("cp", original, damaged)
    as_fuel(cli, "--check-backup", damaged)
    after[damaged] = expected[original]
    verified, dates = start(pid, "verified")
    assert verified["date"] in dates
    current = folder / ("daily-" + verified["date"] + ".sqlite3")
    if current != published:
        verify_copy(cli, current, state / "next-day.db", days)
        after[current] = current.read_bytes()
    retained = sorted(p for p in after if p.name.startswith("daily-"))[-7:]
    survivors = {p: data for p, data in after.items() if p in retained or p.name.startswith("manual-")}
    assert len(survivors) == 9 and archive() == survivors
    assert quarantine.read_bytes() == expected[damaged]
    assert request("diary/sync", 200, edit, auth)[0] == latest
    assert local_state(path) == saved
    print("Rotation resumed: newest seven daily copies, both manuals and exact 300 ml replay verified")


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
    auth = {**current, "X-CSRF-Token": csrf}
    revoked = [session, fresh]
    latest = crash_with_wal(package, pid, change, auth, revoked)
    backup_status(current, "verified")
    assert snapshot.read_bytes() == original
    print("Earlier daily snapshot still contains the original 375 ml")
    restore_round_trip(package, snapshot, stored, latest, change, auth, revoked)
    assert snapshot.read_bytes() == original
    full_diary(package)


if __name__ == "__main__":
    main()
