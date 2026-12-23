"""Server movement stays bounded when ordered position samples arrive in bursts."""
import math
import tempfile
from types import SimpleNamespace
import unittest

from free_world import FreeWorld, L
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class WalkTimingTests(unittest.TestCase):
    def setUp(self):
        # Isolate the actual timing validator from scenery. Real collision and
        # session guards are exercised below with a complete FreeWorld too.
        self.world = object.__new__(FreeWorld)
        self.world.walk_solids = lambda: []
        self.world.blocked = lambda p, height, solids: False
        self.world.terrain = SimpleNamespace(height=lambda x, z: 0.)

    def row(self):
        return {'life': 1, 'move_at': 100., 'position': [0., 0., 0.]}

    def move(self, row, position, now, trail=None, life=None):
        data = {'life': row['life'] if life is None else life, 'position': position,
                'yaw': 0., 'stance': 'walk', 'weapon': None}
        if trail is not None:data['walkTrail'] = trail
        return self.world.update(row, data, now)

    def test_jump_animation_never_grants_movement_or_survives_rejection(self):
        row = dict(self.row(), slot=1)
        self.world.players = {'peer': row}
        self.world.clock = lambda: 100.1
        data = dict(life=1, position=[0., .18, 0.], yaw=0., stance='walk', jumpTime=.05)
        self.assertFalse(self.world.update(row, data, 100.05))
        self.assertEqual(self.world.peer_snapshot('viewer', compact=True)[0]['jumpTime'], .05)
        self.assertTrue(self.world.update(row, dict(data, position=[0., 10., 0.]), 100.10))
        self.assertEqual(row['position'], data['position'])
        self.assertEqual(self.world.peer_snapshot('viewer', compact=True)[0]['jumpTime'], 0.)
        self.assertFalse(self.world.update(row, dict(data, jumpTime=70.), 100.15))
        self.assertNotIn('jumpTime', row)

    def test_late_old_sample_keeps_time_for_next_current_sample(self):
        row = self.row()
        # 3.4 m/s movement. A scenery reply delays the first 50 ms sample by
        # 400 ms; the following current sample reaches the host 20 ms later.
        self.assertFalse(self.move(row, [0., 0., .17], 100.45))
        points = [[0., 0., .17 + 1.36 * i / 12] for i in range(13)]
        self.assertFalse(self.move(row, [0., 0., 1.53], 100.47, points))
        self.assertEqual(row['position'], [0., 0., 1.53])

    def test_two_walkers_keep_independent_credit_under_ordered_jitter(self):
        rows = [self.row(), self.row()]
        delivered = [100., 100.]
        for index in range(1, 101):
            sampled = 100. + index * .05
            for client, row in enumerate(rows):
                delay = (.4, 0., .15, 0.)[(index + client) % 4]
                delivered[client] = max(delivered[client] + .001, sampled + delay)
                position = [3.4 * (sampled - 100.), 0., 0.] if client else [0., 0., 3.4 * (sampled - 100.)]
                self.assertFalse(self.move(row, position, delivered[client]),
                                 (index, client, row.get('correctionReason')))
        self.assertEqual(rows[0]['position'], [0., 0., 17.])
        self.assertEqual(rows[1]['position'], [17., 0., 0.])

    def test_diagonal_axis_steps_do_not_charge_sprint_twice(self):
        row = self.row()
        for index in range(1, 201):
            before = row['position'][:]
            step = 6.2 * .05 / math.sqrt(2)
            middle = [before[0] + step, 0., before[2]]
            position = [middle[0], 0., before[2] + step]
            self.assertFalse(self.move(row, position, 100. + index * .05, [before, middle, position]))
        self.assertGreater(math.hypot(row['position'][0], row['position'][2]), 61.9)

    def test_packet_frequency_cannot_refresh_movement_tolerance(self):
        row = self.row()
        rejected = 0
        for index in range(1, 101):
            position = [row['position'][0] + .6, 0., 0.]  # 12 m/s requests.
            rejected += self.move(row, position, 100. + index * .05)
        self.assertGreater(rejected, 0)
        self.assertLessEqual(row['position'][0], 6.4 * 5 + .8)
        # No elapsed server time means no new travel budget, even with many
        # otherwise well-formed packets.
        before = row['position'][0]
        for _ in range(100):self.move(row, [row['position'][0] + .6, 0., 0.], 105.)
        self.assertLess(row['position'][0] - before, .6 + 1e-8)

    def test_existing_vertical_fall_tolerance_is_retained(self):
        row = self.row()
        row['position'][1] = 20.
        # An already falling body can exceed 9 m/s. Its existing bounded
        # per-packet allowance must not shrink as a side effect of the fix
        # for delayed horizontal samples.
        for index in range(1, 21):
            self.assertFalse(self.move(row, [0., 20. - index * .6, 0.], 100. + index * .05))

    def test_long_idle_never_exceeds_existing_maximum_burst(self):
        row = self.row()
        self.assertFalse(self.move(row, [0., 0., 0.], 100.1))
        self.assertTrue(self.move(row, [10.1, 0., 0.], 3700.))
        self.assertEqual(row['correctionReason'], 'movement-limit')
        self.assertEqual(row['position'], [0., 0., 0.])
        self.assertFalse(self.move(row, [9.8, 0., 0.], 3700.))
        self.assertTrue(self.move(row, [10.5, 0., 0.], 3700.))

    def test_respawn_and_authoritative_reposition_reset_old_credit(self):
        for respawn in (False, True):
            with self.subTest(respawn=respawn):
                row = self.row()
                self.assertFalse(self.move(row, [0., 0., 0.], 101.5))
                row.update(position=[20., 0., 0.], move_at=101.5)
                if respawn:row['life'] += 1
                self.assertTrue(self.move(row, [25., 0., 0.], 101.51))
                self.assertEqual(row['correctionReason'], 'movement-limit')
                if respawn:
                    self.assertTrue(self.move(row, [20.1, 0., 0.], 101.52, life=1))
                    self.assertEqual(row['correctionReason'], 'life')


