"""Operator-controlled local MCP service. No network listener or browser sessions."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import socket
import socketserver
import sqlite3
import stat
import sys
import threading

from mcp_auth import MCPAuthStore
from mcp_changes import PROPOSALS
from mcp_protocol import MCPSession
from mcp_tools import DiaryTools, TOOLS


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError
    return result


def _invalid(_):
    raise ValueError


class _Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(10)
        line = self.rfile.readline(45)
        if len(line) != 44 or not line.endswith(b'\n'):
            return
        token = line[:-1].decode("ascii")
        tools = self.server.factory(token)
        session = MCPSession(tools)
        self.connection.settimeout(300)
        while True:
            raw = self.rfile.readline(65537)
            if not raw.endswith(b'\n') or len(raw) > 65536:
                return
            # This includes ping, list, notifications and initialized sessions.
            if self.server.stopping.is_set():
                return
            tools.available()
            try:
                message = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_invalid)
            except ValueError:
                reply = MCPSession._error(None, -32700, "Parse error")
            else:
                reply = session.handle(message)
            if reply is not None:
                self.wfile.write(json.dumps(reply, allow_nan=False, ensure_ascii=False).encode() + b'\n')


class _Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True

    def process_request(self, request, address):
        if not self.slots.acquire(False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()

    def handle_error(self, request, address):
        # Never log client data, exception text or credentials.
        pass


def private_dir(path):
    if not path.is_absolute() or path.resolve(strict=True) != path:
        raise PermissionError
    info = path.stat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise PermissionError


@contextmanager
def listener(directory, store, load, targets, reviews=None):
    """Use a trusted private runtime directory; never replace an existing path."""
    private_dir(directory)
    path = directory / "fuel.sock"
    with _Server(str(path), _Handler) as service:
        info = path.stat()
        service.slots = threading.BoundedSemaphore(8)
        service.stopping = threading.Event()
        service.factory = lambda token: DiaryTools(store, token, load, targets, reviews)
        thread = threading.Thread(target=service.serve_forever, daemon=True)
        thread.start()
        try:
            yield
        finally:
            service.stopping.set()
            service.shutdown()
            thread.join()
            if path.exists() and os.path.samestat(info, path.lstat()):
                path.unlink()


def _bridge(directory, credential):
    private_dir(directory)
    private_dir(credential.parent)
    fd = os.open(credential, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as source:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600):
            raise PermissionError
        line = source.read(45)
        if len(line) != 44 or not line.endswith(b'\n'):
            raise ValueError
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(10)
        conn.connect(str(directory / 'fuel.sock'))
        conn.sendall(line)
        conn.settimeout(None)

        def forward():
            try:
                while True:
                    data = os.read(0, 16384)
                    if not data:
                        break
                    conn.sendall(data)
                conn.shutdown(socket.SHUT_WR)
            except OSError:
                return

        threading.Thread(target=forward, daemon=True).start()
        while data := conn.recv(16384):
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    actions = parser.add_subparsers(dest='command', required=True)
    for name in ('enable', 'disable', 'list', 'revoke', 'issue'):
        action = actions.add_parser(name)
        action.add_argument('--auth-dir', type=Path, required=True)
        if name == 'revoke':
            action.add_argument('client_id')
        if name == 'issue':
            action.add_argument('--name', required=True)
            action.add_argument('--grant', action='append', required=True,
                                choices=sorted({area + ':read' for area, _ in TOOLS.values()} |
                                               {scope for scopes in PROPOSALS.values() for scope in scopes}))
            action.add_argument('--credential', type=Path, required=True)
    bridge = actions.add_parser('stdio')
    bridge.add_argument('--runtime-dir', type=Path, required=True)
    bridge.add_argument('--credential', type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == 'stdio':
            return _bridge(args.runtime_dir, args.credential)
        store = MCPAuthStore(args.auth_dir)
        if args.command in ('enable', 'disable'):
            store.set_enabled(args.command == 'enable')
        elif args.command == 'list':
            print(json.dumps(store.list_clients(), default=sorted))
        elif args.command == 'revoke':
            if not store.revoke(args.client_id):
                raise ValueError
        else:
            private_dir(args.credential.parent)
            client, token = store.issue(args.name, args.grant)
            try:
                fd = os.open(args.credential, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, 'w') as target:
                    target.write(token + '\n')
            except BaseException:
                store.revoke(client)
                raise
            print(client)
    except (OSError, sqlite3.Error, ValueError):
        sys.exit("Fuel MCP operation failed; check permissions, enablement and paths.")


if __name__ == '__main__':
    main()
