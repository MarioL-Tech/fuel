#!/usr/bin/env python3
"""Fuel: dependency-free nutrition tracker service."""

from __future__ import annotations

import argparse
import base64
import difflib
import getpass
import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import secrets
import socket
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from contextlib import ExitStack, closing, nullcontext
from dataclasses import dataclass
from datetime import datetime, timedelta
from http import HTTPStatus
from http.client import HTTPException
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import backups
import db
import fuel_json
import fuel_auth
import provider_credentials
from generic_foods import find_generic_foods
import products
import vision

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_BODY = 1_000_000
DEFAULT_DATA_DIR = Path(os.environ.get("FUEL_DATA_DIR", Path.home() / "fuel-data"))
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "fuel.db"
DASHBOARD_PATH = Path(__file__).with_name("nutrition-overlay.html")
STATIC_ROOT = Path(__file__).with_name("static").resolve()
STATIC_TYPES = {
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".ico": "image/x-icon",
}
DATA_LOCK = threading.Lock()
PROVIDER_LOCK = threading.Lock()
PROVIDERS = ("openai", "anthropic", "google", "other")
OFF_CACHE_LOCK = threading.Lock()
OFF_CACHE: dict[tuple[str, str], tuple[float, Any]] = {}
OFF_CACHE_SECONDS = 15 * 60
OFF_MAX_RESPONSE = 4 * 1024 * 1024
OFF_BASE_URL = "https://world.openfoodfacts.org"
OFF_USER_AGENT = "Fuel/0.2 (self-hosted nutrition tracker; +https://github.com/MarioL-Tech/fuel)"

RDI_TARGETS: dict[str, int | float] = {
    "fiber": 30, "sodium_mg": 2300, "sugars": 50, "sat_fat": 20,
    "cholesterol_mg": 300, "potassium_mg": 3500, "calcium_mg": 1000,
    "iron_mg": 14, "magnesium_mg": 400, "zinc_mg": 11,
    "vitamin_c_mg": 100, "vitamin_d_ug": 15, "vitamin_b12_ug": 2.4,
}
DEFAULT_TARGETS: dict[str, int | float] = {
    "kcal": 2000, "protein": 150, "carbs": 200, "fat": 65, "water": 2500,
    **RDI_TARGETS,
}
DEFAULT_SETTINGS = {
    "timezone": "Europe/Vienna", "language": "en", "theme": "dark",
    "ai_provider": "none", "mcp_access": "disabled",
}
SETTING_CHOICES = {
    "language": {"de", "en"},
    "theme": {"dark", "light"},
    "ai_provider": {"none", "openai", "anthropic", "google", "other"},
    "mcp_access": {"disabled", "read-only", "read-write"},
}
ACTIVITY_LEVELS = {1.2, 1.375, 1.55, 1.725, 1.9}
PROFILE_FIELDS = {
    "age", "sex", "height_cm", "activity", "goal", "chronic_illness",
    "chronic_illness_note", "protein_per_kg", "weight_change_per_week",
}
MICRONUTRIENT_FIELDS = set(RDI_TARGETS)
RECALCULATED_TARGETS = {"kcal", "protein", "carbs", "fat"}
OFF_NUTRIENTS: dict[str, tuple[str, float]] = {
    "energy-kcal_100g": ("kcal", 1),
    "proteins_100g": ("protein", 1),
    "carbohydrates_100g": ("carbs", 1),
    "fat_100g": ("fat", 1),
    "fiber_100g": ("fiber", 1),
    "sodium_100g": ("sodium_mg", 1000),
    "sugars_100g": ("sugars", 1),
    "saturated-fat_100g": ("sat_fat", 1),
    "cholesterol_100g": ("cholesterol_mg", 1000),
    "potassium_100g": ("potassium_mg", 1000),
    "calcium_100g": ("calcium_mg", 1000),
    "iron_100g": ("iron_mg", 1000),
    "magnesium_100g": ("magnesium_mg", 1000),
    "zinc_100g": ("zinc_mg", 1000),
    "vitamin-c_100g": ("vitamin_c_mg", 1000),
    "vitamin-d_100g": ("vitamin_d_ug", 1_000_000),
    "vitamin-b12_100g": ("vitamin_b12_ug", 1_000_000),
}

@dataclass(frozen=True)
class RuntimeConfig:
    db_path: Path
    auth_dir: Path = DEFAULT_DATA_DIR / "auth"
    origin: str | None = None
    vision_model: str | None = None


def default_data() -> dict[str, Any]:
    return {
        "updated": time.strftime("%Y-%m-%d"),
        "targets": dict(DEFAULT_TARGETS),
        "profile": {},
        "settings": dict(DEFAULT_SETTINGS),
        "days": {},
        "favorites": [],
        "recent": [],
    }


def read_data(path: Path) -> dict[str, Any]:
    value = db.read_data(path)
    if not isinstance(value, dict) or not isinstance(value.get("days"), dict):
        raise ValueError("data store must contain an object with a days object")
    value["targets"] = {**DEFAULT_TARGETS, **value["targets"]}
    value["settings"] = {**DEFAULT_SETTINGS, **value["settings"]}
    if value["settings"].get("language") not in {"de", "en"}:
        value["settings"]["language"] = "en"
    value.setdefault("favorites", [])
    value.setdefault("recent", [])
    return value


class OffNotFound(Exception):
    """Open Food Facts has no product for the requested barcode."""


class OffUnavailable(Exception):
    """Open Food Facts could not serve the request."""


def fetch_off(path: str, query: dict[str, str] | None = None) -> dict[str, Any]:
    """Fetch a compact JSON response from Open Food Facts."""
    url = f"{OFF_BASE_URL}{path}"
    if query:
        url += "?" + urlencode(query)
    request = urllib.request.Request(url, headers={"User-Agent": OFF_USER_AGENT, "Accept": "application/json"})
    last_error: BaseException | None = None
    for attempt in range(2):
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                value = fuel_json.decode_http(response, OFF_MAX_RESPONSE)
            if not isinstance(value, dict):
                raise OffUnavailable
            return value
        except urllib.error.HTTPError as exc:
            exc.close()
            if exc.code == HTTPStatus.NOT_FOUND:
                raise OffNotFound from exc
            last_error = exc
        except (OSError, HTTPException, ValueError, OffUnavailable) as exc:
            last_error = exc
        if attempt == 0:
            time.sleep(1.5)
    raise OffUnavailable from last_error


def finite_number(value: Any) -> float:
    if isinstance(value, bool):
        raise ValueError("expected a finite number")
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("expected a finite number") from exc
    if not math.isfinite(number):
        raise ValueError("expected a finite number")
    return number


def _number(value: Any) -> float:
    try:
        return finite_number(value)
    except ValueError:
        return 0.0


