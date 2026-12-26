"""A stopped car or pedestrian must not strand the sole repair team."""
import math
import tempfile
import unittest

from free_traffic import intersects, vehicle_dimensions
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR


class RepairVanRoutes(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.w = w = FreeWorld(tmp.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('witness',dict(slot=1,nickname='Witness',avatar=DEFAULT_AVATAR))
        w.maintenance.tick(self.now)
        self.van = w.maintenance.transport
        self.car = self.van.car
        self.player = w.players['witness']

    def block_return(self):
        # A player steps into an already planned return path on Hotel Road.
        van = self.van
        self.car.update(position=[0.,.085,128.],yaw=0.)
        van.phase = 'returning'
        van.returning = True
        van.home = [0.,.085,108.]
        van.path = [van.home[:]]
        van.seat_state()
        self.player['position'] = [0.,0.,117.]

    def step(self):
        self.now += .05
        prev = self.car['position'][:]
        self.van.tick(self.now)
        self.assertLess(math.dist(self.car['position'],prev),.3)
        self.assertFalse(intersects(self.car['position'],self.car['yaw'],
                                    self.w.body_box(self.player['position']),self.car))

    def test_returning_van_backs_out_of_grid_deadlock_and_detours(self):
        self.block_return()
        reversed_once = False
        for _ in range(400):
            self.step()
            if self.car['speed'] < 0:
                reversed_once = True
                self.assertEqual(self.car['gear'],-1)
            if self.van.phase == 'idle':break
        self.assertTrue(reversed_once)
        self.assertEqual(self.van.phase,'idle')
        self.assertLess(math.dist(self.car['position'],self.van.home),.05)

    def test_new_obstacle_behind_van_invalidates_reverse_route(self):
        self.block_return()
        for _ in range(150):
            self.step()
            if self.van.backing:break
        self.assertTrue(self.van.backing)
        # Start just beyond the rear bumper of the actual service vehicle.
        rear = self.car['position'][2]+vehicle_dimensions(self.car)[2]/2
        self.player['position'] = [0.,0.,rear+.45]
        self.assertFalse(intersects(self.car['position'],self.car['yaw'],
                                    self.w.body_box(self.player['position']),self.car))
        for _ in range(20):
            self.step()
            if not self.van.backing:break
        self.assertFalse(self.van.backing)
        self.assertEqual(self.car['speed'],0.)
        self.assertTrue(self.car['brake'])

    def test_short_walk_from_depot_needs_no_vehicle_plan_in_either_direction(self):
        w = self.w
        # A shallow patch can be reached on foot. A deep crater needs
        # the truck to reposition within reach of its rear attachment.
        w.blast_ground([0.,1.15,106.])
        site, = w.crater_jobs()
        self.assertFalse(w.maintenance.heavy_patch({'source':'crater','job':site}))
        self.now = site['ready']
        phases = set()
        for _ in range(750):
            self.step()
            for n in self.van.members:
                if n in w.village.npcs:
                    w.maintenance.step(n,self.now,.05)
            phases.add(self.van.phase)
            self.assertIsNone(self.van.search)
            self.assertEqual(self.car['position'],self.van.home)
            if self.van.phase == 'idle' and not w.ground_blasts['marks']:break
        self.assertIn('working',phases)
        self.assertFalse(w.ground_blasts['marks'])
        self.assertEqual(self.van.phase,'idle')
        self.assertTrue(self.van.aboard())
