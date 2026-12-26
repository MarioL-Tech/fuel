"""Synthetic response scoring, not model accuracy tests."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import check_plate
import vision


REFERENCE = [{"names": ["Cooked rice", "Reis gekocht"], "grams": 150, "tolerance_g": 15},
             {"names": ["Peas", "Erbsen"], "grams": 80, "tolerance_g": 8}]


def plate(*pairs):
    return {"foods": [{"name": name, "grams": grams} for name, grams in pairs]}


class PlateChecks(unittest.TestCase):
    def test_order_and_independent_errors(self):
        report = check_plate.score(REFERENCE, plate(("ERBSEN", 72), (" Reis  gekocht ", 165)))
        self.assertTrue(report["match"])
        rice, peas = report["reference_order"]
        self.assertEqual((rice["suggestions"], rice["error_g"], rice["error_pct"]), ([2], 15, 10))
        self.assertEqual((peas["suggestions"], peas["error_g"], peas["error_pct"]), ([1], -8, -10))
        report = check_plate.score(REFERENCE, plate(("Cooked rice", 130), ("peas", 100)))
        self.assertFalse(report["match"])
        self.assertEqual([row["status"] for row in report["reference_order"]], ["outside", "outside"])

    def test_no_best_guess_or_partial_name_match(self):
        response = plate(("Reis gekocht", 150), ("Cooked rice", 147), ("Peas in sauce", 80))
        report = check_plate.score(REFERENCE, response)
        self.assertFalse(report["match"])
        self.assertEqual(report["extra_suggestions"], [3])
        duplicate, missing = report["reference_order"]
        self.assertEqual(duplicate, {"status": "duplicate", "suggestions": [1, 2], "measured_g": 150})
        self.assertEqual(missing["status"], "missing")
        self.assertNotIn("error_g", missing)
        self.assertTrue(check_plate.score([], plate())["match"])
        self.assertFalse(check_plate.score([], response)["match"])
        self.assertFalse(check_plate.score(REFERENCE, plate())["match"])

    def test_bad_reference_and_invalid_response(self):
        for change in (dict(names=[" PEAS "]), dict(names=[]), dict(names=[None]), dict(grams=0),
                       dict(grams=True), dict(tolerance_g=False), dict(tolerance_g=-1), dict(extra=1)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                check_plate.score([dict(REFERENCE[0], **change), REFERENCE[1]], plate())
        for response in ({"error": "unavailable"}, {"label": None}, plate(("peas", 1.5))):
            with self.assertRaises(ValueError):
                check_plate.score(REFERENCE, response)

    def test_command_exit_codes_and_exact_input_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "reference.json"
            path.write_bytes(json.dumps(REFERENCE).encode())
            command = [sys.executable, "-B", check_plate.__file__, str(path)]
            good = json.dumps(plate(("peas", 80), ("cooked rice", 150))).encode() + b"\n"
            for raw, status in [(good, 0), (b'{"foods":[]}', 1), (b'{"foods":[],"foods":[]}', 2),
                                (good + b" " * vision.MAX_RESPONSE, 2), (b"", 2)]:
                result = subprocess.run(command, input=raw, capture_output=True)
                self.assertEqual(result.returncode, status)
                if status == 2:
                    self.assertFalse(result.stdout)
                    self.assertIn(b"not scored", result.stderr)
                else:
                    report = json.loads(result.stdout)
                    self.assertEqual(report["reference_sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
                    self.assertEqual(report["response_sha256"], hashlib.sha256(raw).hexdigest())
