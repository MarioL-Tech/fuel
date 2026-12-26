"""Offline release check: weighed reference file + unedited Fuel plate JSON on stdin."""
import argparse
import hashlib
import json
import sys
import unicodedata

import fuel_json
import vision


def normalized(name):
    return " ".join(unicodedata.normalize("NFC", name).casefold().split())


def score(reference, response):
    """Match by predeclared names alone; never use measured mass to break ties."""
    if not isinstance(reference, list) or len(reference) > 12:
        raise ValueError
    aliases = {}
    for index, item in enumerate(reference):
        if not isinstance(item, dict) or set(item) != {"names", "grams", "tolerance_g"}:
            raise ValueError
        names, tolerance = item["names"], item["tolerance_g"]
        if not isinstance(names, list) or not names or type(tolerance) is not int or not 0 <= tolerance <= 5000:
            raise ValueError
        for name in names:
            vision.result("plate", {"foods": [{"name": name, "grams": item["grams"]}]})
            key = normalized(name)
            if not key or key in aliases:
                raise ValueError
            aliases[key] = index

    hits = [[] for _ in reference]
    extras = []
    foods = vision.result("plate", response)["foods"]
    for number, food in enumerate(foods, 1):
        index = aliases.get(normalized(food["name"]))
        if index is None:
            extras.append(number)
        else:
            hits[index].append(number)

    rows = []
    for item, numbers in zip(reference, hits):
        row = {"suggestions": numbers, "measured_g": item["grams"]}
        if len(numbers) != 1:
            row["status"] = "duplicate" if numbers else "missing"
        else:
            estimate = foods[numbers[0] - 1]["grams"]
            error = estimate - item["grams"]
            row.update(estimated_g=estimate, error_g=error, error_pct=round(100 * error / item["grams"], 2),
                       status="within" if abs(error) <= item["tolerance_g"] else "outside")
        rows.append(row)
    return {"reference_order": rows, "extra_suggestions": extras,
            "match": not extras and all(row["status"] == "within" for row in rows)}


def read(stream):
    raw = stream.read(vision.MAX_RESPONSE + 1)
    if len(raw) > vision.MAX_RESPONSE:
        raise ValueError
    return fuel_json.decode(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference")
    args = parser.parse_args()
    try:
        with open(args.reference, "rb") as stream:
            reference, reference_hash = read(stream)
        response, response_hash = read(sys.stdin.buffer)
        report = score(reference, response)
    except (OSError, ValueError):
        print("Invalid or unavailable reference or plate response; not scored.", file=sys.stderr)
        return 2
    report.update(reference_sha256=reference_hash, response_sha256=response_hash)
    print(json.dumps(report, indent=2))
    return 0 if report["match"] else 1


if __name__ == "__main__":
    sys.exit(main())
