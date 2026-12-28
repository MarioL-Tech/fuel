"""Scoped MCP projections. Never return arbitrary diary fragments or notes."""
from __future__ import annotations

import math
from datetime import date
from zoneinfo import ZoneInfo

import mcp_foods
import mcp_patterns
from mcp_changes import PROPOSALS, can_propose, medication_plans_on

READS = {
    "get_nutrition": ("nutrition", "Logged meals, portion nutrients, water (ml) and current targets."),
    "get_nutrition_totals": ("nutrition-totals", "Daily logged food totals only. Units: kcal, grams unless "
                             "suffixed _mg or _ug. Null means missing or incomplete, not zero. "
                             "Does not establish that all meals were logged."),
    "get_hydration": ("hydration", "Recorded water in ml only. Null if absent, not a recorded zero."),
    "get_weight": ("weight", "Recorded weight in kg, or null if absent."),
    "get_sleep": ("sleep", "Reported sleep on the wake date, minutes and optional quality."),
    "get_symptoms": ("symptoms", "Daily symptoms, wellbeing and migraine starts. No notes."),
    "get_attacks": ("attacks", "Migraine attacks starting on this date only. No notes. Empty does not mean symptom-free."),
    "get_medication": ("medication", "Recorded doses and effects, not medication advice. No notes."),
    "get_medication_plans": ("medication-plans", "Current schedules matching one diary date. "
                             "Not instructions or history. Never infer taken, skipped or missed doses."),
    "get_routines": ("routines", "Current meal schedules matching this weekday, not recorded intake."),
}
HEALTH = {"sleep", "symptoms", "attacks", "medication", "medication-plans"}
TOOLS = {**READS, "compare_patterns": ("analysis", "Spearman association for matched calendar days. "
         "Requires analysis:read plus sleep:read for sleep (minutes) or sleepQuality (1 poor to 5 excellent, "
         "unrated nights excluded), nutrition:read for other sources (or hydration:read for water) and "
         "symptoms:read for other outcomes (or attacks:read for migraine). "
         "Sleep uses wake date; migraine uses highest peak on start days, "
         "not attack risk. Never infer causation or diagnose."),
         "search_foods": ("foods", "Search local Core, Austrian and saved foods. "
         "Check preparation and match before using per-100 g nutrients. Missing values are unknown.")}


def _fields(obj, names, types):
    # Legacy records can have arbitrary extra fields, including nested objects.
    return {key: obj[key] for key in names if key in obj and type(obj[key]) in types
            and (type(obj[key]) is not float or math.isfinite(obj[key]))}


def _meal(meal, nutrients):
    result = _fields(meal, ("name", "time"), (str,))
    result["items"] = [
        {**_fields(item, ("name", "brand", "qty"), (str,)),
         **_fields(item, nutrients, (int, float))}
        for item in meal.get("items", [])
    ]
    return result


def project(area, data, day_key, targets):
    if area in HEALTH and data.get("profile", {}).get("chronic_illness") is not True:
        raise PermissionError
    day = data["days"].get(day_key, {})
    if area == "hydration":
        return {"water_ml": _fields(day, ("water",), (float, int)).get("water")}
    if area == "weight":
        return {"kg": _fields(day, ("weight",), (int, float)).get("weight")}
    if area == "sleep":
        return {"sleep": _fields(day["sleep"], ("minutes", "quality"), (int, type(None)))
                if day.get("sleep") is not None else None}
    if area in ("attacks", "symptoms"):
        attacks = [_fields(entry, ("start", "end", "timezone", "pain", "aura"),
                           (str, int, bool, type(None))) for entry in day.get("attacks", {}).values()]
        if area == "attacks":
            return {"attacks": attacks}
        return {
            "symptoms": _fields(day.get("symptoms", {}), (
                "fatigue", "tiredness", "nausea", "light_sensitivity", "dizziness", "pain"
            ), (int, bool, float)),
            "wellbeing": _fields(day.get("wellbeing", {}), (
                "energy", "fatigue", "exertion", "pem"
            ), (int, str, type(None))),
            "attacks": attacks,
        }
    if area == "medication-plans":
        plans = [_fields(plan, ("name", "dose", "time"), (str,))
                 for _, plan in medication_plans_on(data, day_key)]
        if any(len(plan) != 3 for plan in plans):
            raise ValueError
        zone = data["settings"]["timezone"] if plans else None
        if plans and not isinstance(zone, str):
            raise ValueError
        return {"plans": sorted(plans, key=lambda p: p["time"]),
                "timezone": ZoneInfo(zone).key if plans else None,
                "caution": "Current schedules only. Not medical advice or evidence of intake or missed doses."}
    if area == "medication":
        return {"doses": [_fields(entry, ("name", "dose", "time", "timezone", "scheduled", "status", "effect"),
                                   (str, type(None))) for entry in day.get("doses", {}).values()]}
    nutrients = sorted(set(targets) - {"water"})
    if area == "nutrition-totals":
        return {"totals": {key: mcp_patterns.food_total(day, key) for key in nutrients}}
    if area == "nutrition":
        return {"meals": [_meal(meal, nutrients) for meal in day.get("meals", [])],
                "water_ml": _fields(day, ("water",), (float, int)).get("water"),
                "current_targets": _fields({**targets, **data.get("targets", {})}, targets, (float, int))}
    if area == "routines":
        weekday = date.fromisoformat(day_key).isoweekday()
        return {"routines": [dict(_meal(r, nutrients), routineId=key)
                             for key, r in data.get("routines", {}).items()
                             if weekday in r["weekdays"]]}
    raise PermissionError


class DiaryTools:
    """One trusted binding per connection. Refresh permissions even after initialize."""

    def __init__(self, store, token, load, targets, reviews=None):
        self.reviews = reviews
        self.store = store
        self.token = token
        self.load = load
        self.targets = targets

    def available(self):
        client = self.store.authenticate(self.token)
        if not client:
            raise PermissionError
        names = [name for name, (area, _) in TOOLS.items() if area + ":read" in client["grants"]
                 and (name != "compare_patterns" or mcp_patterns.available(client["grants"]))]
        if self.reviews:
            names.extend(name for name in PROPOSALS if can_propose(client["grants"], name))
        return names

    def propose(self, name, args):
        if not self.reviews:
            raise PermissionError
        return self.reviews.submit(self.token, name, args)

    def compare_patterns(self, args):
        if not mcp_patterns.valid(args):
            raise ValueError
        client = self.store.authenticate(self.token)
        if not client or not client["grants"].issuperset(
                mcp_patterns.required(args["source"], args["outcome"], client["grants"])):
            raise PermissionError
        return mcp_patterns.compare(self.load(), args)

    def search_foods(self, query, language):
        self.store.authorize(self.token, "foods:read")
        return mcp_foods.search(query, language, self.load().get("myFoods", []), self.targets)

    def call(self, name, day_key):
        area, _ = READS[name]
        self.store.authorize(self.token, area + ":read")
        return project(area, self.load(), day_key, self.targets)
