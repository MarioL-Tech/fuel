#!/usr/bin/env python3
"""Fuel: authenticated, dependency-free nutrition tracker service."""

from __future__ import annotations

import argparse
import base64
import difflib
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import db
from generic_foods import find_generic_foods

SESSION_SECONDS = 30 * 24 * 60 * 60
SESSION_COOKIE = "fuel_session"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_BODY = 1_000_000
DEFAULT_DATA_DIR = Path(os.environ.get("FUEL_DATA_DIR", Path.home() / "fuel-data"))
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "fuel.db"
DEFAULT_AUTH_PATH = DEFAULT_DATA_DIR / "auth.json"
DASHBOARD_PATH = Path(__file__).with_name("nutrition-overlay.html")
STATIC_ROOT = Path(__file__).with_name("static").resolve()
STATIC_TYPES = {
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".ico": "image/x-icon",
}
DATA_LOCK = threading.Lock()
OFF_CACHE_LOCK = threading.Lock()
OFF_CACHE: dict[tuple[str, str], tuple[float, Any]] = {}
OFF_CACHE_SECONDS = 15 * 60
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
DEFAULT_SETTINGS = {"timezone": "Europe/Vienna", "language": "en"}
ACTIVITY_LEVELS = {1.2, 1.375, 1.55, 1.725, 1.9}
PROFILE_FIELDS = {
    "age", "sex", "height_cm", "activity", "goal", "chronic_illness",
    "chronic_illness_note", "protein_per_kg", "weight_change_per_week",
}
MICRONUTRIENT_FIELDS = set(RDI_TARGETS)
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

