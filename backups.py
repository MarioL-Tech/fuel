"""Local nutrition-only SQLite snapshots. No network or authentication state."""

import errno
import fcntl
import hashlib
import json
import os
import re
import sqlite3
import stat
import sys
import tempfile
from contextlib import closing, contextmanager
from datetime import date, datetime, timezone
from pathlib import Path

import db


AUTO = re.compile(r"daily-\d{4}-\d\d-\d\d\.sqlite3")
TABLES = {"meta", "profile", "days"}
SIDECARS = ("-wal", "-shm", "-journal")
WRITER_SUFFIX = ".server.lock"
RESERVED_TARGETS = (*SIDECARS, WRITER_SUFFIX)


def check_sidecars(path, *, standalone):
    """Include dangling links. Never follow a sidecar to another file."""
    for suffix in SIDECARS:
        try:
            info = path.with_name(path.name + suffix).lstat()
        except FileNotFoundError:
            continue
        if standalone:
            raise ValueError("expected a standalone path without SQLite sidecars")
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("expected regular, singly linked SQLite sidecars")


def directory(database):
    return database.with_name(database.name + ".backups")


def private_directory(database):
    folder = directory(database)
    folder.mkdir(mode=0o700, exist_ok=True)
    info = folder.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid()
            or stat.S_IMODE(info.st_mode) != 0o700):
        raise ValueError("backup directory must be private (0700) and owned by this user")
    return folder


@contextmanager
def writer_lock(path):
    """One cooperating server per diary. Manual backups still share database_lock."""
    database = path.resolve()
    if path.name.endswith(RESERVED_TARGETS) or database.name.endswith(RESERVED_TARGETS):
        raise ValueError("do not serve an SQLite sidecar or writer lock as a diary")
    if database.exists() and (not database.is_file() or database.stat().st_nlink != 1):
        raise ValueError("expected a regular, singly linked database")
    database.parent.mkdir(parents=True, exist_ok=True)
    lock = database.with_name(database.name + WRITER_SUFFIX)
    flags = os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
    fd = os.open(lock, flags, 0o600)
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size
                or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600):
            raise ValueError("expected a private, empty server lock")
        # Never unlink the file: another starter must lock the same inode.
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Opening a new SQLite database can discard files left by the old
        # one. Check the actual target before the first SQLite connection.
        check_sidecars(database, standalone=not database.exists() or not database.stat().st_size)
        yield
    finally:
        os.close(fd)


