"""Aggregate-only counterpart to static/patterns.js. No imputation or diagnosis."""
from datetime import date, timedelta
from decimal import Context, ROUND_HALF_UP
import math

SLEEP = ("sleep", "sleepQuality")
INPUTS = ("water", "kcal", "protein", "carbs", "fat", *SLEEP)
OUTCOMES = ("fatigue", "fatigueFlag", "energy", "pain", "migraine", "pem", *SLEEP)


def required(source, outcome, grants=()):
    source_scope = "sleep:read" if source in SLEEP else "nutrition:read"
    if source == "water" and "hydration:read" in grants:
        source_scope = "hydration:read"
    outcome_scope = "sleep:read" if outcome in SLEEP else "symptoms:read"
    if outcome == "migraine" and "attacks:read" in grants:
        outcome_scope = "attacks:read"
    return {"analysis:read", source_scope, outcome_scope}


def available(grants):
    return any(grants >= required(x, y, grants) for x in INPUTS for y in OUTCOMES
               if not (x in SLEEP and y in SLEEP))


def valid(args):
    return (set(args) == {"date", "days", "source", "outcome", "lag"}
            and type(args["days"]) is int and args["days"] in (30, 90)
            and type(args["lag"]) is int and args["lag"] in (0, 1)
            and args["source"] in INPUTS and args["outcome"] in OUTCOMES
            and not (args["source"] in SLEEP and args["outcome"] in SLEEP))


def _number(value, maximum=math.inf):
    if type(value) in (float, int) and 0 <= value <= maximum and math.isfinite(value):
        return value


def _intake(total):
    """Match JS Number(total.toPrecision(10)) for nonnegative intake."""
    if _number(total) is None:
        return None
    rounded = float(Context(prec=10, rounding=ROUND_HALF_UP).create_decimal_from_float(float(total)))
    return rounded if math.isfinite(rounded) else total


def _amount(day, source):
    if source == "sleepQuality":
        sleep = day.get("sleep", {})
        quality, minutes = sleep.get("quality"), sleep.get("minutes")
        if type(quality) is int and 1 <= quality <= 5 and type(minutes) is int and 1 <= minutes <= 1440:
            return quality
        return None
    if source == "sleep":
        return _number(day.get("sleep", {}).get("minutes"), 1440)
    if source == "water":
        return _intake(day.get("water")) or None
    return _intake(food_total(day, source))


def food_total(day, source):
    """Sum logged portions only. Ranking precision belongs to comparisons, not reads."""
    if not day.get("meals"):
        return None
    total = 0.0
    for meal in day["meals"]:
        if not meal.get("items"):
            return None
        for item in meal["items"]:
            amount = _number(item.get(source))
            if amount is None:
                return None
            total += amount
    return total if math.isfinite(total) else None


def _rating(day, outcome):
    if outcome in SLEEP:
        return _amount(day, outcome)
    if outcome == "fatigueFlag":
        answer = day.get("symptoms", {}).get("fatigue")
        return int(answer) if type(answer) is bool else None
    if outcome == "migraine":
        peaks = (_number(a.get("pain"), 10) for a in day.get("attacks", {}).values())
        return max((p for p in peaks if p is not None), default=None)
    if outcome == "pem":
        return {"yes": 1, "no": 0}.get(day.get("wellbeing", {}).get("pem"))
    group = "symptoms" if outcome == "pain" else "wellbeing"
    return _number(day.get(group, {}).get(outcome), 10)


def _ranks(values):
    order = sorted(values)
    ranks = {}
    i = 0
    while i < len(order):
        j = i + 1
        while j < len(order) and order[j] == order[i]:
            j += 1
        ranks[order[i]] = (i + j - len(order)) / 2
        i = j
    return [ranks[v] for v in values]


def compare(data, args):
    if not valid(args) or data.get("profile", {}).get("chronic_illness") is not True:
        raise PermissionError
    end = date.fromisoformat(args["date"])
    diary = data["days"]
    x, y = [], []
    # Ordinal 1 is the first possible source date, including for lag 1.
    for offset in range(min(args["days"], end.toordinal() - args["lag"])):
        day = end - timedelta(days=offset)
        prior = day - timedelta(days=args["lag"])
        a = _amount(diary.get(prior.isoformat(), {}), args["source"])
        b = _rating(diary.get(day.isoformat(), {}), args["outcome"])
        if a is not None and b is not None:
            x.append(a)
            y.append(b)
    result = dict(args, matched=len(x), method="Spearman", rho=None,
                  caution="Calendar association only, not causation, diagnosis or attack risk.")
    if len(x) < 14:
        return dict(result, reason="few")
    if args["outcome"] in ("pem", "fatigueFlag") and min(y.count(0), y.count(1)) < 5:
        return dict(result, reason="split")
    a, b = _ranks(x), _ranks(y)
    divisor = math.sqrt(sum(v*v for v in a) * sum(v*v for v in b))
    if not divisor:
        return dict(result, reason="constant")
    return dict(result, rho=sum(i*j for i, j in zip(a, b)) / divisor)
