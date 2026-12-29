import http.client
import base64
import hashlib
import re
from concurrent.futures import ThreadPoolExecutor
import os
import stat
from unittest import mock
import json
import tempfile
import threading
import unittest
from pathlib import Path

import fuel_auth
import server


class AuthIntegration(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.store = fuel_auth.AuthStore(self.root / 'auth')
        self.httpd = server.make_server('127.0.0.1', 0, server.RuntimeConfig(self.root / 'db', self.root / 'auth'))
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.origin = self.httpd.origin

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=3)
        h = {'Host': self.origin.split('://')[1]}
        h.update(headers or {})
        if body is not None:
            body = json.dumps(body)
            h['Content-Type'] = 'application/json'
        conn.request(method, path, body, h)
        res = conn.getresponse()
        data = res.read()
        result = res.status, dict(res.getheaders()), json.loads(data) if data.startswith(b'{') else data
        conn.close()
        return result

    def login(self):
        status, headers, data = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password'}, {'Origin': self.origin})
        self.assertEqual(status, 200)
        return headers['Set-Cookie'].split(';')[0], data['csrf_token']

    def test_shell_assets_identify_the_same_package(self):
        status, headers, worker = self.request('GET', '/sw.js')
        self.assertEqual(status, 200)
        version = headers['X-Fuel-Shell']
        self.assertIn(f"const CACHE_NAME = '{version}';", worker.decode())
        paths = re.findall(r"'(/[^']+)'", worker.decode().split('];', 1)[0])
        self.assertIn('/nutrition-overlay.html', paths)
        self.assertIn('/static/offline-editor.js', paths)
        for path in ['/', *paths]:
            with self.subTest(path=path):
                status, headers, _ = self.request('GET', path)
                self.assertEqual(status, 200)
                self.assertEqual(headers['X-Fuel-Shell'], version)
        self.assertNotIn('X-Fuel-Shell', self.request('GET', '/api/data')[1])

    def test_dashboard_browser_policy(self):
        for path in ('/', '/nutrition-overlay.html'):
            status, headers, document = self.request('GET', path)
            self.assertEqual(status, 200)
            policy = dict(rule.split(' ', 1) for rule in headers['Content-Security-Policy'].split('; '))
            scripts = re.findall(r'<script>(.*?)</script>', document.decode().replace('\r\n', '\n'), re.S)
            self.assertEqual(len(scripts), 2)
            expected = ["'sha256-" + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() + "'"
                        for s in scripts]
            self.assertEqual(policy['script-src'].split(), ["'self'", *expected])
            for name in ('default-src', 'base-uri', 'form-action', 'frame-ancestors', 'script-src-attr'):
                self.assertEqual(policy[name], "'none'")
            for name in ('connect-src', 'worker-src', 'manifest-src'):
                self.assertEqual(policy[name], "'self'")
            self.assertEqual(headers['Permissions-Policy'], 'camera=(self), microphone=(), geolocation=()')
            self.assertEqual(headers['Referrer-Policy'], 'no-referrer')
            self.assertEqual(headers['Cache-Control'], 'no-store')

    def test_fail_closed_and_access(self):
        status, _, error = self.request('GET', '/api/auth/session')
        self.assertEqual((status, error), (503, {'error': 'authentication unavailable'}))
        self.assertEqual(self.request('GET', '/api/data')[0], 503)
        self.assertEqual(self.request('GET', '/')[0], 200)
        self.store.set_password('a-long-test-password')
        self.assertEqual(self.request('GET', '/api/auth/session')[0], 401)
        self.assertEqual(self.request('POST', '/api/unknown', headers={'Origin': self.origin})[0], 401)
        self.assertEqual(self.request('POST', '/api/auth/login', {'password': 'bad'}, {'Origin': self.origin})[0], 401)
        cookie, csrf = self.login()
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': cookie})[2]['csrf_token'], csrf)
        path = '/api/diary/connect-window'
        self.assertEqual(self.request('POST', path, {}, {'Origin': self.origin})[0], 401)
        self.assertEqual(self.request('POST', path, {}, {'Origin': self.origin, 'Cookie': cookie})[0], 403)
        self.assertEqual(self.request('POST', '/api/unknown', {}, {'Origin': self.origin, 'Cookie': cookie})[0], 403)
        self.assertEqual(self.request('POST', '/api/unknown', {}, {'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf})[0], 404)
        self.assertEqual(self.request('POST', '/api/auth/logout', headers={'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf})[0], 200)
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': cookie})[0], 401)

    def test_origin_host_reset_and_expiry(self):
        self.store.set_password('a-long-test-password')
        self.assertEqual(self.request('POST', '/api/auth/login', {'password': 'a-long-test-password'})[0], 403)
        self.assertEqual(self.request('GET', '/api/data', headers={'Host': 'evil.test', 'X-Forwarded-Host': self.origin})[0], 403)
        cookie, csrf = self.login()
        self.assertEqual(self.request('GET', '/api/data', headers={'Cookie': cookie, 'Origin': 'http://evil.test'})[0], 403)
        with self.store._connect() as conn:
            conn.execute('UPDATE sessions SET expires=0')
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': cookie})[0], 401)
        cookie, csrf = self.login()
        self.store.set_password('another-long-password')
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': cookie})[0], 401)

    def test_remember_cookie_restart_and_logout(self):
        self.store.set_password('a-long-test-password')
        headers = {'Origin': self.origin}
        self.assertEqual(self.request('POST', '/api/auth/login', {'password': 'a-long-test-password', 'remember': 'true'}, headers)[0], 400)
        status, response, data = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password', 'remember': False}, headers)
        self.assertEqual(status, 200)
        self.assertNotIn('Max-Age', response['Set-Cookie'])
        session_cookie = response['Set-Cookie'].split(';')[0]
        session_csrf = data['csrf_token']
        status, response, data = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password', 'remember': True}, headers)
        self.assertEqual(status, 200)
        self.assertIn('Max-Age=2592000', response['Set-Cookie'])
        persistent_cookie = response['Set-Cookie'].split(';')[0]
        csrf = data['csrf_token']
        with self.store._connect() as conn:
            expiries = [row[0] for row in conn.execute('SELECT expires FROM sessions ORDER BY expires')]
        import time
        self.assertLess(expiries[0] - time.time(), fuel_auth.SESSION_SECONDS)
        self.assertGreater(expiries[1] - time.time(), fuel_auth.REMEMBER_SECONDS - 10)
        replacement = server.make_server('127.0.0.1', 0, server.RuntimeConfig(self.root / 'db', self.root / 'auth'))
        threading.Thread(target=replacement.serve_forever, daemon=True).start()
        self.addCleanup(replacement.server_close)
        self.addCleanup(replacement.shutdown)
        self.httpd, self.origin = replacement, replacement.origin
        for cookie in (session_cookie, persistent_cookie):
            self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': cookie})[0], 200)
        self.assertEqual(self.request('POST', '/api/auth/logout', headers={'Origin': self.origin, 'Cookie': persistent_cookie, 'X-CSRF-Token': csrf})[0], 200)
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': persistent_cookie})[0], 401)
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': session_cookie})[0], 200)
        self.assertEqual(self.request('POST', '/api/auth/logout', headers={'Origin': self.origin, 'Cookie': session_cookie, 'X-CSRF-Token': session_csrf})[0], 200)
        self.assertEqual(self.request('GET', '/api/auth/session', headers={'Cookie': session_cookie})[0], 401)

    def test_global_throttle_survives_restart_and_serializes_attempts(self):
        self.store.set_password('a-long-test-password')
        def wrong(_):
            try:
                return self.store.login('wrong')
            except fuel_auth.LoginThrottled:
                return 'locked'
        with ThreadPoolExecutor(max_workers=12) as pool:
            results = list(pool.map(wrong, range(12)))
        self.assertEqual(results.count(None), fuel_auth.LOGIN_FAILURE_LIMIT)
        self.assertEqual(results.count('locked'), 12 - fuel_auth.LOGIN_FAILURE_LIMIT)
        with self.assertRaises(fuel_auth.LoginThrottled):
            fuel_auth.AuthStore(self.root / 'auth').login('a-long-test-password')
        with self.store._connect() as conn:
            conn.execute('UPDATE login_limit SET locked_until=1')
        self.assertIsNotNone(self.store.login('a-long-test-password'))

    def test_throttle_http_and_password_policy(self):
        with self.assertRaises(ValueError):
            self.store.set_password('short')
        self.store.set_password('123456')  # Synthetic test PIN; never a real credential.
        self.assertIsNotNone(self.store.login('123456'))
        self.store.set_password('a-long-test-password')
        for _ in range(fuel_auth.LOGIN_FAILURE_LIMIT):
            status, _, _ = self.request('POST', '/api/auth/login', {'password': 'wrong'}, {'Origin': self.origin, 'X-Forwarded-For': '1.2.3.4'})
            self.assertEqual(status, 401)
        status, headers, _ = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password'}, {'Origin': self.origin, 'X-Forwarded-For': '5.6.7.8'})
        self.assertEqual(status, 429)
        self.assertEqual(headers['Cache-Control'], 'no-store')

    def test_auth_state_rejects_symlinks_and_insecure_modes(self):
        target = self.root / 'target'
        target.mkdir(mode=0o700)
        link = self.root / 'link'
        link.symlink_to(target, target_is_directory=True)
        with self.assertRaises(OSError):
            fuel_auth.AuthStore(link).set_password('a-long-test-password')
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o700)
        auth = self.root / 'auth'
        auth.mkdir(mode=0o700)
        victim = self.root / 'victim'
        victim.write_text('untouched')
        victim.chmod(0o644)
        (auth / 'auth.sqlite3').symlink_to(victim)
        with self.assertRaises(OSError):
            self.store.set_password('a-long-test-password')
        self.assertEqual(victim.read_text(), 'untouched')
        self.assertEqual(stat.S_IMODE(victim.stat().st_mode), 0o644)
        (auth / 'auth.sqlite3').unlink()
        victim.chmod(0o600)
        os.link(victim, auth / 'auth.sqlite3')
        with self.assertRaises(PermissionError):
            self.store.set_password('a-long-test-password')
        self.assertEqual(victim.read_text(), 'untouched')
        (auth / 'auth.sqlite3').unlink()
        with self.assertRaises(OSError):
            fuel_auth.AuthStore(link / 'nested').set_password('a-long-test-password')
        auth.chmod(0o755)
        with self.assertRaises(PermissionError):
            self.store.set_password('a-long-test-password')
        self.assertEqual(stat.S_IMODE(auth.stat().st_mode), 0o755)
        auth.chmod(0o700)
        self.store.set_password('a-long-test-password')
        (auth / 'auth.sqlite3').chmod(0o644)
        self.assertFalse(self.store.initialized())
        with self.assertRaises(PermissionError):
            self.store.set_password('a-long-test-password')

    def test_logout_allows_already_authorized_request_to_finish(self):
        self.store.set_password('a-long-test-password')
        cookie, csrf = self.login()
        entered, release = threading.Event(), threading.Event()
        def blocked(handler, payload, *, meals):
            self.assertFalse(meals)
            entered.set()
            self.assertTrue(release.wait(5))
            handler._json(200, {'completed': True})
        with mock.patch.object(server.FuelHandler, '_save_diary', blocked):
            with ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(self.request, 'POST', '/api/data', {}, {'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf})
                try:
                    self.assertTrue(entered.wait(5))
                    self.assertEqual(self.request('POST', '/api/auth/logout', headers={'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf})[0], 200)
                    self.assertEqual(self.request('POST', '/api/data', {}, {'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf})[0], 401)
                finally:
                    release.set()
                self.assertEqual(pending.result()[0], 200)

    def test_provider_credentials_authorization_and_lifecycle(self):
        path = '/api/provider-credentials'
        directory = self.root / 'auth' / 'providers'
        self.store.set_password('a-long-test-password')
        body = {'provider': 'openai', 'action': 'set', 'token': 'synthetic-key-one'}
        self.assertEqual(self.request('GET', path)[0], 401)
        self.assertEqual(self.request('POST', path, body, {'Origin': self.origin})[0], 401)
        cookie, csrf = self.login()
        headers = {'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf}
        self.assertEqual(self.request('POST', path, body, {'Origin': self.origin, 'Cookie': cookie})[0], 403)
        self.assertEqual(self.request('POST', path, body, {**headers, 'Origin': 'http://evil.test'})[0], 403)
        self.assertFalse(directory.exists())
        expected = {'providers': dict.fromkeys(('openai', 'anthropic', 'google', 'other'), False)}
        self.assertEqual(self.request('GET', path, headers={'Cookie': cookie})[2], expected)
        expected['providers']['openai'] = True
        for token in ('synthetic-key-one', 'synthetic-key-two'):
            body['token'] = token
            status, _, response = self.request('POST', path, body, headers)
            self.assertEqual((status, response), (200, expected))
            self.assertNotIn(token, json.dumps(response))
            self.assertEqual((directory / 'openai').read_text(), token)
        self.assertEqual(stat.S_IMODE(directory.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((directory / 'openai').stat().st_mode), 0o600)
        self.assertNotIn('synthetic-key-two', json.dumps(self.request('GET', '/api/data', headers={'Cookie': cookie})[2]))
        expected['providers']['openai'] = False
        self.assertEqual(self.request('POST', path, {'provider': 'openai', 'action': 'delete'}, headers)[2], expected)
        self.assertEqual(self.request('POST', path, {'provider': 'openai', 'action': 'delete'}, headers)[2], expected)
        self.assertFalse((directory / 'openai').exists())
        for provider in ('anthropic', 'google', 'other'):
            expected['providers'][provider] = True
            self.assertEqual(self.request('POST', path, {'provider': provider, 'action': 'set', 'token': 'test-key'}, headers)[2], expected)

    def test_provider_credentials_validation_and_store_failure(self):
        self.store.set_password('a-long-test-password')
        cookie, csrf = self.login()
        headers = {'Origin': self.origin, 'Cookie': cookie, 'X-CSRF-Token': csrf}
        path = '/api/provider-credentials'
        invalid = [None, [], {}, {'provider': [], 'action': 'set', 'token': 'x'},
                   {'provider': 'bad', 'action': 'set', 'token': 'x'},
                   {'provider': 'openai', 'action': 'delete', 'token': 'secret'},
                   {'provider': 'openai', 'action': 'set', 'token': 'secret', 'extra': 1},
                   {'provider': 'openai', 'action': 'set'},
                   *({'provider': 'openai', 'action': 'set', 'token': value} for value in ('', 'bad key', 'é', 'x' * 4097, 42)),
                   {'provider': 'openai', 'action': 'unknown'}]
        for payload in invalid:
            with self.subTest(payload=payload):
                status, _, result = self.request('POST', path, payload, headers)
                self.assertEqual(status, 400)
                self.assertEqual(result, {'error': 'invalid request'})
        self.assertFalse((self.root / 'auth' / 'providers').exists())
        with mock.patch('server.provider_credentials.CredentialStore', side_effect=RuntimeError('synthetic-secret')):
            for method, payload in [('GET', None), ('POST', {'provider': 'openai', 'action': 'set', 'token': 'synthetic-secret'})]:
                status, _, result = self.request(method, path, payload, headers)
                self.assertEqual((status, result), (500, {'error': 'credential store unavailable'}))

    def test_proxy_configuration(self):
        with self.assertRaises(ValueError):
            server.make_server('0.0.0.0', 0, server.RuntimeConfig(self.root / 'db', self.root / 'auth'))
        with self.assertRaises(ValueError):
            server.make_server('127.0.0.1', 0, server.RuntimeConfig(self.root / 'db', self.root / 'auth', 'http://example.com'))
        for invalid in ('https://example.com:443', 'https://Example.com', 'https://example.com:0443', 'https://example.com:0'):
            with self.subTest(origin=invalid), self.assertRaises(ValueError):
                server.make_server('127.0.0.1', 0, server.RuntimeConfig(self.root / 'db', self.root / 'auth', invalid))
        proxy = server.make_server('127.0.0.1', 0, server.RuntimeConfig(self.root / 'db', self.root / 'auth', 'https://example.com'))
        self.addCleanup(proxy.server_close)
        threading.Thread(target=proxy.serve_forever, daemon=True).start()
        self.addCleanup(proxy.shutdown)
        self.store.set_password('a-long-test-password')
        self.httpd, self.origin = proxy, proxy.origin
        cookie, _ = self.login()
        self.assertTrue(cookie.startswith('fuel_session='))
        status, headers, _ = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password'}, {'Origin': self.origin})
        self.assertIn('Secure', headers['Set-Cookie'])
        self.assertEqual(status, 200)


if __name__ == '__main__':
    unittest.main()
