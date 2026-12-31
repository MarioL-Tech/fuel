"""SQLite persistence for Fuel's JSON-compatible application document."""

from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import fuel_json


# Days and profile have their own tables. Recalculation is a response flag.
NON_METADATA = {"days", "profile", "recalculated"}


SCHEMA = """
BEGIN;
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    value_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS days (
    date TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);
COMMIT;
"""


def _require_receipt_keys(connection: sqlite3.Connection, columns) -> None:
    """Keep local receipt lookups unambiguous without scanning every operation."""
    identifier, digest = columns
    indexes = connection.execute("PRAGMA main.index_list(sync_log)").fetchall()
    if (identifier[2] != "TEXT" or digest[2] != "TEXT" or not digest[3]
            or len(indexes) != 1 or indexes[0][3] != "pk"):
        raise sqlite3.DatabaseError("unexpected receipt table")
    keys = connection.execute(
        "SELECT name, coll FROM pragma_index_xinfo(?) WHERE key", (indexes[0][1],)
    ).fetchall()
    if keys != [("id", "BINARY")]:
        raise sqlite3.DatabaseError("unexpected receipt key")

    # SQLite can store bytes in a TEXT primary key. A text lookup misses
    # the identical bytes, so retrying could apply the same edit twice.
    # NULL and numbers sort before all text, blobs after it.
    first = connection.execute("SELECT typeof(id) FROM sync_log ORDER BY id LIMIT 1").fetchone()
    if first is None:
        return  # First startup may have stopped between CREATE and INSERT.
    last = connection.execute("SELECT typeof(id) FROM sync_log ORDER BY id DESC LIMIT 1").fetchone()
    if first != ("text",) or last != ("text",):
        raise sqlite3.DataError("invalid receipt key")
    row = connection.execute("SELECT digest FROM sync_log WHERE id='generation'").fetchone()
    if not row or not isinstance(row[0], str) or not re.fullmatch("[0-9a-f]{32}", row[0]):
        raise sqlite3.DataError("invalid diary generation")


def require_diary(connection: sqlite3.Connection, *, snapshot=False, allow_empty=False) -> None:
    """Reject layouts we cannot round-trip before initialization or copying."""
    objects = set(connection.execute(
        "SELECT type, name FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'"
    ))
    if allow_empty and not objects:
        return
    expected = {"meta": ("key", "value_json"), "profile": ("id", "value_json"),
                "days": ("date", "value_json")}
    if snapshot:
        expected["fuel_snapshot"] = ("version", "checksum")
    elif any(name.lower() == "fuel_snapshot" for _, name in objects):
        raise sqlite3.DatabaseError("restore the Fuel snapshot to a separate diary first")
    elif ("table", "sync_log") in objects:
        expected["sync_log"] = ("id", "digest")
    if objects != {("table", name) for name in expected}:
        raise sqlite3.DatabaseError("unexpected database schema")
    # Whole-document rewrites would silently discard any additional columns.
    # table_info alone omits generated columns. Receipt inserts are positional.
    for table, columns in expected.items():
        rows = connection.execute(f"PRAGMA main.table_xinfo({table})").fetchall()
        if tuple(row[1] for row in rows) != columns or any(row[6] for row in rows):
            raise sqlite3.DatabaseError("unexpected database columns")
        if table == "sync_log":
            _require_receipt_keys(connection, rows)


