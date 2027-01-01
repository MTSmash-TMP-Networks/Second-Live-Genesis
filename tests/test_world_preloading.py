"""HTTP preparation must not grant world authority or cache personal data."""
import copy
import hashlib
import gzip
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import Mock, patch

import server
from hotel_lobby import HotelLobby, LEASE, LAYOUT as HALL_LAYOUT


class WorldPreparationHTTPTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.lobby = HotelLobby()
        with patch.object(server, 'HotelLobby', return_value=self.lobby):
            self.srv = server.create_server(port=0, data_dir=self.tmp.name,
                token='test-private-host-token', guest_game=True, world_capture=True)
        self.world = self.srv.RequestHandlerClass.free_world_simulation
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()
        self.base = f'http://127.0.0.1:{self.srv.server_port}'
        self.cookie = ''
        self.req('/api/account', {'action': 'register', 'nickname': 'Loading Test',
            'email': 'loading@example.invalid', 'password': 'Loading-test-password-123'})
        self.req('/api/game')
        self.player = next(iter(self.world.day.rooms))

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def req(self, path, data=None, headers=None, raw=False):
        request = urllib.request.Request(self.base + path,
            data=None if data is None else json.dumps(data).encode(),
            headers={'Cookie': self.cookie, 'Content-Type': 'application/json', **(headers or {})})
        with urllib.request.urlopen(request, timeout=10) as response:
            cookie = response.headers.get('Set-Cookie')
            if cookie:
                self.cookie = cookie.split(';', 1)[0]
            body = response.read()
            return (body, response.headers) if raw else json.loads(body)

    def assert_status(self, status, path, data=None, headers=None):
        with self.assertRaises(urllib.error.HTTPError) as caught:
            self.req(path, data, headers)
        self.assertEqual(caught.exception.code, status)

    def test_room_preparation_is_read_only_and_personal_data_stays_private(self):
        self.req('/api/hotel/world', {'sleeping': False})
        before_rooms = copy.deepcopy(self.world.day.rooms)
        before_players = copy.deepcopy(self.world.players)
        body, headers = self.req('/api/free-world/prepare', {}, raw=True)
        prepared = json.loads(body)
        self.assertEqual(prepared['spawn'], [1, 0, 252])
        self.assertEqual(prepared['yaw'], 0.)
        self.assertTrue({'terrain', 'scenery', 'serviceStation', 'hospital', 'blocks', 'vehicles'} <= prepared.keys())
        self.assertTrue({'lease', 'inventory', 'textures', 'email', 'models', 'position'}.isdisjoint(prepared))
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(self.world.day.rooms, before_rooms)
        self.assertEqual(self.world.players, before_players)
        self.assert_status(401, '/api/free-world/prepare', {}, {'Cookie': ''})
        self.assert_status(403, '/api/free-world/prepare', {}, {'Origin': 'https://foreign.invalid'})
        self.assert_status(403, '/api/free-world/prepare', {}, {'Sec-Fetch-Site': 'cross-site'})

    def test_asset_plan_skips_full_snapshot_and_preserves_planning_inputs(self):
        path = '/api/free-world/prepare'
        self.req('/api/hotel/world', {'sleeping': False})
        self.assertTrue(self.req(path, {'assetPlan': True})['assetPlan'])
        hall = self.req('/api/lobby', {'action': 'enter'})
        data = {'lease': hall['lease'], 'assetPlan': True}
        before = copy.deepcopy(self.lobby.players[self.player])
        with patch.object(self.world, 'window_snapshot', side_effect=AssertionError('Full snapshot during planning')):
            packed, headers = self.req(path, data, {'Accept-Encoding': 'gzip'}, raw=True)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        plan = json.loads(gzip.decompress(packed))
        self.assertTrue(plan['assetPlan'])
        self.assertTrue({'blocks', 'peers', 'npcs', 'terrainVisual', 'lease'}.isdisjoint(plan))
        self.assertEqual(self.lobby.players[self.player], before)
        self.assertNotIn(self.player, self.world.players)
        self.assert_status(409, path, {**data, 'lease': 'wrong'})
        self.assert_status(401, path, data, {'Cookie': ''})
        full = self.req(path, {'lease': hall['lease']})
        self.assertNotIn('assetPlan', full)
        self.assertIn('terrainVisual', full)
        self.assertLess(len(packed), len(gzip.compress(json.dumps(full).encode())) // 4)
        self.assertEqual(plan['terrain'], {'harbor': {'models': full['terrain']['harbor']['models']}})
        self.assertEqual(plan['spawn'], full['spawn'])
        self.assertEqual(plan['villageRoads'], full['villageRoads'])
        self.assertEqual(plan['scenery'], [
            {k: row[k] for k in ('kind', 'modelKey', 'bounds') if k in row}
            for row in full['scenery'] if row.get('modelKey') or row.get('kind') == 'beach'])
        for key in ('serviceStation', 'hospital'):
            self.assertEqual(plan[key]['origin'], full[key]['origin'])
            self.assertEqual(plan[key]['parts'], [{'bounds': p['bounds']} for p in full[key]['parts']])
        for car in plan['vehicles']:
            self.assertTrue({'kind', 'assetModel', 'position'} <= car.keys())
            self.assertTrue({'avatar', 'passengerAvatar', 'driverSlot'}.isdisjoint(car))
        self.assertCountEqual([c['assetModel'] for c in plan['vehicles']], [c['assetModel'] for c in full['vehicles']])

    def test_world_preview_compression_is_negotiated_and_byte_exact(self):
        # Exercise the real authenticated HTTP route with a deterministic
        # snapshot, independent of the continuously moving world clock.
        self.req('/api/hotel/world', {'sleeping': False})
        snapshot = {'revision': 7, 'npcs': [{'position': [1, 0, 3], 'name': 'Test'} for _ in range(160)]}
        with patch.object(self.world, 'hotel_preview', return_value=snapshot):
            path = '/api/hotel/preview'
            plain, headers = self.req(path, {'revision': 7}, headers={'Accept-Encoding': 'identity'}, raw=True)
            self.assertIsNone(headers.get('Content-Encoding'))
            packed, headers = self.req(path, {'revision': 7}, headers={'Accept-Encoding': 'gzip, deflate'}, raw=True)
            self.assertEqual(headers['Content-Encoding'], 'gzip')
            self.assertEqual(headers['Vary'], 'Accept-Encoding')
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assertEqual(int(headers['Content-Length']), len(packed))
            self.assertEqual(gzip.decompress(packed), plain)
            self.assertEqual(json.loads(plain), snapshot)
            self.assertLess(len(packed), len(plain))
            disabled, headers = self.req(path, {'revision': 7}, headers={'Accept-Encoding': 'gzip;q=0, *;q=1'}, raw=True)
            self.assertIsNone(headers.get('Content-Encoding'))
            self.assertEqual(disabled, plain)

    def test_preparation_compression_is_negotiated_and_byte_exact(self):
        self.req('/api/hotel/world', {'sleeping': False})
        hall = self.req('/api/lobby', {'action': 'enter'})
        before = copy.deepcopy(self.lobby.players[self.player])
        snapshot = {'revision': 7, 'terrain': {'size': 300}, 'scenery': [],
                    'blocks': [], 'vehicles': [],
                    'terrainVisual': {'height': [1.25, 2.5, 3.75] * 10000}}
        path, data = '/api/free-world/prepare', {'lease': hall['lease']}
        with patch.object(self.world, 'window_snapshot', return_value=snapshot):
            plain, headers = self.req(path, data, {'Accept-Encoding': 'identity'}, raw=True)
            self.assertIsNone(headers.get('Content-Encoding'))
            self.assertEqual(headers['Vary'], 'Accept-Encoding')
            packed, headers = self.req(path, data, {'Accept-Encoding': 'gzip, deflate'}, raw=True)
            self.assertEqual(headers['Content-Encoding'], 'gzip')
            self.assertEqual(headers['Vary'], 'Accept-Encoding')
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assertEqual(int(headers['Content-Length']), len(packed))
            self.assertEqual(gzip.decompress(packed), plain)
            self.assertLess(len(packed), len(plain) / 10)
            self.assertNotIn('lease', json.loads(plain))
            disabled, headers = self.req(path, data, {'Accept-Encoding': 'gzip;q=0, *;q=1'}, raw=True)
            self.assertIsNone(headers.get('Content-Encoding'))
            self.assertEqual(disabled, plain)
            self.assert_status(409, path, {'lease': 'wrong'}, {'Accept-Encoding': 'gzip'})
        self.assertEqual(self.lobby.players[self.player], before)
        self.assertNotIn(self.player, self.world.players)

    def _at_free_door(self):
        hall = self.req('/api/lobby', {'action': 'enter'})
        with self.lobby.lock:
            self.lobby.players[self.player]['position'] = [0, 0, -HALL_LAYOUT['halfLength'] + 1.5]
        return hall

    def test_deferred_join_separates_lease_from_compressed_full_snapshot(self):
        hall = self._at_free_door()
        path = '/api/free-world'
        prepared = self.req(path + '/prepare', {'lease': hall['lease']})
        enter = {'action': 'enter', 'lease': hall['lease'], 'entryProtocol': 'deferred-v1'}
        # Acknowledging entry must not construct or freeze a full snapshot.
        with patch.object(self.world, 'snapshot', side_effect=AssertionError('Snapshot during ACK')):
            body, headers = self.req(path, enter, {'Accept-Encoding': 'gzip'}, raw=True)
        ack = json.loads(body)
        self.assertEqual(set(ack), {'lease', 'entryProtocol'})
        self.assertEqual(ack['entryProtocol'], 'deferred-v1')
        self.assertLess(len(body), 256)
        self.assertIsNone(headers.get('Content-Encoding'))
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertNotIn(self.player, self.lobby.players)
        self.assert_status(409, path, enter)
        row = self.world.players[self.player]
        self.assertEqual(row['lease'], ack['lease'])
        with self.world.lock:
            row['seen'] -= server.FREE_LAYOUT['leaseSeconds'] + 1
        self.assert_status(409, '/api/free-world/prepare', {})
        observe = {'action': 'observe', 'lease': ack['lease'], 'revision': -1,
                   'sceneEpoch': -1, 'initialEntry': True}
        self.assert_status(409, path, {**observe, 'lease': 'wrong'})
        self.assert_status(401, path, observe, {'Cookie': ''})
        packed, headers = self.req(path, observe, {'Accept-Encoding': 'gzip'}, raw=True)
        self.assertEqual(headers['Content-Encoding'], 'gzip')
        self.assertEqual(headers['Cache-Control'], 'no-store')
        full = json.loads(gzip.decompress(packed))
        self.assertEqual(full['position'], prepared['spawn'])
        self.assertTrue({'terrain', 'sceneCollision', 'scenery', 'blocks', 'vehicles', 'position', 'revision'} <= full.keys())
        self.assertNotIn('lease', full)
        self.assertIn('entry_until', row)
        self.assertEqual(row['lease'], ack['lease'])
        self.req(path, {'action': 'observe', 'lease': ack['lease'],
                        'revision': full['revision'], 'sceneEpoch': full['sceneEpoch']})
        self.assertNotIn('entry_until', row)
        with self.world.lock:
            row['seen'] -= server.FREE_LAYOUT['leaseSeconds'] + 1
            self.world.prune(self.world.clock())
        self.assertNotIn(self.player, self.world.players)

    def test_abandoned_deferred_join_expires(self):
        hall = self._at_free_door()
        self.req('/api/free-world', {'action': 'enter', 'lease': hall['lease'],
                                    'entryProtocol': 'deferred-v1'})
        with self.world.lock:
            row = self.world.players[self.player]
            row['seen'] -= 151
            row['entry_until'] -= 151
            self.world.prune(self.world.clock())
        self.assertNotIn(self.player, self.world.players)

    def test_obstructed_hotel_keeps_the_hall_lease_for_retry(self):
        hall = self._at_free_door()
        entry = {'action': 'enter', 'lease': hall['lease']}
        prepared = self.req('/api/free-world/prepare', {'lease': hall['lease']})
        with patch.object(self.world.traffic, 'walk_blocked', return_value=True):
            self.assert_status(409, '/api/free-world', entry)
        self.assertNotIn(self.player, self.world.players)
        self.assertEqual(self.lobby.players[self.player]['lease'], hall['lease'])
        self.assertEqual(self.req('/api/free-world', entry)['position'], prepared['spawn'])

    def test_legacy_join_still_returns_full_snapshot(self):
        hall = self._at_free_door()
        body, headers = self.req('/api/free-world', {'action': 'enter', 'lease': hall['lease']},
                                 {'Accept-Encoding': 'gzip'}, raw=True)
        full = json.loads(body)
        self.assertTrue({'lease', 'terrain', 'sceneCollision', 'position'} <= full.keys())
        self.assertIsNone(headers.get('Content-Encoding'))
        self.assertNotIn('entry_until', self.world.players[self.player])

    def test_disconnect_does_not_send_second_status(self):
        # A browser may cancel a read-only prefetch during foreground entry.
        # A failed socket write after 200 must not become a storage error 503.
        handler = object.__new__(self.srv.RequestHandlerClass)
        handler.path = '/api/free-world/prepare'
        handler.headers = {}
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.headers_common = Mock()
        handler.end_headers = Mock()
        handler.wfile = Mock()
        handler.wfile.write.side_effect = BrokenPipeError()
        handler.capture_reply(lambda: {'revision': 7})
        handler.send_response.assert_called_once_with(200)
        self.assertTrue(handler.close_connection)

    def test_corridor_preparation_preserves_lease_and_cannot_bypass_door(self):
        hall = self.req('/api/lobby', {'action': 'enter'})
        before = copy.deepcopy(self.lobby.players[self.player])
        self.assert_status(409, '/api/free-world/prepare', {})
        self.assert_status(409, '/api/free-world/prepare', {'lease': 'wrong'})
        prepared = self.req('/api/free-world/prepare', {'lease': hall['lease']})
        self.assertIn('terrain', prepared)
        self.assertNotIn('lease', prepared)
        self.assertEqual(self.lobby.players[self.player], before)
        self.assertNotIn(self.player, self.world.players)
        # Preparing from the room end of the hall must not bypass the real door.
        self.assert_status(400, '/api/free-world', {'action': 'enter', 'lease': hall['lease']})
        self.req('/api/lobby', {'action': 'update', 'lease': hall['lease'],
            'position': hall['position'], 'yaw': hall['yaw']})
        self.lobby.players[self.player]['seen'] -= LEASE + 1
        expired = copy.deepcopy(self.lobby.players[self.player])
        self.assert_status(409, '/api/free-world/prepare', {'lease': hall['lease']})
        self.assertEqual(self.lobby.players[self.player], expired, 'Preparation must not renew or prune presence')

    def test_preparation_does_not_prune_other_players_or_sleep_votes(self):
        now = self.world.clock()
        stale = {'seen': now - server.FREE_LAYOUT['leaseSeconds'] - 1, 'sleeping': True}
        self.world.day.rooms['expired-other-room'] = stale.copy()
        self.world.day.ready_since = now - 2
        self.lobby.players['expired-other-hall'] = {'seen': self.lobby.clock() - LEASE - 1}
        before_rooms = copy.deepcopy(self.world.day.rooms)
        before_hall = copy.deepcopy(self.lobby.players)
        self.req('/api/free-world/prepare', {})
        self.assertEqual(self.world.day.rooms, before_rooms)
        self.assertEqual(self.world.day.ready_since, now - 2)
        self.assertEqual(self.lobby.players, before_hall)

    def test_prepared_asset_header_can_only_read_live_public_assets(self):
        model_id, texture_id, unused_id = 'a' * 32, 'b' * 32, 'c' * 32
        model_data, texture_data = b'public model fixture', b'public texture fixture'
        self.world.models[model_id] = {'owner': 'other-player', 'name': 'Public', 'bytes': len(model_data)}
        self.world.models[unused_id] = {'owner': 'other-player', 'name': 'Private', 'bytes': len(model_data)}
        with sqlite3.connect(self.world.path) as db:
            db.executemany('INSERT INTO shared_models VALUES(?,?,?,?,?)', [
                (identifier, 'other-player', 'Fixture', len(model_data), model_data)
                for identifier in (model_id, unused_id)])
            db.execute('INSERT INTO textures VALUES(?,?,?,?)', (texture_id, 'other-player', 'Fixture', texture_data))
        self.world.blocks[1] = {'model': model_id, 'texture': texture_id, 'hp': 100}
        hall = self.req('/api/lobby', {'action': 'enter'})
        prepare_headers = {'X-SecondLive-World-Prepare-Lease': hall['lease']}
        for kind, identifier, expected in [('model', model_id, model_data), ('texture', texture_id, texture_data)]:
            path = f'/api/free-world/{kind}/{identifier}'
            body, headers = self.req(path, headers=prepare_headers, raw=True)
            self.assertEqual(body, expected)
            self.assertEqual(headers['Cache-Control'], 'no-store')
            self.assert_status(409, path, headers={'X-SecondLive-World-Prepare-Lease': 'wrong'})
            self.assert_status(409, path, headers={'X-SecondLive-World-Prepare-Lease': 'ungültig'})
            self.assert_status(401, path, headers={**prepare_headers, 'Cookie': ''})
        self.assert_status(404, '/api/free-world/model/' + unused_id, headers=prepare_headers)
        self.assert_status(404, '/api/room-models/' + model_id, headers=prepare_headers)
        self.world.blocks[1]['hp'] = 0
        self.assert_status(404, '/api/free-world/model/' + model_id, headers=prepare_headers)
        self.world.blocks[1]['hp'] = 100
        self.req('/api/lobby', {'action': 'leave', 'lease': hall['lease']})
        self.assert_status(409, '/api/free-world/model/' + model_id, headers=prepare_headers)


class PublicAssetCacheHTTPTest(unittest.TestCase):
    def test_lossless_build_transport_encoding_revalidation_and_stale_sidecar(self):
        from scripts.compress_public_assets import prepare
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            web = root / 'web'
            folder = web / 'assets' / 'polyhaven' / 'service-models'
            folder.mkdir(parents=True)
            source = folder / 'workshop-png.glb'
            original = b'full resolution original vertices, normals and textures' * 32768
            source.write_bytes(original)
            digest = hashlib.sha256(original).hexdigest()
            before, after = prepare(web)
            self.assertEqual(before, len(original))
            self.assertLess(after, before // 10)
            sidecar = web / '.asset-wire' / (digest + '.gz')
            self.assertEqual(gzip.decompress(sidecar.read_bytes()), original)
            self.assertEqual(prepare(web), (before, after), 'a repeated build reuses verified bytes')
            with patch.object(server, 'WEB', web):
                srv = server.create_server(port=0, data_dir=root / 'data')
                thread = threading.Thread(target=srv.serve_forever, daemon=True)
                thread.start()
                base = f'http://127.0.0.1:{srv.server_port}'
                url = base + '/assets/polyhaven/service-models/workshop-png.glb?v=' + digest[:12]
                def fetch(headers=None, target=url):
                    return urllib.request.urlopen(urllib.request.Request(target, headers=headers or {}))
                try:
                    with fetch({'Accept-Encoding': 'gzip, br'}) as encoded:
                        wire = encoded.read()
                        gzip_tag = encoded.headers['ETag']
                        self.assertEqual(encoded.headers['Content-Encoding'], 'gzip')
                        self.assertEqual(encoded.headers['Vary'], 'Accept-Encoding')
                        self.assertEqual(int(encoded.headers['Content-Length']), len(wire))
                        self.assertEqual(int(encoded.headers['X-SecondLive-Decoded-Length']), len(original))
                        self.assertEqual(gzip.decompress(wire), original)
                        self.assertEqual(gzip_tag, '"' + hashlib.sha256(wire).hexdigest() + '"')
                        self.assertIn('immutable', encoded.headers['Cache-Control'])
                    for accept in ('identity', 'gzip;q=0, *;q=1'):
                        with fetch({'Accept-Encoding': accept, 'If-None-Match': gzip_tag}) as raw:
                            self.assertIsNone(raw.headers.get('Content-Encoding'))
                            self.assertEqual(raw.headers['Vary'], 'Accept-Encoding')
                            self.assertEqual(raw.headers['ETag'], '"' + digest + '"')
                            self.assertEqual(raw.read(), original)
                    with self.assertRaises(urllib.error.HTTPError) as caught:
                        fetch({'Accept-Encoding': 'gzip', 'If-None-Match': gzip_tag})
                    self.assertEqual(caught.exception.code, 304)
                    self.assertEqual(caught.exception.headers['Vary'], 'Accept-Encoding')
                    self.assertEqual(caught.exception.headers['ETag'], gzip_tag)
                    with self.assertRaises(urllib.error.HTTPError) as private:
                        fetch(target=base + '/.asset-wire/' + sidecar.name)
                    self.assertEqual(private.exception.code, 404)
                    source.write_bytes(original + b'new model version')
                    with fetch({'Accept-Encoding': 'gzip', 'If-None-Match': gzip_tag}) as replaced:
                        self.assertIsNone(replaced.headers.get('Content-Encoding'))
                        self.assertNotIn('immutable', replaced.headers['Cache-Control'])
                        self.assertEqual(replaced.read(), source.read_bytes())
                    prepare(web)
                    self.assertFalse(sidecar.exists(), 'old sidecar must not survive the build')
                    with fetch({'Accept-Encoding': 'gzip'}, url.split('?')[0]) as newer:
                        self.assertEqual(gzip.decompress(newer.read()), source.read_bytes())
                        self.assertNotIn('immutable', newer.headers['Cache-Control'])
                finally:
                    srv.shutdown()
                    srv.server_close()
                    thread.join()

    def test_revalidation_is_byte_exact_and_never_redirects_outside_public_assets(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            web = root / 'web'
            assets = web / 'assets' / 'polyhaven' / 'service-models'
            assets.mkdir(parents=True)
            source = assets / 'workshop-png.glb'
            source.write_bytes(b'original full-resolution model bytes')
            (assets / 'manifest.json').write_text('{}')
            brand = web / 'assets' / 'brand'
            brand.mkdir()
            logo = b'approved brand fixture'
            logo_name = 'logo-' + hashlib.sha256(logo).hexdigest()[:12] + '.webp'
            (brand / logo_name).write_bytes(logo)
            with patch.object(server, 'WEB', web):
                srv = server.create_server(port=0, data_dir=root / 'data')
                thread = threading.Thread(target=srv.serve_forever, daemon=True)
                thread.start()
                base = f'http://127.0.0.1:{srv.server_port}'
                url = base + '/assets/polyhaven/service-models/workshop-png.glb?v=source-hash'
                try:
                    with urllib.request.urlopen(url) as first:
                        self.assertEqual(first.read(), source.read_bytes())
                        etag = first.headers['ETag']
                        cache = first.headers['Cache-Control']
                        self.assertEqual(etag, '"' + hashlib.sha256(source.read_bytes()).hexdigest() + '"')
                    request = urllib.request.Request(url, headers={'If-None-Match': '"another", W/' + etag})
                    with self.assertRaises(urllib.error.HTTPError) as caught:
                        urllib.request.urlopen(request)
                    self.assertEqual(caught.exception.code, 304)
                    self.assertEqual(caught.exception.read(), b'')
                    self.assertEqual(caught.exception.headers['ETag'], etag)
                    self.assertEqual(caught.exception.headers['Cache-Control'], cache)
                    source.write_bytes(b'new model version with different bytes')
                    with urllib.request.urlopen(request) as changed:
                        self.assertEqual(changed.status, 200)
                        self.assertEqual(changed.read(), source.read_bytes())
                        self.assertNotEqual(changed.headers['ETag'], etag)
                    source.write_bytes(b'original fixture data' * 16384)
                    with urllib.request.urlopen(url) as normal:
                        normal_body, normal_etag = normal.read(), normal.headers['ETag']
                    warm_request = urllib.request.Request(url, headers={'X-SecondLive-Preload': 'background'})
                    # No pacing sleeps for either type of transfer. Wrap only
                    # the server module's clock; do not time CI wall clock.
                    with patch.object(server, 'time', Mock(wraps=server.time)) as clock:
                        with urllib.request.urlopen(warm_request) as warm:
                            self.assertEqual(warm.read(), normal_body)
                            self.assertEqual(warm.headers['ETag'], normal_etag)
                            self.assertEqual(warm.headers['Cache-Control'], cache)
                        clock.sleep.assert_not_called()
                    with urllib.request.urlopen(base + '/assets/polyhaven/service-models/manifest.json') as manifest:
                        self.assertEqual(manifest.headers['Cache-Control'], 'no-store')
                    with urllib.request.urlopen(base + '/assets/brand/' + logo_name) as image:
                        self.assertEqual(image.read(), logo)
                        self.assertEqual(image.headers.get_content_type(), 'image/webp')
                        self.assertIn('immutable', image.headers['Cache-Control'])
                    for suffix in ('../polyhaven/service-models/workshop-png.glb', '%2e%2e/manifest.json', 'logo.html'):
                        with self.assertRaises(urllib.error.HTTPError) as invalid:
                            urllib.request.urlopen(base + '/assets/brand/' + suffix)
                        self.assertEqual(invalid.exception.code, 404)
                finally:
                    srv.shutdown()
                    srv.server_close()
                    thread.join()


if __name__ == '__main__':
    unittest.main()
