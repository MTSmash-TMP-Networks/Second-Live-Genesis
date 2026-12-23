"""Fast production tick/nearby-NPC regressions, no synthetic full world run."""
from types import SimpleNamespace
import unittest

from free_traffic import SolidIndex, Traffic
from village import NPC_STEP, Village
from village_maintenance import recover_pedestrian
from traffic_flow import TrafficFlow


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

    def test_impact_tries_only_one_clear_short_exit_and_never_crosses_a_wall(self):
        traffic=Traffic.__new__(Traffic)
        traffic.service=None
        car={'id':'car','position':[0.,.085,0.],'yaw':0.}
        traffic.cars={'car':car}
        traffic.terrain=SimpleNamespace(water=lambda x,z:0.)
        queries=[]
        npc={'position':[0.,0.,-1.9],'hp':100}
        def height(x,z,y):
            queries.append((x,z))
            return 0.
        world=SimpleNamespace(village=SimpleNamespace(npcs=[npc],walk_height=height),
            players={},blocked=lambda q:False,
            body_box=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]))
        proposed=(car['position'],0.,car)
        wall=SolidIndex([{'id':'wall','bounds':[[-1.,0.,-2.37],[2.,2.,.05]]}])
        self.assertFalse(traffic.separate_pedestrian(world,npc,proposed,wall,impact=True))
        self.assertEqual(npc['position'],[0.,0.,-1.9])
        self.assertLessEqual(len(queries),13)
        queries.clear()
        self.assertTrue(traffic.separate_pedestrian(world,npc,proposed,[],impact=True))
        self.assertFalse(traffic.walk_blocked(npc['position']))
        self.assertLessEqual(len(queries),13)
        self.assertEqual(npc['motionReset'],1)

    def test_car_overlap_does_not_repeat_generic_wall_recovery(self):
        def height(*args):
            raise AssertionError('Vehicle contact must not run generic wall recovery')
        npc={'position':[0.,0.,0.],'hp':100}
        world=SimpleNamespace(_simulation_active=True,
            traffic=SimpleNamespace(walk_blocked=lambda p:True),
            village=SimpleNamespace(npcs=[npc],walk_height=height),
            blocked=lambda p:True,players={})
        self.assertFalse(recover_pedestrian(world,npc,10.))

    def test_static_recovery_height_search_continues_in_small_batches(self):
        calls=[]
        npc={'position':[0.,0.,0.],'hp':100}
        def height(*args):
            calls.append(args)
            return 0.
        world=SimpleNamespace(_simulation_active=True,
            traffic=SimpleNamespace(walk_blocked=lambda p:False),
            village=SimpleNamespace(npcs=[npc],walk_height=height),
            terrain=SimpleNamespace(water=lambda x,z:0.),
            blocked=lambda p:True,players={})
        self.assertFalse(recover_pedestrian(world,npc,10.))
        self.assertEqual(len(calls),6)
        self.assertEqual(npc['_recoveryCursor'],6)
        self.assertFalse(recover_pedestrian(world,npc,10.2))
        self.assertEqual(len(calls),12)
        self.assertEqual(npc['_recoveryCursor'],12)

    def test_three_car_queue_detour_uses_shared_tick_budget(self):
        class Straight:
            length=280.
            def sample(self,d):return 1.55,100.-d,0.
        route=Straight()
        car={'id':'queue','route':0,'d':30.,'position':[1.55,.085,70.],
             'yaw':0.,'speed':0.,'hp':100,'npc':True,'owner':None,'parked':False}
        blocker={**car,'id':'blocker','position':[1.55,.085,58.],'npc':False}
        driver={**car,'id':'driver','position':[1.55,.085,76.],'npc':False,'owner':'player'}
        calls=[]
        traffic=SimpleNamespace(routes=[route],last=10.,
            cars={r['id']:r for r in (car,blocker,driver)},service=None,
            terrain=SimpleNamespace(height=lambda x,z:0.),
            occupied=lambda *args,**kwargs:(calls.append(1) or False))
        world=SimpleNamespace(_simulation_active=True,revision=1)
        flow=TrafficFlow(traffic,{'roads':[],'roadJunctions':[]})
        flow.obstruction=lambda *_:12.
        completed=False
        for frame in range(10):
            traffic.last=10.+frame*.05
            flow.begin_tick(world)
            before=len(calls)
            completed=flow.build_pass(world,car,route,[],traffic.last)
            self.assertLessEqual(len(calls)-before,12)
            if completed:break
            self.assertNotIn('passPath',car)
        self.assertTrue(completed)
        self.assertGreater(len(calls),12)
        self.assertTrue(car['passPath'])
        self.assertIsNone(flow._pass_plan)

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
