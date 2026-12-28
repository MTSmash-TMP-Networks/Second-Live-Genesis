"""Regression checks for repeated queue contacts and live service planning."""
import math
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from free_traffic import (HospitalSolidIndex, SolidIndex, Traffic, ZonedSolidIndex,
                          car_intersects, footprint, planar_manifold, service_vehicle_shape)
from medical_service import MedicalService
from traffic_flow import TrafficFlow
from vehicle_service import RecoveryGrid, TowService


class Terrain:
    level = 0.

    def height(self, x, z):
        return self.level

    def water(self, x, z):
        return -10.


class IndexedScene(ZonedSolidIndex):
    def __iter__(self):
        raise AssertionError('Service dispatch scanned the complete collision scene')


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        traffic = Traffic.__new__(Traffic)
        traffic.terrain = Terrain()
        traffic.cars = {}
        traffic.service = None
        village = SimpleNamespace(npcs=[], structure=SimpleNamespace(rows={}))
        self.world = SimpleNamespace(terrain=traffic.terrain, traffic=traffic, revision=1,
                                     _simulation_active=True, players={}, village=village,
                                     collision_solids=lambda: self.scene)
        self.door = dict(id='leaf', bounds=[[-.1, 0., -1.], [.2, 3., 2.]], doorLeaf=True)
        self.scene = IndexedScene(SolidIndex([]), HospitalSolidIndex([self.door]))

    def test_indexed_queries_match_detached_grid_at_boundaries(self):
        wall = dict(id='wall', bounds=[[-8., -1., -8.], [1., 5., 8.]])
        floor = dict(id='slab', bounds=[[8., 4., 4.], [6., .3, 5.]])
        parked = dict(bounds=[[1., .4, -10.], [2., 2., 5.]])
        scene = IndexedScene(SolidIndex([wall]), HospitalSolidIndex([self.door, floor]))
        for dims in ((2.5, 6.6, 2.65), (.55, .55, 1.6)):
            for h in (-.21, 0., 1.5, 3.8, 4.4):
                self.world.terrain.level = h
                indexed = RecoveryGrid(self.world, scene, *dims, extra=[parked])
                detached = RecoveryGrid(self.world, [wall, self.door, floor, parked], *dims)
                for i in range(-5, 6):
                    for j in range(-5, 6):
                        node = (i, j)
                        self.assertEqual(indexed.open(node), detached.open(node))
                        point = indexed.point(node)
                        for yaw in (0., .6, math.pi/2):
                            self.assertEqual(indexed.clear(point, yaw), detached.clear(point, yaw))

    def test_active_search_yields_and_resumes_with_same_path(self):
        start = [-21., .085, 0.]
        search = RecoveryGrid(self.world, self.scene).plan(start, [(7, 0)])
        with patch('vehicle_service.time.perf_counter', side_effect=[0., .005]):
            search.advance(96)
        self.assertEqual(search.expanded, 1)
        self.assertFalse(search.done)
        self.world._simulation_active = False
        detached = RecoveryGrid(self.world, [self.door]).plan(start, [(7, 0)])
        for route in (search, detached):
            while not route.done:
                route.advance(96)
        self.assertTrue(search.path)
        self.assertEqual(search.path, detached.path)
        self.assertEqual(search.expanded, detached.expanded)

    def test_ambulance_retry_uses_moved_door_and_edited_terrain(self):
        medic = MedicalService.__new__(MedicalService)
        medic.world = self.world
        medic.position = [-24., .085, 0.]
        medic.station = {'home': medic.position}
        medic.job, medic.last, medic.hp = 0, 0., 100
        medic.treat_onsite = medic.plan_walks = lambda now: None
        medic.phase = 'pickup'
        patient = dict(position=[6., .085, 0.], dead_at=0., medicalState='waiting')
        self.world.village.npcs.append(patient)
        medic.patient = patient
        medic.plan(1.)
        self.assertFalse(medic.search.grid.open((0, 0)))
        self.assertTrue(medic.search.grid.open((3, 0)))
        medic.fail(1.)
        self.door['bounds'][0][0] += 9.
        self.scene = IndexedScene(self.scene.zones[0], self.scene.zones[1].moved_doors(['leaf']))
        medic.tick(12.99)
        self.assertIsNone(medic.search)
        medic.tick(13.)
        self.assertTrue(medic.search.grid.open((0, 0)))
        self.assertFalse(medic.search.grid.open((3, 0)))
        medic.fail(14.)
        self.world.terrain.level = 4.
        medic.tick(26.)
        self.assertTrue(medic.search.grid.open((3, 0)))

    def ambulance_mission(self):
        self.scene = IndexedScene(SolidIndex([]), HospitalSolidIndex([]))
        self.now = 0.
        self.world.clock = lambda: self.now
        station = dict(home=[-36., .085, 0.], parts=[])
        with patch('medical_service.choose_hospital', return_value=station):
            medic = MedicalService(self.world)
        medic.yaw = -math.pi/2
        self.world.traffic.medical = medic
        patient = dict(slot=-1, position=[36., 0., 0.], dead_at=0., hp=0, medicalState='waiting')
        self.world.village.npcs.append(patient)
        return medic, patient

    def test_ambulance_straight_line_response_speed(self):
        medic, _ = self.ambulance_mission()
        # Measure actual travel over a full second after dispatch and acceleration.
        for tick in range(1, 61):
            self.now = tick/20
            medic.tick(self.now)
            if tick == 40:
                start = medic.position[0]
        self.assertGreater(medic.position[0] - start, 10.)

    def check_ambulance_detour(self, phase, speed):
        medic, patient = self.ambulance_mission()
        outbound = phase == 'pickup'
        direction = 1 if outbound else -1
        arrival = 'loading' if outbound else 'treating'
        states = dict(pickup='waiting', loading='loading', transport='onboard', treating='treating')
        started = car = None
        passed = False
        for tick in range(1, 20*45 + 1):
            self.now = tick/20
            before = medic.position[:]
            if medic.phase == phase:
                if started is None:
                    started = self.now
                self.assertLess(self.now - started, 11., medic.reason)
                # Insert into a live route, never into the initial planning grid.
                if car is None and abs(before[0]) < 21.:
                    self.assertTrue(medic.path)
                    self.assertGreater(medic.speed, 0.)
                    car = dict(id='blocker', position=[0., .085, 0.], hp=100,
                               yaw=-direction*math.pi/2, speed=speed)
                    self.world.traffic.cars['blocker'] = car
            if car:
                car['position'][0] += direction*speed/20
            medic.tick(self.now)
            self.assertIs(medic.patient, patient)
            self.assertEqual(medic.job, 1)
            self.assertEqual(patient['medicalState'], states[medic.phase])
            self.assertLessEqual(math.dist(before, medic.position), 1.)  # 20 m/s at 20 Hz
            if car:
                shape = {**medic.collision_shape, **medic.bodyState}
                self.assertFalse(car_intersects(medic.position, medic.yaw,
                                                car['position'], car['yaw'], shape, car))
                if abs(medic.position[0] - car['position'][0]) < .6:
                    self.assertGreater(abs(medic.position[2]), 2.)
                    passed = True
            if medic.phase == arrival:
                break
        self.assertEqual(medic.phase, arrival)
        self.assertTrue(passed)
        distance = math.hypot(medic.position[0] - direction*36., medic.position[2])
        self.assertLessEqual(distance, 12. if outbound else 3.1)

    def test_pickup_detours_around_car_stopped_on_active_route(self):
        self.check_ambulance_detour('pickup', 0.)

    def test_transport_overtakes_slow_car_without_losing_patient(self):
        self.check_ambulance_detour('transport', .55)

    def test_ambulance_passes_live_queue_and_civilians_rejoin_in_all_weather(self):
        for weather in ({}, dict(rain=1., wetness=1.), dict(snow=1., cover=1.)):
            with self.subTest(weather=weather):
                self.check_ambulance_queue(weather)

    def check_ambulance_queue(self, weather):
        from vehicle_handling import reset_motion
        world = self.world
        traffic = world.traffic
        traffic.cars.clear()
        world.village.npcs.clear()
        medic, patient = self.ambulance_mission()
        patient['position'][0] = 96.  # Leave enough road to merge before loading.
        traffic.weather = weather
        traffic.last = 0.
        traffic.routes = [SimpleNamespace(length=300., sample=lambda d: (d-100., 0., -math.pi/2))]
        flow = traffic.flow = TrafficFlow(traffic, {})
        for i, x in enumerate((-16., -4., 8.)):
            car = dict(id=f'car-{i+1}', hp=100, owner=None, npc=True, parked=False,
                       route=0, kind='sedan', assetModel='grand-tourer', d=x+100.,
                       position=[x, .085, 0.], yaw=-math.pi/2, cruise=6., speed=5.,
                       steer=0., brake=False, indicator=0)
            reset_motion(car)
            traffic.cars[car['id']] = car

        cars = list(traffic.cars.values())
        passed = set()
        for tick in range(1, 401):
            # Production order: traffic reads the previous emergency pose,
            # then the ambulance checks the updated positions in the same tick.
            self.now = traffic.last = tick/20
            flow.begin_tick(world)
            flow.advance(self.now)
            for car in cars:
                flow.npc_step(world, car, .05, self.scene, self.now)
            medic.tick(self.now)
            self.assertIs(medic.patient, patient)
            self.assertEqual(medic.job, 1)
            shape = {**medic.collision_shape, **medic.bodyState}
            for i, car in enumerate(cars):
                p = car['position']
                self.assertFalse(car_intersects(medic.position, medic.yaw, p, car['yaw'], shape, car))
                for other in cars[:i]:
                    self.assertFalse(car_intersects(p, car['yaw'], other['position'], other['yaw'], car, other))
                if abs(p[0]-medic.position[0]) < .6:
                    self.assertGreater(p[2], 2.)
                    self.assertLess(car['speed'], 2.)
                    passed.add(car['id'])
            if medic.phase == 'loading':
                break

        self.assertEqual(medic.phase, 'loading')
        self.assertEqual(passed, set(traffic.cars))
        for car in cars:
            self.assertAlmostEqual(car['position'][2], 0., delta=.05)
            self.assertGreater(car['speed'], 3.)
            self.assertEqual(car['indicator'], 0)

    def test_tow_lane_and_live_clearance_rechecked_after_retry(self):
        tow = TowService.__new__(TowService)
        tow.traffic = self.world.traffic
        tow.parking, tow.unattended_since, tow.next_parking_scan = [], {}, 0.
        tow.bodyState = {}
        tow.collision_shape = service_vehicle_shape(self.world, 'tow-service')
        tow.station = dict(bay=[-21., 0., 0.], drop=[-27., 0., 0.])
        tow.position, tow.job = [-30., .085, 0.], 0
        wreck = dict(id='wreck', position=[15., .085, 0.], yaw=0., speed=0.,
                     explodedAt=0., towRetryAt=30.)
        blocker = dict(id='other', position=[-21., .085, 0.], yaw=1.2, speed=0.)
        tow.traffic.cars.update(wreck=wreck, other=blocker)
        self.assertFalse(tow.dispatch(self.world, 30.))
        blocker['position'][2] = 50.
        self.assertFalse(tow.dispatch(self.world, 29.99))
        self.assertTrue(tow.dispatch(self.world, 30.))
        self.assertIs(tow.search.grid.static, self.scene)
        p = [9., .085, 0.]
        self.assertTrue(tow.dynamic_clear(self.world, p, 0., parts=self.scene))
        self.door['bounds'][0][0] += 9.
        self.scene = IndexedScene(self.scene.zones[0], self.scene.zones[1].moved_doors(['leaf']))
        self.assertFalse(tow.dynamic_clear(self.world, p, 0., parts=self.scene))