def _iso_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def validate_profile(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError("profile must be an object")
    required = {"age", "sex", "height_cm", "activity", "goal"}
    if not required <= set(value):
        raise ValueError("profile requires age, sex, height_cm, activity, and goal")
    age = value["age"]
    if isinstance(age, bool) or not isinstance(age, (int, float)) or int(age) != age or not 1 <= int(age) <= 130:
        raise ValueError("age must be an integer between 1 and 130")
    sex = value["sex"]
    if sex not in {"male", "female", "other"}:
        raise ValueError("sex must be male, female, or other")
    height = _number(value["height_cm"])
    if height <= 0:
        raise ValueError("height_cm must be positive")
    activity = _number(value["activity"])
    if activity not in ACTIVITY_LEVELS:
        raise ValueError("activity must be one of 1.2, 1.375, 1.55, 1.725, or 1.9")
    goal = value["goal"]
    if goal not in {"lose", "maintain", "gain"}:
        raise ValueError("goal must be lose, maintain, or gain")
    chronic_illness = value.get("chronic_illness", False)
    if not isinstance(chronic_illness, bool):
        raise ValueError("chronic_illness must be a boolean")
    chronic_note = value.get("chronic_illness_note", "")
    if not isinstance(chronic_note, str) or len(chronic_note) > 20_000:
        raise ValueError("chronic_illness_note must be a string under 20000 characters")
    protein_per_kg = _number(value.get("protein_per_kg", 1.6))
    if protein_per_kg <= 0:
        raise ValueError("protein_per_kg must be positive")
    weight_change_per_week = value.get("weight_change_per_week", 0.0)
    if (isinstance(weight_change_per_week, bool)
            or not isinstance(weight_change_per_week, (int, float))
            or weight_change_per_week != weight_change_per_week
            or not 0 <= weight_change_per_week <= 3.0):
        raise ValueError("weight_change_per_week must be a number between 0 and 3")
    return {
        "age": int(age), "sex": sex, "height_cm": height, "activity": activity,
        "goal": goal, "chronic_illness": chronic_illness,
        "chronic_illness_note": chronic_note, "protein_per_kg": protein_per_kg,
        "weight_change_per_week": float(weight_change_per_week),
    }


def calculate_targets(profile: dict[str, Any], weight_kg: float,
                      current_targets: dict[str, Any] | None = None) -> dict[str, int | float]:
    """Calculate daily nutrition targets using Mifflin-St Jeor."""
    weight = float(weight_kg)
    if weight <= 0:
        raise ValueError("weight must be positive")
    sex_adjustment = {"male": 5, "female": -161, "other": -100}[profile["sex"]]
    bmr = 10 * weight + 6.25 * float(profile["height_cm"]) - 5 * int(profile["age"]) + sex_adjustment
    rate = float(profile.get("weight_change_per_week", 0.0))
    adjustment = {"lose": -1, "maintain": 0, "gain": 1}[profile["goal"]] * rate * 7700 / 7
    kcal = max(1200, round(bmr * float(profile["activity"]) + adjustment))
    protein = max(60, round(float(profile.get("protein_per_kg", 1.6)) * weight))
    fat = round(0.28 * kcal / 9)
    carbs = max(0, round((kcal - protein * 4 - fat * 9) / 4))
    return {**DEFAULT_TARGETS, **(current_targets or {}),
            "kcal": kcal, "protein": protein, "carbs": carbs, "fat": fat}


def latest_weight(days: dict[str, Any]) -> float | None:
    for date in sorted(days, reverse=True):
        day = days.get(date)
        if isinstance(day, dict) and day.get("weight") not in (None, ""):
            weight = _number(day["weight"])
            if weight > 0:
                return weight
    return None


def normalize_off_nutriments(nutriments: dict[str, Any], *, catalog=False) -> dict[str, float]:
    # Omit unknown readings. A zero is a measurement in pattern analysis.
    result = {}
    for source, (target, multiplier) in OFF_NUTRIENTS.items():
        raw = nutriments.get(source)
        if raw in (None, ""):
            continue
        try:
            amount = finite_number(raw) * multiplier
        except ValueError:
            continue
        if catalog:
            # Keep the existing TSV snapshot format and its row-level checks.
            result[target] = amount if target in {"kcal", "protein", "carbs", "fat"} else round(amount, 1)
            continue
        if not 0 <= amount <= products.nutrient_limit(target):
            continue
        # Converting grams to mg or µg must not round small positives to zero.
        result[target] = amount if multiplier == 1 else float(format(amount, ".15g"))
    return result


_FOLD_CHARS = str.maketrans({"ä": "a", "ö": "o", "ü": "u", "ß": "ss"})


def rank_search_results(query: str, results: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Re-rank OFF search results so unbranded generic foods surface.

    Open Food Facts ranks by brand popularity, so generic entries (e.g.
    "Bananes", "Vollmilch") get buried under branded processed products. We
    fetch a larger page and re-rank: products whose name matches the query
    tokens (with German umlaut and plural tolerance) come first, unbranded
    products win ties, and anything that matches nothing keeps OFF's order.
    """
    if not results:
        return results
    tokens = [t for t in re.findall(r"[a-z0-9]+", query.casefold()) if t]
    if not tokens:
        return results
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for item in results:
        key = str(item.get("code") or "").strip() or str(item.get("name") or "").casefold()
        if key and key in seen:
            continue
        seen.add(key)
        unique.append(item)
    if not unique:
        return results
    scored: list[tuple[int, int, int, dict[str, Any]]] = []
    for index, item in enumerate(unique):
        words = [w for w in re.findall(r"[a-z0-9]+", str(item.get("name") or "").casefold().translate(_FOLD_CHARS)) if w]
        matched = 0
        for token in tokens:
            folded = token.translate(_FOLD_CHARS)
            if any(folded in w or (len(token) >= 5 and folded[:5] in w)
                   or difflib.SequenceMatcher(None, folded, w).ratio() >= 0.72
                   for w in words):
                matched += 1
        if matched == 0:
            continue
        scored.append((-matched, 0 if not str(item.get("brand") or "").strip() else 1, index, item))
    if not scored:
        return unique
    ordered = [entry[3] for entry in sorted(scored)]
    return (ordered + [item for item in unique if item not in ordered])[:20]


def normalize_off_product(product: Any, *, catalog=False) -> dict[str, Any] | None:
    if not isinstance(product, dict):
        return None
    name = str(product.get("product_name") or "").strip()
    if not name:
        return None
    raw_nutriments = product.get("nutriments")
    nutriments: dict[str, Any] = raw_nutriments if isinstance(raw_nutriments, dict) else {}
    serving = product.get("serving_quantity")
    if serving in (None, ""):
        match = re.match(r"^\s*(\d+(?:[.,]\d+)?)\s*g\b", str(product.get("serving_size") or ""), re.I)
        serving = match.group(1).replace(",", ".") if match else None
    serving_g = _number(serving) if serving not in (None, "") else None
    if serving_g is not None and serving_g <= 0:
        serving_g = None
    return {
        "name": name,
        "brand": str(product.get("brands") or "").strip(),
        "code": str(product.get("code") or "").strip(),
        "per100": normalize_off_nutriments(nutriments, catalog=catalog),
        "serving": {"g": serving_g},
    }


def cached_off(kind: str, key: str, loader: Any) -> Any:
    cache_key = (kind, key)
    now = time.monotonic()
    with OFF_CACHE_LOCK:
        cached = OFF_CACHE.get(cache_key)
        if cached and cached[0] > now:
            return cached[1]
        OFF_CACHE.pop(cache_key, None)
    value = loader()
    if value is not None:
        with OFF_CACHE_LOCK:
            OFF_CACHE[cache_key] = (now + OFF_CACHE_SECONDS, value)
    return value


def validate_date(value: Any) -> str:
    if not isinstance(value, str) or not DATE_RE.fullmatch(value):
        raise ValueError("date must use YYYY-MM-DD")
    time.strptime(value, "%Y-%m-%d")
    return value


def bridge_window(date: str, timezone: str) -> dict[str, str]:
    """Mirror Bridge's atStartOfDay: earlier overlap, first instant after a gap."""
    validate_settings({"timezone": timezone})
    zone = ZoneInfo(timezone)
    midnight = datetime.fromisoformat(date)

    def boundary(day):
        local = day.replace(tzinfo=zone)
        stamp = int(local.timestamp())
        actual = datetime.fromtimestamp(stamp, zone)
        if actual != local:
            # Midnight can be inside (not just at the start of) a gap.
            low = int(local.replace(fold=1).timestamp())
            while stamp - low > 1:
                mid = (low + stamp) // 2
                if datetime.fromtimestamp(mid, zone).date() < day.date():
                    low = mid
                else:
                    stamp = mid
            actual = datetime.fromtimestamp(stamp, zone)
        return actual

    start = boundary(midnight)
    end = boundary(midnight + timedelta(days=1))
    if start.date() != midnight.date() or start >= end:
        raise ValueError("unavailable calendar day")
    return {"date": date, "timezone": timezone, "start": start.isoformat(), "end": end.isoformat()}


def validate_item(item: Any) -> None:
    if not isinstance(item, dict):
        raise ValueError("each food item must be an object")
    per100 = item.get("per100")
    for source in (item, {} if per100 is None else per100):
        if not isinstance(source, dict):
            raise ValueError("per100 must be an object")
        for key in {"kcal", "protein", "carbs", "fat", *MICRONUTRIENT_FIELDS}:
            if source.get(key) not in (None, ""):
                finite_number(source[key])


def validate_personal_food(food):
    if not isinstance(food, dict) or set(food) - {"recipe"} != {"foodId", "name", "brand", "code", "serving", "per100"}:
        raise ValueError("invalid personal food")
    if any(not isinstance(food[k], str) or len(food[k]) > 300 for k in ("foodId", "name", "brand", "code")):
        raise ValueError("invalid food label")
    key, code = food["foodId"], food["code"]
    if not food["name"].strip() or not re.fullmatch(r"(bls|staple|custom|barcode):.+", key):
        raise ValueError("invalid food identity")
    if code or key.startswith("barcode:"):
        if not re.fullmatch("[0-9]{1,24}", code) or key != "barcode:" + code:
            raise ValueError("invalid food barcode")
    serving = food["serving"]
    if (not isinstance(serving, dict) or set(serving) != {"g"}
            or not isinstance(serving["g"], (int, float)) or not 0 < finite_number(serving["g"]) <= 100000):
        raise ValueError("invalid serving")
    macros = {"kcal", "protein", "carbs", "fat"}
    if "recipe" in food:
        recipe = food["recipe"]
        if (not key.startswith("custom:") or not isinstance(recipe, dict)
                or set(recipe) != {"yield", "ingredients"} or not isinstance(recipe["yield"], (float, int))
                or not 0 < finite_number(recipe["yield"]) <= 100000 or not isinstance(recipe["ingredients"], list)
                or not 1 <= len(recipe["ingredients"]) <= 100):
            raise ValueError("invalid recipe")
        for item in recipe["ingredients"]:
            if (not isinstance(item, dict) or set(item) != {"name", "g"} or not isinstance(item["name"], str)
                    or not 1 <= len(item["name"]) <= 300 or not isinstance(item["g"], (int, float))
                    or not 0 < finite_number(item["g"]) <= 100000):
                raise ValueError("invalid ingredient")
    values = food["per100"]
    if not isinstance(values, dict) or not macros <= values.keys() <= macros | MICRONUTRIENT_FIELDS:
        raise ValueError("invalid food nutrients")
    for nutrient, value in values.items():
        limit = 1000 if nutrient == "kcal" else 100 if nutrient in macros else 100000
        if not isinstance(value, (int, float)) or not 0 <= finite_number(value) <= limit:
            raise ValueError("invalid value per 100 g")


def same_json_record(a, b):
    """Browser JSON round-trips 1.0 as 1, but never true as 1."""
    # Imported meal metadata can nest deeper than recursive generators allow.
    pending = [(a, b)]
    while pending:
        left, right = pending.pop()
        if type(left) in (float, int):
            if type(right) not in (float, int) or left != right:
                return False
        elif type(left) is not type(right):
            return False
        elif isinstance(left, dict):
            if left.keys() != right.keys():
                return False
            pending.extend((left[k], right[k]) for k in left)
        elif isinstance(left, list):
            if len(left) != len(right):
                return False
            pending.extend(zip(left, right))
        elif left != right:
            return False
    return True


def validate_meal(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or not isinstance(value.get("name"), str) or not value["name"].strip():
        raise ValueError("meal must be an object with a non-empty name")
    if "items" in value and not isinstance(value["items"], list):
        raise ValueError("meal items must be an array")
    for item in value.get("items", []):
        validate_item(item)
    return value


def validate_steps(steps):
    if type(steps) is not int or not 0 <= steps <= 1_000_000:
        raise ValueError("invalid step count")


def validate_sleep(entry):
    if not isinstance(entry, dict) or set(entry) != {"minutes", "quality"}:
        raise ValueError("invalid sleep entry")
    minutes, quality = entry["minutes"], entry["quality"]
    if type(minutes) is not int or not 0 <= minutes <= 1440:
        raise ValueError("sleep duration must be in whole minutes")
    if quality is not None and (type(quality) is not int or not 1 <= quality <= 5 or minutes == 0):
        raise ValueError("invalid sleep quality")


def validate_wellbeing(entry):
    ratings = ("energy", "fatigue", "exertion")
    if not isinstance(entry, dict) or set(entry) != {*ratings, "pem"}:
        raise ValueError("invalid daily check-in")
    for key in ratings:
        value = entry[key]
        if value is not None and (type(value) is not int or not 0 <= value <= 10):
            raise ValueError("ratings must be integers from 0 to 10 or null")
    if entry["pem"] not in (None, "yes", "no", "unsure"):
        raise ValueError("invalid PEM response")
    if all(value is None for value in entry.values()):
        raise ValueError("empty check-in")


def validate_attack(date, key, entry):
    if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key):
        raise ValueError("invalid attack key")
    fields = {"start", "end", "timezone", "pain", "aura", "triggers", "medication"}
    if not isinstance(entry, dict) or set(entry) != fields:
        raise ValueError("invalid attack fields")
    validate_settings({"timezone": entry["timezone"]})
    zone = ZoneInfo(entry["timezone"])
    if not isinstance(entry["start"], str):
        raise ValueError("invalid attack start")
    start = date + "T" + entry["start"]
    end = entry["end"]
    for stamp in [start] if end is None else [start, end]:
        if not isinstance(stamp, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}", stamp):
            raise ValueError("invalid attack timestamp")
        # Python 3.14 normalizes 24:00 to the next date, but the diary
        # indexes attacks and compares their times using the original text.
        validate_clock(stamp[11:])
        local = datetime.fromisoformat(stamp).replace(tzinfo=zone)
        if datetime.fromtimestamp(local.timestamp(), zone) != local:
            raise ValueError("nonexistent local time")
    if end is not None and end <= start:
        raise ValueError("attack end must follow start")
    if entry["pain"] is not None and (type(entry["pain"]) is not int or not 0 <= entry["pain"] <= 10):
        raise ValueError("invalid attack pain")
    if entry["aura"] is not None and not isinstance(entry["aura"], bool):
        raise ValueError("invalid aura")
    if any(not isinstance(entry[k], str) or len(entry[k]) > 1000 for k in ("triggers", "medication")):
        raise ValueError("invalid attack notes")


def validate_weekly(key, value):
    if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key):
        raise ValueError("invalid schedule id")
    validate_clock(value["time"])
    weekdays = value["weekdays"]
    if (not isinstance(weekdays, list) or not 1 <= len(weekdays) <= 7
            or any(type(day) is not int or not 1 <= day <= 7 for day in weekdays)
            or len(set(weekdays)) != len(weekdays)):
        raise ValueError("invalid weekdays")


def schedule_copies(plans, value):
    """Weekday order has no meaning; all other details, including portion order, do."""
    def ordered(plan):
        return {**plan, "weekdays": sorted(plan["weekdays"])}

    match = ordered(value)
    return sum(same_json_record(ordered(plan), match) for plan in plans.values())


def validate_clock(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value):
        raise ValueError("invalid time")


def validate_medication(value):
    for field in ("name", "dose"):
        text = value[field]
        if not isinstance(text, str) or not text.strip() or len(text) > 120 or not text.isprintable():
            raise ValueError("invalid medication or dose")


def validate_medication_plan(key, value):
    if not isinstance(value, dict) or set(value) != {"name", "dose", "time", "weekdays", "start", "end"}:
        raise ValueError("invalid medication schedule")
    validate_weekly(key, value)
    validate_medication(value)
    validate_date(value["start"])
    if value["end"] is not None and validate_date(value["end"]) < value["start"]:
        raise ValueError("invalid schedule range")


def validate_dose(date, key, value):
    fields = {"name", "dose", "time", "timezone", "scheduled", "status", "effect", "note"}
    if (not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key)
            or not isinstance(value, dict) or set(value) != fields):
        raise ValueError("invalid dose entry")
    validate_medication(value)
    validate_settings({"timezone": value["timezone"]})
    if value["scheduled"] is not None:
        validate_clock(value["scheduled"])
    if not isinstance(value["note"], str) or len(value["note"]) > 1000:
        raise ValueError("invalid dose note")
    if value["status"] == "skipped":
        if value["effect"] is not None or value["time"] is not None:
            raise ValueError("no actual time or effect for skipped doses")
    elif value["status"] == "taken":
        if value["effect"] not in (None, "none", "partial", "helped", "unsure"):
            raise ValueError("invalid reported effect")
        validate_clock(value["time"])
        zone = ZoneInfo(value["timezone"])
        local = datetime.fromisoformat(date + "T" + value["time"]).replace(tzinfo=zone)
        if datetime.fromtimestamp(local.timestamp(), zone) != local:
            raise ValueError("nonexistent local time")
    else:
        raise ValueError("choose a dose status")


