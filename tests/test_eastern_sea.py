"""The coast extends physical movement without expanding the building grid."""
import math
import tempfile
import unittest

from frontier import COAST, SITES, ensure_frontier, interpolate
from free_world import EAST, FreeWorld, grid_box, shot_boundary
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class EasternSeaTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.world = FreeWorld(root.name, lambda: 100., wall=lambda: 0.)
        self.addCleanup(self.world.stop_simulation)
        self.world._simulation_active = True

    def test_from_beach_to_cliff_and_back(self):
        w = self.world
        state = w.enter('swimmer', dict(slot=1, nickname='Visitor', avatar=DEFAULT_AVATAR))
        self.assertEqual(state['terrain']['frontier']['east'], EAST)
        row = w.players['swimmer']
        row['position'] = [131., w.terrain.height(131., 0.), 0.]
        for start, end, dx in ((131., EAST-.4, .2), (EAST-.4, 131., -.2)):
            for step in range(1, round((end-start)/dx)+1):
                x = round(start+step*dx, 3)
                y = max(w.terrain.height(x, 0.), w.terrain.water(x, 0.)-1.37)
                command = dict(position=[x, y, 0.], yaw=0., life=row['life'])
                self.assertFalse(w.update(row, command, row['move_at']+.1), command)
            self.assertEqual(row['position'][0], end)
        self.assertTrue(w.blocked([EAST-.2, -.5, 0.]))
        self.assertFalse(w.blocked([200., -.5, 149.8]))
        self.assertTrue(w.blocked([200., -.5, 449.8]))
        self.assertTrue(w.blocked([-149.8, 1., 0.]))
        with self.assertRaises(CaptureError):
            grid_box([300, 0, 0], [1, 1, 1])

    def test_water_and_shots_across_former_east_face(self):
        w = self.world
        east = [1., 0., 0.]
        self.assertEqual(shot_boundary([148., 1., 0.], east, 300.), EAST-148.)
        self.assertEqual(shot_boundary([220., 1., 0.], [0., 0., -1.], 300.), 150.)
        self.assertEqual(shot_boundary([-148., 1., 0.], [-1., 0., 0.], 30.), 2.)
        shot, _ = w._trace_shot('visitor', 'rifle', [148., 1., 0.], east)
        self.assertAlmostEqual(shot['distance'], EAST-148.)
        self.assertGreater(w.traffic.water_depth(200., 0.), 4.)
        self.assertFalse(w.terrain.water(EAST+.1, 0.))

    def test_water_entry_follows_channel_and_seabed(self):
        w = self.world
        traffic = w.traffic
        static = traffic.static(w)
        for car_id, x, z in (('car-1', 139., 0.), ('car-2', -42., -83.)):
            car = traffic.cars[car_id]
            depth = traffic.water_depth(x, z)
            self.assertTrue(.35 <= depth < 1.)
            self.assertTrue(traffic.begin_sink(w, car, [x, .1, z], 0., 4., 100., static))
            for step in range(95):
                traffic.sink_step(w, car, .05, 100.+step*.05, static)
                self.assertGreater(traffic.water_depth(car['position'][0], car['position'][2]), .12)
            self.assertIsNotNone(car['sunkAt'])
            self.assertGreater(car['sinkDepth'], depth+.5)
        self.assertFalse(traffic.occupied(w, car, [151., -.5, 0.], 0., static,
                                          walkers=False, allow_water=True))
        self.assertTrue(traffic.occupied(w, car, [EAST-.6, -.5, 0.], 0., static,
                                         walkers=False, allow_water=True))

    def test_airport_bridge_and_base_gate_are_passable(self):
        w = self.world
        solids = w.collision_solids()
        car = w.traffic.cars['car-1']
        for route, yaw in (([(0., -75-j*.5) for j in range(84)], 0.),
                           ([(j*.25, 122.) for j in range(174)], -math.pi/2)):
            for x, z in route:
                y = w.terrain.height(x, z)
                self.assertFalse(w.blocked([x, y, z], solids=solids), (x, z))
                self.assertFalse(w.traffic.occupied(w, car, [x, y+.085, z], yaw, solids, False), (x, z))

    def test_channel_reaches_sea_and_bridge_is_dry(self):
        terrain = self.world.terrain
        for x in range(-150, 151):
            z = interpolate(COAST['river'], x)
            if abs(x) > 6:
                self.assertGreater(terrain.water(x, z), terrain.height(x, z), (x, z))
        self.assertGreater(terrain.height(0., -90.), COAST['level'])

    def test_saved_ground_and_occupied_plots_survive_upgrade(self):
        doc = dict(half=150, step=2, heights=[72]*(151**2))
        block = [[-44, 0, -88], [4, 3, 4]]
        site = next(iter(SITES))
        self.assertTrue(ensure_frontier(doc, [block, SITES[site]['bounds']]))
        self.assertNotIn(site, doc['frontier']['sites'])
        self.assertEqual(doc['heights'][32*151+54], 72)
        self.assertEqual(doc['heights'][75*151+75], 72)
        self.assertLess(doc['heights'][34*151], 0)
        self.assertFalse(ensure_frontier(doc, []))
