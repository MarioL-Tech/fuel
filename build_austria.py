"""Build the separate ODbL market snapshot from a local Open Food Facts export."""
import argparse
import csv
import gzip
import json
import re
from collections import Counter
from pathlib import Path

from products import parse_product

STORES = {"billa": "BILLA", "billa plus": "BILLA", "billa+": "BILLA",
          "spar": "SPAR", "eurospar": "SPAR", "interspar": "SPAR", "spar gourmet": "SPAR",
          "hofer": "Hofer", "hofer kg": "Hofer", "hofer vertriebs kg": "Hofer", "lidl": "Lidl"}
FIELDS = ["code", "product_name", "brands", "quantity", "stores", "serving_size",
          "energy-kcal_100g", "proteins_100g", "fat_100g", "carbohydrates_100g",
          "fiber_100g", "sugars_100g", "saturated-fat_100g", "sodium_100g"]


def valid_gtin(code):
    if not re.fullmatch(r"[0-9]{8}|[0-9]{12,14}", code) or len(set(code)) == 1:
        return False
    return sum(int(digit) * (3 if i % 2 else 1) for i, digit in enumerate(reversed(code))) % 10 == 0


def select(row):
    if not valid_gtin(row["code"]) or row["data_quality_errors_tags"]:
        return None
    if {"en:dietary-supplements", "en:bodybuilding-supplements", "en:beverages"} & set(row["categories_tags"].split(",")):
        return None
    if not any(ch.isalpha() for ch in row["product_name"]):
        return None
    # This export describes cocoa nibs with 88 g protein and 3.3 g fat.
    # Omit the disputed label rather than guessing a correction.
    if row["code"] == "4250696782629":
        return None
    # Fuel logs grams. Never infer a gram weight for a per-volume label.
    if not re.search(r"\d\s*(?:k?g|gramm)\b", row["quantity"], re.I):
        return None
    if re.search(r"\d\s*(?:[mcd]?l|liter)\b", " ".join(row[k] for k in ("product_name", "quantity", "serving_size")), re.I):
        return None
    if any(re.search(r"[@<>\x00-\x1f]|https?://|www\.", row[k], re.I)
           for k in ("product_name", "brands", "quantity")):
        return None
    if len(row["quantity"]) > 60:
        return None
    stores = {STORES[s] for tag in row["stores"].split(",") if (s := tag.strip().casefold()) in STORES}
    item = {key: row.get(key, "").strip() for key in FIELDS}
    if not re.fullmatch(r"\d{1,4}(?:[.,]\d+)?\s*g", item["serving_size"], re.I):
        item["serving_size"] = ""
    if not (product := parse_product(item)):
        return None
    nut = product["per100"]
    protein, carbs, fat = nut["protein"], nut["carbs"], nut["fat"]
    if (protein + carbs + fat > 102 or protein + carbs + fat + nut.get("fiber", 0) > 103
            or (not nut["kcal"] and protein + carbs + fat > 0) or nut.get("sugars", 0) > carbs + 1
            or nut.get("sat_fat", 0) > fat + 1 or nut.get("sodium_mg", 0) > 40000):
        return None
    estimate = 4 * (protein + carbs) + 9 * fat + 2 * nut.get("fiber", 0)
    if abs(nut["kcal"] - estimate) > max(30, 0.25 * estimate):
        return None
    portion = product["serving"]["g"]
    product["serving"]["g"] = round(portion, 1) if portion and 0.1 <= portion <= 2000 else None
    product["per100"] = {key: round(value, 4) for key, value in nut.items()}
    return {**product, "quantity": item["quantity"], "stores": sorted(stores), "market": "AT"}


def extract(source):
    csv.field_size_limit(16 * 1024 * 1024)
    opener = gzip.open if source.suffix == ".gz" else open
    with opener(source, "rt", encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter="\t", quoting=csv.QUOTE_NONE)
        header = next(reader)
        if not {*FIELDS, "data_quality_errors_tags", "countries_tags", "categories_tags"} <= set(header):
            raise ValueError("unexpected Open Food Facts header")
        country = header.index("countries_tags")
        records = {}
        for cells in reader:
            if len(cells) != len(header) or "en:austria" not in cells[country].split(","):
                continue
            row = select(dict(zip(header, cells)))
            if row:
                records.setdefault(row["code"], row)
    if not records:
        raise ValueError("no eligible products")
    return dict(sorted(records.items()))


def write(records, destination):
    with destination.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write('{"source":"Open Food Facts contributors","license":"ODbL-1.0","products":{\n')
        stream.write(",\n".join(json.dumps(code) + ":" + json.dumps(item, ensure_ascii=False,
                              allow_nan=False, separators=(",", ":")) for code, item in records.items()))
        stream.write("\n}}\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    rows = extract(args.source)
    write(rows, args.destination)
    print(len(rows), Counter(store for r in rows.values() for store in r["stores"]))