def connect(path: Path) -> sqlite3.Connection:
    """Open one short-lived connection configured for concurrent HTTP threads."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = not path.exists() or path.stat().st_size == 0
    connection = sqlite3.connect(path, timeout=5, check_same_thread=False)
    try:
        # WAL mode alone changes a standalone snapshot's header. Check before
        # configuring it, including on read paths that initialize sync state.
        require_diary(connection, allow_empty=fresh)
        connection.execute("PRAGMA busy_timeout = 5000")
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute("PRAGMA foreign_keys = ON")
        return connection
    except BaseException:
        connection.close()
        raise


class CommitRefused(Exception):
    """A time-limited action expired before the transaction could commit."""


@contextmanager
def database(path: Path, *, can_commit=None):
    """Commit or roll back a connection and always close it."""
    connection = connect(path)
    try:
        with connection:
            yield connection
            # Lock waits and serialization can outlast an earlier check.
            # Raise inside the transaction so the receipt rolls back too.
            if can_commit is not None and not can_commit():
                raise CommitRefused
    finally:
        connection.close()


def initialize_database(path: Path) -> None:
    """Create an empty Fuel database without adding personal or sample data."""
    path = Path(path)
    with database(path) as connection:
        connection.executescript(SCHEMA)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def has_data(path: Path) -> bool:
    """Return whether an initialized database contains application rows."""
    path = Path(path)
    if not path.exists():
        return False
    initialize_database(path)
    with database(path) as connection:
        return any(connection.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone()
                   for table in ("meta", "profile", "days"))


def read_data(path: Path) -> dict[str, Any]:
    """Reassemble the historical top-level JSON document from SQLite rows."""
    initialize_database(path)
    with database(path) as connection:
        connection.execute("BEGIN")
        return read_document(connection)


def _decode_row(text: str) -> Any:
    # A later write replaces the entire document. Never silently collapse
    # duplicate fields or round a stored nonzero measurement down to zero.
    try:
        return fuel_json.decode(text)
    except (TypeError, ValueError):
        raise sqlite3.DataError("invalid stored JSON") from None


def _valid_objects(value: dict[str, Any]) -> bool:
    """Missing legacy objects have defaults. Present ones must never be discarded."""
    return all(key not in value or isinstance(value[key], dict)
               for key in ("profile", "targets", "settings"))


def _keyed_rows(rows: sqlite3.Cursor) -> dict[str, Any]:
    # SQLite permits NULL in a TEXT PRIMARY KEY. Older or damaged tables
    # may also lack uniqueness. Never collapse rows into one JSON field.
    result = {}
    for key, value_json in rows:
        if not isinstance(key, str) or key in result:
            raise sqlite3.DataError("invalid or duplicate stored key")
        result[key] = _decode_row(value_json)
    return result


def read_document(connection: sqlite3.Connection) -> dict[str, Any]:
    value: dict[str, Any] = {
        "updated": time.strftime("%Y-%m-%d"),
        "targets": {},
        "profile": {},
        "settings": {},
        "days": {},
        "favorites": [],
        "recent": [],
    }
    metadata = _keyed_rows(connection.execute("SELECT key, value_json FROM meta"))
    if not NON_METADATA.isdisjoint(metadata):
        raise sqlite3.DataError("invalid stored metadata key")
    value.update(metadata)
    profiles = connection.execute("SELECT id, value_json FROM profile LIMIT 2").fetchall()
    if profiles:
        identifier, raw = profiles[0]
        if len(profiles) != 1 or type(identifier) is not int or identifier != 1:
            raise sqlite3.DataError("invalid stored profile rows")
        value["profile"] = _decode_row(raw)
    if not _valid_objects(value):
        raise sqlite3.DataError("invalid stored diary object")
    value["days"] = _keyed_rows(connection.execute("SELECT date, value_json FROM days ORDER BY date"))
    return value


def _encode(value: Any) -> str:
    # SQLite accepts non-standard JSON that a browser cannot parse.
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def sync_state(path: Path, identifier: str = "") -> tuple[str, str | None]:
    """Local-only generation and receipts. Caller holds the server data lock."""
    initialize_database(path)
    with database(path) as connection:
        connection.execute("CREATE TABLE IF NOT EXISTS sync_log (id TEXT PRIMARY KEY, digest TEXT NOT NULL)")
        connection.execute("INSERT OR IGNORE INTO sync_log VALUES ('generation', ?)", (secrets.token_hex(16),))
        generation, = connection.execute("SELECT digest FROM sync_log WHERE id='generation'").fetchone()
        row = connection.execute("SELECT digest FROM sync_log WHERE id=?", (identifier,)).fetchone()
        return generation, row[0] if row else None


# Override table-level IGNORE or REPLACE policies on every required insert.
# Otherwise a customized table can silently discard a day or receipt and
# still let the transaction commit. Generation initialization is idempotent.
INSERT_RECEIPT = "INSERT OR ABORT INTO sync_log VALUES (?, ?)"


def record_decline(path: Path, identifier: str, digest: str, *, can_commit) -> None:
    """Remember a human rejection without rewriting the diary. Caller holds DATA_LOCK."""
    with database(path, can_commit=can_commit) as connection:
        connection.execute("BEGIN IMMEDIATE")
        connection.execute(INSERT_RECEIPT, (identifier, "declined:" + digest))


def write_data(path: Path, value: dict[str, Any], *, receipt=None, reset_sync=False, can_commit=None) -> None:
    """Atomically replace stored application data while retaining JSON shapes."""
    if not isinstance(value, dict) or not isinstance(value.get("days"), dict):
        raise ValueError("data store must contain an object with a days object")
    if not _valid_objects(value) or not all(isinstance(key, str) for key in value):
        raise ValueError("invalid diary metadata or profile")
    if not all(isinstance(date, str) for date in value["days"]):
        raise ValueError("invalid diary day key")
    initialize_database(path)
    metadata = {key: item for key, item in value.items() if key not in NON_METADATA}
    profile = value.get("profile", {})
    with database(path, can_commit=can_commit) as connection:
        connection.execute("BEGIN IMMEDIATE")
        if reset_sync:
            connection.execute("DROP TABLE IF EXISTS sync_log")
        if receipt:
            connection.execute(INSERT_RECEIPT, receipt)
        connection.execute("DELETE FROM meta")
        connection.executemany(
            "INSERT OR ABORT INTO meta(key, value_json) VALUES (?, ?)",
            ((key, _encode(item))
             for key, item in metadata.items()),
        )
        connection.execute("DELETE FROM profile")
        connection.execute(
            "INSERT OR ABORT INTO profile(id, value_json) VALUES (1, ?)",
            (_encode(profile),),
        )
        connection.execute("DELETE FROM days")
        connection.executemany(
            "INSERT OR ABORT INTO days(date, value_json) VALUES (?, ?)",
            ((date, _encode(day))
             for date, day in value["days"].items()),
        )
