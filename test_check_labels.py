"""Only simulated replies; these tests never run OCR or require ImageMagick."""
import http.client
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import check_labels
import vision


class LabelChecks(unittest.TestCase):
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
            response.read.return_value = json.dumps(dict(done=True, response=json.dumps(result))).encode()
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
