"""Rebuild Fuel's public bilingual food table from pinned local source files."""
import hashlib
import json
import math
from pathlib import Path
import sys

from generic_foods import GENERIC_FOODS

REVISION = "ca25a3056e4cb74db21e4da9e34e83171d024c50"
HASHES = {
    "de": "7d8fb9479ce0add277cc87a7d0491a6799636cc951028269cdd005a7480bb615",
    "en": "d4b933ca3e0f22ceed39edbd09e3a1dc231549c80efaa8799c2e5f5852c51a9f",
}
FIELDS = {
    "kcal": "calories", "protein": "proteins", "carbs": "carbohydrates", "fat": "fat",
    "fiber": "fiber", "sugars": "sugars", "sat_fat": "saturated-fat", "sodium_mg": "salt",
    "cholesterol_mg": "cholesterol", "potassium_mg": "potassium", "calcium_mg": "calcium",
    "magnesium_mg": "magnesium", "iron_mg": "iron", "zinc_mg": "zinc", "vitamin_c_mg": "vitamin-c",
    "vitamin_d_ug": "vitamin-d", "vitamin_b12_ug": "vitamin-b12",
}


def source(folder, language):
    raw = (folder / f"waistline_bls_{language}.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != HASHES[language]:
        raise ValueError(f"wrong {language} source, expected revision {REVISION}")
    return json.loads(raw)["foodList"]


def rows(folder):
    seen = set()
    for de, en in zip(source(folder, "de"), source(folder, "en"), strict=True):
        code = de["uniqueId"]
        if (code in seen or en["uniqueId"] != code or de["nutrition"] != en["nutrition"]
                or any(f["unit"] != "g" or f["portion"] != 100 or not f["name"] for f in (de, en))):
            raise ValueError(f"inconsistent source for {code}")
        seen.add(code)
        values = [de["nutrition"].get(key) for key in FIELDS.values()]
        if any(v is not None and (not math.isfinite(v) or v < 0) for v in values):
            raise ValueError(f"invalid value for {code}")
        if None in values[:4]:
            continue
        salt = values[7]
        if salt is not None:
            values[7] = round(salt * 1000 / 2.5, 6)
        yield [code, de["name"], en["name"], values]


def build(folder):
    records = list(rows(folder))
    if len(records) != 7090:
        raise ValueError("unexpected record count")
    def encode(item):
        return json.dumps(item, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    return ('{"fields":' + encode(list(FIELDS)) + ',"staples":' + encode(GENERIC_FOODS)
            + ',"bls":[\n' + ",\n".join(map(encode, records)) + "\n]}\n")


if __name__ == "__main__":
    Path(__file__).with_name("static").joinpath("foods.json").write_text(build(Path(sys.argv[1])), encoding="utf-8")
