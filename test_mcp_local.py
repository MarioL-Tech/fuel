import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import db
from mcp_auth import MCPAuthStore
from mcp_local import listener
from mcp_tools import DiaryTools, READS
from server import DEFAULT_TARGETS, default_data, read_data


DATE = '2026-03-29'
INIT = dict(jsonrpc='2.0', id=1, method='initialize', params={
    'clientInfo': {'name': 'test', 'version': '1'}, 'capabilities': {}, 'protocolVersion': '2025-11-25'})
READY = dict(jsonrpc='2.0', method='notifications/initialized')
LIST = dict(jsonrpc='2.0', id=2, method='tools/list')


def call(name):
    return dict(jsonrpc='2.0', id=3, method='tools/call', params={'name': name, 'arguments': {'date': DATE}})


def lines(*messages):
    return b''.join(json.dumps(message).encode() + b'\n' for message in messages)


class LocalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = MCPAuthStore(self.root / 'auth')
        self.store.set_enabled(True)
        self.data = default_data()
        self.data['profile'] = {'chronic_illness': True, 'chronic_illness_note': 'PRIVATE'}
        self.data['targets']['weightGoal'] = 999
        self.data['days'][DATE] = {
            'weight': 73, 'note': 'PRIVATE', 'water': 340,
            'meals': [{'name': 'Oats', 'notes': 'PRIVATE', 'items': [
                {'name': 'Pear', 'qty': '50 g', 'kcal': 31, 'brand': {'note': 'PRIVATE'}, 'per100': {'extra': 'PRIVATE'}}]}],
            'symptoms': {'pain': 0, 'dizziness': False, 'extra': 'PRIVATE'},
            'wellbeing': {'energy': 2, 'extra': 'PRIVATE'},
            'sleep': {'minutes': 360, 'quality': None, 'note': 'PRIVATE'},
            'attacks': {'a': {'aura': None, 'medication': 'PRIVATE', 'triggers': 'PRIVATE'}},
            'doses': {'b': {'status': 'taken', 'dose': '1 unit', 'note': 'PRIVATE'}},
        }
        self.data['routines'] = {'r': {'name': 'Toast', 'time': '10:00', 'weekdays': [7],
                                      'items': [], 'note': 'PRIVATE'}}

    def test_analysis_permissions_and_profile(self):
        grants = {'analysis:read', 'sleep:read', 'symptoms:read'}
        args = dict(date=DATE, days=30, source='sleep', outcome='migraine', lag=0)
        for missing in grants:
            _, token = self.store.issue('limited', grants - {missing})
            tools = DiaryTools(self.store, token, lambda: self.fail('unexpected diary read'), DEFAULT_TARGETS)
            self.assertNotIn('compare_patterns', tools.available())
            with self.assertRaises(PermissionError):
                tools.compare_patterns(args)
        client, token = self.store.issue('analysis', grants)
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        self.assertIn('compare_patterns', tools.available())
        self.assertEqual(tools.compare_patterns(args)['reason'], 'few')
        with self.assertRaises(PermissionError):
            tools.compare_patterns(dict(args, source='water'))
        self.data['profile']['chronic_illness'] = False
        with self.assertRaises(PermissionError):
            tools.compare_patterns(args)
        self.data['profile']['chronic_illness'] = True
        self.store.revoke(client)
        with self.assertRaises(PermissionError):
            tools.compare_patterns(args)

    def test_analysis_matching_and_thresholds(self):
        _, token = self.store.issue('test', {'analysis:read', 'nutrition:read', 'sleep:read', 'symptoms:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        days = self.data['days'] = {}
        def result(source='sleep', outcome='migraine', lag=0):
            return tools.compare_patterns(dict(date=DATE, days=30, source=source, outcome=outcome, lag=lag))
        for i in range(14):
            days[f'2026-03-{i+1:02}'] = {
                'sleep': {'minutes': i//2}, 'water': 200,
                'attacks': {'a': {'pain': 0}, 'b': {'pain': 6-i//2, 'triggers': 'PRIVATE'}},
                'wellbeing': {'pem': 'yes' if i < 4 else 'no', 'fatigue': i//2},
                'meals': [{'items': [{'kcal': (i+1)//2, 'protein': i}, {'kcal': 0}]}]}
        self.assertEqual(result()['rho'], -1)
        self.assertEqual(result(outcome='fatigue')['rho'], 1)
        self.assertEqual(result('water')['reason'], 'constant')
        self.assertEqual(result('protein')['matched'], 0)
        self.assertEqual(result(outcome='pem')['reason'], 'split')
        days['2026-03-05']['wellbeing']['pem'] = 'yes'
        self.assertLess(result(outcome='pem')['rho'], 0)
        self.assertEqual(result('kcal', 'sleep', 1)['reason'], 'few')
        days['2026-02-28'] = {'meals': [{'items': [{'kcal': 0}]}]}
        self.assertEqual(result('kcal', 'sleep', 1)['rho'], 1)
        del days['2026-03-07']
        self.assertEqual(result('kcal', 'sleep', 1)['matched'], 12)

    def test_analysis_fatigue_answers_require_symptoms_and_count_only_booleans(self):
        grants = {'analysis:read', 'sleep:read', 'symptoms:read'}
        args = dict(date=DATE, days=30, source='sleep', outcome='fatigueFlag', lag=0)
        for missing in grants:
            _, token = self.store.issue('limited', grants - {missing})
            tools = DiaryTools(self.store, token, lambda: self.fail('unexpected diary read'), DEFAULT_TARGETS)
            with self.assertRaises(PermissionError):
                tools.compare_patterns(args)
        client, token = self.store.issue('test', grants)
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        days = self.data['days'] = {}
        for i in range(19):
            days[f'2026-03-{i+1:02}'] = {
                'sleep': {'minutes': i}, 'wellbeing': {'fatigue': i//2},
                'symptoms': {'tiredness': i >= 5, 'fatigue': i < 5} if i < 14 else {'tiredness': True}}
        for i, value in enumerate((0, 1, None, 'no'), 15):
            days[f'2026-03-{i}']['symptoms']['fatigue'] = value
        result = tools.compare_patterns(args)
        self.assertEqual(result['matched'], 14)
        self.assertLess(result['rho'], 0)
        self.assertGreater(tools.compare_patterns(dict(args, outcome='fatigue'))['rho'], 0)
        days['2026-03-05']['symptoms']['fatigue'] = False
        self.assertEqual(tools.compare_patterns(args)['reason'], 'split')
        days['2026-03-05']['symptoms'].clear()
        self.assertEqual(tools.compare_patterns(args)['reason'], 'few')
        self.data['profile']['chronic_illness'] = False
        with self.assertRaises(PermissionError):
            tools.compare_patterns(args)
        self.data['profile']['chronic_illness'] = True
        self.store.revoke(client)
        with self.assertRaises(PermissionError):
            tools.compare_patterns(args)

    def test_analysis_stops_at_first_representable_source_date(self):
        grants = {'analysis:read', 'sleep:read', 'nutrition:read'}
        _, token = self.store.issue('test', grants)
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        self.data['days'] = {
            f'0001-01-{i:02}': {'sleep': {'minutes': 420-i}, 'meals': [{'items': [{'kcal': i}]}]}
            for i in range(1, 16)
        }
        for days in (30, 90):
            for lag in (0, 1):
                for last in (1, 14, 15):
                    args = dict(date=f'0001-01-{last:02}', days=days, lag=lag, source='kcal', outcome='sleep')
                    result = tools.compare_patterns(args)
                    self.assertEqual(result['matched'], last-lag)
                    self.assertEqual(result['rho'], -1 if last-lag >= 14 else None)
                    self.assertEqual(result.get('reason'), None if last-lag >= 14 else 'few')

    def test_analysis_ties_equivalent_intakes_before_ranking(self):
        grants = {'analysis:read', 'nutrition:read', 'sleep:read'}
        _, token = self.store.issue('test', grants)
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        days = self.data['days'] = {}
        for i in range(1, 31):
            amounts = [0.1, 0.2] if i % 2 else [0.3]
            days[f'2026-03-{i:02}'] = {
                'sleep': {'minutes': 450 if i % 2 else 390},
                'meals': [{'items': [{'protein': n} for n in amounts]}],
                'water': sum(amounts)}
        args = dict(date='2026-03-30', days=30, outcome='sleep', lag=0)
        for source in ('water', 'protein'):
            answer = tools.compare_patterns(dict(args, source=source))
            self.assertEqual(answer['matched'], 30)
            self.assertEqual(answer['reason'], 'constant')
            self.assertIsNone(answer['rho'])
        for day in days.values():
            day['water'] = 0.00041 if day['sleep']['minutes'] == 450 else 0.00042
        self.assertEqual(tools.compare_patterns(dict(args, source='water'))['rho'], -1)

    def test_quality_keeps_sleep_permissions_in_both_directions(self):
        args = dict(date=DATE, days=30, source='sleepQuality', outcome='fatigue', lag=0)
        prior = dict(args, source='kcal', outcome='sleepQuality', lag=1)
        days = self.data['days'] = {}
        for i in range(15):
            quality = 1 + i % 5
            days[f'2026-03-{i+1:02}'] = {
                'sleep': {'minutes': 400, 'quality': quality if i else None},
                'wellbeing': {'fatigue': 6-quality},
                'meals': [{'items': [{'kcal': 100 * (1 + (i+1) % 5)}]}]}
        for query, grant, rho in [(args, 'symptoms:read', -1), (prior, 'nutrition:read', 1)]:
            grants = {'analysis:read', 'sleep:read', grant}
            for missing in grants:
                limited = (grants | {'nutrition:read', 'symptoms:read'}) - {missing}
                _, token = self.store.issue('limited', limited)
                tools = DiaryTools(self.store, token, lambda: self.fail('unexpected load'), DEFAULT_TARGETS)
                with self.assertRaises(PermissionError):
                    tools.compare_patterns(query)
            _, token = self.store.issue('quality', grants)
            tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
            result = tools.compare_patterns(query)
            self.assertEqual((result['matched'], result['rho']), (14, rho))
            self.assertEqual(result.keys() - query.keys(), {'matched', 'rho', 'method', 'caution'})
        days['2026-03-02']['sleep']['quality'] = None
        self.assertEqual(tools.compare_patterns(prior)['reason'], 'few')

    def test_analysis_stdio(self):
        credential = self.root / 'analysis'
        cli = [sys.executable, '-B', str(Path(__file__).with_name('mcp_local.py'))]
        subprocess.run(cli + ['issue', '--auth-dir', self.root / 'auth', '--name', 'sample',
                              '--grant', 'analysis:read', '--grant', 'nutrition:read', '--grant', 'sleep:read',
                              '--credential', credential], capture_output=True, check=True, timeout=10)
        args = dict(date=DATE, days=90, source='kcal', outcome='sleep', lag=1)
        def request(**changes):
            msg = call('compare_patterns')
            msg['params']['arguments'] = dict(args, **changes)
            return msg
        bad = [request(days=31), request(lag=True), request(source='sleep'), request(date='2026-02-29'),
               request(source='sleepQuality'), request(source='sleep', outcome='sleepQuality'),
               request(source='sleepQuality', outcome='sleepQuality'),
               request(source='note'), request(outcome='weight'), request(includeDays=True)]
        with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
            proc = subprocess.run(cli + ['stdio', '--runtime-dir', self.root, '--credential', credential],
                                  input=lines(INIT, READY, LIST, request(), request(outcome='pain'),
                                              request(date='0001-01-01'), *bad),
                                  capture_output=True, check=True, timeout=10)
        self.assertNotIn(b'PRIVATE', proc.stdout)
        replies = [json.loads(line) for line in proc.stdout.splitlines()]
        schema, = [t for t in replies[1]['result']['tools'] if t['name'] == 'compare_patterns']
        self.assertEqual(set(schema['inputSchema']['required']), set(args))
        for axis in ('source', 'outcome'):
            self.assertIn('sleepQuality', schema['inputSchema']['properties'][axis]['enum'])
        self.assertIn('fatigueFlag', schema['inputSchema']['properties']['outcome']['enum'])
        self.assertNotIn('fatigueFlag', schema['inputSchema']['properties']['source']['enum'])
        self.assertTrue(schema['annotations']['readOnlyHint'])
        summary = json.loads(replies[2]['result']['content'][0]['text'])
        self.assertEqual(set(summary), set(args) | {'rho', 'matched', 'method', 'reason', 'caution'})
        self.assertTrue(replies[3]['result']['isError'])
        first = json.loads(replies[4]['result']['content'][0]['text'])
        self.assertEqual((first['matched'], first['reason']), (0, 'few'))
        self.assertEqual([x['error']['code'] for x in replies[5:]], [-32602]*len(bad))

    def test_hydration_without_nutrition(self):
        grants = {'hydration:read', 'analysis:read', 'sleep:read'}
        client, token = self.store.issue('water', grants)
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        self.assertEqual(set(tools.available()), {'get_hydration', 'get_sleep', 'compare_patterns'})
        self.assertEqual(tools.call('get_hydration', DATE), {'water_ml': 340})
        self.assertEqual(tools.call('get_hydration', '2026-03-28'), {'water_ml': None})
        self.data['days']['2026-03-28'] = {'water': 0}
        self.assertEqual(tools.call('get_hydration', '2026-03-28'), {'water_ml': 0})
        args = dict(date=DATE, days=30, source='water', outcome='sleep', lag=0)
        self.assertEqual(tools.compare_patterns(args)['matched'], 1)
        with patch.object(tools, 'load', side_effect=AssertionError('unexpected load')):
            for source in ('kcal', 'protein', 'carbs', 'fat'):
                with self.assertRaises(PermissionError):
                    tools.compare_patterns(dict(args, source=source))
            with self.assertRaises(PermissionError):
                tools.compare_patterns(dict(args, outcome='fatigue'))
            self.store.revoke(client)
            with self.assertRaises(PermissionError):
                tools.compare_patterns(args)
            with self.assertRaises(PermissionError):
                tools.call('get_hydration', DATE)

    def test_attack_reads_and_comparisons_do_not_grant_daily_health_access(self):
        attack = dict(start='23:20', end='2026-03-30T06:10', timezone='Europe/Vienna', pain=0, aura=False)
        self.data['days'][DATE]['attacks']['a'].update(attack)
        client, token = self.store.issue('limited', {'attacks:read', 'analysis:read', 'sleep:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        self.assertEqual(set(tools.available()), {'get_sleep', 'get_attacks', 'compare_patterns'})
        self.assertEqual(tools.call('get_attacks', DATE), {'attacks': [attack]})
        self.assertEqual(tools.call('get_attacks', '2026-03-30'), {'attacks': []})
        args = dict(date=DATE, days=30, source='sleep', outcome='migraine', lag=0)
        self.assertEqual(tools.compare_patterns(args)['matched'], 1)
        self.data['profile']['chronic_illness'] = False
        with self.assertRaises(PermissionError):
            tools.compare_patterns(args)
        self.data['profile']['chronic_illness'] = True
        with patch.object(tools, 'load', side_effect=AssertionError):
            with self.assertRaises(PermissionError):
                tools.call('get_symptoms', DATE)
            for outcome in ('fatigue', 'fatigueFlag', 'energy', 'pem', 'pain'):
                with self.assertRaises(PermissionError):
                    tools.compare_patterns(dict(args, outcome=outcome))
            with self.assertRaises(PermissionError):
                tools.compare_patterns(dict(args, source='water'))
            self.store.revoke(client)
            with self.assertRaises(PermissionError):
                tools.call('get_attacks', DATE)
            with self.assertRaises(PermissionError):
                tools.compare_patterns(args)

    def test_schedule_read_excludes_history_and_unrelated_plan_details(self):
        plan = dict(name='Example', dose='1 unit', time='09:00', start=DATE, end=DATE,
                    weekdays=[7], note='PRIVATE')
        self.data['medicationPlans'] = {
            'PRIVATE': plan, 'second': dict(plan, time='08:30', end=None),
            'weekday': dict(plan, name='PRIVATE', weekdays=[1]),
            'future': dict(plan, name='PRIVATE', start='2026-04-05', end=None),
            'past': dict(plan, name='PRIVATE', start='2026-01-01', end='2026-03-28'),
        }
        name = 'get_medication_plans'
        client, token = self.store.issue('fixture', {'medication-plans:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        result = tools.call(name, DATE)
        self.assertEqual(result['plans'], [dict(name='Example', dose='1 unit', time=time)
                                           for time in ('08:30', '09:00')])
        self.assertEqual(result['timezone'], 'Europe/Vienna')
        self.assertNotIn('PRIVATE', json.dumps(result))
        self.assertIsNone(tools.call(name, '2026-03-31')['timezone'])
        self.assertEqual(tools.call(name, '2026-03-31')['plans'], [])
        self.data['days'].clear()
        self.assertEqual(tools.call(name, DATE), result)
        self.data['settings']['timezone'] = {'extra': 'PRIVATE'}
        with self.assertRaises(ValueError):
            tools.call(name, DATE)
        self.data['settings']['timezone'] = 'UTC'
        self.assertEqual(tools.call(name, DATE)['timezone'], 'UTC')
        self.store.revoke(client)
        _, history = self.store.issue('history', {'medication:read', 'medication:write'})
        for denied in (token, history):
            with self.assertRaises(PermissionError):
                DiaryTools(self.store, denied, lambda: self.fail('loaded without permission'),
                           DEFAULT_TARGETS).call(name, DATE)
        with self.assertRaises(ValueError):
            self.store.issue('invalid', {'medication-plans:write'})

    def test_daily_totals_are_independent_complete_and_not_rank_rounded(self):
        client, token = self.store.issue('totals', {'nutrition-totals:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        self.assertEqual(tools.available(), ['get_nutrition_totals'])
        self.data['profile'] = {}
        day = self.data['days'][DATE]
        empty = dict.fromkeys(DEFAULT_TARGETS.keys() - {'water'})
        def totals():
            return tools.call('get_nutrition_totals', DATE)['totals']
        self.assertEqual(tools.call('get_nutrition_totals', '2026-03-28'), {'totals': empty})
        day['meals'] = [{'items': [{'kcal': 31, 'protein': 0, 'sodium_mg': 12.34567890123,
                                  'fat': 4, 'per100': {'carbs': 8}}]},
                        {'items': [{'kcal': 0, 'protein': 0, 'sodium_mg': 0, 'carbs': 2}]}]
        expected = dict(empty, kcal=31, protein=0, sodium_mg=12.34567890123)
        for invalid in [None, -1, True, '1', {}, float('inf')]:
            day['meals'][1]['items'][0]['fat'] = invalid
            self.assertEqual(totals(), expected)
        for meal in day['meals']:
            meal['items'][0]['fiber'] = 1e308
        self.assertEqual(totals(), expected)
        day['meals'].append({'items': []})
        self.assertEqual(totals(), empty)
        with patch.object(tools, 'load', side_effect=AssertionError('unexpected load')):
            with self.assertRaises(PermissionError):
                tools.call('get_nutrition', DATE)
            self.store.revoke(client)
            with self.assertRaises(PermissionError):
                totals()

    def test_totals_stdio_excludes_identifiers_and_other_scopes(self):
        credential = self.root / 'summary'
        cli = [sys.executable, '-B', str(Path(__file__).with_name('mcp_local.py'))]
        subprocess.run(cli + ['issue', '--auth-dir', self.root / 'auth', '--name', 'summary',
                              '--grant', 'nutrition-totals:read', '--credential', credential],
                       capture_output=True, check=True, timeout=10)
        meal = self.data['days'][DATE]['meals'][0]
        meal['name'] = 'PRIVATE' * 20000
        meal['items'][0].update(protein=0, sodium_mg=310, note='PRIVATE')
        bad = call('get_nutrition_totals')
        bad['params']['arguments']['includeMeals'] = True
        with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
            proc = subprocess.run(cli + ['stdio', '--runtime-dir', self.root, '--credential', credential],
                                  input=lines(INIT, READY, LIST, call('get_nutrition_totals'),
                                              call('get_nutrition'), call('get_hydration'), bad),
                                  capture_output=True, check=True, timeout=10)
        self.assertNotIn(b'PRIVATE', proc.stdout)
        replies = [json.loads(line) for line in proc.stdout.splitlines()]
        tool, = replies[1]['result']['tools']
        self.assertEqual(tool['name'], 'get_nutrition_totals')
        self.assertTrue(tool['annotations']['readOnlyHint'])
        self.assertEqual(tool['inputSchema']['required'], ['date'])
        expected = dict.fromkeys(DEFAULT_TARGETS.keys() - {'water'})
        expected.update(kcal=31, protein=0, sodium_mg=310)
        self.assertEqual(json.loads(replies[2]['result']['content'][0]['text']),
                         {'date': DATE, 'day': {'totals': expected}})
        self.assertTrue(replies[3]['result']['isError'])
        self.assertTrue(replies[4]['result']['isError'])
        self.assertEqual(replies[5]['error']['code'], -32602)

    def test_scopes_and_projections(self):
        expected = {'nutrition': {'water_ml', 'meals', 'current_targets'}, 'sleep': {'sleep'},
                    'nutrition-totals': {'totals'},
                    'hydration': {'water_ml'}, 'attacks': {'attacks'},
                    'weight': {'kg'}, 'symptoms': {'symptoms', 'attacks', 'wellbeing'},
                    'medication-plans': {'plans', 'timezone', 'caution'},
                    'medication': {'doses'}, 'routines': {'routines'}}
        for tool, (area, _) in READS.items():
            _, token = self.store.issue('fixture', {area + ':read'})
            tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
            self.assertEqual(tools.available(), [tool])
            for other in READS.keys() - {tool}:
                with self.assertRaises(PermissionError):
                    tools.call(other, DATE)
            result = tools.call(tool, DATE)
            self.assertEqual(set(result), expected[area])
            self.assertNotIn('PRIVATE', json.dumps(result))
            self.assertNotIn('weightGoal', json.dumps(result))
            if area in ('sleep', 'symptoms', 'attacks', 'medication', 'medication-plans'):
                self.data['profile']['chronic_illness'] = False
                with self.assertRaises(PermissionError):
                    tools.call(tool, DATE)
                self.data['profile']['chronic_illness'] = True

    def test_food_grant_is_independent_and_projects_corrected_values(self):
        _, token = self.store.issue('food', {'foods:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        self.assertEqual(tools.available(), ['search_foods'])
        for name in READS:
            with self.assertRaises(PermissionError):
                tools.call(name, DATE)
        _, diary = self.store.issue('diary', {'nutrition:read'})
        with self.assertRaises(PermissionError):
            DiaryTools(self.store, diary, lambda: self.fail('loaded without permission'),
                       DEFAULT_TARGETS).search_foods('Semmel', 'de')
        saved = dict(foodId='bls:B511000', name='House roll', brand='', code='', serving={'g': 75},
                     per100={'kcal': 290, 'sugars': 0, 'extra': 'PRIVATE'})
        recipe = dict(saved, foodId='custom:roll', name='Special roll',
                      recipe={'ingredients': [{'name': 'PRIVATE', 'g': 45}]})
        self.data['myFoods'] = [saved, recipe]
        rows = tools.search_foods('Semmel', 'de')['foods']
        self.assertEqual(rows[0]['name'], 'House roll')
        self.assertEqual(rows[0]['serving_g'], 75)
        self.assertEqual(rows[0]['per100'], {'kcal': 290, 'sugars': 0})
        self.assertEqual(sum(f['foodId'] == saved['foodId'] for f in rows), 1)
        self.assertNotIn('PRIVATE', json.dumps(tools.search_foods('roll', 'en')))
        self.data['myFoods'] = []
        self.assertEqual(tools.search_foods('Semmel', 'en')['foods'][0]['name'], 'Wheat roll')
        with patch('mcp_foods.products.austria', side_effect=OSError):
            raw = tools.search_foods('Reis roh', 'en')['foods'][0]
            self.assertEqual(raw['name'], 'White rice raw')
            self.assertEqual(raw['per100']['vitamin_d_ug'], 0)
            self.assertNotIn('vitamin_c_mg', raw['per100'])
            self.assertLess(tools.search_foods('cooked rice', 'de')['foods'][0]['per100']['kcal'], 150)

    def test_food_search_preparation_words_in_saved_names_and_brands(self):
        _, token = self.store.issue('food', {'foods:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        base = dict(brand='', code='', serving={'g': 100}, per100={'kcal': 290})
        self.data['myFoods'] = [
            dict(base, foodId='custom:1', name='Strawberry rice'),
            dict(base, foodId='custom:2', name='Reis', brand='Rohstoff'),
            dict(base, foodId='bls:C352000', name='House grain'),
        ]
        with patch.dict('os.environ', {'FUEL_CATALOG_DIR': ''}):
            for query in ('Rice, RAW', 'Reis roh'):
                rows = tools.search_foods(query, 'en')['foods']
                self.assertEqual(rows[0]['name'], 'House grain')
                self.assertFalse(any(row['foodId'].startswith('custom:') for row in rows))
            self.assertEqual(tools.search_foods('strawb', 'en')['foods'][0]['name'], 'Strawberry rice')

    def test_food_search_reserves_market_result_and_respects_retailer_tags(self):
        import products
        _, token = self.store.issue('food', {'foods:read'})
        tools = DiaryTools(self.store, token, lambda: self.data, DEFAULT_TARGETS)
        with patch.dict('os.environ', {'FUEL_CATALOG_DIR': ''}):
            market = products.austria()
            for store in ('SPAR', 'Hofer', 'BILLA', 'Lidl'):
                rows = tools.search_foods(store.lower(), 'de')['foods']
                self.assertEqual(len(rows), 10)
                self.assertTrue(all(store in market[row['code']]['stores'] for row in rows))
            mixed = tools.search_foods('rice', 'en')['foods']
            self.assertTrue(any(f.get('code') in market for f in mixed))
            self.assertTrue(mixed[0]['foodId'].startswith('staple:'))
            for hit in tools.search_foods('raw rice', 'en')['foods']:
                self.assertNotIn('strawberry', hit['name'].lower())

    def test_food_stdio_schema_queries_and_barcode_correction(self):
        credential = self.root / 'food'
        cli = [sys.executable, '-B', str(Path(__file__).with_name('mcp_local.py'))]
        subprocess.run(cli + ['issue', '--auth-dir', self.root / 'auth', '--name', 'sample',
                              '--grant', 'foods:read', '--credential', credential],
                       capture_output=True, check=True, timeout=10)
        def find(**arguments):
            return dict(jsonrpc='2.0', id=4, method='tools/call',
                        params={'name': 'search_foods', 'arguments': arguments})
        good = dict(query='04184188', language='de')
        invalid = [dict(good, query=q) for q in (4184188, None, ' ', '!!', 'a', 'x'*81, 'abc\n')]
        invalid += [dict(good, language='fr'), dict(good, remote=True), {'query': 'rice'}]
        with patch.dict('os.environ', {'FUEL_CATALOG_DIR': ''}):
            with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
                def run():
                    proc = subprocess.run(cli + ['stdio', '--runtime-dir', self.root, '--credential', credential],
                                          input=lines(INIT, READY, LIST, find(**good), call('get_nutrition'),
                                                      *(find(**args) for args in invalid)),
                                          capture_output=True, check=True, timeout=10)
                    replies = [json.loads(line) for line in proc.stdout.splitlines()]
                    schema, = replies[1]['result']['tools']
                    self.assertEqual(schema['name'], 'search_foods')
                    self.assertEqual(set(schema['inputSchema']['required']), {'query', 'language'})
                    self.assertTrue(schema['annotations']['readOnlyHint'])
                    self.assertTrue(replies[3]['result']['isError'])
                    self.assertEqual([x['error']['code'] for x in replies[4:]], [-32602]*len(invalid))
                    return json.loads(replies[2]['result']['content'][0]['text'])['foods']
                self.assertEqual(run()[0]['name'], 'Bio-Pesto rosso')
                self.data['myFoods'] = [dict(name='Pesto', brand='', code='04184188',
                    foodId='barcode:04184188', serving={'g': 75}, per100={'kcal': 290})]
                corrected, = run()
                self.assertEqual(corrected['source'], 'My foods')
                self.assertEqual(corrected['per100'], {'kcal': 290})

    def test_cli_stdio(self):
        path = self.root / 'test.db'
        db.write_data(path, self.data)
        credential = self.root / 'client'
        cli = [sys.executable, '-B', str(Path(__file__).with_name('mcp_local.py'))]
        issue = cli + ['issue', '--auth-dir', self.root / 'auth', '--name', 'sample',
                       '--grant', 'nutrition:read', '--credential', credential]
        subprocess.run(issue, capture_output=True, check=True, timeout=10)
        self.assertNotEqual(subprocess.run(issue, capture_output=True, timeout=10).returncode, 0)
        self.assertEqual(len(self.store.list_clients()), 1)
        with listener(self.root, self.store, lambda: read_data(path), DEFAULT_TARGETS):
            proc = subprocess.run(cli + ['stdio', '--runtime-dir', self.root, '--credential', credential],
                                  input=lines(INIT, READY, LIST, call('get_nutrition'), call('get_weight')),
                                  capture_output=True, check=True, timeout=10)
        self.assertFalse((self.root / 'fuel.sock').exists())
        self.assertFalse(credential.read_bytes().strip() in proc.stdout + proc.stderr)
        self.assertNotIn(b'PRIVATE', proc.stdout)
        replies = [json.loads(line)['result'] for line in proc.stdout.splitlines()]
        self.assertEqual(len(replies), 4)
        self.assertEqual([tool['name'] for tool in replies[1]['tools']], ['get_nutrition'])
        self.assertEqual(json.loads(replies[2]['content'][0]['text'])['day']['water_ml'], 340)
        self.assertTrue(replies[3]['isError'])

    def test_bad_socket_paths_and_transport_limits(self):
        private = self.root / 'not-private'
        private.mkdir()
        private.chmod(0o755)
        with self.assertRaises(PermissionError):
            with listener(private, self.store, lambda: self.data, DEFAULT_TARGETS):
                self.fail()
        path = self.root / 'fuel.sock'
        path.write_text('leave intact')
        with self.assertRaises(OSError):
            with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
                self.fail()
        self.assertEqual(path.read_text(), 'leave intact')
        path.unlink()
        _, token = self.store.issue('fixture', {'sleep:read'})
        with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
            with socket.socket(socket.AF_UNIX) as conn:
                conn.settimeout(3)
                conn.connect(str(path))
                conn.sendall(token.encode() + b'\n' + b'{"id":1,"id":2}\n')
                self.assertEqual(json.loads(conn.recv(4096))['error']['code'], -32700)
                for number in (b'1e-500', b'1e500', b'NaN'):
                    conn.sendall(b'{"jsonrpc":"2.0","id":1,"method":"ping","params":{"v":' + number + b'}}\n')
                    self.assertEqual(json.loads(conn.recv(4096))['error']['code'], -32700)
                conn.sendall(json.dumps(INIT).encode() + b'\n')
                self.assertIn('result', json.loads(conn.recv(4096)))
                conn.sendall(json.dumps(READY).encode() + b'\n')
                conn.sendall(b'{"jsonrpc":"2.0","id":2,"method":"ping"}\n')
                self.assertEqual(json.loads(conn.recv(4096))['result'], {})
                conn.sendall(b'x' * 65537)
                self.assertEqual(conn.recv(4096), b'')

    def test_live_revocation(self):
        client, token = self.store.issue('fixture', {'sleep:read'})
        with listener(self.root, self.store, lambda: self.data, DEFAULT_TARGETS):
            with socket.socket(socket.AF_UNIX) as conn:
                conn.settimeout(3)
                conn.connect(str(self.root / 'fuel.sock'))
                conn.sendall(token.encode() + b'\n' + lines(INIT, READY, LIST))
                with conn.makefile('rb') as stream:
                    self.assertIn('result', json.loads(stream.readline()))
                    self.assertIn('result', json.loads(stream.readline()))
                    self.store.revoke(client)
                    conn.sendall(lines(call('get_sleep')))
                    self.assertEqual(stream.readline(), b'')
