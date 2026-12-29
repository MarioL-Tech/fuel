"""Shared offline input and reporting for the source-only vision checks."""
import hashlib
import json
import sys
from decimal import Decimal, InvalidOperation

import fuel_json
import vision


def read(stream, *, exact_decimals=False):
    raw = stream.read(vision.MAX_RESPONSE + 1)
    if len(raw) > vision.MAX_RESPONSE:
        raise ValueError
    text = raw.decode("utf-8")
    value = fuel_json.decode(text)
    if exact_decimals:
        # Keep Fuel's strict validation above, then recover decimal readings
        # from the same bytes rather than rounded binary floats.
        value = json.loads(text, parse_float=Decimal)
    return value, hashlib.sha256(raw).hexdigest()


def score_files(path, task, score):
    try:
        with open(path, "rb") as stream:
            reference, reference_hash = read(stream, exact_decimals=True)
        response, response_hash = read(sys.stdin.buffer, exact_decimals=task == "label")
        report = score(reference, response)
    except (OSError, ValueError, OverflowError, InvalidOperation):
        print(f"Invalid or unavailable reference or {task} response; not scored.", file=sys.stderr)
        return 2
    report.update(reference_sha256=reference_hash, response_sha256=response_hash)
    print(json.dumps(report, indent=2))
    return 0 if report["match"] else 1
