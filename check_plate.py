"""Offline release check: weighed reference file + unedited Fuel plate JSON on stdin."""
import argparse
import unicodedata

from check_vision import score_files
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference")
    args = parser.parse_args()
    return score_files(args.reference, "plate", score)


if __name__ == "__main__":
    raise SystemExit(main())
