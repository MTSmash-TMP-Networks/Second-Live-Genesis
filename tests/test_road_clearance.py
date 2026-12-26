"""Conservative terrain and static bounds used by NPC driving probes."""
import math
import random
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from free_terrain import CONFIG, H, N, STEP, Terrain
from free_traffic import (HospitalSolidIndex, SolidIndex, Traffic, ZonedSolidIndex,
                          _road_envelope, car_bounds, vehicle_ground)


def terrain():
    return Terrain(dict(version=CONFIG['version'], heights=[0]*(N*N), lakes=[]))


def scene(*parts):
    return ZonedSolidIndex(SolidIndex(parts), HospitalSolidIndex([]))


class RoadClearanceTests(unittest.TestCase):
    def test_removing_and_repairing_ground_revokes_clearance(self):
        field = terrain()
        center = int(H / STEP)*(N+1)
        self.assertTrue(field.gentle_road(.1, -.5))
        field.set_height(center, -75)
        self.assertFalse(field.gentle_road(.1, -.5))
        field.set_height(center, 0)
        self.assertTrue(field.gentle_road(.1, -.5))
        field.heights[center] = -78
        field.set_blast_vertices([[center, 0, -78]])
        self.assertFalse(field.gentle_road(.1, -.5))
        field.heights[center] = 0
        field.set_blast_vertices([])
        self.assertTrue(field.gentle_road(.1, -.5))
        self.assertFalse(field.gentle_road(-H, 0.))

    def test_tile_edges_and_tilted_hulls(self):
        shape = dict(size=(2., 1.8, 5.), base=-.08,
                     hull=((-1., -2.5), (1., -2.5), (1., 2.5), (-1., 2.5)))
        self.assertTrue(_road_envelope(**shape))
        self.assertFalse(_road_envelope(**dict(shape, size=(.4, 1., 4.))))
        self.assertFalse(_road_envelope(**dict(shape, hull=((-1., 5.), (1., 5.), (1., -5.)))))
        field = terrain()
        rng = random.Random(109)
        for i in range(len(field.heights)):
            field.heights[i] = rng.randrange(-30, 31)
        for _ in range(250):
            p = [rng.uniform(-125., 125.), 0., rng.uniform(-125., 125.)]
            yaw = rng.uniform(-math.pi, math.pi)
            c = dict(collisionShape=shape, bodyPhysics=True, pitch=rng.uniform(-2., 2.),
                     roll=rng.uniform(-2., 2.))
            b, s = car_bounds(p, yaw, c)
            for i in (0, 2):
                self.assertGreater(b[i], p[i]-4.)
                self.assertLess(b[i]+s[i], p[i]+4.)
            self.assertTrue(field.gentle_road(p[0], p[2]))
            grade, cross, rough, points = vehicle_ground(field, p, yaw, c)
            self.assertLess(abs(grade), 1.15)
            self.assertLess(abs(cross), .85)
            self.assertLess(rough, .72)
            self.assertTrue(all(math.dist(q, p) < 4. for q in points))

    def test_clear_cell_still_checks_live_traffic_water_and_scene_edits(self):
        t = Traffic.__new__(Traffic)
        t.terrain = terrain()
        t.service = t.medical = None
        car = {'id': 'probe', 'position': [-.01, .1, -.01], 'yaw': .24}
        t.cars = {car['id']: car}
        t._road_cars = {id(car)}
        index = scene()
        def blocked():
            return t.occupied(SimpleNamespace(), car, car['position'], car['yaw'], index, walkers=False)
        with patch('free_traffic.vehicle_ground', side_effect=AssertionError('redundant grade probe')), \
                patch('free_traffic.car_bounds', side_effect=AssertionError('redundant chassis projection')):
            self.assertFalse(blocked())
        t.cars['new'] = dict(car, id='new')
        self.assertTrue(blocked())
        del t.cars['new']
        t.terrain.doc['lakes'] = [dict(x=0., z=0., rx=1., rz=1., level=2.)]
        self.assertTrue(blocked())
        t.terrain.doc['lakes'] = []
        wall = dict(id='wall', bounds=([-.1, .1, 0.], [1., 2., 1.]))
        index.replace_from(scene(wall))
        self.assertTrue(blocked())
        index[:] = []
        self.assertFalse(blocked())
        car['position'][0] = 149.
        self.assertTrue(blocked())
