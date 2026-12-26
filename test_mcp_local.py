import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest

import db
from mcp_auth import MCPAuthStore
from mcp_local import listener
from mcp_tools import DiaryTools, READS
from server import DEFAULT_TARGETS, default_data, read_data


DATE = '2026-03-29'
INIT = dict(jsonrpc='2.0', id=1, method='initialize', params={
    'clientInfo': {'name': 'test', 'version': '1'}, 'capabilities': {}, 'protocolVersion': '2025-11-25'})
READY = dict(jsonrpc='2.0', method='notifications/initialized')
LIST = dict(jsonrpc='2.0', id=2, method='tools/list')


def call(name):
    return dict(jsonrpc='2.0', id=3, method='tools/call', params={'name': name, 'arguments': {'date': DATE}})


def lines(*messages):
    return b''.join(json.dumps(message).encode() + b'\n' for message in messages)


class LocalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = MCPAuthStore(self.root / 'auth')
        self.store.set_enabled(True)
        self.data = default_data()
        self.data['profile'] = {'chronic_illness': True, 'chronic_illness_note': 'PRIVATE'}
        self.data['targets']['weightGoal'] = 999
        self.data['days'][DATE] = {
            'weight': 73, 'note': 'PRIVATE', 'water': 340,
            'meals': [{'name': 'Oats', 'notes': 'PRIVATE', 'items': [
                {'name': 'Pear', 'qty': '50 g', 'kcal': 31, 'brand': {'note': 'PRIVATE'}, 'per100': {'extra': 'PRIVATE'}}]}],
            'symptoms': {'pain': 0, 'dizziness': False, 'extra': 'PRIVATE'},
            'wellbeing': {'energy': 2, 'extra': 'PRIVATE'},
            'sleep': {'minutes': 360, 'quality': None, 'note': 'PRIVATE'},
            'attacks': {'a': {'aura': None, 'medication': 'PRIVATE', 'triggers': 'PRIVATE'}},
            'doses': {'b': {'status': 'taken', 'dose': '1 unit', 'note': 'PRIVATE'}},
        }
        self.data['routines'] = {'r': {'name': 'Toast', 'time': '10:00', 'weekdays': [7],
                                      'items': [], 'note': 'PRIVATE'}}

    def test_scopes_and_projections(self):
        expected = {'nutrition': {'water_ml', 'meals', 'current_targets'}, 'sleep': {'sleep'},
                    'weight': {'kg'}, 'symptoms': {'symptoms', 'attacks', 'wellbeing'},
                    'medication': {'doses'}, 'routines': {'routines'}}
        for tool, (area, _) in READS.items():
            _, token = self.store.issue('fixture', {area + ':read'})
            tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
            self.assertEqual(tools.available(), [tool])
            for other in READS.keys() - {tool}:
                with self.assertRaises(PermissionError):
                    tools.call(other, DATE)
            result = tools.call(tool, DATE)
            self.assertEqual(set(result), expected[area])
            self.assertNotIn('PRIVATE', json.dumps(result))
            self.assertNotIn('weightGoal', json.dumps(result))
            if area in ('sleep', 'symptoms', 'medication'):
                self.data['profile']['chronic_illness'] = False
                with self.assertRaises(PermissionError):
                    tools.call(tool, DATE)
                self.data['profile']['chronic_illness'] = True

    def test_cli_stdio(self):
        path = self.root / 'test.db'
        db.write_data(path, self.data)
        credential = self.root / 'client'
        cli = [sys.executable, '-B', str(Path(__file__).with_name('mcp_local.py'))]
        issue = cli + ['issue', '--auth-dir', self.root / 'auth', '--name', 'sample',
                       '--grant', 'nutrition:read', '--credential', credential]
        subprocess.run(issue, capture_output=True, check=True, timeout=10)
        self.assertNotEqual(subprocess.run(issue, capture_output=True, timeout=10).returncode, 0)
        self.assertEqual(len(self.store.list_clients()), 1)
        with listener(self.root, self.store, lambda: read_data(path), DEFAULT_TARGETS):
            proc = subprocess.run(cli + ['stdio', '--runtime-dir', self.root, '--credential', credential],
                                  input=lines(INIT, READY, LIST, call('get_nutrition'), call('get_weight')),
                                  capture_output=True, check=True, timeout=10)
        self.assertFalse((self.root / 'fuel.sock').exists())
        self.assertFalse(credential.read_bytes().strip() in proc.stdout + proc.stderr)
        self.assertNotIn(b'PRIVATE', proc.stdout)
        replies = [json.loads(line)['result'] for line in proc.stdout.splitlines()]
        self.assertEqual(len(replies), 4)
        self.assertEqual([tool['name'] for tool in replies[1]['tools']], ['get_nutrition'])
        self.assertEqual(json.loads(replies[2]['content'][0]['text'])['day']['water_ml'], 340)
        self.assertTrue(replies[3]['isError'])

    def test_bad_socket_paths_and_transport_limits(self):
        private = self.root / 'not-private'
        private.mkdir()
        private.chmod(0o755)
        with self.assertRaises(PermissionError):
            with listener(private, self.store, lambda: self.data, DEFAULT_TARGETS):
                self.fail()
        path = self.root / 'fuel.sock'
        path.write_text('leave intact')
        with self.assertRaises(OSError):
            with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
                self.fail()
        self.assertEqual(path.read_text(), 'leave intact')
        path.unlink()
        _, token = self.store.issue('fixture', {'sleep:read'})
        with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
            with socket.socket(socket.AF_UNIX) as conn:
                conn.settimeout(3)
                conn.connect(str(path))
                conn.sendall(token.encode() + b'\n' + b'{"id":1,"id":2}\n')
                self.assertEqual(json.loads(conn.recv(4096))['error']['code'], -32700)
                conn.sendall(b'x' * 65537)
                self.assertEqual(conn.recv(4096), b'')

    def test_live_revocation(self):
        client, token = self.store.issue('fixture', {'sleep:read'})
        with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
            with socket.socket(socket.AF_UNIX) as conn:
                conn.settimeout(3)
                conn.connect(str(self.root / 'fuel.sock'))
                conn.sendall(token.encode() + b'\n' + lines(INIT, READY, LIST))
                with conn.makefile('rb') as stream:
                    self.assertIn('result', json.loads(stream.readline()))
                    self.assertIn('result', json.loads(stream.readline()))
                    self.store.revoke(client)
                    conn.sendall(lines(call('get_sleep')))
                    self.assertEqual(stream.readline(), b'')
