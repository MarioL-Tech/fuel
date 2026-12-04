"""Private local provider credentials, not connected to Fuel's HTTP server.

This POSIX-only building block is for a future, explicitly authorized integration.
The caller must supply an absolute private directory path. It does not provide
access control between processes running as the same user.
"""

import os
import secrets
import stat

__all__ = ["CredentialStore", "CredentialStoreError"]

_PROVIDERS = frozenset({"openai", "anthropic", "google", "other"})
_MAX_KEY_BYTES = 4096


class CredentialStoreError(Exception):
    """The credential store is unavailable or contains unsafe data."""


def _provider(provider):
    if not isinstance(provider, str) or provider not in _PROVIDERS:
        raise ValueError("unsupported provider")
    return provider


def _key_bytes(key):
    if not isinstance(key, str):
        raise ValueError("invalid credential")
    # Provider API keys are opaque printable ASCII without whitespace.
    if not key or len(key) > _MAX_KEY_BYTES or any(not 33 <= ord(c) <= 126 for c in key):
        raise ValueError("invalid credential")
    return key.encode("ascii")


class CredentialStore:
    """Explicitly instantiated local store; never returns keys via public methods.

    Parent directories must already exist and no path component may be a
    symlink. The final directory is created if absent, or must already be
    owned by the effective user with exactly mode 0700.
    """

    def __init__(self, directory):
        path = os.fspath(directory)
        if not isinstance(path, str) or not path.startswith("/"):
            raise ValueError("credential directory must be an absolute path")
        parts = path.split("/")[1:]
        if not parts or any(part in ("", ".", "..") for part in parts):
            raise ValueError("invalid credential directory")
        self._parts = tuple(parts)
        # Fail closed on platforms missing the required descriptor protections.
        if not all(hasattr(os, name) for name in ("O_NOFOLLOW", "O_DIRECTORY")):
            raise CredentialStoreError("secure directory operations unavailable")
        fd = self._directory(create=True)
        os.close(fd)

    def _directory(self, *, create=False):
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
        fd = None
        try:
            fd = os.open("/", flags)
            for index, part in enumerate(self._parts):
                if create and index == len(self._parts) - 1:
                    try:
                        os.mkdir(part, 0o700, dir_fd=fd)
                    except FileExistsError:
                        pass
                next_fd = os.open(part, flags, dir_fd=fd)
                os.close(fd)
                fd = next_fd
            info = os.fstat(fd)
            if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                raise CredentialStoreError("unsafe credential directory")
            return fd
        except OSError as exc:
            if fd is not None:
                os.close(fd)
            raise CredentialStoreError("credential directory unavailable") from None
        except BaseException:
            if fd is not None:
                os.close(fd)
            raise

    @staticmethod
    def _open_file(directory_fd, provider):
        try:
            fd = os.open(provider, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory_fd)
        except FileNotFoundError:
            return None
        except OSError:
            raise CredentialStoreError("credential file unavailable") from None
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1
                    or info.st_size > _MAX_KEY_BYTES):
                raise CredentialStoreError("unsafe credential file")
            return fd
        except BaseException:
            os.close(fd)
            raise

    def status(self, provider):
        """Return only whether a provider has a safely stored credential."""
        provider = _provider(provider)
        directory_fd = self._directory()
        try:
            fd = self._open_file(directory_fd, provider)
            if fd is None:
                return False
            os.close(fd)
            return True
        finally:
            os.close(directory_fd)

    def set(self, provider, key):
        """Atomically replace a credential with a validated value."""
        provider = _provider(provider)
        data = _key_bytes(key)
        directory_fd = self._directory()
        temp = None
        fd = None
        try:
            existing = self._open_file(directory_fd, provider)
            if existing is not None:
                os.close(existing)
            temp = ".tmp-" + secrets.token_hex(16)
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory_fd)
            # Defeat restrictive umasks; the newly created file is ours.
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "wb") as stream:
                fd = None
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp, provider, src_dir_fd=directory_fd, dst_dir_fd=directory_fd)
            temp = None
            os.fsync(directory_fd)
        except OSError:
            raise CredentialStoreError("credential write failed") from None
        finally:
            if fd is not None:
                os.close(fd)
            if temp is not None:
                try:
                    os.unlink(temp, dir_fd=directory_fd)
                except FileNotFoundError:
                    pass
            os.close(directory_fd)

    def delete(self, provider):
        """Delete an existing credential; return whether one was present."""
        provider = _provider(provider)
        directory_fd = self._directory()
        try:
            fd = self._open_file(directory_fd, provider)
            if fd is None:
                return False
            os.close(fd)
            os.unlink(provider, dir_fd=directory_fd)
            os.fsync(directory_fd)
            return True
        except OSError:
            raise CredentialStoreError("credential deletion failed") from None
        finally:
            os.close(directory_fd)

    def _read_for_authorized_integration(self, provider):
        """Internal only. Future callers must enforce authorization themselves."""
        provider = _provider(provider)
        directory_fd = self._directory()
        try:
            fd = self._open_file(directory_fd, provider)
            if fd is None:
                return None
            with os.fdopen(fd, "rb") as stream:
                data = stream.read(_MAX_KEY_BYTES + 1)
            try:
                value = data.decode("ascii")
                _key_bytes(value)
            except (UnicodeDecodeError, ValueError):
                raise CredentialStoreError("invalid stored credential") from None
            return value
        except OSError:
            raise CredentialStoreError("credential read failed") from None
        finally:
            os.close(directory_fd)
