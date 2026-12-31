import http.client
import gzip
import io
import json
import os
import socket
import sqlite3
import stat
import tempfile
import threading
import unittest
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

import server
import backups
import fuel_auth
import fuel_json
import db
import migrate
import products
import build_austria
import update_catalog
import vision
from generic_foods import GENERIC_FOODS, find_generic_foods


class NutritionCalculatorTests(unittest.TestCase):
    def test_calculates_male_maintenance_targets(self):
        targets = server.calculate_targets({
            "age": 30, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "maintain", "protein_per_kg": 1.6,
        }, 80, {"water": 2800})

        self.assertEqual(targets["kcal"], 2759)
        self.assertEqual(targets["protein"], 128)
        self.assertEqual(targets["fat"], 86)
        self.assertEqual(targets["carbs"], 368)
        self.assertEqual(targets["water"], 2800)
        self.assertEqual(targets["fiber"], 30)
        self.assertEqual(targets["vitamin_b12_ug"], 2.4)

    def test_calculates_female_weight_loss_targets(self):
        targets = server.calculate_targets({
            "age": 40, "sex": "female", "height_cm": 165, "activity": 1.375,
            "goal": "lose", "protein_per_kg": 1.6, "weight_change_per_week": 0.5,
        }, 60, {"water": 2500})

        self.assertEqual(targets["kcal"], 1200)
        self.assertEqual(targets["protein"], 96)
        self.assertEqual(targets["fat"], 37)
        self.assertEqual(targets["carbs"], 121)

    def test_weight_loss_rate_creates_daily_deficit(self):
        targets = server.calculate_targets({
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "lose", "protein_per_kg": 1.6, "weight_change_per_week": 0.5,
        }, 80)

        self.assertEqual(targets["kcal"], 2240)

    def test_weight_gain_rate_creates_daily_surplus(self):
        targets = server.calculate_targets({
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "gain", "protein_per_kg": 1.6, "weight_change_per_week": 0.25,
        }, 80)

        self.assertEqual(targets["kcal"], 3065)

    def test_maintenance_ignores_weight_change_rate(self):
        targets = server.calculate_targets({
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "maintain", "protein_per_kg": 1.6, "weight_change_per_week": 3,
        }, 80)

        self.assertEqual(targets["kcal"], 2790)

    def test_missing_weight_change_rate_defaults_to_zero_adjustment(self):
        profile = {
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "lose", "protein_per_kg": 1.6,
        }

        self.assertEqual(server.calculate_targets(profile, 80)["kcal"], 2790)


