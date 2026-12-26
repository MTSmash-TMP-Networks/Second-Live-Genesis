"""Lossless motion and geometry updates while driving in a native world."""
import json
from pathlib import Path
import shutil
import subprocess
import unittest
from unittest.mock import patch

import world_sync as sync


class DrivingSyncTests(unittest.TestCase):
    def test_only_direct_successors_use_changed_slots(self):
        cache = sync.WorldSnapshotCache()
        slots = {str(i): i for i in range(512)}
        source = {'buildings': [{'id': ident, 'hp': 100} for ident in slots],
                  'epoch': 1, 'cells': {'0:0': list(slots.values())}}
        first = cache.capture_scene(source)
        frames = [first]
        for epoch, ident in enumerate(('17', '19'), 2):
            new = {**source, 'buildings': source['buildings'][:], 'epoch': epoch}
            row = new['buildings'][slots[ident]] = {'id': ident, 'hp': 0, 'collisionInactive': True}
            cache.patch_scene(source, new, slots, {ident: row})
            current = cache.capture_scene(new)
            with patch.object(sync, '_identity', side_effect=AssertionError('unexpected full index')):
                delta = sync._object_delta(frames[-1], current, True)
            self.assertEqual(sync._apply(frames[-1], delta), new)
            self.assertEqual(len(delta['lists']['buildings']['patch']), 1)
            frames.append(current)
            source = new
        skipped = sync._object_delta(first, frames[-1], True)
        self.assertEqual(sync._apply(first, skipped), source)
        self.assertEqual(len(skipped['lists']['buildings']['patch']), 2)
        self.assertEqual(first['buildings'][17]['hp'], 100)
        self.assertIs(frames[-1]['buildings'][33], first['buildings'][33])
        self.assertEqual(json.loads(json.dumps(frames[-1])), source)

    def test_replacement_when_ids_not_unique(self):
        cache = sync.WorldSnapshotCache()
        source = {'buildings': [{'id': 'same', 'hp': 100} for _ in range(128)], 'cells': {}, 'epoch': 1}
        first = cache.capture_scene(source)
        new = {**source, 'buildings': source['buildings'][:], 'epoch': 2}
        row = new['buildings'][2] = {'id': 'same', 'hp': 50}
        cache.patch_scene(source, new, {'same': 2}, {'same': row})
        delta = sync._object_delta(first, cache.capture_scene(new), True)
        self.assertEqual(delta['set']['buildings'], new['buildings'])

    def test_motion_window_and_resets(self):
        cache = sync.WorldSnapshotCache()
        legacy = sync.WorldSyncChannel()
        channel = sync.WorldSyncChannel(trail_deltas=True)
        frames = []
        previous = None
        for start, reset, ack in [(0, 0, True), (2, 0, True), (7, 0, True),
                                  (9, 1, True), (11, 1, False), (60, 1, True), (63, 1, True)]:
            samples = [[i, i/10, .12, i/5, -.8, 3.] for i in range(start, start + 32)]
            state = cache.capture({'npcs': [{'slot': -1, 'motionReset': reset, 'motionTrail': samples}]})
            samples[0][1] = 'live mutation'
            self.assertEqual(state['npcs'][0]['motionTrail'][0][1], start/10)
            if start == 2:
                self.assertIs(state['npcs'][0]['motionTrail'][0], previous['npcs'][0]['motionTrail'][2])
            old_packet = legacy.encode(state, legacy.sequence, detached=True)
            packet = channel.encode(state, channel.sequence if ack else None, detached=True)
            if 'delta' in packet:
                self.assertEqual(sync._apply(previous, packet['delta']), state)
                change = packet['delta']['lists']['npcs']['patch'][0][1]
                self.assertEqual('trail' in change, start in (2, 7, 63))
                self.assertIn('motionTrail', old_packet['delta']['lists']['npcs']['patch'][0][1]['set'])
                if 'trail' in change:
                    self.assertLess(len(json.dumps(packet)), len(json.dumps(old_packet)) / 2)
            else:
                self.assertIn(start, (0, 11))
                self.assertEqual(packet['full'], state)
            frames.append({'packet': packet, 'expected': state})
            previous = state
        if shutil.which('node'):
            script = Path(__file__).resolve().parents[1] / 'scripts' / 'world_sync_smoke.mjs'
            subprocess.run(['node', str(script), '--fixtures'], input=json.dumps(frames), text=True, check=True)

    def test_in_place_correction_cannot_be_hidden_by_time_overlap(self):
        channel = sync.WorldSyncChannel(trail_deltas=True)
        samples = [[i, 1., 2., 3., 0., 0.] for i in range(6)]
        state = {'npcs': [{'slot': -1, 'motionTrail': samples}]}
        channel.encode(state)
        samples[2][1] = 9.
        samples.append([6, 1., 2., 3., 0., 0.])
        packet = channel.encode(state, channel.sequence)
        change = packet['delta']['lists']['npcs']['patch'][0][1]
        self.assertEqual(change['set']['motionTrail'], samples)
