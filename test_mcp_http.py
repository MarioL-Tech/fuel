import http.client
import json
from pathlib import Path
import socket
import tempfile
import threading
import time
import unittest
from unittest import mock

import db
import fuel_auth
import server


class MCPHTTP(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.auth = root / 'auth'
        self.path = root / 'data.db'
        db.initialize_database(self.path)
        data = server.default_data()
        data['settings']['mcp_access'] = 'read-write'
        data['days']['2025-01-01'] = {'water': 500, 'note': 'SECRET', 'symptoms': {'pain': 9}, 'weight': 80, 'meals': [{'name': 'Lunch', 'note': 'SECRET', 'items': [{'name': 'Apple', 'kcal': 50, 'note': 'SECRET'}]}]}
        db.write_data(self.path, data)
        fuel_auth.AuthStore(self.auth).set_password('a-long-test-password')
        self.start(False)

    def start(self, enabled):
        self.httpd = server.make_server('127.0.0.1', 0, server.RuntimeConfig(self.path, self.auth, mcp_enabled=enabled))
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
        try:
            conn.request(method, path, body, h)
            res = conn.getresponse()
            raw = res.read()
            return res.status, dict(res.getheaders()), json.loads(raw) if raw else None
        finally:
            conn.close()

    def open_upload(self, token, length=100):
        sock = socket.create_connection(('127.0.0.1', self.httpd.server_port), timeout=2)
        self.addCleanup(sock.close)
        sock.sendall((f'POST /mcp HTTP/1.1\r\nHost: {self.origin.split("://")[1]}\r\n'
                      f'Authorization: Bearer {token}\r\nContent-Type: application/json\r\n'
                      f'Content-Length: {length}\r\nConnection: close\r\n\r\n').encode())
        return sock

    def upload_status(self, sock):
        response = http.client.HTTPResponse(sock)
        response.begin()
        status = response.status
        response.read()
        return status

    def test_authentication_precedes_body_read(self):
        self.start(True)
        sock = self.open_upload('invalid')
        # No body is sent: rejection must not depend on a client finishing its upload.
        self.assertEqual(self.upload_status(sock), 401)

    def test_concurrent_uploads_are_globally_bounded(self):
        with mock.patch.object(server, 'MCP_MAX_CONCURRENT', 2), mock.patch.object(server, 'MCP_CONNECTIONS', threading.BoundedSemaphore(2)):
            self.start(True)
            _, token = self.httpd.mcp_auth.issue('agent', ['read'])
            entered = threading.Event()
            count_lock = threading.Lock()
            count = 0
            authenticate = self.httpd.mcp_auth.authenticate

            def observed_auth(token):
                nonlocal count
                result = authenticate(token)
                with count_lock:
                    count += 1
                    if count >= 2:
                        entered.set()
                return result

            with mock.patch.object(self.httpd.mcp_auth, 'authenticate', side_effect=observed_auth):
                first = self.open_upload(token)
                second = self.open_upload(token)
                self.assertTrue(entered.wait(2), 'uploads did not reach authentication')
                # The limit is process-wide, including requests to another server.
                self.start(True)
                third = self.open_upload(token)
                self.assertEqual(self.upload_status(third), 503)
                for sock in (first, second):
                    sock.sendall(b'{}' + b' ' * 98)
                    self.assertEqual(self.upload_status(sock), 404)
                self.assertEqual(self.request('GET', '/mcp', headers={'Authorization': 'Bearer ' + token})[0], 405)

    def test_revocation_during_upload_rechecked_before_processing(self):
        self.start(True)
        client_id, token = self.httpd.mcp_auth.issue('agent', ['read'])
        entered = threading.Event()
        original = self.httpd.mcp_auth.authenticate

        def observe(value):
            result = original(value)
            entered.set()
            return result

        with mock.patch.object(self.httpd.mcp_auth, 'authenticate', side_effect=observe):
            sock = self.open_upload(token, 2)
            self.assertTrue(entered.wait(2))
            with server.MCP_LOCK:
                self.httpd.mcp_auth.revoke(client_id)
            sock.sendall(b'{}')
            self.assertEqual(self.upload_status(sock), 401)

    def test_upload_has_total_deadline(self):
        with mock.patch.object(server, 'MCP_BODY_TIMEOUT', 0.6, create=True):
            self.start(True)
            _, token = self.httpd.mcp_auth.issue('agent', ['read'])
            sock = self.open_upload(token, 100)
            started = time.monotonic()
            # Keep sending faster than a per-read timeout, but longer than the
            # total budget. A per-operation socket timeout alone cannot pass.
            sent = 0
            for _ in range(12):
                try:
                    sock.sendall(b' ')
                    sent += 1
                except OSError:
                    break
                time.sleep(0.1)
            self.assertGreaterEqual(sent, 4, 'upload closed before exercising the deadline')
            try:
                status = self.upload_status(sock)
            except (http.client.RemoteDisconnected, ConnectionResetError, BrokenPipeError):
                status = None
            self.assertIn(status, (None, 408))
            self.assertLess(time.monotonic() - started, 2.0)

    def test_slow_response_does_not_block_revocation(self):
        self.start(True)
        _, headers, login = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password'}, {'Origin': self.origin})
        admin = {'Origin': self.origin, 'Cookie': headers['Set-Cookie'].split(';')[0], 'X-CSRF-Token': login['csrf_token']}
        _, _, issued = self.request('POST', '/api/mcp-clients', {'action': 'issue', 'name': 'agent', 'grants': ['read']}, admin)
        bearer = {'Authorization': 'Bearer ' + issued['token']}
        init = {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-11-25', 'capabilities': {}, 'clientInfo': {'name': 'test', 'version': '1'}}}
        _, headers, _ = self.request('POST', '/mcp', init, bearer)
        bearer['Mcp-Session-Id'] = headers['Mcp-Session-Id']
        self.request('POST', '/mcp', {'jsonrpc': '2.0', 'method': 'notifications/initialized'}, bearer)
        call = {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': 'get_day', 'arguments': {'date': '2025-01-01'}}}
        entered, release = threading.Event(), threading.Event()
        original_send = server.FuelHandler._send
        errors = []
        results = []

        def slow_send(handler, *args, **kwargs):
            if handler.path == '/mcp':
                entered.set()
                if not release.wait(5):
                    raise TimeoutError('test did not release response')
            return original_send(handler, *args, **kwargs)

        def request_mcp():
            try:
                results.append(self.request('POST', '/mcp', call, bearer))
            except Exception as exc:
                errors.append(exc)

        with mock.patch.object(server.FuelHandler, '_send', slow_send):
            thread = threading.Thread(target=request_mcp, daemon=True)
            thread.start()
            try:
                self.assertTrue(entered.wait(2), 'MCP response did not start')
                status, _, _ = self.request('POST', '/api/mcp-clients', {'action': 'revoke', 'id': issued['id']}, admin)
                self.assertEqual(status, 200)
            finally:
                release.set()
                thread.join(3)
            self.assertFalse(thread.is_alive())
            self.assertEqual(errors, [])
            self.assertIn('Apple', json.dumps(results[0][2]))
            self.assertNotIn('SECRET', json.dumps(results[0][2]))
        self.assertEqual(self.request('POST', '/mcp', call, bearer)[0], 401)

    def test_end_to_end(self):
        self.assertEqual(self.request('GET', '/mcp')[0], 404)
        self.start(True)
        self.assertEqual(self.request('GET', '/api/mcp-clients')[0], 401)
        _, headers, login = self.request('POST', '/api/auth/login', {'password': 'a-long-test-password'}, {'Origin': self.origin})
        admin = {'Origin': self.origin, 'Cookie': headers['Set-Cookie'].split(';')[0], 'X-CSRF-Token': login['csrf_token']}
        self.assertEqual(self.request('POST', '/api/mcp-clients', {'action': 'issue', 'name': 'agent', 'grants': ['write']}, admin)[0], 400)
        self.assertEqual(self.request('POST', '/api/mcp-clients', {'action': 'issue', 'name': 'agent', 'grants': ['read']}, {'Origin': self.origin, 'Cookie': admin['Cookie']})[0], 403)
        status, _, issued = self.request('POST', '/api/mcp-clients', {'action': 'issue', 'name': 'agent', 'grants': ['read']}, admin)
        self.assertEqual(status, 201)
        token = issued['token']
        listing = self.request('GET', '/api/mcp-clients', headers=admin)[2]
        self.assertNotIn(token, json.dumps(listing))
        bearer = {'Authorization': 'Bearer ' + token}
        self.assertEqual(self.request('GET', '/mcp', headers=bearer)[0], 405)
        self.assertEqual(self.request('GET', '/mcp', headers={'Cookie': admin['Cookie']})[0], 401)
        self.assertEqual(self.request('GET', '/mcp', headers={**bearer, 'Host': 'evil'})[0], 403)
        self.assertEqual(self.request('GET', '/mcp', headers={**bearer, 'Origin': 'http://evil'})[0], 403)
        init = {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-11-25', 'capabilities': {}, 'clientInfo': {'name': 'test', 'version': '1'}}}
        status, headers, response = self.request('POST', '/mcp', init, bearer)
        self.assertEqual((status, response['result']['protocolVersion']), (200, '2025-11-25'))
        bearer['Mcp-Session-Id'] = headers['Mcp-Session-Id']
        self.assertEqual(self.request('POST', '/mcp', {'jsonrpc': '2.0', 'method': 'notifications/initialized'}, bearer)[0], 202)
        self.assertEqual(self.request('POST', '/mcp', {'jsonrpc': '2.0', 'id': 8, 'method': 'ping'}, {**bearer, 'MCP-Protocol-Version': 'bad'})[0], 400)
        self.assertEqual(self.request('GET', '/mcp', headers={**bearer, 'MCP-Protocol-Version': 'bad'})[0], 400)
        self.assertEqual(self.request('POST', '/mcp', {'jsonrpc': '2.0', 'id': 12, 'result': {}}, bearer)[0], 202)
        _, _, second = self.request('POST', '/api/mcp-clients', {'action': 'issue', 'name': 'other', 'grants': ['read']}, admin)
        self.assertEqual(self.request('POST', '/mcp', {'jsonrpc': '2.0', 'id': 8, 'method': 'ping'}, {'Authorization': 'Bearer ' + second['token'], 'Mcp-Session-Id': bearer['Mcp-Session-Id']})[0], 404)
        _, _, tools = self.request('POST', '/mcp', {'jsonrpc': '2.0', 'id': 9, 'method': 'tools/list'}, bearer)
        self.assertEqual([tool['name'] for tool in tools['result']['tools']], ['get_day'])
        call = {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': 'get_day', 'arguments': {'date': '2025-01-01'}}}
        status, _, response = self.request('POST', '/mcp', call, bearer)
        self.assertEqual(status, 200)
        text = response['result']['content'][0]['text']
        self.assertNotIn('SECRET', text)
        self.assertNotIn('weight', text)
        self.assertIn('Apple', text)
        self.assertEqual(self.request('DELETE', '/mcp', headers={'Authorization': 'Bearer ' + second['token'], 'Mcp-Session-Id': bearer['Mcp-Session-Id']})[0], 404)
        self.assertEqual(self.request('DELETE', '/mcp', headers=bearer)[0], 200)
        self.assertEqual(self.request('POST', '/mcp', call, bearer)[0], 404)
        self.request('POST', '/api/mcp-clients', {'action': 'revoke', 'id': issued['id']}, admin)
        self.assertEqual(self.request('POST', '/mcp', call, bearer)[0], 401)
        self.start(False)
        self.assertEqual(self.request('POST', '/mcp', call, {'Authorization': 'Bearer ' + second['token']})[0], 404)


if __name__ == '__main__':
    unittest.main()
