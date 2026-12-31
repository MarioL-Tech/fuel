"""Release check: compare browser and MCP sleep analysis to synthetic calendar pairs."""
from datetime import date, timedelta
from itertools import product
import json
from pathlib import Path
import statistics
import subprocess
import unittest

import mcp_patterns


END = date(2026, 11, 8)
SLEEP = ("sleep", "sleepQuality")
INTAKE = ("water", "kcal", "protein", "carbs", "fat")
HEALTH = ("fatigue", "fatigueFlag", "energy", "pain", "migraine", "pem")


def key(offset):
    return (END - timedelta(days=offset)).isoformat()


def readings(i, gaps):
    # Define observations before encoding them into the diary schema.
    row = dict(water=100 * (i % 9 + 1), kcal=100 + i, protein=i % 12, carbs=i % 14, fat=i % 5,
               sleep=420 + i % 17, sleepQuality=1 + i % 5, fatigue=i % 11, energy=10 - i % 11,
               pain=i % 10 + 0.125, migraine=i % 8 + 2, pem=i % 2, fatigueFlag=(i // 2) % 2)
    if gaps:
        if i % 8 == 0:
            row["sleep"] = 0
        if i % 11 == 0:
            row["sleep"] = None
        if not row["sleep"] or i % 4 == 0:
            row["sleepQuality"] = None
        for period, field in [(6, "migraine"), (10, "fat"), (7, "water"), (13, "pem"), (9, "fatigueFlag")]:
            if i % period == 0:
                row[field] = None
    return row


def diary_day(row):
    item = {field: row[field] for field in INTAKE if field != "water"}
    day = dict(water=row["water"] or 0, meals=[dict(items=[item])], symptoms=dict(pain=row["pain"]),
               wellbeing=dict(energy=row["energy"], fatigue=row["fatigue"],
                              pem={0: "no", 1: "yes", None: "unsure"}[row["pem"]]))
    if row["fatigueFlag"] is not None:
        day["symptoms"]["fatigue"] = bool(row["fatigueFlag"])
    if row["sleep"] is not None:
        day["sleep"] = dict(minutes=row["sleep"], quality=row["sleepQuality"])
    if row["migraine"] is not None:
        day["attacks"] = {"a": dict(pain=row["migraine"]), "b": dict(pain=1)}
    return day


def ranks(pairs, field):
    # Count pairwise wins and half-ties instead of sorting like either implementation.
    values = [pair[field] for pair in pairs]
    return [sum((v > z) + 0.5 * (v == z) for z in values) for v in values]


BROWSER_CHECK = """
const fs = require('node:fs'), assert = require('node:assert/strict'), vm = require('node:vm');
const script = fs.readFileSync('static/patterns.js', 'utf8');
let count = 0;
for (const [DATA, jobs] of JSON.parse(fs.readFileSync(0, 'utf8'))) {
  const ctx = vm.createContext({DATA, outbox: []});
  vm.runInContext(script, ctx);
  for (const [a, expected, rho, gaps] of jobs) {
    const excluded = [];
    const pairs = ctx.patternPairs(a.date, a.days, a.source, a.outcome, a.lag, excluded);
    assert.deepEqual(JSON.parse(JSON.stringify(pairs)), expected, JSON.stringify(a));
    assert.deepEqual(JSON.parse(JSON.stringify(excluded)), gaps, JSON.stringify(a));
    assert.equal(pairs.length + excluded.length, a.days);
    const result = ctx.rankCorrelation(pairs, ctx.binaryOutcome(a.outcome));
    if (rho === null) {
      assert.equal(result.reason, 'few');
      assert.equal(result.rho, undefined);
    } else {
      assert.ok(Number.isFinite(result.rho) && Math.abs(result.rho - rho) < 1e-12, JSON.stringify(a));
    }
    count++;
  }
}
assert.equal(count, 352);
"""


class SleepAudit(unittest.TestCase):
    def test_calendar_pairs_and_scores(self):
        cases = []
        axes = [*product(SLEEP, HEALTH), *product(INTAKE, SLEEP)]
        for size in (13, 14, 30, 91):
            rows = [readings(i, gaps=size == 91) for i in range(size)]
            days = {key(i): diary_day(row) for i, row in enumerate(rows)}
            data = dict(profile=dict(chronic_illness=True), days=days)
            jobs = []
            for (x, y), window, lag in product(axes, (30, 90), (0, 1)):
                args = dict(date=key(0), source=x, outcome=y, days=window, lag=lag)
                pairs = [dict(date=key(i), source=key(i + lag), x=rows[i + lag][x], y=rows[i][y])
                         for i in range(min(window, size - lag))
                         if rows[i + lag][x] is not None and rows[i][y] is not None]
                # All estimable fixtures vary and have enough yes/no responses.
                rho = statistics.correlation(ranks(pairs, "x"), ranks(pairs, "y")) if len(pairs) >= 14 else None
                with self.subTest(size=size, **args):
                    result = mcp_patterns.compare(data, args)
                    self.assertEqual(result["matched"], len(pairs))
                    if rho is None:
                        self.assertEqual(result["reason"], "few")
                        self.assertIsNone(result["rho"])
                    else:
                        self.assertIsNotNone(result["rho"])
                        self.assertAlmostEqual(result["rho"], rho, delta=1e-12)
                gaps = []
                for i in range(window):
                    missing_input = i + lag >= size or rows[i + lag][x] is None
                    missing_outcome = i >= size or rows[i][y] is None
                    if missing_input or missing_outcome:
                        gaps.append(dict(date=key(i), source=key(i + lag),
                                         missingInput=missing_input, missingOutcome=missing_outcome))
                jobs.append((args, pairs, rho, gaps))
            cases.append((data, jobs))
        subprocess.run(["node", "-e", BROWSER_CHECK], cwd=Path(__file__).parent,
                       input=json.dumps(cases), text=True, check=True)


if __name__ == "__main__":
    unittest.main()
