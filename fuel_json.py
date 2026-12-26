"""Shared decoding for incoming Fuel documents, before field validation."""
import json
import math
import re


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError
    return fields


def _number(text):
    number = float(text)
    # A nonzero significand must not silently turn into a recorded zero.
    if not math.isfinite(number) or (number == 0 and re.search("[1-9]", text.lower().split("e")[0])):
        raise ValueError
    return number


def decode(text: str | bytes):
    try:
        return json.loads(text, object_pairs_hook=_unique_fields,
                          parse_float=_number, parse_constant=_number)
    except (ValueError, RecursionError):
        # Do not reflect field names, measurements or credential fragments.
        raise ValueError("invalid JSON") from None
