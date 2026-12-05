"""Independent, disabled-by-default MCP bearer credentials; no MCP server.

Callers must enforce the returned grants at every operation. This store does not
provide transport security, request throttling, or authorization of its managers.
"""
from __future__ import annotations

import hashlib
import secrets
import time
from pathlib import Path

from fuel_auth import AuthStore

MAX_CLIENTS = 100
MAX_NAME_BYTES = 128
GRANTS = frozenset({'read', 'write'})


class ClientLimitError(ValueError):
    """The active credential limit has been reached."""


class MCPAuthStore:
    """Private SQLite store rooted in a mode-0700 directory.

    issue() returns (client_id, bearer_token); the token is returned only once.
    Disabling access preserves grants and tokens for a later explicit re-enable.
    In-flight operations already authorized before disable/revoke may complete.
    """

    def __init__(self, path: Path):
        self._storage = AuthStore(path)
        self._storage.path = self._storage.path.with_name('mcp.sqlite3')

    def _connect(self, create=False):
        return self._storage._connect(create=create)

    def _initialize(self, conn):
        conn.execute('CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL CHECK(enabled IN (0,1)))')
        conn.execute('INSERT OR IGNORE INTO settings VALUES (1, 0)')
        conn.execute('CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash BLOB UNIQUE NOT NULL, grants TEXT NOT NULL, created REAL NOT NULL)')

    def enabled(self) -> bool:
        with self._connect(create=True) as conn:
            self._initialize(conn)
            return bool(conn.execute('SELECT enabled FROM settings WHERE id=1').fetchone()[0])

    def set_enabled(self, enabled: bool) -> None:
        if type(enabled) is not bool:
            raise ValueError('enabled must be a boolean')
        with self._connect(create=True) as conn:
            conn.execute('BEGIN IMMEDIATE')
            self._initialize(conn)
            conn.execute('UPDATE settings SET enabled=? WHERE id=1', (int(enabled),))

    def issue(self, name: str, grants) -> tuple[str, str]:
        if (not isinstance(name, str) or not name.strip() or
                len(name.encode('utf-8')) > MAX_NAME_BYTES or
                any(ord(c) < 32 or ord(c) == 127 for c in name)):
            raise ValueError('invalid client name')
        if not isinstance(grants, (set, frozenset, list, tuple)):
            raise ValueError('invalid grants')
        if not grants or len(grants) > len(GRANTS) or any(not isinstance(g, str) or g not in GRANTS for g in grants):
            raise ValueError('invalid grants')
        grant_text = ','.join(sorted(set(grants)))
        with self._connect(create=True) as conn:
            conn.execute('BEGIN IMMEDIATE')
            self._initialize(conn)
            if conn.execute('SELECT COUNT(*) FROM clients').fetchone()[0] >= MAX_CLIENTS:
                raise ClientLimitError('client limit reached')
            client_id, token = secrets.token_urlsafe(16), secrets.token_urlsafe(32)
            digest = hashlib.sha256(token.encode('ascii')).digest()
            conn.execute('INSERT INTO clients VALUES (?, ?, ?, ?, ?)',
                         (client_id, name, digest, grant_text, time.time()))
        return client_id, token

    def authenticate(self, token: str) -> dict | None:
        """Return client metadata and grants, or None for a disabled/invalid token."""
        if not isinstance(token, str) or len(token) != 43 or not token.isascii():
            return None
        digest = hashlib.sha256(token.encode('ascii')).digest()
        with self._connect(create=True) as conn:
            self._initialize(conn)
            row = conn.execute('SELECT c.id, c.name, c.grants, c.created FROM clients c JOIN settings s ON s.id=1 WHERE s.enabled=1 AND c.token_hash=?', (digest,)).fetchone()
            return self._metadata(row) if row else None

    @staticmethod
    def _metadata(row) -> dict:
        return {'id': row[0], 'name': row[1], 'grants': frozenset(row[2].split(',')), 'created': row[3]}

    def list_clients(self) -> list[dict]:
        with self._connect(create=True) as conn:
            self._initialize(conn)
            rows = conn.execute('SELECT id, name, grants, created FROM clients ORDER BY created, id').fetchall()
            return [self._metadata(row) for row in rows]

    def revoke(self, client_id: str) -> bool:
        if not isinstance(client_id, str) or len(client_id) != 22 or not client_id.isascii():
            return False
        with self._connect(create=True) as conn:
            conn.execute('BEGIN IMMEDIATE')
            self._initialize(conn)
            return bool(conn.execute('DELETE FROM clients WHERE id=?', (client_id,)).rowcount)
