import concurrent.futures
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from mcp_auth import MCPAuthStore, ClientLimitError


class MCPAuthTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'auth'
        self.store = MCPAuthStore(self.path)

    def test_lifecycle_and_hash_only(self):
        self.assertFalse(self.store.enabled())
        with self.assertRaises(PermissionError):
            self.store.issue('one', {'nutrition:read'})
        self.store.set_enabled(True)
        one, token = self.store.issue('one', {'nutrition:read'})
        two, other = self.store.issue('two', {'medication:write'})
        self.assertEqual(self.store.authenticate(token)['grants'], {'nutrition:read'})
        self.assertEqual(self.store.authenticate(other)['grants'], {'medication:write'})
        self.assertEqual({x['id'] for x in self.store.list_clients()}, {one, two})
        self.assertFalse(token in repr(self.store.list_clients()))
        self.assertFalse(token.encode() in (self.path / 'mcp-scoped.sqlite3').read_bytes())
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((self.path / 'mcp-scoped.sqlite3').stat().st_mode), 0o600)
        self.assertTrue(self.store.revoke(one))
        self.assertFalse(self.store.revoke(one))
        self.assertIsNone(self.store.authenticate(token))
        self.assertIsNotNone(self.store.authenticate(other))
        self.assertTrue(MCPAuthStore(self.path).enabled())
        self.store.set_enabled(False)
        self.assertIsNone(self.store.authenticate(other))
        self.store.set_enabled(True)
        self.assertIsNone(self.store.authenticate(other))
        self.assertEqual(self.store.list_clients(), [])

    def test_isolated_scopes_and_fresh_authorization(self):
        self.assertIsNone(self.store.authenticate('x' * 43))
        self.assertFalse(self.path.exists())
        self.store.set_enabled(True)
        client, token = self.store.issue('test', {'sleep:read', 'medication:write'})
        self.assertEqual(self.store.authorize(token, 'sleep:read', 'medication:write'), client)
        for required in ((), ('medication:read',), ('sleep:write',), ('nutrition:read',),
                         ('sleep:read', 'symptoms:read'), ('weight:write',), ('routines:write',)):
            with self.assertRaises(PermissionError):
                self.store.authorize(token, *required)
        MCPAuthStore(self.path).revoke(client)
        with self.assertRaises(PermissionError):
            self.store.authorize(token, 'sleep:read')

    def test_validation(self):
        for name in ('', ' ', 'a\n', 'x' * 129, None):
            with self.assertRaises(ValueError):
                self.store.issue(name, {'nutrition:read'})
        for grants in ([], {'admin'}, {'read'}, {'write'}, {'*'}, 'nutrition:read', [None]):
            with self.assertRaises(ValueError):
                self.store.issue('client', grants)
        for token in (None, '', 'é' * 43, 'x' * 1000):
            self.assertIsNone(self.store.authenticate(token))
        with self.assertRaises(ValueError):
            self.store.set_enabled(1)

    def test_concurrent_limit(self):
        self.store.set_enabled(True)
        def issue(_):
            try:
                return MCPAuthStore(self.path).issue('client', {'nutrition:read'})
            except ClientLimitError:
                return None
        with mock.patch('mcp_auth.MAX_CLIENTS', 3):
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(issue, range(16)))
        self.assertEqual(sum(r is not None for r in results), 3)
        self.assertEqual(len(self.store.list_clients()), 3)

    def test_unsafe_storage_rejected(self):
        self.store.enabled()
        db = self.path / 'mcp-scoped.sqlite3'
        db.chmod(0o644)
        with self.assertRaises(PermissionError):
            self.store.list_clients()
        db.chmod(0o600)
        db.unlink()
        outside = Path(self.temp.name) / 'outside'
        outside.write_text('safe')
        db.symlink_to(outside)
        with self.assertRaises(OSError):
            self.store.enabled()
        self.assertEqual(outside.read_text(), 'safe')
        db.unlink()
        os.link(outside, db)
        outside.chmod(0o600)
        with self.assertRaises(PermissionError):
            self.store.enabled()


if __name__ == '__main__':
    unittest.main()
