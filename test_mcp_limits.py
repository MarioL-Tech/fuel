"""Isolated socket-level regression tests for connection and MCP client quotas."""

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


class MCPLimits(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        db_path = root / 'data.db'
        db.initialize_database(db_path)
        data = server.default_data()
        data['settings']['mcp_access'] = 'read-only'
        db.write_data(db_path, data)
        # Patch before construction: connection limits may be initialized there.
        for name, value in (('MAX_CONNECTIONS', 2 if self._testMethodName == 'test_server_wide_connections_are_bounded_and_released' else 8), ('HEADER_TIMEOUT', 0.6),
                            ('MCP_MAX_CONCURRENT_PER_CLIENT', 4),
                            ('MCP_MAX_SESSIONS_PER_CLIENT', 8),
                            ('MCP_MAX_CONCURRENT', 8)):
            patcher = mock.patch.object(server, name, value, create=True)
            patcher.start()
            self.addCleanup(patcher.stop)
        limit = 2 if self._testMethodName == 'test_server_wide_connections_are_bounded_and_released' else 8
        for name, value in (('MCP_CONNECTIONS', 8), ('CONNECTIONS', limit)):
            patcher = mock.patch.object(server, name, threading.BoundedSemaphore(value), create=True)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.httpd = server.make_server('127.0.0.1', 0,
            server.RuntimeConfig(db_path, root / 'auth', mcp_enabled=True))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.host = self.httpd.origin.split('://', 1)[1]
        _, self.token_a = self.httpd.mcp_auth.issue('client-a', ['read'])
        _, self.token_b = self.httpd.mcp_auth.issue('client-b', ['read'])

    def connect(self):
        sock = socket.create_connection(('127.0.0.1', self.httpd.server_port), timeout=2)
        self.addCleanup(sock.close)
        return sock

    def request(self, method, token, body=None, session=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=2)
        headers = {'Host': self.host, 'Authorization': 'Bearer ' + token}
        if session:
            headers['Mcp-Session-Id'] = session
        if body is not None:
            body = json.dumps(body)
            headers['Content-Type'] = 'application/json'
        try:
            conn.request(method, '/mcp', body, headers)
            response = conn.getresponse()
            response.read()
            return response.status, dict(response.getheaders())
        finally:
            conn.close()

    def upload(self, token):
        sock = self.connect()
        sock.sendall((f'POST /mcp HTTP/1.1\r\nHost: {self.host}\r\n'
                      f'Authorization: Bearer {token}\r\nContent-Type: application/json\r\n'
                      'Content-Length: 100\r\nConnection: close\r\n\r\n').encode())
        return sock

    def upload_status(self, sock):
        response = http.client.HTTPResponse(sock)
        response.begin()
        response.read()
        return response.status

    def test_server_wide_connections_are_bounded_and_released(self):
        # Count actual handler starts, not just connections in the listen backlog.
        started = threading.Event()
        third_started = threading.Event()
        lock = threading.Lock()
        count = 0
        original = server.FuelHandler.setup

        def setup(handler):
            nonlocal count
            with lock:
                count += 1
                if count >= 2:
                    started.set()
                if count >= 3:
                    third_started.set()
            return original(handler)

        with mock.patch.object(server.FuelHandler, 'setup', setup):
            first, second = self.connect(), self.connect()
            first.sendall(b'GET / HTTP/1.1\r\nX-Wait: ')
            second.sendall(b'GET / HTTP/1.1\r\nX-Wait: ')
            self.assertTrue(started.wait(2), 'first two handlers did not start')
            third = self.connect()
            try:
                third.sendall(b'GET / HTTP/1.1\r\nX-Wait: ')
            except OSError:
                pass  # Immediate overload rejection is also acceptable.
            self.assertFalse(third_started.wait(0.25), 'more handlers than the connection limit')
            for sock in (first, second):
                sock.sendall(f'\r\nHost: {self.host}\r\nConnection: close\r\n\r\n'.encode())
                response = http.client.HTTPResponse(sock)
                response.begin()
                response.read()
                sock.close()
            third.close()
        # Eventually, a new complete request must work after releasing slots.
        deadline = time.monotonic() + 2
        while True:
            try:
                status, _ = self.request('GET', self.token_b)
                if status == 405:
                    break
            except (OSError, http.client.HTTPException):
                pass
            if time.monotonic() >= deadline:
                self.fail('server did not recover connection capacity')
            time.sleep(0.05)

    def test_header_trickle_has_total_deadline(self):
        sock = self.connect()
        sock.sendall(b'GET / HTTP/1.1\r\nX-Slow: ')
        start = time.monotonic()
        # Each byte arrives sooner than HEADER_TIMEOUT, but the incomplete
        # header lasts longer than the entire budget.
        closed = False
        for _ in range(16):
            time.sleep(0.1)
            try:
                sock.sendall(b'x')
                sock.settimeout(0.01)
                if sock.recv(4096, socket.MSG_PEEK) == b'':
                    closed = True
                    break
                # An HTTP error response also means the deadline was enforced.
                closed = True
                break
            except socket.timeout:
                continue
            except OSError:
                closed = True
                break
        self.assertTrue(closed, 'incomplete trickled header outlived its total deadline')
        self.assertLess(time.monotonic() - start, 1.6)

    def test_unauthenticated_login_body_has_total_deadline(self):
        fuel_auth.AuthStore(self.httpd.config.auth_dir).set_password('a-long-test-password')
        with mock.patch.object(server, 'CONNECTION_IDLE_TIMEOUT', 0.6):
            sock = self.connect()
            sock.sendall((f'POST /api/auth/login HTTP/1.1\r\nHost: {self.host}\r\n'
                          f'Origin: {self.httpd.origin}\r\nContent-Type: application/json\r\n'
                          'Content-Length: 100\r\nConnection: close\r\n\r\n').encode())
            start = time.monotonic()
            closed = False
            for _ in range(16):
                time.sleep(0.1)
                try:
                    sock.sendall(b' ')
                    sock.settimeout(0.01)
                    if sock.recv(4096, socket.MSG_PEEK) == b'':
                        closed = True
                        break
                    closed = True
                    break
                except socket.timeout:
                    continue
                except OSError:
                    closed = True
                    break
            self.assertTrue(closed, 'incomplete login body outlived its total deadline')
            self.assertLess(time.monotonic() - start, 1.6)

    def test_upload_quota_is_per_client(self):
        entered = threading.Event()
        lock = threading.Lock()
        count = 0
        original = self.httpd.mcp_auth.authenticate

        def authenticate(token):
            nonlocal count
            result = original(token)
            if token == self.token_a:
                with lock:
                    count += 1
                    if count >= server.MCP_MAX_CONCURRENT_PER_CLIENT:
                        entered.set()
            return result

        with mock.patch.object(self.httpd.mcp_auth, 'authenticate', side_effect=authenticate):
            uploads = [self.upload(self.token_a) for _ in range(server.MCP_MAX_CONCURRENT_PER_CLIENT)]
            self.assertTrue(entered.wait(2), 'uploads did not authenticate')
            excess = self.upload(self.token_a)
            self.assertEqual(self.upload_status(excess), 429)
            self.assertEqual(self.request('GET', self.token_b)[0], 405)
            for sock in uploads:
                sock.sendall(b'{}' + b' ' * 98)
                self.assertEqual(self.upload_status(sock), 404)
            self.assertEqual(self.request('GET', self.token_a)[0], 405)

    def test_session_quota_is_per_client_and_released(self):
        init = {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize',
                'params': {'protocolVersion': '2025-11-25', 'capabilities': {},
                           'clientInfo': {'name': 'test', 'version': '1'}}}
        sessions = []
        for _ in range(server.MCP_MAX_SESSIONS_PER_CLIENT):
            status, headers = self.request('POST', self.token_a, init)
            self.assertEqual(status, 200)
            sessions.append(headers['Mcp-Session-Id'])
        self.assertEqual(len(set(sessions)), len(sessions))
        self.assertEqual(self.request('POST', self.token_a, init)[0], 429)
        self.assertEqual(self.request('POST', self.token_b, init)[0], 200)
        self.assertEqual(self.request('DELETE', self.token_a, session=sessions[0])[0], 200)
        self.assertEqual(self.request('POST', self.token_a, init)[0], 200)


if __name__ == '__main__':
    unittest.main()
