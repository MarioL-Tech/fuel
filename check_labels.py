"""Generate synthetic OCR checks or score an unedited Fuel label response offline."""
import argparse
import base64
import hashlib
from decimal import Decimal
from pathlib import Path
import subprocess

from check_vision import score_files
import vision


# Printed columns and expected transcriptions are deliberately separate.
CASES = {
    "de-salt": (
        ("Nährwerte", "je 100 g", "je Portion (50 g)"),
        [
            ("Energie", "870 kJ / 208 kcal", "435 kJ / 104 kcal"),
            ("Fett", "8 g", "4 g"),
            ("davon gesättigt", "3 g", "1,5 g"),
            ("Kohlenhydrate", "22 g", "11 g"),
            ("davon Zucker", "0 g", "0 g"),
            ("Eiweiß", "12 g", "6 g"),
            ("Salz", "1,25 g", "0,625 g"),
        ],
        dict(kcal=208, fat=8, sat_fat=3, carbs=22, sugars=0, protein=12, salt_g=1.25),
    ),
    "en-sodium": (
        ("Nutrition facts", "per 100 g"),
        [
            ("Energy", "745 kJ / 178 kcal"),
            ("Fat", "6 g"),
            ("Saturated fat", "1.5 g"),
            ("Carbohydrates", "20 g"),
            ("Sugars", "< 0.5 g"),
            ("Fiber", "2 g"),
            ("Protein", "10 g"),
            ("Sodium", "500 mg"),
        ],
        dict(kcal=178, fat=6, sat_fat=1.5, carbs=20, fiber=2, protein=10, sodium_mg=500),
    ),
    "de-liquid": (
        ("Nährwerte", "je 100 ml"),
        [("Energie", "218 kJ / 52 kcal"), ("Fett", "2 g"),
         ("Kohlenhydrate", "6 g"), ("Eiweiß", "2,5 g")],
        None,
    ),
    "en-serving": (
        ("Nutrition facts", "per serving (50 g)"),
        [("Energy", "435 kJ / 104 kcal"), ("Fat", "4 g"),
         ("Carbohydrates", "11 g"), ("Protein", "6 g")],
        None,
    ),
    "en-serving-first": (
        ("Nutrition facts", "per serving (50 g)", "per 100 g"),
        [
            ("Energy", "410 kJ / 98 kcal", "820 kJ / 196 kcal"),
            ("Fat", "4 g", "8 g"),
            ("Saturated fat", "1.5 g", "—"),
            ("Carbohydrates", "11 g", "22 g"),
            ("Sugars", "0 g", "0 g"),
            ("Fiber", "1.75 g", "3.5 g"),
            ("Protein", "4.5 g", "9 g"),
            ("Sodium", "210 mg", "420 mg"),
        ],
        # Do not borrow the serving's saturated fat or double it.
        dict(kcal=196, fat=8, carbs=22, sugars=0, fiber=3.5, protein=9, sodium_mg=420),
    ),
    "de-units": (
        ("Nährwerte", "je 100 g"),
        [
            ("Energie", "820 kJ"),
            ("Fett", "8 g"),
            ("davon gesättigt", "3 g"),
            ("Kohlenhydrate", "22 g"),
            ("davon Zucker", "< 0,5 g"),
            ("Ballaststoffe", "3,5 g"),
            ("Eiweiß", "9 g"),
            ("Salz", "750 mg"),
        ],
        # The adapter requests printed kcal and grams of salt, not conversions.
        dict(kcal=None, fat=8, sat_fat=3, carbs=22, fiber=3.5, protein=9),
    ),
}