class NutritionProfileValidationTests(unittest.TestCase):
    def profile(self, **changes):
        profile = {
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "lose",
        }
        profile.update(changes)
        return profile

    def test_accepts_weight_change_rate(self):
        profile = server.validate_profile(self.profile(weight_change_per_week=0.5))

        self.assertEqual(profile["weight_change_per_week"], 0.5)

    def test_defaults_weight_change_rate_to_zero(self):
        profile = server.validate_profile(self.profile())

        self.assertEqual(profile["weight_change_per_week"], 0.0)

    def test_rejects_invalid_weight_change_rates(self):
        for value in (-0.1, "0.5", True, 3.1, None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                server.validate_profile(self.profile(weight_change_per_week=value))


class AuthenticatedServerMixin:
    password = "integration-test-password"
    origin = "https://fuel.test"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_path = Path(self.tmp.name) / "fuel.db"
        db.initialize_database(self.db_path)
        server.OFF_CACHE.clear()
        self.auth_dir = Path(self.tmp.name) / "auth"
        fuel_auth.AuthStore(self.auth_dir).set_password(self.password)
        config = server.RuntimeConfig(self.db_path, auth_dir=self.auth_dir, origin=self.origin)
        self.httpd = server.make_server("127.0.0.1", 0, config)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.httpd.server_address[1]
        self.addCleanup(self.stop_server)
        self.cookie = None
        self.csrf = None
        self.login()

    def stop_server(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()

    def request(self, method, path, payload=None, authenticated=True, *, generation=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port)
        headers = {"Origin": self.origin, "Host": "fuel.test"}
        if generation is not None:
            headers["X-Fuel-Generation"] = generation
        if authenticated and self.cookie:
            headers["Cookie"] = self.cookie
            headers["X-CSRF-Token"] = self.csrf
        body = None
        if payload is not None:
            body = payload if isinstance(payload, bytes) else json.dumps(payload)
            headers["Content-Type"] = "application/json"
        try:
            conn.request(method, path, body=body, headers=headers)
            response = conn.getresponse()
            raw = response.read()
            headers = dict(response.getheaders())
            return response.status, headers, json.loads(raw) if raw else None
        finally:
            conn.close()

    def login(self):
        status, headers, body = self.request(
            "POST", "/api/auth/login", {"password": self.password}, authenticated=False)
        self.assertEqual(status, 200)
        self.assertIn("Set-Cookie", headers)
        self.cookie = headers["Set-Cookie"].split(";", 1)[0]
        self.csrf = body["csrf_token"]

    def post_across_deadline(self, path, payload, clock, finish, *, decline=False):
        """Advance simulated boot time inside the actual diary transaction."""
        connect = db.connect
        prefix = "INSERT OR ABORT INTO sync_log " if decline else "INSERT OR ABORT INTO days("
        events = []

        def trace(sql):
            if sql.startswith(prefix):
                clock.return_value = finish
                events.append("insert")
            elif events and sql in ("ROLLBACK", "COMMIT"):
                events.append(sql)

        def traced(database):
            connection = connect(database)
            connection.set_trace_callback(trace)
            return connection

        with patch.object(db, "connect", traced):
            status, _, reply = self.request("POST", path, payload)
        self.assertIn("insert", events)
        return status, reply, events[-1]


class JsonUploadTests(unittest.TestCase):
    def handler(self, raw, *lengths):
        handler = object.__new__(server.FuelHandler)
        handler.path = "/api/data"
        handler.headers = http.client.HTTPMessage()
        handler.headers["Content-Type"] = "application/json; charset=utf-8"
        for value in lengths:
            handler.headers["Content-Length"] = str(value)
        handler.rfile = io.BytesIO(raw)
        handler._save_diary = Mock()
        handler._error = Mock()
        return handler

    def test_interrupted_upload_never_reaches_diary_save(self):
        raw = '{"day":"2026-03-29","set":{"note":"Müsli"}}'.encode()
        for missing in (1, 100):
            handler = self.handler(raw, len(raw) + missing)
            handler.do_POST()
            handler._save_diary.assert_not_called()
            handler._error.assert_called_once_with(400, "incomplete request body")
        handler = self.handler(raw, len(raw))
        handler.do_POST()
        handler._save_diary.assert_called_once_with(json.loads(raw), meals=False)

    def test_interrupted_login_and_provider_uploads_are_rejected(self):
        for path, body in [("/api/auth/login", {"password": "synthetic"}),
                           ("/api/provider-credentials", {"provider": "openai", "action": "delete"})]:
            with self.subTest(path=path):
                raw = json.dumps(body).encode()
                handler = self.handler(raw, len(raw) + 1)
                handler.path = path
                handler.server = Mock()
                with patch("server.provider_credentials.CredentialStore") as store:
                    handler.do_POST()
                    store.assert_not_called()
                handler.server.auth.login.assert_not_called()
                handler._error.assert_called_once_with(400, "invalid request")

    def test_require_one_bounded_decimal_length_before_reading_json(self):
        for lengths in [(), (2, 2), (2, 3), ("+2",), ("0_2",), (0,), (server.MAX_BODY + 1,)]:
            with self.subTest(lengths=lengths):
                handler = self.handler(b"{}", *lengths)
                with self.assertRaises(ValueError):
                    handler._read_json()
                self.assertEqual(handler.rfile.tell(), 0)
        handler = self.handler(b"{}", 2)
        handler.headers["Transfer-Encoding"] = "chunked"
        with self.assertRaises(ValueError):
            handler._read_json()
        self.assertEqual(handler.rfile.tell(), 0)
        padded = b"{}".ljust(server.MAX_BODY)
        self.assertEqual(self.handler(padded, len(padded))._read_json(), {})


class DisconnectedReplyTests(unittest.TestCase):
    def handler(self):
        handler = object.__new__(server.FuelHandler)
        handler.close_connection = False
        handler.request_version = "HTTP/1.1"
        handler.requestline = "POST /api/data HTTP/1.1"
        handler.command = "POST"
        handler.path = "/api/data"
        handler._read_json = Mock(return_value={})
        handler.wfile = Mock()
        return handler

    def test_disconnect_sends_no_second_reply_on_success_or_storage_failure(self):
        for error in (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            for status in (200, 500):
                for writes in (1, 2):
                    with self.subTest(error=error, status=status, writes=writes):
                        handler = self.handler()
                        # Allow a mistaken second response so we can detect it.
                        handler.wfile.write.side_effect = [None] * (writes - 1) + [error(), None, None]
                        handler._save_diary = Mock(side_effect=sqlite3.OperationalError())
                        if status == 200:
                            handler._save_diary.side_effect = lambda *a, **kw: handler._json(200, {})
                        handler.do_POST()
                        handler._save_diary.assert_called_once_with({}, meals=False)
                        calls = handler.wfile.write.call_args_list
                        self.assertEqual(len(calls), writes)
                        self.assertTrue(handler.close_connection)
                        self.assertIn(f" {status} ".encode(), calls[0].args[0].splitlines()[0])

    def test_disconnect_on_not_modified_does_not_send_not_found(self):
        handler = self.handler()
        handler.headers = {"If-None-Match": '"fixture"'}
        handler.wfile.write.side_effect = [ConnectionResetError(), None, None]
        with patch("server.products.current_snapshot", return_value=(b"[]", None, None, '"fixture"')):
            handler._serve_static("austria.json")
        self.assertTrue(handler.close_connection)
        handler.wfile.write.assert_called_once()
        self.assertIn(b" 304 ", handler.wfile.write.call_args.args[0].splitlines()[0])

    def test_other_io_errors_are_not_silenced(self):
        handler = self.handler()
        handler.wfile.write.side_effect = OSError("unrelated failure")
        with self.assertRaisesRegex(OSError, "unrelated failure"):
            handler._json(200, {})


class FuelServerTests(AuthenticatedServerMixin, unittest.TestCase):
    def test_unexpected_columns_block_unrelated_writes_after_startup(self):
        generation, _ = db.sync_state(self.db_path)
        with db.database(self.db_path) as conn:
            conn.execute("ALTER TABLE days ADD COLUMN legacy TEXT")
            conn.execute("INSERT INTO days VALUES ('2026-03-29', '{}', 'keep')")
        edit = dict(generation=generation, id="a"*32, date="2026-03-30",
                    field="water", expected=None, value=250)
        for route, body in (("/api/data", None), ("/api/diary/sync", edit),
                            ("/api/diary/water", dict(date=edit["date"], delta=250))):
            with self.subTest(route=route):
                status, _, reply = self.request("GET" if body is None else "POST", route, body)
                self.assertEqual((status, reply), (500, {"error": "data store unavailable"}))
        with closing(sqlite3.connect(self.db_path)) as conn:
            self.assertEqual(conn.execute("SELECT * FROM days").fetchall(), [("2026-03-29", "{}", "keep")])
            self.assertEqual(conn.execute("SELECT * FROM sync_log").fetchall(), [("generation", generation)])

    def test_bad_stored_row_blocks_unrelated_saves_without_disclosing_data(self):
        date = "2026-03-29"
        generation, _ = db.sync_state(self.db_path)
        op = dict(generation=generation, id="a"*32, date="2026-03-30",
                  field="water", expected=None, value=250)
        raw = r'{"weight":71.5,"we\u0069ght":715,"note":"private fixture"}'
        with db.database(self.db_path) as conn:
            conn.execute("INSERT INTO days VALUES (?,?)", (date, raw))
        with patch("server.fetch_off", side_effect=AssertionError):
            for path, body in (("/api/data", None), ("/api/search?q=rice", None),
                               ("/api/diary/water", dict(date=op["date"], delta=250)),
                               ("/api/diary/sync", op)):
                status, _, reply = self.request("GET" if body is None else "POST", path, body)
                self.assertEqual((status, reply), (500, {"error": "data store unavailable"}))
        self.assertEqual(db.sync_state(self.db_path, op["id"]), (generation, None))
        with db.database(self.db_path) as conn:
            self.assertEqual(conn.execute("SELECT * FROM days").fetchall(), [(date, raw)])
            conn.execute("UPDATE days SET value_json=?", (r'{"weight":71.5,"note":"Müsli \ud83e\udd63"}',))
        for _ in range(2):
            self.assertEqual(self.request("POST", "/api/diary/sync", op)[0], 200)
        days = db.read_data(self.db_path)["days"]
        self.assertEqual(days[date], {"weight": 71.5, "note": "Müsli 🥣"})
        self.assertEqual(days[op["date"]]["water"], 250)

    def test_conflicting_storage_rows_stop_unrelated_edits_and_receipts(self):
        generation, _ = db.sync_state(self.db_path)
        op = dict(generation=generation, id="a"*32, date="2026-03-30",
                  field="water", expected=None, value=250)
        raw = '["private fixture"]'
        for key in ("days", "profile", "recalculated", None, b"legacy", "settings", "targets", "profile-row"):
            with self.subTest(key=key):
                db.write_data(self.db_path, {"days": {}})
                with db.database(self.db_path) as conn:
                    if key == "profile-row":
                        conn.execute("UPDATE profile SET value_json=?", (raw,))
                    else:
                        conn.execute("INSERT INTO meta VALUES (?,?)", (key, raw))
                for path, body in (("/api/data", None), ("/api/diary/sync", op),
                                   ("/api/diary/water", dict(date=op["date"], delta=250))):
                    status, _, reply = self.request("GET" if body is None else "POST", path, body)
                    self.assertEqual((status, reply), (500, {"error": "data store unavailable"}))
                self.assertEqual(db.sync_state(self.db_path, op["id"]), (generation, None))
                with db.database(self.db_path) as conn:
                    self.assertEqual(conn.execute("SELECT * FROM days").fetchall(), [])
                    if key == "profile-row":
                        self.assertEqual(conn.execute("SELECT * FROM profile").fetchall(), [(1, raw)])
                    else:
                        self.assertEqual(conn.execute("SELECT * FROM meta").fetchall(), [(key, raw)])

    def test_unrepresentable_day_keys_block_edits_and_receipts(self):
        generation, _ = db.sync_state(self.db_path)
        op = dict(generation=generation, id="a"*32, date="2026-03-30",
                  field="water", expected=None, value=250)
        # SQLite allows multiple NULLs even in the current TEXT PRIMARY KEY.
        for key in (None, b"2026-03-29"):
            with self.subTest(key=key):
                rows = [(key, '{"water":75}')]
                if key is None:
                    rows.append((None, '{"water":25}'))
                with db.database(self.db_path) as conn:
                    conn.execute("DELETE FROM days")
                    conn.executemany("INSERT INTO days VALUES (?,?)", rows)
                    self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                for path, body in (("/api/data", None), ("/api/diary/sync", op),
                                   ("/api/diary/water", dict(date=op["date"], delta=250))):
                    status, _, reply = self.request("GET" if body is None else "POST", path, body)
                    self.assertEqual((status, reply), (500, {"error": "data store unavailable"}))
                self.assertEqual(db.sync_state(self.db_path, op["id"]), (generation, None))
                with db.database(self.db_path) as conn:
                    self.assertEqual(conn.execute("SELECT * FROM days ORDER BY rowid").fetchall(), rows)

    def test_ambiguous_request_never_changes_diary(self):
        path = "/api/diary/connect"
        before = self.request("GET", "/api/data")[2]
        for fields in (br'"weight":71.5,"we\u0069ght":715', b'"steps":1,"steps":0',
                       b'"weight":1e-500', b'"weight":NaN', b'"weight":1e500',
                       b'"steps":0,"private-fixture":1,"private-fixture":2'):
            raw = b'{"date":"2026-03-29","values":{' + fields + b'}}'
            status, headers, body = self.request("POST", path, raw)
            self.assertEqual(status, 400)
            self.assertEqual(body, {"error": "invalid JSON"})
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertEqual(self.request("GET", "/api/data")[2], before)
        valid = b'{"date":"2026-03-29","values":{"weight":7.15e1,"steps":0}}'
        self.assertEqual(self.request("POST", path, valid)[0], 200)

    def test_unpaired_unicode_rejected_before_meal_save(self):
        path = "/api/meals"
        before = self.request("GET", "/api/data")[2]
        for bad in ['\ud800', '\udfff', ['\udfff'], {'\ud800': 0}, '\ud800\ud801']:
            meal = dict(name='Snack', items=[dict(name='Apple', extra=bad)])
            status, _, reply = self.request("POST", path, dict(date='2026-03-29', meal=meal))
            self.assertEqual((status, reply), (400, {"error": "invalid JSON"}))
            self.assertEqual(self.request("GET", "/api/data")[2], before)
        meal = dict(name='Müsli 🥣', items=[dict(name='Äpfel', extra=r'\ud800')])
        status, _, reply = self.request("POST", path, dict(date='2026-03-29', meal=meal))
        self.assertEqual(status, 200)
        self.assertEqual(reply['days']['2026-03-29']['meals'], [meal])

    def test_meal_writes_check_generation_before_changing_diary_or_recent_foods(self):
        path, date = "/api/meals", "2026-03-29"
        meal = {"name": "Pear", "items": [{"name": "Pear", "qty": "50 g", "kcal": 25}]}
        old = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        db.write_data(self.db_path, server.default_data(), reset_sync=True)
        new = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        self.assertNotEqual(new, old)
        def post(**fields):
            return self.request("POST", path, dict(date=date, **fields))
        for bad in (None, True, 1, "", "x"*32, new+"0"):
            self.assertEqual(post(meal=meal, generation=bad)[0], 400)
        for change in (dict(meal=meal), dict(action="update", index=0, meal=meal),
                       dict(action="delete", index=0)):
            before = self.request("GET", "/api/data")[2]
            status, _, reply = post(**change, generation=old)
            self.assertEqual((status, reply), (409, {"error": "diary changed"}))
            self.assertEqual(self.request("GET", "/api/data")[2], before)
            self.assertEqual(post(**change, generation=new)[0], 200)
        self.assertEqual(post(meal=meal)[0], 200)  # older callers

    def test_connect_after_restore_refuses_old_generation_even_in_same_zone(self):
        path, date = "/api/diary/connect", "2026-03-29"
        data = server.default_data()
        data["profile"] = server.validate_profile(dict(age=31, sex="other", height_cm=175,
            activity=1.55, goal="maintain", chronic_illness=True))
        data["days"][date] = {"steps": 0, "meals": []}
        db.write_data(self.db_path, data)
        old = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        # Simulate the generation reset of an offline restore.
        db.write_data(self.db_path, data, reset_sync=True)
        _, headers, before = self.request("GET", "/api/data")
        new = headers["X-Fuel-Generation"]
        self.assertNotEqual(old, new)
        values = dict(weight=71.5, steps=7354, sleep=dict(minutes=421, quality=None))
        for action in (dict(date=date, removeSteps=0),
                       dict(date="2026-03-30", timezone="Europe/Vienna", values=values)):
            for bad in (None, True, 1, "", "g"*32, old+"0"):
                self.assertEqual(self.request("POST", path, dict(action, generation=bad))[0], 400)
            status, _, reply = self.request("POST", path, dict(action, generation=old))
            self.assertEqual((status, reply), (409, {"error": "diary changed"}))
            self.assertEqual(self.request("GET", "/api/data")[2], before)
            status, _, reply = self.request("POST", path, dict(action, generation=new))
            self.assertEqual(status, 200)
            before = reply["data"]
        self.assertNotIn("steps", before["days"][date])
        self.assertEqual(before["days"]["2026-03-30"], dict(values, meals=[]))

    def test_connect_window_checks_destination_without_importing(self):
        path = "/api/diary/connect-window"
        for zone, start, end in [
            ("Europe/Vienna", "2026-03-29T00:00:00+01:00", "2026-03-30T00:00:00+02:00"),
            ("Australia/Lord_Howe", "2026-04-05T00:00:00+11:00", "2026-04-06T00:00:00+10:30"),
            ("America/Sao_Paulo", "2018-11-04T01:00:00-02:00", "2018-11-05T00:00:00-02:00"),
            ("Pacific/Apia", "2011-12-29T00:00:00-10:00", "2011-12-31T00:00:00+14:00"),
        ]:
            self.assertEqual(self.request("POST", "/api/settings", {"timezone": zone})[0], 200)
            _, headers, before = self.request("GET", "/api/data")
            request = dict(date=start[:10], generation=headers["X-Fuel-Generation"])
            status, _, reply = self.request("POST", path, request)
            self.assertEqual((status, reply), (200, dict(date=start[:10], timezone=zone, start=start, end=end)))
            self.assertEqual(self.request("GET", "/api/data")[2], before)
        for invalid in [dict(request, date="2011-12-30"), dict(request, date="9999-12-31"),
                        dict(request, values={"steps": 0}), dict(date=start[:10]), dict(request, generation=None)]:
            self.assertEqual(self.request("POST", path, invalid)[0], 400)
        db.write_data(self.db_path, before, reset_sync=True)
        self.assertEqual(self.request("POST", path, request)[0], 409)
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_connect_checks_reviewed_diary_zone_before_any_import(self):
        path, date = "/api/diary/connect", "2026-03-29"
        profile = dict(age=31, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=65, chronic_illness=True)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        values = dict(weight=71.5, steps=0, sleep=dict(minutes=421, quality=None))
        payload = dict(date=date, values=values, timezone="Europe/Vienna")
        self.assertEqual(self.request("POST", "/api/settings", {"timezone": "UTC"})[0], 200)
        before = self.request("GET", "/api/data")[2]
        for zone in (None, False, "", "Invalid/Zone"):
            self.assertEqual(self.request("POST", path, dict(payload, timezone=zone))[0], 400)
        for selected in [values]+[{key: value} for key, value in values.items()]:
            status, _, reply = self.request("POST", path, dict(payload, values=selected))
            self.assertEqual((status, reply), (409, {"error": "diary time zone changed"}))
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        fresh = dict(payload, timezone="UTC")
        status, _, reply = self.request("POST", path, fresh)
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date], dict(values, meals=[]))
        self.assertEqual(self.request("POST", path, fresh)[0], 409)
        # Older clients omit the guard; deletion retains its original strict shape.
        self.assertEqual(self.request("POST", path, dict(date=date, removeSteps=0, timezone="UTC"))[0], 400)
        self.assertEqual(self.request("POST", path, dict(date=date, removeSteps=0))[0], 200)
        self.assertEqual(self.request("POST", path, dict(date=date, values={"steps": 0}))[0], 200)

    def test_connect_weight_protects_the_four_reviewed_targets_before_any_import(self):
        path, date = "/api/diary/connect", "2026-03-29"
        profile = dict(age=31, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=65, chronic_illness=True)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        # Even a historical import recalculates from the newest weight.
        self.assertEqual(self.request("POST", "/api/data", {"day": "2026-03-30", "set": {"weight": 80}})[0], 200)
        _, headers, original = self.request("GET", "/api/data")
        values = dict(weight=71.275, steps=0, sleep=dict(minutes=421, quality=None))
        payload = dict(date=date, values=values, timezone=original["settings"]["timezone"],
                       generation=headers["X-Fuel-Generation"])
        targets = {k: original["targets"][k] for k in ("kcal", "protein", "carbs", "fat")}
        for key in targets:
            later = {key: targets[key] + 1.125}
            self.assertEqual(self.request("POST", "/api/data", {"targets": later})[0], 200)
            before = self.request("GET", "/api/data")[2]
            for selection in (values, {"weight": 71.275}):
                change = dict(payload, values=selection, expectedTargets=targets)
                status, _, reply = self.request("POST", path, change)
                self.assertEqual((status, reply), (409, {"error": "targets changed"}), key)
                self.assertEqual(self.request("GET", "/api/data")[2], before)
            targets.update(later)
        for invalid in (None, [], {}, {"kcal": 2200}, dict(targets, water=2500)):
            self.assertEqual(self.request("POST", path, dict(payload, expectedTargets=invalid))[0], 400)
        for bad in (dict(payload, values={"steps": 0}), dict(date=date, removeSteps=0)):
            self.assertEqual(self.request("POST", path, dict(bad, expectedTargets=targets))[0], 400)
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        unrelated = {"iron_mg": 27, "water": 2750, "weightGoal": 70.5}
        self.assertEqual(self.request("POST", "/api/data", {"targets": unrelated})[0], 200)
        status, _, reply = self.request("POST", path, dict(payload, expectedTargets=targets))
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date], dict(values, meals=[]))
        self.assertEqual(reply["data"]["targets"], {**original["targets"], **unrelated})
        self.assertEqual(self.request("GET", "/api/data")[2], reply["data"])

    def test_connect_review_is_atomic_and_never_replaces(self):
        path, date = "/api/diary/connect", "2026-03-29"
        def send(**values):
            return self.request("POST", path, {"date": date, "values": values})
        sleep = {"minutes": 410, "quality": None}
        self.assertEqual(self.request("POST", path, {}, authenticated=False)[0], 401)
        status, _, error = send(weight=65, steps=0, sleep=sleep)
        self.assertEqual((status, error), (403, {"error": "sleep disabled"}))
        self.assertNotIn(date, db.read_data(self.db_path)["days"])
        for bad in [{"steps": True}, {"steps": -1}, {"steps": 1.5}, {"weight": "70"},
                    {"weight": 0}, {"activity": 1.55}, {"sleep": {**sleep, "quality": 3}}, {}]:
            self.assertEqual(send(**bad)[0], 400)
        self.assertEqual(send(weight=65)[0], 200)
        status, _, error = send(weight=70, steps=899)
        self.assertEqual((status, error), (409, {"error": "measurement already present"}))
        self.assertNotIn("steps", db.read_data(self.db_path)["days"][date])
        self.assertEqual(send(steps=0)[0], 200)
        self.assertEqual(send(steps=0)[0], 409)
        self.assertEqual(self.request("POST", path, {"date": date, "removeSteps": 5})[0], 409)
        self.assertEqual(self.request("POST", path, {"date": date, "removeSteps": 0})[0], 200)
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 65, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        status, _, answer = send(steps=7200, sleep=sleep)
        self.assertEqual(status, 200)
        data = answer["data"]
        server.validate_snapshot(data)
        self.assertEqual(data["days"][date], {"weight": 65, "steps": 7200, "sleep": sleep, "meals": []})
        self.assertEqual(data["profile"]["activity"], 1.55)
        self.assertEqual(send(sleep={"minutes": 300, "quality": None})[0], 409)
        data["days"][date]["steps"] = -1
        with self.assertRaises(ValueError):
            server.validate_snapshot(data)

    def test_daily_removals_recalculate_weight_and_preserve_recreated_note(self):
        path, date = "/api/diary/sync", "2026-03-29"
        self.request("POST", "/api/profile", {
            "age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
            "goal": "maintain", "weight_kg": 70,
        })
        self.request("POST", "/api/data", {"day": "2026-03-28", "set": {"weight": 66}})
        self.request("POST", "/api/data", {"day": date, "set": {"weight": 68, "note": "prior", "water": 250}})
        start = self.request("POST", path, {"start": True})[2]
        op = {**start, "date": date, "id": "a"*32, "field": "weight", "value": None, "expected": 68}
        self.assertEqual(self.request("POST", path, {**op, "expected": 67})[0], 409)
        data = self.request("POST", path, op)[2]["data"]
        self.assertNotIn("weight", data["days"][date])
        self.assertEqual(data["targets"], server.calculate_targets(data["profile"], 66, data["targets"]))
        note = {**op, "id": "b"*32, "field": "note", "expected": "prior"}
        self.assertNotIn("note", self.request("POST", path, note)[2]["data"]["days"][date])
        self.request("POST", "/api/data", {"day": date, "set": {"note": "prior"}})
        day = self.request("POST", path, note)[2]["data"]["days"][date]
        self.assertEqual((day["note"], day["water"]), ("prior", 250))

    def test_guarded_weight_removal_checks_goals_only_before_first_delivery(self):
        path, first, last = "/api/diary/sync", "2026-03-28", "2026-03-29"
        data = server.default_data()
        data["profile"] = server.validate_profile(dict(age=31, goal="maintain", sex="other",
                                                        height_cm=175, activity=1.55))
        data["days"] = {first: dict(meals=[], weight=66), last: dict(meals=[], weight=68, water=250)}
        goals = dict(kcal=2110.5, protein=100, carbs=225, fat=70)
        data["targets"].update(goals)
        db.write_data(self.db_path, data)
        generation, _ = db.sync_state(self.db_path)
        op = dict(generation=generation, id="a"*32, date=last, field="weight", expected=68,
                  value=None, expectedTargets=goals)
        stale = dict(op, expectedTargets=dict(goals, carbs=226))
        status, _, reply = self.request("POST", path, stale)
        self.assertEqual((status, reply), (409, {"error": "targets changed", "currentTargets": goals}))
        self.assertEqual(db.read_data(self.db_path), data)
        self.assertEqual(db.sync_state(self.db_path, op["id"]), (generation, None))
        removed = self.request("POST", path, op)[2]["data"]
        self.assertEqual(removed["days"][last], dict(meals=[], water=250))
        self.assertEqual(removed["targets"], server.calculate_targets(data["profile"], 66, data["targets"]))
        manual = self.request("POST", "/api/data", {"targets": goals})[2]
        self.assertEqual(self.request("POST", path, op)[2], {"id": op["id"], "data": manual})
        self.assertEqual(self.request("POST", path, stale)[2], {"error": "operation unavailable"})
        final = dict(op, id="b"*32, date=first, expected=66)
        saved = self.request("POST", path, final)[2]["data"]
        self.assertNotIn("weight", saved["days"][first])
        self.assertEqual(saved["targets"], manual["targets"])

    def test_deep_meal_metadata_compares_without_recursive_generators(self):
        def metadata(value):
            return json.loads('{"items":' + '['*550 + value + ']'*550 + '}')

        self.assertTrue(server.same_json_record(metadata("0"), metadata("0.0")))
        self.assertFalse(server.same_json_record(metadata("0"), metadata("false")))

    def test_boolean_cannot_confirm_numeric_weight_or_food_portion(self):
        date = "2026-03-29"
        save = dict(day=date, set=dict(weight=1))
        self.assertEqual(self.request("POST", "/api/data", save)[0], 200)
        food = dict(foodId="custom:test", name="Pear", code="", brand="", serving={"g": 1},
                    per100=dict(kcal=60, protein=0, carbs=15, fat=0))
        create = dict(foodId=food["foodId"], expected=None, food=food)
        self.assertEqual(self.request("POST", "/api/my-foods", create)[0], 200)
        before = self.request("GET", "/api/data")[2]
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        op = dict(start, id="a"*32, date=date, field="weight", value=None, expected=True)
        for path, body in [
                ("/api/diary/delete", dict(date=date, kind="weight", expected=True)),
                (sync, op),
                ("/api/my-foods", dict(create, expected=dict(food, serving={"g": True}), food=None))]:
            with self.subTest(path=path):
                self.assertEqual(self.request("POST", path, body)[0], 409)
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])

    def test_numeric_flags_are_not_the_reviewed_meal_or_schedule(self):
        date, key = "2026-03-29", "f"*32
        item = dict(name="Pear", override=True, kcal=0)
        meal = dict(name="Breakfast", time="08:30", items=[item])
        stale = dict(meal, items=[dict(item, override=1)])
        self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=meal))[0], 200)
        plan = dict(meal, weekdays=[7])
        change = dict(id=key, expected=None, value=plan)
        self.assertEqual(self.request("POST", "/api/routines", change)[0], 200)
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        stale_plan = dict(stale, weekdays=[7])
        op = dict(start, id="a"*32, date=date, field="routineChange", expected=stale_plan,
                  value=dict(key=key, timezone="Europe/Vienna", plan=None))
        before = self.request("GET", "/api/data")[2]
        for path, body in [
                ("/api/diary/delete", dict(date=date, kind="meal", index=0, expected=stale)),
                (sync, op),
                ("/api/routines", dict(change, expected=stale_plan, value=None))]:
            with self.subTest(path=path):
                self.assertEqual(self.request("POST", path, body)[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        equivalent = dict(plan, items=[dict(item, kcal=0.0)])
        self.assertEqual(self.request("POST", sync, dict(op, expected=equivalent))[0], 200)

    def test_mismatched_symptom_types_never_clear_answers(self):
        date, sync = "2026-03-29", "/api/diary/sync"
        profile = dict(age=31, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=70, chronic_illness=True)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        answers = dict(pain=0, nausea=False, dizziness=True)
        save = dict(day=date, set=dict(symptoms=answers))
        self.assertEqual(self.request("POST", "/api/data", save)[0], 200)
        start = self.request("POST", sync, {"start": True})[2]
        op = dict(start, id="a"*32, date=date, field="dailySymptoms", value=None)
        for wrong in [dict(pain=False), dict(nausea=0), dict(dizziness=1.0)]:
            status, _, reply = self.request("POST", sync, dict(op, expected=dict(answers, **wrong)))
            self.assertEqual(status, 409)
            self.assertIs(reply["current"]["nausea"], False)
            self.assertIs(reply["current"]["dizziness"], True)
            self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        self.assertEqual(self.request("POST", sync, dict(op, expected=dict(answers, pain=0.0)))[0], 200)

    def test_private_symptoms_profile_conflicts_and_receipts(self):
        path, date = "/api/diary/sync", "2026-03-29"
        start = self.request("POST", path, {"start": True})[2]
        value = {"pain": 0, "nausea": False, "dizziness": True}
        op = {**start, "date": date, "id": "a"*32, "field": "dailySymptoms", "value": value, "expected": None}
        self.assertEqual(self.request("POST", path, op)[0], 403)
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        for invalid in [None, {}, {"pain": None}, {"pain": 11}, {"nausea": 0}, {"unknown": True}]:
            self.assertEqual(self.request("POST", path, {**op, "value": invalid})[0], 400)
        self.assertEqual(self.request("POST", path, op)[2]["data"]["days"][date]["symptoms"], value)
        changed = {"pain": 3.5}
        self.request("POST", "/api/data", {"day": date, "set": {"symptoms": changed}})
        retry = self.request("POST", path, op)[2]
        self.assertEqual(retry["data"]["days"][date]["symptoms"], changed)
        edit = {**op, "id": "b"*32, "expected": value}
        self.assertEqual(self.request("POST", path, edit)[0], 409)
        self.assertEqual(self.request("POST", path, {**edit, "expected": changed})[0], 200)
        remove = {**op, "id": "d"*32, "value": None, "expected": value}
        self.assertEqual(self.request("POST", path, {**remove, "expected": changed})[0], 409)
        self.assertNotIn("symptoms", self.request("POST", path, remove)[2]["data"]["days"][date])
        self.request("POST", "/api/data", {"day": date, "set": {"symptoms": value}})
        retry = self.request("POST", path, remove)[2]
        self.assertEqual(retry["data"]["days"][date]["symptoms"], value)
        self.request("POST", "/api/profile", {**profile, "chronic_illness": False})
        self.assertEqual(self.request("POST", path, {**remove, "id": "e"*32})[0], 403)
        self.assertEqual(self.request("POST", path, {**edit, "id": "c"*32})[0], 403)
        # A tab retry after a lost response must still get the receipt,
        # not a false claim that a previously processed entry was blocked.
        self.assertIsNone(db.sync_state(self.db_path, "c"*32)[1])
        before = self.request("GET", "/api/data")[2]
        status, _, receipt = self.request("POST", path, op)
        self.assertEqual(status, 200)
        self.assertEqual(receipt, {"id": op["id"], "data": before})
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_sleep_wake_date_sync_compare_and_delete(self):
        path, date = "/api/diary/sleep", "2026-03-29"
        night = {"minutes": 415, "quality": 3}
        create = {"date": date, "value": night, "expected": None}
        self.assertEqual(self.request("POST", path, create, authenticated=False)[0], 401)
        self.assertEqual(self.request("POST", path, create)[0], 403)
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        self.assertEqual(self.request("POST", path, create)[0], 200)
        self.assertEqual(self.request("POST", path, create)[0], 409)
        self.request("POST", "/api/data", {"day": date, "set": {"water": 300}})
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        corrected = {"minutes": 0, "quality": None}
        op = {**start, "date": date, "field": "sleep", "id": "a"*32, "value": corrected, "expected": night}
        for _ in range(2):
            status, _, answer = self.request("POST", sync, op)
            self.assertEqual(status, 200)
            server.validate_snapshot(answer["data"])
            self.assertEqual(answer["data"]["days"][date]["sleep"], corrected)
        status, _, conflict = self.request("POST", sync, {**op, "id": "b"*32})
        self.assertEqual(status, 409)
        self.assertEqual(conflict["current"], corrected)
        result = self.request("POST", path, {"date": date, "value": None, "expected": corrected})[2]
        self.assertEqual(result["data"]["days"][date], {"water": 300, "meals": []})

    def test_health_removal_sync_never_repeats_a_delete_after_recreation(self):
        date, sync = "2026-03-29", "/api/diary/sync"
        profile = dict(age=30, sex="other", height_cm=170, activity=1.55,
                       goal="maintain", weight_kg=70, chronic_illness=True)

        def post(path, payload):
            return self.request("POST", path, payload)

        self.assertEqual(post("/api/profile", profile)[0], 200)
        start = post(sync, {"start": True})[2]
        for field, saved, changed, identifier in (
            ("sleep", dict(minutes=0, quality=None), dict(minutes=400, quality=3), "a"),
            ("wellbeing", dict(energy=0, fatigue=None, exertion=None, pem="no"),
             dict(energy=1, fatigue=None, exertion=None, pem="no"), "b"),
        ):
            path = "/api/diary/" + field
            create = dict(date=date, value=saved, expected=None)
            self.assertEqual(post(path, create)[0], 200)
            op = dict(start, date=date, field=field, id=identifier * 32, value=None, expected=saved)
            self.assertEqual(post(sync, dict(op, expected=changed))[0], 409)
            self.assertEqual(post("/api/profile", dict(profile, chronic_illness=False))[0], 200)
            self.assertEqual(post(sync, op)[0], 403)
            self.assertEqual(post("/api/profile", profile)[0], 200)
            status, _, answer = post(sync, op)
            self.assertEqual(status, 200)
            self.assertNotIn(field, answer["data"]["days"][date])
            # Even an identical new record must survive replay of the receipt.
            self.assertEqual(post(path, create)[0], 200)
            status, _, replay = post(sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(replay["data"]["days"][date][field], saved)

    def test_sleep_validation_on_import(self):
        for minutes, quality in [(True, None), (600.5, 1), (-1, 1), (1441, 2), (0, 3), (480, False),
                                 (180, 0), (600, 6), (None, None)]:
            with self.subTest(minutes=minutes, quality=quality), self.assertRaises(ValueError):
                server.validate_import({"days": {"2026-03-29": {"sleep": {"minutes": minutes, "quality": quality}}}})
        server.validate_sleep({"minutes": 1440, "quality": 5})

    def test_restored_diary_rejects_stale_health_entries_and_schedules(self):
        date, key = "2026-03-29", "a"*32
        data = server.default_data()
        data["profile"] = server.validate_profile(dict(age=31, sex="other", height_cm=175,
            activity=1.55, goal="maintain", chronic_illness=True))
        old = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        db.write_data(self.db_path, data, reset_sync=True)
        new = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        self.assertNotEqual(old, new)
        plan = dict(name="Trial", time="09:00", weekdays=[7])
        zone = data["settings"]["timezone"]
        for path, target, entry in [
                ("diary/sleep", dict(date=date), dict(minutes=418, quality=None)),
                ("diary/wellbeing", dict(date=date), dict(energy=None, fatigue=0, exertion=None, pem=None)),
                ("diary/attack", dict(date=date), dict(start="12:00", end=None, timezone=zone,
                    aura=None, pain=5, triggers="", medication="")),
                ("diary/dose", dict(date=date), dict(name="Trial", dose="1 unit", scheduled=None,
                    status="taken", time="09:00", timezone=zone, effect="none", note="")),
                ("medication-plans", dict(id=key, timezone=zone), dict(plan, start=date, end=None, dose="1 unit")),
                ("routines", dict(id=key, timezone=zone), dict(plan, items=[dict(name="Pear", kcal=35)]))]:
            for expected, value in [(None, entry), (entry, None)]:
                with self.subTest(path=path, remove=value is None):
                    if path in ("diary/attack", "diary/dose"):
                        value = dict(key=key, entry=value)
                    change = dict(target, value=value, expected=expected)
                    before = self.request("GET", "/api/data")[2]
                    for invalid, status in [(None, 400), (old, 409)]:
                        reply = self.request("POST", "/api/"+path, dict(change, generation=invalid))
                        self.assertEqual(reply[0], status)
                        if status == 409:
                            self.assertEqual(reply[2], {"error": "diary changed"})
                        self.assertEqual(self.request("GET", "/api/data")[2], before)
                    self.assertEqual(self.request("POST", "/api/"+path, dict(change, generation=new))[0], 200)

    def test_signed_in_schedules_compare_the_reviewed_diary_zone(self):
        profile = dict(age=31, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=70, chronic_illness=True)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        self.assertEqual(self.request("POST", "/api/settings", {"timezone": "UTC"})[0], 200)
        base = dict(name="Trial", time="09:00", weekdays=[7])
        for path, field, plan in [
                ("/api/routines", "routines", dict(base, items=[dict(name="Pear", kcal=35)])),
                ("/api/medication-plans", "medicationPlans", dict(base, dose="1 unit", start="2026-03-29", end=None))]:
            revised = dict(plan, time="10:00")
            for old, new in [(None, plan), (plan, revised), (revised, None)]:
                change = dict(id="a"*32, expected=old, value=new)
                before = self.request("GET", "/api/data")[2]
                for zone in (None, False, "", "Invalid/Zone"):
                    self.assertEqual(self.request("POST", path, dict(change, timezone=zone))[0], 400)
                status, _, reply = self.request("POST", path, dict(change, timezone="Europe/Vienna"))
                self.assertEqual((status, reply), (409, {"error": "diary time zone changed"}))
                self.assertEqual(self.request("GET", "/api/data")[2], before)
                status, _, reply = self.request("POST", path, dict(change, timezone="UTC"))
                self.assertEqual(status, 200)
                self.assertEqual(reply[field].get("a"*32), new)
                self.assertEqual(reply["days"], before["days"])
                self.assertEqual(self.request("POST", path, dict(change, timezone="UTC"))[0], 409)

    def test_medication_plan_and_history(self):
        schedules, doses = "/api/medication-plans", "/api/diary/dose"
        key, date = "a"*32, "2026-03-29"
        plan = {"name": "Example", "dose": "1 unit", "time": "09:00", "weekdays": [7],
                "start": date, "end": None}
        create = {"id": key, "expected": None, "value": plan}
        taken = {"name": "Example", "dose": "1 unit", "scheduled": "09:00", "time": "09:12",
                 "timezone": "Europe/Vienna", "status": "taken", "effect": None, "note": "sample"}
        change = {"date": date, "expected": None, "value": {"key": key, "entry": taken}}
        for path, payload in [(schedules, create), (doses, change)]:
            self.assertEqual(self.request("POST", path, payload, authenticated=False)[0], 401)
            self.assertEqual(self.request("POST", path, payload)[0], 403)
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        status, _, first = self.request("POST", schedules, create)
        self.assertEqual(status, 200)
        self.assertNotIn(date, first["days"])
        self.assertEqual(self.request("POST", schedules, create)[0], 409)
        self.assertEqual(self.request("POST", doses, change)[0], 200)
        self.assertEqual(self.request("POST", doses, change)[0], 409)
        skipped = {**taken, "time": None, "status": "skipped", "scheduled": None}
        other = {**change, "value": {"key": "b"*32, "entry": skipped}}
        self.assertEqual(self.request("POST", doses, other)[0], 200)
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        updated = {**taken, "effect": "partial"}
        operation = {**start, "id": "c"*32, "field": "dose", "date": date, "expected": taken,
                     "value": {"key": key, "entry": updated}}
        for _ in range(2):
            status, _, answer = self.request("POST", sync, operation)
            self.assertEqual(status, 200)
            server.validate_snapshot(answer["data"])
        self.assertEqual(self.request("POST", sync, {**operation, "id": "d"*32})[0], 409)
        result = self.request("POST", schedules, {**create, "expected": plan, "value": None})[2]
        self.assertEqual(result["medicationPlans"], {})
        self.assertEqual(result["days"][date]["doses"], {key: updated, "b"*32: skipped})
        delete = {**change, "expected": updated, "value": {"key": key, "entry": None}}
        self.assertEqual(self.request("POST", doses, delete)[2]["data"]["days"][date]["doses"], {"b"*32: skipped})

    def test_medication_schedule_sync_and_retries_preserve_history(self):
        sync = '/api/diary/sync'
        start = self.request('POST', sync, {'start': True})[2]
        date, key = '2026-03-29', 'd'*32
        plan = dict(name='Example', dose='1 unit', time='09:00', weekdays=[7], start=date, end=None)
        value = dict(key=key, plan=plan, timezone='Europe/Vienna')
        create = dict(start, id=key, field='medicationPlan', date=date, value=value, expected=None)
        self.assertEqual(self.request('POST', sync, create)[0], 403)
        profile = dict(age=31, sex='other', height_cm=175, activity=1.55,
                       goal='maintain', weight_kg=70, chronic_illness=True)
        self.assertEqual(self.request('POST', '/api/profile', profile)[0], 200)
        for bad in [dict(value, plan=None), dict(value, key='bad'), dict(value, plan=dict(plan, weekdays=[]))]:
            self.assertEqual(self.request('POST', sync, dict(create, value=bad))[0], 400)
        self.assertEqual(self.request('POST', sync, dict(create, value=dict(value, timezone='UTC')))[0], 409)
        status, _, reply = self.request('POST', sync, create)
        self.assertEqual(status, 200)
        self.assertNotIn(date, reply['data']['days'])
        dose = dict(name='Example', dose='1 unit', scheduled='09:00', time='09:03',
                    timezone='Europe/Vienna', status='taken', effect='partial', note='fixture')
        change = dict(date=date, expected=None, value=dict(key=key, entry=dose, plan=plan))
        self.assertEqual(self.request('POST', '/api/diary/dose', change)[0], 200)
        revised = dict(plan, dose='2 units')
        edit = dict(create, id='e'*32, expected=plan, value=dict(value, plan=revised))
        self.assertEqual(self.request('POST', sync, edit)[0], 200)
        delete = dict(create, id='f'*32, expected=plan, value=dict(value, plan=None))
        self.assertEqual(self.request('POST', sync, delete)[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, delete['id'])[1])
        delete['expected'] = revised
        for op in [delete, create, edit, delete]:
            status, _, reply = self.request('POST', sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(reply['data']['medicationPlans'], {})
            self.assertEqual(reply['data']['days'][date]['doses'], {key: dose})

    def test_scheduled_dose_uses_the_zone_of_the_reviewed_prompt(self):
        profile = dict(age=31, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=70, chronic_illness=True)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        key, date = "d"*32, "2026-03-29"
        plan = dict(name="Sample", dose="1 unit", time="09:00", weekdays=[7], start=date, end=None)
        self.assertEqual(self.request("POST", "/api/medication-plans",
                                      dict(id=key, expected=None, value=plan))[0], 200)
        direct, sync = "/api/diary/dose", "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        dose = dict(name="Sample", dose="1 unit", scheduled="09:00", time="09:10",
                    timezone="Europe/Vienna", status="taken", effect=None, note="")
        def zone(name):
            self.assertEqual(self.request("POST", "/api/settings", {"timezone": name})[0], 200)

        zone("UTC")
        for entry in (dict(dose, status="skipped", time=None), dose):
            change = dict(date=date, expected=None, value=dict(key=key, entry=entry, plan=plan))
            op = dict(start, id="a"*32, field="dose", **change)
            for path, body in ((direct, change), (sync, op)):
                status, _, reply = self.request("POST", path, body)
                self.assertEqual((status, reply.get("error")), (409, "schedule changed"))
            self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
            self.assertNotIn(date, self.request("GET", "/api/data")[2]["days"])

        zone("Europe/Vienna")
        op = dict(start, id="b"*32, field="dose", date=date, expected=None,
                  value=dict(key=key, entry=dose, plan=plan))
        self.assertEqual(self.request("POST", sync, op)[0], 200)
        zone("UTC")
        # A committed receipt and edits to history are not new prompts.
        self.assertEqual(self.request("POST", sync, op)[0], 200)
        revised = dict(dose, effect="partial")
        edit = dict(date=date, expected=dose, value=dict(key=key, entry=revised))
        self.assertEqual(self.request("POST", direct, edit)[0], 200)
        self.assertEqual(self.request("GET", "/api/data")[2]["days"][date]["doses"], {key: revised})

    def test_encrypted_dose_schedule_guard_and_receipt(self):
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        plans, sync = "/api/medication-plans", "/api/diary/sync"
        key, date = "d"*32, "2026-03-29"
        plan = {"name": "Sample", "dose": "1 unit", "time": "09:00", "weekdays": [7],
                "start": date, "end": None}
        dose = {"name": "Sample", "dose": "1 unit", "scheduled": "09:00", "time": "09:10",
                "timezone": "Europe/Vienna", "status": "taken", "effect": None, "note": ""}
        start = self.request("POST", sync, {"start": True})[2]
        op = {**start, "id": "1"*32, "field": "dose", "date": date, "expected": None,
              "value": {"key": key, "entry": dose, "plan": plan}}
        self.assertEqual(self.request("POST", sync, op)[0], 409)
        self.assertEqual(self.request("POST", plans, {"id": key, "expected": None, "value": plan})[0], 200)
        # A second signed-in tab can change the schedule while the entry
        # form is open. The direct endpoint must enforce the same guard.
        direct = {k: op[k] for k in ("date", "expected", "value")}
        replacement = dict(plan, dose="2 units")
        update = {"id": key, "expected": plan, "value": replacement}
        self.assertEqual(self.request("POST", plans, update)[0], 200)
        status, _, error = self.request("POST", "/api/diary/dose", direct)
        self.assertEqual((status, error), (409, {"error": "schedule changed"}))
        self.assertNotIn(date, self.request("GET", "/api/data")[2]["days"])
        restore = {"id": key, "expected": replacement, "value": plan}
        self.assertEqual(self.request("POST", plans, restore)[0], 200)
        self.assertEqual(self.request("POST", sync, {**op, "date": "2026-03-30"})[0], 400)
        self.assertEqual(self.request("POST", sync, op)[0], 200)
        change = {"id": key, "expected": plan, "value": {**plan, "dose": "2 units"}}
        self.assertEqual(self.request("POST", plans, change)[0], 200)
        status, _, reply = self.request("POST", sync, op)
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date]["doses"], {key: dose})
        stale = {**op, "date": "2026-04-05", "id": "2"*32}
        status, _, body = self.request("POST", sync, stale)
        self.assertEqual(status, 409)
        self.assertEqual(body["error"], "schedule changed")
        self.assertNotIn(stale["date"], self.request("GET", "/api/data")[2]["days"])

        removal = {**op, "id": "3"*32, "expected": dose, "value": {"key": key, "entry": None}}
        outdated = {**removal, "expected": {**dose, "note": "prior"}}
        self.assertEqual(self.request("POST", sync, outdated)[0], 409)
        self.assertEqual(self.request("POST", "/api/profile", {**profile, "chronic_illness": False})[0], 200)
        self.assertEqual(self.request("POST", sync, removal)[0], 403)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        status, _, answer = self.request("POST", sync, removal)
        self.assertEqual(status, 200)
        self.assertNotIn("doses", answer["data"]["days"][date])
        self.assertEqual(answer["data"]["medicationPlans"][key], change["value"])
        recreate = {"date": date, "expected": None, "value": {"key": key, "entry": dose}}
        self.assertEqual(self.request("POST", "/api/diary/dose", recreate)[0], 200)
        status, _, replay = self.request("POST", sync, removal)
        self.assertEqual(status, 200)
        self.assertEqual(replay["data"]["days"][date]["doses"], {key: dose})

    def test_medication_import_and_local_time(self):
        key, date = "a"*32, "2026-03-29"
        plan = {"name": "Example", "dose": "1 unit", "time": "09:00", "weekdays": [7],
                "start": date, "end": None}
        entry = {"name": "Example", "dose": "1 unit", "scheduled": None, "time": "08:00",
                 "timezone": "Europe/Vienna", "status": "taken", "effect": "unsure", "note": ""}
        for changes in ({"dose": ""}, {"weekdays": [1, 1]}, {"time": "08:60"}, {"end": "2026-03-28"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                server.validate_import({"days": {}, "medicationPlans": {key: {**plan, **changes}}})
        for changes in ({"dose": 5}, {"name": " "}, {"scheduled": "30:00"}, {"status": "unknown"},
                        {"time": "02:30"}, {"status": "skipped", "time": None}, {"note": "x"*1001},
                        {"timezone": "Invalid/zone"}, {"effect": True}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                server.validate_import({"days": {date: {"doses": {key: {**entry, **changes}}}}})

    def test_routine_additions_are_atomic_and_never_intake(self):
        key, sync = "c"*32, "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        old = dict(name="Oats", qty="80 g", kcal=300)
        saved = dict(time="08:00", weekdays=[1], name="Breakfast", items=[dict(old, extra="retained")])
        self.assertEqual(self.request("POST", "/api/routines", dict(id=key, expected=None, value=saved))[0], 200)
        pear = dict(name="Pear", qty="50 g", kcal=31, fiber=0, per100={"kcal": 62})
        plan = dict(time="08:00", weekdays=[1], name="Breakfast", keep=[0], add=[pear])
        value = dict(key=key, timezone="Europe/Vienna", plan=plan)
        op = dict(start, id="a"*32, field="routineChange", date="2026-03-29",
                  expected=dict(saved, items=[old]), value=value)
        for add in (None, {}, [None], [{}], [dict(pear, extra="unexpected")],
                    [dict(pear, per100={"kcal": "NaN"})], [pear]*100):
            bad = dict(op, value=dict(value, plan=dict(plan, add=add)))
            self.assertEqual(self.request("POST", sync, bad)[0], 400)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        for _ in range(2):
            status, _, reply = self.request("POST", sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(reply["data"]["routines"][key]["items"], saved["items"] + [pear])
            self.assertEqual(reply["data"]["days"], {})
        self.assertEqual(self.request("POST", sync, dict(op, id="b"*32))[0], 409)
        replace = dict(op, id="d"*32, expected=dict(saved, items=[old, pear]),
                       value=dict(value, plan=dict(plan, keep=[])))
        status, _, reply = self.request("POST", sync, replace)
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["routines"][key]["items"], [pear])
        self.assertEqual(reply["data"]["days"], {})

    def test_resize_recurring_portion_preserves_history_and_original_reference(self):
        date, key, path = "2026-03-29", "c"*32, "/api/diary/sync"
        ref = dict(kcal="62", iron_mg=0.02, fat=0, extra="retained")
        pear = dict(name="Pear", qty="50 g", kcal="31", iron_mg=0.01, fat=0, per100=ref,
                    serving={"g": 180, "other": 1}, extra=True)
        manual = dict(pear, override=True)
        original = dict(name="Breakfast", time="08:00", weekdays=[7], items=[manual, pear])
        self.assertEqual(self.request("POST", "/api/routines", dict(id=key, expected=None, value=original))[0], 200)
        meal = dict(name="Breakfast", time="08:00", routineId=key, items=original["items"])
        self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=meal))[0], 200)
        expected = dict(original, items=[server.private_routine_portion(i) for i in original["items"]])
        start = self.request("POST", path, {"start": True})[2]
        plan = dict(time="08:00", weekdays=[7], name="Breakfast", keep=[1], add=[dict(name="Rice")])
        op = dict(start, id="a"*32, field="routineChange", date=date, expected=expected)

        def send(resize, keep=None, **changes):
            value = dict(key=key, timezone="Europe/Vienna", plan=dict(plan, resize=resize, keep=keep or [1]))
            return self.request("POST", path, dict(op, value=value, **changes))

        for bad in [None, [], {"0": 100}, {"01": 100}, {"2": 1}, {"1": True}, {"1": 1.01}]:
            self.assertEqual(send(bad)[0], 400)
        self.assertEqual(send({"0": 100}, [0, 1])[0], 400)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        revised = dict(pear, qty="75.5 g", kcal=62*0.755, iron_mg=0.02*0.755)
        for _ in range(2):
            status, _, reply = send({"1": 75.5})
            self.assertEqual(status, 200)
            self.assertEqual(reply["data"]["routines"][key], dict(original, items=[revised, dict(name="Rice")]))
            self.assertEqual(reply["data"]["days"][date]["meals"], [meal])
        self.assertEqual(send({"1": 80}, id="b"*32)[0], 409)

    def test_edit_and_remove_saved_routine_offline(self):
        key, date, sync = 'f'*32, '2026-03-29', '/api/diary/sync'
        start = self.request('POST', sync, {'start': True})[2]
        item = dict(name='Pear', kcal='31', fiber=0, extra='local', serving={'g': 100, 'other': 2},
                    per100={'kcal': 62, 'unknown': 8})
        saved = dict(name='Breakfast', time='08:30', weekdays=[7], items=[dict(name='Oats'), item])
        expected = dict(saved, items=[dict(name='Oats'), dict(name='Pear', kcal=31, fiber=0,
                                                              serving={'g': 100}, per100={'kcal': 62})])
        self.assertEqual(self.request('POST', '/api/routines', dict(id=key, expected=None, value=saved))[0], 200)
        meal = dict(name='Breakfast', time='08:30', items=saved['items'], routineId=key)
        self.assertEqual(self.request('POST', '/api/meals', dict(date=date, meal=meal))[0], 200)
        plan = dict(time='10:15', weekdays=[6], name='Brunch', keep=[1])
        value = dict(key=key, timezone='Europe/Vienna', plan=plan)
        edit = dict(start, id='a'*32, field='routineChange', date=date, expected=expected, value=value)
        for keep in ([], [0, 0], [1, 0], [True], [-1], [2]):
            bad = dict(edit, value=dict(value, plan=dict(plan, keep=keep)))
            self.assertEqual(self.request('POST', sync, bad)[0], 400)
        self.assertEqual(self.request('POST', sync, dict(edit, value=dict(value, timezone='UTC')))[0], 409)
        stale = dict(expected, items=[dict(name='Oats'), dict(expected['items'][1], fiber=1)])
        self.assertEqual(self.request('POST', sync, dict(edit, expected=stale))[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, edit['id'])[1])
        status, _, reply = self.request('POST', sync, edit)
        self.assertEqual(status, 200)
        revised = dict(time='10:15', weekdays=[6], name='Brunch', items=[item])
        self.assertEqual(reply['data']['routines'][key], revised)
        remove = dict(edit, id='b'*32, value=dict(value, plan=None))
        self.assertEqual(self.request('POST', sync, remove)[0], 409)
        remove['expected'] = dict(revised, items=expected['items'][1:])
        for op in [remove, edit, remove]:
            status, _, reply = self.request('POST', sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(reply['data']['routines'], {})
            self.assertEqual(reply['data']['days'][date]['meals'], [meal])

    def test_new_offline_routine_requires_reviewed_timezone_before_first_delivery(self):
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        plan = dict(time="08:30", name="Breakfast", weekdays=[7], items=[dict(name="Rice", kcal=120)])
        op = dict(start, id="c"*32, field="routinePlan", date="2026-03-29",
                  expected={"timezone": "Europe/Vienna"}, value=plan)
        for expected in [{}, "UTC", {"timezone": None}, {"timezone": "UTC", "name": "other"}]:
            self.assertEqual(self.request("POST", sync, dict(op, expected=expected))[0], 400)
        def zone(name):
            self.assertEqual(self.request("POST", "/api/settings", {"timezone": name})[0], 200)

        zone("UTC")
        before = self.request("GET", "/api/data")[2]
        status, _, reply = self.request("POST", sync, op)
        self.assertEqual((status, reply), (409, {"error": "schedule changed"}))
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        zone("Europe/Vienna")
        self.assertEqual(self.request("POST", sync, op)[0], 200)
        zone("UTC")
        status, _, retry = self.request("POST", sync, op)
        self.assertEqual(status, 200)
        self.assertEqual(retry["data"]["routines"], {op["id"]: plan})
        self.assertNotIn(op["date"], retry["data"]["days"])
        self.assertEqual(self.request("POST", sync, dict(op, expected=None))[0], 409)

    def test_offline_schedule_count_is_atomic_on_first_send_only(self):
        profile = dict(age=31, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=70, chronic_illness=True)
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        date, zone = "2026-03-29", "Europe/Vienna"

        def send(op):
            status, _, reply = self.request("POST", sync, op)
            return status, reply

        for medication in (False, True):
            field = "medicationPlan" if medication else "routinePlan"
            plans = "medicationPlans" if medication else "routines"
            path = "/api/medication-plans" if medication else "/api/routines"
            base = dict(time="08:30", name="Example", weekdays=[7, 1])
            plan = (dict(base, dose="2 units", start=date, end=None) if medication
                    else dict(base, items=[dict(name="Rice", kcal=120)]))

            def create(n, copies=0):
                key = f"{n + 10 * medication:032x}"
                value = dict(key=key, plan=plan, timezone=zone) if medication else plan
                return dict(start, id=key, date=date, field=field, copies=copies, value=value,
                            expected=None if medication else {"timezone": zone})

            before = self.request("GET", "/api/data")[2]
            for bad in (False, True, None, -1, 0.0, "0", [], {}):
                self.assertEqual(send(create(1, bad))[0], 400)
            self.assertEqual(send(dict(create(1), field="water", expected=None, value=50))[0], 400)
            self.assertEqual(self.request("GET", "/api/data")[2], before)
            ops = [create(n) for n in range(1, 5)]
            with ThreadPoolExecutor(max_workers=len(ops)) as pool:
                results = list(pool.map(send, ops))
            self.assertEqual(sorted(status for status, _ in results), [200, 409, 409, 409])
            for op, (status, reply) in zip(ops, results):
                if status == 200:
                    first = op
                else:
                    self.assertEqual(reply, {"error": "schedule count changed"})
                    self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
            other = dict(plan, weekdays=[1, 7])
            second = create(5, 1)
            second["value"] = dict(second["value"], plan=other) if medication else other
            status, reply = send(second)
            self.assertEqual(status, 200)
            self.assertEqual(reply["data"][plans], {first["id"]: plan, second["id"]: other})
            if medication:
                self.assertEqual(send(dict(create(6), value=second["value"], expected=other))[0], 400)
            self.assertEqual(send(dict(first, copies=2))[0], 409)
            self.assertEqual(send(first)[1]["data"], reply["data"])
            delete = dict(id=first["id"], value=None, expected=plan)
            self.assertEqual(self.request("POST", path, delete)[0], 200)
            current = self.request("GET", "/api/data")[2]
            self.assertEqual(current[plans], {second["id"]: other})
            self.assertEqual(current["days"], before["days"])
            self.assertEqual(send(first), (200, {"id": first["id"], "data": current}))

    def test_create_offline_routine_is_not_intake_and_receipt_never_resurrects_it(self):
        key = 'b'*32
        plan = dict(time='08:30', name='Breakfast', weekdays=[7], items=[dict(name='Rice', kcal=120)])
        sync = '/api/diary/sync'
        start = self.request('POST', sync, {'start': True})[2]
        op = dict(start, id=key, field='routinePlan', date='2026-03-29', expected=None, value=plan)
        for bad in [dict(op, expected=plan), dict(op, value=None), dict(op, value=dict(plan, weekdays=[]))]:
            self.assertEqual(self.request('POST', sync, bad)[0], 400)
        self.assertEqual(self.request('POST', sync, dict(op, generation='old'))[0], 409)
        for _ in range(2):
            status, _, reply = self.request('POST', sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(reply['data']['routines'], {key: plan})
            self.assertNotIn(op['date'], reply['data']['days'])
        self.assertEqual(self.request('POST', sync, dict(op, value=dict(plan, name='Changed')))[0], 409)
        self.assertEqual(self.request('POST', '/api/routines', dict(id=key, expected=plan, value=None))[0], 200)
        self.assertEqual(self.request('POST', sync, op)[2]['data']['routines'], {})
        other = 'a'*32
        self.assertEqual(self.request('POST', '/api/routines', dict(id=other, expected=None, value=plan))[0], 200)
        self.assertEqual(self.request('POST', sync, dict(op, id=other))[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, other)[1])

    def test_offline_meal_removal_checks_position_uniqueness_and_receipt(self):
        date = "2026-03-29"
        sync = "/api/diary/sync"
        meal = dict(name="Breakfast", notes="original", items=[dict(name="Pear", kcal=70.0)])
        other = dict(name="Lunch", items=[dict(name="Rice")])
        def append(value):
            self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=value))[0], 200)
        def send(op):
            return self.request("POST", sync, op)

        append(meal)
        append(other)
        op = dict(send({"start": True})[2], id="a"*32, date=date, field="mealRemoval",
                  expected=dict(meal, items=[dict(name="Pear", kcal=70)]), value=dict(index=0))
        for value in [None, {}, dict(index=0, meal=None), dict(index=False), dict(index=-1)]:
            self.assertEqual(send(dict(op, value=value))[0], 400)
        for stale in [dict(op, value=dict(index=1)), dict(op, value=dict(index=2)),
                      dict(op, expected=dict(meal, notes="changed"))]:
            self.assertEqual(send(stale)[0], 409)
        append(meal)
        self.assertEqual(send(op)[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        self.assertEqual(self.request("GET", "/api/data")[2]["days"][date]["meals"], [meal, other, meal])
        delete = dict(date=date, kind="meal", expected=meal, index=2)
        self.assertEqual(self.request("POST", "/api/diary/delete", delete)[0], 200)
        status, _, reply = send(op)
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date]["meals"], [other])
        self.assertEqual(send(dict(op, id="b"*32))[0], 409)
        append(meal)
        self.assertEqual(send(dict(op, value=dict(index=1)))[0], 409)
        self.assertEqual(send(op)[2]["data"]["days"][date]["meals"], [other, meal])

    def test_meal_correction_can_keep_only_the_exact_saved_name(self):
        date = "2026-03-29"
        original = dict(name="  Hot\r\nOats " + "A"*120, time="08:30", items=[dict(name="Rice")])
        self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=original))[0], 200)

        def send(body):
            return self.request("POST", "/api/diary/sync", body)

        value = dict(index=0, name=original["name"], keepName=True, time="09:30", keep=[0])
        op = dict(send({"start": True})[2], id="a"*32, date=date, field="mealCorrection",
                  expected=original, value=value)
        for bad in (dict(name="Lunch"), dict(keepName=1), dict(keepName=False), dict(name=None)):
            self.assertEqual(send(dict(op, value=dict(value, **bad)))[0], 400)
        stale = dict(original, name=original["name"].strip())
        self.assertEqual(send(dict(op, expected=stale, value=dict(value, name=stale["name"])))[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        updated = dict(original, time="09:30")
        for _ in range(2):
            status, _, reply = send(op)
            self.assertEqual(status, 200)
            self.assertEqual(reply["data"]["days"][date]["meals"], [updated])
        # A legacy rename still trims and cannot introduce an oversized name.
        rename = dict(op, id="b"*32, expected=updated, value=value.copy())
        value = rename["value"]
        del value["keepName"]
        self.assertEqual(send(rename)[0], 400)
        value["name"] = "  Lunch  "
        self.assertEqual(send(rename)[2]["data"]["days"][date]["meals"][0]["name"], "Lunch")
        self.assertEqual(send(op)[2]["data"]["days"][date]["meals"][0]["name"], "Lunch")

    def test_offline_meal_selection_keeps_original_metadata(self):
        date, key = "2026-03-29", "d"*32
        items = [dict(name="Pear", kcal=70.0, extra={"rating": True}), dict(name="Rice")]
        meal = dict(name="Breakfast", routineId=key, time="08:30", items=items, notes="saved")
        self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=meal))[0], 200)
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        value = dict(index=0, name="Brunch", time="09:30", keep=[0])
        expected = dict(meal, items=[dict(items[0], kcal=70), items[1]])
        op = dict(start, id="c"*32, date=date, field="mealCorrection", value=value, expected=expected)
        for bad in [dict(keep=k) for k in ([], [False], [-1], [2], [1, 0], [1, 1])] + [
                dict(name=" "), dict(time="25:00"), dict(meal=meal)]:
            self.assertEqual(self.request("POST", sync, dict(op, value=dict(value, **bad)))[0], 400)
        stale = dict(op, expected=dict(expected, notes="different"))
        self.assertEqual(self.request("POST", sync, stale)[0], 409)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        for _ in range(2):
            status, _, reply = self.request("POST", sync, op)
            self.assertEqual(status, 200)
            saved, = reply["data"]["days"][date]["meals"]
            self.assertEqual(saved, dict(meal, name="Brunch", time="09:30", items=items[:1]))
            self.assertIs(type(saved["items"][0]["kcal"]), float)

    def test_resize_retained_meal_portions_from_saved_reference(self):
        date = "2026-03-29"
        item = dict(name="Rice", qty="50 g", kcal=70, iron_mg=0.01, fat=0, extra=True,
                    serving={"g": 180}, per100=dict(kcal=140, iron_mg=0.02, fat=0))
        manual = dict(item, override=True)
        meal = dict(name="Lunch", time="12:00", routineId="a"*32, notes="private", items=[manual, item])
        self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=meal))[0], 200)
        path = "/api/diary/sync"
        start = self.request("POST", path, {"start": True})[2]
        value = dict(index=0, name="Lunch", time="12:00", keep=[1], add=[dict(name="Pear")])
        op = dict(start, id="f"*32, date=date, field="mealCorrection", expected=meal)

        def send(resize, **changes):
            return self.request("POST", path, dict(op, value=dict(value, resize=resize), **changes))

        for bad in [None, [], {"0": 100}, {"01": 100}, {"2": 1}, *(
                {"1": n} for n in [True, "75", 50, 0, -1, 0.01, 1.25, 100000.1, None])]:
            self.assertEqual(send(bad)[0], 400)
        for invalid in [manual, dict(item, qty="1 bowl"), dict(item, kcal=0), dict(item, protein=5),
                        dict(item, per100={}), dict(item, per100={"kcal": True}), dict(name="A", qty="50 g")]:
            with self.assertRaises(ValueError):
                server.resized_portion(invalid, 75)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        resized = dict(item, qty="75.5 g", kcal=105.7, iron_mg=0.02*0.755)
        for _ in range(2):
            status, _, reply = send({"1": 75.5})
            self.assertEqual(status, 200)
            self.assertEqual(reply["data"]["days"][date]["meals"],
                             [dict(meal, items=[resized, dict(name="Pear")])])
        self.assertEqual(send({"1": 80})[0], 409)
        self.assertEqual(send({"1": 80}, id="b"*32)[0], 409)

    def test_move_portions_into_saved_meal_and_replace_all(self):
        date = "2026-03-29"
        original = dict(name="Lunch", time="12:00", notes="private", routineId="e"*32,
                        items=[dict(name="Rice", extra=True)])
        self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=original))[0], 200)
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        pear = dict(name="Pear", qty="75 g", fat=0, protein=0.01, per100=dict(fat=0))
        value = dict(index=0, name="Lunch", time="12:00", keep=[0], add=[pear])
        op = dict(start, id="f"*32, date=date, field="mealCorrection", value=value, expected=original)
        for bad in [None, {}, [None], [dict(name=" ")], [dict(pear, extra=True)],
                    [dict(pear, fat=False)], [dict(pear, per100={"secret": 1})], [pear]*100]:
            self.assertEqual(self.request("POST", sync, dict(op, value=dict(value, add=bad)))[0], 400)
        mixed = dict(value, meal=original)
        self.assertEqual(self.request("POST", sync, dict(op, value=mixed))[0], 400)
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        appended = dict(original, items=original["items"]+[pear])
        for _ in range(2):
            status, _, reply = self.request("POST", sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(reply["data"]["days"][date]["meals"], [appended])
        replace = dict(op, id="b"*32, value=dict(value, keep=[], add=[pear]*100))
        self.assertEqual(self.request("POST", sync, replace)[0], 409)
        self.assertEqual(self.request("POST", sync, dict(replace, expected=appended))[0], 200)
        # A late retry must not restore the earlier set of portions.
        self.assertEqual(self.request("POST", sync, op)[2]["data"]["days"][date]["meals"],
                         [dict(original, items=[pear]*100)])

    def test_checked_meal_correction_conflicts_and_replay(self):
        date, key = "2026-03-29", "d"*32
        original = dict(name="Breakfast", routineId=key, time="08:30",
                        items=[dict(name="Pear", kcal=70, override=True)])
        other = dict(name="Lunch", items=[dict(name="Rice", kcal=200)])
        replacement = dict(name="Adjusted", time="08:30", items=[dict(name="Pear", kcal=35)])
        sync = "/api/diary/sync"
        def send(op):
            return self.request("POST", sync, op)

        for meal in [original, other]:
            self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=meal))[0], 200)
        op = dict(send({"start": True})[2], id="a"*32, date=date, field="mealCorrection",
                  expected=original, value=dict(index=0, meal=replacement))
        before = self.request("GET", "/api/data")[2]
        for value in [None, {}, dict(index=False, meal=replacement), dict(index=-1, meal=replacement),
                      dict(index=0, meal=None), dict(index=0, meal=dict(replacement, routineId="e"*32)),
                      dict(index=0, meal=replacement, action="delete")]:
            self.assertEqual(send(dict(op, value=value))[0], 400)
        self.assertEqual(send(dict(op, expected=None))[0], 400)
        different = dict(original, items=[dict(original["items"][0], override=1)])
        for stale in [dict(op, expected=different), dict(op, expected=other),
                      dict(op, value=dict(op["value"], index=2))]:
            status, _, reply = send(stale)
            self.assertEqual((status, reply), (409, {"error": "meal changed"}))
        self.assertIsNone(db.sync_state(self.db_path, op["id"])[1])
        self.assertEqual(self.request("GET", "/api/data")[2], before)

        saved = dict(replacement, routineId=key)
        status, _, reply = send(op)
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date]["meals"], [saved, other])
        self.assertEqual(send(dict(op, expected=saved))[0], 409)
        # A lost response followed by deletion shifts Lunch into slot zero.
        delete = dict(date=date, kind="meal", index=0, expected=saved)
        self.assertEqual(self.request("POST", "/api/diary/delete", delete)[0], 200)
        self.assertEqual(send(dict(op, id="b"*32, expected=saved))[0], 409)
        status, _, retry = send(op)
        self.assertEqual(status, 200)
        self.assertEqual(retry["data"]["days"][date]["meals"], [other])
        self.assertEqual(retry["data"]["recent"], before["recent"])

    def test_meal_edits_preserve_occurrence_and_reject_invalid_positions(self):
        date, key = "2026-03-29", "a"*32
        original = dict(name="Breakfast", routineId=key, items=[dict(name="Pear", kcal=70)])
        other = dict(name="Lunch")
        revised = dict(name="Revised", items=[dict(name="Pear", kcal=35)])

        def post(**fields):
            return self.request("POST", "/api/meals", dict(date=date, **fields))

        self.assertEqual(post(meal=original)[0], 200)
        self.assertEqual(post(meal=other)[0], 200)
        before = self.request("GET", "/api/data")[2]
        for action in ("update", "delete"):
            for index in (-1, 2, False, True, 0.9, None, "-1", "1.5", [], {}):
                with self.subTest(action=action, index=index):
                    self.assertEqual(post(action=action, index=index, meal=revised)[0], 400)
            self.assertEqual(post(action=action, meal=revised)[0], 400)
        for index, replacement in [(0, None), (0, "b"*32), (1, key), (1, "b"*32), (1, None)]:
            self.assertEqual(post(action="update", index=index, meal=dict(revised, routineId=replacement))[0], 400)
        self.assertEqual(self.request("GET", "/api/data")[2], before)

        saved = dict(revised, routineId=key)
        for index, meal in [(0, revised), ("0", saved)]:
            status, _, result = post(action="update", index=index, meal=meal)
            self.assertEqual(status, 200)
            self.assertEqual(result["days"][date]["meals"], [saved, other])
        self.assertEqual(post(meal=original)[2]["days"][date]["meals"], [saved, other])
        self.assertEqual(post(action="delete", index="0")[2]["days"][date]["meals"], [other])
        self.assertEqual(post(meal=original)[2]["days"][date]["meals"], [other, original])

    def test_schedule_creation_checks_matching_copies_even_with_a_fresh_id(self):
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        first, second, other = ("a"*32, "b"*32, "c"*32)
        for medication in (False, True):
            field = "medicationPlans" if medication else "routines"
            path = "/api/medication-plans" if medication else "/api/routines"
            base = dict(name="Sample", time="07:00", weekdays=[7, 1])
            if medication:
                plan = dict(base, dose="2 mg", start="2026-03-29", end=None)
                distinct = dict(plan, dose="2  mg")
            else:
                plan = dict(base, items=[dict(name="Pear", kcal=35.0, override=False)])
                distinct = dict(base, items=[dict(name="Pear", kcal=35, override=0)])
            same = dict(reversed(list(plan.items())), weekdays=[1, 7])
            if not medication:
                same["items"] = [dict(override=False, name="Pear", kcal=35)]
            create = dict(id=first, expected=None, value=plan, timezone="Europe/Vienna", copies=0)

            def post(change, status):
                before = self.request("GET", "/api/data")[2]
                code, _, body = self.request("POST", path, change)
                self.assertEqual(code, status, (field, body.get("error")))
                after = self.request("GET", "/api/data")[2]
                self.assertEqual(after["days"], before["days"])
                if code != 200:
                    self.assertEqual(after, before)
                return body

            for bad in (False, True, None, -1, 0.0, "0", [], {}):
                post(dict(create, copies=bad), 400)
            post(dict(create, copies=1), 409)
            post(create, 200)
            post(dict(create, id=other, value=distinct), 200)
            again = dict(create, id=second, value=same)
            self.assertEqual(post(again, 409), {"error": "schedule count changed"})
            post(dict(again, copies=1, timezone="UTC"), 409)
            post(dict(create, copies=1), 409)  # occupied ID still conflicts
            result = post(dict(again, copies=1), 200)
            self.assertEqual(result[field], {first: plan, second: same, other: distinct})
            for value in (None, distinct):
                post(dict(create, expected=plan, value=value, copies=2), 400)
            # Legacy writes remain supported; neither check rewrites weekdays.
            post(dict(id=second, expected=same, value=None), 200)
            post(dict(again, copies=2), 409)
            post(dict(id=second, expected=None, value=same), 200)

    def test_direct_routine_log_requires_current_schedule_zone_and_empty_date_slot(self):
        key, day = "d"*32, "2026-03-29"
        plan = {"name": "Sunday", "time": "08:15", "weekdays": [7],
                "items": [{"name": "Oats", "kcal": 300, "override": False}]}
        generation = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        log = {"action": "logRoutine", "date": day, "id": key, "expected": plan,
               "timezone": "Europe/Vienna", "generation": generation}
        def check(payload, status):
            before = self.request("GET", "/api/data")[2]
            result, _, body = self.request("POST", "/api/meals", payload)
            self.assertEqual(result, status, body)
            if status != 200:
                self.assertEqual(self.request("GET", "/api/data")[2], before)
            return body
        check(log, 409)
        create = {"id": key, "expected": None, "value": plan}
        self.assertEqual(self.request("POST", "/api/routines", create)[0], 200)
        for field in ("generation", "id", "expected", "timezone", "date"):
            check({k: v for k, v in log.items() if k != field}, 400)
        for extra in ({"meal": plan}, {"expected": None}, {"timezone": None}, {"id": "bad"}):
            check({**log, **extra}, 400)
        for change in ({"name": "Lunch"}, {"time": "09:00"}, {"weekdays": [6, 7]},
                       {"items": [{**plan["items"][0], "override": 0}]}):
            check({**log, "expected": {**plan, **change}}, 409)
        check({**log, "generation": "0"*32 if generation != "0"*32 else "1"*32}, 409)
        check({**log, "timezone": "UTC"}, 409)
        check({**log, "date": "2026-03-30"}, 409)
        saved = check(log, 200)
        meal = {"routineId": key, "source": "routine", "name": "Sunday",
                "time": "08:15", "items": plan["items"]}
        self.assertEqual(saved["days"][day]["meals"], [meal])
        self.assertEqual(saved["recent"][0]["name"], "Oats")
        check(log, 409)
        server.validate_snapshot(saved)

    def test_routine_changes_and_once_per_date_across_clients(self):
        key, date = "d"*32, "2026-03-29"
        routine = {"name": "Sunday", "time": "08:15", "weekdays": [7],
                   "items": [{"name": "Oats", "kcal": 300}, {"name": "Pear", "fiber": 4}]}
        path = "/api/routines"
        create = {"id": key, "expected": None, "value": routine}
        self.assertEqual(self.request("POST", path, create, authenticated=False)[0], 401)
        status, _, first = self.request("POST", path, create)
        self.assertEqual(status, 200)
        self.assertNotIn(date, first["days"])
        self.assertEqual(self.request("POST", path, create)[0], 409)
        meal = {"name": routine["name"], "time": routine["time"], "items": routine["items"],
                "source": "routine", "routineId": key}
        for _ in range(2):
            self.assertEqual(self.request("POST", "/api/meals", {"date": date, "meal": meal})[0], 200)
        change = {**create, "expected": routine, "value": {**routine, "name": "Brunch"}}
        updated = self.request("POST", path, change)[2]
        self.assertEqual(updated["routines"][key]["name"], "Brunch")
        self.assertEqual(self.request("POST", path, {**change, "value": None})[0], 409)
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        for index, day in enumerate([date, "2026-04-05", "2026-04-05"]):
            op = {**start, "id": str(index)*32, "date": day, "field": "meal",
                  "value": {**meal, "name": "Brunch"}, "expected": None}
            status, _, reply = self.request("POST", sync, op)
            self.assertEqual(status, 200)
            self.assertEqual(len(reply["data"]["days"][day]["meals"]), 1)
            self.assertIsNotNone(db.sync_state(self.db_path, op["id"])[1])
        server.validate_snapshot(reply["data"])
        removed = self.request("POST", path, {**change, "expected": change["value"], "value": None})[2]
        self.assertEqual(removed["routines"], {})
        self.assertEqual(removed["days"][date]["meals"], [meal])
        self.assertEqual(removed["days"]["2026-04-05"]["meals"][0]["name"], "Brunch")

    def test_bad_routines_rejected_on_write_and_import(self):
        base = {"name": "Lunch", "time": "12:00", "weekdays": [1], "items": [{"name": "Apple"}]}
        key = "a"*32
        for patch in ({"time": "24:00"}, {"name": " "}, {"weekdays": [True]}, {"weekdays": [1, 1]},
                      {"weekdays": [0]}, {"weekdays": []}, {"items": []}, {"items": [{"kcal": "NaN"}]}):
            bad = {**base, **patch}
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                server.validate_import({"days": {}, "routines": {key: bad}})
            payload = {"expected": None, "value": bad, "id": key}
            self.assertEqual(self.request("POST", "/api/routines", payload)[0], 400)
        self.assertNotIn("routines", self.request("GET", "/api/data")[2])

    def test_vision_generation_checked_before_model_and_never_forwarded(self):
        self.httpd.config = server.RuntimeConfig(self.db_path, self.auth_dir, self.origin, "fixture")
        previous = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        db.write_data(self.db_path, server.default_data(), reset_sync=True)
        current = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        for task in ("plate", "label"):
            photo = {"task": task, "confirmed": True, "language": "en",
                     "model": "fixture", "image": "/9j/AP/Z"}
            with patch.object(vision, "analyze", return_value={}) as analyze:
                for generation, status in ((None, 400), ("bad", 400), (previous, 409)):
                    result = self.request("POST", "/api/vision", dict(photo, generation=generation))
                    self.assertEqual(result[0], status)
                analyze.assert_not_called()
                self.assertEqual(self.request("POST", "/api/vision", dict(photo, generation=current))[0], 200)
                analyze.assert_called_once_with("fixture", photo)

    def test_vision_opt_in_auth_confirmation_and_no_diary_writes(self):
        path = "/api/vision"
        request = {"task": "plate", "confirmed": True, "language": "de",
                   "model": "fixture:1", "image": "/9j/AP/Z"}
        self.assertEqual(self.request("GET", path, authenticated=False)[0], 401)
        self.assertEqual(self.request("GET", path)[2], {"model": None})
        before = self.request("GET", "/api/data")[2]
        with patch.object(vision, "analyze", return_value={"foods": []}) as analyze:
            self.assertEqual(self.request("POST", path, request)[0], 403)
            self.httpd.config = server.RuntimeConfig(self.db_path, self.auth_dir, self.origin, "fixture:1")
            self.assertEqual(self.request("GET", path)[2], {"model": "fixture:1"})
            self.assertEqual(self.request("POST", path, request, authenticated=False)[0], 401)
            token = self.csrf
            self.csrf = "invalid"
            self.assertEqual(self.request("POST", path, request)[0], 403)
            self.csrf = token
            for change in ({"confirmed": False}, {"confirmed": 1}, {"model": "other"},
                           {"image": "not JPEG"}, {"task": "chat"}, {"language": "X"}, {"extra": 1}):
                self.assertEqual(self.request("POST", path, {**request, **change})[0], 400)
            with vision.SLOT:
                self.assertEqual(self.request("POST", path, request)[0], 429)
            analyze.assert_not_called()
            status, headers, body = self.request("POST", path, request)
            self.assertEqual((status, body), (200, {"foods": []}))
            self.assertEqual(headers["Cache-Control"], "no-store")
            analyze.assert_called_once_with("fixture:1", request)
            analyze.side_effect = vision.Unavailable("private error")
            status, _, body = self.request("POST", path, request)
            self.assertEqual(status, 502)
            self.assertNotIn("private", str(body))
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_label_macro_limit_accepts_decimal_equality_in_any_order(self):
        for protein, carbs, fat in [(24.6, 39.7, 37.7), (24.6, 37.7, 39.7), (0.4, 69.4, 32.2)]:
            label = dict(basis="100g", protein=protein, carbs=carbs, fat=fat, kcal=600)
            self.assertEqual(vision.result("label", label)["label"]["fat"], fat)
            with self.assertRaises(ValueError):
                vision.result("label", dict(label, protein=protein + 0.000001))

    def test_label_extras_preserve_printed_units_and_missing_values(self):
        label = dict(basis="100g", protein=12, fat=8, carbs=22, kcal=208,
                     salt_g=1.25, sodium_mg=None, sat_fat=3, fiber=None, sugars=0)
        self.assertEqual(vision.result("label", label)["label"], {k: v for k, v in label.items() if k != "basis"})
        self.assertIsNone(vision.result("label", dict(label, basis="unknown"))["label"])
        sodium = dict(label, salt_g=None, sodium_mg=500)
        self.assertEqual(vision.result("label", sodium)["label"]["sodium_mg"], 500)
        for invalid in [dict(salt_g=101), dict(fiber=True), dict(sugars=-1), dict(sat_fat="3"),
                        dict(sodium_mg=100001), dict(sodium_mg=float("inf")), dict(salt_mg=110)]:
            with self.assertRaises(ValueError):
                vision.result("label", {**label, **invalid})
        self.assertEqual(set(vision.LABEL["required"]), set(label))
        self.assertEqual(set(vision.LABEL["properties"]), set(label))

    def test_unknown_label_basis_validates_readings_before_discarding_them(self):
        empty = dict.fromkeys((*vision.MACROS, *vision.LABEL_EXTRA))
        for basis in ("100g", "unknown"):
            label = dict(empty, basis=basis)
            self.assertEqual(vision.result("label", label), {"label": None})
            for key in empty:
                for bad in (True, "0", [], {}, -1, vision.label_limit(key) + 1):
                    with self.subTest(basis=basis, field=key, bad=bad), self.assertRaises(ValueError):
                        vision.result("label", {**label, key: bad})
            with self.assertRaises(ValueError):
                vision.result("label", dict(label, protein=24.6, carbs=39.7, fat=37.71))
        for value in (0, 37.7):
            valid = dict(empty, basis="unknown", protein=24.6, carbs=39.7, fat=value)
            self.assertEqual(vision.result("label", valid), {"label": None})

    def test_vision_retry_does_not_wait_for_failed_response_cleanup(self):
        self.httpd.config = server.RuntimeConfig(self.db_path, self.auth_dir, self.origin, "fixture")
        payload = dict(model="fixture", image="/9j/AP/Z", confirmed=True, language="en", task="plate")
        finish = threading.Event()
        original = server.FuelHandler._error

        def delayed_cleanup(handler, status, message):
            original(handler, status, message)
            if status == 502:
                # The client already has the complete error and can try again.
                finish.wait(10)

        with patch.object(server.FuelHandler, "_error", delayed_cleanup), \
                patch.object(vision, "analyze", side_effect=[vision.Unavailable(), {"foods": []}]) as analyze:
            try:
                self.assertEqual(self.request("POST", "/api/vision", payload)[0], 502)
                self.assertEqual(analyze.call_count, 1)
                status, _, reply = self.request("POST", "/api/vision", payload)
                self.assertEqual((status, reply), (200, {"foods": []}))
                self.assertEqual(analyze.call_count, 2)
            finally:
                finish.set()

    def test_vision_wire_is_one_shot_private_and_does_not_lock_the_diary(self):
        self.httpd.config = server.RuntimeConfig(self.db_path, self.auth_dir, self.origin, "fixture:1")
        note = "fixture-diary-note-not-for-analysis"
        self.assertEqual(self.request("POST", "/api/data", {"day": "2026-03-26", "set": {"note": note}})[0], 200)
        _, headers, before = self.request("GET", "/api/data")
        self.assertEqual(before["days"]["2026-03-26"]["note"], note)
        photo = dict(model="fixture:1", confirmed=True, language="de", image="/9j/AP/Z",
                     generation=headers["X-Fuel-Generation"])
        plate = {"foods": [{"name": "Reis gekocht", "grams": 165}]}
        label = dict(kcal=208, protein=12, carbs=22, fat=8, salt_g=1.25, sugars=0, fiber=None)

        # Exercise the actual HTTP serializer and decoder over a private socket
        # pair. Never bind a model port or contact an installed service.
        with ThreadPoolExecutor(max_workers=2) as pool, patch.object(vision, "http") as transport:
            transport.client.HTTPException = http.client.HTTPException
            for task, result in [("plate", plate), ("label", dict(label, basis="100g"))]:
                payload = dict(photo, task=task)
                client, peer = socket.socketpair()
                with self.subTest(task=task), client, peer, peer.makefile("rb") as stream:
                    peer.settimeout(5)
                    conn = http.client.HTTPConnection("127.0.0.1", 11434)
                    conn.sock = client
                    conn.auto_open = False
                    connect = transport.client.HTTPConnection
                    connect.reset_mock()
                    connect.side_effect = [conn]
                    pending = pool.submit(self.request, "POST", "/api/vision", payload)
                    self.assertEqual(stream.readline(), b"POST /api/generate HTTP/1.1\r\n")
                    sent = http.client.parse_headers(stream)
                    body = fuel_json.decode(stream.read(int(sent["Content-Length"])))
                    # Check before other comparisons; never echo credential values on failure.
                    wire = str(sent) + json.dumps(body)
                    for private in (self.cookie.split("=", 1)[1], self.csrf, photo["generation"], note):
                        self.assertFalse(private in wire, "unexpected private data in model request")
                    self.assertCountEqual([key.lower() for key in sent],
                                          ["host", "content-type", "content-length", "accept-encoding"])
                    self.assertEqual(sent["Host"], "127.0.0.1:11434")
                    self.assertEqual(sent["Content-Type"], "application/json")
                    self.assertEqual(set(body), {"model", "stream", "images", "prompt", "system", "format", "options"})
                    self.assertEqual(body["model"], photo["model"])
                    self.assertEqual(body["images"], [photo["image"]])
                    self.assertIs(body["stream"], False)
                    self.assertEqual(body["format"], vision.FOODS if task == "plate" else vision.LABEL)
                    self.assertIn("German" if task == "plate" else "per 100 g", body["prompt"])
                    # Keep the first response pending through both requests.
                    read = pool.submit(self.request, "GET", "/api/data")
                    self.assertEqual(read.result(timeout=5)[2], before)
                    busy = pool.submit(self.request, "POST", "/api/vision", payload)
                    self.assertEqual(busy.result(timeout=5)[0], 429)
                    raw = json.dumps(dict(model=body["model"], done=True, response=json.dumps(result))).encode()
                    peer.sendall(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n" +
                                 f"{len(raw):x}\r\n".encode() + raw + b"\r\n0\r\n\r\n")
                    status, headers, reply = pending.result(timeout=5)
                    self.assertEqual(status, 200)
                    self.assertEqual(headers["Cache-Control"], "no-store")
                    self.assertEqual(reply, plate if task == "plate" else {"label": label})
                    connect.assert_called_once_with("127.0.0.1", 11434, timeout=60)
                    self.assertEqual(stream.read(), b"")
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_vision_ambiguous_outputs_never_become_suggestions(self):
        self.httpd.config = server.RuntimeConfig(self.db_path, self.auth_dir, self.origin, "fixture")
        before = self.request("GET", "/api/data")[2]
        payload = dict(model="fixture", image="/9j/AP/Z", confirmed=True, language="de")
        label = '{"basis":"100g","kcal":52,"protein":3,"carbs":6,"fat":2,"fiber":null,"sugars":0.0}'
        plate = '{"foods":[{"name":"Rice","grams":80}]}'
        unclear = label.replace('"100g"', '"unknown"')

        def envelope(text, **extra):
            return json.dumps(dict(model="fixture", done=True, response=text, **extra)).encode()

        invalid = [
            ("label", envelope(unclear.replace('"kcal":52', '"kcal":"private"'))),
            ("label", envelope(unclear.replace('"fiber":null', '"fiber":false'))),
            ("label", envelope(unclear.replace('"fat":2', '"fat":99'))),
            ("label", envelope(label.replace('"basis":', '"basis":"unknown","basis":'))),
            ("label", envelope(label.replace('"kcal":', '"kcal":520,"kcal":'))),
            ("label", envelope(label.replace("0.0", "1e-500"))),
            ("label", envelope(label.replace("0.0", "1e500"))),
            ("label", envelope(label.replace("0.0", "NaN"))),
            ("plate", envelope(plate.replace('"grams":', '"grams":800,"\\u0067rams":'))),
            ("plate", envelope(plate, done_reason="length")),
            ("plate", envelope(plate, metadata={"ignored": ["\ud800"]})),
            ("plate", envelope(plate, done_reason="cancelled")),
            ("plate", envelope(plate, error="private diagnostic")),
            ("plate", b'{"done":false,' + envelope(plate)[1:]),
            ("plate", b'{"response":"private",' + envelope(plate)[1:]),
        ]
        # Replace only the model connection, not the authenticated test client.
        with patch.object(vision, "http") as transport:
            transport.client.HTTPException = http.client.HTTPException
            conn = transport.client.HTTPConnection.return_value
            response = conn.getresponse.return_value
            response.status = 200
            response.headers = http.client.HTTPMessage()
            for task, raw in invalid:
                with self.subTest(task=task, raw=raw):
                    response.read.return_value = raw
                    status, headers, body = self.request("POST", "/api/vision", dict(payload, task=task))
                    self.assertEqual((status, body), (502, {"error": "photo analysis unavailable"}))
                    self.assertEqual(headers["Cache-Control"], "no-store")
            controls = [("plate", plate), ("label", label), ("label", unclear)]
            for task, text in controls:
                response.read.return_value = envelope(text, done_reason="stop")
                status, _, body = self.request("POST", "/api/vision", dict(payload, task=task))
                self.assertEqual(status, 200)
                expected = {"label": None} if text == unclear else vision.result(task, json.loads(text))
                self.assertEqual(body, expected)
            self.assertEqual(conn.request.call_count, len(invalid)+len(controls))
            self.assertEqual(conn.close.call_count, len(invalid)+len(controls))
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_vision_requires_the_confirmed_model_in_the_reply(self):
        before = self.request("GET", "/api/data")[2]
        plate = {"foods": [{"name": "Rice", "grams": 80}]}
        label = dict(basis="100g", kcal=208, protein=12, carbs=22, fat=8)
        with patch.object(vision, "http") as transport:
            transport.client.HTTPException = http.client.HTTPException
            conn = transport.client.HTTPConnection.return_value
            response = conn.getresponse.return_value
            response.status = 200
            response.headers = http.client.HTTPMessage()
            for model in ("fixture", "fixture:1"):
                self.httpd.config = server.RuntimeConfig(self.db_path, self.auth_dir, self.origin, model)
                wrong = ("private", model.upper(), model + " ", None, True, 1, [model], {"name": model},
                         "fixture:latest", "fixture:10", "fixture" if ":" in model else "fixture:1")
                for task, result in (("plate", plate), ("label", label), ("label", dict(label, basis="unknown"))):
                    payload = dict(model=model, task=task, image="/9j/AP/Z", confirmed=True, language="en")
                    for echo in [{}, *({"model": value} for value in wrong), {"model": model}]:
                        with self.subTest(model=model, task=task, basis=result.get("basis"), echo=echo):
                            conn.reset_mock()
                            reply = dict(done=True, response=json.dumps(result), **echo)
                            response.read.return_value = json.dumps(reply).encode()
                            status, headers, body = self.request("POST", "/api/vision", payload)
                            if echo.get("model") == model:
                                self.assertEqual((status, body), (200, vision.result(task, result)))
                            else:
                                self.assertEqual((status, body), (502, {"error": "photo analysis unavailable"}))
                            self.assertEqual(headers["Cache-Control"], "no-store")
                            conn.request.assert_called_once()
                            conn.close.assert_called_once()
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_vision_requires_complete_http_response_even_for_valid_json(self):
        payload = dict(task="plate", image="example", language="en")
        raw = json.dumps(dict(model="fixture", done=True, response='{"foods":[]}')).encode()
        length = f"Content-Length: {len(raw)}\r\n"
        chunked = "Transfer-Encoding: chunked\r\n"
        chunk = f"{len(raw):x}\r\n".encode() + raw + b"\r\n"
        with patch("vision.http.client.HTTPConnection") as connection:
            conn = connection.return_value
            def analyze(headers, body):
                wire = b"HTTP/1.1 200 OK\r\n" + headers.encode() + b"\r\n" + body
                sock = Mock()
                sock.makefile.return_value = io.BytesIO(wire)
                with http.client.HTTPResponse(sock) as response:
                    response.begin()
                    conn.getresponse.return_value = response
                    return vision.analyze("fixture", payload)

            for headers, body in [(f"Content-Length: {len(raw)+1}\r\n", raw),
                                  (length + length, raw), ("Content-Length: invalid\r\n", raw),
                                  (chunked, chunk), (chunked + length, chunk + b"0\r\n\r\n"),
                                  ("Transfer-Encoding: unsupported\r\n", raw)]:
                with self.subTest(headers=headers), self.assertRaises(vision.Unavailable):
                    analyze(headers, body)
            for headers, body in [(length, raw), ("", raw), (chunked, chunk + b"0\r\n\r\n")]:
                self.assertEqual(analyze(headers, body), {"foods": []})
            limit = vision.MAX_RESPONSE
            self.assertEqual(analyze(f"Content-Length: {limit}\r\n", raw.ljust(limit)), {"foods": []})
            with self.assertRaises(vision.Unavailable):
                analyze(f"Content-Length: {limit+1}\r\n", raw.ljust(limit+1))

    def test_vision_response_constraints_and_local_transport(self):
        for invalid in ("m:cloud", "name-cloud", "https://example.test", "", "a/b"):
            with self.assertRaises(ValueError):
                vision.check_model(invalid)
        label = dict(basis="100g", protein=4.2, fat=None, carbs=11, kcal=90)
        self.assertIsNone(vision.result("label", dict(label, basis="unknown"))["label"])
        self.assertIsNone(vision.result("label", label)["label"]["fat"])
        for change in ({"fat": -1}, {"fat": 95}, {"protein": False}, {"kcal": float("nan")},
                       {"basis": "100ml"}, {"kcal": 3900}, {"carbs": "11,5"}):
            with self.assertRaises(ValueError):
                vision.result("label", {**label, **change})
        for bad in ({"name": "Cake", "grams": 0}, {"name": "a\nb", "grams": 10},
                    {"name": "bread", "grams": True}, {"name": "apple", "grams": 1, "url": ""}):
            with self.assertRaises(ValueError):
                vision.result("plate", {"foods": [bad]})
        with patch("vision.http.client.HTTPConnection") as connection:
            conn = connection.return_value
            response = conn.getresponse.return_value
            response.status = 200
            response.headers = http.client.HTTPMessage()
            response.read.return_value = json.dumps(dict(model="fixture", done=True, response=json.dumps(label))).encode()
            payload = dict(task="label", image="example", language="de")
            self.assertEqual(vision.analyze("fixture", payload)["label"]["protein"], 4.2)
            connection.assert_called_once_with("127.0.0.1", 11434, timeout=60)
            method, path, raw, headers = conn.request.call_args.args
            self.assertEqual((method, path), ("POST", "/api/generate"))
            self.assertEqual(headers, {"Content-Type": "application/json"})
            self.assertEqual(json.loads(raw)["images"], ["example"])
            for status, data in ((302, b""), (200, b"{}"), (200, b"x"*64001)):
                response.status, response.read.return_value = status, data
                with self.assertRaises(vision.Unavailable):
                    vision.analyze("fixture", payload)
            self.assertEqual(conn.request.call_count, 4)
            self.assertEqual(conn.close.call_count, 4)

    def test_check_in_gate_compare_and_sync(self):
        path, date = "/api/diary/wellbeing", "2026-03-29"
        value = {"energy": 0, "fatigue": 10, "exertion": None, "pem": "unsure"}
        create = {"date": date, "value": value, "expected": None}
        self.assertEqual(self.request("POST", path, create, authenticated=False)[0], 401)
        self.assertEqual(self.request("POST", path, create)[0], 403)
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        self.assertEqual(self.request("POST", path, create)[0], 200)
        self.request("POST", "/api/data", {"day": date, "set": {"symptoms": {"fatigue": False}}})
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        edit = {**create, **start, "id": "d"*32, "field": "wellbeing",
                "expected": value, "value": {**value, "pem": "no"}}
        for _ in range(2):
            status, _, reply = self.request("POST", sync, edit)
            self.assertEqual(status, 200)
            server.validate_snapshot(reply["data"])
            day = reply["data"]["days"][date]
            self.assertEqual(day["wellbeing"], edit["value"])
            self.assertEqual(day["symptoms"], {"fatigue": False})
        status, _, conflict = self.request("POST", sync, {**edit, "id": "e"*32})
        self.assertEqual(status, 409)
        self.assertEqual(conflict["current"], edit["value"])
        delete = {"date": date, "expected": value, "value": None}
        self.assertEqual(self.request("POST", path, delete)[0], 409)
        reply = self.request("POST", path, {**delete, "expected": edit["value"]})[2]
        self.assertNotIn("wellbeing", reply["data"]["days"][date])
        self.assertIn("symptoms", reply["data"]["days"][date])

    def test_check_in_rejects_bad_snapshot_and_edit_values(self):
        valid = {"energy": 1, "fatigue": None, "exertion": None, "pem": None}
        for bad in [None, [], {}, dict.fromkeys(valid), {**valid, "extra": 1},
                    {**valid, "energy": True}, {**valid, "fatigue": 1.5},
                    {**valid, "energy": -1}, {**valid, "exertion": 11},
                    {**valid, "pem": True}, {**valid, "pem": "maybe"}]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                server.validate_import({"days": {"2026-01-01": {"wellbeing": bad}}})

    def test_attack_profile_gate_independent_edits_and_snapshot(self):
        path, date = "/api/diary/attack", "2026-03-28"
        entry = {"start": "22:30", "end": None, "timezone": "Europe/Vienna", "pain": None,
                 "aura": None, "triggers": "", "medication": ""}
        create = {"date": date, "expected": None, "value": {"key": "a"*32, "entry": entry}}
        self.assertEqual(self.request("POST", path, create, authenticated=False)[0], 401)
        self.assertEqual(self.request("POST", path, create)[0], 403)
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.assertEqual(self.request("POST", "/api/profile", profile)[0], 200)
        self.assertEqual(self.request("POST", path, create)[0], 200)
        self.assertEqual(self.request("POST", path, create)[0], 409)
        other = {**entry, "start": "10:00", "end": date+"T11:00", "pain": 0, "aura": False}
        self.assertEqual(self.request("POST", path, {**create, "value": {"key": "b"*32, "entry": other}})[0], 200)
        self.request("POST", "/api/data", {"day": date, "set": {"water": 250, "symptoms": {"pain": 4}}})
        closed = {**entry, "end": "2026-03-29T04:30", "pain": 8, "aura": True, "medication": "Example"}
        edit = {"date": date, "expected": entry, "value": {"key": "a"*32, "entry": closed}}
        sync = "/api/diary/sync"
        start = self.request("POST", sync, {"start": True})[2]
        operation = {**edit, **start, "id": "c"*32, "field": "attack"}
        for _ in range(2):
            status, _, reply = self.request("POST", sync, operation)
            self.assertEqual(status, 200)
            day = reply["data"]["days"][date]
            self.assertEqual(day["attacks"], {"a"*32: closed, "b"*32: other})
            self.assertEqual(day["water"], 250)
            self.assertEqual(day["symptoms"], {"pain": 4})
        status, _, conflict = self.request("POST", sync, {**operation, "id": "d"*32})
        self.assertEqual(status, 409)
        self.assertEqual(conflict, {"error": "changed", "current": closed})
        delete = {**edit, "value": {"key": "a"*32, "entry": None}}
        self.assertEqual(self.request("POST", path, delete)[0], 409)
        self.assertEqual(self.request("POST", "/api/profile", {**profile, "chronic_illness": False})[0], 200)
        delete["expected"] = closed
        self.assertEqual(self.request("POST", path, delete)[0], 403)
        snapshot = backups.create(self.db_path, server.validate_snapshot)
        self.assertEqual(backups.read(snapshot, server.validate_snapshot, snapshot=True)["days"][date], day)
        self.request("POST", "/api/profile", profile)
        result = self.request("POST", path, delete)[2]["data"]
        self.assertEqual(result["days"][date]["attacks"], {"b"*32: other})
        self.assertEqual(result["days"][date]["symptoms"], {"pain": 4})

    def test_attack_validation_for_import_and_server_writes(self):
        date = "2026-03-29"
        profile = {"age": 31, "sex": "other", "height_cm": 175, "activity": 1.55,
                   "goal": "maintain", "weight_kg": 70, "chronic_illness": True}
        self.request("POST", "/api/profile", profile)
        before = db.read_data(self.db_path)
        original = {"start": "01:45", "end": None, "timezone": "Europe/Vienna", "pain": 2,
                    "aura": None, "triggers": "", "medication": ""}
        for changes in [{"pain": True}, {"pain": 11}, {"pain": 3.5}, {"aura": 0}, {"start": "24:00"},
                        {"start": "02:30"}, {"end": date+"T24:00"}, {"end": date+"T02:30"}, {"end": date+"T01:40"},
                        {"end": "2026-02-31T12:00"}, {"timezone": "Missing/Place"}, {"triggers": "x"*1001},
                        {"medication": []}, {"extra": "field"}]:
            bad = {**original, **changes}
            with self.subTest(fields=changes.keys(), start=bad["start"], end=bad["end"]):
                with self.assertRaises(ValueError):
                    server.validate_import({"days": {date: {"attacks": {"1"*32: bad}}}})
                payload = {"date": date, "expected": None, "value": {"key": "1"*32, "entry": bad}}
                self.assertEqual(self.request("POST", "/api/diary/attack", payload)[0], 400)
        self.assertEqual(db.read_data(self.db_path), before)
        overnight = dict(original, start="23:59", end="2026-03-30T00:00")
        payload = {"date": date, "expected": None, "value": {"key": "1"*32, "entry": overnight}}
        self.assertEqual(self.request("POST", "/api/diary/attack", payload)[0], 200)
        saved = db.read_data(self.db_path)
        self.assertEqual(saved["days"][date]["attacks"]["1"*32], overnight)
        server.validate_snapshot(saved)

    def test_authenticated_diary_header_tracks_database_not_individual_edits(self):
        header = "X-Fuel-Generation"
        self.assertNotIn(header, self.request("GET", "/api/data", authenticated=False)[1])
        status, headers, data = self.request("GET", "/api/data")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("generation", data)
        original = headers[header]
        self.assertRegex(original, "^[0-9a-f]{32}$")
        self.request("POST", "/api/data", {"day": "2026-03-29", "set": {"water": 100}})
        self.assertEqual(self.request("GET", "/api/data")[1][header], original)
        with server.DATA_LOCK:
            db.write_data(self.db_path, data, reset_sync=True)
        replacement = self.request("GET", "/api/data")[1][header]
        self.assertNotEqual(original, replacement)
        self.assertEqual(self.request("POST", "/api/diary/sync", {"start": True})[2],
                         {"generation": replacement})

    def test_water_correction_requires_saved_total_and_replay_preserves_later_glasses(self):
        path, date = "/api/diary/sync", "2026-03-11"
        start = self.request("POST", path, {"start": True})[2]
        op = dict(start, id="a"*32, date=date, field="waterTotal", value=0, expected=500.5)
        def send(**changes):
            return self.request("POST", path, {**op, **changes})[0]
        self.assertEqual(send(), 409)
        self.assertEqual(send(expected=0, value=50), 409)
        self.request("POST", "/api/data", {"day": date, "set": {"water": 500.5, "note": "keep"}})
        before = self.request("GET", "/api/data")[2]
        for value in [False, None, -1, 0.5, 100001, "500"]:
            self.assertEqual(send(value=value), 400)
        for old in [True, None, "500.5", -1]:
            self.assertEqual(send(expected=old), 400)
        self.assertEqual(send(expected=500), 409)
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        self.assertEqual(send(), 200)
        self.assertEqual(self.request("GET", "/api/data")[2]["days"][date]["water"], 0)
        self.assertEqual(send(id="b"*32, expected=0, value=0), 400)
        self.assertEqual(send(id="b"*32, expected=0, value=300), 200)
        self.request("POST", "/api/diary/water", {"date": date, "delta": 250})
        self.assertEqual(send(), 200)
        self.assertEqual(send(value=200), 409)
        self.assertEqual(self.request("GET", "/api/data")[2]["days"][date],
                         {"note": "keep", "water": 550, "meals": []})

    def test_profile_settings_and_personal_food_guard_restored_diary(self):
        old = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        db.write_data(self.db_path, server.default_data(), reset_sync=True)
        _, headers, before = self.request("GET", "/api/data")
        fresh = headers["X-Fuel-Generation"]
        self.assertNotEqual(old, fresh)
        profile = dict(age=35, sex="other", height_cm=170, activity=1.55,
                       goal="maintain", weight_kg=72, chronic_illness=True)
        food = dict(foodId="custom:test", name="Bowl", code="", brand="", serving={"g": 250},
                    per100=dict(kcal=300, protein=15, fat=6, carbs=40))
        revised = dict(food, name="Morning bowl")
        for path, body in [
                ("/api/profile", profile),
                ("/api/settings", dict(timezone="UTC", language="de", theme="light")),
                ("/api/my-foods", dict(foodId=food["foodId"], expected=None, food=food)),
                ("/api/my-foods", dict(foodId=food["foodId"], expected=food, food=revised)),
                ("/api/my-foods", dict(foodId=food["foodId"], expected=revised, food=None))]:
            with self.subTest(path=path):
                for generation, status in [(None, 400), (old, 409)]:
                    reply = self.request("POST", path, dict(body, generation=generation))
                    self.assertEqual(reply[0], status)
                    if status == 409:
                        self.assertEqual(reply[2], {"error": "diary changed"})
                    self.assertEqual(self.request("GET", "/api/data")[2], before)
                self.assertEqual(self.request("POST", path, dict(body, generation=fresh))[0], 200)
                before = self.request("GET", "/api/data")[2]
                self.assertNotIn("generation", before["settings"])
                self.assertNotIn("generation", before["profile"])
                if path == "/api/my-foods":
                    self.assertEqual(before["myFoods"], [body["food"]] if body["food"] else [])
        self.assertEqual(before["settings"]["timezone"], "UTC")
        self.assertEqual(before["profile"]["age"], 35)
        server.validate_snapshot(before)

    def test_daily_changes_check_destination_before_mutating_matching_records(self):
        date = "2026-03-11"
        meal = {"name": "Pear", "items": [{"name": "Pear", "kcal": 50}]}
        data = server.default_data()
        data["days"][date] = dict(meals=[meal], water=100, weight=70, note="Original")
        old = self.request("GET", "/api/data")[1]["X-Fuel-Generation"]
        db.write_data(self.db_path, data, reset_sync=True)
        _, headers, before = self.request("GET", "/api/data")
        fresh = headers["X-Fuel-Generation"]
        self.assertNotEqual(old, fresh)
        for path, body in [
                ("/api/data", dict(day=date, set=dict(note="New", symptoms=dict(pain=0), weight=71.25))),
                ("/api/data", dict(targets=dict(kcal=2300), favorites=[meal])),
                ("/api/diary/water", dict(date=date, delta=250)),
                ("/api/diary/delete", dict(date=date, kind="meal", expected=meal, index=0)),
                ("/api/diary/delete", dict(date=date, kind="weight", expected=71.25))]:
            with self.subTest(path=path, kind=body.get("kind")):
                for generation, status in [(None, 400), (old, 409)]:
                    reply = self.request("POST", path, dict(body, generation=generation))
                    self.assertEqual(reply[0], status)
                    if status == 409:
                        self.assertEqual(reply[2], {"error": "diary changed"})
                    self.assertEqual(self.request("GET", "/api/data")[2], before)
                self.assertEqual(self.request("POST", path, dict(body, generation=fresh))[0], 200)
                before = self.request("GET", "/api/data")[2]
        self.assertEqual(before["days"][date], dict(meals=[], water=350, note="New", symptoms=dict(pain=0)))
        self.assertEqual(before["favorites"], [meal])

    def test_weight_edit_checks_original_before_recalculating_targets(self):
        date, path = "2026-03-29", "/api/data"
        generation = self.request("GET", path)[1]["X-Fuel-Generation"]

        def save(expected, value, **extra):
            payload = dict(generation=generation, weightEdit=dict(date=date, expected=expected, value=value))
            return self.request("POST", path, {**payload, **extra})

        self.assertEqual(save(None, 71.275)[0], 200)
        before = self.request("GET", path)[2]
        for stale in (None, 71.27500000000002, 71.3, "71.275"):
            status, _, reply = save(stale, 72)
            self.assertEqual((status, reply), (409, {"error": "weight changed"}))
        for bad in (None, "", 0, -1, True, "72", []):
            self.assertEqual(save(71.275, bad)[0], 400)
        self.assertEqual(save(71.275, 72, generation="bad")[0], 400)
        self.assertEqual(save(71.275, 72, noteEdit={})[0], 400)
        self.assertEqual(self.request("GET", path)[2], before)
        self.assertEqual(save(71.275, 73.25)[2]["days"][date]["weight"], 73.25)
        self.assertEqual(save(71.275, 71.275)[0], 409)

    def test_weight_log_checks_reviewed_goals_on_direct_and_first_queued_write(self):
        date, later = "2026-03-29", "2026-03-30"
        data = server.default_data()
        data["profile"] = server.validate_profile(dict(age=31, goal="maintain", sex="other",
                                                        height_cm=175, activity=1.55))
        data["days"] = {date: dict(meals=[], weight=71.275), later: dict(meals=[], weight=80)}
        targets = dict(kcal=2100.125, protein=100, carbs=190, fat=1)
        data["targets"].update(targets)
        db.write_data(self.db_path, data)
        generation, _ = db.sync_state(self.db_path)
        edit = dict(date=date, expected=71.275, value=72.375, expectedTargets=targets)
        queued = dict(generation=generation, id="a"*32, field="weight", **edit)
        path, sync = "/api/data", "/api/diary/sync"

        def direct(change):
            return self.request("POST", path, dict(generation=generation, weightEdit=change))

        for invalid in [None, [], {}, dict(targets, water=2500), dict(kcal=2100, protein=100, carbs=190)]:
            self.assertEqual(direct(dict(edit, expectedTargets=invalid))[0], 400)
            self.assertEqual(self.request("POST", sync, dict(queued, expectedTargets=invalid))[0], 400)
        note = dict(edit, expected=None, value="note")
        self.assertEqual(self.request("POST", path, {"noteEdit": note})[0], 400)
        self.assertEqual(self.request("POST", sync, dict(queued, field="note", **note))[0], 400)
        for stale in [dict(targets, **{k: targets[k]+0.001}) for k in targets] + [dict(targets, fat=True)]:
            status, _, reply = direct(dict(edit, expectedTargets=stale))
            self.assertEqual((status, reply), (409, {"error": "targets changed"}))
            status, _, reply = self.request("POST", sync, dict(queued, expectedTargets=stale))
            self.assertEqual((status, reply), (409, {"error": "targets changed", "currentTargets": targets}))
        self.assertEqual(self.request("GET", path)[2], data)
        self.assertEqual(db.sync_state(self.db_path, queued["id"]), (generation, None))

        current = self.request("POST", path, {"targets": dict(water=2600, iron_mg=12, weightGoal=66)})[2]
        expected = server.calculate_targets(data["profile"], 80, current["targets"])
        saved = self.request("POST", sync, queued)[2]
        self.assertEqual(saved["data"]["targets"], expected)
        self.assertEqual(saved["data"]["days"][date]["weight"], 72.375)
        # A replay acknowledges the original write, not a second recalculation.
        current = self.request("POST", path, {"targets": dict(targets, kcal=2111)})[2]
        self.assertEqual(self.request("POST", sync, queued)[2], {"id": queued["id"], "data": current})
        amended = dict(queued, expectedTargets=dict(targets, kcal=2111))
        self.assertEqual(self.request("POST", sync, amended)[2], {"error": "operation unavailable"})
        self.assertEqual(direct(dict(edit, expectedTargets=amended["expectedTargets"]))[2],
                         {"error": "weight changed"})
        status, _, saved = direct(dict(edit, expected=72.375, value=70, expectedTargets=amended["expectedTargets"]))
        self.assertEqual(status, 200)
        self.assertEqual(saved["targets"], expected)
        self.assertEqual(saved["days"][date]["weight"], 70)

    def test_checked_note_edits_compare_exact_text_including_on_clear(self):
        path, date = "/api/data", "2026-03-29"
        original = "\nÄpfel\r\n "
        self.request("POST", path, {"day": date, "set": {"note": original, "water": 500}})
        _, headers, before = self.request("GET", path)

        def save(expected, value, **extra):
            payload = {"generation": headers["X-Fuel-Generation"],
                       "noteEdit": {"date": date, "expected": expected, "value": value}}
            return self.request("POST", path, {**payload, **extra})

        for stale in (None, "", original.strip(), original.replace("\r", "")):
            for value in (None, "new"):
                status, _, reply = save(stale, value)
                self.assertEqual((status, reply), (409, {"error": "note changed"}))
        for bad in (True, 1, [], "a" * 20001):
            self.assertEqual(save(original, bad)[0], 400)
        self.assertEqual(save(original, None, targets={})[0], 400)
        self.assertEqual(save(original, None, generation="bad")[0], 400)
        self.assertEqual(self.request("GET", path)[2], before)
        self.assertEqual(save(original, "new")[0], 200)
        self.assertEqual(save(original, None)[0], 409)
        cleared = save("new", None)[2]["days"][date]
        self.assertNotIn("note", cleared)
        self.assertEqual(cleared["water"], 500)
        self.assertEqual(save(None, original)[2]["days"][date]["note"], original)

    def test_checked_symptom_card_compares_all_answers_before_save(self):
        date, path = "2026-03-29", "/api/data"
        data = server.default_data()
        data["profile"]["chronic_illness"] = True
        db.write_data(self.db_path, data)
        generation = self.request("GET", path)[1]["X-Fuel-Generation"]

        def save(expected, value, **extra):
            payload = dict(generation=generation, symptomEdit=dict(date=date, expected=expected, value=value))
            return self.request("POST", path, {**payload, **extra})

        first = {"pain": 0, "nausea": False}
        self.assertEqual(save(None, first)[0], 200)
        before = self.request("GET", path)[2]
        for stale in (None, {}, {"pain": 0}, {"pain": False, "nausea": False},
                      {"pain": 0, "nausea": 0}, {"pain": 0, "nausea": True}):
            status, _, reply = save(stale, {"fatigue": True})
            self.assertEqual((status, reply), (409, {"error": "symptoms changed"}))
        for bad in (None, {}, {"pain": None}, {"pain": 11}, {"nausea": 1}, {"unknown": True}):
            self.assertEqual(save(first, bad)[0], 400)
        self.assertEqual(save(first, first, targets={"kcal": 2200})[0], 400)
        self.assertEqual(save(first, first, generation="bad")[0], 400)
        self.assertEqual(self.request("GET", path)[2], before)
        updated = {**first, "fatigue": True}
        saved = save({"nausea": False, "pain": 0.0}, updated)[2]
        self.assertEqual(saved["days"][date]["symptoms"], updated)
        saved["profile"]["chronic_illness"] = False
        db.write_data(self.db_path, saved)
        self.assertEqual(save(updated, first)[0], 403)
        self.assertEqual(self.request("GET", path)[2], saved)

    def test_checked_favorite_changes_preserve_concurrent_edits_and_metadata(self):
        path = "/api/data"
        generation = self.request("GET", path)[1]["X-Fuel-Generation"]
        oats = {"name": "Oats", "items": [{"name": "Oats", "kcal": 120.0}], "extra": True}
        bread = {"name": "Bread", "items": [], "extra": "keep"}
        self.assertEqual(self.request("POST", path, {"favorites": [oats]})[0], 200)

        def change(expected, **action):
            return self.request("POST", path, {"generation": generation,
                                               "favorite": {"expected": expected, **action}})

        equivalent = dict(oats, items=[{"kcal": 120, "name": "Oats"}])
        self.assertEqual(change([equivalent], add=bread)[0], 200)
        before = self.request("GET", path)[2]
        self.assertEqual(before["favorites"], [oats, bread])
        for stale in ([oats], [bread, oats], [dict(oats, extra=1), bread]):
            for action in ({"remove": 0}, {"add": oats}):
                status, _, reply = change(stale, **action)
                self.assertEqual((status, reply), (409, {"error": "favorites changed"}))
        for action in ({}, {"add": {}}, {"remove": 0, "add": oats},
                       {"remove": -1}, {"remove": True}, {"remove": 2}):
            self.assertEqual(change([oats, bread], **action)[0], 400)
        self.assertEqual(change(None, remove=0)[0], 400)
        edit = {"favorite": {"expected": [oats, bread], "remove": 0}}
        self.assertEqual(self.request("POST", path, dict(edit, favorites=[]))[0], 400)
        self.assertEqual(self.request("POST", path, dict(edit, generation="f"*32))[0], 409)
        self.assertEqual(self.request("GET", path)[2], before)
        self.assertEqual(change([oats, bread], remove=0)[2]["favorites"], [bread])
        self.assertEqual(change([oats, bread], remove=0)[0], 409)
        self.assertEqual(self.request("GET", path)[2]["favorites"], [bread])

    def test_water_buttons_adjust_the_latest_total(self):
        path, date = "/api/diary/water", "2026-03-11"
        glass = {"date": date, "delta": 250}
        self.assertEqual(self.request("POST", path, glass, authenticated=False)[0], 401)
        csrf, self.csrf = self.csrf, "invalid"
        self.assertEqual(self.request("POST", path, glass)[0], 403)
        self.csrf = csrf
        self.request("POST", "/api/data", {"day": date, "set": {"water": 500, "note": "keep"}})
        for delta, expected in [(250, 750), (-125.5, 624.5), (-1000, 0), (300, 300)]:
            status, _, reply = self.request("POST", path, {**glass, "delta": delta})
            self.assertEqual(status, 200, reply)
            self.assertEqual(reply["data"]["days"][date], {"water": expected, "note": "keep", "meals": []})
        before = self.request("GET", "/api/data")[2]
        for invalid in [True, None, "250", -10001, 10001, {}]:
            self.assertEqual(self.request("POST", path, {**glass, "delta": invalid})[0], 400)
        for invalid in [{"date": date}, {**glass, "date": "invalid"}, {**glass, "set": {}}]:
            self.assertEqual(self.request("POST", path, invalid)[0], 400)
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_blob_receipt_id_cannot_turn_a_retry_into_another_glass(self):
        path, date = "/api/diary/sync", "2026-03-11"
        start = self.request("POST", path, {"start": True})[2]
        op = dict(start, id="1"*32, date=date, field="water", value=125, expected=None)
        self.assertEqual(self.request("POST", path, op)[0], 200)
        with closing(sqlite3.connect(self.db_path)) as conn:
            with conn:
                conn.execute("UPDATE sync_log SET id=CAST(id AS BLOB) WHERE id=?", (op["id"],))
            self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
            original = conn.execute("SELECT id, digest FROM sync_log ORDER BY id").fetchall()
            self.assertIn(op["id"].encode(), dict(original))
            for method, route, payload in (("POST", path, op), ("POST", path, {"start": True}),
                                           ("GET", "/api/data", None),
                                           ("POST", "/api/diary/water", {"date": date, "delta": 25})):
                status, headers, reply = self.request(method, route, payload)
                self.assertEqual((status, reply), (500, {"error": "data store unavailable"}))
                self.assertNotIn("X-Fuel-Generation", headers)
            self.assertEqual(conn.execute("SELECT id, digest FROM sync_log ORDER BY id").fetchall(), original)
            day, = conn.execute("SELECT value_json FROM days WHERE date=?", (date,)).fetchone()
            self.assertEqual(json.loads(day)["water"], 125)

    def test_sync_never_acknowledges_a_day_silently_lost_to_a_unique_constraint(self):
        path = "/api/diary/sync"
        start = self.request("POST", path, {"start": True})[2]
        dates = ["2026-03-28", "2026-03-29"]
        with closing(sqlite3.connect(self.db_path)) as conn:
            for index, policy in enumerate(("IGNORE", "REPLACE"), 1):
                with self.subTest(policy=policy):
                    with conn:
                        conn.execute("DROP TABLE days")
                        conn.execute("CREATE TABLE days (date TEXT PRIMARY KEY, "
                                     f"value_json TEXT NOT NULL UNIQUE ON CONFLICT {policy})")
                        conn.executemany("INSERT INTO days VALUES (?, ?)", [
                            (date, json.dumps({"meals": [], "water": amount}))
                            for date, amount in zip(dates, [125.0, 75.0])
                        ])
                    self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                    before = db.read_data(self.db_path)
                    op = dict(start, id=str(index)*32, date=dates[1], field="water", value=50, expected=None)
                    for _ in range(2):
                        status, _, reply = self.request("POST", path, op)
                        self.assertEqual((status, reply), (500, {"error": "data store unavailable"}))
                        self.assertEqual(db.read_data(self.db_path), before)
                        self.assertEqual(db.sync_state(self.db_path, op["id"]), (op["generation"], None))

    def test_sync_receipts_merge_and_survive_other_writes(self):
        path, date = "/api/diary/sync", "2026-03-11"
        self.assertEqual(self.request("POST", path, {"start": True}, authenticated=False)[0], 401)
        csrf, self.csrf = self.csrf, "invalid"
        self.assertEqual(self.request("POST", path, {"start": True})[0], 403)
        self.csrf = csrf
        start = self.request("POST", path, {"start": True})[2]
        water = {**start, "date": date, "id": "1"*32, "field": "water", "value": 250, "expected": None}
        self.request("POST", "/api/data", {"day": date, "set": {"water": 500}})
        meal = {**water, "id": "2"*32, "field": "meal", "value": {"name": "Fruit", "items": []}}
        for op in [water, meal, water, meal]:
            status, _, reply = self.request("POST", path, op)
            self.assertEqual(status, 200, reply)
            self.assertEqual(reply["id"], op["id"])
        self.assertEqual(reply["data"]["days"][date]["water"], 750)
        self.assertEqual(len(reply["data"]["days"][date]["meals"]), 1)
        self.assertEqual(self.request("POST", path, {**water, "value": 500})[0], 409)
        self.assertNotIn("sync_log", reply["data"])
        self.assertEqual(self.request("POST", path, {**water, "generation": "expired", "id": "4"*32})[0], 409)
        decrease = {**water, "id": "3"*32, "value": -900}
        self.assertEqual(self.request("POST", path, decrease)[2]["data"]["days"][date]["water"], 0)

    def test_sync_conflict_rechecks_each_choice_and_validates(self):
        path, date = "/api/diary/sync", "2026-03-11"
        start = self.request("POST", path, {"start": True})[2]
        for i, (field, value, other, invalid) in enumerate([
            ("note", "local", "remote", 42), ("symptoms", {"pain": 1}, {"pain": 4}, {"pain": 11}),
            ("weight", 80, 81, -2),
        ]):
            op = {**start, "date": date, "id": str(i)*32, "field": field, "value": value, "expected": None}
            self.assertEqual(self.request("POST", path, {**op, "value": invalid})[0], 400)
            self.request("POST", "/api/data", {"day": date, "set": {field: other}})
            status, _, conflict = self.request("POST", path, op)
            self.assertEqual(status, 409)
            self.assertEqual(conflict, {"error": "changed", "current": other})
            op["expected"] = other
            self.request("POST", "/api/data", {"day": date, "set": {field: None}})
            self.assertEqual(self.request("POST", path, op)[0], 409)
            op["expected"] = None
            self.assertEqual(self.request("POST", path, op)[2]["data"]["days"][date][field], value)

    def test_backup_status_is_private_and_reports_success_or_failure(self):
        path = "/api/backups/status"
        header = "X-Fuel-Backup-Checked"
        self.assertEqual(self.request("GET", path, authenticated=False)[0], 401)
        _, headers, body = self.request("GET", path)
        self.assertNotIn(header, headers)
        self.assertEqual(body, {"state": "disabled", "keep": 0})

        def check_once():
            stop = threading.Event()
            with patch.object(stop, "wait", side_effect=lambda _: stop.set()):
                server.backup_worker(self.httpd, self.db_path, 3, stop)
            _, headers, body = self.request("GET", path)
            self.assertRegex(headers.get(header, ""), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
            self.assertEqual(headers["Cache-Control"], "no-store")
            return body

        self.assertEqual(check_once(), {"state": "waiting", "keep": 3})
        self.request("POST", "/api/data", {"day": "2026-03-11", "set": {"water": 500}})
        status = check_once()
        self.assertEqual(set(status), {"state", "keep", "date"})
        self.assertEqual(status["state"], "verified")
        self.assertTrue((backups.directory(self.db_path) / f"daily-{status['date']}.sqlite3").is_file())
        with patch("backups.daily", side_effect=OSError("example private detail")), \
                patch("sys.stderr", new_callable=io.StringIO) as log:
            self.assertEqual(check_once(), {"state": "failed", "keep": 3})
            self.assertNotIn("private detail", log.getvalue())

    def test_backup_check_time_is_published_with_the_completed_result_not_on_get(self):
        path, header = "/api/backups/status", "X-Fuel-Backup-Checked"
        snapshot = Path("daily-2026-03-29.sqlite3")
        first, second = "2026-03-29T23:59:58Z", "2026-03-30T00:00:02Z"
        stop = threading.Event()
        completed = []

        def check_status(stamp):
            status, headers, body = self.request("GET", path)
            self.assertEqual(status, 200)
            self.assertEqual(headers.get(header), stamp)
            self.assertEqual(body, {"state": "verified", "keep": 3, "date": "2026-03-29"})

        def daily(*args):
            if completed:
                check_status(first)  # second check still in progress
            completed.append(True)
            return snapshot

        def wait(_):
            if len(completed) == 2:
                stop.set()

        with patch("backups.daily", side_effect=daily), patch.object(stop, "wait", side_effect=wait), \
                patch("server._iso_now", side_effect=lambda: [None, first, second][len(completed)]):
            server.backup_worker(self.httpd, self.db_path, 3, stop)
        check_status(second)
        check_status(second)
        status, headers, _ = self.request("GET", path, authenticated=False)
        self.assertEqual(status, 401)
        self.assertNotIn(header, headers)

    def test_checked_meal_deletion_counts_identical_neighbours_under_lock(self):
        date = "2026-03-11"
        meal = {"name": "Pear", "items": [{"kcal": 1.0, "override": True}]}
        other = {"name": "Pear", "items": [{"kcal": 1, "override": 1}]}
        for value in (meal, meal, other):
            self.assertEqual(self.request("POST", "/api/meals", dict(date=date, meal=value))[0], 200)
        path = "/api/diary/delete"
        before = self.request("GET", "/api/data")[2]
        request = dict(date=date, kind="meal", index=0, copies=2,
                       expected={"items": [{"override": True, "kcal": 1}], "name": "Pear"})
        for invalid in (False, True, 0, -1, 2.0, "2", None):
            self.assertEqual(self.request("POST", path, dict(request, copies=invalid))[0], 400)
        weight = dict(date=date, kind="weight", expected=70, copies=1)
        self.assertEqual(self.request("POST", path, weight)[0], 400)
        for count in (1, 3):
            self.assertEqual(self.request("POST", path, dict(request, copies=count))[0], 409)
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        status, _, first = self.request("POST", path, request)
        self.assertEqual(status, 200)
        self.assertEqual(first["data"]["days"][date]["meals"], [meal, other])
        # A late repeat still addresses an identical meal at position zero.
        self.assertEqual(self.request("POST", path, request)[0], 409)
        self.assertEqual(self.request("GET", "/api/data")[2], first["data"])
        status, _, restored = self.request("POST", "/api/diary/undo", {"id": first["undo"]["id"]})
        self.assertEqual(status, 200)
        self.assertEqual(restored["data"], before)
        legacy = {key: value for key, value in request.items() if key != "copies"}
        self.assertEqual(self.request("POST", path, legacy)[0], 200)
        self.assertEqual(self.request("POST", path, dict(request, copies=1))[0], 200)
        self.assertEqual(self.request("GET", "/api/data")[2]["days"][date]["meals"], [other])

    def test_meal_undo_is_session_bound_single_use_and_preserves_other_edits(self):
        date = "2026-03-11"
        meals = [{"name": name, "items": [{"name": name, "kcal": 300}]} for name in ("A", "B", "C")]
        for meal in meals:
            self.request("POST", "/api/meals", {"date": date, "meal": meal})
        payload = {"date": date, "kind": "meal", "index": 1, "expected": meals[1]}
        delete = "/api/diary/delete"
        undo = "/api/diary/undo"
        self.assertEqual(self.request("POST", delete, payload, authenticated=False)[0], 401)
        self.assertEqual(self.request("POST", delete, {**payload, "index": -1})[0], 409)
        status, _, reply = self.request("POST", delete, payload)
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date]["meals"], [meals[0], meals[2]])
        self.assertEqual(self.request("POST", delete, payload)[0], 409)
        self.assertNotIn("undo", db.read_data(self.db_path))
        request = {"id": reply["undo"]["id"]}
        original = self.cookie, self.csrf
        self.login()
        self.assertEqual(self.request("POST", undo, request)[0], 409)
        self.request("POST", "/api/data", {"day": date, "set": {"water": 500}})
        self.cookie, self.csrf = original
        self.csrf = "incorrect"
        self.assertEqual(self.request("POST", undo, request)[0], 403)
        self.cookie, self.csrf = original
        status, _, restored = self.request("POST", undo, request)
        self.assertEqual(status, 200)
        self.assertEqual(restored["data"]["days"][date], {"meals": meals, "water": 500})
        self.assertEqual(restored["data"]["recent"], reply["data"]["recent"])
        self.assertEqual(self.request("POST", undo, request)[0], 409)

    def test_undo_rejects_conflict_and_expiry(self):
        date = "2026-03-11"
        first = {"name": "First"}
        self.request("POST", "/api/meals", {"date": date, "meal": first})
        payload = {"date": date, "kind": "meal", "index": 0, "expected": first}
        reply = self.request("POST", "/api/diary/delete", payload)[2]
        self.request("POST", "/api/meals", {"date": date, "meal": {"name": "Replacement"}})
        request = {"id": reply["undo"]["id"]}
        self.assertEqual(self.request("POST", "/api/diary/undo", request)[0], 409)
        self.request("POST", "/api/data", {"day": date, "set": {"weight": 70}})
        reply = self.request("POST", "/api/diary/delete", {
            "kind": "weight", "date": date, "expected": 70})[2]
        entry = next(iter(self.httpd.deletions.values()))
        entry.expires = 0
        self.assertEqual(self.request("POST", "/api/diary/undo", {"id": reply["undo"]["id"]})[0], 409)
        self.assertEqual(db.read_data(self.db_path)["days"][date], {"meals": [{"name": "Replacement"}]})

    def test_undo_counts_suspended_time_and_expires_at_deadline(self):
        date = "2026-03-11"
        remove = {"kind": "weight", "date": date, "expected": 70}
        self.request("POST", "/api/data", {"day": date, "set": {"weight": 70}})
        with patch("fuel_auth.time.clock_gettime", return_value=100.0) as clock:
            for delay, expected in ((29.999, 200), (30.0, 409)):
                reply = self.request("POST", "/api/diary/delete", remove)[2]
                clock.assert_called_with(server.time.CLOCK_BOOTTIME)
                clock.return_value += delay
                status, _, _ = self.request("POST", "/api/diary/undo", {"id": reply["undo"]["id"]})
                self.assertEqual(status, expected)
            self.assertNotIn("weight", db.read_data(self.db_path)["days"][date])

    def test_undo_expiring_during_restore_skips_writing(self):
        date = "2026-03-11"
        self.request("POST", "/api/data", {"day": date, "set": {"weight": 70}})
        with patch("fuel_auth.elapsed_seconds", return_value=100.0) as clock:
            deleted = self.request("POST", "/api/diary/delete", {
                "kind": "weight", "date": date, "expected": 70})[2]
            restore = server.Deletion.restore

            def suspend(entry, data):
                result = restore(entry, data)
                clock.return_value = 130.0
                return result

            with patch.object(server.Deletion, "restore", suspend), patch.object(db, "write_data") as write:
                status, _, reply = self.request("POST", "/api/diary/undo", {"id": deleted["undo"]["id"]})
                self.assertEqual((status, reply), (409, {"error": "undo unavailable"}))
                write.assert_not_called()
            self.assertEqual(clock.return_value, 130.0)
            self.assertEqual(server.read_data(self.db_path), deleted["data"])

    def test_undo_expires_during_sqlite_write(self):
        date = "2026-03-11"
        meal = {"name": "Pear"}
        cases = (dict(kind="meal", index=0, expected=meal), dict(kind="weight", expected=70))
        with patch("fuel_auth.elapsed_seconds", return_value=100.0) as clock:
            for entry in cases:
                for delay in (29.999, 30, 60):
                    with self.subTest(kind=entry["kind"], delay=delay):
                        data = server.default_data()
                        data["updated"] = date
                        data["days"][date] = dict(weight=70, meals=[meal], water=125)
                        db.write_data(self.db_path, data)
                        result = self.request("POST", "/api/diary/delete", dict(entry, date=date))[2]
                        request = {"id": result["undo"]["id"]}
                        status, reply, action = self.post_across_deadline(
                            "/api/diary/undo", request, clock, clock.return_value + delay)
                        if delay < 30:
                            self.assertEqual((status, reply, action), (200, {"data": data}, "COMMIT"))
                        else:
                            self.assertEqual((status, reply, action), (409, {"error": "undo unavailable"}, "ROLLBACK"))
                        self.assertEqual(db.read_data(self.db_path), data if delay < 30 else result["data"])
                        self.assertEqual(self.request("POST", "/api/diary/undo", request)[0], 409)

    def test_weight_delete_checks_reviewed_goals_and_preserves_a_previous_undo(self):
        date, later = "2026-03-29", "2026-03-30"
        path, undo = "/api/diary/delete", "/api/diary/undo"
        data = server.default_data()
        data["profile"] = server.validate_profile(dict(age=31, goal="maintain", sex="other",
                                                        height_cm=175, activity=1.55))
        meal = {"name": "Pear", "items": [{"name": "Pear", "kcal": 50}]}
        data["days"] = {date: dict(meals=[meal], weight=71.275, water=500), later: dict(meals=[], weight=80)}
        targets = dict(kcal=2100.125, protein=100, carbs=190, fat=1)
        data["targets"].update(targets)
        db.write_data(self.db_path, data)
        remove = dict(kind="weight", date=date, expected=71.275, expectedTargets=targets)
        other = dict(kind="meal", date=date, index=0, expected=meal)
        self.assertEqual(self.request("POST", path, dict(other, expectedTargets=targets))[0], 400)
        previous = self.request("POST", path, other)[2]["undo"]
        before = self.request("GET", "/api/data")[2]
        for invalid in [None, [], {}, dict(targets, water=2500), dict(kcal=2100, protein=100, carbs=190)]:
            self.assertEqual(self.request("POST", path, dict(remove, expectedTargets=invalid))[0], 400)
        for key in targets:
            stale = dict(targets)
            stale[key] += 0.001
            status, _, reply = self.request("POST", path, dict(remove, expectedTargets=stale))
            self.assertEqual((status, reply), (409, {"error": "entry changed"}))
        self.assertEqual(self.request("POST", path, dict(remove, expectedTargets=dict(targets, fat=True)))[0], 409)
        self.assertEqual(self.request("POST", path, dict(remove, expected=71.3))[0], 409)
        self.assertEqual(self.request("GET", "/api/data")[2], before)
        self.assertEqual(self.request("POST", undo, {"id": previous["id"]})[0], 200)
        before = self.request("POST", "/api/data", {"targets": dict(water=2600, iron_mg=12, weightGoal=66)})[2]
        status, _, reply = self.request("POST", path, dict(remove, expectedTargets=dict(targets, protein=100.0)))
        self.assertEqual(status, 200)
        self.assertEqual(reply["data"]["days"][date], dict(meals=[meal], water=500))
        self.assertEqual(reply["data"]["targets"], server.calculate_targets(data["profile"], 80, before["targets"]))
        self.assertEqual(self.request("POST", undo, {"id": reply["undo"]["id"]})[2]["data"], before)

        # Removing the newest reading uses the older one. With no weight
        # left there is no new basis, so even manual goals are preserved.
        newest = dict(remove, date=later, expected=80)
        remaining = self.request("POST", path, newest)[2]["data"]
        self.assertEqual(remaining["targets"], server.calculate_targets(data["profile"], 71.275, before["targets"]))
        manual = self.request("POST", "/api/data", {"targets": targets})[2]
        empty = self.request("POST", path, remove)[2]["data"]
        self.assertFalse(any("weight" in day for day in empty["days"].values()))
        self.assertEqual(empty["targets"], manual["targets"])

    def test_weight_undo_preserves_targets_and_never_replaces_new_weight(self):
        date = "2026-03-11"
        self.request("POST", "/api/profile", {"age": 31, "goal": "maintain", "sex": "other",
                     "height_cm": 175, "activity": 1.55, "weight_kg": 72})
        for key, weight in (("2026-03-10", 72), (date, 70)):
            self.request("POST", "/api/data", {"day": key, "set": {"weight": weight}})
        before = self.request("POST", "/api/data", {"targets": {"kcal": 2150, "fiber": 41}})[2]
        delete = {"date": date, "kind": "weight", "expected": 70}
        reply = self.request("POST", "/api/diary/delete", delete)[2]
        self.assertNotEqual(reply["data"]["targets"]["kcal"], 2150)
        undo = {"id": reply["undo"]["id"]}
        restored = self.request("POST", "/api/diary/undo", undo)[2]["data"]
        self.assertEqual(restored, before)
        reply = self.request("POST", "/api/diary/delete", delete)[2]
        self.request("POST", "/api/data", {"day": date, "set": {"weight": 71}})
        self.assertEqual(self.request("POST", "/api/diary/undo", {"id": reply["undo"]["id"]})[0], 409)
        self.assertEqual(db.read_data(self.db_path)["days"][date]["weight"], 71)

    def test_bad_numbers_and_items_rejected_atomically(self):
        date = "2026-08-11"
        original = self.request("GET", "/api/data")[2]
        for value in ("NaN", "inf", float("-inf"), True, [], 10**400):
            for payload in ({"day": date, "set": {"water": value}},
                            {"day": date, "set": {"weight": value}},
                            {"targets": {"fiber": 42, "water": value}}):
                with self.subTest(payload=payload):
                    self.assertEqual(self.request("POST", "/api/data", payload)[0], 400)
        for item in (None, [], {"kcal": "NaN"}, {"per100": {"iron_mg": float("inf")}},
                     {"per100": []}, {"extra": float("nan")}):
            meal = {"name": "Example", "items": [item]}
            with self.subTest(item=item):
                self.assertEqual(self.request("POST", "/api/meals", {"date": date, "meal": meal})[0], 400)
                self.assertEqual(self.request("POST", "/api/data", {"favorites": [meal]})[0], 400)
        self.assertEqual(self.request("GET", "/api/data")[2], original)

    def test_checked_targets_compare_only_edited_fields_and_reset_atomically(self):
        path = "/api/data"
        generation = self.request("GET", path)[1]["X-Fuel-Generation"]

        def save(expected, values, **extra):
            payload = dict(generation=generation, targetEdit=dict(expected=expected, values=values))
            return self.request("POST", path, {**payload, **extra})

        defaults = dict(server.DEFAULT_TARGETS)
        self.assertEqual(save({"iron_mg": 14}, {"iron_mg": 27})[0], 200)
        saved = save({"water": 2500, "weightGoal": None}, {"water": 2750, "weightGoal": 70.5})[2]
        self.assertEqual(saved["targets"], {**defaults, "iron_mg": 27, "water": 2750, "weightGoal": 70.5})
        for expected, values in ((defaults, None), ({"iron_mg": 14}, {"iron_mg": 17}),
                                 ({"water": 2750, "iron_mg": 14}, {"water": 3000, "iron_mg": 26}),
                                 ({"weightGoal": None}, {"weightGoal": 70})):
            status, _, reply = save(expected, values)
            self.assertEqual((status, reply), (409, {"error": "targets changed"}))
        for expected, values in (({}, {}), (None, None), ({"water": 2750}, None),
                                 ({"unknown": None}, {"unknown": 1}), ({"water": 2750}, {"kcal": 3000}),
                                 ({"water": 2750}, {"water": 0})):
            self.assertEqual(save(expected, values)[0], 400)
        self.assertEqual(save(defaults, None, targets={"water": 3000})[0], 400)
        self.assertEqual(save(defaults, None, generation="bad")[0], 400)
        self.assertEqual(self.request("GET", path)[2], saved)
        reviewed = {key: saved["targets"][key] for key in defaults}
        self.assertEqual(save(reviewed, None)[2]["targets"], {**defaults, "weightGoal": 70.5})

    def test_custom_targets_survive_profile_and_weight_changes(self):
        custom = {"fiber": 42, "weightGoal": 70, "vitamin_d_ug": 25, "water": 2850}
        self.assertEqual(self.request("POST", "/api/data", {"targets": custom})[0], 200)
        profile = {"age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
                   "goal": "gain", "weight_change_per_week": 0.25, "weight_kg": 80}
        first = self.request("POST", "/api/profile", profile)[2]["targets"]
        second = self.request("POST", "/api/data", {
            "day": "2026-08-11", "set": {"weight": 75}})[2]["targets"]
        self.assertNotEqual(first["kcal"], second["kcal"])
        for targets in (first, second, db.read_data(self.db_path)["targets"]):
            self.assertEqual({key: targets[key] for key in custom}, custom)

    def test_authenticated_data_and_meal_flow(self):
        status, _, data = self.request("GET", "/api/data")
        self.assertEqual(status, 200)
        self.assertEqual(data["days"], {})
        meal = {"name": "Test meal", "items": [{"name": "Food", "kcal": 10}]}
        status, _, data = self.request("POST", "/api/meals", {"date": "2026-08-11", "meal": meal})
        self.assertEqual(status, 200)
        self.assertEqual(data["days"]["2026-08-11"]["meals"][0], meal)
        status, _, data = self.request("POST", "/api/data", {"day": "2026-08-11", "set": {"water": 500}})
        self.assertEqual(status, 200)
        self.assertEqual(data["days"]["2026-08-11"]["water"], 500)

    def test_data_requires_authentication(self):
        status, _, _ = self.request("GET", "/api/data", authenticated=False)
        self.assertEqual(status, 401)

    def test_symptoms_persist_and_roundtrip(self):
        symptoms = {
            "pain": 6.5, "fatigue": True, "tiredness": False,
            "nausea": True, "light_sensitivity": False, "dizziness": True,
        }

        status, _, body = self.request(
            "POST", "/api/data",
            {"day": "2026-08-12", "set": {"symptoms": symptoms}},
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["days"]["2026-08-12"]["symptoms"], symptoms)

        status, _, stored = self.request("GET", "/api/data")
        self.assertEqual(status, 200)
        self.assertEqual(stored["days"]["2026-08-12"]["symptoms"], symptoms)

    def test_symptoms_reject_pain_outside_range(self):
        for pain in (-1, 11):
            with self.subTest(pain=pain):
                status, _, body = self.request(
                    "POST", "/api/data",
                    {"day": "2026-08-12", "set": {"symptoms": {"pain": pain}}},
                )
                self.assertEqual(status, 400)
                self.assertEqual(body["error"], "pain must be between 0 and 10")

    def test_symptoms_reject_unknown_key(self):
        status, _, body = self.request(
            "POST", "/api/data",
            {"day": "2026-08-12", "set": {"symptoms": {"aura": True}}},
        )
        self.assertEqual(status, 400)
        self.assertEqual(body["error"], "unknown symptom aura")

    def test_symptoms_reject_non_dict(self):
        status, _, body = self.request(
            "POST", "/api/data",
            {"day": "2026-08-12", "set": {"symptoms": "painful"}},
        )
        self.assertEqual(status, 400)
        self.assertEqual(body["error"], "symptoms must be an object")

    def test_symptoms_null_pain_removes_entry_and_old_days_may_omit_symptoms(self):
        self.request(
            "POST", "/api/data",
            {"day": "2026-08-12", "set": {"symptoms": {"pain": 7, "fatigue": True}}},
        )
        status, _, body = self.request(
            "POST", "/api/data",
            {"day": "2026-08-12", "set": {"symptoms": {"pain": None, "fatigue": True}}},
        )
        self.assertEqual(status, 200)
        self.assertEqual(body["days"]["2026-08-12"]["symptoms"], {"fatigue": True})

        self.request("POST", "/api/data", {"day": "2026-08-11", "set": {"note": "old"}})
        _, _, stored = self.request("GET", "/api/data")
        self.assertNotIn("symptoms", stored["days"]["2026-08-11"])

    def test_old_schema_gets_v2_defaults_without_enabling_calculator(self):
        db.write_data(self.db_path, {
            "updated": "2026-01-01", "targets": {"kcal": 1900, "water": 2100}, "days": {},
        })

        status, _, data = self.request("GET", "/api/data")

        self.assertEqual(status, 200)
        self.assertEqual(data["profile"], {})
        self.assertEqual(data["settings"], {"timezone": "Europe/Vienna", "language": "en", "theme": "dark",
                                            "ai_provider": "none", "mcp_access": "disabled"})
        self.assertEqual(data["targets"]["kcal"], 1900)
        self.assertEqual(data["targets"]["water"], 2100)
        self.assertEqual(data["targets"]["fiber"], 30)

    def test_checked_profile_requires_original_profile_and_latest_weight(self):
        path, diary = "/api/profile", "/api/data"
        generation = self.request("GET", diary)[1]["X-Fuel-Generation"]
        initial = dict(age=30, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", chronic_illness=True, weight_kg=72)

        def save(profile, weight=None, **changes):
            expected = dict(profile=profile, latestWeight=weight)
            return self.request("POST", path, {**initial, "generation": generation,
                                                "expected": expected, **changes})

        status, _, first = save({})
        self.assertEqual(status, 200)
        self.assertNotIn("expected", first["profile"])
        self.assertEqual(save({}, age=31)[0], 409)
        old = first["profile"]
        self.assertEqual(save({**old, "chronic_illness": 1})[0], 409)
        self.assertEqual(save(old, expected={})[0], 400)
        self.assertEqual(save(old, generation="bad")[0], 400)
        saved = save(old, chronic_illness=False)[2]["profile"]
        self.assertFalse(saved["chronic_illness"])
        before = self.request("GET", diary)[2]
        status, _, reply = save(old, age=31)
        self.assertEqual((status, reply), (409, {"error": "profile or weight changed"}))
        self.assertEqual(self.request("GET", diary)[2], before)
        self.assertEqual(self.request("POST", diary, {"day": "2026-03-29", "set": {"weight": 71.275}})[0], 200)
        before = self.request("GET", diary)[2]
        for weight in (None, 71.27500000000002, 71.3):
            self.assertEqual(save(saved, weight)[0], 409)
        self.assertEqual(self.request("GET", diary)[2], before)
        self.assertEqual(save(saved, 71.275, age=31)[2]["profile"]["age"], 31)

    def test_profile_checks_exactly_the_targets_it_recalculates(self):
        path = "/api/data"
        generation = self.request("GET", path)[1]["X-Fuel-Generation"]
        keys = ("kcal", "protein", "carbs", "fat")
        initial = dict(age=30, sex="other", height_cm=175, activity=1.55,
                       goal="maintain", weight_kg=72, generation=generation)
        default = {key: server.DEFAULT_TARGETS[key] for key in keys}

        def save(targets, profile=None, **extra):
            expected = dict(profile=profile or {}, latestWeight=None, targets=targets, **extra)
            return self.request("POST", "/api/profile", dict(initial, expected=expected))

        def edit(key, old, new):
            change = dict(expected={key: old}, values={key: new})
            self.assertEqual(self.request("POST", path, dict(generation=generation, targetEdit=change))[0], 200)

        current = default.copy()
        for key in keys:
            edit(key, current[key], current[key]+1)
            before = self.request("GET", path)[2]
            status, _, reply = save(current)
            self.assertEqual((status, reply), (409, {"error": "targets changed"}), key)
            self.assertEqual(self.request("GET", path)[2], before)
            current[key] += 1
        for invalid in (None, [], {}, {"kcal": 2001}, dict(current, water=2500)):
            self.assertEqual(save(invalid)[0], 400)
        self.assertEqual(save(current, other=None)[0], 400)
        self.assertEqual(self.request("GET", path)[2], before)

        edit("iron_mg", 14, 27)
        edit("water", 2500, 2750)
        edit("weightGoal", None, 70.5)
        status, _, first = save(current)
        self.assertEqual(status, 200)
        self.assertNotIn("targets", first["profile"])
        self.assertEqual(save(current)[2], {"error": "profile or weight changed"})
        targets = {key: first["targets"][key] for key in keys}
        edit("fat", targets["fat"], 1)
        self.assertEqual(save(dict(targets, fat=True), first["profile"])[0], 409)
        status, _, second = save(dict(targets, fat=1.0), first["profile"])
        self.assertEqual(status, 200)
        self.assertEqual(second["targets"], first["targets"])
        self.assertEqual({key: second["targets"][key] for key in ("iron_mg", "water", "weightGoal")},
                         {"iron_mg": 27, "water": 2750, "weightGoal": 70.5})

    def test_profile_uses_explicit_weight_and_persists_calculated_targets(self):
        profile = {
            "age": 30, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "maintain", "chronic_illness": False, "chronic_illness_note": "",
        }

        status, _, body = self.request(
            "POST", "/api/profile", {**profile, "weight_kg": 80})

        self.assertEqual(status, 200)
        self.assertEqual(body["targets"]["kcal"], 2759)
        self.assertEqual(body["profile"]["protein_per_kg"], 1.6)
        self.assertEqual(body["profile"]["weight_change_per_week"], 0.0)
        self.assertNotIn("weight_kg", body["profile"])
        self.assertIn("created", body["profile"])
        self.assertIn("updated", body["profile"])
        _, _, stored = self.request("GET", "/api/data")
        self.assertEqual(stored["profile"], body["profile"])
        self.assertEqual(stored["targets"], body["targets"])

    def test_profile_persists_weight_change_rate_and_recalculates_targets(self):

        status, _, body = self.request("POST", "/api/profile", {
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "lose", "weight_change_per_week": 0.5, "weight_kg": 80,
        })

        self.assertEqual(status, 200)
        self.assertEqual(body["profile"]["weight_change_per_week"], 0.5)
        self.assertEqual(body["targets"]["kcal"], 2240)
        _, _, stored = self.request("GET", "/api/data")
        self.assertEqual(stored["profile"]["weight_change_per_week"], 0.5)
        self.assertEqual(stored["targets"]["kcal"], 2240)

    def test_profile_rejects_invalid_weight_change_rate(self):
        status, _, body = self.request("POST", "/api/profile", {
            "age": 26, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "lose", "weight_change_per_week": 3.1, "weight_kg": 80,
        })

        self.assertEqual(status, 400)
        self.assertIn("weight_change_per_week", body["error"])

    def test_partial_profile_update_uses_latest_weight_from_days(self):
        self.request("POST", "/api/data", {
            "day": "2026-08-09", "set": {"weight": 75},
        })
        self.request("POST", "/api/profile", {
            "age": 30, "sex": "male", "height_cm": 180, "activity": 1.55,
            "goal": "maintain", "weight_kg": 80,
        })
        self.request("POST", "/api/data", {
            "day": "2026-08-10", "set": {"weight": 78},
        })

        status, _, body = self.request("POST", "/api/profile", {"goal": "gain"})

        self.assertEqual(status, 200)
        self.assertEqual(body["profile"]["goal"], "gain")
        expected = server.calculate_targets(body["profile"], 78, body["targets"])
        self.assertEqual(body["targets"], expected)

    def test_profile_without_any_weight_returns_400(self):
        status, _, body = self.request("POST", "/api/profile", {
            "age": 30, "sex": "male", "height_cm": 180,
            "activity": 1.55, "goal": "maintain",
        })

        self.assertEqual(status, 400)
        self.assertIn("weight is required", body["error"])

    def test_weight_update_recalculates_targets_from_newest_day(self):
        self.request("POST", "/api/profile", {
            "age": 26, "sex": "male", "height_cm": 180,
            "activity": 1.55, "goal": "lose", "weight_change_per_week": 0.5,
            "weight_kg": 80,
        })

        status, _, body = self.request("POST", "/api/data", {
            "day": "2026-08-11", "set": {"weight": 70},
        })

        self.assertEqual(status, 200)
        self.assertTrue(body["recalculated"])
        self.assertEqual(body["targets"]["kcal"], 2085)
        self.assertEqual(body["targets"], server.calculate_targets(body["profile"], 70, body["targets"]))
        persisted = db.read_data(self.db_path)
        self.assertNotIn("recalculated", persisted)

    def test_settings_timezone_persists(self):
        status, _, body = self.request(
            "POST", "/api/settings", {"timezone": "America/New_York"})
        self.assertEqual((status, body), (200, {
            "timezone": "America/New_York", "language": "en", "theme": "dark",
            "ai_provider": "none", "mcp_access": "disabled",
        }))
        _, _, stored = self.request("GET", "/api/data")
        self.assertEqual(stored["settings"], body)

    def test_theme_persists_and_preserves_other_settings(self):
        status, _, settings = self.request("POST", "/api/settings", {
            "language": "de", "timezone": "Europe/London", "ai_provider": "google",
            "mcp_access": "read-only", "theme": "light",
        })
        self.assertEqual(status, 200)
        self.assertEqual(db.read_data(self.db_path)["settings"], settings)
        self.assertEqual(self.request("GET", "/api/data")[2]["settings"], settings)
        status, _, updated = self.request("POST", "/api/settings", {"theme": "dark"})
        self.assertEqual(status, 200)
        self.assertEqual(updated, {**settings, "theme": "dark"})
        self.assertEqual(db.read_data(self.db_path)["settings"], updated)
        self.assertEqual(self.request("POST", "/api/settings", {"theme": "light"},
                                      authenticated=False)[0], 401)
        self.assertEqual(db.read_data(self.db_path)["settings"], updated)

    def test_theme_invalid_update_is_atomic(self):
        self.request("POST", "/api/settings", {"theme": "light", "language": "de"})
        before = db.read_data(self.db_path)
        for value in (None, True, 1, [], {}, "", "DARK", "system"):
            with self.subTest(value=value):
                status, _, body = self.request("POST", "/api/settings", {
                    "theme": value, "language": "en",
                })
                self.assertEqual(status, 400)
                self.assertIn("theme", body["error"])
                self.assertEqual(db.read_data(self.db_path), before)

    def test_settings_language_persists(self):
        status, _, body = self.request(
            "POST", "/api/settings", {"language": "de"})

        self.assertEqual(status, 200)
        self.assertEqual(body["language"], "de")
        _, _, stored = self.request("GET", "/api/data")
        self.assertEqual(stored["settings"]["language"], "de")

    def test_settings_language_rejects_values_outside_whitelist(self):
        status, _, body = self.request(
            "POST", "/api/settings", {"language": "fr"})

        self.assertEqual(status, 400)
        self.assertIn("language", body["error"])

    def test_integration_settings_values_and_partial_updates(self):
        for key, values in (("ai_provider", ("none", "openai", "anthropic", "google", "other")),
                            ("mcp_access", ("disabled", "read-only", "read-write"))):
            for value in values:
                with self.subTest(key=key, value=value):
                    status, _, settings = self.request("POST", "/api/settings", {key: value})
                    self.assertEqual(status, 200)
                    self.assertEqual(settings[key], value)
                    self.assertEqual(self.request("GET", "/api/data")[2]["settings"], settings)
        status, _, settings = self.request("POST", "/api/settings", {
            "timezone": "America/New_York", "language": "de",
            "ai_provider": "openai", "mcp_access": "read-only",
        })
        self.assertEqual(status, 200)
        self.assertEqual(settings, {"timezone": "America/New_York", "language": "de", "theme": "dark",
                                    "ai_provider": "openai", "mcp_access": "read-only"})
        self.request("POST", "/api/settings", {"language": "en"})
        self.assertEqual(self.request("GET", "/api/data")[2]["settings"], {**settings, "language": "en"})

    def test_settings_validation_is_atomic(self):
        before = self.request("GET", "/api/data")[2]
        for key in ("ai_provider", "mcp_access", "language", "timezone", "theme"):
            for value in (None, True, 1, [], {}, "invalid value"):
                with self.subTest(key=key, value=value):
                    status, _, _ = self.request("POST", "/api/settings", {key: value})
                    self.assertEqual(status, 400)
                    self.assertEqual(self.request("GET", "/api/data")[2], before)
        status, _, _ = self.request("POST", "/api/settings", {
            "language": "de", "ai_provider": "invalid", "unknown": "value",
        })
        self.assertEqual(status, 400)
        self.assertEqual(self.request("GET", "/api/data")[2], before)

    def test_integration_defaults_preserve_legacy_data(self):
        legacy = {"updated": "2026-01-01", "days": {"2026-01-01": {"note": "legacy"}},
                  "settings": {"timezone": "Europe/London", "language": "de", "legacy": "keep"},
                  "targets": {"kcal": 1900}, "favorites": [], "recent": []}
        db.write_data(self.db_path, legacy)
        data = self.request("GET", "/api/data")[2]
        self.assertEqual(data["settings"], {**legacy["settings"], "ai_provider": "none",
                                            "mcp_access": "disabled", "theme": "dark"})
        self.request("POST", "/api/settings", {"ai_provider": "google"})
        data = self.request("GET", "/api/data")[2]
        self.assertEqual(data["settings"], {**legacy["settings"], "ai_provider": "google",
                                            "mcp_access": "disabled", "theme": "dark"})
        self.assertEqual(data["days"], legacy["days"])
        self.assertEqual(data["targets"]["kcal"], 1900)

    def test_dashboard_accessible_with_credentials(self):
        for path in ("/", "/nutrition-overlay.html"):
            with self.subTest(path=path):
                conn = http.client.HTTPConnection("127.0.0.1", self.port)
                conn.request("GET", path, headers={"Cookie": self.cookie})
                response = conn.getresponse()
                html = response.read().decode()
                self.assertEqual(response.status, 200)
                self.assertTrue(response.getheader("Server").startswith("Fuel/0.1 "))
                self.assertRegex(html, r"apiGet\('/api/data'[,)]")
                self.assertIn('<span>Version</span><b>0.1</b>', html)
                conn.close()

    def test_search_normalizes_open_food_facts_results(self):
        payload = {"products": [{
            "product_name": "Plain Skyr", "brands": "Dairy Co", "code": "1234",
            "serving_size": "125 g",
            "nutriments": {"energy-kcal_100g": 63, "proteins_100g": 11,
                            "carbohydrates_100g": 4.1, "fat_100g": None},
        }]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=brandedfixture")
        self.assertEqual(status, 200)
        self.assertEqual(body, [{
            "name": "Plain Skyr", "brand": "Dairy Co", "code": "1234",
            "per100": {"kcal": 63.0, "protein": 11.0, "carbs": 4.1},
            "serving": {"g": 125.0},
        }])

    def test_partial_live_product_keeps_only_reported_nutrients(self):
        product = {"product_name": "Partial", "code": "12345", "nutriments": {
            "proteins_100g": "unknown", "carbohydrates_100g": "", "fat_100g": "0",
            "sugars_100g": False, "fiber_100g": -2, "saturated-fat_100g": 0.02,
            "sodium_100g": "1e308", "iron_100g": "0.00002", "calcium_100g": "NaN",
            "potassium_100g": 102, "magnesium_100g": "not reported",
        }}
        payload = {"status": 1, "product": product, "products": [product]}
        with patch("server.fetch_off", return_value=payload):
            for path in ("/api/product?code=12345", "/api/search?q=partialfixture"):
                status, _, reply = self.request("GET", path)
                self.assertEqual(status, 200)
                item = reply[0] if isinstance(reply, list) else reply
                self.assertEqual(item["per100"], {"fat": 0, "sat_fat": 0.02, "iron_mg": 0.02})
        self.assertEqual(server.normalize_off_product({"product_name": "Absent"})["per100"], {})

    def test_tsv_nutrient_precision_and_row_limits_unchanged(self):
        row = {"product_name": "Pear", "code": "12345", "energy-kcal_100g": "52",
               "proteins_100g": "0.4", "fat_100g": "0", "carbohydrates_100g": "12",
               "iron_100g": "0.00002", "fiber_100g": "0.18"}
        self.assertEqual(products.parse_product(row)["per100"],
                         dict(kcal=52, protein=0.4, carbs=12, fat=0, iron_mg=0, fiber=0.2))
        for invalid in [{"fat_100g": ""}, {"proteins_100g": "101"}, {"iron_100g": "1e308"}]:
            self.assertIsNone(products.parse_product({**row, **invalid}))

    def test_search_includes_non_barcode_generic_food_with_full_nutrients(self):
        payload = {"products": [{
            "product_name": "Banana", "code": "banana",
            "nutriments": {
                "energy-kcal_100g": 89, "proteins_100g": 1.1,
                "carbohydrates_100g": 22.8, "fat_100g": 0.3,
                "fiber_100g": 2.6, "potassium_100g": 0.358,
                "vitamin-c_100g": 0.0087,
            },
        }]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=banana")

        self.assertEqual(status, 200)
        self.assertEqual(body[0]["code"], "banana")
        self.assertEqual(body[0]["per100"], {
            "kcal": 89.0, "protein": 1.1, "carbs": 22.8, "fat": 0.3,
            "fiber": 2.6, "potassium_mg": 358.0, "vitamin_c_mg": 8.7,
        })

    def test_product_maps_open_food_facts_micronutrients(self):
        payload = {"status": 1, "product": {
            "product_name": "Fortified food", "code": "12345",
            "nutriments": {
                "energy-kcal_100g": 100, "proteins_100g": 4,
                "carbohydrates_100g": 12, "fat_100g": 3,
                "sodium_100g": 0.23, "sugars_100g": 5,
                "saturated-fat_100g": 1.5, "cholesterol_100g": 0.03,
                "calcium_100g": 0.12, "iron_100g": 0.0024,
                "magnesium_100g": 0.05, "zinc_100g": 0.0011,
                "vitamin-d_100g": 0.000005, "vitamin-b12_100g": 0.0000024,
            },
        }}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/product?code=12345")

        self.assertEqual(status, 200)
        self.assertEqual(body["per100"]["sodium_mg"], 230.0)
        self.assertEqual(body["per100"]["cholesterol_mg"], 30.0)
        self.assertEqual(body["per100"]["calcium_mg"], 120.0)
        self.assertEqual(body["per100"]["iron_mg"], 2.4)
        self.assertEqual(body["per100"]["magnesium_mg"], 50.0)
        self.assertEqual(body["per100"]["zinc_mg"], 1.1)
        self.assertEqual(body["per100"]["vitamin_d_ug"], 5.0)
        self.assertEqual(body["per100"]["vitamin_b12_ug"], 2.4)

    def test_search_error_object_gracefully_returns_generic_results(self):
        with patch("server.fetch_off", return_value={"error": "search failed"}):
            status, _, body = self.request("GET", "/api/search?q=banana")
        self.assertEqual(status, 200)
        self.assertEqual(body[0]["name"], "Banana")

    def test_search_uses_filtering_cgi_endpoint_not_v2(self):
        # /api/v2/search ignores search_terms (unfiltered listing, observed 2026-08-11).
        with patch("server.fetch_off", return_value={"products": []}) as fetch:
            status, _, _ = self.request("GET", "/api/search?q=banana")
        self.assertEqual(status, 200)
        path, params = fetch.call_args.args
        self.assertEqual(path, "/cgi/search.pl")
        self.assertEqual(params["search_terms"], "banana")
        self.assertEqual(params["search_simple"], "1")
        self.assertEqual(params["action"], "process")
        self.assertEqual(params["json"], "1")
        self.assertEqual(params["lc"], "en")

    def test_off_search_and_product_urls_use_app_language(self):
        self.request("POST", "/api/settings", {"language": "de"})
        with patch("server.fetch_off", return_value={"products": []}) as fetch:
            status, _, _ = self.request("GET", "/api/search?q=locale-fixture")
        self.assertEqual(status, 200)
        self.assertEqual(fetch.call_args.args[1]["lc"], "de")

        self.request("POST", "/api/settings", {"language": "en"})
        product = {"status": 1, "product": {
            "product_name": "Fixture", "code": "123456",
            "nutriments": {"energy-kcal_100g": 1},
        }}
        with patch("server.fetch_off", return_value=product) as fetch:
            status, _, _ = self.request("GET", "/api/product?code=123456")
        self.assertEqual(status, 200)
        self.assertEqual(fetch.call_args.args[1]["lc"], "en")

    def test_search_cache_is_isolated_by_app_language(self):

        def localized_payload(_path, params):
            return {"products": [{
                "product_name": f"Result {params['lc']}", "code": "9876",
                "nutriments": {"energy-kcal_100g": 1},
            }]}

        with patch("server.fetch_off", side_effect=localized_payload) as fetch:
            self.request("POST", "/api/settings", {"language": "de"})
            _, _, german = self.request("GET", "/api/search?q=cache-locale-fixture")
            self.request("POST", "/api/settings", {"language": "en"})
            _, _, english = self.request("GET", "/api/search?q=cache-locale-fixture")

        self.assertEqual(german[0]["name"], "Result de")
        self.assertEqual(english[0]["name"], "Result en")
        self.assertEqual(fetch.call_count, 2)

    def test_unknown_product_returns_404_without_caching_failure(self):
        with patch("server.fetch_off", return_value={"status": 0}) as fetch:
            status, _, body = self.request("GET", "/api/product?code=999")
            second_status, _, _ = self.request("GET", "/api/product?code=999")
        self.assertEqual(status, 404)
        self.assertEqual(second_status, 404)
        self.assertEqual(body["error"], "product not found")
        self.assertEqual(fetch.call_count, 2)

    def test_external_search_404_keeps_generic_foods_but_product_404_stays_missing(self):
        for path, expected in [("/api/search?q=banana", 200), ("/api/product?code=999999990001", 404)]:
            error = urllib.error.HTTPError("https://example.test", 404, "missing", {}, io.BytesIO())
            with self.subTest(path=path), patch("server.urllib.request.urlopen", side_effect=error) as fetch:
                status, _, body = self.request("GET", path)
                self.assertEqual(status, expected)
                if expected == 200:
                    self.assertEqual(body[0]["name"], "Banana")
                self.assertEqual(fetch.call_count, 1)
                self.assertTrue(error.closed)

    def test_off_failure_gracefully_returns_generic_results(self):
        with patch("server.fetch_off", side_effect=server.OffUnavailable("down")):
            status, _, body = self.request("GET", "/api/search?q=banana")
        self.assertEqual(status, 200)
        self.assertEqual(body[0]["name"], "Banana")

    def test_recent_items_are_deduplicated_capped_and_newest_first(self):
        for index in range(10):
            item = {"name": f"Food {index}", "code": str(index), "qty": "100 g",
                    "kcal": index, "protein": index, "carbs": index, "fat": index}
            status, _, data = self.request(
                "POST", "/api/meals",
                {"date": "2026-08-11", "meal": {"name": item["name"], "items": [item]}})
            self.assertEqual(status, 200)
        duplicate = {"name": "Food 5", "code": "5", "qty": "50 g", "kcal": 2.5,
                     "protein": 2.5, "carbs": 2.5, "fat": 2.5, "serving": 50}
        _, _, data = self.request(
            "POST", "/api/meals",
            {"date": "2026-08-11", "meal": {"name": "Food 5", "items": [duplicate]}})
        self.assertEqual(len(data["recent"]), 8)
        self.assertEqual([item["name"] for item in data["recent"][:3]], ["Food 5", "Food 9", "Food 8"])
        self.assertEqual(data["recent"][0]["qty"], "50 g")

    def test_override_flag_round_trips_in_meal_and_recent_item(self):
        item = {"name": "Adjusted food", "qty": "80 g", "kcal": 100, "protein": 20,
                "carbs": 4, "fat": 2, "override": True}
        status, _, data = self.request(
            "POST", "/api/meals",
            {"date": "2026-08-11", "meal": {"name": "Adjusted food", "items": [item]}})
        self.assertEqual(status, 200)
        self.assertTrue(data["days"]["2026-08-11"]["meals"][0]["items"][0]["override"])
        self.assertTrue(data["recent"][0]["override"])


class GenericFoodSearchTests(AuthenticatedServerMixin, unittest.TestCase):
    def test_catalog_update_is_atomic_and_served_by_text_and_barcode(self):
        class Export(io.BytesIO):
            status = 200
            def getheader(self, name):
                return {"Last-Modified": "Sat, 26 Dec 2026 10:05:04 GMT",
                        "Content-Length": str(len(self.getvalue()))}[name]

        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, FUEL_CATALOG_DIR=tmp):
            directory = Path(tmp)
            target = directory / products.CATALOG
            code = "04184188"
            before = products.current_snapshot()
            self.assertEqual(self.request("GET", "/static/austria.json", authenticated=False)[1]["ETag"], before[3])
            # Reuse public GTINs and store tags, synthetic macro values only.
            fields = [*build_austria.FIELDS, "countries_tags", "categories_tags", "data_quality_errors_tags"]
            template = dict.fromkeys(fields, "")
            template.update({"quantity": "150 g", "energy-kcal_100g": "87", "countries_tags": "en:austria",
                             "proteins_100g": "5", "fat_100g": "3", "carbohydrates_100g": "10",
                             "product_name": "Test food"})
            def line(record):
                return "\t".join(record[k] for k in fields) + "\n"
            body = "\t".join(fields) + "\n"
            body += "".join(line({**template, "code": key, "stores": ",".join(food["stores"])})
                            for key, food in before[1].items())
            with patch("update_catalog.http.client.HTTPSConnection") as https, patch("update_catalog.time") as clock:
                clock.time.return_value = 1798393104
                conn = https.return_value
                conn.getresponse.return_value = Export(gzip.compress(body.encode()))
                self.assertEqual(update_catalog.refresh(directory), len(before[1]))
                self.assertEqual(conn.request.call_args.args, ("GET", update_catalog.EXPORT))
                self.assertIn("If-Modified-Since", conn.request.call_args.kwargs["headers"])
                saved = target.read_bytes()
                self.assertEqual(self.request("GET", "/api/product?code=" + code)[2]["name"], "Test food")
                status, headers, data = self.request("GET", "/static/austria.json", authenticated=False)
                self.assertEqual(status, 200)
                self.assertNotEqual(headers["ETag"], before[3])
                self.assertEqual(data["products"][code]["per100"]["kcal"], 87)
                client = http.client.HTTPConnection("127.0.0.1", self.port)
                try:
                    client.request("GET", "/static/austria.json", headers={"If-None-Match": headers["ETag"]})
                    self.assertEqual(client.getresponse().status, 304)
                finally:
                    client.close()
                for bad in (b"not gzip", gzip.compress(body.encode())[:-9],
                            gzip.compress(("\n".join(body.splitlines()[:100])+"\n").encode())):
                    reply = Export(bad)
                    with self.assertRaises((ValueError, OSError, EOFError)):
                        update_catalog.publish(directory, reply, before)
                    self.assertEqual(target.read_bytes(), saved)
                with self.assertRaises(ValueError):
                    update_catalog.publish(directory, Export(b"old"), products.current_snapshot())
                reply = Export()
                reply.status = 304
                conn.getresponse.return_value = reply
                self.assertIsNone(update_catalog.refresh(directory))
                self.assertEqual(target.read_bytes(), saved)
                target.write_bytes(saved.replace(b"Test food", b"Tampered", 1))
                self.assertEqual(products.current_snapshot()[3], before[3])
                with self.assertRaises(ValueError):
                    update_catalog.refresh(directory)
                self.assertEqual(list(directory.iterdir()), [target])

    def test_austrian_barcodes_without_network_and_private_override(self):
        path = "/api/product?code=04184188"
        self.assertEqual(self.request("GET", path, authenticated=False)[0], 401)
        with patch("server.fetch_off", side_effect=AssertionError("unexpected upstream request")):
            item = self.request("GET", path)[2]
            self.assertEqual(item["stores"], ["SPAR"])
            self.assertEqual(item["quantity"], "130 g")
            self.assertEqual(item["per100"]["kcal"], 377)
            private = {k: item[k] for k in ("foodId", "name", "brand", "code", "per100")}
            private.update(name="My pesto", serving={"g": 12})
            req = {"foodId": item["foodId"], "expected": None, "food": private}
            self.assertEqual(self.request("POST", "/api/my-foods", req)[0], 200)
            self.assertEqual(self.request("GET", path)[2], private)
            self.assertEqual(products.austria()["04184188"], item)

    def test_local_products_are_separate_and_precede_network(self):
        source = self.db_path.with_name("products.tsv")
        destination = Path(str(self.db_path) + ".products.sqlite3")
        source.write_text(
            "code\tproduct_name\tbrands\tcountries_tags\tenergy-kcal_100g\tproteins_100g\t"
            "carbohydrates_100g\tfat_100g\tsodium_100g\n"
            "00123456\tÄpfel Bowl\tFarm\ten:germany,en:austria\t175\t4\t22\t5\t0.2\n"
            "00123456\tDuplicate\tFarm\ten:austria\t100\t1\t1\t1\t0\n"
            "1001\tNot local\tFarm\ten:france\t100\t1\t1\t1\t0\n"
            "1002\tInvalid\tFarm\ten:austria\tNaN\t1\t1\t1\t0\n"
            "1003\tIncomplete\tFarm\ten:austria\t100\t\t1\t1\t0\n")
        path = "/api/products?q=apfel%20fa"
        self.assertEqual(self.request("GET", path, authenticated=False)[0], 401)
        self.assertEqual(self.request("GET", path)[2], [])
        self.assertEqual(products.build(source, destination, "en:austria"), 1)
        with self.assertRaises(FileExistsError):
            products.build(source, destination)
        with patch("server.fetch_off", side_effect=AssertionError("unexpected network")):
            found = self.request("GET", path)[2]
            self.assertEqual(len(found), 1)
            self.assertEqual(found[0]["code"], "00123456")
            self.assertEqual(found[0]["per100"]["sodium_mg"], 200)
            self.assertEqual(self.request("GET", "/api/product?code=00123456")[2], found[0])
        self.assertNotIn("Äpfel Bowl", str(db.read_data(self.db_path)))
        personal = {**found[0], "name": "Custom", "serving": {"g": 120}}
        del personal["source"]
        request = {"foodId": personal["foodId"], "expected": None, "food": personal}
        self.assertEqual(self.request("POST", "/api/my-foods", request)[0], 200)
        destination.unlink()
        self.assertEqual(products.build(source, destination), 2)
        self.assertEqual(self.request("GET", "/api/product?code=00123456")[2], personal)

    def test_personal_food_compare_update_snapshot_and_remove(self):
        path = "/api/my-foods"
        item = {"foodId": "custom:test", "name": "Bowl", "code": "", "brand": "",
                "per100": {"kcal": 300, "protein": 15, "fat": 6, "carbs": 40}, "serving": {"g": 250},
                "recipe": {"yield": 250, "ingredients": [{"name": "Oats", "g": 100}]}}
        payload = {"foodId": item["foodId"], "expected": None, "food": item}
        self.assertEqual(self.request("POST", path, payload, authenticated=False)[0], 401)
        for invalid in [{"name": ""}, {"code": "00123456"}, {"recipe": {}}, {"serving": {"g": 0}},
                        {"per100": {**item["per100"], "protein": -1}}]:
            self.assertEqual(self.request("POST", path, {**payload, "food": {**item, **invalid}})[0], 400)
        self.assertEqual(self.request("POST", path, payload)[2], {"myFoods": [item]})
        self.assertEqual(self.request("POST", path, payload)[0], 409)
        self.request("POST", "/api/meals", {"date": "2026-03-10", "meal": {"name": "Breakfast", "items": [item]}})
        saved = backups.create(self.db_path, server.validate_snapshot)
        self.assertEqual(backups.read(saved, server.validate_snapshot, snapshot=True)["myFoods"], [item])
        edited = {**item, "name": "Morning bowl"}
        self.assertEqual(self.request("POST", path, {**payload, "food": edited, "expected": item})[0], 200)
        self.assertEqual(self.request("POST", path, {**payload, "food": None, "expected": item})[0], 409)
        self.assertEqual(self.request("POST", path, {**payload, "food": None, "expected": edited})[0], 200)
        data = db.read_data(self.db_path)
        self.assertEqual(data["myFoods"], [])
        self.assertEqual(data["days"]["2026-03-10"]["meals"][0]["items"][0], item)

    @staticmethod
    def product(name, code, brand=None):
        product = {
            "product_name": name,
            "code": code,
            "nutriments": {
                "energy-kcal_100g": 100,
                "proteins_100g": 5,
                "carbohydrates_100g": 10,
                "fat_100g": 2,
            },
        }
        if brand is not None:
            product["brands"] = brand
        return product

    def test_banana_curated_food_precedes_branded_off_results(self):
        payload = {"products": [
            self.product("Yogurt Bnine BANANA", "111", "Bnine"),
            self.product("Banana chips", "222", "Crunch Co"),
        ]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=banana")
        self.assertEqual(status, 200)
        self.assertEqual(body[0]["name"], "Banana")
        self.assertEqual(body[0]["code"], "")
        self.assertEqual(body[0]["brand"], "")
        self.assertEqual(body[0]["per100"]["kcal"], 89.0)
        self.assertEqual(body[0]["serving"]["g"], 118.0)
        self.assertEqual([item["code"] for item in body[1:]], ["111", "222"])

    def test_apfel_curated_food_precedes_branded_off_results(self):
        payload = {"products": [
            self.product("Apfelmus", "a1", "Obstland"),
        ]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=apfel")
        self.assertEqual(status, 200)
        self.assertEqual(body[0]["name"], "Apple")

    def test_milch_curated_food_precedes_branded_off_results(self):
        payload = {"products": [
            self.product("Soja Milch", "m1", "Alpro"),
        ]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=milch")
        self.assertEqual(status, 200)
        self.assertTrue(body[0]["name"].startswith("Milk"))

    def test_chicken_query_uses_english_curated_name(self):
        payload = {"products": [
            self.product("Chicken slices", "c1", "Branded Foods"),
        ]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=chicken")
        self.assertEqual(status, 200)
        self.assertEqual(body[0]["name"], "Chicken breast (cooked)")
        self.assertEqual(body[0]["code"], "")

    def test_erdbeeren_query_uses_german_curated_name(self):
        payload = {"products": [
            self.product("Erdbeerjoghurt", "e1", "Branded Foods"),
        ]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=erdbeeren")
        self.assertEqual(status, 200)
        self.assertEqual(body[0]["name"], "Strawberries")

    def test_no_curated_match_returns_only_off_results(self):
        payload = {"products": [self.product("Kaugummi Extra", "111", "Extra")]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=kaugummi")
        self.assertEqual(status, 200)
        self.assertEqual([item["code"] for item in body], ["111"])

    def test_duplicate_codes_appear_once(self):
        payload = {"products": [
            self.product("Banana", "dup"),
            self.product("Banana duplicate", "dup", "Brand"),
        ]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=banana")
        self.assertEqual(status, 200)
        self.assertEqual([item["code"] for item in body], ["dup"])


class GenericFoodsUnitTests(unittest.TestCase):
    def test_austrian_snapshot_keys_and_values(self):
        rows = products.austria()
        self.assertEqual(len(rows), 7270)
        self.assertEqual(sum(bool(row["stores"]) for row in rows.values()), 700)
        for code, row in rows.items():
            self.assertTrue(build_austria.valid_gtin(code))
            self.assertEqual(code, row["code"])
            self.assertEqual(row["foodId"], "barcode:" + code)
            self.assertEqual(row["market"], "AT")
            self.assertTrue(set(row["stores"]) <= {"BILLA", "SPAR", "Hofer", "Lidl"})
            self.assertTrue({"protein", "fat", "carbs", "kcal"} <= row["per100"].keys())
            self.assertTrue(all(0 <= server.finite_number(v) for v in row["per100"].values()))
            server.validate_item(row)

    def test_austrian_export_requires_country_mass_and_usable_label(self):
        fields = [*build_austria.FIELDS, "countries_tags", "categories_tags", "data_quality_errors_tags"]
        row = dict.fromkeys(fields, "")
        row.update(code="04184188", product_name="Test", brands="Lidl", stores="Billa Plus,Hofer KG",
                   quantity="1 kg", countries_tags="en:germany,en:austria", proteins_100g="5",
                   fat_100g="3", carbohydrates_100g="10", **{"energy-kcal_100g": "87"})
        self.assertEqual(build_austria.select(row)["stores"], ["BILLA", "Hofer"])
        for invalid in [{"code": "04184189"}, {"quantity": "200 ml"}, {"quantity": ""},
                        {"categories_tags": "en:beverages"}, {"data_quality_errors_tags": "flag"},
                        {"fat_100g": "100"}, {"sugars_100g": "55"}, {"energy-kcal_100g": "950"}]:
            self.assertIsNone(build_austria.select({**row, **invalid}))
        with tempfile.TemporaryDirectory() as d:
            source = Path(d) / "sample.tsv"
            samples = [{**row, "countries_tags": "en:australia", "product_name": "Wrong"}, row, row]
            source.write_text("\t".join(fields) + "\n" + "".join(
                "\t".join(record[k] for k in fields) + "\n" for record in samples))
            records = build_austria.extract(source)
            self.assertEqual(list(records), ["04184188"])
            self.assertEqual(records["04184188"]["name"], "Test")

    def test_every_generic_food_uses_app_language_for_its_display_name(self):
        for food in GENERIC_FOODS:
            german_alias = food["aliases_de"][0]
            english_alias = food["aliases_en"][0]
            with self.subTest(food=food["name"], app_language="de", query=english_alias):
                self.assertEqual(find_generic_foods(english_alias, language="de")[0]["name"], food["name"])
            with self.subTest(food=food["name"], app_language="en", query=german_alias):
                self.assertEqual(find_generic_foods(german_alias, language="en")[0]["name"], food["name_en"])

    def test_chicken_query_uses_english_name(self):
        self.assertEqual(find_generic_foods("chicken")[0]["name"], "Chicken breast (cooked)")

    def test_milch_query_uses_german_name(self):
        self.assertEqual(find_generic_foods("milch", language="de")[0]["name"], "Milch (Vollmilch 3,5%)")

    def test_milk_query_uses_english_name(self):
        self.assertEqual(find_generic_foods("milk")[0]["name"], "Milk (whole, 3.5%)")

    def test_apple_queries_use_matching_language(self):
        self.assertEqual(find_generic_foods("apfel")[0]["name"], "Apple")
        self.assertEqual(find_generic_foods("apple")[0]["name"], "Apple")

    def test_partial_token_matches(self):
        self.assertEqual(find_generic_foods("banan")[0]["name"], "Banana")

    def test_plural_matches(self):
        self.assertEqual(find_generic_foods("bananen")[0]["name"], "Banana")

    def test_umlaut_alias_matches(self):
        self.assertEqual(find_generic_foods("äpfel")[0]["name"], "Apple")

    def test_unknown_food_has_no_match(self):
        self.assertEqual(find_generic_foods("kaugummi"), [])

    def test_limit_is_respected(self):
        self.assertLessEqual(len(find_generic_foods("brot", limit=1)), 1)


class FetchOffRetryTests(unittest.TestCase):
    def test_live_response_is_bounded_complete_and_unambiguous(self):
        valid = b'{"products":[]}'
        def reply(raw, length=None):
            stream = io.BytesIO(raw)
            stream.headers = http.client.HTTPMessage()
            if length is not None:
                stream.headers["Content-Length"] = str(length)
            return stream

        for raw, length in [(b'{"product":{"fat":1,"fat":2}}', None), (valid, len(valid)+1),
                            (b'{"name":"\\ud800"}', None), (b'{"name":"\xff"}', None),
                            (valid.ljust(65), None), (valid, 65)]:
            replies = [reply(raw, length) for _ in range(2)]
            with self.subTest(length=length), patch("server.urllib.request.urlopen", side_effect=replies), \
                    patch("server.OFF_MAX_RESPONSE", 64), patch("server.time.sleep"):
                with self.assertRaises(server.OffUnavailable):
                    server.fetch_off("/fixture")
                self.assertTrue(all(r.closed for r in replies))

    def test_error_responses_close_before_retry_and_after_failure(self):
        errors = [urllib.error.HTTPError("https://example.test", 503, "busy", {}, io.BytesIO()) for _ in range(2)]
        with patch("server.urllib.request.urlopen", side_effect=errors), \
                patch("server.time.sleep", side_effect=lambda delay: self.assertTrue(errors[0].closed)):
            with self.assertRaises(server.OffUnavailable):
                server.fetch_off("/fixture")
        self.assertTrue(all(e.closed for e in errors))

    def test_retries_once_after_transient_failure(self):
        responses = [urllib.error.URLError("down"), io.BytesIO(b'{"products": []}')]
        responses[1].headers = http.client.HTTPMessage()
        with patch("server.urllib.request.urlopen", side_effect=responses) as urlopen, \
                patch("server.time.sleep") as sleep:
            self.assertEqual(server.fetch_off("/cgi/search.pl"), {"products": []})
        self.assertEqual(urlopen.call_count, 2)
        sleep.assert_called_once_with(1.5)

    def test_404_is_not_retried(self):
        error = urllib.error.HTTPError("https://example.test", 404, "missing", {}, None)
        with patch("server.urllib.request.urlopen", side_effect=error) as urlopen, \
                patch("server.time.sleep") as sleep:
            with self.assertRaises(server.OffNotFound):
                server.fetch_off("/missing")
        self.assertEqual(urlopen.call_count, 1)
        sleep.assert_not_called()
        self.assertTrue(error.closed)


class BackupTests(unittest.TestCase):
    def test_startup_preserves_orphan_sidecars_before_opening_sqlite(self):
        def refused(path):
            with patch("sys.argv", ["server.py", "--db", str(path)]), \
                    patch("sys.stderr", io.StringIO()) as stderr, patch("server.make_server") as make, \
                    patch("db.initialize_database") as initialize:
                with self.assertRaises(SystemExit) as failure:
                    server.main()
                self.assertEqual(failure.exception.code, 2)
                self.assertIn("symbolic link" if path.is_symlink() else "SQLite sidecars", stderr.getvalue())
                initialize.assert_not_called()
                make.assert_not_called()

        for suffix in backups.SIDECARS:
            target = self.root / ("new" + suffix + ".db")
            alias = self.root / ("alias" + suffix + ".db")
            alias.symlink_to(target)
            side = target.with_name(target.name + suffix)
            side.write_bytes(b"recovery fixture")
            refused(side)
            refused(target)
            refused(alias)
            self.assertFalse(target.exists())
            target.touch()
            refused(target)
            self.assertEqual(target.stat().st_size, 0)
            self.assertEqual(side.read_bytes(), b"recovery fixture")
            side.unlink()
            side.symlink_to(self.root / "missing")
            refused(alias)
            self.assertTrue(side.is_symlink())

    def test_startup_checks_existing_sidecars_but_allows_committed_wal(self):
        side = self.path.with_name(self.path.name + "-wal")
        side.symlink_to(self.root / "missing")
        with self.assertRaises(ValueError), backups.writer_lock(self.path):
            self.fail("unexpected writer")
        self.assertTrue(side.is_symlink())
        side.unlink()
        with db.database(self.path) as conn:
            conn.execute("PRAGMA wal_autocheckpoint=0")
            db.write_data(self.path, self.data)
            self.assertGreater(side.stat().st_size, 0)
            with backups.writer_lock(self.path):
                self.assertEqual(db.read_data(self.path), self.data)

    def test_writer_lock_blocks_second_server_but_not_manual_backup(self):
        alias = self.root / "alias.db"
        alias.symlink_to(self.path)
        parent = self.root / "linked-directory"
        parent.symlink_to(self.root, target_is_directory=True)
        with backups.writer_lock(self.path), backups.database_lock(self.path):
            lock = self.root / "sample.db.server.lock"
            self.assertEqual(stat.S_IMODE(lock.stat().st_mode), 0o600)
            inode = lock.stat().st_ino
            for path in (self.path, alias, parent / self.path.name):
                with self.subTest(path=path), patch("sys.argv", ["server.py", "--db", str(path)]), \
                        patch("sys.stderr", io.StringIO()) as stderr, patch("server.make_server") as make:
                    with self.assertRaises(SystemExit) as failure:
                        server.main()
                    self.assertEqual(failure.exception.code, 2)
                    self.assertIn("symbolic link" if path == alias else "writer lock", stderr.getvalue())
                    make.assert_not_called()
            with backups.database_lock(self.path):
                snapshot = backups.create(self.path, self.validate)
            self.assertEqual(backups.read(snapshot, self.validate, snapshot=True), self.data)
            with self.assertRaises(ValueError):
                backups.restore(self.path, snapshot, self.validate)
            with backups.writer_lock(self.root / "other.db"):
                self.assertEqual(db.read_data(self.path), self.data)
        with backups.writer_lock(alias):
            self.assertEqual(lock.stat().st_ino, inode)

    def test_writer_lock_refuses_unsafe_files_without_replacing_them(self):
        lock = self.root / "sample.db.server.lock"
        def refused():
            with self.assertRaises((ValueError, OSError)), backups.writer_lock(self.path):
                self.fail("unexpected writer")
        lock.symlink_to(self.path)
        refused()
        self.assertTrue(lock.is_symlink())
        lock.unlink()
        lock.write_bytes(b"other file")
        lock.chmod(0o600)
        refused()
        self.assertEqual(lock.read_bytes(), b"other file")
        lock.write_bytes(b"")
        lock.chmod(0o644)
        refused()
        lock.chmod(0o600)
        alias = self.root / "second"
        alias.hardlink_to(lock)
        refused()
        alias.unlink()
        alias.hardlink_to(self.path)
        refused()
        self.assertEqual(db.read_data(self.path), self.data)

    def test_conflicting_restore_rolls_back_document_and_receipt_reset(self):
        data = {**self.data, "Extension": 1, "extension": 2}
        source = backups.publish(data, self.root / "source.sqlite3", self.validate)
        for policy in ("IGNORE", "REPLACE"):
            with self.subTest(policy=policy):
                target = self.root / f"{policy}.db"
                db.initialize_database(target)
                with closing(sqlite3.connect(target)) as conn, conn:
                    conn.execute("DROP TABLE meta")
                    conn.execute(f"CREATE TABLE meta (key TEXT COLLATE NOCASE PRIMARY KEY ON CONFLICT {policy}, "
                                 "value_json TEXT NOT NULL)")
                generation, _ = db.sync_state(target)
                db.write_data(target, self.data, receipt=("id", "digest"))
                with self.assertRaises(sqlite3.IntegrityError):
                    backups.restore(target, source, self.validate)
                self.assertEqual(db.read_data(target), self.data)
                self.assertEqual(db.sync_state(target, "id"), (generation, "digest"))
                safety, = backups.directory(target).glob("before-restore-*.sqlite3")
                self.assertEqual(backups.read(safety, self.validate, snapshot=True), self.data)
        fresh = self.root / "fresh.db"
        backups.restore(fresh, source, self.validate)
        self.assertEqual(db.read_data(fresh), data)

    def test_duplicate_receipt_cannot_be_ignored_or_replaced_inside_a_write(self):
        for policy in ("IGNORE", "REPLACE"):
            with self.subTest(policy=policy):
                with closing(sqlite3.connect(self.path)) as conn, conn:
                    conn.execute("DROP TABLE IF EXISTS sync_log")
                    conn.execute(f"CREATE TABLE sync_log (id TEXT PRIMARY KEY ON CONFLICT {policy}, "
                                 "digest TEXT NOT NULL)")
                generation, _ = db.sync_state(self.path)
                db.write_data(self.path, self.data, receipt=("id", "first"))
                with self.assertRaises(sqlite3.IntegrityError):
                    db.write_data(self.path, {**self.data, "days": {}}, receipt=("id", "other"))
                with self.assertRaises(sqlite3.IntegrityError):
                    db.record_decline(self.path, "id", "other", can_commit=lambda: True)
                self.assertEqual(db.read_data(self.path), self.data)
                self.assertEqual(db.sync_state(self.path, "id"), (generation, "first"))

    def test_restore_invalidates_queues_and_excludes_receipts(self):
        generation, _ = db.sync_state(self.path)
        db.write_data(self.path, self.data, receipt=("id", "digest"))
        with self.assertRaises(ValueError):
            db.write_data(self.path, {**self.data, "bad": float("inf")}, receipt=("failed", "digest"))
        self.assertIsNone(db.sync_state(self.path, "failed")[1])
        snapshot = backups.create(self.path, self.validate)
        backups.restore(self.path, snapshot, self.validate)
        current, previous = db.sync_state(self.path, "id")
        self.assertNotEqual(generation, current)
        self.assertIsNone(previous)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "sample.db"
        self.folder = backups.directory(self.path)
        self.validate = server.validate_snapshot
        self.data = server.default_data()
        self.data["days"] = {"2026-01-03": {"note": "Äpfel", "meals": [{"name": "Fruit"}]}}
        db.write_data(self.path, self.data)

    def test_writer_lock_is_never_a_diary_destination(self):
        lock = self.root / "sample.db.server.lock"
        alias = self.root / "renamed.db"
        alias.symlink_to(lock)
        incoming = self.root / "sample.json"
        incoming.write_text('{"days":{}}', encoding="utf-8")
        snapshot = backups.create(self.path, self.validate)
        for exists in (False, True):
            if exists:
                with backups.writer_lock(self.path):
                    pass
            for path in (lock, alias):
                with self.assertRaises(ValueError), backups.writer_lock(path):
                    self.fail("reserved name accepted")
                with self.assertRaises(ValueError):
                    backups.restore(path, snapshot, self.validate)
                for force in (False, True):
                    with self.assertRaises(ValueError):
                        migrate.migrate(incoming, path, force)
            self.assertEqual(lock.exists(), exists)
            if exists:
                self.assertEqual(lock.read_bytes(), b"")
        with backups.writer_lock(self.path):
            self.assertEqual(db.read_data(self.path), self.data)

    def test_server_refuses_diary_file_symlinks_before_creating_state(self):
        for target in (self.path, self.root / "missing.db"):
            alias = self.root / ("alias-" + target.name)
            alias.symlink_to(target.name)
            before = target.read_bytes() if target.exists() else None
            for keep in ("0", "7"):
                for args in ([], ["--db", str(alias)]):
                    with self.subTest(target=target, keep=keep, args=args), \
                            patch.dict(os.environ, FUEL_DB_FILE=str(alias)), \
                            patch("sys.argv", ["server.py", "--backup-keep", keep, *args]), \
                            patch("sys.stderr", io.StringIO()) as stderr, \
                            patch("server.make_server") as make, patch("backups.writer_lock") as lock:
                        with self.assertRaises(SystemExit) as failure:
                            server.main()
                        self.assertEqual(failure.exception.code, 2)
                        self.assertIn("symbolic link", stderr.getvalue())
                        lock.assert_not_called()
                        make.assert_not_called()
                        self.assertEqual(alias.readlink(), Path(target.name))
                        self.assertEqual(target.read_bytes() if target.exists() else None, before)

    def test_precreated_empty_diary_is_ready_for_backup_before_listening(self):
        target = self.root / "empty.db"
        target.touch()

        def check_ready(*args):
            self.assertIsNone(backups.daily(target, self.validate, 7))
            snapshot = backups.create(target, self.validate)
            self.assertEqual(backups.read(snapshot, self.validate, snapshot=True)["days"], {})
            return Mock(server_port=8123)

        with patch("sys.argv", ["server.py", "--db", str(target), "--backup-keep", "0"]), \
                patch("server.make_server", side_effect=check_ready) as make:
            server.main()
            make.assert_called_once()

    def test_wrong_diary_layout_is_refused_before_listening_or_enabling_wal(self):
        good = backups.create(self.path, self.validate)
        foreign = "CREATE TABLE products (code TEXT, item TEXT)"
        no_tables = "PRAGMA user_version=1"
        for index, change in enumerate((
                foreign, no_tables,
                "DROP TABLE days", "DROP TABLE profile", "DROP TABLE meta",
                "ALTER TABLE days ADD COLUMN legacy TEXT DEFAULT 'keep'",
                "ALTER TABLE meta RENAME COLUMN key TO legacy",
                "ALTER TABLE profile ADD COLUMN legacy AS (id + 1)",
                "DROP TABLE days; CREATE TABLE days (date TEXT, value_json AS ('{}'))",
                "CREATE TABLE sqliteXlocal (note TEXT)",
                "CREATE INDEX custom ON days(value_json)",
                "CREATE VIEW extra AS SELECT * FROM days",
                "CREATE TRIGGER extra AFTER INSERT ON days BEGIN SELECT 1; END",
                "DROP TABLE profile; CREATE VIEW profile AS SELECT 1 AS id, '{}' AS value_json",
                "CREATE TABLE sync_log (digest TEXT, id TEXT)")):
            with self.subTest(change=change):
                path = self.root / f"wrong-{index}.db"
                if change not in (foreign, no_tables):
                    db.write_data(path, self.data)
                self.assert_rejected_diary(path, change, good)

    def assert_rejected_diary(self, path, change, good):
        with closing(sqlite3.connect(path)) as conn:
            conn.execute("PRAGMA journal_mode=DELETE")
            conn.executescript(change)
            self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
        original = path.read_bytes()
        with patch("sys.argv", ["server.py", "--db", str(path), "--backup-keep", "0"]), \
                patch("sys.stderr", io.StringIO()) as stderr, patch("server.make_server") as make:
            make.side_effect = AssertionError("opened an unsupported diary")
            with self.assertRaises(SystemExit) as failure:
                server.main()
            self.assertEqual(failure.exception.code, 2)
            self.assertIn("cannot open live diary", stderr.getvalue())
            make.assert_not_called()
        for action in (db.initialize_database, db.read_data, db.sync_state,
                       lambda p: db.write_data(p, self.data, reset_sync=True),
                       lambda p: backups.create(p, self.validate),
                       lambda p: backups.restore(p, good, self.validate)):
            with self.assertRaises(sqlite3.DatabaseError):
                action(path)
            self.assertEqual(path.read_bytes(), original)
            backups.check_sidecars(path, standalone=True)
        self.assertEqual(list(backups.directory(path).iterdir()), [])

    def test_ambiguous_receipt_storage_blocks_startup_backup_and_in_place_restore(self):
        good = backups.create(self.path, self.validate)
        for index, change in enumerate((
                "UPDATE sync_log SET id=CAST(id AS BLOB) WHERE id!='generation'",
                "UPDATE sync_log SET id=NULL WHERE id!='generation'",
                "DELETE FROM sync_log WHERE id='generation'",
                "UPDATE sync_log SET digest=CAST(digest AS BLOB) WHERE id='generation'",
                "UPDATE sync_log SET digest=lower(hex(randomblob(15))) WHERE id='generation'",
                "UPDATE sync_log SET digest=replace(hex(zeroblob(16)), '0', 'z') WHERE id='generation'",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id TEXT, digest TEXT NOT NULL)",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id TEXT, digest TEXT, PRIMARY KEY(id,digest))",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id INTEGER PRIMARY KEY, digest TEXT NOT NULL)",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id TEXT PRIMARY KEY, digest TEXT)",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id TEXT PRIMARY KEY, digest INTEGER NOT NULL)",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE)",
                "DROP TABLE sync_log; CREATE TABLE sync_log (id TEXT COLLATE NOCASE PRIMARY KEY, digest TEXT NOT NULL)")):
            with self.subTest(change=change):
                path = self.root / f"receipts-{index}.db"
                db.write_data(path, self.data)
                db.sync_state(path)
                db.record_decline(path, "mcp:example:" + "1"*32, "f"*64, can_commit=lambda: True)
                self.assert_rejected_diary(path, change, good)

    def test_empty_receipt_table_and_indexed_identity_checks(self):
        with closing(sqlite3.connect(self.path)) as conn:
            conn.execute("CREATE TABLE sync_log (id TEXT PRIMARY KEY, digest TEXT NOT NULL)")
            db.require_diary(conn)
            self.assertEqual(conn.execute("SELECT * FROM sync_log").fetchall(), [])
            generation, _ = db.sync_state(self.path)
            with conn:
                conn.executemany("INSERT INTO sync_log VALUES (?, ?)",
                                 ((f"{i:032x}", "a"*64) for i in range(10000)))
            # Interrupt a full scan, but leave ample room for indexed probes.
            conn.set_progress_handler(lambda: 1, 10000)
            db.require_diary(conn)
            conn.set_progress_handler(None, 0)
        self.assertEqual(db.sync_state(self.path, "0"*32), (generation, "a"*64))

    def test_extra_snapshot_columns_block_restore_and_rotation_despite_valid_checksum(self):
        today = backups.daily(self.path, self.validate, 1)
        older = self.folder / "daily-2000-01-01.sqlite3"
        for table in ("days", "profile", "meta", "fuel_snapshot"):
            with self.subTest(table=table):
                older.write_bytes(today.read_bytes())
                older.chmod(0o600)
                with closing(sqlite3.connect(older)) as conn:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN legacy TEXT DEFAULT 'keep'")
                    self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                    self.assertEqual(conn.execute("SELECT checksum FROM fuel_snapshot").fetchone(),
                                     (backups.digest(db.read_document(conn)),))
                before = older.read_bytes()
                target = self.root / "replacement.db"
                with self.assertRaises(sqlite3.DatabaseError):
                    backups.restore(target, older, self.validate)
                self.assertFalse(target.exists())
                with self.assertRaises(sqlite3.DatabaseError):
                    backups.daily(self.path, self.validate, 1)
                self.assertEqual(older.read_bytes(), before)

    def test_renamed_snapshot_is_not_a_live_diary_even_before_first_request(self):
        source = backups.create(self.path, self.validate).rename(self.root / "renamed #1?.db")
        alias = self.root / "alias.db"
        alias.symlink_to(source)
        original = source.read_bytes()
        for path in (source, alias):
            with self.subTest(path=path), patch("sys.argv", ["server.py", "--db", str(path)]), \
                    patch("sys.stderr", io.StringIO()) as stderr, patch("server.make_server") as make:
                with self.assertRaises(SystemExit) as failure:
                    server.main()
                self.assertEqual(failure.exception.code, 2)
                self.assertIn("symbolic link" if path == alias else "--check-backup", stderr.getvalue())
                make.assert_not_called()
                self.assertEqual(source.read_bytes(), original)
                backups.check_sidecars(source, standalone=True)
        target = self.root / "restored.db"
        backups.restore(target, source, self.validate)
        self.assertEqual(db.read_data(target), self.data)
        self.assertTrue(db.sync_state(target)[0])
        self.assertEqual(source.read_bytes(), original)

    def test_diary_connections_preserve_snapshots_before_wal_or_sync_setup(self):
        incoming = self.root / "input.json"
        incoming.write_text('{"days":{}}', encoding="utf-8")
        for empty in (False, True):
            if empty:
                self.path = self.root / "empty.db"
                db.initialize_database(self.path)
            source = backups.create(self.path, self.validate)
            original = source.read_bytes()
            for operation in (db.initialize_database, db.has_data, db.read_data, db.sync_state,
                              lambda path: db.write_data(path, self.data),
                              lambda path: migrate.migrate(incoming, path)):
                with self.subTest(empty=empty, operation=operation):
                    with self.assertRaisesRegex(sqlite3.DatabaseError, "snapshot"):
                        operation(source)
                    self.assertEqual(source.read_bytes(), original)
                    backups.check_sidecars(source, standalone=True)
            backups.read(source, self.validate, snapshot=True)

    def test_snapshot_and_fresh_restore_publish_with_one_name(self):
        probe = self.root / "probe"
        probe.touch()
        if not backups._rename_new(probe, self.root / "moved"):
            self.skipTest("atomic no-replace rename unavailable on this filesystem")
        # Inspect the directory at the instant the final name becomes visible,
        # before any unlink or temporary-directory cleanup can mask an alias.
        published = []
        rename = backups._rename_new

        def observe(src, dst):
            self.assertTrue(rename(src, dst))
            self.assertFalse(src.exists())
            self.assertEqual(dst.stat().st_nlink, 1)
            published.append(dst)
            return True

        with patch("backups._rename_new", side_effect=observe):
            source = backups.daily(self.path, self.validate, 1)
            target = self.root / "recovered Ä.db"
            backups.restore(target, source, self.validate)
        self.assertEqual(published, [source, target])
        self.assertEqual(backups.daily(self.path, self.validate, 1), source)
        with backups.writer_lock(target):
            self.assertEqual(db.read_data(target), self.data)

    def test_publication_never_replaces_existing_name_even_on_fallback(self):
        for fallback in (False, True):
            with self.subTest(fallback=fallback), patch(
                "backups._rename_new", wraps=(lambda *_: False) if fallback else backups._rename_new
            ):
                target = self.root / f"snapshot-{fallback}"
                backups.publish(self.data, target, self.validate)
                self.assertEqual(backups.read(target, self.validate, snapshot=True), self.data)
                self.assertEqual(target.stat().st_nlink, 1)
                original = target.read_bytes()
                dangling = self.root / f"dangling-{fallback}"
                dangling.symlink_to(self.root / "absent")
                for occupied in (target, dangling):
                    with self.assertRaises(FileExistsError):
                        backups.publish(server.default_data(), occupied, self.validate)
                self.assertEqual(target.read_bytes(), original)
                self.assertTrue(dangling.is_symlink())
                self.assertFalse(dangling.exists())

    def test_publication_io_failure_does_not_retry_by_linking(self):
        target = self.root / "failed"
        with patch("backups._rename_new", side_effect=PermissionError), \
                patch("backups.os.link") as link, self.assertRaises(PermissionError):
            backups.publish(self.data, target, self.validate)
        link.assert_not_called()
        self.assertFalse(target.exists())

    def test_manual_snapshot_includes_wal_and_restores_to_new_and_existing(self):
        with db.database(self.path) as conn:
            conn.execute("PRAGMA wal_autocheckpoint=0")
            self.data["days"]["2026-01-03"]["weight"] = 72
            db.write_data(self.path, self.data)
            self.assertTrue(Path(str(self.path) + "-wal").exists())
            source = backups.create(self.path, self.validate)
        self.assertEqual(stat.S_IMODE(self.folder.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(source.stat().st_mode), 0o600)
        self.assertEqual(list(self.folder.iterdir()), [source])
        target = self.root / "fresh.db"
        self.assertIsNone(backups.restore(target, source, self.validate))
        self.assertEqual(db.read_data(target), self.data)
        empty = server.default_data()
        db.write_data(target, empty)
        safety = backups.restore(target, source, self.validate)
        self.assertEqual(db.read_data(target), self.data)
        self.assertEqual(backups.read(safety, self.validate, snapshot=True), empty)

    def test_restore_never_uses_a_sidecar_as_source_or_destination(self):
        for suffix in ("-wal", "-shm", "-journal"):
            for reverse in (False, True):
                with self.subTest(suffix=suffix, reverse=reverse):
                    folder = self.root / (str(reverse) + suffix)
                    folder.mkdir()
                    base = folder / "test.db"
                    side = folder / ("test.db" + suffix)
                    source, target = (base, side) if reverse else (side, base)
                    if not reverse:
                        db.write_data(target, server.default_data())
                    backups.publish(self.data, source, self.validate)
                    before = {p: p.read_bytes() for p in folder.iterdir()}
                    with patch("backups.sqlite3.connect", side_effect=AssertionError), self.assertRaises(ValueError):
                        backups.restore(target, source, self.validate)
                    self.assertEqual({p: p.read_bytes() for p in folder.iterdir()}, before)
                    self.assertEqual(backups.read(source, self.validate, snapshot=True), self.data)

    def test_orphan_or_linked_sidecars_block_publication_and_restore(self):
        source = backups.create(self.path, self.validate)
        other = self.root / "other"
        other.write_bytes(b"untouched")
        for suffix in ("-wal", "-shm", "-journal"):
            for kind in ("file", "dangling", "symlink", "hardlink"):
                with self.subTest(suffix=suffix, kind=kind):
                    target = self.root / "new.db"
                    side = self.root / ("new.db" + suffix)
                    if kind == "file":
                        side.write_bytes(b"orphan")
                    elif kind == "hardlink":
                        side.hardlink_to(other)
                    else:
                        side.symlink_to(other if kind == "symlink" else self.root / "missing")
                    try:
                        with self.assertRaises(ValueError):
                            backups.restore(target, source, self.validate)
                        with self.assertRaises(ValueError):
                            backups.publish(self.data, target, self.validate)
                        self.assertFalse(target.exists())
                        if kind != "file":
                            raw = self.path.read_bytes()
                            side = side.rename(self.root / (self.path.name + suffix))
                            with self.assertRaises(ValueError):
                                backups.restore(self.path, source, self.validate)
                            self.assertEqual(self.path.read_bytes(), raw)
                        self.assertEqual(other.read_bytes(), b"untouched")
                        self.assertFalse((self.root / "missing").exists())
                    finally:
                        side.unlink()

    def test_reserved_metadata_cannot_hide_behind_a_valid_snapshot_checksum(self):
        source = backups.create(self.path, self.validate)
        for key in ("days", "profile"):
            with self.subTest(key=key):
                with closing(sqlite3.connect(source)) as conn, conn:
                    conn.execute("INSERT INTO meta VALUES (?,?)", (key, '{"legacy":1}'))
                    self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                fresh = self.root / "restored.db"
                with self.assertRaises(sqlite3.DataError):
                    backups.restore(fresh, source, self.validate)
                self.assertFalse(fresh.exists())
                with closing(sqlite3.connect(source)) as conn, conn:
                    conn.execute("DELETE FROM meta WHERE key=?", (key,))
                with db.database(self.path) as conn:
                    conn.execute("INSERT INTO meta VALUES (?,?)", (key, '{"legacy":1}'))
                with self.assertRaises(sqlite3.DataError):
                    backups.create(self.path, self.validate)
                with self.assertRaises(sqlite3.DataError):
                    backups.restore(self.path, source, self.validate)
                self.assertEqual(list(self.folder.iterdir()), [source])
                db.write_data(self.path, self.data)

    def test_ambiguous_sqlite_rows_block_backups_and_restore_in_both_directions(self):
        good = backups.create(self.path, self.validate)
        cases = (("days", "date", "2026-01-03"), ("meta", "key", "settings"),
                 ("profile", "id", 1), ("profile", "id", 2), ("profile", "id", "1"),
                 ("profile", "id", 1.0))
        for index, (table, column, key) in enumerate(cases):
            with self.subTest(table=table, key=key):
                broken = self.root / f"malformed-{index}.db"
                snapshot = self.root / f"malformed-{index}.sqlite3"
                fresh = self.root / f"restored-{index}.db"
                db.write_data(broken, self.data)
                snapshot.write_bytes(good.read_bytes())
                snapshot.chmod(0o600)
                for path in (broken, snapshot):
                    with closing(sqlite3.connect(path)) as conn, conn:
                        # Model a table missing constraints. Even an identical
                        # duplicate can disappear without changing the checksum.
                        rows = conn.execute(f"SELECT * FROM {table}").fetchall()
                        extra = (key, dict(rows)[1 if table == "profile" else key])
                        if table == "profile" and type(key) is not int:
                            rows = [extra]  # A single profile, but not integer ID 1.
                        else:
                            rows.append(extra)
                        conn.execute(f"DROP TABLE {table}")
                        conn.execute(f"CREATE TABLE {table} ({column}, value_json)")
                        conn.executemany(f"INSERT INTO {table} VALUES (?,?)", rows)
                        self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                with self.assertRaises(sqlite3.DataError):
                    db.read_data(broken)
                with self.assertRaises(sqlite3.DataError):
                    backups.create(broken, self.validate)
                with self.assertRaises(sqlite3.DataError):
                    backups.restore(broken, good, self.validate)
                with self.assertRaises(sqlite3.DataError):
                    backups.read(snapshot, self.validate, snapshot=True)
                with self.assertRaises(sqlite3.DataError):
                    backups.restore(fresh, snapshot, self.validate)
                self.assertFalse(fresh.exists())
                self.assertEqual(list(backups.directory(broken).iterdir()), [])
                with db.database(broken) as conn:
                    self.assertCountEqual(conn.execute(f"SELECT * FROM {table}").fetchall(), rows)

    def test_invalid_object_write_preserves_sparse_diary_and_extensions(self):
        db.write_data(self.path, {"days": {}, "updated": "2026-03-30", "extension": ["keep"]})
        before = db.read_data(self.path)
        self.assertEqual(before["extension"], ["keep"])
        for key in ("profile", "targets", "settings", None, b"legacy"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                db.write_data(self.path, {"days": {}, key: []})
            self.assertEqual(db.read_data(self.path), before)
        generation = db.sync_state(self.path)
        for key in (None, b"2026-03-29", 20260329):
            with self.subTest(date=key), self.assertRaises(ValueError):
                db.write_data(self.path, {"days": {key: {}}}, reset_sync=True)
            self.assertEqual(db.read_data(self.path), before)
            self.assertEqual(db.sync_state(self.path), generation)
        source = backups.create(self.path, self.validate)
        self.assertEqual(backups.read(source, self.validate, snapshot=True), before)

    def test_missing_sqlite_json_value_is_a_storage_error(self):
        with db.database(self.path) as conn:
            conn.execute("DROP TABLE days")
            conn.execute("CREATE TABLE days (date TEXT, value_json TEXT)")
            conn.execute("INSERT INTO days VALUES ('2026-03-30', NULL)")
            self.assertEqual(conn.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
        with self.assertRaises(sqlite3.DataError):
            db.read_data(self.path)
        with self.assertRaises(sqlite3.DataError):
            backups.create(self.path, self.validate)

    def test_invalid_stored_json_blocks_backup_and_restore_in_both_directions(self):
        source = backups.create(self.path, self.validate)
        fresh = self.root / "fresh.db"
        for table, raw in (("days", r'{"meals":[{"name":"A","n\u0061me":"B"}]}'),
                           ("meta", '{"protein":1e-500}'), ("profile", '{"age":1e500}'),
                           ("days", r'{"note":"\ud800"}'), ("days", '{"water":NaN}')):
            with self.subTest(table=table, raw=raw):
                db.write_data(self.path, self.data)
                with db.database(self.path) as conn:
                    conn.execute(f"UPDATE {table} SET value_json=?", (raw,))
                for action in (lambda: backups.create(self.path, self.validate),
                               lambda: backups.daily(self.path, self.validate, 1),
                               lambda: backups.restore(self.path, source, self.validate)):
                    with self.assertRaisesRegex(sqlite3.DataError, "invalid stored JSON"):
                        action()
                with db.database(self.path) as conn:
                    self.assertEqual(set(conn.execute(f"SELECT value_json FROM {table}")), {(raw,)})
                self.assertEqual(list(self.folder.iterdir()), [source])
        conn = sqlite3.connect(source)
        try:
            with conn:
                conn.execute("UPDATE days SET value_json=?", ('{"note":"A","note":"B"}',))
        finally:
            conn.close()
        with self.assertRaises(sqlite3.DataError):
            backups.restore(fresh, source, self.validate)
        self.assertFalse(fresh.exists())

    def test_invalid_source_and_safety_failure_leave_live_data_intact(self):
        source = backups.create(self.path, self.validate)
        before = server.default_data()
        db.write_data(self.path, before)
        with backups.database_lock(self.path), self.assertRaises(ValueError):
            backups.restore(self.path, source, self.validate)
        with patch("backups.publish", side_effect=OSError), self.assertRaises(OSError):
            backups.restore(self.path, source, self.validate)
        self.assertEqual(db.read_data(self.path), before)
        source.chmod(0o644)
        with self.assertRaises(ValueError):
            backups.restore(self.path, source, self.validate)
        source.chmod(0o600)
        conn = sqlite3.connect(source)
        try:
            with conn:
                conn.execute("DELETE FROM days")
        finally:
            conn.close()
        with self.assertRaises(ValueError):
            backups.restore(self.path, source, self.validate)
        self.assertEqual(db.read_data(self.path), before)
        self.assertEqual(list(self.folder.iterdir()), [source])

    def test_daily_snapshot_restores_standalone_imported_collections(self):
        key = "a" * 32
        records = {
            "myFoods": [dict(foodId="custom:example", name="Sample", brand="", code="",
                             serving={"g": 100}, per100=dict(kcal=100, protein=10, fat=0, carbs=15))],
            "routines": {key: dict(name="Breakfast", weekdays=[1], time="08:30",
                                   items=[{"name": "Sample", "qty": "100 g"}])},
            "medicationPlans": {key: dict(name="Sample", dose="one", time="12:30", weekdays=[2],
                                          start="2026-03-01", end=None)},
        }
        for field, collection in records.items():
            with self.subTest(field=field):
                source = self.root / (field + ".json")
                path = source.with_suffix(".db")
                source.write_text(json.dumps({"days": {}, field: collection}), encoding="utf-8")
                self.assertEqual(migrate.migrate(source, path)["status"], "migrated")
                snapshot = backups.daily(path, self.validate, 7)
                self.assertIsNotNone(snapshot)
                self.assertEqual(backups.daily(path, self.validate, 7), snapshot)
                restored = source.with_suffix(".restored.db")
                backups.restore(restored, snapshot, self.validate)
                self.assertEqual(db.read_data(restored), db.read_data(path))
                self.assertEqual(db.read_data(restored)[field], collection)

    def test_daily_waits_for_records_not_empty_collections_or_sync_state(self):
        path = self.root / "empty.db"
        db.sync_state(path)
        db.write_data(path, {"days": {}, "updated": "2026-03-01", "myFoods": [],
                             "routines": {}, "medicationPlans": {}})
        self.assertIsNone(backups.daily(path, self.validate, 7))
        self.assertEqual(list(backups.directory(path).iterdir()), [])

    def test_rotation_validates_retained_and_expiring_copies_before_any_deletion(self):
        copies = []
        with patch("backups.datetime") as clock:
            for number in range(1, 4):
                clock.now.return_value.date.return_value.isoformat.return_value = f"2026-03-0{number}"
                self.data["days"]["2026-01-03"]["water"] = number * 100
                db.write_data(self.path, self.data)
                copies.append(backups.daily(self.path, self.validate, 3))
            second = copies[1]
            original = second.read_bytes()
            with sqlite3.connect(second) as conn:
                conn.execute("UPDATE fuel_snapshot SET checksum='damaged'")
            conn.close()
            before = {p: p.read_bytes() for p in copies}
            clock.now.return_value.date.return_value.isoformat.return_value = "2026-03-04"
            for keep in (3, 1):
                with self.subTest(keep=keep), self.assertRaisesRegex(ValueError, "checksum"):
                    backups.daily(self.path, self.validate, keep)
                self.assertEqual({p: p.read_bytes() for p in copies}, before)
            today = self.folder / "daily-2026-03-04.sqlite3"
            self.assertEqual(backups.read(today, self.validate, snapshot=True), self.data)
            restored = self.root / "recovery.db"
            backups.restore(restored, copies[0], self.validate)
            self.assertEqual(db.read_data(restored)["days"]["2026-01-03"]["water"], 100)
            second.write_bytes(original)
            self.assertEqual(backups.daily(self.path, self.validate, 3), today)
            self.assertEqual(set(self.folder.iterdir()), {second, copies[2], today})

    def test_impossible_date_neither_displaces_nor_becomes_a_rotation_candidate(self):
        with patch("backups.datetime") as clock:
            clock.now.return_value.date.return_value.isoformat.return_value = "2024-02-29"
            leap = backups.daily(self.path, self.validate, 2)
            invalid = self.folder / "daily-2025-02-29.sqlite3"
            backups.publish(self.data, invalid, self.validate)
            clock.now.return_value.date.return_value.isoformat.return_value = "2025-03-01"
            today = backups.daily(self.path, self.validate, 2)
            self.assertEqual(set(self.folder.iterdir()), {leap, invalid, today})
            backups.daily(self.path, self.validate, 1)
            self.assertEqual(set(self.folder.iterdir()), {invalid, today})

    def test_retention_only_rotates_checked_daily_snapshots(self):
        self.assertIsNone(backups.daily(self.path, self.validate, 0))
        self.assertFalse(self.folder.exists())
        manual = backups.create(self.path, self.validate)
        safety = backups.create(self.path, self.validate, safety=True)
        other = self.folder / "daily-unknown.sqlite3"
        other.touch()
        for day in ("01", "02", "03"):
            with patch("backups.datetime") as clock:
                clock.now.return_value.date.return_value.isoformat.return_value = "2026-01-" + day
                first = backups.daily(self.path, self.validate, 2)
                self.assertEqual(backups.daily(self.path, self.validate, 2), first)
        self.assertEqual(set(self.folder.iterdir()), {manual, safety, other,
                         self.folder / "daily-2026-01-02.sqlite3", self.folder / "daily-2026-01-03.sqlite3"})

    def test_no_backup_via_unsafe_directory_or_symlink(self):
        self.folder.symlink_to(self.root)
        with self.assertRaises(ValueError):
            backups.create(self.path, self.validate)
        self.folder.unlink()
        self.folder.mkdir(mode=0o755)
        self.folder.chmod(0o755)
        with self.assertRaises(ValueError):
            backups.create(self.path, self.validate)
        self.folder.chmod(0o700)
        link = self.root / "link"
        link.symlink_to(backups.create(self.path, self.validate))
        with self.assertRaises(ValueError):
            backups.restore(self.path, link, self.validate)

    def test_restore_requires_explicit_database_and_confirmation(self):
        source = backups.create(self.path, self.validate)
        args = ["server.py", "--restore-backup", str(source)]
        for extra in ([], ["--confirm-restore"], ["--db", str(self.path)]):
            with patch("sys.argv", args + extra), patch("sys.stderr", io.StringIO()), \
                    self.assertRaises(SystemExit) as failure:
                server.main()
            self.assertEqual(failure.exception.code, 2)
        self.assertEqual(db.read_data(self.path), self.data)
        self.assertEqual(list(self.folder.iterdir()), [source])


class SQLiteStorageTests(unittest.TestCase):
    def test_interrupted_initialization_cannot_leave_just_one_diary_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "new.db"
            connect = sqlite3.connect

            def interrupted(*args, **kwargs):
                conn = connect(*args, **kwargs)
                conn.set_authorizer(lambda op, name, *_: sqlite3.SQLITE_DENY
                                    if op == sqlite3.SQLITE_CREATE_TABLE and name == "profile"
                                    else sqlite3.SQLITE_OK)
                return conn

            with patch("db.sqlite3.connect", interrupted), self.assertRaises(sqlite3.DatabaseError):
                db.initialize_database(path)
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute("SELECT name FROM sqlite_schema").fetchall(), [])

    def test_analyzed_diary_without_receipts_still_opens_and_backs_up(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "legacy.db"
            data = server.default_data()
            data["days"] = {"2026-03-29": {"water": 125}}
            db.write_data(path, data)
            with closing(sqlite3.connect(path)) as conn:
                conn.execute("ANALYZE")
                tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_schema")}
                self.assertIn("sqlite_stat1", tables)
                self.assertNotIn("sync_log", tables)
            self.assertEqual(db.read_data(path), data)
            generation = db.sync_state(path)
            source = backups.create(path, server.validate_snapshot)
            self.assertEqual(backups.read(source, server.validate_snapshot, snapshot=True), data)
            self.assertEqual(db.sync_state(path), generation)

    def test_force_migration_requires_explicit_paths_and_full_option(self):
        for args in (["--force"], ["--data", "source", "--force"], ["--db", "destination", "--force"],
                     ["--data", "source", "--db", "destination", "--for"]):
            with self.subTest(args=args), patch("sys.argv", ["migrate.py", *args]), \
                    patch("sys.stderr", io.StringIO()), patch("migrate.migrate") as migrate_call:
                with self.assertRaises(SystemExit) as error:
                    migrate.main()
                self.assertEqual(error.exception.code, 2)
                migrate_call.assert_not_called()

    def test_migration_lock_and_checked_recovery_of_previous_diary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, target = root / "log.json", root / "fuel.db"
            source.write_text('{"days":{"2026-03-30":{"water":50}}}')
            db.write_data(target, {"days": {"2026-03-29": {"water": 400}}})
            previous = db.sync_state(target)[0]
            with backups.database_lock(target):
                for force in (False, True):
                    with self.assertRaisesRegex(ValueError, "database in use"):
                        migrate.migrate(source, target, force)
            self.assertEqual(db.sync_state(target)[0], previous)
            self.assertFalse(backups.directory(target).exists())
            with db.database(target) as conn:
                conn.execute("PRAGMA wal_autocheckpoint=0")
                conn.execute("UPDATE days SET value_json=?", ('{"water":650}',))
                conn.commit()
                before = db.read_data(target)
                self.assertEqual(before["days"]["2026-03-29"]["water"], 650)
                result = migrate.migrate(source, target, force=True)
            self.assertNotEqual(db.sync_state(target)[0], previous)
            self.assertEqual(db.read_data(target)["days"], json.loads(source.read_text())["days"])
            safety = Path(result["safety"])
            self.assertTrue(safety.name.startswith("before-migration-"))
            self.assertEqual(safety.parent, backups.directory(target))
            self.assertEqual(backups.read(safety, server.validate_snapshot, snapshot=True), before)
            recovered = root / "recovered.db"
            backups.restore(recovered, safety, server.validate_snapshot)
            self.assertEqual(db.read_data(recovered), before)

    def test_force_migration_requires_both_diaries_to_pass_snapshot_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, target = root / "log.json", root / "fuel.db"
            good = {"days": {"2026-03-29": {"water": 400}}}
            bad = {"days": {"2026-03-30": {"symptoms": {"pain": 11}}}}
            for old, new in ((good, bad), (bad, good), (good, good)):
                source.write_text(json.dumps(new))
                db.write_data(target, old)
                state = db.read_data(target), db.sync_state(target)
                with patch("backups.publish", side_effect=OSError("disk full")) as publish:
                    with self.assertRaises(OSError if old == new else ValueError):
                        migrate.migrate(source, target, force=True)
                    self.assertEqual(publish.called, old == new)
                self.assertEqual((db.read_data(target), db.sync_state(target)), state)

    def test_migration_rejects_reserved_targets_and_orphan_sidecars(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source, target = root / "log.json", root / "fuel.db"
            source.write_text('{"days":{}}')
            for suffix in backups.SIDECARS:
                sidecar = root / ("fuel.db" + suffix)
                with self.assertRaises(ValueError):
                    migrate.migrate(source, sidecar, force=True)
                self.assertFalse(sidecar.exists())
                sidecar.write_bytes(b"preserve")
                with self.assertRaises(ValueError):
                    migrate.migrate(source, target)
                self.assertFalse(target.exists())
                self.assertEqual(sidecar.read_bytes(), b"preserve")
                sidecar.unlink()

    def test_strict_text_rows_check_literal_and_escaped_unicode(self):
        for invalid in ("\ud800", "\udfff", r"\ud800", r"\udfff"):
            for text in ['{"k":["' + invalid + '"]}', '{"' + invalid + '":1}']:
                with self.assertRaisesRegex(ValueError, "invalid JSON"):
                    fuel_json.decode(text)
        for text in ['{"k":"🥣"}', r'{"k":"\ud83e\udd63"}']:
            self.assertEqual(fuel_json.decode(text), {"k": "🥣"})

    def test_ipv6_loopback_origin(self):
        if not socket.has_ipv6:
            self.skipTest("no IPv6 support")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with socket.socket(socket.AF_INET6) as probe:
                try:
                    probe.bind(("::1", 0))
                except OSError:
                    self.skipTest("no IPv6 loopback")
            config = server.RuntimeConfig(root / "fuel.db", root / "auth")
            with server.make_server("::1", 0, config) as httpd:
                self.assertEqual(httpd.origin, f"http://[::1]:{httpd.server_port}")
                thread = threading.Thread(target=httpd.serve_forever, daemon=True)
                thread.start()
                try:
                    for host, status in ((httpd.origin[7:], 503), ("localhost", 403)):
                        conn = http.client.HTTPConnection("::1", httpd.server_port, timeout=3)
                        try:
                            conn.request("GET", "/api/data", headers={"Host": host, "Origin": httpd.origin})
                            self.assertEqual(conn.getresponse().status, status)
                        finally:
                            conn.close()
                finally:
                    httpd.shutdown()
                    thread.join()

    def test_invalid_force_import_preserves_database_and_backup(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "food-log.json"
            destination = Path(tmp) / "fuel.db"
            source.write_text('{"days":{"2026-08-11":{"water":500}}}')
            migrate.migrate(source, destination)
            backup = source.with_suffix(".json.bak")
            before = db.read_data(destination), backup.read_bytes()
            for day in (None, {"meals": None}, {"meals": [{"name": "Example", "items": [None]}]},
                        {"water": "NaN"}, {"extra": float("inf")}):
                source.write_text(json.dumps({"days": {"2026-08-12": day}}))
                with self.subTest(day=day), self.assertRaises(ValueError):
                    migrate.migrate(source, destination, force=True)
                self.assertEqual((db.read_data(destination), backup.read_bytes()), before)

    def test_bad_server_configuration_leaves_new_diary_directory_absent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "new"
            for args, env in [
                ([], {"FUEL_VISION_MODEL": "fixture:CloUD"}),
                (["--host", "0.0.0.0"], {}),
                (["--port", "65536"], {}),
                (["--origin", "https://example.test/private"], {}),
            ]:
                with self.subTest(args=args), patch.dict(os.environ, env, clear=True), \
                        patch("sys.argv", ["server.py", "--db", str(root / "fuel.db"), *args]), \
                        patch("sys.stderr", io.StringIO()) as stderr, patch("server.make_server") as make:
                    with self.assertRaises(SystemExit) as failure:
                        server.main()
                    self.assertEqual(failure.exception.code, 2)
                    self.assertIn("invalid server configuration", stderr.getvalue())
                    self.assertNotIn("private", stderr.getvalue())
                    self.assertNotIn("fixture", stderr.getvalue())
                    make.assert_not_called()
                    self.assertFalse(root.exists())

    def test_main_defaults_to_loopback_and_preserves_existing_files(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fuel.db"
            auth = Path(directory) / "auth.json"
            db.initialize_database(path)
            data = db.read_data(path)
            data["updated"] = "preserved"
            db.write_data(path, data)
            auth.write_text('legacy auth data', encoding="utf-8")
            with patch.dict(os.environ, {}, clear=True), \
                    patch("sys.argv", ["server.py", "--db", str(path)]), \
                    patch("server.make_server") as make_server:
                make_server.return_value.server_port = 8123
                server.main()
            self.assertEqual(make_server.call_args.args, ("127.0.0.1", 8123, server.RuntimeConfig(path)))
            self.assertEqual(db.read_data(path)["updated"], "preserved")
            self.assertEqual(auth.read_text(encoding="utf-8"), 'legacy auth data')

    def test_fresh_database_initializes_without_personal_seed_data(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fuel.db"

            db.initialize_database(path)
            data = server.read_data(path)

            self.assertTrue(path.exists())
            self.assertEqual(data["days"], {})
            self.assertEqual(data["profile"], {})
            self.assertEqual(data["favorites"], [])
            self.assertEqual(data["recent"], [])

    def test_migration_rejects_ambiguous_days_before_backup_or_replacement(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "legacy.json"
            backup = source.with_suffix(".json.bak")
            backup.write_text("previous backup")
            target = Path(directory) / "target.db"
            original = {"days": {"2026-03-28": {"water": 100}}}
            db.write_data(target, original)
            generation = db.sync_state(target)
            for raw in ('{"days":{"2026-03-29":{"water":500}},"days":{}}',
                        r'{"days":{},"meta":"\ud800"}',
                        r'{"days":{"2026-03-29":{"\udfff":0}}}',
                        '{"days":{"2026-03-29":{"water":500,"water":0}}}',
                        '{"days":{"2026-03-29":{"water":1e-500}}}'):
                source.write_text(raw)
                with self.assertRaisesRegex(ValueError, "invalid JSON"):
                    migrate.migrate(source, target, force=True)
                self.assertEqual(source.read_text(), raw)
                self.assertEqual(backup.read_text(), "previous backup")
                self.assertEqual(db.read_data(target)["days"], original["days"])
                self.assertEqual(db.sync_state(target), generation)

    def test_migration_publishes_only_validated_bytes_privately(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, backup, target = root / "log", root / "log.bak", root / "fuel.db"
            raw = b'{"days":{}, "example":"\\ud83c\\udf4e"}\r\n'
            source.write_bytes(raw)
            source.chmod(0o644)
            backup.write_bytes(b"old")
            backup.chmod(0o644)

            def validate_then_change(value):
                count = server.validate_import(value)
                source.write_bytes(b"later unvalidated contents")
                return count

            with patch.object(migrate, "validate_import", validate_then_change):
                migrate.migrate(source, target)
            self.assertEqual(source.read_bytes(), b"later unvalidated contents")
            self.assertEqual(backup.read_bytes(), raw)
            self.assertEqual(stat.S_IMODE(backup.stat().st_mode), 0o600)
            self.assertEqual(db.read_data(target)["example"], "🍎")

    def test_migration_staging_failure_preserves_backup_and_database(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, backup, target = root / "log", root / "log.bak", root / "fuel.db"
            source.write_bytes(b'{"days":{}}')
            backup.write_bytes(b"previous")
            db.write_data(target, {"days": {"2026-03-29": {"water": 500}}})
            state = db.read_data(target), db.sync_state(target)
            for operation in ("fsync", "replace"):
                with patch.object(migrate.os, operation, side_effect=OSError("fixture failure")):
                    with self.assertRaises(OSError):
                        migrate.migrate(source, target, force=True)
                self.assertEqual(backup.read_bytes(), b"previous")
                self.assertEqual((db.read_data(target), db.sync_state(target)), state)
                self.assertFalse(list(root.glob(".fuel-import-*")))

    def test_migration_rejects_directory_backup_and_sqlite_aliases(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, backup, target = root / "log", root / "log.bak", root / "fuel.db"
            raw = b'{"days":{}}'
            source.write_bytes(raw)
            backup.mkdir()
            nested = backup / source.name
            nested.write_bytes(b"previous")
            with self.assertRaises(ValueError):
                migrate.migrate(source, target)
            self.assertEqual(nested.read_bytes(), b"previous")
            self.assertFalse(target.exists())
            nested.unlink()
            backup.rmdir()
            for link in (backup.symlink_to, backup.hardlink_to):
                link(source)
                with self.assertRaises(ValueError):
                    migrate.migrate(source, target)
                self.assertEqual(source.read_bytes(), raw)
                backup.unlink()
            target.hardlink_to(source)
            with self.assertRaises(ValueError):
                migrate.migrate(source, target)
            self.assertFalse(backup.exists())
            target.unlink()
            for suffix in ("", "-wal", "-shm", "-journal"):
                alias = root / ("fuel.db" + suffix)
                alias.write_bytes(raw)
                with self.assertRaises(ValueError):
                    migrate.migrate(alias, target, force=True)
                self.assertEqual(alias.read_bytes(), raw)
                self.assertFalse(alias.with_name(alias.name + ".bak").exists())
                alias.unlink()

    def test_migration_backs_up_json_and_is_idempotent(self):
        fixture = {
            "updated": "2026-08-11",
            "targets": {"kcal": 1900, "water": 2100},
            "settings": {"timezone": "Europe/London"},
            "profile": {"age": 30},
            "days": {"2026-08-11": {"meals": [{"name": "Lunch", "items": []}], "water": 500}},
            "favorites": [{"name": "Favorite", "items": []}],
            "recent": [{"name": "Apple"}],
        }
        with tempfile.TemporaryDirectory() as directory:
            json_path = Path(directory) / "food-log.json"
            db_path = Path(directory) / "fuel.db"
            json_path.write_text(json.dumps(fixture), encoding="utf-8")

            first = migrate.migrate(json_path, db_path)
            stored = db.read_data(db_path)
            db.write_data(db_path, {**stored, "updated": "kept"})
            second = migrate.migrate(json_path, db_path)

            self.assertEqual(first["status"], "migrated")
            self.assertEqual(first["days"], 1)
            self.assertEqual(second["status"], "skipped")
            self.assertEqual(db.read_data(db_path)["updated"], "kept")
            backup = json_path.with_name(json_path.name + ".bak")
            self.assertEqual(json.loads(backup.read_text(encoding="utf-8")), fixture)

    def test_api_data_shape_is_preserved_after_migration(self):
        fixture = {
            "updated": "2026-08-11",
            "targets": {"kcal": 1900, "water": 2100},
            "settings": {"timezone": "Europe/London"},
            "profile": {},
            "days": {"2026-08-11": {"meals": [{"name": "Lunch", "items": []}], "note": "migrated"}},
            "favorites": [{"name": "Favorite", "items": []}],
            "recent": [{"name": "Apple"}],
        }
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            json_path = directory / "food-log.json"
            db_path = directory / "fuel.db"
            json_path.write_text(json.dumps(fixture), encoding="utf-8")
            migrate.migrate(json_path, db_path)
            auth_dir = directory / "auth"
            password = "integration-test-password"
            origin = "https://fuel.test"
            fuel_auth.AuthStore(auth_dir).set_password(password)
            config = server.RuntimeConfig(db_path, auth_dir=auth_dir, origin=origin)
            httpd = server.make_server("127.0.0.1", 0, config)
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:
                conn = http.client.HTTPConnection("127.0.0.1", httpd.server_address[1])
                conn.request("POST", "/api/auth/login", json.dumps({"password": password}),
                             {"Content-Type": "application/json", "Origin": origin,
                              "Host": "fuel.test"})
                login = conn.getresponse()
                login.read()
                self.assertEqual(login.status, 200)
                cookie = login.getheader("Set-Cookie").split(";", 1)[0]
                conn.request("GET", "/api/data", headers={"Cookie": cookie, "Host": "fuel.test"})
                response = conn.getresponse()
                body = json.loads(response.read())
                conn.close()
            finally:
                httpd.shutdown()
                httpd.server_close()
                thread.join()

            self.assertEqual(response.status, 200)
            self.assertEqual(body["days"], fixture["days"])
            self.assertEqual(body["favorites"], fixture["favorites"])
            self.assertEqual(body["recent"], fixture["recent"])
            self.assertEqual(body["settings"], {**fixture["settings"], "language": "en",
                                                "ai_provider": "none", "mcp_access": "disabled", "theme": "dark"})
            self.assertEqual(body["targets"]["kcal"], 1900)
            self.assertIn("protein", body["targets"])


if __name__ == "__main__":
    unittest.main()
