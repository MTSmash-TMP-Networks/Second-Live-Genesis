"""Regression checks for repeated queue contacts and live service planning."""
import math
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from free_traffic import (HospitalSolidIndex, SolidIndex, Traffic, ZonedSolidIndex,
                          footprint, planar_manifold, service_vehicle_shape)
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

    def test_tow_lane_and_live_clearance_rechecked_after_retry(self):
        tow = TowService.__new__(TowService)
        tow.traffic = self.world.traffic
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