def private_routine_portion(item):
    """Match privateRoutinePortion in static/routines.js, never write this projection back."""
    def amounts(source):
        return {key: finite_number(source[key]) for key in {"kcal", "protein", "carbs", "fat", *MICRONUTRIENT_FIELDS}
                if source.get(key) not in (None, "")}

    portion = amounts(item)
    for key in ("name", "brand", "qty", "code", "source", "foodId"):
        if isinstance(item.get(key), str):
            portion[key] = item[key]
    if isinstance(item.get("override"), bool):
        portion["override"] = item["override"]
    if isinstance(item.get("per100"), dict):
        portion["per100"] = amounts(item["per100"])
    serving = item.get("serving")
    if isinstance(serving, dict) and type(serving.get("g")) in (int, float):
        portion["serving"] = {"g": serving["g"]}
    return portion


def resized_portion(item, grams, *, routine=False):
    """Scale only an unadjusted, reproducible gram portion from its saved reference."""
    qty = item.get("qty")
    # Routine reviews normalize legacy numeric strings. Use the reviewed
    # numbers for arithmetic, but keep the full stored reference and metadata.
    values = private_routine_portion(item) if routine else item
    ref = values.get("per100")
    if (item.get("override", False) is not False or not isinstance(ref, dict)
            or not isinstance(qty, str) or not re.fullmatch(r"[0-9]{1,6}(?:\.[0-9])? g", qty)
            or type(grams) not in (int, float) or not 0.1 <= grams <= 100000
            or not float(grams * 10).is_integer()):
        raise ValueError("invalid gram correction")
    old = float(qty[:-2])
    if not 0.1 <= old <= 100000 or old == grams:
        raise ValueError("invalid original quantity")
    amounts = {}
    for key in {"kcal", "protein", "carbs", "fat", *MICRONUTRIENT_FIELDS}:
        base, amount = ref.get(key), values.get(key)
        if base is None and amount is None:
            continue
        if (type(base) not in (int, float) or type(amount) not in (int, float)
                or not 0 <= base <= products.nutrient_limit(key) or amount != base * (old / 100)):
            raise ValueError("inconsistent portion reference")
        amounts[key] = base * (grams / 100)
        if base and (not amount or not amounts[key]):
            raise ValueError("portion too small")
    if not amounts:
        raise ValueError("missing portion reference")
    return dict(item, qty=f"{grams:.1f} g", **amounts)


def selected_portions(items, selection, *, routine=False):
    """Keep full original records and append only reviewed portion fields."""
    keep, additions = selection["keep"], selection.get("add", [])
    if (not isinstance(keep, list) or not isinstance(additions, list) or
            not 1 <= len(keep) + len(additions) <= 100 or
            any(type(i) is not int or not 0 <= i < len(items) for i in keep)
            or sorted(set(keep)) != keep):
        raise ValueError("invalid portion selection")
    for item in additions:
        validate_item(item)
        if (not isinstance(item.get("name"), str) or not item["name"].strip()
                or not same_json_record(item, private_routine_portion(item))):
            raise ValueError("invalid additional portion")
    resize = selection.get("resize", {})
    if not isinstance(resize, dict) or not resize.keys() <= {str(i) for i in keep}:
        raise ValueError("invalid portion correction")
    return [resized_portion(items[i], resize[str(i)], routine=routine) if str(i) in resize else items[i]
            for i in keep] + additions


def validate_routine(key, value):
    if not isinstance(value, dict) or set(value) != {"name", "time", "weekdays", "items"}:
        raise ValueError("invalid routine")
    validate_weekly(key, value)
    validate_meal(value)
    if (len(value["name"]) > 120
            or not 1 <= len(value["items"]) <= 100
            or len(json.dumps(value)) > 300_000):
        raise ValueError("invalid routine details")


def validate_import(value: Any) -> int:
    """Check nested records and compute the summary before touching the destination."""
    if not isinstance(value, dict) or not isinstance(value.get("days"), dict):
        raise ValueError("JSON data must be an object containing a days object")
    for key in ("profile", "targets", "settings"):
        if not isinstance(value.get(key, {}), dict):
            raise ValueError(f"{key} must be an object")
    for key in ("favorites", "recent"):
        if not isinstance(value.get(key, []), list):
            raise ValueError(f"{key} must be an array")
    for meal in value.get("favorites", []):
        validate_meal(meal)
    routines = value.get("routines", {})
    if not isinstance(routines, dict):
        raise ValueError("routines must be an object")
    for key, routine in routines.items():
        validate_routine(key, routine)
    plans = value.get("medicationPlans", {})
    if not isinstance(plans, dict):
        raise ValueError("medicationPlans must be an object")
    for key, plan in plans.items():
        validate_medication_plan(key, plan)
    for item in value.get("recent", []):
        validate_item(item)
    foods = value.get("myFoods", [])
    if not isinstance(foods, list):
        raise ValueError("myFoods must be a list")
    for food in foods:
        validate_personal_food(food)
    if len({food["foodId"] for food in foods}) != len(foods):
        raise ValueError("duplicate personal food")
    count = 0
    for date, day in value["days"].items():
        validate_date(date)
        if not isinstance(day, dict) or not isinstance(day.get("meals", []), list):
            raise ValueError("expected a day object with an optional meals array")
        if "wellbeing" in day:
            validate_wellbeing(day["wellbeing"])
        if "sleep" in day:
            validate_sleep(day["sleep"])
        if "steps" in day:
            validate_steps(day["steps"])
        attacks = day.get("attacks", {})
        if not isinstance(attacks, dict):
            raise ValueError("attacks must be an object")
        for key, entry in attacks.items():
            validate_attack(date, key, entry)
        doses = day.get("doses", {})
        if not isinstance(doses, dict):
            raise ValueError("doses must be an object")
        for key, entry in doses.items():
            validate_dose(date, key, entry)
        for key in ("weight", "water"):
            if day.get(key) not in (None, ""):
                finite_number(day[key])
        for meal in day.get("meals", []):
            validate_meal(meal)
            count += 1
    # Match SQLite TEXT encoding before migration publishes a new backup.
    # JSON escapes can otherwise introduce lone surrogates even in UTF-8 input.
    try:
        json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("invalid JSON") from None
    return count


def validate_settings(payload: dict[str, Any]) -> None:
    for key, choices in SETTING_CHOICES.items():
        if key in payload and (not isinstance(payload[key], str) or payload[key] not in choices):
            raise ValueError(f"invalid {key}")
    if "timezone" in payload:
        timezone = payload["timezone"]
        if (not isinstance(timezone, str) or not timezone.strip() or len(timezone) > 100
                or not re.fullmatch(r"[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)*", timezone)):
            raise ValueError("timezone must be a valid IANA timezone name")
        try:
            ZoneInfo(timezone)
        except ZoneInfoNotFoundError as exc:
            raise ValueError("timezone must be a valid IANA timezone name") from exc


def validate_snapshot(data: dict[str, Any]) -> None:
    validate_import(data)
    if data["profile"]:
        validate_profile(data["profile"])
    for key in DEFAULT_TARGETS.keys() | {"weightGoal"}:
        if key in data["targets"] and finite_number(data["targets"][key]) < 0:
            raise ValueError("negative nutrition target")
    validate_settings(data["settings"])
    for day in data["days"].values():
        if not isinstance(day.get("note", ""), str):
            raise ValueError("invalid diary note")
        symptoms = day.get("symptoms", {})
        if not isinstance(symptoms, dict):
            raise ValueError("invalid symptoms")
        for key, value in symptoms.items():
            if key == "pain":
                if not 0 <= finite_number(value) <= 10:
                    raise ValueError("invalid pain level")
            elif not isinstance(value, bool):
                raise ValueError("invalid symptom flag")


UNDO_SECONDS = 30


def weight_state(data):
    weights = {date: day["weight"] for date, day in data["days"].items() if "weight" in day}
    return [weights, data["profile"], data["targets"]]


def validate_weight_targets(expected):
    if not isinstance(expected, dict) or expected.keys() != RECALCULATED_TARGETS:
        raise ValueError("invalid target comparison")


def recalculated_targets(data):
    return {key: data["targets"][key] for key in RECALCULATED_TARGETS}


def recalculated_targets_match(data, expected):
    return same_json_record(recalculated_targets(data), expected)


def recalculate_weight(data):
    if data["profile"] and (weight := latest_weight(data["days"])) is not None:
        profile = validate_profile(data["profile"])
        data["targets"] = calculate_targets(profile, weight, data["targets"])
        return True
    return False


@dataclass
class Deletion:
    date: str
    index: int | None
    removed: Any
    previous_targets: dict | None
    after: str
    identifier: str
    expires: float

    def in_time(self):
        return fuel_auth.elapsed_seconds() < self.expires

    def restore(self, data):
        day = data["days"].get(self.date)
        if day is None:
            return False
        if self.index is None:
            if backups.digest(weight_state(data)) != self.after:
                return False
            day["weight"] = self.removed
            data["targets"] = self.previous_targets
        else:
            if backups.digest(day.get("meals")) != self.after:
                return False
            day["meals"].insert(self.index, self.removed)
        return True


def delete_entry(data, payload):
    date = validate_date(payload.get("date"))
    kind = payload.get("kind")
    keys = {"date", "kind", "expected"}
    if kind == "meal":
        keys.add("index")
        if "copies" in payload:
            keys.add("copies")
            if type(payload["copies"]) is not int or payload["copies"] < 1:
                raise ValueError("invalid meal count")
    elif kind == "weight" and "expectedTargets" in payload:
        keys.add("expectedTargets")
        validate_weight_targets(payload["expectedTargets"])
    if kind not in ("meal", "weight") or set(payload) != keys:
        raise ValueError("invalid diary deletion")
    day = data["days"].get(date, {})
    index = payload.get("index")
    previous = None
    if kind == "meal":
        meals = day.get("meals", [])
        if (type(index) is not int or not 0 <= index < len(meals)
                or not same_json_record(meals[index], payload["expected"])):
            return None
        # A previous deletion can slide an identical neighbour into this
        # slot. Count the complete records, not just titles or calories.
        if ("copies" in payload and
                sum(same_json_record(m, payload["expected"]) for m in meals) != payload["copies"]):
            return None
        removed = meals.pop(index)
        after = backups.digest(meals)
    else:
        if ("weight" not in day or not same_json_record(day["weight"], payload["expected"])
                or ("expectedTargets" in payload and not recalculated_targets_match(data, payload["expectedTargets"]))):
            return None
        removed = day.pop("weight")
        previous = data["targets"]
        recalculate_weight(data)
        after = backups.digest(weight_state(data))
    return Deletion(date, index, removed, previous, after, secrets.token_hex(16),
                    fuel_auth.elapsed_seconds() + UNDO_SECONDS)


def dashboard_policy(document: bytes) -> str:
    # Hash only the literal inline blocks of the trusted, static app shell.
    # The browser normalizes line endings before checking script hashes.
    normalized = document.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
    scripts = re.findall(rb"<script>(.*?)</script>", normalized, re.DOTALL)
    hashes = " ".join(
        "'sha256-" + base64.b64encode(hashlib.sha256(script).digest()).decode("ascii") + "'"
        for script in scripts
    )
    return (
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; "
        f"script-src 'self' {hashes}; script-src-attr 'none'; "
        "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "
        "connect-src 'self'; worker-src 'self'; manifest-src 'self'; media-src 'self' blob:"
    )


