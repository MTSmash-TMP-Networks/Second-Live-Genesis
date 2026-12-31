"""Walking probes keep live collisions without repeated scans per step."""
import math
from types import SimpleNamespace
import unittest

from village_maintenance import pedestrian_step


class Crowd(list):
    scans = 0

    def __iter__(self):
        self.scans += 1
        return super().__iter__()


class PedestrianProbeTests(unittest.TestCase):
    def test_placement_needs_no_motion_snapshot(self):
        from free_world import FreeWorld
        player={'position':[1.,0.,1.],'hp':0}
        self.world.players['test']=player
        self.crowd.append({'hp':0})
        self.assertEqual(list(FreeWorld.placement_actors(self.world)),[player,self.walker])
        self.walker['hp']=0
        self.assertEqual(list(FreeWorld.placement_actors(self.world)),[player])

    def test_evade_uses_one_live_crowd_per_segment_and_checks_midpoints(self):
        from tests.test_traffic_performance import flat_world
        world=flat_world()
        sim=world.traffic
        world.village.walk_height=lambda *_:0.
        world.blocked=lambda _:False
        crowd=world.village.npcs=self.crowd
        actor=dict(hp=100,position=[.38,0.,.525])
        crowd.append(actor)
        for index in range(100):
            crowd.append(dict(position=[30.+index,0.,0.],hp=100))
        def move():
            self.walker.update(vehicleEvadeGoal=[1.,0.,0.],vehicleEvadeUntil=8.)
            return sim.pedestrian_evade(world,self.walker,1.,.2,[])
        self.assertFalse(move())
        self.assertEqual(crowd.scans,1)
        self.assertEqual(self.walker['position'],[0.,0.,0.])
        actor['position'][1]=1.
        self.assertTrue(move())
        self.assertEqual(crowd.scans,2)
        self.assertEqual(self.walker['position'],[.76,0.,0.])

    def setUp(self):
        self.walker = dict(position=[0., 0., 0.], hp=100)
        self.crowd = Crowd([self.walker])
        self.world = SimpleNamespace(
            village=SimpleNamespace(npcs=self.crowd, walk_height=lambda *_: 0.),
            terrain=SimpleNamespace(water=lambda *_: 0.),
            players={}, blocked=lambda _: False)

    def walk(self, avoid_npcs=True):
        return pedestrian_step(self.world, self.walker, [2., 0., 0.],
                               .05, 2., 3., avoid_npcs=avoid_npcs)

    def test_midpoint_and_endpoint_match_full_scan(self):
        actor = dict(hp=100)
        self.crowd.append(actor)
        for x, y, z in ((.06, 0., .618), (.739999, 0., 0.), (.74, 0., 0.),
                        (.12, 1.1, 0.), (.12, 1.099, 0.), (.6, 0., .5)):
            with self.subTest(position=(x, y, z)):
                self.walker.update(position=[0., 0., 0.], navBlocked=0.)
                actor['position'] = [x, y, z]
                contact = any(abs(y) < 1.1 and math.hypot(probe-x, z) < .62
                              for probe in (.06, .12))
                self.assertEqual(self.walk(), not contact)

    def test_one_scan_per_walk_and_no_stale_neighbours(self):
        self.crowd.extend(dict(hp=100, position=[2.+i, 0., 0.]) for i in range(50))
        self.assertTrue(self.walk())
        self.assertEqual(self.crowd.scans, 1)
        self.crowd[-1]['position'] = [.84, 0., 0.]
        self.assertFalse(self.walk())
        self.assertEqual(self.crowd.scans, 2)

    def test_players_remain_solid_when_avoid_npcs_disabled(self):
        self.crowd.append(dict(hp=100, position=[.3, 0., 0.]))
        player = self.world.players['test'] = dict(position=[.6, 0., 0.])
        self.assertFalse(self.walk(False))
        player['vehicle'] = 'car'
        self.assertTrue(self.walk(False))
        self.assertEqual(self.crowd.scans, 0)
        self.crowd[1]['hp'] = 0
        self.crowd.append(dict(hp=100, vehicle='bus', position=[.4, 0., 0.]))
        self.assertTrue(self.walk())

    def test_recovery_reuses_only_immediate_blocked_result(self):
        checks = []
        self.world.blocked = lambda p: checks.append(p) or True
        self.walker['recoverAt'] = 3.
        self.assertFalse(self.walk())
        self.assertEqual(len(checks), 1)
        self.assertEqual(self.crowd.scans, 0)
        self.world.blocked = lambda p: False
        self.assertTrue(self.walk())
