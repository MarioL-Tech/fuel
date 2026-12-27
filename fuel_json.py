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


def _check_unicode(value):
    # json.loads accepts unpaired surrogate escapes. Check keys and values
    # before dispatch: encoding a reply may otherwise fail after a mutation.
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, str):
            item.encode("utf-8")
        elif isinstance(item, dict):
            pending.extend(item.keys())
            pending.extend(item.values())
        elif isinstance(item, list):
            pending.extend(item)


def decode_http(response, limit):
    """Read one bounded, complete UTF-8 JSON response from an upstream service."""
    # HTTPResponse.read(limit) can return a short body without raising
    # IncompleteRead, even if the received prefix is valid JSON.
    lengths = response.headers.get_all("Content-Length", [])
    encodings = response.headers.get_all("Transfer-Encoding", [])
    if encodings and (lengths or len(encodings) != 1 or encodings[0].lower() != "chunked"):
        raise ValueError("invalid response framing")
    expected = None
    if lengths:
        if len(lengths) != 1 or not re.fullmatch(r"[0-9]+", lengths[0].strip()):
            raise ValueError("invalid response length")
        expected = int(lengths[0])
        if expected > limit:
            raise ValueError("response too large")
    raw = response.read(limit + 1)
    if len(raw) > limit or (expected is not None and len(raw) != expected):
        raise ValueError("unexpected response size")
    return decode(raw.decode("utf-8"))


def decode(text: str | bytes):
    try:
        value = json.loads(text, object_pairs_hook=_unique_fields,
                           parse_float=_number, parse_constant=_number)
        # SQLite TEXT normally contains literal UTF-8 rather than escapes.
        # Without a Unicode escape, decoding cannot introduce a surrogate.
        if isinstance(text, str) and "\\u" not in text:
            text.encode("utf-8")
        else:
            _check_unicode(value)
        return value
    except (ValueError, RecursionError):
        # Do not reflect field names, measurements or credential fragments.
        raise ValueError("invalid JSON") from None
