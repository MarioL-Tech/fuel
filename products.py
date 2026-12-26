"""Optional, independently replaceable SQLite index of Open Food Facts TSV rows."""
import argparse
from contextlib import closing
import csv
from functools import lru_cache
import gzip
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile


@lru_cache(maxsize=1)
def austria():
    """Public snapshot only; personal and operator overrides stay separate."""
    with Path(__file__).with_name("static").joinpath("austria.json").open(encoding="utf-8") as source:
        return json.load(source)["products"]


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
        item = normalize_off_product({**row, "nutriments": nut})
        if not item or len(item["name"]) > 300 or len(item["brand"]) > 300:
            return None
        for key, value in item["per100"].items():
            limit = 100 if key in {"protein", "carbs", "fat", "sugars", "fiber", "sat_fat"} else 1000 if key == "kcal" else 100000
            if finite_number(value) > limit:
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
