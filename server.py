#!/usr/bin/env python3
"""Fuel: dependency-free nutrition tracker service."""

from __future__ import annotations

import argparse
import difflib
import getpass
import hmac
import ipaddress
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from http import HTTPStatus
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import db
import fuel_auth
import mcp_auth
import mcp_protocol
import provider_credentials
from generic_foods import find_generic_foods

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_BODY = 1_000_000
DEFAULT_DATA_DIR = Path(os.environ.get("FUEL_DATA_DIR", Path.home() / "fuel-data"))
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "fuel.db"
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
PROVIDER_LOCK = threading.Lock()
MCP_LOCK = threading.RLock()
MCP_MAX_BODY = 65536
MCP_MAX_RESPONSE = 1_000_000
MCP_MAX_CONCURRENT = 16
MCP_MAX_CONCURRENT_PER_CLIENT = 4
MCP_MAX_SESSIONS_PER_CLIENT = 8
MCP_BODY_TIMEOUT = 10.0
MCP_CONNECTIONS = threading.BoundedSemaphore(MCP_MAX_CONCURRENT)
MCP_CLIENT_CONNECTIONS: dict[str, int] = {}
MAX_CONNECTIONS = 64
HEADER_TIMEOUT = 5.0
CONNECTION_IDLE_TIMEOUT = 10.0
CONNECTIONS = threading.BoundedSemaphore(MAX_CONNECTIONS)
PROVIDERS = ("openai", "anthropic", "google", "other")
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
DEFAULT_SETTINGS = {
    "timezone": "Europe/Vienna", "language": "en",
    "ai_provider": "none", "mcp_access": "disabled",
}
SETTING_CHOICES = {
    "language": {"de", "en"},
    "ai_provider": {"none", "openai", "anthropic", "google", "other"},
    "mcp_access": {"disabled", "read-only", "read-write"},
}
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

@dataclass(frozen=True)
class RuntimeConfig:
    db_path: Path
    auth_dir: Path = DEFAULT_DATA_DIR / "auth"
    origin: str | None = None
    mcp_enabled: bool = False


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


class _DeadlineReader(io.RawIOBase):
    """Apply one absolute deadline across all reads of the request line and headers."""

    def __init__(self, handler: Any, raw: Any):
        self.handler = handler
        self.raw = raw

    def readable(self) -> bool:
        return True

    def readinto(self, buffer: Any) -> int:
        deadline = self.handler.header_deadline
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("header deadline exceeded")
            self.handler.connection.settimeout(remaining)
        return self.raw.readinto(buffer)

    def close(self) -> None:
        try:
            self.raw.close()
        finally:
            super().close()


class BoundedHTTPServer(ThreadingHTTPServer):
    """Reserve capacity before creating a worker, not after parsing headers."""

    def process_request(self, request: Any, client_address: Any) -> None:
        if not CONNECTIONS.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            request.settimeout(CONNECTION_IDLE_TIMEOUT)
            super().process_request(request, client_address)
        except BaseException:
            CONNECTIONS.release()
            raise

    def process_request_thread(self, request: Any, client_address: Any) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            CONNECTIONS.release()


