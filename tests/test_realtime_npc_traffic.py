"""Fast production tick/nearby-NPC regressions, no synthetic full world run."""
from types import SimpleNamespace
import unittest

from free_traffic import SolidIndex, Traffic
from village import NPC_STEP, Village


class RealtimeNpcTrafficTests(unittest.TestCase):
    def test_scheduled_npc_tick_drops_stale_pathfinding_debt(self):
        npc = Village.__new__(Village)
        npc.last_tick = npc.motion_time = 0.
        npc.motion_accumulator = 0.
        npc.npcs = []
        npc.event = SimpleNamespace(world=SimpleNamespace(_simulation_active=True))
        calls = []
        npc._step = lambda now, dt, *_args: calls.append((now, dt))
        npc.close_doors = lambda *_args: None
        npc.tick(1., {}, None, None, None, None, None)
        self.assertEqual(len(calls), 2)
        self.assertAlmostEqual(npc.motion_time, 1., places=6)
        self.assertAlmostEqual(npc.motion_accumulator, 0., places=6)
        npc.tick(1.05, {}, None, None, None, None, None)
        self.assertEqual(len(calls), 3)
        self.assertAlmostEqual(calls[-1][1], NPC_STEP)

    def test_vehicle_overlap_relocation_search_is_bounded_per_tick(self):
        traffic = Traffic.__new__(Traffic)
        queries = []
        def blocked(_pos, **kwargs):
            queries.append(1)
            return True
        traffic.walk_blocked = blocked
        npc = {'slot': 1, 'position': [0., 0., 0.], 'hp': 100}
        world = SimpleNamespace(village=SimpleNamespace(npcs=[npc],walk_height=lambda *_args:0.),
                                players={})
        self.assertFalse(traffic.separate_pedestrian(world,npc,static=[]))
        self.assertLessEqual(len(queries),5) # entry check + four candidates
        self.assertEqual(npc['_vehicleSepCursor'],4)
        self.assertFalse(traffic.separate_pedestrian(world,npc,static=[]))
        self.assertEqual(npc['_vehicleSepCursor'],8)

    def test_overlapping_npc_cleanup_only_checks_nearby_vehicles(self):
        traffic = Traffic.__new__(Traffic)
        traffic.last = 10.
        traffic.service = None
        traffic.medical = None
        traffic.pedestrian_vehicle_index = lambda: SolidIndex([
            {'bounds': ([0., 0., 0.], [2., 2., 2.]), 'car': {'id': 'car'}}])
        touched = []
        traffic.separate_pedestrian = lambda world, npc, **kwargs: touched.append(npc['slot'])
        near = {'slot': 1, 'position': [1., 0., 1.], 'hp': 100}
        far = {'slot': 2, 'position': [100., 0., 100.], 'hp': 100}
        world = SimpleNamespace(village=SimpleNamespace(npcs=[near, far]),
                                body_box=lambda p: ([p[0]-.25, p[1], p[2]-.25], [.5, 1.6, .5]))
        traffic.separate_pedestrians(world)
        self.assertEqual(touched, [1])
        traffic.last = 10.1
        traffic.separate_pedestrians(world)
        self.assertEqual(touched, [1])
        traffic.last = 10.21
        traffic.separate_pedestrians(world)
        self.assertEqual(touched, [1, 1])


if __name__ == '__main__':
    unittest.main()
