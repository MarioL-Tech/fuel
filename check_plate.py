"""Offline release check: weighed reference file + unedited Fuel plate JSON on stdin."""
import argparse
import unicodedata
from decimal import Decimal

from check_vision import score_files
import vision


def normalized(name):
    return " ".join(unicodedata.normalize("NFC", name).casefold().split())


def milligrams(value, *, minimum):
    if type(value) not in (int, float, Decimal):
        raise ValueError
    amount = Decimal(str(value))
    if not amount.is_finite() or not 0 <= amount <= 5000 or amount != amount.quantize(Decimal("0.001")):
        raise ValueError
    result = int(amount * 1000)
    if result < minimum:
        raise ValueError
    return result


def grams(mg):
    return mg / 1000 if mg % 1000 else mg // 1000


def score(reference, response):
    """Match by predeclared names alone; never use measured mass to break ties."""
    if not isinstance(reference, list) or len(reference) > 12:
        raise ValueError
    aliases = {}
    weights = []
    for index, item in enumerate(reference):
        if not isinstance(item, dict) or set(item) != {"names", "grams", "tolerance_g"}:
            raise ValueError
        names = item["names"]
        if not isinstance(names, list) or not names:
            raise ValueError
        weights.append((milligrams(item["grams"], minimum=1), milligrams(item["tolerance_g"], minimum=0)))
        for name in names:
            # Only the name follows the suggestion schema. A scale can
            # resolve fractions of the model's one-gram increment.
            vision.result("plate", {"foods": [{"name": name, "grams": 1}]})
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
    for (measured, tolerance), numbers in zip(weights, hits):
        row = {"suggestions": numbers, "measured_g": grams(measured)}
        if len(numbers) != 1:
            row["status"] = "duplicate" if numbers else "missing"
        else:
            estimate = foods[numbers[0] - 1]["grams"]
            error = estimate * 1000 - measured
            row.update(estimated_g=estimate, error_g=grams(error),
                       error_pct=round(100 * error / measured, 2),
                       status="within" if abs(error) <= tolerance else "outside")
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