@contextmanager
def database_lock(path, *, exclusive=False):
    """Running servers hold a shared advisory lock. Offline restore takes exclusive."""
    with path.open("rb") as handle:
        try:
            fcntl.flock(handle, (fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise ValueError("database in use; stop Fuel before restoring or migrating") from exc
        yield


def digest(data):
    encoded = json.dumps(data, sort_keys=True, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(encoded.encode()).hexdigest()


def read(path, validate, *, snapshot=False):
    """Read one consistent document. Only sealed snapshots may ignore SQLite journals."""
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("expected a regular, singly linked database")
    if snapshot and (info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600):
        raise ValueError("snapshot must be owned by this user and have mode 0600")
    uri = path.absolute().as_uri() + "?mode=ro"
    check_sidecars(path, standalone=snapshot)
    if snapshot:
        uri += "&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as conn:
        conn.execute("PRAGMA trusted_schema=OFF")
        conn.execute("BEGIN")
        expected = TABLES | ({"fuel_snapshot"} if snapshot else set())
        objects = set(conn.execute("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'"))
        if not snapshot:
            objects.discard(("table", "sync_log"))
        if objects != {("table", name) for name in expected}:
            raise ValueError("unexpected database schema")
        if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("SQLite integrity check failed")
        data = db.read_document(conn)
        if snapshot:
            metadata = conn.execute("SELECT version, checksum FROM fuel_snapshot").fetchall()
            if metadata != [(1, digest(data))]:
                raise ValueError("unsupported snapshot version or checksum mismatch")
    validate(data)
    return data


def _rename_new(tmp, target):
    """Linux atomic no-clobber rename. Python's os.rename can overwrite."""
    if sys.platform != "linux":
        return False
    try:
        import ctypes
        rename = ctypes.CDLL(None, use_errno=True).renameat2
    except (ImportError, AttributeError):
        return False
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    at_fdcwd, noreplace = -100, 1
    if rename(at_fdcwd, os.fsencode(tmp), at_fdcwd, os.fsencode(target), noreplace) == 0:
        return True
    error = ctypes.get_errno()
    if error in (errno.ENOSYS, errno.EINVAL, errno.EOPNOTSUPP):
        return False
    raise OSError(error, os.strerror(error), target)


def _publish_file(tmp, target):
    # A crash between link and unlink leaves two names, so subsequent
    # snapshot checks and writer startup would reject the published file.
    if not _rename_new(tmp, target):
        os.link(tmp, target)
        tmp.unlink()


def publish(data, target, validate, *, snapshot=True):
    """Create a clean standalone database, check it, then publish without overwriting."""
    check_sidecars(target, standalone=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".fuel-") as work:
        tmp = Path(work) / "copy.db"
        db.write_data(tmp, data)
        with closing(sqlite3.connect(tmp)) as conn:
            if conn.execute("PRAGMA journal_mode=DELETE").fetchone() != ("delete",):
                raise ValueError("could not finalize snapshot")
            if snapshot:
                with conn:
                    conn.execute("CREATE TABLE fuel_snapshot (version INTEGER, checksum TEXT)")
                    conn.execute("INSERT INTO fuel_snapshot VALUES (1, ?)", (digest(data),))
        tmp.chmod(0o600)
        if read(tmp, validate, snapshot=snapshot) != data:
            raise ValueError("snapshot round trip failed")
        with tmp.open("rb") as handle:
            os.fsync(handle.fileno())
        _publish_file(tmp, target)
        fd = os.open(target.parent, os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    return target


def create(database, validate, *, safety=False):
    return _create(database, validate, "before-restore" if safety else "manual")


def migration_snapshot(database, validate):
    return _create(database, validate, "before-migration")


def _create(database, validate, prefix):
    folder = private_directory(database)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    name = f"{prefix}-{stamp}.sqlite3"
    return publish(read(database, validate), folder / name, validate)


def daily(database, validate, keep):
    """At most one scheduled copy per UTC day. Never rotate manual/safety copies."""
    if not keep:
        return None
    folder = private_directory(database)
    today = datetime.now(timezone.utc).date().isoformat()
    target = folder / f"daily-{today}.sqlite3"
    if target.exists():
        read(target, validate, snapshot=True)
    else:
        data = read(database, validate)
        # read_document supplies today's date even for a brand new store.
        # Optional collections can be the only records in an imported diary.
        if not any(value for key, value in data.items() if key != "updated"):
            return None
        publish(data, target, validate)
    older = []
    for path in folder.iterdir():
        if not AUTO.fullmatch(path.name) or path.name >= target.name:
            continue
        try:
            date.fromisoformat(path.stem[6:])
        except ValueError:
            continue  # Not a date Fuel could have generated.
        older.append(path)
    if len(older) < keep:
        return target
    # Before the first deletion, verify both the copies we would retain
    # and those we would remove. A damaged newer file is not a replacement.
    for old in older:
        read(old, validate, snapshot=True)
    for old in sorted(older)[:len(older) + 1 - keep]:
        old.unlink()
    return target


def restore(database, source, validate):
    """Restore only app records; never install a supplied SQL schema or sidecars."""
    # Opening the destination can change or unlink its sidecars, even
    # during the pre-restore safety copy. Keep both main files out of
    # SQLite's reserved names, including sidecars of unrelated databases.
    if source.name.endswith(SIDECARS) or database.name.endswith(RESERVED_TARGETS):
        raise ValueError("avoid SQLite sidecars and writer lock destinations")
    if database.is_symlink() or source.resolve() == database.resolve():
        raise ValueError("choose a separate, non-symlink database")
    data = read(source, validate, snapshot=True)
    if not database.exists():
        publish(data, database, validate, snapshot=False)
        return None
    with database_lock(database, exclusive=True):
        safety = create(database, validate, safety=True)
        db.write_data(database, data, reset_sync=True)
        return safety