class FuelHandler(BaseHTTPRequestHandler):
    server_version = "Fuel/0.1"

    @property
    def config(self) -> RuntimeConfig:
        return self.server.config  # type: ignore[attr-defined]

    def log_message(self, fmt: str, *args: Any) -> None:
        # Request targets and parser errors can contain credentials or personal data.
        pass

    def parse_request(self) -> bool:
        if not super().parse_request():
            return False
        path = self._path()
        if path != "/api" and not path.startswith("/api/"):
            return True
        origin = self.server.origin  # type: ignore[attr-defined]
        if (self.headers.get_all("Host") != [urlsplit(origin).netloc]
                or len(self.headers.get_all("Origin", [])) > 1
                or (self.headers.get("Origin") is not None and self.headers.get("Origin") != origin)
                or (self.command not in ("GET", "HEAD") and self.headers.get("Origin") != origin)):
            self.close_connection = True
            self._error(HTTPStatus.FORBIDDEN, "invalid host or origin")
            return False
        store = self.server.auth  # type: ignore[attr-defined]
        if not store.initialized():
            self.close_connection = True
            self._error(HTTPStatus.SERVICE_UNAVAILABLE, "authentication unavailable")
            return False
        if path == "/api/auth/login" and self.command == "POST":
            return True
        try:
            cookies = SimpleCookie()
            cookies.load(self.headers.get("Cookie", ""))
            token = cookies["fuel_session"].value if "fuel_session" in cookies else ""
            csrf = store.session(token)
        except (CookieError, sqlite3.Error, OSError, ValueError):
            csrf, token = None, ""
        if not csrf:
            self.close_connection = True
            self._error(HTTPStatus.UNAUTHORIZED, "authentication required")
            return False
        self.auth_token, self.csrf_token = token, csrf
        if (self.command not in ("GET", "HEAD") and
                (len(self.headers.get_all("X-CSRF-Token", [])) != 1 or
                 not hmac.compare_digest(self.headers.get("X-CSRF-Token", "").encode("utf-8"), csrf.encode("utf-8")))):
            self.close_connection = True
            self._error(HTTPStatus.FORBIDDEN, "invalid CSRF token")
            return False
        return True

    def _cookie(self, token: str, max_age: int | None) -> str:
        secure = "; Secure" if self.server.origin.startswith("https://") else ""  # type: ignore[attr-defined]
        age = f"; Max-Age={max_age}" if max_age is not None else ""
        return f"fuel_session={token}; Path=/; HttpOnly; SameSite=Strict{age}{secure}"

    def send_error(self, code: int, message: str | None = None, explain: str | None = None) -> None:
        self.close_connection = True
        self._error(code, "request rejected")

    def _path(self) -> str:
        return urlsplit(self.path).path

    def _send(self, status: int, body: bytes, content_type: str, headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self._finish_response(body)

    def _finish_response(self, body: bytes = b"") -> None:
        # A disconnected peer cannot receive a second error response.
        # Keep this separate from storage failures: a save may have committed.
        try:
            self.end_headers()
            if body:
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True

    def _json(self, status: int, value: Any, headers: dict[str, str] | None = None) -> None:
        self._send(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8", headers)

    def _error(self, status: int, message: str) -> None:
        self._json(status, {"error": message})

    def _read_json(self) -> Any:
        content_type = self.headers.get_content_type()
        if content_type != "application/json":
            raise ValueError("Content-Type must be application/json")
        lengths = self.headers.get_all("Content-Length", [])
        if "Transfer-Encoding" in self.headers or len(lengths) != 1:
            raise ValueError("expected one Content-Length and no Transfer-Encoding")
        digits = lengths[0].strip(" \t")
        if not re.fullmatch(r"[0-9]+", digits):
            raise ValueError("invalid Content-Length")
        digits = digits.lstrip("0")
        if not digits or len(digits) > len(str(MAX_BODY)):
            raise ValueError("request body is empty or too large")
        length = int(digits)
        if length > MAX_BODY:
            raise ValueError("request body is empty or too large")
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise ValueError("incomplete request body")
        return fuel_json.decode(raw)

    def _serve_static(self, relative_path: str) -> None:
        try:
            if relative_path == "austria.json":
                raw, _, _, etag = products.current_snapshot()
                if self.headers.get("If-None-Match") == etag:
                    self.send_response(HTTPStatus.NOT_MODIFIED)
                    self.send_header("ETag", etag)
                    self._finish_response()
                else:
                    self._send(HTTPStatus.OK, raw, STATIC_TYPES[".json"],
                               {"ETag": etag, "X-Fuel-Shell": self.server.shell_version})
                return
            relative = Path(unquote(relative_path))
            candidate = (STATIC_ROOT / relative).resolve()
            if relative.is_absolute() or not candidate.is_relative_to(STATIC_ROOT) or not candidate.is_file():
                raise FileNotFoundError
            content_type = STATIC_TYPES.get(candidate.suffix.lower())
            if content_type is None:
                raise FileNotFoundError
            self._send(HTTPStatus.OK, candidate.read_bytes(), content_type,
                       {"X-Fuel-Shell": self.server.shell_version})
        except (OSError, ValueError):
            self._error(HTTPStatus.NOT_FOUND, "not found")

    def do_GET(self) -> None:
        path = self._path()
        if path == "/api/vision":
            self._json(HTTPStatus.OK, {"model": self.config.vision_model})
            return
        if path == "/api/provider-credentials":
            self._provider_credentials()
            return
        if path == "/api/auth/session":
            self._json(HTTPStatus.OK, {"authenticated": True, "csrf_token": self.csrf_token})
            return
        if path == "/api/mcp/reviews":
            reviews = self.server.mcp_reviews
            try:
                requested = self.headers.get_all("X-Fuel-Generation", [])
                with DATA_LOCK:
                    generation, _ = db.sync_state(self.config.db_path)
                    if not re.fullmatch("[0-9a-f]{32}", generation):
                        raise ValueError("invalid diary generation")
                    if requested and requested != [generation]:
                        self._error(HTTPStatus.CONFLICT, "diary changed")
                        return
                    pending = reviews.listing_locked(generation) if reviews else []
                self._json(HTTPStatus.OK, {"pending": pending}, {"X-Fuel-Generation": generation})
            except (OSError, ValueError, sqlite3.Error):
                self._error(HTTPStatus.SERVICE_UNAVAILABLE, "review unavailable")
            return
        if path == "/api/backups/status":
            result, checked = self.server.backup_status
            headers = {"X-Fuel-Backup-Checked": checked} if checked else None
            self._json(HTTPStatus.OK, result, headers)
            return
        if path.startswith("/static/"):
            self._serve_static(path.removeprefix("/static/"))
            return
        if path == "/manifest.webmanifest":
            self._serve_static("manifest.webmanifest")
            return
        if path == "/sw.js":
            self._serve_static("sw.js")
            return
        if path == "/api/data":
            try:
                with DATA_LOCK:
                    data = read_data(self.config.db_path)
                    generation, _ = db.sync_state(self.config.db_path)
                    if not re.fullmatch("[0-9a-f]{32}", generation):
                        raise ValueError("invalid diary generation")
                    self._json(HTTPStatus.OK, data, {"X-Fuel-Generation": generation})
            except (OSError, ValueError, json.JSONDecodeError, sqlite3.Error):
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")
            return
        if path == "/api/products":
            query = parse_qs(urlsplit(self.path).query).get("q", [""])[0].strip()
            try:
                self._json(HTTPStatus.OK, products.lookup(self.config.db_path, query=query))
            except (OSError, sqlite3.Error, ValueError):
                self._error(HTTPStatus.SERVICE_UNAVAILABLE, "local products unavailable")
            return
        if path == "/api/search":
            query = parse_qs(urlsplit(self.path).query).get("q", [""])[0].strip()
            if not query:
                self._error(HTTPStatus.BAD_REQUEST, "q is required")
                return
            try:
                with DATA_LOCK:
                    language = read_data(self.config.db_path)["settings"]["language"]
                def load_search() -> list[dict[str, Any]]:
                    # /api/v2/search currently ignores search_terms and returns an
                    # unfiltered listing (observed 2026-08-11). The classic CGI
                    # search endpoint filters correctly — keep it.
                    try:
                        payload = fetch_off("/cgi/search.pl", {
                            "search_terms": query, "search_simple": "1", "action": "process",
                            "json": "1", "page_size": "50",
                            "lc": language,
                            "fields": "product_name,brands,code,nutriments,serving_size,serving_quantity",
                        })
                        raw_products = payload.get("products")
                        if not isinstance(raw_products, list):
                            raise OffUnavailable
                        items = [item for product in raw_products if (item := normalize_off_product(product))]
                    except (OffNotFound, OffUnavailable, TimeoutError, OSError, urllib.error.URLError):
                        items = []
                    ranked = rank_search_results(query, items)
                    ranked_names = {
                        str(item.get("name") or "").casefold().translate(_FOLD_CHARS)
                        for item in ranked
                    }
                    generic = [
                        item for item in find_generic_foods(query, language=language)
                        if item["name"].casefold().translate(_FOLD_CHARS) not in ranked_names
                    ]
                    return (generic + ranked)[:20]

                self._json(HTTPStatus.OK, cached_off("search", f"{language}:{query.casefold()}", load_search))
            except sqlite3.Error:
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")
            except (OffUnavailable, OffNotFound, TimeoutError, OSError, urllib.error.URLError):
                self._error(HTTPStatus.BAD_GATEWAY, "food database unavailable, try again later")
            return
        if path == "/api/product":
            code = parse_qs(urlsplit(self.path).query).get("code", [""])[0].strip()
            if not code.isdigit():
                self._error(HTTPStatus.BAD_REQUEST, "code must contain digits only")
                return
            try:
                with DATA_LOCK:
                    data = read_data(self.config.db_path)
                    language = data["settings"]["language"]
                    personal = next((f for f in data.get("myFoods", []) if f["code"] == code), None)
                if personal:
                    self._json(HTTPStatus.OK, personal)
                    return
                try:
                    local = products.lookup(self.config.db_path, code=code)
                    bundled = None if local else products.austria().get(code)
                except (OSError, sqlite3.Error, ValueError):
                    self._error(HTTPStatus.SERVICE_UNAVAILABLE, "local products unavailable")
                    return
                if local or bundled:
                    self._json(HTTPStatus.OK, local[0] if local else bundled)
                    return
                def load_product() -> dict[str, Any] | None:
                    payload = fetch_off(f"/api/v2/product/{code}.json", {
                        "lc": language,
                        "fields": "product_name,brands,code,nutriments,serving_size,serving_quantity",
                    })
                    if payload.get("status") == 0:
                        return None
                    return normalize_off_product(payload.get("product"))

                product = cached_off("product", f"{language}:{code}", load_product)
                if product is None:
                    self._error(HTTPStatus.NOT_FOUND, "product not found")
                else:
                    self._json(HTTPStatus.OK, product)
            except OffNotFound:
                self._error(HTTPStatus.NOT_FOUND, "product not found")
            except (OffUnavailable, TimeoutError, OSError, urllib.error.URLError):
                self._error(HTTPStatus.BAD_GATEWAY, "food database unavailable, try again later")
            return
        if path in ("/", "/nutrition-overlay.html"):
            try:
                document = DASHBOARD_PATH.read_bytes()
                self._send(HTTPStatus.OK, document, "text/html; charset=utf-8", {
                    "X-Fuel-Shell": self.server.shell_version,
                    "Content-Security-Policy": dashboard_policy(document),
                    "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
                })
            except OSError:
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "dashboard unavailable")
            return
        self._error(HTTPStatus.NOT_FOUND, "not found")

    def do_POST(self) -> None:
        path = self._path()
        if path == "/api/provider-credentials":
            self._provider_credentials(write=True)
            return
        if path == "/api/auth/logout":
            try:
                self.server.auth.revoke(self.auth_token)  # type: ignore[attr-defined]
                with DATA_LOCK:
                    self.server.deletions.pop(self._session_key(), None)
                self._json(HTTPStatus.OK, {"authenticated": False}, {"Set-Cookie": self._cookie("", 0)})
            except (sqlite3.Error, OSError):
                self._error(HTTPStatus.SERVICE_UNAVAILABLE, "authentication unavailable")
            return
        if path == "/api/auth/login":
            try:
                payload = self._read_json()
                if (not isinstance(payload, dict) or not isinstance(payload.get("password"), str)
                        or not isinstance(payload.get("remember", False), bool)):
                    raise ValueError("invalid request")
                remember = payload.get("remember", False)
                result = self.server.auth.login(payload["password"], remember)  # type: ignore[attr-defined]
                if result is None:
                    self._error(HTTPStatus.UNAUTHORIZED, "invalid credentials")
                else:
                    token, csrf = result
                    self._json(HTTPStatus.OK, {"authenticated": True, "csrf_token": csrf}, {"Set-Cookie": self._cookie(token, fuel_auth.REMEMBER_SECONDS if remember else None)})
            except ValueError:
                self._error(HTTPStatus.BAD_REQUEST, "invalid request")
            except fuel_auth.LoginThrottled:
                self._error(HTTPStatus.TOO_MANY_REQUESTS, "too many login attempts")
            except (sqlite3.Error, OSError):
                self._error(HTTPStatus.SERVICE_UNAVAILABLE, "authentication unavailable")
            return
        try:
            payload = self._read_json()
            if not isinstance(payload, dict):
                raise ValueError("JSON body must be an object")
            if path == "/api/diary/mcp-review":
                if "expectedTargets" in payload:
                    validate_weight_targets(payload["expectedTargets"])
                reviews = self.server.mcp_reviews
                data = reviews.decide(payload, self, targets_match=recalculated_targets_match) if reviews else None
                if data is None:
                    self._error(HTTPStatus.CONFLICT, "review unavailable")
                else:
                    self._json(HTTPStatus.OK, {"data": data})
                return
            if path == "/api/vision":
                model = self.config.vision_model
                if not model:
                    self._error(HTTPStatus.FORBIDDEN, "photo analysis disabled")
                    return
                if "generation" in payload:
                    # Check the browser's destination, but never pass this
                    # identifier to the adapter or hold DATA_LOCK during inference.
                    with DATA_LOCK:
                        if not self._matches_generation(payload):
                            return
                    payload = {k: v for k, v in payload.items() if k != "generation"}
                try:
                    vision.validate_request(model, payload)
                except ValueError:
                    self._error(HTTPStatus.BAD_REQUEST, "invalid photo request")
                    return
                if not vision.SLOT.acquire(blocking=False):
                    self._error(HTTPStatus.TOO_MANY_REQUESTS, "analysis busy")
                    return
                try:
                    answer = vision.analyze(model, payload)
                except vision.Unavailable:
                    answer = None
                finally:
                    # A client can retry as soon as it receives the response.
                    # Serialize model work, not delivery of either HTTP outcome.
                    vision.SLOT.release()
                if answer is None:
                    self._error(HTTPStatus.BAD_GATEWAY, "photo analysis unavailable")
                else:
                    self._json(HTTPStatus.OK, answer)
                return
            if path in ("/api/diary/delete", "/api/diary/undo"):
                self._diary_change(payload, undo=path.endswith("/undo"))
                return
            if path == "/api/my-foods":
                self._save_food(payload)
                return
            if path in ("/api/routines", "/api/medication-plans"):
                self._save_schedule(payload, medication=path == "/api/medication-plans")
                return
            if path in ("/api/diary/attack", "/api/diary/wellbeing", "/api/diary/dose", "/api/diary/sleep"):
                if set(payload) - {"generation"} != {"date", "value", "expected"}:
                    raise ValueError("invalid health change")
                with DATA_LOCK:
                    if not self._matches_generation(payload):
                        return
                    data = read_data(self.config.db_path)
                    if not self._change_health(data, path.rsplit("/", 1)[1], validate_date(payload["date"]),
                                               payload["value"], payload["expected"]):
                        return
                    db.write_data(self.config.db_path, data)
                self._json(HTTPStatus.OK, {"data": data})
                return
            if path == "/api/diary/water":
                date = validate_date(payload.get("date"))
                delta = payload.get("delta")
                if (set(payload) - {"generation"} != {"date", "delta"} or type(delta) not in (int, float)
                        or not -10000 <= delta <= 10000):
                    raise ValueError("invalid water adjustment")
                with DATA_LOCK:
                    if not self._matches_generation(payload):
                        return
                    data = read_data(self.config.db_path)
                    self._adjust_water(data, date, delta)
                    db.write_data(self.config.db_path, data)
                self._json(HTTPStatus.OK, {"data": data})
                return
            if path == "/api/diary/connect-window":
                if set(payload) != {"date", "generation"}:
                    raise ValueError("expected date and diary generation")
                date = validate_date(payload["date"])
                with DATA_LOCK:
                    if not self._matches_generation(payload):
                        return
                    timezone = read_data(self.config.db_path)["settings"]["timezone"]
                self._json(HTTPStatus.OK, bridge_window(date, timezone))
                return
            if path == "/api/diary/connect":
                self._connect_day(payload)
                return
            if path == "/api/diary/sync":
                self._sync_diary(payload)
                return
            if path in ("/api/meals", "/api/data"):
                self._save_diary(payload, meals=path == "/api/meals")
                return
            if path == "/api/profile":
                self._update_profile(payload)
                return
            if path == "/api/settings":
                self._update_settings(payload)
                return
            self._error(HTTPStatus.NOT_FOUND, "not found")
        except OverflowError:
            self._error(HTTPStatus.BAD_REQUEST, "number out of range")
        except (ValueError, KeyError, IndexError) as exc:
            self._error(HTTPStatus.BAD_REQUEST, str(exc))
        except (OSError, json.JSONDecodeError, sqlite3.Error):
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")

    def _provider_credentials(self, write: bool = False) -> None:
        if write:
            try:
                payload = self._read_json()
                if not isinstance(payload, dict):
                    raise ValueError
                provider, action = payload.get("provider"), payload.get("action")
                if not isinstance(provider, str) or provider not in PROVIDERS:
                    raise ValueError
                if action == "set" and set(payload) == {"provider", "action", "token"}:
                    token = payload["token"]
                    if (not isinstance(token, str) or not 1 <= len(token) <= 4096
                            or any(not 33 <= ord(c) <= 126 for c in token)):
                        raise ValueError
                elif action != "delete" or set(payload) != {"provider", "action"}:
                    raise ValueError
            except (ValueError, UnicodeError):
                self._error(HTTPStatus.BAD_REQUEST, "invalid request")
                return
        try:
            with PROVIDER_LOCK:
                store = provider_credentials.CredentialStore(os.path.abspath(self.config.auth_dir / "providers"))
                if write:
                    if action == "set":
                        store.set(provider, token)
                    else:
                        store.delete(provider)
                statuses = {name: store.status(name) for name in PROVIDERS}
        except Exception:
            # Never include store errors or submitted values in responses or logs.
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "credential store unavailable")
            return
        self._json(HTTPStatus.OK, {"providers": statuses})

    def _session_key(self):
        return hashlib.sha256(self.auth_token.encode()).digest()

    def _diary_change(self, payload, *, undo):
        # Only the last deletion per session is reversible. Never persist undo
        # records or roll back the entire document over unrelated changes.
        with DATA_LOCK:
            if not undo and not self._matches_generation(payload):
                return
            records = self.server.deletions
            session = self._session_key()
            data = read_data(self.config.db_path)
            if undo:
                entry = records.get(session)
                if (not entry or not entry.in_time()
                        or payload != {"id": entry.identifier} or not entry.restore(data)
                        or not entry.in_time()):
                    self._error(HTTPStatus.CONFLICT, "undo unavailable")
                    return
            else:
                entry = delete_entry(data, {k: v for k, v in payload.items() if k != "generation"})
                if not entry:
                    self._error(HTTPStatus.CONFLICT, "entry changed")
                    return
            data["updated"] = entry.date
            try:
                db.write_data(self.config.db_path, data, can_commit=entry.in_time if undo else None)
            except db.CommitRefused:
                records.pop(session, None)
                self._error(HTTPStatus.CONFLICT, "undo unavailable")
                return
            records.pop(session, None)
            result = {"data": data}
            if not undo:
                if len(records) >= 32:
                    del records[next(iter(records))]
                records[session] = entry
                result["undo"] = {"id": entry.identifier, "seconds": UNDO_SECONDS}
        self._json(HTTPStatus.OK, result)

    def _save_food(self, payload):
        if set(payload) - {"generation"} != {"foodId", "expected", "food"} or not isinstance(payload["foodId"], str):
            raise ValueError("invalid food update")
        key, food = payload["foodId"], payload["food"]
        if food is not None:
            validate_personal_food(food)
            if key != food["foodId"]:
                raise ValueError("food identity changed")
        with DATA_LOCK:
            if not self._matches_generation(payload):
                return
            data = read_data(self.config.db_path)
            foods = data.setdefault("myFoods", [])
            previous = next((f for f in foods if f["foodId"] == key), None)
            if not same_json_record(previous, payload["expected"]) or (previous is None and food is None):
                self._error(HTTPStatus.CONFLICT, "food changed")
                return
            if previous:
                foods.remove(previous)
            if food:
                foods.insert(0, food)
            db.write_data(self.config.db_path, data)
        self._json(HTTPStatus.OK, {"myFoods": foods})

    def _save_schedule(self, payload, *, medication):
        with DATA_LOCK:
            if not self._matches_generation(payload):
                return
            change = {k: v for k, v in payload.items() if k != "generation"}
            data = read_data(self.config.db_path)
            if not self._change_schedule(data, change, medication=medication):
                return
            db.write_data(self.config.db_path, data)
        self._json(HTTPStatus.OK, data)

    def _change_schedule(self, data, payload, *, medication):
        if set(payload) - {"timezone", "copies"} != {"id", "value", "expected"}:
            raise ValueError("invalid schedule change")
        key, value, expected = payload["id"], payload["value"], payload["expected"]
        if expected is None and value is None:
            raise ValueError("missing schedule")
        if "copies" in payload and (expected is not None or type(payload["copies"]) is not int
                                    or payload["copies"] < 0):
            raise ValueError("invalid schedule count")
        validate = validate_medication_plan if medication else validate_routine
        for item in (expected, value):
            if item is not None:
                validate(key, item)
        if medication and data["profile"].get("chronic_illness") is not True:
            self._error(HTTPStatus.FORBIDDEN, "health logging disabled")
            return False
        if "timezone" in payload:
            validate_settings({"timezone": payload["timezone"]})
            if payload["timezone"] != data["settings"]["timezone"]:
                self._error(HTTPStatus.CONFLICT, "diary time zone changed")
                return False
        routines = data.setdefault("medicationPlans" if medication else "routines", {})
        if not same_json_record(routines.get(key), expected):
            self._error(HTTPStatus.CONFLICT, "schedule changed")
            return False
        # A reopened editor has a fresh ID even if the previous save committed.
        if "copies" in payload and schedule_copies(routines, value) != payload["copies"]:
            self._error(HTTPStatus.CONFLICT, "schedule count changed")
            return False
        if value is None:
            del routines[key]
        else:
            routines[key] = value
        return True

    def _matches_generation(self, payload):
        """Check under DATA_LOCK before mutation. Older callers omit the field."""
        if "generation" not in payload:
            return True
        generation = payload["generation"]
        if not isinstance(generation, str) or not re.fullmatch("[0-9a-f]{32}", generation):
            raise ValueError("invalid diary generation")
        if generation != db.sync_state(self.config.db_path)[0]:
            self._error(HTTPStatus.CONFLICT, "diary changed")
            return False
        return True

    def _connect_day(self, payload):
        """One reviewed day. Never replace a measurement, even on a delayed retry."""
        date = validate_date(payload.get("date"))
        values = payload.get("values")
        fields = set(payload) - {"generation"}
        remove = fields == {"date", "removeSteps"}
        if remove:
            validate_steps(payload["removeSteps"])
        else:
            if (fields - {"timezone", "expectedTargets"} != {"date", "values"}
                    or not isinstance(values, dict) or not values or not set(values) <= {"weight", "steps", "sleep"}):
                raise ValueError("invalid measurements")
            if "expectedTargets" in payload:
                if "weight" not in values:
                    raise ValueError("invalid target comparison")
                validate_weight_targets(payload["expectedTargets"])
            if "timezone" in payload:
                validate_settings({"timezone": payload["timezone"]})
            if "weight" in values and (type(values["weight"]) not in (int, float)
                                       or not 0 < values["weight"] <= 1000):
                raise ValueError("invalid weight")
            if "steps" in values:
                validate_steps(values["steps"])
            if "sleep" in values:
                validate_sleep(values["sleep"])
                if values["sleep"]["quality"] is not None or not values["sleep"]["minutes"]:
                    raise ValueError("expected recorded sleep minutes only")
        with DATA_LOCK:
            if not self._matches_generation(payload):
                return
            data = read_data(self.config.db_path)
            if "timezone" in payload and payload["timezone"] != data["settings"]["timezone"]:
                self._error(HTTPStatus.CONFLICT, "diary time zone changed")
                return
            day = data["days"].setdefault(date, {"meals": []})
            if remove:
                if day.get("steps") != payload["removeSteps"]:
                    self._error(HTTPStatus.CONFLICT, "step count changed")
                    return
                del day["steps"]
            else:
                if "sleep" in values and (data.get("profile") or {}).get("chronic_illness") is not True:
                    self._error(HTTPStatus.FORBIDDEN, "sleep disabled")
                    return
                if values.keys() & day.keys():
                    self._error(HTTPStatus.CONFLICT, "measurement already present")
                    return
                if "expectedTargets" in payload and not recalculated_targets_match(data, payload["expectedTargets"]):
                    self._error(HTTPStatus.CONFLICT, "targets changed")
                    return
                day.update(values)
                if "weight" in values:
                    recalculate_weight(data)
            db.write_data(self.config.db_path, data)
        self._json(HTTPStatus.OK, {"data": data})

    def _adjust_water(self, data, date, delta):
        # Both direct buttons and queued adjustments use the locked diary.
        prior = data["days"].get(date, {}).get("water")
        total = 0 if prior in (None, "") else finite_number(prior)
        self._update_data(data, {"day": date, "set": {"water": max(0, total + finite_number(delta))}})

    def _save_diary(self, payload, *, meals):
        with DATA_LOCK:
            if not self._matches_generation(payload):
                return
            data = read_data(self.config.db_path)
            if meals and payload.get("action") == "logRoutine":
                # Direct confirmation only. Offline confirmations intentionally
                # retain their original portions and receipt semantics.
                if set(payload) != {"action", "generation", "date", "id", "expected", "timezone"}:
                    raise ValueError("invalid routine confirmation")
                date = validate_date(payload["date"])
                key = payload["id"]
                validate_routine(key, payload["expected"])
                validate_settings({"timezone": payload["timezone"]})
                current = data.get("routines", {}).get(key)
                if (payload["timezone"] != data["settings"]["timezone"]
                        or not same_json_record(current, payload["expected"])
                        or datetime.fromisoformat(date).isoweekday() not in current["weekdays"]
                        or any(m.get("routineId") == key for m in data["days"].get(date, {}).get("meals", []))):
                    self._error(HTTPStatus.CONFLICT, "routine occurrence changed")
                    return
                meal = {"routineId": key, "source": "routine", "name": current["name"],
                        "time": current["time"], "items": current["items"]}
                self._update_meals(data, {"date": date, "meal": meal})
            elif not meals and "targetEdit" in payload:
                edit = payload["targetEdit"]
                if (set(payload) - {"generation"} != {"targetEdit"} or not isinstance(edit, dict)
                        or set(edit) != {"expected", "values"}):
                    raise ValueError("invalid target edit")
                # Reset compares every defaulted field, even those shown at
                # their default. The optional weight goal has no default.
                values = DEFAULT_TARGETS if edit["values"] is None else edit["values"]
                expected = edit["expected"]
                if (not isinstance(values, dict) or not values or not isinstance(expected, dict)
                        or values.keys() != expected.keys()
                        or not values.keys() <= DEFAULT_TARGETS.keys() | {"weightGoal"}):
                    raise ValueError("invalid target edit")
                if not same_json_record({k: data["targets"].get(k) for k in values}, expected):
                    self._error(HTTPStatus.CONFLICT, "targets changed")
                    return
                self._update_data(data, {"targets": values})
            elif not meals and ("noteEdit" in payload or "weightEdit" in payload):
                field = "weight" if "weightEdit" in payload else "note"
                key = field + "Edit"
                edit = payload[key]
                fields = {"date", "expected", "value"}
                if field == "weight" and isinstance(edit, dict) and "expectedTargets" in edit:
                    fields.add("expectedTargets")
                    validate_weight_targets(edit["expectedTargets"])
                if (set(payload) - {"generation"} != {key} or not isinstance(edit, dict)
                        or set(edit) != fields):
                    raise ValueError(f"invalid {field} edit")
                if field == "weight":
                    # Deletions must still use the separate checked undo route.
                    if type(edit["value"]) not in (int, float):
                        raise ValueError("invalid weight edit")
                elif not isinstance(edit["expected"], (str, type(None))):
                    raise ValueError("invalid note edit")
                date = validate_date(edit["date"])
                if not same_json_record(data["days"].get(date, {}).get(field), edit["expected"]):
                    self._error(HTTPStatus.CONFLICT, f"{field} changed")
                    return
                if "expectedTargets" in edit and not recalculated_targets_match(data, edit["expectedTargets"]):
                    self._error(HTTPStatus.CONFLICT, "targets changed")
                    return
                self._update_data(data, {"day": date, "set": {field: edit["value"]}})
            elif not meals and "symptomEdit" in payload:
                edit = payload["symptomEdit"]
                if (set(payload) - {"generation"} != {"symptomEdit"} or not isinstance(edit, dict)
                        or set(edit) != {"date", "expected", "value"}
                        or not isinstance(edit["expected"], (dict, type(None)))
                        or not isinstance(edit["value"], dict) or not edit["value"]
                        or any(answer is None or answer == "" for answer in edit["value"].values())):
                    raise ValueError("invalid symptom edit")
                date = validate_date(edit["date"])
                if data["profile"].get("chronic_illness") is not True:
                    self._error(HTTPStatus.FORBIDDEN, "health logging disabled")
                    return
                current = data["days"].get(date, {}).get("symptoms")
                if not same_json_record(current, edit["expected"]):
                    self._error(HTTPStatus.CONFLICT, "symptoms changed")
                    return
                self._update_data(data, {"day": date, "set": {"symptoms": edit["value"]}})
            elif not meals and "favorite" in payload:
                # Apply one change to the reviewed list, never a stale replacement.
                change = payload["favorite"]
                if (set(payload) - {"generation"} != {"favorite"} or not isinstance(change, dict)
                        or set(change) not in ({"expected", "add"}, {"expected", "remove"})
                        or not isinstance(change["expected"], list)):
                    raise ValueError("invalid favorite change")
                if not same_json_record(data["favorites"], change["expected"]):
                    self._error(HTTPStatus.CONFLICT, "favorites changed")
                    return
                if "add" in change:
                    data["favorites"].append(validate_meal(change["add"]))
                else:
                    index = change["remove"]
                    if type(index) is not int or not 0 <= index < len(data["favorites"]):
                        raise ValueError("invalid favorite index")
                    data["favorites"].pop(index)
            else:
                (self._update_meals if meals else self._update_data)(data, payload)
            db.write_data(self.config.db_path, data)
        self._json(HTTPStatus.OK, data)

    def _change_health(self, data, field, date, value, expected):
        if data["profile"].get("chronic_illness") is not True:
            self._error(HTTPStatus.FORBIDDEN, "health logging disabled")
            return False
        if field in ("wellbeing", "sleep"):
            validate = validate_sleep if field == "sleep" else validate_wellbeing
            if expected is not None:
                validate(expected)
            if value is not None:
                validate(value)
            previous = data["days"].get(date, {}).get(field)
            if previous != expected:
                self._json(HTTPStatus.CONFLICT, {"error": "changed", "current": previous})
                return False
            if value is not None:
                data["days"].setdefault(date, {"meals": []})[field] = value
            elif previous is not None:
                del data["days"][date][field]
            data["updated"] = date
            return True
        # Compare one record, never replace an entire day's history.
        collection, validate = ("doses", validate_dose) if field == "dose" else ("attacks", validate_attack)
        guarded = field == "dose" and isinstance(value, dict) and "plan" in value
        if not isinstance(value, dict) or set(value) != ({"key", "entry", "plan"} if guarded else {"key", "entry"}):
            raise ValueError("invalid health change")
        key, entry = value["key"], value["entry"]
        if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key):
            raise ValueError("invalid health key")
        if expected is not None:
            validate(date, key, expected)
        if entry is not None:
            validate(date, key, entry)
        if guarded:
            # A stale prompt must not occupy the replacement schedule's slot.
            plan = value["plan"]
            validate_medication_plan(key, plan)
            if (expected is not None or entry is None or entry["scheduled"] != plan["time"]
                    or date < plan["start"] or (plan["end"] and date > plan["end"])
                    or datetime.fromisoformat(date).isoweekday() not in plan["weekdays"]):
                raise ValueError("invalid dose schedule reference")
            # Weekly times follow the diary zone, even when the stored
            # plan itself has not changed. History keeps its own zone.
            if (data.get("medicationPlans", {}).get(key) != plan
                    or entry["timezone"] != data["settings"]["timezone"]):
                self._error(HTTPStatus.CONFLICT, "schedule changed")
                return False
        day = data["days"].get(date, {})
        entries = day.get(collection, {})
        previous = entries.get(key)
        if previous != expected:
            self._json(HTTPStatus.CONFLICT, {"error": "changed", "current": previous})
            return False
        if entry is None:
            if previous is None:
                return True
            entries.pop(key)
            if not entries:
                day.pop(collection)
        else:
            entries[key] = entry
            day[collection] = entries
            day.setdefault("meals", [])
            data["days"][date] = day
        data["updated"] = date
        return True

    def _change_saved_routine(self, data, value, expected):
        if not isinstance(value, dict) or set(value) != {"key", "timezone", "plan"}:
            raise ValueError("invalid routine change")
        key, plan = value["key"], value["plan"]
        validate_routine(key, expected)
        current = data.get("routines", {}).get(key)
        if (value["timezone"] != data["settings"]["timezone"] or current is None or
                not same_json_record(dict(current, items=[private_routine_portion(item) for item in current["items"]]),
                                     expected)):
            self._error(HTTPStatus.CONFLICT, "schedule changed")
            return False
        if plan is not None:
            if not isinstance(plan, dict) or set(plan) - {"add", "resize"} != {"name", "time", "weekdays", "keep"}:
                raise ValueError("invalid routine details")
            plan = dict(name=plan["name"], time=plan["time"], weekdays=plan["weekdays"],
                        items=selected_portions(current["items"], plan, routine=True))
        return self._change_schedule(data, {"id": key, "expected": current, "value": plan}, medication=False)

    def _sync_diary(self, payload):
        with DATA_LOCK:
            if payload == {"start": True}:
                generation, _ = db.sync_state(self.config.db_path)
                self._json(HTTPStatus.OK, {"generation": generation})
                return
            identifier = payload.get("id")
            keys = {"generation", "id", "date", "field", "expected", "value"}
            if "copies" in payload and payload.get("field") in ("routinePlan", "medicationPlan"):
                keys.add("copies")
            if "expectedTargets" in payload and payload.get("field") == "weight":
                keys.add("expectedTargets")
                validate_weight_targets(payload["expectedTargets"])
            if (not isinstance(identifier, str) or not re.fullmatch("[0-9a-f]{32}", identifier)
                    or set(payload) != keys):
                raise ValueError("invalid diary operation")
            date = validate_date(payload["date"])
            field, value = payload["field"], payload["value"]
            generation, previous = db.sync_state(self.config.db_path, identifier)
            digest = hashlib.sha256(json.dumps(payload, sort_keys=True, allow_nan=False).encode()).hexdigest()
            if payload["generation"] != generation or (previous and previous != digest):
                self._error(HTTPStatus.CONFLICT, "operation unavailable")
                return
            data = read_data(self.config.db_path)
            if not previous:
                day = data["days"].get(date, {})
                if field == "meal":
                    self._update_meals(data, {"date": date, "meal": value})
                elif field == "mealRemoval":
                    if (not isinstance(value, dict) or set(value) != {"index"}
                            or type(value["index"]) is not int or value["index"] < 0):
                        raise ValueError("invalid meal removal")
                    expected = validate_meal(payload["expected"])
                    index = value["index"]
                    meals = day.get("meals", [])
                    # Do not let an identical neighbour slide into a stale slot.
                    if (index >= len(meals) or not same_json_record(meals[index], expected)
                            or any(i != index and same_json_record(m, expected) for i, m in enumerate(meals))):
                        self._error(HTTPStatus.CONFLICT, "meal changed")
                        return
                    self._update_meals(data, {"date": date, "action": "delete", "index": index})
                elif field == "mealCorrection":
                    if (not isinstance(value, dict) or
                            (set(value) != {"index", "meal"} and
                             set(value) - {"add", "resize", "keepName"} != {"index", "name", "time", "keep"})
                            or type(value["index"]) is not int or value["index"] < 0):
                        raise ValueError("invalid meal correction")
                    expected = validate_meal(payload["expected"])
                    index = value["index"]
                    meals = day.get("meals", [])
                    # Check the whole original, including arbitrary metadata.
                    # Plain dict equality would treat JSON true as the number 1.
                    if index >= len(meals) or not (
                            same_json_record(meals[index], expected) if "keep" in value
                            else backups.digest(meals[index]) == backups.digest(expected)):
                        self._error(HTTPStatus.CONFLICT, "meal changed")
                        return
                    if "keep" in value:
                        name = value["name"]
                        current = meals[index]
                        items = current.get("items", [])
                        validate_clock(value["time"])
                        if "keepName" in value:
                            if value["keepName"] is not True or name != current["name"]:
                                raise ValueError("invalid meal correction")
                        elif not isinstance(name, str) or not 1 <= len(name.strip()) <= 120:
                            raise ValueError("invalid meal correction")
                        else:
                            name = name.strip()
                        meal = dict(current, name=name, time=value["time"], items=selected_portions(items, value))
                    else:
                        meal = value["meal"]
                    self._update_meals(data, {"date": date, "action": "update", "index": index, "meal": meal})
                elif field == "medicationPlan":
                    if not isinstance(value, dict) or set(value) != {"key", "plan", "timezone"}:
                        raise ValueError("invalid medication schedule change")
                    if value["timezone"] != data["settings"]["timezone"]:
                        self._error(HTTPStatus.CONFLICT, "schedule changed")
                        return
                    change = {"id": value["key"], "value": value["plan"], "expected": payload["expected"]}
                    if "copies" in payload:
                        change["copies"] = payload["copies"]
                    if not self._change_schedule(data, change, medication=True):
                        return
                elif field == "routineChange":
                    if not self._change_saved_routine(data, value, payload["expected"]):
                        return
                elif field == "routinePlan":
                    # The operation ID is also the new schedule ID. Never edit
                    # an existing plan or infer intake from the draft date.
                    expected = payload["expected"]
                    if expected is not None:  # Older drafts had no zone guard.
                        if not isinstance(expected, dict) or set(expected) != {"timezone"}:
                            raise ValueError("creation only")
                        validate_settings(expected)
                        if expected["timezone"] != data["settings"]["timezone"]:
                            self._error(HTTPStatus.CONFLICT, "schedule changed")
                            return
                    change = {"id": identifier, "value": value, "expected": None}
                    if "copies" in payload:
                        change["copies"] = payload["copies"]
                    if not self._change_schedule(data, change, medication=False):
                        return
                elif field in ("attack", "wellbeing", "dose", "sleep"):
                    if not self._change_health(data, field, date, value, payload["expected"]):
                        return
                elif field == "waterTotal":
                    expected = payload["expected"]
                    if (type(expected) not in (int, float) or expected < 0
                            or type(value) is not int or not 0 <= value <= 100000 or value == expected):
                        raise ValueError("invalid water correction")
                    current = day.get("water")
                    if type(current) not in (int, float) or current != expected:
                        self._json(HTTPStatus.CONFLICT, {"error": "changed", "current": current})
                        return
                    self._update_data(data, {"day": date, "set": {"water": value}})
                elif field in ("water", "note", "weight", "symptoms", "dailySymptoms"):
                    if field == "dailySymptoms":
                        # The encrypted editor requires a live profile check even
                        # when a different session disabled tracking after unlock.
                        if data["profile"].get("chronic_illness") is not True:
                            self._error(HTTPStatus.FORBIDDEN, "health logging disabled")
                            return
                        if value is None:
                            if not isinstance(payload["expected"], dict):
                                raise ValueError("removal requires saved symptoms")
                        elif not isinstance(value, dict) or not value or any(
                                answer is None or answer == "" for answer in value.values()):
                            raise ValueError("record at least one symptom answer")
                        field = "symptoms"
                    if field == "water":
                        self._adjust_water(data, date, value)
                    elif not same_json_record(day.get(field), payload["expected"]):
                        self._json(HTTPStatus.CONFLICT, {"error": "changed", "current": day.get(field)})
                        return
                    elif "expectedTargets" in payload and not recalculated_targets_match(data, payload["expectedTargets"]):
                        # Only on first delivery. Never recalculate on receipt replay.
                        self._json(HTTPStatus.CONFLICT, {"error": "targets changed",
                                                         "currentTargets": recalculated_targets(data)})
                        return
                    else:
                        self._update_data(data, {"day": date, "set": {field: value}})
                else:
                    raise ValueError("invalid diary field")
                db.write_data(self.config.db_path, data, receipt=(identifier, digest))
        self._json(HTTPStatus.OK, {"id": identifier, "data": data})

    def _update_meals(self, data, payload: dict[str, Any]) -> None:
        date = validate_date(payload.get("date"))
        action = payload.get("action", "append")
        day = data["days"].setdefault(date, {})
        meals = day.setdefault("meals", [])
        if not isinstance(meals, list):
            raise ValueError("day meals must be an array")
        if action == "append":
            meal = validate_meal(payload.get("meal"))
            if "routineId" in meal:
                key = meal["routineId"]
                if not isinstance(key, str) or not re.fullmatch("[0-9a-f]{32}", key):
                    raise ValueError("invalid routine id")
                # Independent offline clients may both confirm the same occurrence.
                # The first snapshot wins; still acknowledge the second sync receipt.
                if any(existing.get("routineId") == key for existing in meals):
                    return
            meals.append(meal)
            recent = data.setdefault("recent", [])
            if not isinstance(recent, list):
                recent = data["recent"] = []
            for item in meal.get("items", []):
                if not isinstance(item, dict) or not str(item.get("name") or "").strip():
                    continue
                allowed = {"name", "brand", "code", "qty", "kcal", "protein", "carbs", "fat",
                           "serving", "per100", "override", "source", "foodId", *MICRONUTRIENT_FIELDS}
                clean = {key: value for key, value in item.items() if key in allowed}
                identity = (str(clean.get("name", "")).strip().casefold(), str(clean.get("code", "")).strip())
                recent[:] = [old for old in recent if not isinstance(old, dict) or
                             (str(old.get("name", "")).strip().casefold(), str(old.get("code", "")).strip()) != identity]
                recent.insert(0, clean)
            del recent[8:]
        elif action in ("update", "delete"):
            index = payload.get("index")
            # Retain decimal indices from older clients, but never truncate
            # a fraction, accept a boolean or index from the end of the day.
            if isinstance(index, str) and re.fullmatch("[0-9]+", index):
                index = int(index)
            if type(index) is not int or not 0 <= index < len(meals):
                raise ValueError("invalid meal index")
            if action == "delete":
                meals.pop(index)
            else:
                meal = validate_meal(payload.get("meal"))
                # The occurrence belongs to the logged meal, not its portions.
                # An edit must neither free a slot nor claim another one.
                previous = meals[index]
                if "routineId" in meal and ("routineId" not in previous or meal["routineId"] != previous["routineId"]):
                    raise ValueError("cannot change meal routine id")
                if "routineId" in previous:
                    meal = {**meal, "routineId": previous["routineId"]}
                meals[index] = meal
        else:
            raise ValueError("action must be append, logRoutine, update, or delete")
        data["updated"] = date

    def _update_data(self, data, payload: dict[str, Any]) -> None:
        allowed_day_fields = {"water", "weight", "note", "symptoms"}
        symptom_flags = {"fatigue", "tiredness", "nausea", "light_sensitivity", "dizziness"}
        weight_changed = False
        recalculated = False
        if "day" in payload:
            date = validate_date(payload["day"])
            changes = payload.get("set")
            if not isinstance(changes, dict) or not set(changes) <= allowed_day_fields:
                raise ValueError("set may only contain water, weight, note, and symptoms")
            day = data["days"].setdefault(date, {})
            day.setdefault("meals", [])
            for key, value in changes.items():
                if value is None or value == "":
                    day.pop(key, None)
                elif key in ("water", "weight"):
                    number = finite_number(value)
                    if number < 0 or (key == "weight" and number == 0):
                        raise ValueError(f"{key} must be positive")
                    day[key] = number
                elif key == "symptoms":
                    if not isinstance(value, dict):
                        raise ValueError("symptoms must be an object")
                    clean_symptoms = {}
                    for symptom, symptom_value in value.items():
                        if symptom not in symptom_flags | {"pain"}:
                            raise ValueError(f"unknown symptom {symptom}")
                        if symptom_value is None or symptom_value == "":
                            continue
                        if symptom == "pain":
                            if isinstance(symptom_value, bool) or not isinstance(symptom_value, (int, float)):
                                raise ValueError("pain must be a number between 0 and 10")
                            if not 0 <= symptom_value <= 10:
                                raise ValueError("pain must be between 0 and 10")
                        elif not isinstance(symptom_value, bool):
                            raise ValueError(f"{symptom} must be a boolean")
                        clean_symptoms[symptom] = symptom_value
                    day[key] = clean_symptoms
                elif not isinstance(value, str) or len(value) > 20_000:
                    raise ValueError("note must be a string under 20000 characters")
                else:
                    day[key] = value
            weight_changed = "weight" in changes
            data["updated"] = date
        if "targets" in payload:
            targets = payload["targets"]
            allowed_targets = set(DEFAULT_TARGETS) | {"weightGoal"}
            if not isinstance(targets, dict) or not set(targets) <= allowed_targets:
                raise ValueError("invalid targets")
            clean_targets = {}
            for key, value in targets.items():
                number = finite_number(value)
                if number <= 0:
                    raise ValueError("targets must be positive")
                clean_targets[key] = number
            data["targets"].update(clean_targets)
        if "favorites" in payload:
            favorites = payload["favorites"]
            if not isinstance(favorites, list):
                raise ValueError("favorites must be an array")
            data["favorites"] = [validate_meal(meal) for meal in favorites]
        if not set(payload) & {"day", "targets", "favorites"}:
            raise ValueError("no supported update supplied")
        if weight_changed:
            recalculated = recalculate_weight(data)
        if recalculated:
            data["recalculated"] = True

    def _update_profile(self, payload: dict[str, Any]) -> None:
        allowed = PROFILE_FIELDS | {"weight_kg", "created", "updated", "generation", "expected"}
        if not set(payload) <= allowed:
            raise ValueError("invalid profile fields")
        with DATA_LOCK:
            if not self._matches_generation(payload):
                return
            data = read_data(self.config.db_path)
            existing = data["profile"]
            if "expected" in payload:
                expected = payload["expected"]
                if (not isinstance(expected, dict)
                        or expected.keys() not in ({"profile", "latestWeight"}, {"profile", "latestWeight", "targets"})
                        or not isinstance(expected["profile"], dict)):
                    raise ValueError("invalid profile comparison")
                if "targets" in expected and (not isinstance(expected["targets"], dict)
                                              or expected["targets"].keys() != RECALCULATED_TARGETS):
                    raise ValueError("invalid profile comparison")
                if (not same_json_record(existing, expected["profile"])
                        or not same_json_record(latest_weight(data["days"]), expected["latestWeight"])):
                    self._error(HTTPStatus.CONFLICT, "profile or weight changed")
                    return
                if "targets" in expected and not recalculated_targets_match(data, expected["targets"]):
                    self._error(HTTPStatus.CONFLICT, "targets changed")
                    return
            merged = {key: value for key, value in existing.items() if key in PROFILE_FIELDS}
            merged.update({key: value for key, value in payload.items() if key in PROFILE_FIELDS})
            profile = validate_profile(merged)
            explicit_weight = payload.get("weight_kg")
            if explicit_weight not in (None, ""):
                weight = _number(explicit_weight)
                if weight <= 0:
                    raise ValueError("weight_kg must be positive")
            else:
                weight = latest_weight(data["days"])
                if weight is None:
                    raise ValueError("weight is required; provide weight_kg or add a day weight")
            now = _iso_now()
            profile["created"] = existing.get("created", now)
            profile["updated"] = now
            data["profile"] = profile
            data["settings"] = {**DEFAULT_SETTINGS, **data["settings"]}
            data["targets"] = calculate_targets(profile, weight, data["targets"])
            db.write_data(self.config.db_path, data)
            if self.server.mcp_reviews and profile.get("chronic_illness") is not True:
                self.server.mcp_reviews.clear_health()
            self._json(HTTPStatus.OK, {"profile": profile, "targets": data["targets"]})

    def _update_settings(self, payload: dict[str, Any]) -> None:
        changes = {key: value for key, value in payload.items() if key != "generation"}
        if not set(changes) <= set(DEFAULT_SETTINGS):
            raise ValueError("invalid settings fields")
        validate_settings(changes)
        with DATA_LOCK:
            if not self._matches_generation(payload):
                return
            data = read_data(self.config.db_path)
            data["settings"].update(changes)
            db.write_data(self.config.db_path, data)
            self._json(HTTPStatus.OK, data["settings"])


