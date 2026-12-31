"""Diary proposals, never approvals, from local MCP. Queue guarded by DATA_LOCK."""
from __future__ import annotations

import hashlib
import json
import math
import re
import secrets
from datetime import date

import db
import fuel_auth
import mcp_foods
import products

PROPOSALS = {
    "propose_water": ("hydration:write",),
    "propose_meal": ("nutrition:write", "foods:read"),
    "propose_routine": ("routines:read", "routines:write", "nutrition:write"),
    "propose_dose": ("medication:write",),
    "propose_attack": ("attacks:write",),
    "propose_weight": ("weight:write",),
    "propose_sleep": ("sleep:write",),
    "propose_symptoms": ("symptoms:write",),
    "propose_wellbeing": ("symptoms:write",),
}
DAILY = {"propose_weight": "weight", "propose_sleep": "sleep",
         "propose_symptoms": "symptoms", "propose_wellbeing": "wellbeing"}
CHRONIC = (DAILY.keys() - {"propose_weight"}) | {"propose_dose", "propose_attack"}
FLAGS = ("fatigue", "tiredness", "nausea", "light_sensitivity", "dizziness")
_ID = {"type": "string", "pattern": "^[a-f0-9]{32}$",
       "description": "Fresh random ID per proposed entry. Keep unchanged across retries."}


def can_propose(grants, name):
    # Existing nutrition writers retain water access, never the reverse.
    return (name == "propose_water" and "nutrition:write" in grants) or grants.issuperset(PROPOSALS[name])


def schema(name):
    fields = {"requestId": dict(_ID), "date": {"type": "string", "format": "date"}}
    if name == "propose_water":
        fields["ml"] = {"type": "integer", "minimum": 1, "maximum": 5000}
    elif name == "propose_attack":
        fields["date"]["description"] = "Local date the reported migraine attack started."
        fields["start"] = {"type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$"}
        fields["ongoing"] = {"type": "boolean", "description": "True only if explicitly still in progress."}
        fields["end"] = {"type": ["string", "null"], "description": "Local YYYY-MM-DDTHH:MM; null only if ongoing."}
        fields["pain"] = {"type": ["integer", "null"], "minimum": 0, "maximum": 10,
                          "description": "Reported peak pain; null if unknown."}
        fields["aura"] = {"type": ["boolean", "null"], "description": "Null if unknown."}
    elif name == "propose_dose":
        fields["name"] = {"type": "string", "minLength": 1, "maxLength": 120}
        fields["dose"] = {"type": "string", "minLength": 1, "maxLength": 120,
                          "description": "Exact reported dose including units. Never calculate a dose."}
        fields["status"] = {"enum": ["taken", "skipped"]}
        clock = {"type": ["string", "null"], "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$"}
        fields["scheduled"] = dict(clock, description="Exact plan time, or null for as-needed intake.")
        fields["time"] = dict(clock, description="Actual time in Fuel's timezone. Null only when skipped.")
        fields["effect"] = {"enum": [None, "none", "partial", "helped", "unsure"],
                            "description": "Reported relief. Null if unreported or skipped."}
    elif name == "propose_routine":
        fields["routineId"] = dict(_ID, description="Use get_routines for this date. Only propose reported intake.")
    elif name == "propose_weight":
        fields["kg"] = {"type": "number", "exclusiveMinimum": 0, "maximum": 1000,
                        "description": "Measured weight only. May recalculate nutrition targets."}
    elif name == "propose_sleep":
        fields["date"]["description"] = "Wake date, not bedtime date."
        fields["minutes"] = {"type": "integer", "minimum": 0, "maximum": 1440}
        fields["quality"] = {"type": ["integer", "null"], "minimum": 1, "maximum": 5,
                             "description": "Null if unknown or zero minutes."}
    elif name == "propose_symptoms":
        fields["pain"] = {"type": ["number", "null"], "minimum": 0, "maximum": 10}
        for flag in FLAGS:
            fields[flag] = {"type": ["boolean", "null"], "description": "Null if not reported."}
    elif name == "propose_wellbeing":
        for rating in ("energy", "fatigue", "exertion"):
            fields[rating] = {"type": ["integer", "null"], "minimum": 0, "maximum": 10}
        fields["pem"] = {"enum": [None, "yes", "no", "unsure"]}
    elif name == "propose_meal":
        fields["time"] = {"type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$"}
        fields["items"] = {"type": "array", "minItems": 1, "maxItems": 20, "items": {
            "type": "object", "additionalProperties": False, "required": ["foodId", "grams"],
            "properties": {"foodId": {"type": "string", "maxLength": 300},
                           "grams": {"type": "number", "minimum": 0.1, "maximum": 5000}},
        }}
    else:
        raise ValueError
    note = "Only report explicit measurements or answers. Never infer missing values. " if name in DAILY else ""
    if name == "propose_dose":
        note = "Record explicit reports only. Never infer intake or skipping from a schedule or offer advice. "
    if name == "propose_attack":
        note = "Only record explicitly reported migraine attacks in Fuel's timezone. Never diagnose or infer times. "
    return {"name": name, "description": note + "Ask a person to review this addition in Fuel Settings. "
            "Pending does not mean logged. Never resubmit as a new request to bypass review.",
            "inputSchema": {"type": "object", "properties": fields, "required": list(fields),
                            "additionalProperties": False},
            "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False,
                            "idempotentHint": False}}


