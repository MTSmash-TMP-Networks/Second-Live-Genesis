"""Lossless delta transport, lease-local baselines and actual JS interoperability."""
import copy
import json
from pathlib import Path
import random
import shutil
import subprocess
import unittest
from unittest.mock import patch

import world_sync
from world_sync import SPARSE_FIELDS, WorldInterest, WorldSyncChannel


ROOT = Path(__file__).resolve().parents[1]


def wire(value):
    return json.loads(json.dumps(value, allow_nan=False))


class WorldInterestTest(unittest.TestCase):
    def scene(self):
        return {'slot': 1, 'position': [0, 0, 0], 'vehicle': 'own',
                'npcs': [{'slot': -1, 'position': [40, 0, 0], 'yaw': 0, 'hp': 100},
                         {'slot': -2, 'position': [300, 0, 0], 'yaw': 0, 'hp': 100,
                          'motionTime': 1., 'serverTime': 1., 'motionTrail': [[1., 300, 0, 0, 0, 1]]}],
                'peers': [{'slot': 2, 'position': [300, 0, 10], 'yaw': 0, 'hp': 100}],
                'vehicles': [{'id': 'far', 'position': [300, 0, 0], 'yaw': 0, 'rpm': 1200, 'hp': 100},
                             {'id': 'own', 'position': [300, 0, 10], 'yaw': 0},
                             {'id': 'riding', 'position': [300, 0, 20], 'yaw': 0, 'passengerSlot': 1},
                             {'id': 'car-12', 'position': [300, 0, 30], 'yaw': 0, 'maintenanceService': True}],
                'towTruck': {'position': [300, 0, 40]}, 'ambulance': {'position': [300, 0, 50]},
                'maintenance': {'progress': 0.1}, 'corpses': [{'slot': -3, 'position': [300, 0, 60]}]}

    def test_only_distant_cosmetic_poses_wait_and_near_own_services_are_current(self):
        interest, first = WorldInterest(), self.scene()
        self.assertIs(interest.filter(first, 10.), first)
        current = copy.deepcopy(first)
        for group in ('npcs', 'peers', 'vehicles', 'corpses'):
            for row in current[group]:
                row['position'][2] += 3
                row['yaw'] = .5
        current['npcs'][1]['motionTrail'][0][1] = 303
        current['vehicles'][0]['rpm'] = 2500
        current['vehicles'][0]['indicator'] = 'left'
        current['towTruck']['position'][2] += 3
        current['ambulance']['position'][2] += 3
        current['maintenance']['progress'] = .2
        filtered = interest.filter(current, 10.1)
        self.assertEqual(filtered['npcs'][0], current['npcs'][0])
        self.assertEqual(filtered['npcs'][1]['position'], first['npcs'][1]['position'])
        self.assertEqual(filtered['npcs'][1]['motionTrail'], first['npcs'][1]['motionTrail'])
        self.assertEqual(filtered['peers'][0]['position'], current['peers'][0]['position'])
        self.assertEqual(filtered['vehicles'][0]['rpm'], 1200)
        self.assertEqual(filtered['vehicles'][0]['indicator'], 'left', 'non-pose fields always remain current')
        self.assertEqual(filtered['vehicles'][1:], current['vehicles'][1:])
        for field in ('towTruck', 'ambulance', 'maintenance', 'corpses'):
            self.assertIs(filtered[field], current[field])
        self.assertEqual(current['npcs'][1]['position'][2], 3, 'filter must not mutate simulation snapshot')
        self.assertEqual(interest.stats, {'near': 5, 'far': 2, 'held': 2})
        self.assertEqual(interest.filter(current, 11.)['npcs'][1], current['npcs'][1])

    def test_distant_car_flight_and_landing_follow_each_snapshot(self):
        interest, scene = WorldInterest(), self.scene()
        interest.filter(scene, 10.)
        for i, height in enumerate((.5, 1.7, 2., 1., .085), 1):
            car = scene['vehicles'][0]
            car.update(position=[300-i, height, 0], airborne=i<5)
            self.assertEqual(interest.filter(scene, 10.+i*.1)['vehicles'][0], car)
        car['position'] = [294, .085, 0]
        self.assertEqual(interest.filter(scene, 10.6)['vehicles'][0]['position'][0], 295)

    def test_important_changes_refresh_pose_without_waiting(self):
        for change in ({'hp': 50}, {'life': 2}, {'hitSeq': 4}, {'activity': 'repair'}, {'motionReset': 1}):
            with self.subTest(change=change):
                interest, first = WorldInterest(), self.scene()
                interest.filter(first, 10.)
                current = copy.deepcopy(first)
                current['npcs'][1]['position'][2] = 8
                current['npcs'][1].update(change)
                self.assertEqual(interest.filter(current, 10.1)['npcs'][1], current['npcs'][1])
        for change in ({'impactSeq': 1}, {'spawnSeq': 2}, {'driverSlot': 4}, {'towed': True}, {'explosionSeq': 1}):
            with self.subTest(change=change):
                interest, first = WorldInterest(), self.scene()
                interest.filter(first, 10.)
                current = copy.deepcopy(first)
                current['vehicles'][0]['position'][2] = 8
                current['vehicles'][0].update(change)
                self.assertEqual(interest.filter(current, 10.1)['vehicles'][0], current['vehicles'][0])

    def test_hospital_and_repair_staff_remain_current_at_any_distance(self):
        for role in ({'maintenanceRole': 'mechanic'}, {'hospitalRole': 'nurse'},
                     {'medicalState': 'walking'}, {'staffRole': 'paramedic'}, {'activity': 'repair'}):
            with self.subTest(role=role):
                interest = WorldInterest()
                row = {'slot': -620, 'position': [300, 0, 0], 'yaw': 0, **role}
                interest.filter({'position': [0, 0, 0], 'npcs': [row]}, 10.)
                row['position'][2] = 3
                self.assertEqual(interest.filter({'position': [0, 0, 0], 'npcs': [row]}, 10.1)['npcs'][0]['position'][2], 3)
                self.assertEqual(interest.stats['held'], 0)

    def test_real_position_drives_immediate_reentry_hysteresis_and_scope_range(self):
        interest = WorldInterest()
        def frame(x, now, scoped=False):
            source = {'position': [0, 0, 0], 'npcs': [{'slot': -1, 'position': [x, 0, 0], 'hp': 100}]}
            return interest.filter(source, now, scoped)['npcs'][0]['position'][0]
        self.assertEqual(frame(300, 10.), 300)
        self.assertEqual(frame(200, 10.1), 300)
        self.assertEqual(frame(179, 10.2), 179, 'entering near range uses actual current pose immediately')
        self.assertEqual(frame(210, 10.3), 210, 'near actor retains high-rate updates through hysteresis band')
        self.assertEqual(frame(221, 10.4), 221)
        self.assertEqual(frame(222, 10.5), 221)
        self.assertEqual(frame(300, 10.6, True), 300, 'scoped visible actors must not be coalesced')
        self.assertEqual(frame(380, 10.7, True), 380)
        self.assertEqual(frame(391, 10.8, True), 391)
        self.assertEqual(frame(392, 10.9, True), 391)

    def test_roster_removals_reappearing_ids_and_clock_reset_are_bounded(self):
        interest, first = WorldInterest(), self.scene()
        interest.filter(first, 10.)
        self.assertEqual(interest.tracked, 7)
        interest.filter({'position': [0, 0, 0], 'npcs': []}, 10.1)
        self.assertEqual(interest.tracked, 0)
        first['npcs'][1]['position'][2] = 9
        self.assertEqual(interest.filter(first, 10.2)['npcs'][1]['position'][2], 9)
        first['npcs'][1]['position'][2] = 15
        self.assertEqual(interest.filter(first, 9.)['npcs'][1]['position'][2], 15)
        interest.reset()
        self.assertEqual(interest.tracked, 0)


