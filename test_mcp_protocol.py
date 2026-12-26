import json
import unittest

from mcp_protocol import MCPSession, PROTOCOL_VERSION


class ProtocolTest(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.session = MCPSession(self)

    def available(self):
        return ["get_nutrition"]

    def call(self, name, day):
        self.assertEqual(name, "get_nutrition")
        return self.lookup(day)

    def lookup(self, day):
        self.calls.append(day)
        return {"note": "test"} if day == "2024-02-29" else None

    def request(self, method, params=None, request_id=1):
        return self.session.handle({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}})

    def initialize(self):
        result = self.request("initialize", {"protocolVersion": PROTOCOL_VERSION,
            "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}})
        self.assertEqual(result["result"]["protocolVersion"], PROTOCOL_VERSION)
        self.assertEqual(self.request("tools/list")["error"]["code"], -32002)
        self.assertIsNone(self.session.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}))

    def test_lifecycle_and_day(self):
        self.assertEqual(self.request("tools/list")["error"]["code"], -32002)
        self.initialize()
        self.assertEqual(self.request("initialize")["error"]["code"], -32600)
        self.assertEqual(self.request("tools/list")["result"]["tools"][0]["name"], "get_nutrition")
        result = self.request("tools/call", {"name": "get_nutrition", "arguments": {"date": "2024-02-29"}})
        self.assertEqual(json.loads(result["result"]["content"][0]["text"]),
                         {"date": "2024-02-29", "day": {"note": "test"}})
        missing = self.request("tools/call", {"name": "get_nutrition", "arguments": {"date": "2024-03-01"}})
        self.assertIsNone(json.loads(missing["result"]["content"][0]["text"])["day"])
        self.assertEqual(self.calls, ["2024-02-29", "2024-03-01"])

    def test_validation_and_notifications(self):
        self.initialize()
        for value in ("2023-02-29", "2024-2-29", "20240229", 1, None):
            response = self.request("tools/call", {"name": "get_nutrition", "arguments": {"date": value}})
            self.assertEqual(response["error"]["code"], -32602)
        self.assertEqual(self.request("tools/call", {"name": "get_nutrition", "arguments": {"date": "2024-02-29", "extra": 1}})["error"]["code"], -32602)
        self.assertEqual(self.request("tools/call", {"name": "delete_day"})["error"]["code"], -32602)
        self.assertIsNone(self.session.handle({"jsonrpc": "2.0", "method": "tools/call", "params": {"name": "get_nutrition", "arguments": {"date": "2024-02-29"}}}))
        self.assertEqual(self.calls, [])
        self.assertEqual(self.session.handle([])["error"]["code"], -32600)
        self.assertEqual(self.request("ping", request_id=True)["error"]["code"], -32600)
        self.assertEqual(self.request("unknown")["error"]["code"], -32601)

    def test_callback_failure_is_redacted(self):
        def fail(_):
            raise RuntimeError("secret")
        self.lookup = fail
        self.initialize()
        result = self.request("tools/call", {"name": "get_nutrition", "arguments": {"date": "2024-01-01"}})
        self.assertTrue(result["result"]["isError"])
        self.assertNotIn("secret", str(result))


if __name__ == "__main__":
    unittest.main()
