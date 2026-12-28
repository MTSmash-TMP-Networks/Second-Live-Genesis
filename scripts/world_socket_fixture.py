"""Tiny real-host fixture for the browser world socket regression.

Only test setup/fault injection lives here; authentication, HTTP/WS parsing,
world requests, compression and delta encoding are the production code paths.
"""
import copy
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
import time
import traceback
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


TOKEN = 'world-socket-browser-fixture-key'
SPARSE = frozenset(('terrain', 'terrainVisual', 'groundBlasts', 'sceneCollision', 'streetObjects',
    'serviceStation', 'hospital', 'impacts', 'scenery', 'villageRoads', 'blocks'))


def main():
    with tempfile.TemporaryDirectory(prefix='second-live-socket-') as directory:
        srv = server.create_server(port=0, data_dir=directory, token=TOKEN,
            guest_game=False, world_capture=True)
        handler = srv.RequestHandlerClass
        handler.log_message = lambda *_args: None  # Keep stdout reserved for fixture IPC.
        world = handler.free_world_simulation
        base = f'http://127.0.0.1:{srv.server_port}'
        cookie = ''
        local = threading.local()
        guard = threading.RLock()
        records = {'http': 0, 'requests': [], 'frames': [], 'dropped': 0}
        expected = {}
        fault = {'action': None, 'observe_delay': 0., 'plain_worker': False}
        walk_peer = None
        realtime = world.clock
        large_sparse = None
        original_get, original_post, original_request = handler.do_GET, handler.do_POST, world.request
        original_send, original_send_json = server.WorldSocket.send, server.WorldSocket.send_json
        original_encode = server.WorldSyncChannel.encode

        def fixture_get(self):
            if self.path == '/socket-fixture.html':
                # Navigate a real network document, retaining the production
                # headers/CSP and end_headers path without loading a renderer.
                self.send_data(200, b'<!doctype html><title>World socket browser regression</title>',
                               content_type='text/html; charset=utf-8')
                return
            if self.path == '/free-world-worker.js' and fault['plain_worker']:
                # Exercise a browser without decompression support while
                # retaining the real worker response's network provenance.
                prefix = b"Object.defineProperty(globalThis,'DecompressionStream',{value:undefined,configurable:true});\n"
                self.send_data(200, prefix + (server.WEB / 'free-world-worker.js').read_bytes(),
                               content_type='text/javascript; charset=utf-8')
                return
            return original_get(self)

        def counted_post(self):
            local.source = 'http'
            if self.path == '/api/free-world':
                with guard:records['http'] += 1
            try:return original_post(self)
            finally:local.source = None

        def remember(value):
            with guard:
                # Preserve only the renderer's documented sparse components.
                retained = {k: v for k, v in expected.items() if k in SPARSE}
                expected.clear();expected.update(retained);expected.update(copy.deepcopy(value))

        def counted_encode(self, value, *args, **kwargs):
            # Capture the authoritative input, including interest policy,
            # before either production delta algorithm touches it.
            # The later large-geometry case compares its samples directly;
            # duplicating that whole graph here would add fixture-only work.
            if large_sparse is None:remember(value)
            return original_encode(self, value, *args, **kwargs)

        def counted_request(player, data):
            local.action = data.get('action')
            record = {'action': local.action, 'source': getattr(local, 'source', None) or 'ws'}
            with guard:records['requests'].append(record)
            with world.lock:
                value = original_request(player, data)
                if local.action == 'walk_sync':
                    with guard:record.update(corrected=value.get('corrected', False),
                                             reason=value.get('correctionReason'))
                if large_sparse and 'revision' in value and 'position' in value:
                    # Transport-only fixture: retain the real host, lease,
                    # sparse revision policy and delta encoder. These exact
                    # geometry-shaped fields exercise a native-size baseline.
                    for key,geometry in large_sparse.items():
                        if key in value:value[key]=geometry
                if getattr(local, 'source', None) == 'http' and 'revision' in value and 'position' in value:remember(value)
                return value

        def counted_send(self, payload, opcode=1):
            # A browser can receive a reply before this thread runs again.
            # Make stats wait for its record instead of racing that delivery.
            with guard:
                result = original_send(self, payload, opcode)
                if opcode in (1, 2):
                    value = getattr(local, 'reply', {}).get('result', {})
                    kind = 'full' if 'full' in value else 'delta' if 'delta' in value else 'control' if 'driveAck' in value else 'ready'
                    # All bounded frames are < 2**32 bytes, so gzip ISIZE is exact.
                    # The actual browser verifies decompression and JSON contents;
                    # stats must not parse a second 28 MB graph on the host thread.
                    plain_bytes = int.from_bytes(payload[-4:], 'little') if opcode == 2 else len(payload)
                    records['frames'].append({'opcode': opcode, 'bytes': len(payload),
                        'plainBytes': plain_bytes, 'kind': kind, 'action': getattr(local, 'action', None)})
                return result

        def lossy_send_json(self, value, compress=False):
            # A slow snapshot occupies the ordered socket while the next
            # already-sampled walking position waits behind it. The server
            # must preserve unused movement time when that sample arrives.
            if fault['observe_delay'] and getattr(local, 'action', None) == 'observe' and value.get('ok') is True:
                time.sleep(fault['observe_delay'])
            with guard:
                drop = value.get('ok') is True and fault['action'] == getattr(local, 'action', None) and fault['action'] is not None
                if drop:fault['action'] = None;records['dropped'] += 1
            if drop:
                # The actual mutation already committed; lose only its reply.
                self.connection.shutdown(socket.SHUT_RDWR)
                raise BrokenPipeError('Fixture dropped a committed mutation reply')
            local.reply = value
            try:return original_send_json(self, value, compress)
            finally:local.reply = None

        handler.do_GET, handler.do_POST = fixture_get, counted_post
        world.request = counted_request
        server.WorldSocket.send, server.WorldSocket.send_json = counted_send, lossy_send_json
        server.WorldSyncChannel.encode = counted_encode
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        try:
            def http(path, data=None):
                nonlocal cookie
                request = urllib.request.Request(base + path,
                    data=None if data is None else json.dumps(data).encode(),
                    headers={'Content-Type': 'application/json', 'Cookie': cookie, 'X-SecondLive-Token': TOKEN})
                with urllib.request.urlopen(request, timeout=10) as response:
                    if response.headers.get('Set-Cookie'):cookie = response.headers['Set-Cookie'].split(';', 1)[0]
                    return json.loads(response.read())

            profile = http('/api/account', {'action': 'register', 'nickname': 'Socket Fixture',
                'email': 'socket-fixture@example.invalid', 'password': 'Socket-fixture-password-123'})
            http('/api/game')
            player = next(iter(world.day.rooms))
            entered = world.enter(player, profile)
            position = entered['position'][:]
            emit({'ready': True, 'url': base, 'cookie': cookie, 'token': TOKEN,
                'lease': entered['lease'], 'position': position, 'life': entered['life']})
            for line in sys.stdin:
                command = json.loads(line)
                try:
                    op = command['op']
                    if op == 'stop':
                        emit({'id': command['id'], 'ok': True, 'result': {}});break
                    elif op == 'stats':
                        with guard:value = copy.deepcopy(records)
                        value['shots'] = world.shot_sequence
                    elif op == 'expected':
                        with guard:value = copy.deepcopy(expected)
                    elif op == 'drop':
                        with guard:fault['action'] = command['action']
                        value = {'armed': command['action']}
                    elif op == 'delay_observe':
                        delay = float(command.get('seconds', 0))
                        assert 0 <= delay <= .5, 'Bounded snapshot delay required'
                        fault['observe_delay'] = delay
                        value = {'seconds': delay}
                    elif op == 'plain_worker':
                        fault['plain_worker'] = bool(command.get('enabled'))
                        value = {'enabled': fault['plain_worker']}
                    elif op == 'walk_peer':
                        saved_cookie = cookie
                        cookie = ''
                        peer_profile = http('/api/account', {'action': 'register', 'nickname': 'Walking Peer',
                            'email': 'walking-peer@example.invalid', 'password': 'Walking-peer-password-123'})
                        http('/api/game')
                        walk_peer = next(key for key in world.day.rooms if key != player)
                        peer_entered = world.enter(walk_peer, peer_profile)
                        value = {'cookie': cookie, 'lease': peer_entered['lease'],
                                 'position': peer_entered['position'], 'life': peer_entered['life']}
                        cookie = saved_cookie
                    elif op == 'impact_pair':
                        # The earlier drive uses z=120. Stage two walkers in an
                        # open area, then let normal client requests do all hits.
                        with world.lock:
                            for key,x in ((player,31.5),(walk_peer,38.)):
                                row = world.players[key]
                                row.update(position=[x,0.,66.],yaw=0.,move_at=world.clock(),
                                           hp=100,shield=0.,stance='walk',weapon=None)
                            value = {'slot':world.players[walk_peer]['slot']}
                    elif op == 'hover':
                        with world.lock:
                            c = world.airfield.fleet['helicopter']
                            row = world.players[player]
                            row.update(position=c['position'][:], move_at=world.clock())
                            row['position'][2] += 2.
                            world.airfield.board(world,row,'helicopter',world.clock())
                            c.update(position=[12.,6.,-117.],grounded=False,power=1.)
                            row['position'] = c['position'][:]
                            value = {'slot':row['slot']}
                    elif op == 'swim_pair':
                        with world.lock:
                            for key,x in ((player,201.),(walk_peer,203.)):
                                row=world.players[key]
                                row.update(position=[x,world.swim_floor(x,0.),0.],move_at=fire_now)
                            value={}
                    elif op == 'custody_pair':
                        # Stage a roadside arrest on the approach to the
                        # station. Only the server can change any seat or lock.
                        with world.lock:
                            law=world.law
                            x,_,z=world.police_station['origin']
                            row=world.players[player]
                            if command.get('begin'):
                                law.forget(row,fire_now)
                                patrol=law.available()[0]
                                # The repair truck can still be on the central approach
                                # after the crater test. Start off its route, with a
                                # full drive across the forecourt to the drop-off.
                                patrol.update(position=[x+24.,.085,z+8.],speed=0.,yaw=1.5708)
                                row.update(position=[x+25.35,0.,z+10.4],move_at=fire_now)
                                world.players[walk_peer].update(position=[x+15.,.06,z-2.],move_at=fire_now)
                                assert not world.traffic.occupied(world,patrol,patrol['position'],patrol['yaw'],world.collision_solids())
                                law.report(row,'Körperverletzung',fire_now)
                                law.assign(law.cases[id(row)],patrol,row)
                            # Let slower hosts advance this scenario in short
                            # batches without extending any socket deadlines.
                            for _ in range(65):
                                for r in world.players.values():r['seen']=fire_now
                                state=law.public(row,fire_now) or {}
                                if state.get('stage',state.get('phase'))==command['stage']:break
                                fire_now+=.05
                                world.tick_village(fire_now)
                            value=law.public(row,fire_now) or {}
                    elif op == 'walk_peer_stop':
                        world.clock = realtime
                        if walk_peer:world.disconnect(walk_peer)
                        walk_peer = None
                        value = {}
                    elif op == 'fire_walk':
                        # Reuse the actual fire from the two-client rocket hit.
                        # Step only the request clock so a slow browser cannot
                        # advance a damage interval between the two snapshots.
                        with world.lock:
                            assert not world._simulation_active
                            fire, = world.blast_fire_snapshot(world.clock())
                            fire_now = world.clock() + max(0., 1. - fire['age'])
                            world.clock = lambda: fire_now
                            x, _, z = fire['point']
                            path = [[x+i*.2,world.terrain.height(x+i*.2,z),z] for i in range(12,-1,-1)]
                            world.players[walk_peer].update(position=path[0],move_at=fire_now-.7,shield=0.)
                            value = path
                    elif op == 'fire_step':
                        with world.lock:
                            fire_now += command['seconds']
                            value = {}
                    elif op == 'sofa_pair':
                        # Stage only the walkable approaches. The real socket
                        # actions must allocate seats and change the TV state.
                        from free_world import chair_pose
                        with world.lock:
                            props=world.village.structure.by_building['building-0-0']
                            sofa=next(p for p in props if p.get('type')=='sofa')
                            tv=next(p for p in props if p.get('type')=='media')
                            b,s=tv['bounds']
                            for slot,key in enumerate((player,walk_peer)):
                                x,y,z=chair_pose(sofa,slot)['position']
                                # The original house and the source-only kit
                                # have different gaps beside the coffee table.
                                forward=sofa['side']*(-1 if sofa.get('flip') else 1)
                                start=next(p for dx,dz in ((.60,.60),(.70,0.)) if not
                                           world.blocked(p:=[x+forward*dx,y,z+(2*slot-1)*dz]))
                                world.players[key].update(position=start,yaw=0.,move_at=world.clock())
                            value={'sofa':sofa['id'],'tv':tv['id'],
                                   'screen':[b[0]+s[0]/2,b[1]+s[1]*.74,b[2]+s[2]/2]}
                    elif op == 'resident_sofa':
                        # Keep the existing browser clients. Move one actor to
                        # the exit just vacated by player 0, then use the real
                        # resident arrival code, shared reservation and screen.
                        from house_routines import Resident
                        with world.lock:
                            village=world.village
                            actor=next(n for n in village.npcs if n['slot']==-100)
                            approach=world.players[player]['position'][:]
                            world.players[player]['position']=position[:]
                            actor['position']=approach
                            trip=Resident(world,actor,village.structure.rows[sofa['building']],
                                          {sofa['id']:[approach]},0)
                            trip.destination=sofa['id']
                            trip.job=('evening',0)
                            trip.arrive(actor,world.clock())
                            assert actor['activity']=='watchingTV'
                            value={'slot':actor['slot']}
                    elif op == 'resident_leave':
                        with world.lock:
                            trip.interrupt(actor,world.clock())
                            value={}
                    elif op == 'road_impact':
                        with world.lock:
                            world.blast_ground([0.,world.terrain.height(0.,106.),106.])
                            site=next(j for j in world.crater_jobs() if j['z']==106.)
                            value={'id':site['id'],'height':world.terrain.height(0.,106.)}
                    elif op == 'road_repair':
                        # Advance only the repair deadline. The live clients
                        # retain their leases and keep their original baseline.
                        from unittest.mock import patch
                        with world.lock:
                            site=next(j for j in world.crater_jobs() if j['id']==command['site'])
                            with patch.object(world,'clock',return_value=site['ready']+1.):
                                assert world.repair_crater(site['id'])
                            value={'height':world.terrain.height(0.,106.)}
                    elif op == 'drive':
                        with world.lock:
                            row = world.players[player]
                            car = next(c for c in world.traffic.cars.values() if not c.get('owner') and not c.get('repairCrew') and not c.get('constructionMachine'))
                            now = world.clock()
                            car.update(owner=player, ownerLife=row['life'], seatSlot=row['slot'], npc=False,
                                speed=0., input=[0., 0.], inputAt=now, parked=False, abandoned=None)
                            if command.get('safe'):
                                from vehicle_handling import reset_motion
                                reset_motion(car)
                                car.update(position=[0.,world.terrain.height(0.,120.)+.085,120.],yaw=0.,
                                           handbrake=False)
                            row.update(vehicle=car['id'], vehicleRole='driver', position=car['position'][:],
                                yaw=car['yaw'], weapon=None, move_at=now)
                            value = {'id': car['id'], 'position': row['position'], 'yaw': row['yaw']}
                    elif op == 'simulation':
                        if command.get('enabled'):world.start_simulation()
                        else:world.stop_simulation()
                        value = {'active':world._simulation_active}
                    elif op == 'walk':
                        with world.lock:
                            row = world.players[player]
                            world.traffic.release(player, row, world.clock())
                            row.update(position=position[:], yaw=0., weapon='pistol', move_at=world.clock())
                            value = {'position': row['position'], 'yaw': row['yaw']}
                    elif op == 'damage':
                        with world.lock:
                            hospital = world.medical.station
                            assert hospital, 'Source-only hospital fixture must exist'
                            part = next(p for p in hospital['parts'] if p.get('solid') and p.get('hp', 100) == 100)
                            world.service_damage.hit_part(world.medical, part, 25, world.clock())
                            lamp = next(iter(world.street_furniture))
                            world.damage_street_furniture(lamp, 25)
                            # An ordinary persisted-build-shaped row, away from
                            # actors. Real scene/snapshot generation sees it.
                            block = {'id': 900001, 'owner': player, 'ownerSlot': profile['slot'], 'cell': [220, 0, 220],
                                'dims': [1, 1, 1], 'texture': None, 'hp': 100, 'model': None, 'pose': None, 'version': 0}
                            world.blocks[block['id']] = block
                            world.revision += 1
                            value = {'hospital': part['id'], 'lamp': lamp, 'block': block['id'], 'revision': world.revision}
                    elif op == 'large_snapshot':
                        fixture_path=os.environ.get('SECOND_LIVE_LARGE_WORLD_FIXTURE')
                        if fixture_path:
                            saved=json.loads(Path(fixture_path).read_text())
                            snapshot=saved.get('result',saved)
                            snapshot=snapshot.get('full',snapshot)
                            large_sparse={key:snapshot[key] for key in ('hospital','sceneCollision')}
                        else:
                            part={'kind':'hospital-part','hp':100,'solid':True,
                                  'bounds':[[.125,.25,-.375],[.4,2.4,.15]],
                                  'pieces':[{'bounds':[[.125,.25,-.375],[.4,.6,.15]]} for _ in range(8)]}
                            parts=[{**part,'id':f'hospital-native-{i}'} for i in range(12000)]
                            large_sparse={'hospital':{**world.medical.station,'parts':parts},
                                          'sceneCollision':{**world.scene_packet(),'buildings':parts}}
                        with world.lock:world.revision+=1
                        groups={'hospital':large_sparse['hospital']['parts'],
                                'collision':large_sparse['sceneCollision']['buildings']}
                        value={key:{'count':len(rows),'samples':[rows[i] for i in (0,len(rows)//2,len(rows)-1)]}
                               for key,rows in groups.items()}
                    else:raise ValueError('Unknown fixture command')
                    emit({'id': command['id'], 'ok': True, 'result': value})
                except Exception as error:
                    traceback.print_exc(file=sys.stderr)
                    emit({'id': command.get('id'), 'ok': False, 'error': str(error)})
        finally:
            srv.shutdown();srv.server_close();thread.join(timeout=3)
            server.WorldSocket.send, server.WorldSocket.send_json = original_send, original_send_json
            server.WorldSyncChannel.encode = original_encode


def emit(value):
    print(json.dumps(value, separators=(',', ':'), allow_nan=False), file=sys.__stdout__, flush=True)


if __name__ == '__main__':
    # Performance diagnostics from the real host must not enter the JSON pipe.
    with redirect_stdout(sys.stderr):
        main()