LOGIN_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0d1117"><title>Fuel — Login</title>
<style>:root{color-scheme:dark;--bg:#0d1117;--panel:#161b22;--border:#2a3441;--text:#e6edf3;--muted:#8b98a5;--accent:#5b8cff;--error:#ff5f5f}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;background:radial-gradient(700px 450px at 60% 0,rgba(91,140,255,.17),transparent 65%),var(--bg);color:var(--text);font-family:"Segoe UI",system-ui,sans-serif}.card{width:min(400px,100%);padding:30px;border:1px solid var(--border);border-radius:24px;background:linear-gradient(150deg,rgba(27,34,44,.96),rgba(20,25,33,.92));box-shadow:0 24px 70px rgba(0,0,0,.4)}.brand{font-size:28px;font-weight:800;letter-spacing:-.05em;margin-bottom:4px}.sub{color:var(--muted);font-size:13px;margin-bottom:24px}label{display:block;color:var(--muted);font-size:11px;font-weight:700;margin:14px 0 6px}input,button{width:100%;height:48px;border-radius:14px;font:inherit}input{border:1px solid var(--border);background:rgba(13,17,23,.72);color:var(--text);padding:0 14px}input:focus{outline:2px solid var(--accent);outline-offset:2px}.remember{display:flex;align-items:center;gap:9px;font-size:12px;margin:14px 0 0;cursor:pointer}.remember input{width:16px;height:16px;margin:0;padding:0;border-radius:4px;accent-color:var(--accent)}button{margin-top:20px;border:1px solid rgba(91,140,255,.4);background:rgba(91,140,255,.16);color:#b9ceff;font-weight:800;cursor:pointer}.error{min-height:20px;margin-top:12px;color:var(--error);font-size:12px}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}</style></head>
<body><main class="card"><div class="brand">fuel</div><div class="sub">Sign in to open your nutrition dashboard.</div><form id="login"><label for="username">Username</label><input id="username" name="username" autocomplete="username" required autofocus><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required><label class="remember"><input id="remember" name="remember" type="checkbox" checked>Remember me</label><button type="submit">Sign in</button><div class="error" id="error" role="alert"></div></form></main><script>document.getElementById('login').addEventListener('submit',async e=>{e.preventDefault();const error=document.getElementById('error');error.textContent='';const data=Object.fromEntries(new FormData(e.currentTarget));data.remember=document.getElementById('remember').checked;try{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store'});if(!r.ok){const b=await r.json();throw new Error(b.error||'Login failed')}location.replace('/')}catch(x){error.textContent=x.message}});</script></body></html>"""


@dataclass(frozen=True)
class RuntimeConfig:
    db_path: Path
    username: str
    password_salt: bytes
    password_hash: bytes
    session_secret: bytes


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def hash_password(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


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


def atomic_json_write(path: Path, value: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{secrets.token_hex(4)}.tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(value, handle, indent=2, ensure_ascii=False)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def initialize_files(db_path: Path, auth_path: Path, username: str, password: str) -> None:
    db.initialize_database(db_path)
    if not auth_path.exists():
        salt = secrets.token_bytes(16)
        auth = {
            "username": username,
            "password_salt": _b64(salt),
            "password_hash": _b64(hash_password(password, salt)),
            "session_secret": _b64(secrets.token_bytes(32)),
        }
        atomic_json_write(auth_path, auth)


def load_runtime_config(db_path: Path, auth_path: Path) -> RuntimeConfig:
    with auth_path.open(encoding="utf-8") as handle:
        auth = json.load(handle)
    username = os.environ.get("FUEL_USERNAME", auth["username"])
    salt = _unb64(auth["password_salt"])
    password_hash = _unb64(auth["password_hash"])
    if password := os.environ.get("FUEL_PASSWORD"):
        salt = secrets.token_bytes(16)
        password_hash = hash_password(password, salt)
    return RuntimeConfig(db_path, username, salt, password_hash, _unb64(auth["session_secret"]))


def read_data(path: Path) -> dict[str, Any]:
    value = db.read_data(path)
    if not isinstance(value, dict) or not isinstance(value.get("days"), dict):
        raise ValueError("data store must contain an object with a days object")
    raw_targets = value.get("targets")
    value["targets"] = {**DEFAULT_TARGETS, **(raw_targets if isinstance(raw_targets, dict) else {})}
    if not isinstance(value.get("profile"), dict):
        value["profile"] = {}
    raw_settings = value.get("settings")
    value["settings"] = {**DEFAULT_SETTINGS, **(raw_settings if isinstance(raw_settings, dict) else {})}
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
                value = json.load(response)
            if not isinstance(value, dict):
                raise OffUnavailable
            return value
        except urllib.error.HTTPError as exc:
            if exc.code == HTTPStatus.NOT_FOUND:
                raise OffNotFound from exc
            last_error = exc
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, OffUnavailable) as exc:
            last_error = exc
        if attempt == 0:
            time.sleep(1.5)
    raise OffUnavailable from last_error


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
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
    water = (current_targets or {}).get("water", DEFAULT_TARGETS["water"])
    return {"kcal": kcal, "protein": protein, "carbs": carbs, "fat": fat,
            "water": water, **RDI_TARGETS}


def latest_weight(days: dict[str, Any]) -> float | None:
    for date in sorted(days, reverse=True):
        day = days.get(date)
        if isinstance(day, dict) and day.get("weight") not in (None, ""):
            weight = _number(day["weight"])
            if weight > 0:
                return weight
    return None


def normalize_off_nutriments(nutriments: dict[str, Any]) -> dict[str, float]:
    result = {
        target: _number(nutriments.get(source))
        for source, (target, _) in OFF_NUTRIENTS.items()
        if target in {"kcal", "protein", "carbs", "fat"}
    }
    for source, (target, multiplier) in OFF_NUTRIENTS.items():
        if target in result or source not in nutriments or nutriments[source] in (None, ""):
            continue
        result[target] = round(_number(nutriments[source]) * multiplier, 1)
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


def normalize_off_product(product: Any) -> dict[str, Any] | None:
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
        "per100": normalize_off_nutriments(nutriments),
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


def verify_password(config: RuntimeConfig, username: str, password: str) -> bool:
    candidate = hash_password(password, config.password_salt)
    return hmac.compare_digest(username, config.username) and hmac.compare_digest(candidate, config.password_hash)


def make_session(config: RuntimeConfig) -> str:
    payload = f"{config.username}|{int(time.time()) + SESSION_SECONDS}".encode()
    signature = hmac.new(config.session_secret, payload, hashlib.sha256).digest()
    return f"{_b64(payload)}.{_b64(signature)}"


def valid_session(config: RuntimeConfig, token: str) -> bool:
    try:
        encoded_payload, encoded_signature = token.split(".", 1)
        payload = _unb64(encoded_payload)
        supplied = _unb64(encoded_signature)
        expected = hmac.new(config.session_secret, payload, hashlib.sha256).digest()
        username, expires = payload.decode().rsplit("|", 1)
        return hmac.compare_digest(supplied, expected) and hmac.compare_digest(username, config.username) and int(expires) >= int(time.time())
    except (ValueError, UnicodeDecodeError):
        return False


def validate_date(value: Any) -> str:
    if not isinstance(value, str) or not DATE_RE.fullmatch(value):
        raise ValueError("date must use YYYY-MM-DD")
    time.strptime(value, "%Y-%m-%d")
    return value


def validate_meal(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or not isinstance(value.get("name"), str) or not value["name"].strip():
        raise ValueError("meal must be an object with a non-empty name")
    if "items" in value and not isinstance(value["items"], list):
        raise ValueError("meal items must be an array")
    return value


class FuelHandler(BaseHTTPRequestHandler):
    server_version = "Fuel/1.0"

    @property
    def config(self) -> RuntimeConfig:
        return self.server.config  # type: ignore[attr-defined]

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"{self.address_string()} - {fmt % args}")

    def _path(self) -> str:
        return urlsplit(self.path).path

    def _session_token(self) -> str:
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        morsel = cookie.get(SESSION_COOKIE)
        return morsel.value if morsel else ""

    def _authenticated(self) -> bool:
        return valid_session(self.config, self._session_token())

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
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, value: Any, headers: dict[str, str] | None = None) -> None:
        self._send(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8", headers)

    def _error(self, status: int, message: str) -> None:
        self._json(status, {"error": message})

    def _require_auth(self) -> bool:
        if self._authenticated():
            return True
        self._error(HTTPStatus.UNAUTHORIZED, "authentication required")
        return False

    def _read_json(self) -> Any:
        content_type = self.headers.get_content_type()
        if content_type != "application/json":
            raise ValueError("Content-Type must be application/json")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as exc:
            raise ValueError("invalid Content-Length") from exc
        if length <= 0 or length > MAX_BODY:
            raise ValueError("request body is empty or too large")
        try:
            return json.loads(self.rfile.read(length))
        except json.JSONDecodeError as exc:
            raise ValueError("invalid JSON") from exc

    def _serve_static(self, relative_path: str) -> None:
        try:
            relative = Path(unquote(relative_path))
            candidate = (STATIC_ROOT / relative).resolve()
            if relative.is_absolute() or not candidate.is_relative_to(STATIC_ROOT) or not candidate.is_file():
                raise FileNotFoundError
            content_type = STATIC_TYPES.get(candidate.suffix.lower())
            if content_type is None:
                raise FileNotFoundError
            self._send(HTTPStatus.OK, candidate.read_bytes(), content_type)
        except (OSError, ValueError):
            self._error(HTTPStatus.NOT_FOUND, "not found")

    def do_GET(self) -> None:
        path = self._path()
        if path.startswith("/static/"):
            self._serve_static(path.removeprefix("/static/"))
            return
        if path == "/manifest.webmanifest":
            self._serve_static("manifest.webmanifest")
            return
        if path == "/sw.js":
            self._serve_static("sw.js")
            return
        if path == "/login":
            if self._authenticated():
                self.send_response(HTTPStatus.SEE_OTHER)
                self.send_header("Location", "/")
                self.end_headers()
            else:
                self._send(HTTPStatus.OK, LOGIN_HTML.encode(), "text/html; charset=utf-8")
            return
        if path == "/api/data":
            if not self._require_auth():
                return
            try:
                with DATA_LOCK:
                    self._json(HTTPStatus.OK, read_data(self.config.db_path))
            except (OSError, ValueError, json.JSONDecodeError, sqlite3.Error):
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")
            return
        if path == "/api/search":
            if not self._require_auth():
                return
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
                    except (OffUnavailable, TimeoutError, OSError, urllib.error.URLError):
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
            except (OffUnavailable, OffNotFound, TimeoutError, OSError, urllib.error.URLError):
                self._error(HTTPStatus.BAD_GATEWAY, "food database unavailable, try again later")
            return
        if path == "/api/product":
            if not self._require_auth():
                return
            code = parse_qs(urlsplit(self.path).query).get("code", [""])[0].strip()
            if not code.isdigit():
                self._error(HTTPStatus.BAD_REQUEST, "code must contain digits only")
                return
            try:
                with DATA_LOCK:
                    language = read_data(self.config.db_path)["settings"]["language"]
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
            if not self._authenticated():
                self.send_response(HTTPStatus.SEE_OTHER)
                self.send_header("Location", "/login")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
            try:
                self._send(HTTPStatus.OK, DASHBOARD_PATH.read_bytes(), "text/html; charset=utf-8")
            except OSError:
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "dashboard unavailable")
            return
        self._error(HTTPStatus.NOT_FOUND, "not found")

    def do_POST(self) -> None:
        path = self._path()
        try:
            payload = self._read_json()
            if not isinstance(payload, dict):
                raise ValueError("JSON body must be an object")
            if path == "/api/login":
                username = payload.get("username", "")
                password = payload.get("password", "")
                if not isinstance(username, str) or not isinstance(password, str) or not verify_password(self.config, username, password):
                    self._error(HTTPStatus.UNAUTHORIZED, "invalid credentials")
                    return
                cookie = f"{SESSION_COOKIE}={make_session(self.config)}; Path=/; HttpOnly; SameSite=Strict"
                if payload.get("remember", True):
                    cookie += f"; Max-Age={SESSION_SECONDS}"
                self._json(HTTPStatus.OK, {"ok": True}, {"Set-Cookie": cookie})
                return
            if path == "/api/logout":
                if not self._require_auth():
                    return
                cookie = f"{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"
                self._json(HTTPStatus.OK, {"ok": True}, {"Set-Cookie": cookie})
                return
            if path == "/api/meals":
                if not self._require_auth():
                    return
                self._update_meals(payload)
                return
            if path == "/api/data":
                if not self._require_auth():
                    return
                self._update_data(payload)
                return
            if path == "/api/profile":
                if not self._require_auth():
                    return
                self._update_profile(payload)
                return
            if path == "/api/settings":
                if not self._require_auth():
                    return
                self._update_settings(payload)
                return
            self._error(HTTPStatus.NOT_FOUND, "not found")
        except (ValueError, KeyError, IndexError) as exc:
            self._error(HTTPStatus.BAD_REQUEST, str(exc))
        except (OSError, json.JSONDecodeError, sqlite3.Error):
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")

    def _update_meals(self, payload: dict[str, Any]) -> None:
        date = validate_date(payload.get("date"))
        action = payload.get("action", "append")
        with DATA_LOCK:
            data = read_data(self.config.db_path)
            day = data["days"].setdefault(date, {})
            meals = day.setdefault("meals", [])
            if not isinstance(meals, list):
                raise ValueError("day meals must be an array")
            if action == "append":
                meal = validate_meal(payload.get("meal"))
                meals.append(meal)
                recent = data.setdefault("recent", [])
                if not isinstance(recent, list):
                    recent = data["recent"] = []
                for item in meal.get("items", []):
                    if not isinstance(item, dict) or not str(item.get("name") or "").strip():
                        continue
                    allowed = {"name", "brand", "code", "qty", "kcal", "protein", "carbs", "fat",
                               "serving", "per100", "override", *MICRONUTRIENT_FIELDS}
                    clean = {key: value for key, value in item.items() if key in allowed}
                    identity = (str(clean.get("name", "")).strip().casefold(), str(clean.get("code", "")).strip())
                    recent[:] = [old for old in recent if not isinstance(old, dict) or
                                 (str(old.get("name", "")).strip().casefold(), str(old.get("code", "")).strip()) != identity]
                    recent.insert(0, clean)
                del recent[8:]
            elif action == "update":
                index = int(payload.get("index"))
                meals[index] = validate_meal(payload.get("meal"))
            elif action == "delete":
                index = int(payload.get("index"))
                meals.pop(index)
            else:
                raise ValueError("action must be append, update, or delete")
            data["updated"] = date
            db.write_data(self.config.db_path, data)
            self._json(HTTPStatus.OK, data)

    def _update_data(self, payload: dict[str, Any]) -> None:
        allowed_day_fields = {"water", "weight", "note", "symptoms"}
        symptom_flags = {"fatigue", "tiredness", "nausea", "light_sensitivity", "dizziness"}
        with DATA_LOCK:
            data = read_data(self.config.db_path)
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
                        number = float(value)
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
                    number = float(value)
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
            if weight_changed and data["profile"] and (weight := latest_weight(data["days"])) is not None:
                profile = validate_profile(data["profile"])
                data["targets"] = calculate_targets(profile, weight, data["targets"])
                recalculated = True
            db.write_data(self.config.db_path, data)
            if recalculated:
                data["recalculated"] = True
            self._json(HTTPStatus.OK, data)

    def _update_profile(self, payload: dict[str, Any]) -> None:
        allowed = PROFILE_FIELDS | {"weight_kg", "created", "updated"}
        if not set(payload) <= allowed:
            raise ValueError("invalid profile fields")
        with DATA_LOCK:
            data = read_data(self.config.db_path)
            existing = data["profile"]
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
            self._json(HTTPStatus.OK, {"profile": profile, "targets": data["targets"]})

    def _update_settings(self, payload: dict[str, Any]) -> None:
        if not set(payload) <= {"timezone", "language"}:
            raise ValueError("settings may only contain timezone and language")
        timezone = payload.get("timezone")
        language = payload.get("language")
        if language is not None and language not in {"de", "en"}:
            raise ValueError("language must be de or en")
        if timezone is not None and (not isinstance(timezone, str) or not timezone.strip()
                                     or len(timezone) > 100
                                     or not re.fullmatch(r"[A-Za-z0-9._+-]+(?:/[A-Za-z0-9._+-]+)*", timezone)):
            raise ValueError("timezone must be a valid IANA timezone name")
        if timezone is not None:
            try:
                ZoneInfo(timezone)
            except ZoneInfoNotFoundError as exc:
                raise ValueError("timezone must be a valid IANA timezone name") from exc
        with DATA_LOCK:
            data = read_data(self.config.db_path)
            if timezone is not None:
                data["settings"]["timezone"] = timezone
            if language is not None:
                data["settings"]["language"] = language
            db.write_data(self.config.db_path, data)
            self._json(HTTPStatus.OK, data["settings"])


def make_server(host: str, port: int, config: RuntimeConfig) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((host, port), FuelHandler)
    server.config = config  # type: ignore[attr-defined]
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.environ.get("FUEL_HOST", "0.0.0.0"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("FUEL_PORT", "8123")))
    parser.add_argument("--db", type=Path, default=Path(os.environ.get("FUEL_DB_FILE", DEFAULT_DB_PATH)))
    parser.add_argument("--auth", type=Path, default=Path(os.environ.get("FUEL_AUTH_FILE", DEFAULT_AUTH_PATH)))
    args = parser.parse_args()

    username = os.environ.get("FUEL_USERNAME", "mario")
    password = os.environ.get("FUEL_PASSWORD")
    if not args.auth.exists():
        password = password or secrets.token_urlsafe(24)
        initialize_files(args.db, args.auth, username, password)
        if "FUEL_PASSWORD" not in os.environ:
            print(f"Generated initial password for {username}: {password}", flush=True)
    elif not args.db.exists():
        db.initialize_database(args.db)

    config = load_runtime_config(args.db, args.auth)
    httpd = make_server(args.host, args.port, config)
    print(f"Fuel listening on http://{args.host}:{args.port} (database: {args.db})", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
