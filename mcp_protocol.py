"""Transport-independent, read-only MCP protocol session.

The caller authenticates and authorizes every message, owns session isolation,
transport limits and JSON parsing, and supplies a locked day lookup. This module
is not an HTTP endpoint and does not implement authentication or persistence.
Create one session per authorized MCP session; discard it on revocation. Do not
share a session across clients or call it concurrently without synchronization.
"""
from __future__ import annotations

from datetime import date
import json
from typing import Any

from mcp_tools import READS

PROTOCOL_VERSION = "2025-11-25"

_TOOL = {
    "inputSchema": {
        "type": "object",
        "properties": {"date": {"type": "string", "description": "Calendar date in YYYY-MM-DD format"}},
        "required": ["date"],
        "additionalProperties": False,
    },
    "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False},
}


def _valid_date(value: Any) -> bool:
    if not isinstance(value, str) or len(value) != 10:
        return False
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


class MCPSession:
    """Handle parsed JSON-RPC messages; None means no response (notification).

    The tool provider enforces the client's grants on every call.
    """

    def __init__(self, tools):
        self._tools = tools
        self._state = "new"

    @staticmethod
    def _error(request_id: Any, code: int, message: str) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}

    def handle(self, message: Any) -> dict[str, Any] | None:
        """Process a single parsed message (JSON-RPC batches are unsupported)."""
        if not isinstance(message, dict):
            return self._error(None, -32600, "Invalid Request")
        request_id = message.get("id")
        has_id = "id" in message
        valid_id = type(request_id) in (str, int)
        if (message.get("jsonrpc") != "2.0" or not isinstance(message.get("method"), str)
                or not message["method"] or (has_id and not valid_id)):
            return self._error(None, -32600, "Invalid Request")
        method = message["method"]
        params = message.get("params", {})
        if not isinstance(params, dict):
            return self._error(request_id, -32602, "Invalid params") if has_id else None

        if not has_id:
            if method == "notifications/initialized" and self._state == "initializing":
                self._state = "ready"
            return None

        def error(code: int, text: str) -> dict[str, Any]:
            return self._error(request_id, code, text)

        if method == "initialize":
            if self._state != "new":
                return error(-32600, "Already initialized")
            client = params.get("clientInfo")
            if (not isinstance(params.get("protocolVersion"), str)
                    or not isinstance(params.get("capabilities"), dict)
                    or not isinstance(client, dict)
                    or not isinstance(client.get("name"), str)
                    or not isinstance(client.get("version"), str)):
                return error(-32602, "Invalid params")
            self._state = "initializing"
            result = {"protocolVersion": PROTOCOL_VERSION, "capabilities": {"tools": {}},
                      "serverInfo": {"name": "fuel", "version": "0.1"}}
        elif self._state != "ready":
            return error(-32002, "Session not initialized")
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            try:
                result = {"tools": [dict(json.loads(json.dumps(_TOOL)), name=name, description=READS[name][1])
                                    for name in self._tools.available()]}
            except Exception:
                return error(-32603, "Tools unavailable")
        elif method == "tools/call":
            if not isinstance(params.get("name"), str) or not isinstance(params.get("arguments", {}), dict):
                return error(-32602, "Invalid params")
            if params["name"] not in READS:
                return error(-32602, "Unknown tool")
            arguments = params.get("arguments", {})
            if set(arguments) != {"date"} or not _valid_date(arguments["date"]):
                return error(-32602, "Invalid date arguments")
            try:
                day = self._tools.call(params["name"], arguments["date"])
                text = json.dumps({"date": arguments["date"], "day": day}, ensure_ascii=False, allow_nan=False)
                if len(text.encode()) > 128_000:
                    raise ValueError
                result = {"content": [{"type": "text", "text": text}]}
            except Exception:
                result = {"content": [{"type": "text", "text": "Day lookup unavailable"}], "isError": True}
        else:
            return error(-32601, "Method not found")
        return {"jsonrpc": "2.0", "id": request_id, "result": result}
