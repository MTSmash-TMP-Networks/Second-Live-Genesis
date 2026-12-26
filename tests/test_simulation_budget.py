"""Scheduling, collision freshness and player responsiveness at 20 Hz."""
import math
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from free_world import FreeWorld, WorldLock, motion_interval
from free_traffic import (SolidIndex, ZonedSolidIndex, Traffic, VehicleBounds, car_bounds,
                          nearby_solids, vehicle_ground, local_point)
from village import Village


class SimulationBudgetTests(unittest.TestCase):
    def test_idle_world_does_not_yield_and_waiting_input_does(self):
        lock = WorldLock()
        with patch('free_world.time.sleep') as sleep:
            with lock:
                with lock:
                    self.assertTrue(lock.acquire(blocking=False))
                    lock.release()
            for _ in range(6):
                lock.yield_to_requests()
            sleep.assert_not_called()
        acquired = threading.Event()
        def request():
            with lock:
                acquired.set()
        with lock:
            worker = threading.Thread(target=request)
            worker.start()
            deadline = time.monotonic() + 1
            while not lock._waiting and time.monotonic() < deadline:
                acquired.wait(.001)
            self.assertFalse(acquired.is_set())
            with patch('free_world.time.sleep') as sleep:
                lock.yield_to_requests()
                sleep.assert_called_once_with(0)
        worker.join(timeout=1)
        self.assertTrue(acquired.is_set())
        self.assertFalse(lock._waiting)

    def test_timeout_removes_waiter(self):
        lock = WorldLock()
        results = []
        with lock:
            t = threading.Thread(target=lambda: results.append(lock.acquire(timeout=.003)))
            t.start()
            t.join(timeout=1)
            self.assertEqual(results, [False])
            self.assertFalse(lock._waiting)

    def test_small_wake_jitter_does_not_double_traffic_or_skip_walkers(self):
        world = SimpleNamespace(_simulation_active=True, players={})
        npc = Village.__new__(Village)
        npc.last_tick = npc.motion_time = npc.motion_accumulator = 0.
        npc.event = SimpleNamespace(world=world)
        npc.npcs = []
        steps = []
        npc._step = lambda now, dt, *_: steps.append(dt)
        npc.close_doors = lambda *_: None
        traffic = Traffic.__new__(Traffic)
        traffic.last = traffic.accumulator = 0.
        traffic.sync_manual_services = lambda: None
        traffic.static = lambda w: []
        traffic.cars = {'test': {'owner': None}}
        traffic.flow = SimpleNamespace(begin_tick=lambda w: None)
        traffic.service = traffic.terrain = None
        counts = []
        traffic._integrate = lambda w, now, static, n, dt, deadline: counts.append(n)
        anchor = 0.
        for i in range(1, 21):
            now = .05*i + (.004 if i % 2 == 0 else -.003)
            anchor, dt = motion_interval(anchor, now, .05)
            npc.tick(now, {}, None, None, None, None, None, motion_dt=dt)
            traffic.tick(world, now, motion_dt=dt)
            self.assertEqual(len(steps), i)
        self.assertEqual(counts, [1]*20)
        self.assertAlmostEqual(anchor, 1.)
        self.assertEqual(motion_interval(None, 1., .05), (1., None))
        _, dt = motion_interval(anchor, 1.5, .05)
        traffic.tick(world, 1.5, motion_dt=dt)
        self.assertEqual(counts[-1], 2)
        self.assertIsNone(traffic._step_chassis)

    def test_door_publication_only_reuses_already_current_geometry(self):
        world = FreeWorld.__new__(FreeWorld)
        world.village = SimpleNamespace(door_revision=9)
        world.revision = 15
        world._solid_index = object()
        world._solid_key = (15, 9)
        world._publish_village_doors(8)
        self.assertEqual(world._solid_key, (16, 9))
        world.village.door_revision = 10
        world._publish_village_doors(9)
        self.assertEqual(world.revision, 17)
        self.assertEqual(world._solid_key, (16, 9))

    def test_step_rechecks_shoves_towing_and_positions(self):
        t = Traffic.__new__(Traffic)
        other = {'position': [100., 0., 0.]}
        t.cars = {'test': other}
        t._step_chassis = [(other, 6.)]
        def near():
            return list(t.nearby_cars([0., 0., 0.], .25))
        self.assertFalse(near())
        other['position'] = [6.25, 0., 0.]
        self.assertEqual(near(), [other])
        other['towed'] = True
        self.assertFalse(near())
        other['towed'] = False
        other['position'][2] = 7.
        self.assertFalse(near())

    def test_exterior_change_never_copies_hospital_floors(self):
        class Hospital(SolidIndex):
            def __iter__(self):
                if getattr(self, 'sealed', False):
                    raise AssertionError('Hospital scan during door change')
                return super().__iter__()
        def part(name, x):
            return {'id': name, 'bounds': ([x, 0., 0.], [1., 1., 1.])}
        hospital = Hospital([part('bed', 22.)])
        hospital.sealed = True
        street = SolidIndex([part('lamp', 4.), part('door', 1.)])
        before = ZonedSolidIndex(street, hospital)
        after = ZonedSolidIndex(SolidIndex([street[0]], previous=street), hospital)
        self.assertEqual(len(before), 3)
        self.assertIs(before[-1], hospital[0])
        self.assertEqual(after[::-1], [hospital[0], street[0]])
        with self.assertRaises(IndexError):
            _ = after[-3]
        self.assertEqual(before.nearby(1., 0., 2., 1.), [street[1]])
        before.replace_from(after)
        self.assertEqual(before.nearby(1., 0., 2., 1.), [])
        self.assertEqual(before.nearby(22., 0., 23., 1.), [hospital[0]])

    def test_edited_and_reordered_cells_match_full_rebuild(self):
        rows = [dict(id=i, bounds=[[i*5., 0., 0.], [1., 1., 1.]]) for i in range(25)]
        previous = SolidIndex(rows)
        rows[7]['bounds'][0][0] = 60.5
        rows[0]['bounds'][0][0] = .125
        revised = rows[1:12][::-1] + rows[13:] + [rows[0], dict(id='tree', bounds=rows[5]['bounds'])]
        fresh = SolidIndex(revised)
        updated = SolidIndex(revised, previous=previous)
        for i in range(130):
            self.assertEqual(updated.nearby(i, -1., i+11., 2.), fresh.nearby(i, -1., i+11., 2.))

    def test_only_distant_isolated_traffic_can_borrow_one_step(self):
        traffic = Traffic.__new__(Traffic)
        traffic.service = None
        traffic.deferred_drives = 0
        calls = []
        traffic.flow = SimpleNamespace(info=lambda c: None,
            npc_step=lambda world, c, dt, solids, now: calls.append((now, dt)))
        car = dict(id='car', npc=True, hp=100, position=[0., 0., 0.], yaw=0., d=14.)
        traffic.cars = {'car': car}
        observer = dict(position=[100., 0., 0.])
        world = SimpleNamespace(players={'observer': observer}, village=SimpleNamespace(npcs=[]))
        def step(now):
            traffic._drive_ambient(world, car, [], .05, now, -1.)
        step(1.)
        self.assertEqual(traffic.deferred_drives, 1)
        self.assertFalse(calls)
        step(1.05)
        self.assertEqual(calls, [(1., .05), (1.05, .05)])
        step(1.1)
        observer['position'][0] = 45.
        step(1.15)
        self.assertEqual(len(calls), 3)
        self.assertNotIn('_deferredDrive', car)
        observer['position'][0] = 100.
        for key in ('passenger', 'police', 'passPath', 'driverFlee', 'fireEngine', 'eventTaxi'):
            car[key] = True
            step(2.)
            self.assertNotIn('_deferredDrive', car)
            del car[key]
        traffic.cars['other'] = dict(id='other', position=[8., 0., 0.])
        step(3.)
        self.assertNotIn('_deferredDrive', car)
        del traffic.cars['other']
        world.village.npcs.append(dict(position=[10., 0., 0.]))
        step(4.)
        self.assertNotIn('_deferredDrive', car)
        world.village.npcs.clear()
        step(5.)
        car['position'][0] += 2.
        step(5.05)
        self.assertEqual(calls[-2:], [(4., .05), (5.05, .05)])

    def test_pedestrian_pass_matches_full_index(self):
        cars = [dict(id=i, position=[i*1.1, 0., i*.4], yaw=i*.3, pitch=i*.02,
                     bodyPhysics=True, towed=i % 4 == 0) for i in range(19)]
        index = VehicleBounds(cars)
        reference = SolidIndex({'bounds': car_bounds(c['position'], c['yaw'], c), 'car': c}
                               for c in cars if not c['towed'])
        for i in range(200):
            def ids(rows):
                return [r['car']['id'] for r in nearby_solids(
                    rows, [i*.1, 0., math.sin(i)*3+4], [.5, 1.6, .5], .001)]
            self.assertEqual(ids(index), ids(reference))

    def test_contact_samples_match_rotated_wheels(self):
        terrain = SimpleNamespace(height=lambda x, z: math.sin(x)*math.cos(z))
        p = [4.1, .02, -10.6]
        for angle in (0., -.6, 1.2, 2.4):
            points = vehicle_ground(terrain, p, angle)[3]
            expected = [local_point(p, angle, x, z) for z in (-1.8, 1.8) for x in (-.82, .82)]
            for a, b in zip(points, expected):
                self.assertLess(math.dist(a, b), 1e-14)


