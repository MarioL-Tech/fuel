"""Shared offline input and reporting for the source-only vision checks."""
import hashlib
import json
import sys

import fuel_json
import vision


def read(stream):
    raw = stream.read(vision.MAX_RESPONSE + 1)
    if len(raw) > vision.MAX_RESPONSE:
        raise ValueError
    return fuel_json.decode(raw.decode("utf-8")), hashlib.sha256(raw).hexdigest()


def score_files(path, task, score):
    try:
        with open(path, "rb") as stream:
            reference, reference_hash = read(stream)
        response, response_hash = read(sys.stdin.buffer)
        report = score(reference, response)
    except (OSError, ValueError, OverflowError):
        print(f"Invalid or unavailable reference or {task} response; not scored.", file=sys.stderr)
        return 2
    report.update(reference_sha256=reference_hash, response_sha256=response_hash)
    print(json.dumps(report, indent=2))
    return 0 if report["match"] else 1
