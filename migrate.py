#!/usr/bin/env python3
"""Migrate Fuel's legacy JSON data file to SQLite."""

from __future__ import annotations

import argparse
import os
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

import backups
import db
import fuel_json
from server import validate_import, validate_snapshot

DEFAULT_DATA_DIR = Path(os.environ.get("FUEL_DATA_DIR", Path.home() / "fuel-data"))
DEFAULT_JSON_PATH = DEFAULT_DATA_DIR / "food-log.json"
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "fuel.db"


def _backup(target: Path, raw: bytes) -> None:
    """Publish only the bytes we validated, never truncate a previous backup."""
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".fuel-import-") as work:
        staged = Path(work) / "backup"
        with staged.open("xb") as handle:
            os.fchmod(handle.fileno(), 0o600)
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(staged, target)
        directory = os.open(target.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)


def migrate(json_path: Path, db_path: Path, force: bool = False) -> dict[str, Any]:
    """Copy validated JSON into SQLite, skipping populated DBs unless forced."""
    json_path = Path(json_path)
    db_path = Path(db_path)
    raw = json_path.read_bytes()
    value = fuel_json.decode(raw.decode("utf-8"))
    meal_count = validate_import(value)
    if force:
        # Refuse to replace a working diary with one we cannot back up.
        validate_snapshot({"profile": {}, "settings": {}, "targets": {}, **value})

    backup_path = json_path.with_name(json_path.name + ".bak")
    if backup_path.is_symlink() or (backup_path.exists() and not backup_path.is_file()):
        raise ValueError("use a regular backup file")
    if backup_path.exists() and (backup_path.stat().st_nlink != 1 or backup_path.samefile(json_path)):
        raise ValueError("use a separate, regular backup file without links")
    # SQLite can modify or unlink its sidecars as soon as it opens the DB.
    if db_path.is_symlink() or db_path.name.endswith(backups.RESERVED_TARGETS):
        raise ValueError("choose a separate database, not a link, writer lock or SQLite sidecar")
    database = db_path.resolve()
    inputs = (json_path.resolve(), backup_path.resolve())
    for suffix in ("", *backups.SIDECARS):
        path = database.with_name(database.name + suffix)
        if path.is_symlink() or path in inputs or (path.exists() and path.samefile(json_path)):
            raise ValueError("use separate source, backup and database files")
    if db_path.exists() and (not db_path.is_file() or db_path.stat().st_nlink != 1):
        raise ValueError("expected a regular, singly linked database")
    backups.check_sidecars(db_path, standalone=not db_path.exists() or not db_path.stat().st_size)
    _backup(backup_path, raw)
    # Lock the destination inode before any SQLite open, even on first import.
    if not db_path.exists():
        db_path.parent.mkdir(parents=True, exist_ok=True)
        db_path.touch(mode=0o600, exist_ok=False)
    safety = None
    with backups.database_lock(db_path, exclusive=True):
        if force and db_path.stat().st_size:
            safety = backups.migration_snapshot(db_path, validate_snapshot)
        if not force and db.has_data(db_path):
            return {
                "status": "skipped", "days": len(value["days"]),
                "json": str(json_path), "backup": str(backup_path), "database": str(db_path),
            }
        db.write_data(db_path, value, reset_sync=True)
    return {
        "status": "migrated", "days": len(value["days"]),
        **({"safety": str(safety)} if safety else {}),
        "meals": meal_count, "favorites": len(value.get("favorites", [])),
        "recent": len(value.get("recent", [])),
        "json": str(json_path), "backup": str(backup_path), "database": str(db_path),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--data", type=Path,
                        help="legacy JSON input (env: FUEL_DATA_FILE)")
    parser.add_argument("--db", type=Path,
                        help="SQLite output (env: FUEL_DB_FILE)")
    parser.add_argument("--force", action="store_true", help="replace offline data after a checked safety snapshot")
    args = parser.parse_args()

    if args.force and (not args.data or not args.db):
        parser.error("--force requires explicit --data and --db paths")
    source = args.data or Path(os.environ.get("FUEL_DATA_FILE", DEFAULT_JSON_PATH))
    target = args.db or Path(os.environ.get("FUEL_DB_FILE", DEFAULT_DB_PATH))
    try:
        result = migrate(source, target, args.force)
    except (OSError, ValueError, TypeError, OverflowError, RecursionError, sqlite3.Error):
        parser.error("migration failed; stop Fuel and check paths, permissions, input and snapshot compatibility")
    if result["status"] == "skipped":
        print(f"Skipped: database already contains data: {result['database']}")
        print(f"JSON backup refreshed: {result['backup']}")
        print("Use --force to replace the database contents.")
    else:
        print(f"Migrated {result['days']} days, {result['meals']} meals, "
              f"{result['favorites']} favorites, and {result['recent']} recent items.")
        print(f"Database: {result['database']}")
        if "safety" in result:
            print(f"Pre-migration snapshot: {result['safety']}")
        print(f"JSON backup: {result['backup']}")


if __name__ == "__main__":
    main()
