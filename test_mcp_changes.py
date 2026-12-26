"""Synthetic MCP client -> authenticated Fuel browser review -> real SQLite."""
from concurrent.futures import ThreadPoolExecutor
import json
import unittest
from unittest.mock import patch

import db
import server
from mcp_auth import MCPAuthStore
from mcp_changes import Reviews
from mcp_protocol import MCPSession
from mcp_tools import DiaryTools
from test_mcp_local import INIT, READY, LIST
from test_server import AuthenticatedServerMixin

QUEUE = '/api/mcp/reviews'
DECIDE = '/api/diary/mcp-review'
DATE = '2026-03-29'
WATER = dict(requestId='e'*32, date=DATE, ml=250)
MEAL = dict(requestId='d'*32, date=DATE, time='08:30', items=[
    dict(foodId='bls:C352000', grams=50), dict(foodId='barcode:04184188', grams=75)])


class ReviewTests(AuthenticatedServerMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.store = MCPAuthStore(self.auth_dir)
        self.store.set_enabled(True)
        self.httpd.mcp_reviews = Reviews(self.store, self.db_path, server.DATA_LOCK, server.read_data, server.DEFAULT_TARGETS)
        self.client('nutrition:write', 'foods:read')

    def client(self, *scopes):
        self.identifier, token = self.store.issue('<test>', set(scopes))
        self.session = MCPSession(DiaryTools(self.store, token, lambda: server.read_data(self.db_path),
                                             server.DEFAULT_TARGETS, self.httpd.mcp_reviews))
        self.session.handle(INIT)
        self.session.handle(READY)
        return [r['name'] for r in self.session.handle(LIST)['result']['tools']]

    def submit(self, args=WATER, name='propose_water'):
        return self.session.handle(dict(jsonrpc='2.0', method='tools/call', id=3,
                                        params=dict(name=name, arguments=args)))

    def state(self, args=WATER, name='propose_water'):
        return json.loads(self.submit(args, name)['result']['content'][0]['text'])['status']

    def pending(self):
        return self.request('GET', QUEUE)[2]['pending']

    def test_only_authenticated_browser_can_accept_once(self):
        self.assertEqual(self.state(), 'pending')
        self.assertEqual(self.state(), 'pending')
        self.assertTrue(self.submit(dict(WATER, ml=1))['result']['isError'])
        self.assertNotIn(DATE, db.read_data(self.db_path)['days'])
        self.assertEqual(self.request('GET', QUEUE, authenticated=False)[0], 401)
        row, = self.pending()
        self.assertEqual(set(row), {'id', 'client', 'name', 'date', 'tool', 'value'})
        self.assertNotEqual(row['id'], WATER['requestId'])
        decision = dict(id=row['id'], approve=True)
        self.assertIn('error', self.submit(decision, 'approve'))
        self.assertEqual(self.request('POST', DECIDE, decision, authenticated=False)[0], 401)
        csrf, self.csrf = self.csrf, 'invalid'
        self.assertEqual(self.request('POST', DECIDE, decision)[0], 403)
        self.csrf = csrf
        self.assertEqual(self.request('POST', DECIDE, dict(decision, ml=500))[0], 400)
        self.assertEqual(self.request('POST', DECIDE, dict(decision, approve=1))[0], 400)
        self.request('POST', '/api/data', {'day': DATE, 'set': {'water': 90}})
        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(lambda _: self.request('POST', DECIDE, decision)[0], range(2)))
        self.assertEqual(sorted(codes), [200, 409])
        self.assertEqual(self.state(), 'approved')
        self.assertTrue(self.submit(dict(WATER, ml=1))['result']['isError'])
        self.assertEqual(self.pending(), [])
        self.assertEqual(db.read_data(self.db_path)['days'][DATE]['water'], 340)

    def test_meal_is_frozen_corrected_and_has_no_client_supplied_totals(self):
        data = db.read_data(self.db_path)
        data['myFoods'] = [dict(foodId='barcode:04184188', code='04184188', name='<sauce>', brand='',
                                per100=dict(kcal=280, protein=10, fat=18, carbs=12, sugars=0), serving={'g': 70})]
        db.write_data(self.db_path, data)
        self.assertEqual(self.state(MEAL, 'propose_meal'), 'pending')
        row, = self.pending()
        rice, sauce = row['value']['items']
        self.assertEqual(rice['kcal'], 175.5)
        self.assertEqual(sauce['name'], '<sauce>')
        self.assertEqual(sauce['kcal'], 210)
        self.assertEqual(sauce['sugars'], 0)
        data['myFoods'] = []
        db.write_data(self.db_path, data)
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.assertEqual(self.state(MEAL, 'propose_meal'), 'approved')
        self.assertEqual(db.read_data(self.db_path)['days'][DATE]['meals'], [row['value']])

    def test_decline_expiry_replacement_revocation(self):
        for i, action in enumerate(('decline', 'timeout', 'restore', 'revoke')):
            self.assertEqual(self.state(dict(WATER, requestId=str(i)*32)), 'pending')
            row, = self.pending()
            decision = dict(id=row['id'], approve=True)
            if action == 'decline':
                self.assertEqual(self.request('POST', DECIDE, dict(decision, approve=False))[0], 200)
                self.assertEqual(self.state(dict(WATER, requestId=str(i)*32)), 'declined')
                self.assertEqual(self.pending(), [])
            elif action == 'timeout':
                with patch('mcp_changes.time') as clock:
                    clock.monotonic.return_value = float('inf')
                    self.assertEqual(self.pending(), [])
            elif action == 'restore':
                db.write_data(self.db_path, db.read_data(self.db_path), reset_sync=True)
            else:
                self.store.revoke(self.identifier)
            self.assertEqual(self.request('POST', DECIDE, decision)[0], 409)
            self.assertNotIn(DATE, db.read_data(self.db_path)['days'])

    def test_revocation_during_decision_and_changed_request(self):
        self.assertEqual(self.state(), 'pending')
        row, = self.pending()
        def revoke_before_commit(path):
            self.store.revoke(self.identifier)
            return server.read_data(path)
        self.httpd.mcp_reviews.load = revoke_before_commit
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
        self.assertNotIn(DATE, db.read_data(self.db_path)['days'])

    def test_grants_and_limits(self):
        self.assertEqual(self.client('nutrition:read'), ['get_nutrition'])
        self.assertTrue(self.submit()['result']['isError'])
        self.assertEqual(self.client('nutrition:write'), ['propose_water'])
        self.assertTrue(self.submit(MEAL, 'propose_meal')['result']['isError'])
        for bad in (dict(WATER, ml=0), dict(WATER, ml=True), dict(WATER, ml=5001),
                    dict(WATER, approve=True), dict(WATER, date='2026-02-29')):
            self.assertIn('error', self.submit(bad))
        for bad in ([], MEAL['items']*11, [dict(foodId='a', grams=-1)], [dict(foodId='a', grams=2, kcal=0)]):
            self.assertIn('error', self.submit(dict(MEAL, items=bad), 'propose_meal'))
        for i in range(5):
            self.assertEqual(self.state(dict(WATER, requestId=str(i)*32)), 'pending')
        self.assertTrue(self.submit()['result']['isError'])
        self.assertEqual(len(self.pending()), 5)
