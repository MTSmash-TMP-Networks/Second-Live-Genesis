"""The workshop and taxi bay must leave a drivable public road to the base."""
import copy
import json
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing

from free_terrain import build_terrain, load_terrain
from free_world import FreeWorld, overlap
from world_capture import CaptureError


class MilitaryAccessTests(unittest.TestCase):
    def assert_access(self, world, z):
        doc = world.terrain.doc
        site = doc['frontier']['sites']['base']
        link = next(r for r in doc['roads'] if r['id'] == 'base-link')
        self.assertEqual([link['points'][0], link['points'][-1]], [[0, z], [42, z]])
        self.assertIn([0, z], doc['roadJunctions'])
        self.assertGreaterEqual(link['width'], 7.5)
        gate = next(p for p in site['parts'] if p[0] == 'gate-top')
        self.assertEqual(gate[3], z)
        self.assertGreaterEqual(gate[2], 4.4)
        station = world.traffic.service.station
        for parcel in (station, station['taxiParking']):
            self.assertFalse(overlap(*site['approach'], *parcel['bounds']))
        solids = world.collision_solids()
        self.assertTrue(world.maintenance.transport.install(100.))
        vehicles = world.traffic.cars
        for lane, yaw in ((1.75, -math.pi/2), (-1.75, math.pi/2)):
            for step in range(161):
                x = step*.25
                pos = [x, .085, z+lane]
                self.assertEqual(world.terrain.height(x, z+lane), 0.)
                self.assertFalse(world.blocked([x, 0., z+lane], solids=solids), pos)
                self.assertEqual(world.traffic.tire_surfaces.at(x, z+lane), 'asphalt', pos)
                for key in ('car-1', 'car-12'):
                    self.assertFalse(world.traffic.occupied(world, vehicles[key], pos, yaw, solids, False), (key, pos))
        self.assertEqual(world.traffic.tire_surfaces.at(51., 122.), 'yard')
        self.assertTrue(world.blocked([34.2, 0., z+5.], solids=solids))
        with self.assertRaisesRegex(CaptureError, 'Zufahrt'):
            world.validate_placement({'position': [11., 0., z]}, [24, 0, int(2*z)], [2, 2, 2], None)

    def test_both_lanes_on_foot_and_in_vehicles(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = FreeWorld(tmp, lambda: 100.)
            self.addCleanup(world.stop_simulation)
            self.assert_access(world, 122.)

    def test_upgrade_around_legacy_build(self):
        # The old road crossed a saved player structure. Migrate the gate
        # and its link together, without changing the saved grid or coast.
        doc = copy.deepcopy(build_terrain())
        doc['roadVersion'] = 2
        site = doc['frontier']['sites']['base']
        del site['approach']
        doc['roadJunctions'].remove([0, 122])
        road = next(r for r in doc['roads'] if r['id'] == 'base-link')
        road.update(width=6, points=[[0, 122], [34, 122]])
        block = [[15., 0., 120.], [3., 4., 4.]]
        airport = copy.deepcopy(doc['frontier']['sites']['airport'])
        with tempfile.TemporaryDirectory() as tmp:
            with closing(sqlite3.connect(tmp+'/free_world.sqlite3')) as db, db:
                db.execute('CREATE TABLE free_terrain (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
                db.execute('INSERT INTO free_terrain VALUES(1, ?)', (json.dumps(doc),))
                upgraded = load_terrain(db, [block]).doc
                self.assertEqual(upgraded['heights'], doc['heights'])
                self.assertEqual(upgraded['frontier']['sites']['airport'], airport)
                self.assertEqual(load_terrain(db, []).doc, upgraded)
            world = FreeWorld(tmp, lambda: 100.)
            self.addCleanup(world.stop_simulation)
            self.assert_access(world, 131.5)