def render(case):
    heading, rows, _ = CASES[case]
    columns = (36, 460, 870) if len(heading) == 3 else (36, 460)
    width = 1260 if len(columns) == 3 else 900
    height = 140 + 80 * len(rows)
    cmd = ["magick", "-size", f"{width}x{height}", "xc:white", "-font", "DejaVu-Sans",
           "-fill", "black", "-pointsize", "39"]
    for x, text in zip(columns, heading, strict=True):
        cmd.extend(["-annotate", f"+{x}+70", text])
    cmd.extend(["-pointsize", "35"])
    for index, row in enumerate(rows):
        y = 110 + 80 * index
        cmd.extend(["-draw", f"rectangle 30,{y} {width - 30},{y + 1}"])
        for x, text in zip(columns, row, strict=True):
            cmd.extend(["-annotate", f"+{x}+{y + 55}", text])
    return subprocess.run(cmd + ["-strip", "-quality", "82", "jpeg:-"],
                          check=True, stdout=subprocess.PIPE, timeout=15).stdout


def compare(expected, actual):
    if expected is None:
        return [] if actual is None else ["unexpected per-100 g reading"]
    if actual is None:
        return ["missing per-100 g reading"]
    return [f"{key}: expected {expected.get(key)}, got {actual.get(key)}"
            for key in (*vision.MACROS, *vision.LABEL_EXTRA)
            if actual.get(key) != expected.get(key)]


def differences(case, actual):
    return compare(CASES[case][2], actual)


def label(document, *, reference=False):
    if not isinstance(document, dict) or set(document) != {"label"}:
        raise ValueError
    values = document["label"]
    if values is None:
        return None
    if not isinstance(values, dict) or "basis" in values:
        raise ValueError
    # Validate the API shape and macro sum with Fuel's usual numeric types.
    # Keep the original decimals for bounds, part/total checks and scoring.
    candidate = dict(values, basis="100g")
    for key, number in values.items():
        if isinstance(number, Decimal):
            if not 0 <= number <= vision.label_limit(key):
                raise ValueError
            candidate[key] = float(number)
    # Only the API's null label is an abstention, never a malformed object.
    if vision.result("label", candidate)["label"] is None:
        raise ValueError
    if reference:
        # Require explicit unknowns. Keep contradictory model readings scoreable.
        if set(values) != {*vision.MACROS, *vision.LABEL_EXTRA}:
            raise ValueError
        if values["salt_g"] is not None and values["sodium_mg"] is not None:
            raise ValueError
        for part, total in (("sugars", "carbs"), ("sat_fat", "fat")):
            if values[part] is not None and values[total] is not None and values[part] > values[total]:
                raise ValueError
    return values


def score(reference, response):
    expected, actual = label(reference, reference=True), label(response)
    errors = compare(expected, actual)
    return {"match": not errors, "differences": errors}


def check(case, model, image):
    payload = dict(task="label", language=case[:2], confirmed=True, model=model,
                   image=base64.b64encode(image).decode("ascii"))
    vision.validate_request(model, payload)
    answer = vision.analyze(model, payload)
    return differences(case, answer["label"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--preview", type=Path, help="create a new folder with all test JPEGs; no model")
    mode.add_argument("--send", choices=CASES, help="send one generated label to local Ollama")
    mode.add_argument("--score", type=Path, help="reference JSON; read a Fuel label response from stdin offline")
    parser.add_argument("--model", help="explicit local model for --send only")
    args = parser.parse_args()
    if bool(args.send) != (args.model is not None):
        parser.error("--model is required and allowed only with --send")
    if args.score:
        return score_files(args.score, "label", score)
    if args.send:
        vision.check_model(args.model)
    else:
        args.preview.mkdir(mode=0o700)
    for case in ([args.send] if args.send else CASES):
        image = render(case)
        print(case, hashlib.sha256(image).hexdigest(), flush=True)
        if args.preview:
            (args.preview / f"{case}.jpg").write_bytes(image)
            continue
        try:
            errors = check(case, args.model, image)
        except vision.Unavailable:
            print("Unavailable: no usable model response; not scored")
            return 2
        for error in errors:
            print(error)
        print(args.model, "MISMATCH" if errors else "MATCH")
        return int(bool(errors))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
