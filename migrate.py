#!/usr/bin/env python3
"""Migrate Fuel's legacy JSON data file to SQLite."""

from __future__ import annotations

import argparse
import os
import shutil
from pathlib import Path
from typing import Any

import db
import fuel_json
from server import validate_import

DEFAULT_DATA_DIR = Path(os.environ.get("FUEL_DATA_DIR", Path.home() / "fuel-data"))
DEFAULT_JSON_PATH = DEFAULT_DATA_DIR / "food-log.json"
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "fuel.db"


def migrate(json_path: Path, db_path: Path, force: bool = False) -> dict[str, Any]:
    """Copy validated JSON into SQLite, skipping populated DBs unless forced."""
    json_path = Path(json_path)
    db_path = Path(db_path)
    with json_path.open(encoding="utf-8") as handle:
        value = fuel_json.decode(handle.read())
    meal_count = validate_import(value)

    backup_path = json_path.with_name(json_path.name + ".bak")
    if (db_path.resolve() in (json_path.resolve(), backup_path.resolve())
            or backup_path.is_symlink()
            or (backup_path.exists() and backup_path.stat().st_nlink != 1)):
        raise ValueError("use separate source, backup and database files")
    shutil.copy2(json_path, backup_path)
    if db.has_data(db_path) and not force:
        return {
            "status": "skipped", "days": len(value["days"]),
            "json": str(json_path), "backup": str(backup_path), "database": str(db_path),
        }

    db.write_data(db_path, value, reset_sync=True)
    return {
        "status": "migrated", "days": len(value["days"]),
        "meals": meal_count, "favorites": len(value.get("favorites", [])),
        "recent": len(value.get("recent", [])),
        "json": str(json_path), "backup": str(backup_path), "database": str(db_path),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path,
                        default=Path(os.environ.get("FUEL_DATA_FILE", DEFAULT_JSON_PATH)),
                        help="legacy JSON input (env: FUEL_DATA_FILE)")
    parser.add_argument("--db", type=Path,
                        default=Path(os.environ.get("FUEL_DB_FILE", DEFAULT_DB_PATH)),
                        help="SQLite output (env: FUEL_DB_FILE)")
    parser.add_argument("--force", action="store_true", help="overwrite an already populated database")
    args = parser.parse_args()

    result = migrate(args.data, args.db, args.force)
    if result["status"] == "skipped":
        print(f"Skipped: database already contains data: {result['database']}")
        print(f"JSON backup refreshed: {result['backup']}")
        print("Use --force to replace the database contents.")
    else:
        print(f"Migrated {result['days']} days, {result['meals']} meals, "
              f"{result['favorites']} favorites, and {result['recent']} recent items.")
        print(f"Database: {result['database']}")
        print(f"JSON backup: {result['backup']}")


if __name__ == "__main__":
    main()