class FuelHandler(BaseHTTPRequestHandler):
    server_version = "Fuel/0.1"

    def setup(self) -> None:
        super().setup()
        self.header_deadline = None
        raw = self.rfile.detach()
        # A single raw recv per readinto is essential to enforce the deadline
        # even when the peer trickles bytes without ever going idle.
        self.rfile = io.BufferedReader(_DeadlineReader(self, raw))

    def handle_one_request(self) -> None:
        self.header_deadline = time.monotonic() + HEADER_TIMEOUT
        try:
            super().handle_one_request()
        finally:
            self.header_deadline = None

    @property
    def config(self) -> RuntimeConfig:
        return self.server.config  # type: ignore[attr-defined]

    def log_message(self, fmt: str, *args: Any) -> None:
        # Request targets and parser errors can contain credentials or personal data.
        pass

    def parse_request(self) -> bool:
        if not super().parse_request():
            return False
        if self.header_deadline is not None and time.monotonic() > self.header_deadline:
            raise TimeoutError("header deadline exceeded")
        self.header_deadline = None
        self.connection.settimeout(CONNECTION_IDLE_TIMEOUT)
        path = self._path()
        if path == "/mcp":
            origin = self.server.origin  # type: ignore[attr-defined]
            if (self.headers.get_all("Host") != [urlsplit(origin).netloc]
                    or len(self.headers.get_all("Origin", [])) > 1
                    or (self.headers.get("Origin") is not None and self.headers.get("Origin") != origin)):
                self.close_connection = True
                self._error(HTTPStatus.FORBIDDEN, "invalid host or origin")
                return False
            return True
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
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, value: Any, headers: dict[str, str] | None = None) -> None:
        self._send(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8", headers)

    def _error(self, status: int, message: str) -> None:
        self._json(status, {"error": message})

    def _read_body(self, length: int, timeout: float) -> bytes:
        deadline = time.monotonic() + timeout
        chunks = []
        remaining = length
        while remaining:
            left = deadline - time.monotonic()
            if left <= 0:
                raise TimeoutError("body deadline exceeded")
            self.connection.settimeout(left)
            chunk = self.rfile.read1(remaining)
            if not chunk:
                raise ValueError("incomplete request body")
            chunks.append(chunk)
            remaining -= len(chunk)
        self.connection.settimeout(CONNECTION_IDLE_TIMEOUT)
        return b''.join(chunks)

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
            return json.loads(self._read_body(length, CONNECTION_IDLE_TIMEOUT))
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
        if path == "/mcp":
            self._mcp()
            return
        if path == "/api/mcp-clients":
            self._mcp_admin()
            return
        if path == "/api/provider-credentials":
            self._provider_credentials()
            return
        if path == "/api/auth/session":
            self._json(HTTPStatus.OK, {"authenticated": True, "csrf_token": self.csrf_token})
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
                    self._json(HTTPStatus.OK, read_data(self.config.db_path))
            except (OSError, ValueError, json.JSONDecodeError, sqlite3.Error):
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")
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
            try:
                self._send(HTTPStatus.OK, DASHBOARD_PATH.read_bytes(), "text/html; charset=utf-8")
            except OSError:
                self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "dashboard unavailable")
            return
        self._error(HTTPStatus.NOT_FOUND, "not found")

    def do_POST(self) -> None:
        path = self._path()
        if path == "/mcp":
            self._mcp()
            return
        if path == "/api/mcp-clients":
            self._mcp_admin(write=True)
            return
        if path == "/api/provider-credentials":
            self._provider_credentials(write=True)
            return
        if path == "/api/auth/logout":
            try:
                self.server.auth.revoke(self.auth_token)  # type: ignore[attr-defined]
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
            if path == "/api/meals":
                self._update_meals(payload)
                return
            if path == "/api/data":
                self._update_data(payload)
                return
            if path == "/api/profile":
                self._update_profile(payload)
                return
            if path == "/api/settings":
                self._update_settings(payload)
                return
            self._error(HTTPStatus.NOT_FOUND, "not found")
        except (ValueError, KeyError, IndexError) as exc:
            self._error(HTTPStatus.BAD_REQUEST, str(exc))
        except (OSError, json.JSONDecodeError, sqlite3.Error):
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, "data store unavailable")

    def _mcp_admin(self, write: bool = False) -> None:
        if not self.config.mcp_enabled:
            self._error(HTTPStatus.NOT_FOUND, "not found")
            return
        try:
            payload = self._read_json() if write else None
            with MCP_LOCK:
                store = self.server.mcp_auth
                if write:
                    if not isinstance(payload, dict):
                        raise ValueError
                    if set(payload) == {"action", "name", "grants"} and payload["action"] == "issue":
                        # Write grants are deliberately unavailable until transactional idempotency exists.
                        if payload["grants"] != ["read"]:
                            raise ValueError
                        client_id, token = store.issue(payload["name"], payload["grants"])
                        status, result = HTTPStatus.CREATED, {"id": client_id, "token": token, "write_enabled": False}
                    else:
                        if set(payload) != {"action", "id"} or payload["action"] != "revoke":
                            raise ValueError
                        store.revoke(payload["id"])
                        sessions = self.server.mcp_sessions
                        for sid in [sid for sid, entry in sessions.items() if entry[0] == payload["id"]]:
                            del sessions[sid]
                        status, result = HTTPStatus.OK, None
                else:
                    status, result = HTTPStatus.OK, None
                if result is None:
                    clients = store.list_clients()
                    for client in clients:
                        client["grants"] = sorted(client["grants"])
                    result = {"clients": clients, "write_enabled": False}
                body = json.dumps(result, ensure_ascii=False).encode()
            self._send(status, body, "application/json; charset=utf-8")
        except (ValueError, UnicodeError):
            self._error(HTTPStatus.BAD_REQUEST, "invalid request")
        except (OSError, sqlite3.Error):
            self._error(HTTPStatus.SERVICE_UNAVAILABLE, "credential store unavailable")

    def do_DELETE(self) -> None:
        if self._path() == "/mcp":
            self._mcp()
        else:
            self._error(HTTPStatus.NOT_FOUND, "not found")

    def _mcp(self) -> None:
        self.close_connection = True
        self.connection.settimeout(MCP_BODY_TIMEOUT)
        if not self.config.mcp_enabled:
            self._error(HTTPStatus.NOT_FOUND, "not found")
            return
        client_slot = None
        global_slot = False
        try:
            headers = self.headers.get_all("Authorization", [])
            token = headers[0][7:] if len(headers) == 1 and headers[0].startswith("Bearer ") else ""
            # Reserve fairly only after authenticating. The reservation spans
            # upload and response; revocation is rechecked at operation time.
            with MCP_LOCK:
                client = self.server.mcp_auth.authenticate(token)
                authorized = bool(client and "read" in client["grants"])
                if authorized:
                    client_id = client["id"]
                    count = MCP_CLIENT_CONNECTIONS.get(client_id, 0)
                    if count < MCP_MAX_CONCURRENT_PER_CLIENT:
                        global_slot = MCP_CONNECTIONS.acquire(blocking=False)
                        if global_slot:
                            MCP_CLIENT_CONNECTIONS[client_id] = count + 1
                            client_slot = client_id
            if not authorized:
                self._error(HTTPStatus.UNAUTHORIZED, "authentication required")
                return
            if client_slot is None:
                if count >= MCP_MAX_CONCURRENT_PER_CLIENT:
                    self._error(HTTPStatus.TOO_MANY_REQUESTS, "client busy")
                else:
                    self._error(HTTPStatus.SERVICE_UNAVAILABLE, "service busy")
                return
            versions = self.headers.get_all("MCP-Protocol-Version", [])
            if len(versions) > 1 or (versions and versions[0] != mcp_protocol.PROTOCOL_VERSION):
                raise ValueError
            message = None
            if self.command == "POST":
                if (len(self.headers.get_all("Content-Length", [])) != 1
                        or self.headers.get_all("Transfer-Encoding", []) or self.headers.get_content_type() != "application/json"):
                    raise ValueError
                length = int(self.headers["Content-Length"])
                if length <= 0 or length > MCP_MAX_BODY:
                    raise ValueError
                body = self._read_body(length, MCP_BODY_TIMEOUT)
                try:
                    message = json.loads(body)
                except (ValueError, UnicodeError):
                    self._json(HTTPStatus.BAD_REQUEST, {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}})
                    return
            with MCP_LOCK:
                client = self.server.mcp_auth.authenticate(token)
                if not client or "read" not in client["grants"]:
                    status, body, extra = HTTPStatus.UNAUTHORIZED, b'{"error":"authentication required"}', {}
                else:
                    status, body, extra = self._mcp_response(client, message)
            # body is an immutable, size-limited snapshot authorized under the lock.
            # A revocation after this point cannot recall bytes already prepared.
            self._send(status, body, "application/json; charset=utf-8", extra)
        except TimeoutError:
            try:
                self._error(HTTPStatus.REQUEST_TIMEOUT, "request timed out")
            except OSError:
                pass
        except (ValueError, UnicodeError):
            try:
                self._error(HTTPStatus.BAD_REQUEST, "invalid request")
            except OSError:
                pass
        except sqlite3.Error:
            try:
                self._error(HTTPStatus.SERVICE_UNAVAILABLE, "service unavailable")
            except OSError:
                pass
        except OSError:
            pass  # Disconnected peers must not disclose details.
        finally:
            if client_slot is not None:
                with MCP_LOCK:
                    count = MCP_CLIENT_CONNECTIONS[client_slot] - 1
                    if count:
                        MCP_CLIENT_CONNECTIONS[client_slot] = count
                    else:
                        del MCP_CLIENT_CONNECTIONS[client_slot]
            if global_slot:
                MCP_CONNECTIONS.release()

    def _mcp_response(self, client: dict, message: Any) -> tuple[int, bytes, dict]:
        """Prepare a bounded immutable response under MCP_LOCK, never write to the socket."""
        def error(status: int, text: str) -> tuple[int, bytes, dict]:
            return status, json.dumps({"error": text}).encode(), {}

        if self.command not in ("POST", "DELETE"):
            return HTTPStatus.METHOD_NOT_ALLOWED, b'', {"Allow": "POST, DELETE"}
        sessions = self.server.mcp_sessions
        now = time.monotonic()
        for expired in [key for key, entry in sessions.items() if now - entry[2] > 3600]:
            del sessions[expired]
        ids = self.headers.get_all("Mcp-Session-Id", [])
        if len(ids) > 1:
            return error(HTTPStatus.BAD_REQUEST, "invalid request")
        sid = ids[0] if ids else None
        if self.command == "DELETE":
            entry = sessions.get(sid)
            if not entry or entry[0] != client["id"]:
                return error(HTTPStatus.NOT_FOUND, "session not found")
            del sessions[sid]
            return HTTPStatus.OK, b'', {}
        extra = {}
        if sid is None and isinstance(message, dict) and message.get("method") == "initialize":
            if sum(entry[0] == client["id"] for entry in sessions.values()) >= MCP_MAX_SESSIONS_PER_CLIENT:
                return error(HTTPStatus.TOO_MANY_REQUESTS, "client session limit reached")
            if len(sessions) >= 256:
                return error(HTTPStatus.SERVICE_UNAVAILABLE, "session limit reached")
            sid = secrets.token_urlsafe(24)
            session = mcp_protocol.MCPSession(self._mcp_day)
            response = session.handle(message)
            if response and "result" in response:
                sessions[sid] = (client["id"], session, now)
                extra = {"Mcp-Session-Id": sid}
        else:
            entry = sessions.get(sid)
            if not entry or entry[0] != client["id"]:
                return error(HTTPStatus.NOT_FOUND, "session not found")
            sessions[sid] = (entry[0], entry[1], now)
            if (isinstance(message, dict) and message.get("jsonrpc") == "2.0"
                    and "method" not in message and "id" in message
                    and (("result" in message) != ("error" in message))):
                return HTTPStatus.ACCEPTED, b'', {}
            response = entry[1].handle(message)
        if response is None:
            return HTTPStatus.ACCEPTED, b'', {}
        body = json.dumps(response, ensure_ascii=False).encode()
        if len(body) > MCP_MAX_RESPONSE:
            return error(HTTPStatus.SERVICE_UNAVAILABLE, "response too large")
        return HTTPStatus.OK, body, extra

    def _mcp_day(self, date: str) -> dict:
        # Explicit field allowlists: historical data may contain arbitrary extra fields.
        with DATA_LOCK:
            day = read_data(self.config.db_path)["days"].get(date, {})
        if not isinstance(day, dict):
            return {"meals": [], "water": None}
        meals = []
        for meal in day.get("meals", []) if isinstance(day.get("meals"), list) else []:
            if not isinstance(meal, dict):
                continue
            clean = {k: meal[k] for k in ("name", "time") if isinstance(meal.get(k), str)}
            items = []
            for item in meal.get("items", []) if isinstance(meal.get("items"), list) else []:
                if not isinstance(item, dict):
                    continue
                clean_item = {k: item[k] for k in ("name", "brand", "qty") if isinstance(item.get(k), str)}
                for k in ("kcal", "protein", "carbs", "fat", *MICRONUTRIENT_FIELDS):
                    if type(item.get(k)) in (int, float):
                        clean_item[k] = item[k]
                items.append(clean_item)
            clean["items"] = items
            meals.append(clean)
        water = day.get("water")
        return {"meals": meals, "water": water if type(water) in (int, float) else None}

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
        if not set(payload) <= set(DEFAULT_SETTINGS):
            raise ValueError("invalid settings fields")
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
        with DATA_LOCK:
            data = read_data(self.config.db_path)
            data["settings"].update(payload)
            db.write_data(self.config.db_path, data)
            self._json(HTTPStatus.OK, data["settings"])


