"""Optional, independently replaceable SQLite index of Open Food Facts TSV rows."""
import argparse
from contextlib import closing
import csv
from functools import lru_cache
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile


BASE = Path(__file__).with_name("static") / "austria.json"
CATALOG = "fuel-austria.json"
BASE_RELEASE = 1798193104  # OFF export 2026-12-25 10:05:04 UTC


def encode_market(rows):
    return json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


@lru_cache(maxsize=2)
def _snapshot(path, inode, modified):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 32_000_000:
        raise ValueError("invalid catalog file")
    raw = path.read_bytes()
    document = json.loads(raw)
    if not isinstance(document, dict) or not isinstance(document.get("products"), dict):
        raise ValueError("invalid catalog")
    rows = document["products"]
    if path != BASE:
        if (set(document) != {"source", "license", "released", "digest", "products"}
                or document["source"] != "Open Food Facts contributors" or document["license"] != "ODbL-1.0"
                or type(document["released"]) is not int or document["released"] <= BASE_RELEASE
                or len(rows) < 6500 or hashlib.sha256(encode_market(rows)).hexdigest() != document["digest"]):
            raise ValueError("invalid catalog release")
    return raw, rows, document.get("released", BASE_RELEASE), '"' + hashlib.sha256(raw).hexdigest() + '"'


def snapshot(path=BASE):
    info = path.stat()
    return _snapshot(path, info.st_ino, info.st_mtime_ns)


def current_snapshot():
    directory = os.environ.get("FUEL_CATALOG_DIR")
    if directory:
        try:
            return snapshot(Path(directory) / CATALOG)
        except (OSError, ValueError, RecursionError):
            pass
    return snapshot()


def austria():
    return current_snapshot()[1]


def lookup(database, *, query=None, code=None):
    path = Path(str(database) + ".products.sqlite3")
    if not path.is_file():
        return []
    with closing(sqlite3.connect(path.absolute().as_uri() + "?mode=ro&immutable=1", uri=True)) as conn:
        conn.execute("PRAGMA trusted_schema=OFF")
        if code is not None:
            rows = conn.execute("SELECT item FROM products WHERE code=?", (code,))
        else:
            words = re.findall(r"[^\W_]+", query[:160])[:8]
            if not words:
                return []
            terms = " AND ".join(f'"{word}"*' for word in words)
            rows = conn.execute("SELECT item FROM names JOIN products ON products.rowid=names.rowid "
                                "WHERE names MATCH ? ORDER BY rank LIMIT 12", (terms,))
        return [json.loads(row[0]) for row in rows]


def nutrient_limit(key):
    if key in {"protein", "carbs", "fat", "sugars", "fiber", "sat_fat"}:
        return 100
    return 1000 if key == "kcal" else 100000


def parse_product(row):
    from server import OFF_NUTRIENTS, finite_number, normalize_off_product
    code = (row.get("code") or "").strip()
    if not re.fullmatch("[0-9]{4,24}", code):
        return None
    nut = {field: row[field] for field in OFF_NUTRIENTS if row.get(field)}
    try:
        if any(finite_number(value) < 0 for value in nut.values()):
            return None
        if not {"energy-kcal_100g", "proteins_100g", "carbohydrates_100g", "fat_100g"} <= nut.keys():
            return None
        item = normalize_off_product({**row, "nutriments": nut}, catalog=True)
        if not item or len(item["name"]) > 300 or len(item["brand"]) > 300:
            return None
        for key, value in item["per100"].items():
            if finite_number(value) > nutrient_limit(key):
                return None
    except ValueError:
        return None
    return {**item, "source": "Open Food Facts", "foodId": "barcode:" + code}


def build(source, destination, country=None):
    """Build privately, publish only a complete new file, never replace any path."""
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        path = Path(tmp) / "products.sqlite3"
        opener = gzip.open if source.suffix == ".gz" else open
        with opener(source, "rt", encoding="utf-8-sig", newline="") as stream, closing(sqlite3.connect(path)) as conn:
            reader = csv.DictReader(stream, delimiter="\t", quoting=csv.QUOTE_NONE)
            conn.execute("CREATE TABLE products(code TEXT UNIQUE NOT NULL, item TEXT NOT NULL)")
            conn.execute("CREATE VIRTUAL TABLE names USING fts5(name,brand)")
            count = 0
            for row in reader:
                if country and country not in (row.get("countries_tags") or "").split(","):
                    continue
                product = parse_product(row)
                if not product:
                    continue
                result = conn.execute("INSERT OR IGNORE INTO products VALUES (?,?)",
                                      (product["code"], json.dumps(product, allow_nan=False)))
                if result.rowcount:
                    conn.execute("INSERT INTO names(rowid,name,brand) VALUES (?,?,?)",
                                 (result.lastrowid, product["name"], product["brand"]))
                    count += 1
            if not count:
                raise ValueError("no valid products matched")
            conn.commit()
            if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("product index validation failed")
        path.chmod(0o600)
        os.link(path, destination)
        return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="trusted OFF TSV or TSV.gz")
    parser.add_argument("destination", type=Path, help="new SQLite file")
    parser.add_argument("--country", help="exact countries_tags value, e.g. en:austria")
    args = parser.parse_args()
    print(f"Indexed {build(args.source, args.destination, args.country)} products")