class WalkSessionCollisionTests(unittest.TestCase):
    def test_credit_preserves_swept_wall_and_stale_lease_guards(self):
        with tempfile.TemporaryDirectory() as tmp:
            now = [100.]
            world = FreeWorld(tmp, lambda: now[0])
            session = world.enter('walker', {'slot': 0, 'nickname': 'Walker', 'avatar': DEFAULT_AVATAR})
            world._simulation_active = True
            row = world.players['walker']
            row['position'] = [10., 0., 142.]
            world.blocks[999] = {'id': 999, 'hp': 100, 'cell': [22, 0, 283], 'dims': [1, 4, 2]}
            world.revision += 1
            now[0] += 1.
            data = {'action': 'walk_sync', 'lease': session['lease'], 'life': row['life'],
                    'position': [12., 0., 142.], 'yaw': 0., 'stance': 'walk'}
            result = world.request('walker', data)
            self.assertTrue(result['corrected'])
            self.assertEqual(result['correctionReason'], 'path-collision')
            self.assertEqual(row['position'], [10., 0., 142.])
            points = [[10. + i * .2, 0., 142.] for i in range(11)]
            result = world.request('walker', {**data, 'walkTrail': points})
            self.assertTrue(result['corrected'])
            self.assertEqual(result['correctionReason'], 'walk-contact')
            self.assertEqual(row['position'], [10.6, 0., 142.])
            with self.assertRaises(CaptureError) as caught:
                world.request('walker', {**data, 'lease': 'stale-lease'})
            self.assertEqual(caught.exception.status, 409)
            now[0] += L['leaseSeconds'] + 1
            with self.assertRaises(CaptureError) as caught:world.request('walker', data)
            self.assertEqual(caught.exception.status, 409)
            self.assertNotIn('walker', world.players)
            world._simulation_active = False


if __name__ == '__main__':unittest.main()