class FuelServer(ThreadingHTTPServer):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.deletions: dict[bytes, Deletion] = {}
        self.mcp_reviews = None
        self.backup_status = ({"state": "disabled", "keep": 0}, None)

    def service_actions(self):
        # Drop deleted data after the undo window even with no further requests.
        if (self.deletions or self.mcp_reviews) and DATA_LOCK.acquire(blocking=False):
            try:
                if self.mcp_reviews:
                    self.mcp_reviews.expire()
                now = fuel_auth.elapsed_seconds()
                for key, entry in list(self.deletions.items()):
                    if entry.expires <= now:
                        del self.deletions[key]
            except OSError:
                # If the deadline clock is unavailable, retire temporary
                # permissions instead of stopping the HTTP service.
                self.deletions.clear()
                if self.mcp_reviews:
                    self.mcp_reviews.pending.clear()
            finally:
                DATA_LOCK.release()


class IPv6Server(FuelServer):
    address_family = socket.AF_INET6


def local_origin(host: str, port: int) -> str:
    authority = f"[{ipaddress.IPv6Address(host)}]" if ":" in host else host
    return f"http://{authority}:{port}"


def validate_server_config(host: str, port: int, config: RuntimeConfig) -> None:
    if not 0 <= port <= 65535:
        raise ValueError("invalid backend port")
    if config.vision_model is not None:
        vision.check_model(config.vision_model)
    # The backend must never expose cleartext authentication to a network.
    try:
        loopback = ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = host == "localhost"
    if not loopback:
        raise ValueError("backend must bind to loopback, including behind an HTTPS proxy")
    if config.origin:
        parsed = urlsplit(config.origin)
        if (parsed.scheme != "https" or not parsed.netloc or not parsed.hostname
                or parsed.username is not None or parsed.password is not None
                or parsed.path or parsed.query or parsed.fragment
                or not re.fullmatch(r"[A-Za-z0-9.\-\[\]:]+", parsed.netloc)
                or config.origin != f"https://{parsed.netloc}"):
            raise ValueError("proxy origin must be an exact HTTPS origin")
        try:
            origin_port = parsed.port
            hostname = parsed.hostname or ""
            if origin_port is not None and (origin_port == 443 or origin_port == 0 or not parsed.netloc.endswith(f":{origin_port}")):
                raise ValueError("noncanonical port")
            if ':' in hostname:
                if str(ipaddress.IPv6Address(hostname)) != hostname or not parsed.netloc.startswith(f'[{hostname}]'):
                    raise ValueError("noncanonical IPv6 address")
            elif re.fullmatch(r'[0-9.]+', hostname):
                if str(ipaddress.IPv4Address(hostname)) != hostname:
                    raise ValueError("noncanonical IPv4 address")
            elif (len(hostname) > 253 or not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in hostname.split('.'))):
                raise ValueError("invalid hostname")
            authority = f'[{hostname}]' if ':' in hostname else hostname
            if parsed.netloc != authority + (f':{origin_port}' if origin_port is not None else ''):
                raise ValueError("noncanonical authority")
        except ValueError as exc:
            raise ValueError("invalid or noncanonical HTTPS origin") from exc