class QueueTests(unittest.TestCase):
    def test_repeated_reverse_probe_rechecks_live_obstacles(self):
        checked = []
        blocked = {5}

        def occupied(world, car, p, yaw, parts, walkers):
            checked.append(p[2])
            return p[2] in blocked

        flow = TrafficFlow(SimpleNamespace(routes=[], last=0., occupied=occupied), {})
        car = dict(position=[0., .085, 0.], passBlocked=4.,
                   passTrail=[(z, [0., .085, z], 0.) for z in range(5, 0, -1)])
        for expected in ([1, 2, 3, 4, 5], [5]):
            checked.clear()
            flow.blocked_pass(None, car, .05, None)
            self.assertEqual(checked, expected)
            self.assertFalse(car.get('passRetreat'))
        blocked = {2}
        flow.blocked_pass(None, car, .05, None)
        self.assertFalse(car.get('passRetreat'))
        blocked.clear()
        checked.clear()
        flow.blocked_pass(None, car, .05, None)
        self.assertCountEqual(checked, range(1, 6))
        self.assertTrue(car['passRetreat'])
        self.assertEqual([point[0] for point in car['passPath']], list(range(1, 6)))

    def test_contact_cache_snapshots_mutable_hulls(self):
        hull = [[-1., -1.], [1., -1.], [1., 1.], [-1., 1.]]
        shape = dict(collisionShape=dict(size=[2., 1., 2.], hull=hull))
        p = [1.5, 0., 0.]
        other = footprint(p, 0., shape)
        self.assertEqual(planar_manifold(hull, other), (.5, (-1., 0.)))
        self.assertEqual(planar_manifold(other, hull), (.5, (1., 0.)))
        other.clear()
        self.assertEqual(len(footprint(p, 0., shape)), 4)
        hull[1][0] = hull[2][0] = .45
        self.assertIsNone(planar_manifold(hull, footprint(p, 0., shape)))
        self.assertEqual(footprint(p, 0., shape)[1][0], 1.95)
        p[0] = 1.
        self.assertAlmostEqual(planar_manifold(hull, footprint(p, 0., shape))[0], .45)


