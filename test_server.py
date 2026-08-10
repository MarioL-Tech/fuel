import http.client
import json
import os
import tempfile
import threading
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from unittest.mock import patch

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

    def test_search_requires_authentication(self):
        status, _, body = self.request("GET", "/api/search?q=skyr")
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "authentication required")

    def test_search_normalizes_open_food_facts_results(self):
        payload = {"products": [{
            "product_name": "Plain Skyr", "brands": "Dairy Co", "code": "1234",
            "serving_size": "125 g",
            "nutriments": {"energy-kcal_100g": 63, "proteins_100g": 11,
                            "carbohydrates_100g": 4.1, "fat_100g": None},
        }]}
        with patch("server.fetch_off", return_value=payload):
            status, _, body = self.request("GET", "/api/search?q=plain%20skyr", cookie=self.login())
        self.assertEqual(status, 200)
        self.assertEqual(body, [{
            "name": "Plain Skyr", "brand": "Dairy Co", "code": "1234",
            "per100": {"kcal": 63.0, "protein": 11.0, "carbs": 4.1, "fat": 0.0},
            "serving": {"g": 125.0},
        }])

    def test_search_uses_filtering_cgi_endpoint_not_v2(self):
        # /api/v2/search ignores search_terms (unfiltered listing, observed 2026-08-11).
        with patch("server.fetch_off", return_value={"products": []}) as fetch:
            status, _, _ = self.request("GET", "/api/search?q=banana", cookie=self.login())
        self.assertEqual(status, 200)
        path, params = fetch.call_args.args
        self.assertEqual(path, "/cgi/search.pl")
        self.assertEqual(params["search_terms"], "banana")
        self.assertEqual(params["search_simple"], "1")
        self.assertEqual(params["action"], "process")
        self.assertEqual(params["json"], "1")

    def test_unknown_product_returns_404_without_caching_failure(self):
        cookie = self.login()
        with patch("server.fetch_off", return_value={"status": 0}) as fetch:
            status, _, body = self.request("GET", "/api/product?code=999", cookie=cookie)
            second_status, _, _ = self.request("GET", "/api/product?code=999", cookie=cookie)
        self.assertEqual(status, 404)
        self.assertEqual(second_status, 404)
        self.assertEqual(body["error"], "product not found")
        self.assertEqual(fetch.call_count, 2)

    def test_off_failure_returns_friendly_502(self):
        with patch("server.fetch_off", side_effect=TimeoutError("timed out")):
            status, _, body = self.request("GET", "/api/search?q=skyr", cookie=self.login())
        self.assertEqual(status, 502)
        self.assertEqual(body["error"], "food database unavailable, try again later")

    def test_recent_items_are_deduplicated_capped_and_newest_first(self):
        cookie = self.login()
        for index in range(10):
            item = {"name": f"Food {index}", "code": str(index), "qty": "100 g",
                    "kcal": index, "protein": index, "carbs": index, "fat": index}
            status, _, data = self.request(
                "POST", "/api/meals",
                {"date": "2026-08-11", "meal": {"name": item["name"], "items": [item]}}, cookie)
            self.assertEqual(status, 200)
        duplicate = {"name": "Food 5", "code": "5", "qty": "50 g", "kcal": 2.5,
                     "protein": 2.5, "carbs": 2.5, "fat": 2.5, "serving": 50}
        _, _, data = self.request(
            "POST", "/api/meals",
            {"date": "2026-08-11", "meal": {"name": "Food 5", "items": [duplicate]}}, cookie)
        self.assertEqual(len(data["recent"]), 8)
        self.assertEqual([item["name"] for item in data["recent"][:3]], ["Food 5", "Food 9", "Food 8"])
        self.assertEqual(data["recent"][0]["qty"], "50 g")

    def test_override_flag_round_trips_in_meal_and_recent_item(self):
        cookie = self.login()
        item = {"name": "Adjusted food", "qty": "80 g", "kcal": 100, "protein": 20,
                "carbs": 4, "fat": 2, "override": True}
        status, _, data = self.request(
            "POST", "/api/meals",
            {"date": "2026-08-11", "meal": {"name": "Adjusted food", "items": [item]}}, cookie)
        self.assertEqual(status, 200)
        self.assertTrue(data["days"]["2026-08-11"]["meals"][0]["items"][0]["override"])
        self.assertTrue(data["recent"][0]["override"])


if __name__ == "__main__":
    unittest.main()
