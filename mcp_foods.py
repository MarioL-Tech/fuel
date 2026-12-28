"""Local MCP food matching. Only the public Core index is cached here."""
from functools import lru_cache
import json
import math
from pathlib import Path
import re
import unicodedata

import products

REGIONAL = {
    "semmel": "weizenbrotchen", "semmeln": "weizenbrotchen", "kaiserschmarrn": "kaiserschmarren",
    "erdapfel": "kartoffel", "erdapfeln": "kartoffeln", "marille": "aprikose", "paradeiser": "tomate",
    "faschiertes": "hackfleisch", "schlagobers": "schlagsahne", "topfen": "quark", "weizenmehl": "weizen mehl",
}
PREFERRED = {"schnitzel": "Y231322", "brotchen": "B511000", "raw rice": "C352000", "rice raw": "C352000"}
PREPARATIONS = {"roh", "raw", "gekocht", "cooked", "fried", "gebraten"}
RETAILERS = {"spar", "hofer", "billa", "lidl"}


def fold(text):
    text = unicodedata.normalize("NFD", text.lower().replace("ß", "ss"))
    return re.sub("[^a-z0-9]+", " ", re.sub("[\u0300-\u036f]", "", text)).strip()


def valid_query(text):
    return isinstance(text, str) and 2 <= len(text) <= 80 and text.isprintable() and len(fold(text)) >= 2


@lru_cache(maxsize=1)
def core():
    catalog = json.loads((Path(__file__).with_name("static") / "foods.json").read_bytes())
    index = []
    for row in catalog["staples"]:
        aliases = row["aliases_de"] + row["aliases_en"]
        terms = " ".join(map(fold, [row["name"], row["name_en"], *aliases]))
        index.append((terms, set(map(fold, aliases)), {
            "foodId": "staple:" + row["name_en"], "de": row["name"], "en": row["name_en"],
            "per100": row["per100"], "serving": {"g": row["serving"]}, "source": "USDA · Fuel",
        }))
    for code, de, en, values in catalog["bls"]:
        index.append((fold(de + " " + en), (), {
            "foodId": "bls:" + code, "de": de, "en": en,
            "per100": dict(zip(catalog["fields"], values)), "serving": {"g": 100},
            "source": "BLS 4.0 · Max Rubner-Institut 2025 · CC BY 4.0",
        }))
    return index


def _generic(query, language):
    # Match the browser's coreMatches, including explicit preparation words.
    words = " ".join(REGIONAL.get(word, word) for word in query.split()).split()
    preferred = "bls:" + PREFERRED.get(query, "")
    hits = []
    for terms, aliases, item in core():
        exact = query in aliases
        if not exact and not all(word in terms for word in words):
            continue
        tokens = terms.split()
        if any(word in PREPARATIONS and word not in tokens for word in words):
            continue
        score = 100 * exact + 50 * (item["foodId"] == preferred)
        for word in words:
            score += 8 if word in tokens else 4 if any(t.startswith(word) for t in tokens) else 0
        hits.append((-score, len(terms), item))
    hits.sort(key=lambda hit: hit[:2])
    return [dict(item, name=item[language]) for _, _, item in hits[:20]]


def _matches_terms(words, terms):
    return all(word in terms for word in words) and PREPARATIONS.intersection(words).issubset(terms.split())


def _market(query):
    try:
        catalog = products.austria()
    except (OSError, ValueError, RecursionError):
        return []
    if query in catalog:
        return [catalog[query]]
    words = query.split()
    stores = RETAILERS.intersection(words)
    hits = []
    for item in catalog.values():
        terms = fold(" ".join([item["name"], item["brand"], *item["stores"], item["code"]]))
        if not _matches_terms(words, terms):
            continue
        if not stores.issubset(store.lower() for store in item["stores"]):
            continue
        hits.append((not terms.startswith(query), len(item["name"]), item["code"], item))
    hits.sort(key=lambda hit: hit[:3])
    return [item for *_, item in hits[:32]]


def _number(value):
    return type(value) in (float, int) and math.isfinite(value) and value >= 0


def _project(item, personal, nutrients):
    # No recipe composition, notes, arbitrary metadata or returned mutable references.
    result = {key: item[key] for key in ("foodId", "name", "brand", "code") if isinstance(item.get(key), str)}
    result["source"] = "My foods" if personal else (
        "Open Food Facts · AT · ODbL 1.0" if item.get("market") == "AT" else item["source"])
    result["per100"] = {k: v for k, v in item["per100"].items() if k in nutrients and _number(v)}
    grams = item["serving"].get("g")
    if _number(grams) and grams > 0:
        result["serving_g"] = grams
    return result


def search(query, language, saved, targets):
    if not valid_query(query) or language not in ("de", "en"):
        raise ValueError
    normalized = fold(query)
    words = normalized.split()
    corrections = {f["foodId"]: f for f in saved}
    personal = []
    for food in saved:
        terms = fold(" ".join((food["name"], food["brand"], food["code"])))
        if _matches_terms(words, terms):
            personal.append(food)
    generic = [] if RETAILERS.intersection(words) else _generic(normalized, language)
    market = _market(normalized)
    ranked = {}
    for item in personal + generic + market:
        key = item["foodId"]
        ranked.setdefault(key, corrections.get(key, item))
    ordered = sorted(ranked.values(), key=lambda f: (f.get("code") != normalized, f["foodId"] not in corrections))
    nutrients = set(targets) - {"water"}
    top = ordered[:10]
    # Reserve one result for packaged food unless it would displace a correction.
    if market and len(ordered) > 10 and top[-1]["foodId"] not in corrections:
        market_ids = {f["foodId"] for f in market}
        if not any(f["foodId"] in market_ids for f in top):
            top[-1] = market[0]
    return {"foods": [_project(f, f["foodId"] in corrections, nutrients) for f in top]}
