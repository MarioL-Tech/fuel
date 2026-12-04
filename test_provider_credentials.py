import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from provider_credentials import CredentialStore, CredentialStoreError


class CredentialStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "credentials"
        self.store = CredentialStore(self.path)

    def test_lifecycle_and_permissions(self):
        self.assertEqual(stat.S_IMODE(self.path.stat().st_mode), 0o700)
        for provider in ("openai", "anthropic", "google", "other"):
            self.assertFalse(self.store.status(provider))
            self.store.set(provider, "synthetic-key-123")
            self.assertTrue(self.store.status(provider))
            self.assertEqual(stat.S_IMODE((self.path / provider).stat().st_mode), 0o600)
            self.assertEqual(self.store._read_for_authorized_integration(provider), "synthetic-key-123")
            self.store.set(provider, "synthetic-replacement")
            self.assertEqual(self.store._read_for_authorized_integration(provider), "synthetic-replacement")
            self.assertTrue(self.store.delete(provider))
            self.assertFalse(self.store.delete(provider))
            self.assertIsNone(self.store._read_for_authorized_integration(provider))

    def test_validation_and_no_secret_in_repr_or_errors(self):
        secret = "synthetic-secret"
        self.store.set("openai", secret)
        self.assertNotIn(secret, repr(self.store))
        for provider in ("../openai", "OPENAI", "", None):
            with self.assertRaises(ValueError) as error:
                self.store.set(provider, secret)
            self.assertNotIn(secret, str(error.exception))
        for key in ("", " ", "x\n", "é", "x" * 4097, None):
            with self.assertRaises(ValueError):
                self.store.set("openai", key)
        self.assertEqual(self.store._read_for_authorized_integration("openai"), secret)
        self.store.set("openai", "x" * 4096)

    def test_symlinks_and_unsafe_permissions_rejected(self):
        outside = Path(self.temp.name) / "outside"
        outside.write_text("synthetic-outside")
        (self.path / "openai").symlink_to(outside)
        for action in (lambda: self.store.status("openai"),
                       lambda: self.store.set("openai", "synthetic"),
                       lambda: self.store.delete("openai"),
                       lambda: self.store._read_for_authorized_integration("openai")):
            with self.assertRaises(CredentialStoreError):
                action()
        self.assertEqual(outside.read_text(), "synthetic-outside")
        (self.path / "openai").unlink()
        self.store.set("openai", "synthetic")
        (self.path / "openai").chmod(0o644)
        with self.assertRaises(CredentialStoreError):
            self.store.status("openai")
        self.path.chmod(0o755)
        with self.assertRaises(CredentialStoreError):
            self.store.status("openai")
        link = Path(self.temp.name) / "link"
        link.symlink_to(self.path, target_is_directory=True)
        with self.assertRaises(CredentialStoreError):
            CredentialStore(link)
        with self.assertRaises(CredentialStoreError):
            CredentialStore(link / "nested")

    def test_hardlinks_and_non_regular_files_rejected(self):
        file = self.path / "openai"
        file.write_text("synthetic")
        file.chmod(0o600)
        os.link(file, self.path / "extra")
        with self.assertRaises(CredentialStoreError):
            self.store.status("openai")
        file.unlink()
        os.mkfifo(file, 0o600)
        with self.assertRaises(CredentialStoreError):
            self.store.status("openai")

    def test_atomic_failure_preserves_previous_and_cleans_temp(self):
        self.store.set("openai", "synthetic-old")
        with mock.patch("provider_credentials.os.replace", side_effect=OSError("synthetic failure")):
            with self.assertRaises(CredentialStoreError):
                self.store.set("openai", "synthetic-new")
        self.assertEqual(self.store._read_for_authorized_integration("openai"), "synthetic-old")
        self.assertEqual({p.name for p in self.path.iterdir()}, {"openai"})

    def test_path_validation_and_invalid_content(self):
        for path in ("relative", "/", "/tmp/../unsafe", "/tmp//unsafe"):
            with self.assertRaises(ValueError):
                CredentialStore(path)
        self.store.set("google", "synthetic")
        (self.path / "google").write_bytes(b"invalid\n")
        with self.assertRaises(CredentialStoreError):
            self.store._read_for_authorized_integration("google")


if __name__ == "__main__":
    unittest.main()
