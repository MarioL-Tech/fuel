#!/usr/bin/env python3
"""Migrate Fuel's legacy JSON data file to SQLite."""

from __future__ import annotations

import argparse
import json
import os
import shutil
from pathlib import Path
from typing import Any

import db

DEFAULT_DATA_DIR = Path(os.environ.get("FUEL_DATA_DIR", Path.home() / "fuel-data"))
DEFAULT_JSON_PATH = DEFAULT_DATA_DIR / "food-log.json"
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "fuel.db"


def migrate(json_path: Path, db_path: Path, force: bool = False) -> dict[str, Any]:
    """Copy validated JSON into SQLite, skipping populated DBs unless forced."""
    json_path = Path(json_path)
    db_path = Path(db_path)
    with json_path.open(encoding="utf-8") as handle:
        value = json.load(handle)
    if not isinstance(value, dict) or not isinstance(value.get("days"), dict):
        raise ValueError("JSON data must be an object containing a days object")

    backup_path = json_path.with_name(json_path.name + ".bak")
    shutil.copy2(json_path, backup_path)
    if db.has_data(db_path) and not force:
        return {
            "status": "skipped", "days": len(value["days"]),
            "json": str(json_path), "backup": str(backup_path), "database": str(db_path),
        }

    db.write_data(db_path, value)
    return {
        "status": "migrated", "days": len(value["days"]),
        "meals": sum(len(day.get("meals", [])) for day in value["days"].values() if isinstance(day, dict)),
        "favorites": len(value.get("favorites", [])) if isinstance(value.get("favorites", []), list) else 0,
        "recent": len(value.get("recent", [])) if isinstance(value.get("recent", []), list) else 0,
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