def make_server(host: str, port: int, config: RuntimeConfig) -> ThreadingHTTPServer:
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
    server = BoundedHTTPServer(("127.0.0.1" if host == "localhost" else host, port), FuelHandler)
    server.config = config  # type: ignore[attr-defined]
    server.origin = config.origin or f"http://{host}:{server.server_port}"  # type: ignore[attr-defined]
    server.auth = fuel_auth.AuthStore(config.auth_dir)  # type: ignore[attr-defined]
    server.mcp_auth = mcp_auth.MCPAuthStore(config.auth_dir)  # type: ignore[attr-defined]
    server.mcp_sessions = {}  # type: ignore[attr-defined]
    if config.mcp_enabled:
        server.mcp_auth.set_enabled(True)  # type: ignore[attr-defined]
    return server


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default=os.environ.get("FUEL_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("FUEL_PORT", "8123")))
    parser.add_argument("--db", type=Path, default=Path(os.environ.get("FUEL_DB_FILE", DEFAULT_DB_PATH)))
    parser.add_argument("--auth-dir", type=Path, default=DEFAULT_DATA_DIR / "auth")
    parser.add_argument("--origin", help="exact public HTTPS origin when behind a reverse proxy")
    parser.add_argument("--enable-mcp", action="store_true", help="explicitly enable read-only MCP access")
    parser.add_argument("--set-password", action="store_true", help="interactively set or reset the local password and revoke sessions")
    args = parser.parse_args()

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

    if not args.db.exists():
        db.initialize_database(args.db)

    config = RuntimeConfig(args.db, args.auth_dir, args.origin, args.enable_mcp)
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