def make_server(host: str, port: int, config: RuntimeConfig) -> ThreadingHTTPServer:
    validate_server_config(host, port, config)
    # A running package is immutable. A worker installing across a package
    # switch must reject any response belonging to a different shell.
    worker = (STATIC_ROOT / "sw.js").read_text(encoding="utf-8")
    shell = re.search(r"^const CACHE_NAME = '(fuel-v[0-9]+)';$", worker, re.MULTILINE)
    if not shell:
        raise ValueError("missing service worker shell version")
    server_class = IPv6Server if ":" in host else FuelServer
    server = server_class(("127.0.0.1" if host == "localhost" else host, port), FuelHandler)
    server.shell_version = shell.group(1)
    server.config = config  # type: ignore[attr-defined]
    server.origin = config.origin or local_origin(host, server.server_port)  # type: ignore[attr-defined]
    server.auth = fuel_auth.AuthStore(config.auth_dir)  # type: ignore[attr-defined]
    return server


def backup_worker(httpd: FuelServer, database: Path, keep: int, stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            snapshot = backups.daily(database, validate_snapshot, keep)
            if snapshot:
                result = {"state": "verified", "keep": keep, "date": snapshot.stem[6:]}
            else:
                result = {"state": "waiting", "keep": keep}
        except (ValueError, TypeError, OSError, sqlite3.Error, OverflowError):
            result = {"state": "failed", "keep": keep}
        # Publish one pair for concurrent status reads. This is the completion
        # time of the check, not when the file was created or the API was read.
        httpd.backup_status = (result, _iso_now())
        if result["state"] == "failed":
            print("Fuel daily backup failed; check the database and backup directory.",
                  file=sys.stderr, flush=True)
        stop.wait(3600)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--host", default=os.environ.get("FUEL_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("FUEL_PORT", "8123")))
    parser.add_argument("--db", type=Path)
    parser.add_argument("--auth-dir", type=Path, default=DEFAULT_DATA_DIR / "auth")
    parser.add_argument("--mcp-runtime-dir", type=Path, help="opt in to a local MCP socket in a private runtime directory")
    parser.add_argument("--origin", help="exact public HTTPS origin when behind a reverse proxy")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--set-password", action="store_true", help="interactively set or reset the local password and revoke sessions")
    action.add_argument("--backup-now", action="store_true", help="make a private manual snapshot and exit")
    action.add_argument("--check-backup", type=Path, help="check a Fuel snapshot without restoring")
    action.add_argument("--restore-backup", type=Path, help="offline restore; requires --db and --confirm-restore")
    parser.add_argument("--confirm-restore", action="store_true", help="confirm offline restore into --db")
    parser.add_argument("--backup-keep", type=int, default=os.environ.get("FUEL_BACKUP_KEEP", "7"),
                        help="scheduled daily copies to retain (0 disables, default 7)")
    args = parser.parse_args()
    if not 0 <= args.backup_keep <= 365:
        parser.error("--backup-keep must be between 0 and 365")
    if args.confirm_restore != bool(args.restore_backup):
        parser.error("restore requires both --restore-backup and --confirm-restore")
    if args.restore_backup and not args.db:
        parser.error("restore requires an explicit --db destination")
    args.db = args.db or Path(os.environ.get("FUEL_DB_FILE", DEFAULT_DB_PATH))
    try:
        if args.check_backup:
            data = backups.read(args.check_backup, validate_snapshot, snapshot=True)
            print(f"Valid Fuel snapshot: {len(data['days'])} days")
            return
        if args.backup_now:
            with backups.database_lock(args.db):
                print(f"Manual snapshot: {backups.create(args.db, validate_snapshot)}")
            return
        if args.restore_backup:
            safety = backups.restore(args.db, args.restore_backup, validate_snapshot)
            if safety:
                print(f"Pre-restore snapshot: {safety}")
            print(f"Restored nutrition database: {args.db}")
            return
    except (ValueError, TypeError, OSError, sqlite3.Error, OverflowError):
        parser.error("backup operation failed; check file format, ownership, permissions and whether Fuel is stopped")

    if args.set_password:
        if not sys.stdin.isatty() or not sys.stderr.isatty():
            parser.error("password setup requires an interactive terminal")
        try:
            password = getpass.getpass("New password: ")
            confirmation = getpass.getpass("Confirm password: ")
            if not hmac.compare_digest(password.encode(), confirmation.encode()):
                parser.error("passwords do not match")
            fuel_auth.AuthStore(args.auth_dir).set_password(password)
        except (ValueError, OSError, sqlite3.Error) as exc:
            parser.error(f"password setup failed: {exc}")
        print("Password updated; all sessions revoked.")
        return

    config = RuntimeConfig(args.db, args.auth_dir, args.origin, os.environ.get("FUEL_VISION_MODEL") or None)
    # Reject configuration errors before creating a database or writer lock.
    # make_server also validates independent callers at the bind boundary.
    try:
        validate_server_config(args.host, args.port, config)
    except ValueError:
        parser.error("invalid server configuration; check loopback host, port, HTTPS origin and local vision model name")
    # Snapshot reads require the diary itself to be a regular file. Do
    # not serve a path that cannot be backed up or create a missing link
    # target as a new diary. Operators must keep parent paths stable.
    if args.db.is_symlink():
        parser.error("diary file is a symbolic link; verify the database and use its real path")
    with ExitStack() as locks:
        try:
            locks.enter_context(backups.writer_lock(args.db))
        except (ValueError, OSError, RuntimeError):
            parser.error("cannot acquire diary writer lock; check running servers, paths, "
                         "SQLite sidecars and permissions")
        if not args.db.exists():
            db.initialize_database(args.db)
        locks.enter_context(backups.database_lock(args.db))
        try:
            if not args.db.stat().st_size:
                # The writer lock already ruled out orphan sidecars. Prepare
                # a pre-created empty file before the backup worker can run.
                db.initialize_database(args.db)
            else:
                # Reject misplaced snapshots and incompatible layouts before binding.
                with closing(sqlite3.connect(args.db.absolute().as_uri() + "?mode=rw", uri=True)) as conn:
                    db.require_diary(conn)
        except (OSError, sqlite3.Error):
            parser.error("cannot open live diary; check the database path, layout and permissions. "
                         "For a Fuel snapshot use --check-backup and restore to a separate path")
        httpd = make_server(args.host, args.port, config)
        stop = threading.Event()
        worker = threading.Thread(target=backup_worker, args=(httpd, args.db, args.backup_keep, stop), daemon=True)
        if args.backup_keep:
            httpd.backup_status = ({"state": "checking", "keep": args.backup_keep}, None)
            worker.start()
        try:
            mcp = nullcontext()
            if args.mcp_runtime_dir:
                from mcp_local import MCPAuthStore, listener
                from mcp_changes import Reviews

                def load_diary():
                    with DATA_LOCK:
                        return read_data(args.db)

                store = MCPAuthStore(args.auth_dir)
                httpd.mcp_reviews = Reviews(store, args.db, DATA_LOCK, read_data, DEFAULT_TARGETS,
                                            validate_dose, validate_attack)
                mcp = listener(args.mcp_runtime_dir, store, load_diary, DEFAULT_TARGETS, httpd.mcp_reviews)
            with mcp:
                print(f"Fuel listening on {local_origin(args.host, httpd.server_port)} (database: {args.db})", flush=True)
                httpd.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            httpd.server_close()
            stop.set()
            if args.backup_keep:
                worker.join()


if __name__ == "__main__":
    main()