class WorldSyncTest(unittest.TestCase):
    def test_live_capture_reuses_only_exact_detached_nested_values(self):
        cache = world_sync.WorldSnapshotCache()
        live = {'vehicles': [{'id': 'car-1', 'position': [1, 2, 3],
                              'avatar': {'hair': 'black'}, 'damage': {1: True}}],
                'npcs': [{'slot': -1, 'position': [0, 0, 0], 'avatar': {'hair': 'brown'}}]}
        first = cache.capture(live)
        self.assertEqual(first, wire(live))
        live['vehicles'][0]['position'][0] = 9
        live['vehicles'][0]['damage'][1] = 1
        second = cache.capture(live)
        self.assertEqual(second, wire(live))
        self.assertIs(second['vehicles'][0]['avatar'], first['vehicles'][0]['avatar'])
        self.assertIs(second['npcs'][0]['position'], first['npcs'][0]['position'])
        self.assertEqual(first['vehicles'][0]['position'], [1, 2, 3])
        self.assertIs(first['vehicles'][0]['damage']['1'], True)
        self.assertIs(type(second['vehicles'][0]['damage']['1']), int)
        live['vehicles'] = []
        self.assertEqual(cache.capture(live)['vehicles'], [])
        self.assertEqual(cache.live_rows['vehicles'], {})

    def test_unchanged_reemitted_sparse_geometry_reuses_the_detached_baseline(self):
        channel = WorldSyncChannel()
        hospital = {'parts': [{'id': 'wall', 'hp': 100, 'bounds': [[0, 0, 0], [1, 2, .2]],
                               'pieces': [{'bounds': [[0, 0, 0], [1, 2, .2]]}]}]}
        first = channel.encode({'revision': 1, 'hospital': hospital})
        with patch('world_sync._object_delta', wraps=world_sync._object_delta) as compare:
            result = channel.encode({'revision': 2, 'hospital': copy.deepcopy(hospital)}, ack=1)
        self.assertEqual(result['delta'], {'set': {'revision': 2}})
        self.assertEqual(compare.call_count, 1, 'unrelated revision must not recursively walk native hospital geometry')
        self.assertIs(channel._state['hospital'], first['full']['hospital'])
        self.assertIsNot(channel._state['hospital'], hospital)
        cached = channel._sparse_bytes['hospital']
        channel.encode({'revision': 2}, ack=2)
        self.assertIs(channel._sparse_bytes['hospital'], cached, 'omitted sparse components retain only their current signature')

    def test_sparse_source_mutation_is_detected_and_old_packets_remain_unchanged(self):
        channel = WorldSyncChannel()
        hospital = {'parts': [{'id': 'wall', 'hp': 100, 'bounds': [[0, 0, 0], [1, 2, .2]], 'solid': True}]}
        first = channel.encode({'hospital': hospital})
        original = copy.deepcopy(first)
        hospital['parts'][0]['hp'] = 75
        hospital['parts'][0]['bounds'][0][0] = 3
        hospital['parts'][0]['solid'] = 1
        result = channel.encode({'hospital': hospital}, ack=1)
        changes = result['delta']['objects']['hospital']['lists']['parts']['patch']
        self.assertEqual(changes, [['wall', {'set': {'hp': 75, 'bounds': [[3, 0, 0], [1, 2, .2]], 'solid': 1}}]])
        self.assertEqual(first, original)
        self.assertIs(type(channel._state['hospital']['parts'][0]['solid']), int)
        hospital['parts'][0]['hp'] = 50
        self.assertEqual(changes[0][1]['set']['hp'], 75)

    def test_unchanged_geometry_rows_skip_recursive_pieces_but_keep_boolean_types(self):
        row = {'id': 'wall', 'hp': 100, 'bounds': [[0, 0, 0], [1, 2, .2]],
               'pieces': [{'bounds': [[0, 0, 0], [1, 2, .2]]}], 'solid': True}
        same = copy.deepcopy(row)
        with patch('world_sync._list_delta', side_effect=AssertionError('unchanged geometry must not walk its pieces')):
            self.assertEqual(world_sync._object_delta(row, same), {})
        same['solid'] = 1
        self.assertEqual(world_sync._object_delta(row, same), {'set': {'solid': 1}})
        same['solid'] = True
        same['hp'] = 100.0
        self.assertEqual(world_sync._object_delta(row, same), {}, 'different typed bytes fall back to existing JSON-number semantics')

    def test_sparse_signature_differences_fall_back_to_json_key_and_sequence_normalization(self):
        channel = WorldSyncChannel()
        shared = [1, 2]
        hospital = {'damage': {1: {'hp': 80}, None: False}, 'first': shared, 'second': shared,
                    'bounds': ([0, 0, 0], [1, 2, .2])}
        first = channel.encode({'hospital': hospital})
        detached = copy.deepcopy(hospital)
        detached['second'] = detached['second'][:]
        self.assertEqual(channel.encode({'hospital': detached}, ack=1)['delta'], {}, 'alias topology is not state')
        normalized = {'bounds': [[0, 0, 0], [1, 2, .2]], 'second': [1, 2], 'first': [1, 2],
                      'damage': {'1': {'hp': 80.0}, 'null': False}}
        self.assertEqual(channel.encode({'hospital': normalized}, ack=2)['delta'], {})
        self.assertEqual(channel.encode({}, ack=3, force_full=True)['full'], first['full'])
        normalized['damage']['1']['hp'] = 60
        changes = channel.encode({'hospital': normalized}, ack=4)['delta']
        self.assertEqual(changes, {'objects': {'hospital': {'objects': {'damage': {'objects': {'1': {'set': {'hp': 60}}}}}}}})

    def test_invalid_sparse_values_cannot_poison_cached_signatures_or_consume_sequence(self):
        class Unsupported:
            def __reduce__(self):
                raise AssertionError('comparison must never call pickle hooks')

        channel = WorldSyncChannel()
        hospital = {'parts': [{'id': 'wall', 'hp': 100, 'bounds': [[0, 0, 0], [1, 2, .2]]}]}
        first = channel.encode({'hospital': hospital})
        cached = channel._sparse_bytes.copy()
        cycle = []
        cycle.append(cycle)
        for invalid in (float('nan'), float('inf'), Unsupported(), b'bytes', {1, 2}, 1j, cycle):
            with self.subTest(kind=type(invalid).__name__):
                changed = copy.deepcopy(hospital)
                changed['parts'][0]['invalid'] = invalid
                with self.assertRaises((ValueError, TypeError, RecursionError)):
                    channel.encode({'hospital': changed}, ack=1)
                self.assertEqual(channel.sequence, 1)
                self.assertEqual(channel._sparse_bytes, cached)
                self.assertEqual(channel._state, first['full'])
        self.assertEqual(channel.encode({'hospital': hospital}, ack=1)['delta'], {})

    def test_sparse_byte_cache_is_bounded_and_reset_and_null_release_large_entries(self):
        hospital = {'parts': [{'id': 'wall', 'hp': 100, 'bounds': [[0, 0, 0], [1, 2, .2]], 'name': 'x' * 1000}]}
        with patch('world_sync.MAX_SPARSE_CACHE_BYTES', 128):
            channel = WorldSyncChannel()
            channel.encode({'hospital': hospital, 'terrain': {'size': 300}})
            self.assertNotIn('hospital', channel._sparse_bytes)
            self.assertLessEqual(sum(map(len, channel._sparse_bytes.values())), 128)
            hospital['parts'][0]['hp'] = 75
            self.assertEqual(channel.encode({'hospital': hospital}, ack=1)['delta'],
                             {'objects': {'hospital': {'lists': {'parts': {'key': 'id', 'patch': [['wall', {'set': {'hp': 75}}]]}}}}})
            self.assertLessEqual(sum(map(len, channel._sparse_bytes.values())), 128)
            channel.encode({'hospital': None}, ack=2)
            self.assertEqual(channel._sparse_bytes['hospital'], world_sync._typed_bytes(None))
            channel.reset()
            self.assertEqual(channel._sparse_bytes, {})
            self.assertEqual(channel.hints, {'revision': -1, 'sceneEpoch': -1})

    def test_one_baseline_and_resync_have_complete_cached_components(self):
        channel = WorldSyncChannel()
        self.assertEqual(channel.hints, {'revision': -1, 'sceneEpoch': -1})
        initial = {'revision': 7, 'sceneEpoch': 3, 'scenery': [{'id': 'hospital', 'hp': 100}],
                   'sceneCollision': {'epoch': 3}, 'terrain': {'size': 300}, 'notice': 'joined', 'corrected': True}
        first = channel.encode(initial)
        self.assertEqual(first, {'worldSync': 1, 'seq': 1, 'base': 0, 'full': initial})
        self.assertEqual(channel.hints, {'revision': 7, 'sceneEpoch': 3})
        second = channel.encode({'revision': 7, 'sceneEpoch': 3, 'notice': '', 'corrected': False}, ack=1)
        self.assertEqual(second['delta'], {'set': {'notice': '', 'corrected': False}})
        # A dropped/late acknowledgement must not apply a delta to the wrong
        # baseline, and must not lose terrain merely because it was cached.
        third = channel.encode({'revision': 7, 'sceneEpoch': 3}, ack=1)
        self.assertEqual(third['base'], 0)
        self.assertEqual(third['full'], {k: v for k, v in initial.items() if k not in ('notice', 'corrected')})
        fourth = channel.encode({'revision': 7, 'sceneEpoch': 3}, ack=3)
        self.assertEqual(fourth['delta'], {})
        channel.reset()
        self.assertEqual(channel.hints, {'revision': -1, 'sceneEpoch': -1})
        self.assertEqual(channel.encode({'revision': 8}, ack=4)['seq'], 5)

    def test_mutable_simulation_values_cannot_change_previous_wire_baseline(self):
        channel = WorldSyncChannel()
        row = {'id': 'car-12', 'position': [1, 0, 2], 'driver': {'name': 'Mechanic', 'arms': ['left', 'right']}}
        first = channel.encode({'vehicles': [row]})
        original = copy.deepcopy(first)
        row['position'][0] = 9
        row['driver']['arms'].pop()
        second = channel.encode({'vehicles': [row]}, ack=1)
        self.assertEqual(first, original)
        self.assertEqual(second['delta']['lists']['vehicles']['patch'], [
            ['car-12', {'set': {'position': [9, 0, 2]}, 'objects': {'driver': {'set': {'arms': ['left']}}}}]])
        row['position'][0] = 20
        self.assertEqual(second['delta']['lists']['vehicles']['patch'][0][1]['set']['position'], [9, 0, 2])

    def test_entity_departures_arrivals_reordering_and_null_are_explicit(self):
        channel = WorldSyncChannel()
        channel.encode({'npcs': [{'slot': 1, 'weapon': 'rifle'}, {'slot': 2, 'hp': 100}]})
        packet = channel.encode({'npcs': [{'slot': 3, 'hp': 100}, {'slot': 1, 'weapon': None}]}, ack=1)
        self.assertEqual(packet['delta']['lists']['npcs'], {
            'key': 'slot', 'set': [{'slot': 3, 'hp': 100}], 'patch': [[1, {'set': {'weapon': None}}]],
            'remove': [2], 'order': [3, 1],
        })

    def test_duplicate_entity_ids_fall_back_to_lossless_array_replacement(self):
        channel = WorldSyncChannel()
        channel.encode({'rows': [{'id': 'a', 'hp': 20}, {'id': 'a', 'hp': 60}]})
        rows = [{'id': 'a', 'hp': 80}, {'id': 'a', 'hp': 60}]
        self.assertEqual(channel.encode({'rows': rows}, ack=1)['delta'], {'set': {'rows': rows}})

    def test_json_boolean_types_and_numeric_damage_keys_round_trip(self):
        channel = WorldSyncChannel()
        first = channel.encode({'flags': [True, False], 'damage': {1: {'hp': 80}}})
        self.assertEqual(first['full']['damage'], {'1': {'hp': 80}})
        packet = channel.encode({'flags': [1, 0], 'damage': {1: {'hp': 70}}}, ack=1)
        self.assertEqual(packet['delta']['set']['flags'], [1, 0])
        self.assertEqual(packet['delta']['objects']['damage'], {'objects': {'1': {'set': {'hp': 70}}}})

    def test_ack_is_not_trusted_and_state_is_not_shared_between_players(self):
        first, second = WorldSyncChannel(), WorldSyncChannel()
        first.encode({'textures': ['private-a'], 'revision': 3})
        self.assertIn('full', first.encode({'textures': ['private-a'], 'revision': 3}, ack=True))
        self.assertEqual(second.encode({'textures': ['private-b'], 'revision': 3}, ack=2)['full']['textures'], ['private-b'])
        self.assertIn('full', first.encode({'textures': ['private-a'], 'revision': 3}, ack=99))
        self.assertIn('full', first.encode({'textures': ['private-a'], 'revision': 3}, ack=3, force_full=True))

    def test_invalid_state_does_not_consume_sequence(self):
        channel = WorldSyncChannel()
        channel.encode({'position': [0, 0, 0]})
        for invalid in (float('nan'), float('inf'), object()):
            with self.assertRaises((ValueError, TypeError)):
                channel.encode({'position': [invalid, 0, 0]}, ack=1)
            self.assertEqual(channel.sequence, 1)
        self.assertEqual(channel.encode({'position': [0, 0, 0]}, ack=1)['delta'], {})

    def test_changes_are_small_without_resending_profiles_or_hospital(self):
        channel = WorldSyncChannel()
        snapshot = {'revision': 4, 'hospital': {'parts': [{'id': f'wall-{n}', 'hp': 100} for n in range(400)]},
                    'npcs': [{'slot': n, 'nickname': f'Person {n}', 'avatar': {'shape': 'original-model', 'skin': 'original',
                              'hair': 'long', 'color': '#abcdef'}, 'position': [n, 0, 0], 'hp': 100,
                             'life': 1, 'activity': 'walk', 'weapon': None} for n in range(60)]}
        full = channel.encode(snapshot)
        snapshot.pop('hospital')
        for row in snapshot['npcs']:
            row['position'][2] = .05
        delta = channel.encode(snapshot, ack=1)
        serialized = json.dumps(delta, separators=(',', ':'))
        self.assertNotIn('avatar', serialized)
        self.assertNotIn('nickname', serialized)
        self.assertNotIn('hospital', serialized)
        self.assertLess(len(serialized), len(json.dumps(full, separators=(',', ':'))) * .25)

    @unittest.skipUnless(shutil.which('node'), 'Node is required for browser decoder interoperability')
    def test_browser_decoder_reconstructs_real_python_envelopes(self):
        rng = random.Random(127)
        channel, frames, expected = WorldSyncChannel(), [], None
        for step in range(80):
            rows = [{'slot': ident, 'hp': rng.randrange(0, 101), 'weapon': rng.choice([None, 'rifle']),
                     'position': [rng.randrange(10), 0, step / 20],
                     'avatar': {'model': f'character-{ident}', 'palette': ['red', 'silver']}}
                    for ident in rng.sample(range(12), rng.randrange(0, 13))]
            snap = {'revision': step // 7, 'sceneEpoch': step // 9, 'npcs': rows, 'notice': 'repair' if step % 17 == 0 else '',
                    'corrected': step % 11 == 0, 'maintenance': {'crew': [-620, -621], 'progress': step / 80},
                    'shotEvents': [{'seq': step, 'origin': [0, 1, 3]}] if step % 5 == 0 else []}
            if step % 7 == 0:
                snap['hospital'] = {'parts': [{'id': 'wall-1', 'hp': max(0, 100-step)}]}
                snap['scenery'] = [{'id': 'house', 'damage': {1: {'hp': step}}}]
            if step == 0:
                snap['terrain'] = {'vertices': [(0, 0, 0), (1, 0, 1)]}
            expected = {**{k: v for k, v in (expected or {}).items() if k in SPARSE_FIELDS}, **wire(snap)}
            force_full = step % 19 == 0
            packet = channel.encode(snap, ack=channel.sequence, force_full=force_full)
            frames.append({'packet': wire(packet), 'expected': copy.deepcopy(expected)})
        proc = subprocess.run(['node', str(ROOT / 'scripts/world_sync_smoke.mjs'), '--fixtures'],
                              input=json.dumps(frames), text=True, capture_output=True, timeout=15, cwd=ROOT)
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)


if __name__ == '__main__':
    unittest.main()