class MarketBudgetTests(unittest.TestCase):
    def setUp(self):
        self.v = Village.__new__(Village)
        self.v.event = SimpleNamespace(world=SimpleNamespace(_simulation_active=True))
        self.v.navigation_workers = None
        self.shop = dict(id='store', modelKey='shop-a', hp=100, damage={}, fit=dict(nativeAccess=True),
                         door=dict(floor=0., z=0., side=1, front=4.), bounds=([-4., 0., -4.], [8., 4., 8.]))
        stock = [dict(hp=100, furniture=True, type=kind, bounds=([x, 0., -.2], [.4, 1., .4]))
                 for x, kind in ((-2., 'shelf'), (2., 'checkout'))]
        self.v.structure = SimpleNamespace(rows={'store': self.shop}, colliders={'store': []},
                                           by_building={'store': stock})
        self.entry = [0., 0., 0.]
        self.v.native_visit_route = lambda *_: [self.entry]*7
        self.npc = dict(visit_building='store', visit_index=-1, home=[7., 0., 0.])

    def test_workerless_search_matches_full_path_and_restarts_after_edits(self):
        plan = self.v.market_walk_plan(self.shop, self.entry)
        self.assertIsNotNone(plan)
        self.assertEqual(self.v.visit_route(self.npc)[1], [])
        old = self.npc['_marketSteps'][2]
        self.v.structure.colliders['store'] = []
        self.assertEqual(self.v.visit_route(self.npc)[1], [])
        self.assertIsNot(self.npc['_marketSteps'][2], old)
        for _ in range(60):
            _, route = self.v.visit_route(self.npc)
            if route:
                break
        a, b, back, _, _ = plan
        self.assertEqual(route, [self.entry]*3+a+b+back+[self.entry]*2)
        self.assertNotIn('_marketSteps', self.npc)

    def test_fire_discards_pending_search(self):
        self.v.visit_route(self.npc)
        self.v.event.world.house_fires = {'store': {}}
        self.assertEqual(self.v.visit_route(self.npc), (None, []))
        self.assertNotIn('_marketSteps', self.npc)
