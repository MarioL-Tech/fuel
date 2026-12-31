"""Transport-independent MCP session. No approval method is exposed to clients.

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

from mcp_foods import valid_query
import mcp_changes
import mcp_patterns
from mcp_tools import TOOLS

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


def _tool(name):
    if name in mcp_changes.PROPOSALS:
        return mcp_changes.schema(name)
    schema = json.loads(json.dumps(_TOOL))
    if name == "compare_patterns":
        fields = schema["inputSchema"]["properties"]
        fields["date"]["description"] = "Inclusive final outcome date (YYYY-MM-DD)"
        fields.update(days={"type": "integer", "enum": [30, 90]},
                      source={"type": "string", "enum": list(mcp_patterns.INPUTS)},
                      outcome={"type": "string", "enum": list(mcp_patterns.OUTCOMES),
                               "description": "Use at most one sleep measure. fatigue is the daily wellbeing rating "
                                              "(0–10); fatigueFlag uses only explicit daily symptom answers "
                                              "(yes ranks above no; at least five of each among matched days)."},
                      lag={"type": "integer", "enum": [0, 1],
                           "description": "0 same date, 1 previous calendar day's source."})
        schema["inputSchema"]["required"] = list(fields)
    if name == "search_foods":
        schema["inputSchema"] = {
            "type": "object", "additionalProperties": False, "required": ["query", "language"],
            "properties": {
                "query": {"type": "string", "minLength": 2, "maxLength": 80,
                          "description": "German or English food name or barcode (keep leading zeros)"},
                "language": {"type": "string", "enum": ["en", "de"]},
            },
        }
    return dict(schema, name=name, description=TOOLS[name][1])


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
                result = {"tools": [_tool(name) for name in self._tools.available()]}
            except Exception:
                return error(-32603, "Tools unavailable")
        elif method == "tools/call":
            if not isinstance(params.get("name"), str) or not isinstance(params.get("arguments", {}), dict):
                return error(-32602, "Invalid params")
            proposal = params["name"] in mcp_changes.PROPOSALS
            if not proposal and params["name"] not in TOOLS:
                return error(-32602, "Unknown tool")
            arguments = params.get("arguments", {})
            search = params["name"] == "search_foods"
            comparison = params["name"] == "compare_patterns"
            if proposal:
                try:
                    mcp_changes.validate(params["name"], arguments)
                except ValueError:
                    return error(-32602, "Invalid proposal arguments")
            elif comparison:
                if not mcp_patterns.valid(arguments) or not _valid_date(arguments["date"]):
                    return error(-32602, "Invalid pattern arguments")
            elif search:
                if (set(arguments) != {"query", "language"} or not valid_query(arguments["query"])
                        or arguments["language"] not in ("de", "en")):
                    return error(-32602, "Invalid food search arguments")
            elif set(arguments) != {"date"} or not _valid_date(arguments["date"]):
                return error(-32602, "Invalid date arguments")
            try:
                if proposal:
                    answer = self._tools.propose(params["name"], arguments)
                elif comparison:
                    answer = self._tools.compare_patterns(arguments)
                elif search:
                    answer = self._tools.search_foods(**arguments)
                else:
                    day = self._tools.call(params["name"], arguments["date"])
                    answer = {"date": arguments["date"], "day": day}
                text = json.dumps(answer, ensure_ascii=False, allow_nan=False)
                if len(text.encode()) > 128_000:
                    raise ValueError
                result = {"content": [{"type": "text", "text": text}]}
            except Exception:
                result = {"content": [{"type": "text", "text": "Operation unavailable"}], "isError": True}
        else:
            return error(-32601, "Method not found")
        return {"jsonrpc": "2.0", "id": request_id, "result": result}
