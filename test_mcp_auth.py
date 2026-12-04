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
        one, token = self.store.issue('one', {'read'})
        two, other = self.store.issue('two', {'write'})
        self.assertIsNone(self.store.authenticate(token))
        self.store.set_enabled(True)
        self.assertEqual(self.store.authenticate(token)['grants'], {'read'})
        self.assertEqual(self.store.authenticate(other)['grants'], {'write'})
        self.assertEqual({x['id'] for x in self.store.list_clients()}, {one, two})
        self.assertNotIn(token, repr(self.store.list_clients()))
        self.assertNotIn(token.encode(), (self.path / 'mcp.sqlite3').read_bytes())
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((self.path / 'mcp.sqlite3').stat().st_mode), 0o600)
        self.store.set_enabled(False)
        self.assertIsNone(self.store.authenticate(token))
        self.store.set_enabled(True)
        self.assertTrue(self.store.revoke(one))
        self.assertFalse(self.store.revoke(one))
        self.assertIsNone(self.store.authenticate(token))
        self.assertIsNotNone(self.store.authenticate(other))
        self.assertTrue(MCPAuthStore(self.path).enabled())

    def test_validation(self):
        for name in ('', ' ', 'a\n', 'x' * 129, None):
            with self.assertRaises(ValueError):
                self.store.issue(name, {'read'})
        for grants in ([], {'admin'}, 'read', [None]):
            with self.assertRaises(ValueError):
                self.store.issue('client', grants)
        for token in (None, '', 'é' * 43, 'x' * 1000):
            self.assertIsNone(self.store.authenticate(token))
        with self.assertRaises(ValueError):
            self.store.set_enabled(1)

    def test_concurrent_limit(self):
        def issue(_):
            try:
                return MCPAuthStore(self.path).issue('client', {'read'})
            except ClientLimitError:
                return None
        with mock.patch('mcp_auth.MAX_CLIENTS', 3):
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(issue, range(16)))
        self.assertEqual(sum(r is not None for r in results), 3)
        self.assertEqual(len(self.store.list_clients()), 3)

    def test_unsafe_storage_rejected(self):
        self.store.enabled()
        db = self.path / 'mcp.sqlite3'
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
