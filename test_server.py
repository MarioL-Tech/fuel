import http.client
import json
import os
import tempfile
import threading
import unittest
from http.cookies import SimpleCookie
from pathlib import Path

import server


class FuelServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.data_path = Path(self.tmp.name) / "food-log.json"
        self.auth_path = Path(self.tmp.name) / "auth.json"
        self.password = "test-password-with-enough-entropy"
        server.initialize_files(self.data_path, self.auth_path, "mario", self.password)
        config = server.load_runtime_config(self.data_path, self.auth_path)
        self.httpd = server.make_server("127.0.0.1", 0, config)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def request(self, method, path, payload=None, cookie=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port)
        headers = {}
        body = None
        if payload is not None:
            body = json.dumps(payload)
            headers["Content-Type"] = "application/json"
        if cookie:
            headers["Cookie"] = cookie
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        raw = response.read()
        headers = dict(response.getheaders())
        conn.close()
        return response.status, headers, json.loads(raw) if raw else None

    def login(self):
        status, headers, body = self.request(
            "POST", "/api/login", {"username": "mario", "password": self.password}
        )
        self.assertEqual((status, body), (200, {"ok": True}))
        cookie = SimpleCookie()
        cookie.load(headers["Set-Cookie"])
        return f"fuel_session={cookie['fuel_session'].value}"

    def test_data_requires_authentication(self):
        status, _, body = self.request("GET", "/api/data")
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "authentication required")

    def test_wrong_password_is_rejected(self):
        status, _, body = self.request(
            "POST", "/api/login", {"username": "mario", "password": "wrong"}
        )
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "invalid credentials")

    def test_login_data_meal_and_logout_flow(self):
        cookie = self.login()
        status, _, data = self.request("GET", "/api/data", cookie=cookie)
        self.assertEqual(status, 200)
        self.assertEqual(data["days"], {})

        meal = {"name": "Test meal", "items": [{"name": "Food", "kcal": 10}]}
        status, _, data = self.request(
            "POST", "/api/meals", {"date": "2026-08-11", "meal": meal}, cookie
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["days"]["2026-08-11"]["meals"][0]["name"], "Test meal")

        status, _, data = self.request(
            "POST", "/api/data", {"day": "2026-08-11", "set": {"water": 500, "note": "ok"}}, cookie
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["days"]["2026-08-11"]["water"], 500)

        status, headers, body = self.request("POST", "/api/logout", {}, cookie)
        self.assertEqual((status, body), (200, {"ok": True}))
        expired = SimpleCookie()
        expired.load(headers["Set-Cookie"])
        self.assertEqual(expired["fuel_session"]["max-age"], "0")

    def test_dashboard_redirects_to_login_without_session(self):
        conn = http.client.HTTPConnection("127.0.0.1", self.port)
        conn.request("GET", "/")
        response = conn.getresponse()
        response.read()
        self.assertEqual(response.status, 303)
        self.assertEqual(response.getheader("Location"), "/login")
        conn.close()

    def test_dashboard_uses_only_authenticated_server_data(self):
        html = server.DASHBOARD_PATH.read_text(encoding="utf-8")
        self.assertIn("fetch('/api/data'", html)
        self.assertIn("/api/logout", html)
        self.assertNotIn("localStorage", html)
        self.assertNotIn("food-log.json", html)


if __name__ == "__main__":
    unittest.main()
