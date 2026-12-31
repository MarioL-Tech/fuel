"""Only simulated replies; these tests never run OCR or require ImageMagick."""
import hashlib
import http.client
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import check_labels
import vision


class LabelChecks(unittest.TestCase):
    def test_package_reference_and_each_printed_field(self):
        fields = (*vision.MACROS, *vision.LABEL_EXTRA)
        for case, (_, _, values) in check_labels.CASES.items():
            ref = {"label": None if values is None else {key: values.get(key) for key in fields}}
            self.assertTrue(check_labels.score(ref, {"label": values})["match"])
            if values is None:
                self.assertFalse(check_labels.score(ref, {"label": check_labels.CASES["de-salt"][2]})["match"])
                continue
            self.assertFalse(check_labels.score(ref, {"label": None})["match"])
            for key in fields:
                changed = dict(values, **{key: None if values.get(key) is not None else 0})
                result = check_labels.score(ref, {"label": changed})
                self.assertFalse(result["match"], (case, key))
                self.assertEqual(len(result["differences"]), 1)
                self.assertTrue(result["differences"][0].startswith(key + ":"))
        salt = dict.fromkeys(fields) | check_labels.CASES["de-salt"][2]
        for bad in [dict(salt, sodium_mg=500), dict(salt, sugars=23), dict(salt, sat_fat=9),
                    dict(salt, kcal=True), dict(salt, basis="unknown"), dict.fromkeys(fields),
                    check_labels.CASES["de-salt"][2]]:
            with self.assertRaises(ValueError):
                check_labels.score({"label": bad}, {"label": None})
        converted = dict(salt, salt_g=None, sodium_mg=500)
        self.assertEqual(len(check_labels.score({"label": salt}, {"label": converted})["differences"]), 2)

    def test_offline_command_hashes_and_rejects_invalid_controls(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "expected.json"
            command = [sys.executable, "-B", check_labels.__file__, "--score", str(path)]
            reference = b'{"label":null}\n'
            path.write_bytes(reference)
            good = b'{"label": null}\r\n'
            reading = json.dumps({"label": check_labels.CASES["en-sodium"][2]}).encode()
            for raw, status in [(good, 0), (reading, 1), (b'{"label":{} }', 2),
                                (br'{"label":null,"l\u0061bel":null}', 2), (b'{"foods":[]}', 2),
                                (good + b" " * vision.MAX_RESPONSE, 2), (b'{"error":"private"}', 2)]:
                result = subprocess.run(command, input=raw, capture_output=True)
                self.assertEqual(result.returncode, status)
                if status == 2:
                    self.assertFalse(result.stdout)
                    self.assertIn(b"not scored", result.stderr)
                    self.assertNotIn(b"private", result.stderr)
                else:
                    report = json.loads(result.stdout)
                    self.assertEqual(report["reference_sha256"], hashlib.sha256(reference).hexdigest())
                    self.assertEqual(report["response_sha256"], hashlib.sha256(raw).hexdigest())
                    self.assertEqual(report["match"], status == 0)
            with patch("sys.argv", [*command[2:], "--model", "fixture"]), patch("sys.stderr", io.StringIO()), \
                    patch("vision.analyze") as analyze, patch("check_labels.render") as render:
                with self.assertRaises(SystemExit):
                    check_labels.main()
                analyze.assert_not_called()
                render.assert_not_called()

    def test_exact_decimal_scores_and_bounds_on_both_inputs(self):
        def document(salt, sugars="0"):
            return (f'{{"label":{{"kcal":208,"protein":12,"carbs":22,"fat":8,"sugars":{sugars},'
                    f'"sat_fat":3,"fiber":null,"salt_g":{salt},"sodium_mg":null}}}}').encode()

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "expected.json"
            command = [sys.executable, "-B", check_labels.__file__, "--score", str(path)]
            same = document("1.25")
            near = document("1.2500000000000001")
            over = document("100.000000000000001")
            for reference, raw, status in (
                (same, document("1250e-3"), 0), (document("1.250"), same, 0),
                (near, same, 1), (same, near, 1), (over, same, 2), (same, over, 2),
                (document("1.25", "22.000000000000001"), same, 2),
                (same, document("1.25", "22.000000000000001"), 1),
            ):
                with self.subTest(reference=reference, raw=raw):
                    path.write_bytes(reference)
                    result = subprocess.run(command, input=raw, capture_output=True)
                    self.assertEqual(result.returncode, status)
                    if status == 2:
                        self.assertFalse(result.stdout)
                        self.assertIn(b"not scored", result.stderr)
                        continue
                    report = json.loads(result.stdout)
                    self.assertEqual(report["reference_sha256"], hashlib.sha256(reference).hexdigest())
                    self.assertEqual(report["response_sha256"], hashlib.sha256(raw).hexdigest())
                    self.assertEqual(report["match"], status == 0)
                    if status == 1:
                        difference, = report["differences"]
                        if reference == near:
                            self.assertEqual(difference, "salt_g: expected 1.2500000000000001, got 1.25")
                        elif raw == near:
                            self.assertEqual(difference, "salt_g: expected 1.25, got 1.2500000000000001")
                        else:
                            self.assertEqual(difference, "sugars: expected 0, got 22.000000000000001")

    def test_serving_first_and_unsupported_units(self):
        diff = check_labels.differences
        per100 = dict(kcal=196, fat=8, carbs=22, sugars=0, fiber=3.5, protein=9, sodium_mg=420)
        serving = dict(kcal=98, fat=4, sat_fat=1.5, carbs=11, sugars=0, fiber=1.75, protein=4.5, sodium_mg=210)
        partial = dict(kcal=None, fat=8, sat_fat=3, carbs=22, fiber=3.5, protein=9)
        self.assertIn("en-serving-first", check_labels.CASES)
        self.assertIn("de-units", check_labels.CASES)
        self.assertEqual(diff("en-serving-first", per100), [])
        self.assertEqual(len(diff("en-serving-first", serving)), 7)
        for value in (0, 1.5, 3):
            self.assertTrue(diff("en-serving-first", dict(per100, sat_fat=value)))
        self.assertEqual(diff("de-units", partial), [])
        self.assertTrue(diff("de-units", None))
        for change in (dict(kcal=820), dict(kcal=196), dict(salt_g=0.75),
                       dict(sodium_mg=750), dict(sodium_mg=300), dict(sugars=0.5)):
            self.assertEqual(len(diff("de-units", partial | change)), 1, change)

    @patch("check_labels.subprocess.run")
    def test_competing_columns_and_units_reach_the_renderer(self, run):
        def table(case):
            check_labels.render(case)
            command = run.call_args.args[0]
            # Inspect the rows as positioned, without requiring ImageMagick.
            rows = {}
            for i, arg in enumerate(command):
                if arg == "-annotate":
                    x, y = map(int, command[i + 1].lstrip("+").split("+"))
                    row = rows.setdefault(y, {})
                    self.assertNotIn(x, row)
                    row[x] = command[i + 2]
            columns = sorted(rows[min(rows)])
            return [[rows[y][x] for x in columns] for y in sorted(rows)]

        english = table("en-serving-first")
        self.assertEqual(english[0], ["Nutrition facts", "per serving (50 g)", "per 100 g"])
        self.assertIn(["Energy", "410 kJ / 98 kcal", "820 kJ / 196 kcal"], english)
        self.assertIn(["Saturated fat", "1.5 g", "—"], english)
        self.assertIn(["Sugars", "0 g", "0 g"], english)
        self.assertIn(["Sodium", "210 mg", "420 mg"], english)
        german = table("de-units")
        self.assertEqual(german[0], ["Nährwerte", "je 100 g"])
        self.assertIn(["Energie", "820 kJ"], german)
        self.assertIn(["davon Zucker", "< 0,5 g"], german)
        self.assertIn(["Ballaststoffe", "3,5 g"], german)
        self.assertIn(["Salz", "750 mg"], german)

    def test_scoring_before_correction(self):
        salt = dict(kcal=208, protein=12, carbs=22, fat=8, sat_fat=3, sugars=0, salt_g=1.25)
        sodium = dict(kcal=178, protein=10, carbs=20, fat=6, sat_fat=1.5, fiber=2, sodium_mg=500)
        diff = check_labels.differences
        self.assertEqual(diff("de-salt", salt), [])
        self.assertEqual(diff("en-sodium", sodium), [])
        for field in (*vision.MACROS, *vision.LABEL_EXTRA):
            changed = {**salt, field: None if field in salt else 0}
            errors = diff("de-salt", changed)
            self.assertEqual(len(errors), 1)
            self.assertTrue(errors[0].startswith(field + ":"))
        self.assertEqual(len(diff("de-salt", dict(salt, kcal=870, salt_g=0.625))), 2)
        self.assertTrue(diff("en-sodium", dict(sodium, sugars=0.5)))
        self.assertTrue(diff("en-sodium", None))
        for case in ("de-liquid", "en-serving"):
            self.assertEqual(diff(case, None), [])
            self.assertTrue(diff(case, salt))

    @patch("vision.http.client.HTTPConnection")
    @patch("check_labels.render", return_value=bytes.fromhex("ffd8ff00ffd9"))
    def test_invalid_unknown_basis_is_not_a_passing_negative_control(self, render, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.headers = http.client.HTTPMessage()
        empty = dict.fromkeys((*vision.MACROS, *vision.LABEL_EXTRA))
        for case in ("de-liquid", "en-serving"):
            for change in ({"kcal": "private"}, {"sugars": False}, {"fiber": -1},
                           {"sodium_mg": 100001}, {"protein": 50, "carbs": 50, "fat": 3}):
                with self.subTest(case=case, change=change):
                    connection.reset_mock()
                    render.reset_mock()
                    result = dict(empty, basis="unknown", **change)
                    reply = dict(model="fixture", done=True, response=json.dumps(result))
                    response.read.return_value = json.dumps(reply).encode()
                    args = ["check_labels.py", "--send", case, "--model", "fixture"]
                    with patch("sys.argv", args), patch("sys.stdout", io.StringIO()) as output:
                        self.assertEqual(check_labels.main(), 2)
                    self.assertIn("not scored", output.getvalue())
                    self.assertNotIn("MATCH", output.getvalue())
                    self.assertNotIn("private", output.getvalue())
                    render.assert_called_once_with(case)
                    connection.return_value.request.assert_called_once()

    @patch("vision.http.client.HTTPConnection")
    @patch("check_labels.render", return_value=bytes.fromhex("ffd8ff00ffd9"))
    def test_wrong_model_cannot_pass_even_with_matching_readings(self, render, connection):
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.headers = http.client.HTTPMessage()
        for case, (_, _, values) in check_labels.CASES.items():
            result = dict.fromkeys((*vision.MACROS, *vision.LABEL_EXTRA))
            result.update(values or {}, basis="100g" if values else "unknown")
            for echo in ({}, {"model": "private"}, {"model": "fixture"}):
                with self.subTest(case=case, echo=echo):
                    connection.reset_mock()
                    reply = dict(done=True, response=json.dumps(result), **echo)
                    response.read.return_value = json.dumps(reply).encode()
                    args = ["check_labels.py", "--send", case, "--model", "fixture:1"]
                    with patch("sys.argv", args), patch("sys.stdout", io.StringIO()) as output:
                        self.assertEqual(check_labels.main(), 2)
                    self.assertIn("not scored", output.getvalue())
                    self.assertNotIn("MATCH", output.getvalue())
                    self.assertNotIn("private", output.getvalue())
                    connection.return_value.request.assert_called_once()

    @patch("vision.http.client.HTTPConnection")
    @patch("check_labels.render", return_value=bytes.fromhex("ffd8ff00ffd9"))
    def test_explicit_one_shot(self, render, connection):
        def run(*args):
            with patch("sys.argv", ["check_labels.py", *args]), patch("sys.stdout", io.StringIO()):
                return check_labels.main()

        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "preview"
            self.assertEqual(run("--preview", str(out)), 0)
            self.assertEqual({p.stem for p in out.iterdir()}, set(check_labels.CASES))
            with self.assertRaises(FileExistsError):
                run("--preview", str(out))
        connection.assert_not_called()
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.headers = http.client.HTTPMessage()
        for basis, status in (("unknown", 0), ("100g", 1), ("invalid", 2)):
            render.reset_mock()
            connection.reset_mock()
            result = dict(basis=basis, kcal=52, fat=2, carbs=6, protein=2.5)
            reply = dict(model="fixture", done=True, response=json.dumps(result))
            response.read.return_value = json.dumps(reply).encode()
            self.assertEqual(run("--send", "de-liquid", "--model", "fixture"), status)
            render.assert_called_once_with("de-liquid")
            connection.assert_called_once_with("127.0.0.1", 11434, timeout=60)
            request = connection.return_value.request
            request.assert_called_once()
            self.assertEqual(request.call_args.args[:2], ("POST", "/api/generate"))
            body = json.loads(request.call_args.args[2])
            self.assertEqual(body["images"], ["/9j/AP/Z"])
            self.assertEqual(body["format"], vision.LABEL)
            self.assertEqual(body["model"], "fixture")
            self.assertNotIn("de-liquid", str(body))