def _daily(name, args):
    values = {k: v for k, v in args.items() if k not in ("date", "requestId")}
    if name == "propose_weight":
        kg = values["kg"]
        if type(kg) not in (int, float) or not 0 < kg <= 1000:
            raise ValueError
        return kg
    if name == "propose_sleep":
        minutes, quality = values["minutes"], values["quality"]
        if type(minutes) is not int or not 0 <= minutes <= 1440:
            raise ValueError
        if quality is not None and (not minutes or type(quality) is not int or not 1 <= quality <= 5):
            raise ValueError
    elif name == "propose_symptoms":
        pain = values["pain"]
        if pain is not None and (type(pain) not in (float, int) or not 0 <= pain <= 10):
            raise ValueError
        if any(values[key] is not None and type(values[key]) is not bool for key in FLAGS):
            raise ValueError
        values = {k: v for k, v in values.items() if v is not None}
    elif name == "propose_wellbeing":
        if values["pem"] not in (None, "yes", "no", "unsure"):
            raise ValueError
        for key in ("energy", "fatigue", "exertion"):
            rating = values[key]
            if rating is not None and (type(rating) is not int or not 0 <= rating <= 10):
                raise ValueError
    if not any(value is not None for value in values.values()):
        raise ValueError
    return values


def validate(name, args):
    if set(args) != set(schema(name)["inputSchema"]["properties"]):
        raise ValueError
    if not isinstance(args["requestId"], str) or not re.fullmatch("[a-f0-9]{32}", args["requestId"]):
        raise ValueError
    if not isinstance(args["date"], str) or date.fromisoformat(args["date"]).isoformat() != args["date"]:
        raise ValueError
    if name in DAILY:
        _daily(name, args)
        return
    if name == "propose_attack":
        if args["ongoing"] is not (args["end"] is None):
            raise ValueError
        return  # The diary validator checks local timestamps, peak and aura.
    if name == "propose_dose":
        for field in ("name", "dose"):
            text = args[field]
            if not isinstance(text, str) or not text.strip() or len(text) > 120 or not text.isprintable():
                raise ValueError
        if args["status"] not in ("taken", "skipped") or (args["status"] == "skipped" and args["scheduled"] is None):
            raise ValueError
        return  # Shared server validator checks times, effects and DST in the diary timezone.
    if name == "propose_routine":
        if not isinstance(args["routineId"], str) or not re.fullmatch("[a-f0-9]{32}", args["routineId"]):
            raise ValueError
        return
    if name == "propose_water":
        if type(args["ml"]) is not int or not 1 <= args["ml"] <= 5000:
            raise ValueError
        return
    if not isinstance(args["time"], str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", args["time"]):
        raise ValueError
    if not isinstance(args["items"], list) or not 1 <= len(args["items"]) <= 20:
        raise ValueError
    for part in args["items"]:
        if not isinstance(part, dict) or set(part) != {"foodId", "grams"}:
            raise ValueError
        if not isinstance(part["foodId"], str) or not 1 <= len(part["foodId"]) <= 300:
            raise ValueError
        if type(part["grams"]) not in (int, float) or not 0.1 <= part["grams"] <= 5000:
            raise ValueError


def _meal(args, data, targets):
    saved = {item["foodId"]: item for item in data.get("myFoods", [])}
    language = "de" if data.get("settings", {}).get("language") == "de" else "en"
    items = []
    for part in args["items"]:
        key, grams = part["foodId"], part["grams"]
        if key in saved:
            food = saved[key]
        elif key.startswith("barcode:"):
            food = products.austria()[key[8:]]
        else:
            row = next(item for _, _, item in mcp_foods.core() if item["foodId"] == key)
            food = dict(row, name=row[language])
        item = mcp_foods._project(food, key in saved, set(targets) - {"water"})
        if item.get("foodId") != key or not {"kcal", "protein", "carbs", "fat"} <= item["per100"].keys():
            raise ValueError
        # A per-100 g reference does not imply a package serving size.
        item["serving"] = {"g": item.pop("serving_g", None)}
        item["qty"] = str(grams) + " g"
        for field, amount in item["per100"].items():
            item[field] = amount * (grams / 100)
            if not math.isfinite(item[field]):
                raise ValueError
        items.append(item)
    return {"name": "Mahlzeit" if language == "de" else "Meal", "time": args["time"],
            "source": "MCP", "items": items}


def medication_plans_on(data, day):
    """Current schedules on this diary date, independent of recorded doses."""
    weekday = date.fromisoformat(day).isoweekday()
    for key, plan in data.get("medicationPlans", {}).items():
        if weekday in plan["weekdays"] and plan["start"] <= day and (not plan["end"] or day <= plan["end"]):
            yield key, plan


def _matching_plan(data, day, entry):
    matches = [(key, plan) for key, plan in medication_plans_on(data, day)
               if plan["name"] == entry["name"] and plan["dose"] == entry["dose"]
               and plan["time"] == entry["scheduled"]]
    return matches[0] if len(matches) == 1 else None


def _dose_change(data, day, entry, original):
    if data["profile"].get("chronic_illness") is not True or entry["timezone"] != data["settings"]["timezone"]:
        return None
    doses = data["days"].get(day, {}).get("doses", {})
    if entry["time"] and any(d["name"] == entry["name"] and d["time"] == entry["time"] for d in doses.values()):
        return None
    if entry["scheduled"] is None:
        return {"key": secrets.token_hex(16), "entry": entry}
    if not original or original != _matching_plan(data, day, entry) or original[0] in doses:
        return None
    return {"key": original[0], "plan": original[1], "entry": entry}


class Reviews:
    def __init__(self, store, path, lock, load, targets, validate_dose, validate_attack):
        self.validate_attack = validate_attack
        self.validate_dose = validate_dose
        self.store, self.path, self.lock = store, path, lock
        self.load, self.targets = load, targets
        self.pending = {}

    def expire(self):
        """Drop stale portions even if nobody revisits the queue. Caller holds DATA_LOCK."""
        now = fuel_auth.elapsed_seconds()
        for key, row in list(self.pending.items()):
            if now >= row["expires"]:
                del self.pending[key]

    def clear_health(self):
        """Invalidate outstanding health reviews when the profile gate closes."""
        for key, row in list(self.pending.items()):
            if row["tool"] in CHRONIC:
                del self.pending[key]

    def _active(self):
        clients = {c["id"]: c for c in self.store.list_clients()}
        self.expire()
        for key, row in list(self.pending.items()):
            client = clients.get(row["client"])
            if not client or not can_propose(client["grants"], row["tool"]):
                del self.pending[key]

    def submit(self, token, name, args):
        validate(name, args)
        with self.lock:
            client = self.store.authenticate(token)
            if not client or not can_propose(client["grants"], name):
                raise PermissionError
            self._active()
            receipt = "mcp:" + client["id"] + ":" + args["requestId"]
            digest = hashlib.sha256(json.dumps([name, args], sort_keys=True, allow_nan=False).encode()).hexdigest()
            generation, previous = db.sync_state(self.path, receipt)
            if previous:
                if previous == "declined:" + digest:
                    return {"status": "declined"}
                if previous != digest:
                    raise ValueError
                return {"status": "approved"}
            for row in self.pending.values():
                if row["receipt"] == receipt:
                    if row["digest"] != digest or generation != row["generation"]:
                        raise ValueError
                    return {"status": "pending"}
            if len(self.pending) >= 32 or sum(r["client"] == client["id"] for r in self.pending.values()) >= 5:
                raise ValueError
            schedule = None
            review = {}
            if name in ("propose_dose", "propose_attack"):
                data = self.load(self.path)
                if data["profile"].get("chronic_illness") is not True:
                    raise PermissionError
                value = {k: v for k, v in args.items() if k not in ("requestId", "date", "ongoing")}
                value["timezone"] = data["settings"]["timezone"]
                if name == "propose_attack":
                    value.update(triggers="", medication="")
                    self.validate_attack(args["date"], args["requestId"], value)
                else:
                    value["note"] = ""
                    self.validate_dose(args["date"], args["requestId"], value)
                    # Do not reveal matching plans or previous doses to a write-only caller.
                    if value["scheduled"] is not None:
                        schedule = _matching_plan(data, args["date"], value)
            elif name in DAILY:
                if name in CHRONIC and self.load(self.path)["profile"].get("chronic_illness") is not True:
                    raise PermissionError
                # Don't disclose to a write-only client whether the field is populated.
                value = _daily(name, args)
            elif name == "propose_water":
                value = args["ml"]
            else:
                data = self.load(self.path)
                # Bind the wall time to the same snapshot as the portions,
                # without changing the saved meal or the client's receipt.
                review["timezone"] = data["settings"]["timezone"]
                if name == "propose_routine":
                    key = args["routineId"]
                    schedule = data.get("routines", {}).get(key)
                    if not schedule or date.fromisoformat(args["date"]).isoweekday() not in schedule["weekdays"]:
                        raise ValueError
                    value = dict(routineId=key, source="routine", name=schedule["name"],
                                 time=schedule["time"], items=schedule["items"])
                else:
                    value = _meal(args, data, self.targets)
            self.pending[secrets.token_hex(16)] = {
                "tool": name, "client": client["id"], "name": client["name"], "date": args["date"],
                **review,
                "value": value, "generation": generation, "receipt": receipt, "digest": digest,
                "expires": fuel_auth.elapsed_seconds() + 300, "schedule": schedule,
            }
            return {"status": "pending"}

    def listing_locked(self, generation):
        """Caller holds DATA_LOCK from the diary check through this projection."""
        if not self.pending:
            return []
        if (any(r["tool"] in CHRONIC for r in self.pending.values())
                and self.load(self.path)["profile"].get("chronic_illness") is not True):
            self.clear_health()
        self._active()
        fields = ("name", "client", "tool", "date", "value", "timezone")
        return [dict(id=key, **{k: row[k] for k in fields if k in row})
                for key, row in self.pending.items() if row["generation"] == generation]

    def decide(self, payload, handler, *, targets_match):
        if (set(payload) - {"generation", "expectedTargets"} != {"id", "approve"} or type(payload["approve"]) is not bool
                or not isinstance(payload["id"], str)):
            raise ValueError("invalid review")
        with self.lock:
            self._active()
            row = self.pending.get(payload["id"])
            if not row:
                return None
            guarded = "expectedTargets" in payload
            if guarded and (not payload["approve"] or row["tool"] != "propose_weight"):
                raise ValueError("invalid review")
            generation, previous = db.sync_state(self.path, row["receipt"])
            if generation != row["generation"] or previous:
                del self.pending[payload["id"]]
                return None
            if "generation" in payload and payload["generation"] != generation:
                return None
            data = self.load(self.path)
            # Reading a large diary may have taken us past expiry or revocation.
            self._active()
            # The comparison belongs to this browser decision, never to the
            # client's proposal or receipt. Leave a stale request reviewable.
            if guarded and not targets_match(data, payload["expectedTargets"]):
                return None
            if not self.pending.pop(payload["id"], None):
                return None
            if payload["approve"]:
                day = row["date"]
                if row["tool"] == "propose_attack":
                    entry = row["value"]
                    attacks = data["days"].get(day, {}).get("attacks", {})
                    if (data["profile"].get("chronic_illness") is not True
                            or entry["timezone"] != data["settings"]["timezone"]
                            or any(a["start"] == entry["start"] for a in attacks.values())):
                        return None
                    change = {"key": secrets.token_hex(16), "entry": entry}
                    if not handler._change_health(data, "attack", day, change, None):
                        raise ValueError("invalid attack change")
                elif row["tool"] == "propose_dose":
                    change = _dose_change(data, day, row["value"], row["schedule"])
                    if not change:
                        return None
                    if not handler._change_health(data, "dose", day, change, None):
                        raise ValueError("invalid dose change")
                elif row["tool"] in DAILY:
                    field = DAILY[row["tool"]]
                    if field in data["days"].get(day, {}):
                        return None
                    if row["tool"] in CHRONIC and data["profile"].get("chronic_illness") is not True:
                        return None
                    if field in ("weight", "symptoms"):
                        handler._update_data(data, {"day": day, "set": {field: row["value"]}})
                    elif not handler._change_health(data, field, day, row["value"], None):
                        raise ValueError("invalid health change")
                elif row["tool"] == "propose_water":
                    total = float(data["days"].get(day, {}).get("water", 0)) + row["value"]
                    handler._update_data(data, {"day": day, "set": {"water": total}})
                else:
                    if row["timezone"] != data["settings"]["timezone"]:
                        return None
                    if row["tool"] == "propose_routine":
                        key = row["value"]["routineId"]
                        current = data.get("routines", {}).get(key)
                        # The normal sync path acknowledges a competing occurrence as a no-op.
                        # Never issue an approval receipt for a portion we did not save.
                        if (json.dumps(current, sort_keys=True) != json.dumps(row["schedule"], sort_keys=True)
                                or any(m.get("routineId") == key for m in data["days"].get(day, {}).get("meals", []))):
                            return None
                    handler._update_meals(data, {"date": day, "meal": row["value"]})

            def in_time():
                return fuel_auth.elapsed_seconds() < row["expires"]

            # Check after validation, then again with any receipt still
            # uncommitted. A late decline must not record a decision either.
            if not in_time():
                return None
            try:
                if payload["approve"]:
                    db.write_data(self.path, data, receipt=(row["receipt"], row["digest"]), can_commit=in_time)
                else:
                    db.record_decline(self.path, row["receipt"], row["digest"], can_commit=in_time)
            except db.CommitRefused:
                return None
            return data
