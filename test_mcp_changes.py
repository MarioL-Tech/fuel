"""Synthetic MCP client -> authenticated Fuel browser review -> real SQLite."""
from concurrent.futures import ThreadPoolExecutor
import json
import socket
import time
import unittest
from unittest.mock import patch

import db
import server
from mcp_auth import MCPAuthStore
from mcp_changes import Reviews
from mcp_local import listener
from mcp_protocol import MCPSession
from mcp_tools import DiaryTools
from test_mcp_local import INIT, READY, LIST, lines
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
        self.httpd.mcp_reviews = Reviews(self.store, self.db_path, server.DATA_LOCK, server.read_data,
                                         server.DEFAULT_TARGETS, server.validate_dose, server.validate_attack)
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

    def test_invalid_unicode_does_not_queue_an_unanswerable_proposal(self):
        _, token = self.store.issue('fixture', {'hydration:write'})
        directory = self.db_path.parent
        message = dict(jsonrpc='2.0', method='tools/call', id='Müsli 🥣',
                       params=dict(name='propose_water', arguments=WATER))
        with listener(directory, self.store, lambda: server.read_data(self.db_path),
                      server.DEFAULT_TARGETS, self.httpd.mcp_reviews):
            with socket.socket(socket.AF_UNIX) as conn:
                conn.settimeout(4)
                conn.connect(str(directory / 'fuel.sock'))
                conn.sendall(token.encode() + b'\n' + lines(INIT, READY))
                with conn.makefile('rb') as stream:
                    self.assertIn('result', json.loads(stream.readline()))
                    for invalid in [dict(message, id='\ud800'), dict(message, id='\udfff'),
                                    dict(message, params=dict(message['params'], _meta=[{'\udfff': 1}]))]:
                        conn.sendall(lines(invalid))
                        reply = json.loads(stream.readline())
                        self.assertEqual(reply['error'], {'code': -32700, 'message': 'Parse error'})
                        self.assertIsNone(reply['id'])
                        self.assertEqual(self.pending(), [])
                    conn.sendall(lines(message))
                    reply = json.loads(stream.readline())
                    self.assertEqual(reply['id'], message['id'])
                    self.assertEqual(json.loads(reply['result']['content'][0]['text'])['status'], 'pending')
                    self.assertEqual(len(self.pending()), 1)
                    self.assertNotIn(DATE, db.read_data(self.db_path)['days'])

    def test_review_listing_and_decision_match_the_loaded_diary(self):
        header = "X-Fuel-Generation"
        old = self.request("GET", "/api/data")[1][header]
        self.assertEqual(self.state(), "pending")
        db.write_data(self.db_path, db.read_data(self.db_path), reset_sync=True)
        fresh = self.request("GET", "/api/data")[1][header]
        self.assertNotEqual(old, fresh)
        self.assertEqual(self.pending(), [])  # no previous-generation rows
        change = dict(WATER, requestId="b"*32)
        self.assertEqual(self.state(change), "pending")
        status, _, reply = self.request("GET", QUEUE, generation=old)
        self.assertEqual((status, reply), (409, {"error": "diary changed"}))
        status, headers, reply = self.request("GET", QUEUE, generation=fresh)
        self.assertEqual(status, 200)
        self.assertEqual(headers[header], fresh)
        row, = reply["pending"]
        for approve in (True, False):
            decision = dict(id=row["id"], approve=approve, generation=old)
            self.assertEqual(self.request("POST", DECIDE, decision)[0], 409)
            self.assertEqual(self.pending(), [row])
            self.assertEqual(self.state(change), "pending")
            self.assertNotIn(DATE, db.read_data(self.db_path)["days"])
        self.assertEqual(self.request("POST", DECIDE, dict(decision, generation=fresh))[0], 200)
        self.assertEqual(self.state(change), "declined")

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

    def test_meal_preserves_unknown_and_known_package_servings_through_approval(self):
        args = dict(MEAL, items=[dict(foodId='barcode:' + code, grams=75)
                                for code in ('0001459814712', '0015840001643')])
        self.assertEqual(self.state(args, 'propose_meal'), 'pending')
        row, = self.pending()
        items = row['value']['items']
        self.assertEqual([item['serving'] for item in items], [{'g': None}, {'g': 150}])
        self.assertEqual([item['qty'] for item in items], ['75 g', '75 g'])
        self.assertEqual([item['kcal'] for item in items], [177, 361.5])
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.assertEqual(self.state(args, 'propose_meal'), 'approved')
        data = db.read_data(self.db_path)
        self.assertEqual(data['days'][DATE]['meals'], [row['value']])
        self.assertEqual([item['serving'] for item in data['recent']], [{'g': 150}, {'g': None}])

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
        self.assertEqual(sauce['serving'], {'g': 70})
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
                with patch('fuel_auth.elapsed_seconds', return_value=float('inf')):
                    self.assertEqual(self.pending(), [])
            elif action == 'restore':
                db.write_data(self.db_path, db.read_data(self.db_path), reset_sync=True)
            else:
                self.store.revoke(self.identifier)
            self.assertEqual(self.request('POST', DECIDE, decision)[0], 409)
            self.assertNotIn(DATE, db.read_data(self.db_path)['days'])

    def test_suspend_counts_through_review_validation(self):
        with patch.object(time, 'clock_gettime', return_value=100.0) as clock:
            self.assertEqual(self.state(), 'pending')
            row, = self.pending()
            clock.assert_called_with(time.CLOCK_BOOTTIME)
            clock.return_value = 399.999
            self.assertEqual(self.pending(), [row])
            update = server.FuelHandler._update_data

            def suspend(handler, data, payload):
                update(handler, data, payload)
                clock.return_value = 400.0

            with patch.object(server.FuelHandler, '_update_data', suspend):
                self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
            self.assertNotIn(DATE, db.read_data(self.db_path)['days'])
            self.assertEqual(self.pending(), [])
            # A new proposal needs a fresh review, not an approval receipt.
            self.assertEqual(self.state(), 'pending')
            fresh, = self.pending()
            self.assertNotEqual(fresh['id'], row['id'])
            clock.return_value = 699.999
            self.assertEqual(self.request('POST', DECIDE, dict(id=fresh['id'], approve=True))[0], 200)
            clock.return_value = 1001.0
            self.assertEqual(self.state(), 'approved')
            self.assertEqual(db.read_data(self.db_path)['days'][DATE]['water'], 250)

    def test_review_expires_during_sqlite_write(self):
        with patch('fuel_auth.elapsed_seconds', return_value=100.0) as clock:
            for i, approve in enumerate((True, False)):
                for j, delay in enumerate((299.999, 300, 600)):
                    with self.subTest(approve=approve, delay=delay):
                        args = dict(WATER, requestId=str(3 * i + j) * 32)
                        self.assertEqual(self.state(args), 'pending')
                        row, = self.pending()
                        decision = dict(id=row['id'], approve=approve)
                        receipt = 'mcp:' + self.identifier + ':' + args['requestId']
                        generation, previous = db.sync_state(self.db_path, receipt)
                        self.assertIsNone(previous)
                        before = db.read_data(self.db_path)
                        status, reply, action = self.post_across_deadline(
                            DECIDE, decision, clock, clock.return_value + delay, decline=not approve)
                        self.assertEqual(self.pending(), [])
                        self.assertEqual(self.request('POST', DECIDE, decision)[0], 409)
                        if delay < 300:
                            self.assertEqual((status, action), (200, 'COMMIT'))
                            self.assertEqual(self.state(args), 'approved' if approve else 'declined')
                            if approve:
                                self.assertEqual(db.read_data(self.db_path)['days'][DATE]['water'], 250)
                            else:
                                self.assertEqual(db.read_data(self.db_path), before)
                        else:
                            self.assertEqual((status, reply, action),
                                             (409, {'error': 'review unavailable'}, 'ROLLBACK'))
                            self.assertEqual(db.sync_state(self.db_path, receipt), (generation, None))
                            self.assertEqual(db.read_data(self.db_path), before)
                            self.assertEqual(self.state(args), 'pending')
                            fresh, = self.pending()
                            self.assertNotEqual(fresh['id'], row['id'])
                            clock.return_value += 300

    def test_suspended_pending_review_expires_before_decline(self):
        with patch('fuel_auth.elapsed_seconds', return_value=100.0) as clock:
            self.assertEqual(self.state(), 'pending')
            row, = self.pending()
            clock.return_value = 400.0
            self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=False))[0], 409)
            self.assertEqual(self.pending(), [])
            self.assertEqual(self.state(), 'pending')

    def test_deadline_clock_failure_retires_temporary_actions(self):
        self.assertEqual(self.state(), 'pending')
        row, = self.pending()
        self.request('POST', '/api/data', {'day': DATE, 'set': {'weight': 70}})
        reply = self.request('POST', '/api/diary/delete', {
            'kind': 'weight', 'date': DATE, 'expected': 70})[2]
        with patch('fuel_auth.elapsed_seconds', side_effect=OSError('clock unavailable')):
            self.httpd.service_actions()
        self.assertEqual(self.pending(), [])
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
        self.assertEqual(self.request('POST', '/api/diary/undo', {'id': reply['undo']['id']})[0], 409)
        self.assertEqual(self.request('GET', '/api/data')[2]['days'][DATE], {'meals': []})

    def test_revocation_during_decision_and_changed_request(self):
        self.assertEqual(self.state(), 'pending')
        row, = self.pending()
        def revoke_before_commit(path):
            self.store.revoke(self.identifier)
            return server.read_data(path)
        self.httpd.mcp_reviews.load = revoke_before_commit
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
        self.assertNotIn(DATE, db.read_data(self.db_path)['days'])

    def profile(self, enabled):
        profile = dict(age=32, sex='other', height_cm=170, activity=1.55,
                       goal='maintain', weight_kg=72, chronic_illness=enabled)
        self.assertEqual(self.request('POST', '/api/profile', profile)[0], 200)

    def test_weight_approval_checks_human_review_without_changing_proposal_or_receipt(self):
        self.profile(False)
        self.client('weight:write')
        op = dict(date=DATE, requestId='b'*32, kg=71.5)
        receipt = 'mcp:' + self.identifier + ':' + op['requestId']
        self.assertEqual(self.state(op, 'propose_weight'), 'pending')
        row, = self.pending()
        self.assertEqual(set(row), {'id', 'client', 'name', 'date', 'tool', 'value'})
        generation, previous = db.sync_state(self.db_path, receipt)
        self.assertIsNone(previous)
        decision = dict(id=row['id'], approve=True, generation=generation)
        targets = server.recalculated_targets(server.read_data(self.db_path))
        for invalid in [None, [], {}, dict(targets, water=1), {k: v for k, v in targets.items() if k != 'fat'}]:
            self.assertEqual(self.request('POST', DECIDE, dict(decision, expectedTargets=invalid))[0], 400)
        self.assertEqual(self.request('POST', DECIDE, dict(decision, approve=False, expectedTargets=targets))[0], 400)
        self.assertIn('error', self.submit(dict(op, expectedTargets=targets), 'propose_weight'))
        for key in ('kcal', 'protein', 'carbs', 'fat'):
            original = targets[key]
            edit = dict(expected={key: original}, values={key: original + 1})
            status, _, data = self.request('POST', '/api/data', dict(generation=generation, targetEdit=edit))
            self.assertEqual(status, 200)
            before = db.read_data(self.db_path)
            status, _, reply = self.request('POST', DECIDE, dict(decision, expectedTargets=targets))
            self.assertEqual((status, reply), (409, {'error': 'review unavailable'}))
            self.assertEqual(db.read_data(self.db_path), before)
            self.assertEqual(db.sync_state(self.db_path, receipt), (generation, None))
            self.assertEqual(self.pending(), [row])
            self.assertEqual(self.state(op, 'propose_weight'), 'pending')
            targets = server.recalculated_targets(data)
        edit = dict(expected={'water': data['targets']['water']}, values={'water': 2735})
        self.assertEqual(self.request('POST', '/api/data', dict(generation=generation, targetEdit=edit))[0], 200)
        fresh = dict(decision, expectedTargets=targets)
        status, _, result = self.request('POST', DECIDE, fresh)
        self.assertEqual(status, 200)
        self.assertEqual(result['data']['days'][DATE]['weight'], op['kg'])
        self.assertEqual(result['data']['targets']['water'], 2735)
        self.assertNotEqual(server.recalculated_targets(result['data']), targets)
        self.assertEqual(self.request('POST', DECIDE, fresh)[0], 409)
        self.assertEqual(self.state(op, 'propose_weight'), 'approved')

    def test_weight_comparison_is_not_a_water_approval(self):
        self.assertEqual(self.state(), 'pending')
        row, = self.pending()
        targets = server.recalculated_targets(server.read_data(self.db_path))
        decision = dict(id=row['id'], approve=True, expectedTargets=targets)
        self.assertEqual(self.request('POST', DECIDE, decision)[0], 400)
        self.assertEqual(self.pending(), [row])
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=False))[0], 200)
        self.assertEqual(self.state(), 'declined')

    def test_scoped_daily_proposals_and_zero_values(self):
        self.profile(True)
        symptoms = dict(pain=0, fatigue=None, tiredness=None, nausea=False, light_sensitivity=None, dizziness=True)
        wellbeing = dict(energy=0, fatigue=None, exertion=2, pem='unsure')
        cases = [
            ('weight', 'weight', dict(kg=79.5), 79.5),
            ('sleep', 'sleep', dict(minutes=0, quality=None), dict(minutes=0, quality=None)),
            ('symptoms', 'symptoms', symptoms, dict(pain=0, nausea=False, dizziness=True)),
            ('symptoms', 'wellbeing', wellbeing, wellbeing),
        ]
        targets = server.read_data(self.db_path)['targets']
        for i, (scope, field, args, expected) in enumerate(cases):
            tool = 'propose_' + field
            available = self.client(scope + ':write')
            self.assertEqual(set(available), {'propose_symptoms', 'propose_wellbeing'} if scope == 'symptoms' else {tool})
            op = dict(requestId=str(i)*32, date=DATE, **args)
            self.assertTrue(self.submit(op, 'get_' + scope).get('error'))
            self.assertTrue(self.submit({'date': DATE}, 'get_' + scope)['result']['isError'])
            self.assertTrue(self.submit()['result']['isError'])
            self.assertEqual(self.state(op, tool), 'pending')
            self.assertNotIn(field, db.read_data(self.db_path)['days'].get(DATE, {}))
            row, = self.pending()
            self.assertEqual(row['value'], expected)
            status, _, result = self.request('POST', DECIDE, dict(id=row['id'], approve=True))
            self.assertEqual(status, 200)
            self.assertEqual(result['data']['days'][DATE][field], expected)
            self.assertEqual(self.state(op, tool), 'approved')
            different = dict(op, requestId='f'*32)
            self.assertEqual(self.state(different, tool), 'pending')
            duplicate, = self.pending()
            self.assertEqual(self.request('POST', DECIDE, dict(id=duplicate['id'], approve=True))[0], 409)
            self.assertEqual(db.read_data(self.db_path)['days'][DATE][field], expected)
        self.assertNotEqual(server.read_data(self.db_path)['targets']['kcal'], targets['kcal'])

    def test_refused_profile_toggle_keeps_pending_health_review(self):
        self.client('sleep:write')
        self.profile(True)
        sleep = dict(date=DATE, requestId='c'*32, minutes=420, quality=3)
        self.assertEqual(self.state(sleep, 'propose_sleep'), 'pending')
        pending = self.pending()
        profile = server.read_data(self.db_path)['profile']
        expected = dict(profile={**profile, 'age': 31}, latestWeight=None)
        change = dict(expected=expected, weight_kg=72, chronic_illness=False)
        self.assertEqual(self.request('POST', '/api/profile', change)[0], 409)
        self.assertEqual(self.pending(), pending)
        expected['profile'] = profile
        targets = server.read_data(self.db_path)['targets']
        expected['targets'] = {k: targets[k] for k in ('kcal', 'protein', 'carbs', 'fat')}
        expected['targets']['carbs'] += 1
        status, _, reply = self.request('POST', '/api/profile', change)
        self.assertEqual((status, reply), (409, {'error': 'targets changed'}))
        self.assertEqual(self.pending(), pending)
        self.assertTrue(server.read_data(self.db_path)['profile']['chronic_illness'])
        expected['targets']['carbs'] -= 1
        self.assertEqual(self.request('POST', '/api/profile', change)[0], 200)
        self.assertEqual(self.pending(), [])

    def test_profile_toggle_and_competing_sleep(self):
        self.client('sleep:write', 'weight:write')
        sleep = dict(date=DATE, requestId='c'*32, minutes=420, quality=3)
        self.assertTrue(self.submit(sleep, 'propose_sleep')['result']['isError'])
        self.profile(True)
        self.assertEqual(self.state(sleep, 'propose_sleep'), 'pending')
        stale, = self.pending()
        self.assertEqual(self.state(dict(date=DATE, requestId='b'*32, kg=71), 'propose_weight'), 'pending')
        self.profile(False)
        self.profile(True)
        self.assertEqual(self.request('POST', DECIDE, dict(id=stale['id'], approve=True))[0], 409)
        remaining, = self.pending()
        self.assertEqual(remaining['tool'], 'propose_weight')
        self.assertEqual(self.state(sleep, 'propose_sleep'), 'pending')
        newer = dict(minutes=366, quality=None)
        self.assertEqual(self.request('POST', '/api/diary/sleep', dict(date=DATE, expected=None, value=newer))[0], 200)
        self.assertEqual(self.request('POST', DECIDE, dict(id=self.pending()[1]['id'], approve=True))[0], 409)
        self.assertEqual(db.read_data(self.db_path)['days'][DATE]['sleep'], newer)

    def test_daily_input_boundaries(self):
        self.profile(True)
        self.client('sleep:write', 'weight:write', 'symptoms:write')
        empty = dict(pain=None, fatigue=None, tiredness=None, nausea=None, light_sensitivity=None, dizziness=None)
        blank = dict(energy=None, fatigue=None, exertion=None, pem=None)
        for field, variants in {
            'weight': [dict(kg=v) for v in (0, -1, True, 1001, '70', float('nan'))],
            'sleep': [dict(minutes=0, quality=1), dict(minutes=1441, quality=None), dict(minutes=10, quality=True)],
            'symptoms': [empty, dict(empty, pain=True), dict(empty, nausea=0), dict(empty, pain=11)],
            'wellbeing': [blank, dict(blank, fatigue=11), dict(blank, pem=False), dict(blank, energy=0.1)],
        }.items():
            for args in variants:
                reply = self.submit(dict(requestId='c'*32, date=DATE, **args), 'propose_' + field)
                self.assertEqual(reply['error']['code'], -32602)
        self.assertEqual(self.pending(), [])

    def routine(self):
        key = 'b'*32
        routine = dict(name='Sunday', time='08:15', weekdays=[7],
                       items=[dict(name='Oats', qty='40 g', kcal=152, extra='PRIVATE'), dict(name='Water', kcal=0)])
        self.assertEqual(self.request('POST', '/api/routines', dict(id=key, expected=None, value=routine))[0], 200)
        return routine, dict(date=DATE, requestId='a'*32, routineId=key)

    def test_meal_reviews_bind_diary_timezone_without_changing_saved_meals(self):
        _, routine = self.routine()
        self.client('routines:read', 'routines:write', 'nutrition:write', 'foods:read')
        for name, op in [('propose_meal', MEAL), ('propose_routine', routine)]:
            with self.subTest(name=name):
                self.assertEqual(self.request('POST', '/api/settings', dict(timezone='Europe/Vienna'))[0], 200)
                self.assertEqual(self.state(op, name), 'pending')
                row, = self.pending()
                self.assertEqual(self.request('POST', '/api/settings', dict(timezone='UTC'))[0], 200)
                self.assertEqual(self.state(op, name), 'pending')
                self.assertEqual(self.pending(), [row])
                before = db.read_data(self.db_path)
                self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
                self.assertEqual(db.read_data(self.db_path), before)
                self.assertEqual(self.pending(), [])
                self.assertEqual(row['timezone'], 'Europe/Vienna')
                self.assertEqual(self.state(op, name), 'pending')
                fresh, = self.pending()
                self.assertNotEqual(row['id'], fresh['id'])
                self.assertEqual(fresh['timezone'], 'UTC')
                self.assertNotIn('timezone', fresh['value'])
                self.assertEqual(self.request('POST', DECIDE, dict(id=fresh['id'], approve=True))[0], 200)
                self.assertEqual(db.read_data(self.db_path)['days'][DATE]['meals'][-1], fresh['value'])
                self.assertEqual(self.request('POST', '/api/settings', dict(timezone='Europe/Vienna'))[0], 200)
                self.assertEqual(self.state(op, name), 'approved')
                self.assertEqual(self.pending(), [])

    def test_schedule_discovery_grants_and_confirm(self):
        routine, op = self.routine()
        scopes = {'routines:read', 'routines:write', 'nutrition:write'}
        for missing in scopes:
            self.assertNotIn('propose_routine', self.client(*(scopes - {missing})))
            self.assertTrue(self.submit(op, 'propose_routine')['result']['isError'])
        self.assertIn('propose_routine', self.client(*scopes))
        result = self.submit(dict(date=DATE), 'get_routines')['result']['content'][0]['text']
        self.assertNotIn('PRIVATE', result)
        self.assertEqual(json.loads(result)['day']['routines'][0]['routineId'], op['routineId'])
        for invalid in [dict(date='2026-03-28'), dict(routineId='e'*32)]:
            self.assertTrue(self.submit(dict(op, **invalid), 'propose_routine')['result']['isError'])
        for invalid in [dict(items=[]), dict(routineId='bad')]:
            self.assertEqual(self.submit(dict(op, **invalid), 'propose_routine')['error']['code'], -32602)
        self.assertEqual(self.state(op, 'propose_routine'), 'pending')
        row, = self.pending()
        self.assertEqual(row['value']['items'], routine['items'])
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.assertEqual(self.state(op, 'propose_routine'), 'approved')
        self.assertEqual(db.read_data(self.db_path)['days'][DATE]['meals'], [row['value']])

    def test_changed_deleted_or_competing_routine(self):
        routine, op = self.routine()
        self.client('routines:read', 'routines:write', 'nutrition:write')
        for change in ('edit', 'delete', 'logged'):
            self.assertEqual(self.state(op, 'propose_routine'), 'pending')
            row, = self.pending()
            if change == 'logged':
                meal = dict(row['value'], name='Other device')
                self.assertEqual(self.request('POST', '/api/meals', dict(date=DATE, meal=meal))[0], 200)
            else:
                new = None if change == 'delete' else dict(routine, weekdays=[6, 7])
                self.assertEqual(self.request('POST', '/api/routines',
                                              dict(id=op['routineId'], expected=routine, value=new))[0], 200)
            self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
            meals = db.read_data(self.db_path)['days'].get(DATE, {}).get('meals', [])
            self.assertEqual(meals, [meal] if change == 'logged' else [])
            self.assertIsNone(db.sync_state(self.db_path, 'mcp:' + self.identifier + ':' + op['requestId'])[1])
            if change != 'logged':
                self.assertEqual(self.request('POST', '/api/routines',
                                              dict(id=op['routineId'], expected=new, value=routine))[0], 200)

    def dose_plan(self):
        self.profile(True)
        plan = dict(name='Example', dose='1 unit', time='09:00', start=DATE, end=DATE, weekdays=[7])
        self.assertEqual(self.request('POST', '/api/medication-plans', dict(id='b'*32, expected=None, value=plan))[0], 200)
        args = dict(date=DATE, requestId='a'*32, name='Example', dose='1 unit', scheduled='09:00',
                    time='09:12', status='taken', effect='partial')
        return plan, args

    def test_plan_visibility_is_independent_of_dose_review_and_history(self):
        plan, args = self.dose_plan()
        tool = 'get_medication_plans'
        def read():
            return self.submit(dict(date=DATE), tool)['result']

        self.assertEqual(self.client('medication-plans:read'), [tool])
        self.assertTrue(self.submit(args, 'propose_dose')['result']['isError'])
        self.assertTrue(self.submit(dict(date=DATE), 'get_medication')['result']['isError'])
        self.assertEqual(self.pending(), [])
        before = read()
        self.assertEqual(json.loads(before['content'][0]['text'])['day']['plans'],
                         [dict(name='Example', dose='1 unit', time='09:00')])
        self.assertNotIn(tool, self.client('medication:read', 'medication:write'))
        self.assertTrue(read()['isError'])
        self.assertEqual(self.state(args, 'propose_dose'), 'pending')
        row, = self.pending()
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.client('medication-plans:read')
        self.assertEqual(read(), before)
        self.profile(False)
        self.assertTrue(read()['isError'])
        self.profile(True)
        self.assertEqual(self.request('POST', '/api/medication-plans',
                                      dict(id='b'*32, expected=plan, value=None))[0], 200)
        self.assertEqual(json.loads(read()['content'][0]['text'])['day']['plans'], [])
        self.assertEqual(len(db.read_data(self.db_path)['days'][DATE]['doses']), 1)

    def test_explicit_dose_without_read_access(self):
        _, args = self.dose_plan()
        self.assertNotIn('propose_dose', self.client('medication:read'))
        self.assertTrue(self.submit(args, 'propose_dose')['result']['isError'])
        self.assertEqual(self.client('medication:write'), ['propose_dose'])
        self.assertTrue(self.submit(dict(date=DATE), 'get_medication')['result']['isError'])
        self.assertEqual(self.state(args, 'propose_dose'), 'pending')
        row, = self.pending()
        self.assertNotIn('doses', db.read_data(self.db_path)['days'].get(DATE, {}))
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.assertEqual(self.state(args, 'propose_dose'), 'approved')
        for i, change in enumerate([{}, dict(scheduled=None), dict(time='09:30'), dict(scheduled=None, time='11:00')]):
            op = dict(args, requestId=str(i)*32, **change)
            self.assertEqual(self.state(op, 'propose_dose'), 'pending')
            pending, = self.pending()
            status = self.request('POST', DECIDE, dict(id=pending['id'], approve=True))[0]
            self.assertEqual(status, 200 if i == 3 else 409)
        doses = db.read_data(self.db_path)['days'][DATE]['doses']
        self.assertEqual(len(doses), 2)
        self.assertEqual(doses['b'*32], dict(name='Example', dose='1 unit', scheduled='09:00', status='taken',
                                              time='09:12', timezone='Europe/Vienna', effect='partial', note=''))

    def test_skipped_and_stale_medication(self):
        plan, args = self.dose_plan()
        self.client('medication:write')
        skipped = dict(args, status='skipped', time=None, effect=None)
        for change in ('zone', 'schedule', 'missing', 'profile', 'accept'):
            self.assertEqual(self.state(skipped, 'propose_dose'), 'pending')
            row, = self.pending()
            if change == 'zone':
                self.assertEqual(self.request('POST', '/api/settings', dict(timezone='UTC'))[0], 200)
            elif change in ('schedule', 'missing'):
                old, new = (plan, None) if change == 'schedule' else (None, plan)
                self.assertEqual(self.request('POST', '/api/medication-plans',
                                              dict(id='b'*32, expected=old, value=new))[0], 200)
            elif change == 'profile':
                self.profile(False)
                self.assertEqual(self.pending(), [])
                self.assertTrue(self.submit(skipped, 'propose_dose')['result']['isError'])
                self.profile(True)
            status = self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0]
            self.assertEqual(status, 200 if change == 'accept' else 409)
        dose = db.read_data(self.db_path)['days'][DATE]['doses']['b'*32]
        self.assertEqual((dose['status'], dose['time'], dose['effect']), ('skipped', None, None))

    def test_invalid_dose_reports(self):
        _, args = self.dose_plan()
        self.client('medication:write')
        for change in (dict(time='02:30'), dict(status='skipped'), dict(time=None), dict(effect='unknown'),
                       dict(status='skipped', time=None, effect=None, scheduled=None), dict(note='private'),
                       dict(name='bad\nname'), dict(timezone='UTC'), dict(dose=''), dict(scheduled='25:00')):
            result = self.submit(dict(args, **change), 'propose_dose')
            self.assertTrue('error' in result or result['result'].get('isError'))
        self.assertEqual(self.pending(), [])

    def test_attack_scope_review_and_same_minute_conflict(self):
        args = dict(date=DATE, requestId='c'*32, start='23:30', end='2026-03-30T01:15',
                    ongoing=False, pain=0, aura=False)
        self.profile(True)
        self.assertNotIn('propose_attack', self.client('symptoms:read', 'symptoms:write'))
        self.assertTrue(self.submit(args, 'propose_attack')['result']['isError'])
        self.assertEqual(self.client('attacks:read'), ['get_attacks'])
        self.assertTrue(self.submit(args, 'propose_attack')['result']['isError'])
        self.assertEqual(self.client('attacks:write'), ['propose_attack'])
        self.assertTrue(self.submit(dict(date=DATE), 'get_attacks')['result']['isError'])
        self.assertTrue(self.submit(dict(date=DATE), 'get_symptoms')['result']['isError'])
        self.assertEqual(self.state(args, 'propose_attack'), 'pending')
        row, = self.pending()
        self.assertNotIn('attacks', db.read_data(self.db_path)['days'].get(DATE, {}))
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.assertEqual(self.state(args, 'propose_attack'), 'approved')
        ongoing = dict(args, requestId='d'*32, ongoing=True, end=None, pain=None, aura=None)
        for op, status in [(ongoing, 409), (dict(ongoing, start='23:59', requestId='e'*32), 200)]:
            self.assertEqual(self.state(op, 'propose_attack'), 'pending')
            current, = self.pending()
            self.assertEqual(self.request('POST', DECIDE, dict(id=current['id'], approve=True))[0], status)
        days = db.read_data(self.db_path)['days']
        self.assertNotIn('2026-03-30', days)
        attacks = sorted(days[DATE]['attacks'].values(), key=lambda entry: entry['start'])
        self.assertEqual(attacks, [dict(start='23:30', end='2026-03-30T01:15', timezone='Europe/Vienna',
                                        pain=0, aura=False, medication='', triggers=''),
                                   dict(start='23:59', end=None, timezone='Europe/Vienna',
                                        pain=None, aura=None, medication='', triggers='')])
        self.assertIs(attacks[0]['aura'], False)

    def test_attack_profile_timezone_and_invalid_reports(self):
        self.client('attacks:write')
        args = dict(date=DATE, requestId='a'*32, start='01:30', ongoing=True, end=None, pain=5, aura=True)
        self.assertTrue(self.submit(args, 'propose_attack')['result']['isError'])
        self.profile(True)
        for changes in (dict(start='02:15'), dict(ongoing=False, end=DATE+'T02:05'),
                        dict(ongoing=False, end=DATE+'T01:30'), dict(ongoing=False), dict(ongoing=1),
                        dict(end=DATE+'T05:10'), dict(pain=True), dict(pain=11), dict(aura=1),
                        dict(medication='private'), dict(triggers='private'), dict(timezone='UTC')):
            result = self.submit(dict(args, **changes), 'propose_attack')
            self.assertTrue('error' in result or result['result'].get('isError'))
        self.assertEqual(self.pending(), [])
        for change in ('profile', 'zone'):
            self.assertEqual(self.state(args, 'propose_attack'), 'pending')
            row, = self.pending()
            if change == 'profile':
                self.profile(False)
                self.profile(True)
            else:
                self.assertEqual(self.request('POST', '/api/settings', dict(timezone='UTC'))[0], 200)
            self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
        self.assertNotIn('attacks', db.read_data(self.db_path)['days'].get(DATE, {}))

    def test_hydration_write_never_implies_meal_proposals_or_reads(self):
        self.assertEqual(self.client('hydration:read'), ['get_hydration'])
        self.assertTrue(self.submit()['result']['isError'])
        self.assertEqual(self.client('hydration:write'), ['propose_water'])
        for name in ('get_hydration', 'get_nutrition'):
            self.assertTrue(self.submit({'date': DATE}, name)['result']['isError'])
        self.assertEqual(self.state(), 'pending')
        row, = self.pending()
        self.assertNotIn(DATE, db.read_data(self.db_path)['days'])
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 200)
        self.assertEqual(self.state(), 'approved')
        self.assertEqual(db.read_data(self.db_path)['days'][DATE]['water'], 250)
        names = self.client('hydration:write', 'foods:read', 'routines:read', 'routines:write')
        self.assertEqual(set(names), {'propose_water', 'search_foods', 'get_routines'})
        self.assertTrue(self.submit(MEAL, 'propose_meal')['result']['isError'])
        self.assertEqual(self.state(), 'pending')
        row, = self.pending()
        self.store.revoke(self.identifier)
        self.assertEqual(self.request('POST', DECIDE, dict(id=row['id'], approve=True))[0], 409)
        self.assertEqual(self.pending(), [])
        self.assertEqual(db.read_data(self.db_path)['days'][DATE]['water'], 250)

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
