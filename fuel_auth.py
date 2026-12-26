"""Local password, persistent login throttling, and revocable Fuel sessions."""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import sqlite3
import stat
import time
from contextlib import contextmanager, closing
from pathlib import Path

SESSION_SECONDS = 12 * 60 * 60
REMEMBER_SECONDS = 30 * 24 * 60 * 60
MIN_PASSWORD_LENGTH = 6
LOGIN_FAILURE_LIMIT = 5
LOGIN_LOCK_SECONDS = 60


def elapsed_seconds() -> float:
    """Linux same-boot deadlines only. Include suspend; never persist this clock."""
    return time.clock_gettime(time.CLOCK_BOOTTIME)


class LoginThrottled(Exception):
    """The global login failure budget is temporarily exhausted."""


class AuthStore:
    def __init__(self, path: Path):
        self.path = Path(os.path.abspath(path)) / "auth.sqlite3"

    @contextmanager
    def _directory(self, create: bool = False):
        # Traverse without following symlinks. An open directory fd pins the
        # directory, including if an ancestor is renamed during the operation.
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        fd = os.open('/', flags)
        try:
            parts = self.path.parent.parts[1:]
            for part in parts:
                if create:
                    try:
                        os.mkdir(part, 0o700, dir_fd=fd)
                    except FileExistsError:
                        pass
                new_fd = os.open(part, flags, dir_fd=fd)
                os.close(fd)
                fd = new_fd
            info = os.fstat(fd)
            if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                raise PermissionError('auth directory must be owned by the current user and mode 0700')
            yield fd
        finally:
            os.close(fd)

    def _check_file(self, directory_fd: int, create: bool = False) -> None:
        flags = os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK
        if create:
            try:
                fd = os.open(self.path.name, flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory_fd)
            except FileExistsError:
                fd = os.open(self.path.name, flags, dir_fd=directory_fd)
        else:
            fd = os.open(self.path.name, flags, dir_fd=directory_fd)
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1):
                raise PermissionError('auth file must be a private, singly linked regular file')
        finally:
            os.close(fd)

    @contextmanager
    def _connect(self, create: bool = False):
        with self._directory(create) as directory_fd:
            self._check_file(directory_fd, create)
            # SQLite requires a pathname for journals; the pinned private directory
            # prevents other users from replacing the checked database or journals.
            uri = f'file:/proc/self/fd/{directory_fd}/{self.path.name}?mode=rw'
            with closing(sqlite3.connect(uri, uri=True, timeout=30)) as conn:
                with conn:
                    yield conn

    def set_password(self, password: str) -> None:
        if (not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH
                or len(password.encode()) > 1024):
            raise ValueError('password must be at least 6 characters and at most 1024 bytes')
        salt = secrets.token_bytes(16)
        digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1)
        with self._connect(create=True) as conn:
            conn.execute('BEGIN IMMEDIATE')
            conn.execute('CREATE TABLE IF NOT EXISTS credential (id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, digest BLOB NOT NULL)')
            conn.execute('CREATE TABLE IF NOT EXISTS sessions (token BLOB PRIMARY KEY, csrf TEXT NOT NULL, expires REAL NOT NULL)')
            conn.execute('CREATE TABLE IF NOT EXISTS login_limit (id INTEGER PRIMARY KEY CHECK(id=1), failures INTEGER NOT NULL, locked_until REAL NOT NULL)')
            conn.execute('INSERT OR REPLACE INTO credential VALUES (1, ?, ?)', (salt, digest))
            conn.execute('DELETE FROM sessions')
            conn.execute('DELETE FROM login_limit')

    def initialized(self) -> bool:
        try:
            with self._connect() as conn:
                row = conn.execute('SELECT salt, digest FROM credential WHERE id=1').fetchone()
                return bool(row and len(row[0]) == 16 and len(row[1]) == 64)
        except (sqlite3.Error, OSError, TypeError):
            return False

    def login(self, password: str, remember: bool = False) -> tuple[str, str] | None:
        with self._connect() as conn:
            # Serializes failures, successful logins, and password reset globally;
            # no client-provided address or proxy header influences the limit.
            conn.execute('BEGIN IMMEDIATE')
            conn.execute('CREATE TABLE IF NOT EXISTS login_limit (id INTEGER PRIMARY KEY CHECK(id=1), failures INTEGER NOT NULL, locked_until REAL NOT NULL)')
            row = conn.execute('SELECT failures, locked_until FROM login_limit WHERE id=1').fetchone()
            failures, locked_until = row if row else (0, 0)
            now = time.time()
            if locked_until > now:
                raise LoginThrottled
            if locked_until:
                failures = 0
            row = conn.execute('SELECT salt, digest FROM credential WHERE id=1').fetchone()
            if not row:
                return None
            valid = isinstance(password, str) and len(password.encode()) <= 1024
            digest = hashlib.scrypt(password.encode() if valid else b'', salt=row[0], n=16384, r=8, p=1)
            if not valid or not hmac.compare_digest(digest, row[1]):
                failures += 1
                until = now + LOGIN_LOCK_SECONDS if failures >= LOGIN_FAILURE_LIMIT else 0
                conn.execute('INSERT OR REPLACE INTO login_limit VALUES (1, ?, ?)', (failures, until))
                return None
            conn.execute('DELETE FROM login_limit')
            token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            conn.execute('DELETE FROM sessions WHERE expires <= ?', (now,))
            conn.execute('INSERT INTO sessions VALUES (?, ?, ?)', (hashlib.sha256(token.encode()).digest(), csrf, now + (REMEMBER_SECONDS if remember else SESSION_SECONDS)) )
            return token, csrf

    def session(self, token: str) -> str | None:
        if not isinstance(token, str) or len(token) > 256 or not token.isascii():
            return None
        with self._connect() as conn:
            row = conn.execute('SELECT csrf FROM sessions WHERE token=? AND expires>?', (hashlib.sha256(token.encode()).digest(), time.time())).fetchone()
            return row[0] if row else None

    def revoke(self, token: str) -> None:
        # Requests authorized before revocation may complete; subsequent checks fail.
        with self._connect() as conn:
            conn.execute('DELETE FROM sessions WHERE token=?', (hashlib.sha256(token.encode()).digest(),))