class NpcTrafficRecoveryTests(unittest.TestCase):
    def setUp(self):
        from free_traffic import Route
        terrain = Terrain()
        terrain.doc = {}
        self.traffic = Traffic(terrain, lambda: 0.)
        # A long straight on a real road loop, with no junction or queue to wait for.
        self.route = Route([[-110., 0.], [110., 0.], [110., 50.], [-110., 50.]])
        self.traffic.routes = [self.route]
        self.traffic.flow = TrafficFlow(self.traffic, terrain.doc)
        scene = SolidIndex([])
        self.world = SimpleNamespace(terrain=terrain, traffic=self.traffic, revision=1,
                                     _simulation_active=True, players={}, village=SimpleNamespace(npcs=[]),
                                     collision_solids=lambda: scene)

    def add_car(self, name, distance):
        from free_traffic import road_car
        x, z, yaw = self.route.sample(distance)
        car = road_car(name, 'sedan', 'grand-tourer', '#667785', [x, .085, z], yaw,
                       0, distance, 6., {'model': 1}, 0., None)
        self.traffic.cars[name] = car
        return car

    def tick(self, tick):
        before = {key: c['position'][:] for key, c in self.traffic.cars.items()}
        self.traffic.tick(self.world, tick/20)
        for key, p in before.items():
            self.assertLessEqual(math.dist(p, self.traffic.cars[key]['position']), .50,
                                 f'{key} jumped at tick {tick}')

    def assert_driving_on_route(self, car):
        self.assertIs(self.traffic.cars[car['id']], car)
        self.assertTrue(car['npc'])
        self.assertFalse(car['driverAway'])
        self.assertIsNone(car['abandoned'])
        self.assertGreater(car['speed'], 1.)
        self.assertGreater(car['d'], 90.)
        self.assertLess(math.dist(car['position'][::2], self.route.sample(car['d'])[:2]), .10)

    def check_separation(self, parked, gap=3.):
        rear = self.add_car('rear', 70.)
        front = self.add_car('front', 70. + gap)
        if parked:
            front.update(npc=False, parked=True, driverAway=True)
            front['position'][2] += 1.2
        original = front['position'][:], front['yaw']

        def penetration():
            contact = planar_manifold(footprint(rear['position'], rear['yaw'], rear),
                                      footprint(front['position'], front['yaw'], front))
            return contact[0] if contact else 0.

        depth = penetration()
        self.assertGreater(depth, .5)
        for tick in range(1, 15*20 + 1):
            self.tick(tick)
            if parked:
                self.assertEqual((front['position'], front['yaw']), original)
            if depth:
                previous = depth
                depth = penetration()
                self.assertLessEqual(depth, previous + 1.e-6)
            if not depth or tick >= 4*20:
                self.assertFalse(car_intersects(rear['position'], rear['yaw'], front['position'],
                                                front['yaw'], rear, front),
                                 'cars failed to separate or overlapped again')
        self.assert_driving_on_route(rear)
        if not parked:
            self.assert_driving_on_route(front)

    def test_overlapping_npcs_separate_and_resume_route(self):
        self.check_separation(parked=False)

    def test_deeply_overlapping_npcs_do_not_remain_side_by_side(self):
        for gap in (0., 1.):
            with self.subTest(gap=gap):
                self.check_separation(parked=False, gap=gap)

    def test_npc_clears_offset_parked_car_without_moving_it(self):
        self.check_separation(parked=True)

    def test_drivable_npc_rejoins_lane_after_contact_velocity_decays(self):
        car = self.add_car('deflected', 70.)
        z = car['position'][2]
        car.update(contactVelocity=[2., 4.], contactSpin=.5)
        for tick in range(1, 10*20 + 1):
            self.tick(tick)
            if tick == 20:
                self.assertGreater(abs(car['position'][2] - z), 1.)
            self.assertTrue(car['npc'])
            self.assertIsNone(car['abandoned'])
        self.assertFalse(car.get('contactVelocity'))
        self.assert_driving_on_route(car)

    def test_snow_queue_reverses_only_to_open_lane_after_another_car_moves(self):
        self.traffic.weather = dict(snow=1., cover=1.)
        middle = self.add_car('middle', 70.)
        parked = self.add_car('parked', 73.)
        parked.update(npc=False, parked=True, driverAway=True)
        rear = self.add_car('rear', 67.)
        origin = parked['position'][:]
        pairs = ((middle, parked), (rear, middle), (rear, parked))
        separated = set()
        for tick in range(1, 1201):
            self.tick(tick)
            self.assertEqual(origin, parked['position'])
            for i, (a, b) in enumerate(pairs):
                if not car_intersects(a['position'], a['yaw'], b['position'], b['yaw'], a, b):
                    separated.add(i)
                else:
                    self.assertNotIn(i, separated)
                    self.assertLess(tick, 100)
            if all(c['d'] > 90. and not c.get('passPath') for c in (rear, middle)):
                break
        for c in (rear, middle):
            self.assert_driving_on_route(c)

    def test_npc_gets_around_crosswise_parked_vehicle(self):
        rear = self.add_car('rear', 70.)
        car = self.add_car('parked', 72.)
        car.update(npc=False, parked=True, driverAway=True, yaw=car['yaw']+math.pi/2)
        original = car['position'][:], car['yaw']
        for tick in range(1, 401):
            self.tick(tick)
            self.assertEqual((car['position'], car['yaw']), original)
            if tick > 40:
                self.assertFalse(car_intersects(rear['position'], rear['yaw'],
                                                car['position'], car['yaw'], rear, car))
        self.assert_driving_on_route(rear)
