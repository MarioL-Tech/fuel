"""Nutrition proposals, never approvals, from local MCP. Queue guarded by DATA_LOCK."""
from __future__ import annotations

import hashlib
import json
import math
import re
import secrets
import time
from datetime import date

import db
import mcp_foods
import products

PROPOSALS = {
    "propose_water": ("nutrition:write",),
    "propose_meal": ("nutrition:write", "foods:read"),
}
_ID = {"type": "string", "pattern": "^[a-f0-9]{32}$",
       "description": "Fresh random ID per proposed entry. Keep unchanged across retries."}


def schema(name):
    fields = {"requestId": dict(_ID), "date": {"type": "string", "format": "date"}}
    if name == "propose_water":
        fields["ml"] = {"type": "integer", "minimum": 1, "maximum": 5000}
    else:
        fields["time"] = {"type": "string", "pattern": "^([01][0-9]|2[0-3]):[0-5][0-9]$"}
        fields["items"] = {"type": "array", "minItems": 1, "maxItems": 20, "items": {
            "type": "object", "additionalProperties": False, "required": ["foodId", "grams"],
            "properties": {"foodId": {"type": "string", "maxLength": 300},
                           "grams": {"type": "number", "minimum": 0.1, "maximum": 5000}},
        }}
    return {"name": name, "description": "Ask a person to review this addition in Fuel Settings. "
            "Pending does not mean logged. Never resubmit as a new request to bypass review.",
            "inputSchema": {"type": "object", "properties": fields, "required": list(fields),
                            "additionalProperties": False},
            "annotations": {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False,
                            "idempotentHint": False}}


def validate(name, args):
    if set(args) != set(schema(name)["inputSchema"]["properties"]):
        raise ValueError
    if not isinstance(args["requestId"], str) or not re.fullmatch("[a-f0-9]{32}", args["requestId"]):
        raise ValueError
    if not isinstance(args["date"], str) or date.fromisoformat(args["date"]).isoformat() != args["date"]:
        raise ValueError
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
        item["serving"] = {"g": item.pop("serving_g", 100)}
        item["qty"] = str(grams) + " g"
        for field, amount in item["per100"].items():
            item[field] = amount * (grams / 100)
            if not math.isfinite(item[field]):
                raise ValueError
        items.append(item)
    return {"name": "Mahlzeit" if language == "de" else "Meal", "time": args["time"],
            "source": "MCP", "items": items}


class Reviews:
    def __init__(self, store, path, lock, load, targets):
        self.store, self.path, self.lock = store, path, lock
        self.load, self.targets = load, targets
        self.pending = {}

    def expire(self):
        """Drop stale portions even if nobody revisits the queue. Caller holds DATA_LOCK."""
        now = time.monotonic()
        for key, row in list(self.pending.items()):
            if now >= row["expires"]:
                del self.pending[key]

    def _active(self):
        clients = {c["id"]: c for c in self.store.list_clients()}
        self.expire()
        for key, row in list(self.pending.items()):
            client = clients.get(row["client"])
            if not client or not client["grants"].issuperset(PROPOSALS[row["tool"]]):
                del self.pending[key]

    def submit(self, token, name, args):
        validate(name, args)
        with self.lock:
            client = self.store.authenticate(token)
            if not client or not client["grants"].issuperset(PROPOSALS[name]):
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
            value = args["ml"] if name == "propose_water" else _meal(args, self.load(self.path), self.targets)
            self.pending[secrets.token_hex(16)] = {
                "tool": name, "client": client["id"], "name": client["name"], "date": args["date"],
                "value": value, "generation": generation, "receipt": receipt, "digest": digest,
                "expires": time.monotonic() + 300,
            }
            return {"status": "pending"}

    def listing(self):
        with self.lock:
            if not self.pending:
                return []
            self._active()
            return [dict(id=key, **{k: row[k] for k in ("name", "client", "tool", "date", "value")})
                    for key, row in self.pending.items()]

    def decide(self, payload, handler):
        if (set(payload) != {"id", "approve"} or type(payload["approve"]) is not bool
                or not isinstance(payload["id"], str)):
            raise ValueError("invalid review")
        with self.lock:
            self._active()
            row = self.pending.get(payload["id"])
            if not row:
                return None
            generation, previous = db.sync_state(self.path, row["receipt"])
            if generation != row["generation"] or previous:
                del self.pending[payload["id"]]
                return None
            data = self.load(self.path)
            # Reading a large diary may have taken us past expiry or revocation.
            self._active()
            if not self.pending.pop(payload["id"], None):
                return None
            if payload["approve"]:
                day = row["date"]
                if row["tool"] == "propose_water":
                    total = float(data["days"].get(day, {}).get("water", 0)) + row["value"]
                    handler._update_data(data, {"day": day, "set": {"water": total}})
                else:
                    handler._update_meals(data, {"date": day, "meal": row["value"]})
                db.write_data(self.path, data, receipt=(row["receipt"], row["digest"]))
            else:
                db.record_decline(self.path, row["receipt"], row["digest"])
            return data
