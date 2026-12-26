"""Regression tests for the vehicle broad phase and bounded NPC look-ahead."""
import json
import math
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import free_traffic as traffic
from traffic_flow import TrafficFlow
from vehicle_handling import reset_motion


def flat_world():
    terrain = SimpleNamespace(doc={}, height=lambda x, z: 0., water=lambda x, z: 0.)
    sim = traffic.Traffic(terrain, lambda: 0.)
    sim.routes = [SimpleNamespace(length=200., sample=lambda d: (0., -d, 0.))]
    sim.flow = TrafficFlow(sim, {})
    return SimpleNamespace(traffic=sim, players={}, revision=0, village=SimpleNamespace(npcs=[]))


def make_car(i, x, z):
    c = dict(id=i, hp=100, owner=None, position=[x, .085, z], yaw=0., npc=True,
             route=0, d=0., cruise=6., speed=0., steer=0., parked=False, assetModel='grand-tourer')
    reset_motion(c)
    return c


class TrafficPerformanceTests(unittest.TestCase):
    def test_warning_corridor_matches_projected_hull_during_a_slide(self):
        sim = flat_world().traffic
        c = make_car(1, -24.23, 18.001)
        c.update(yaw=1.36, contactVelocity=(3.1,-.8),
                 collisionShape=dict(size=[2.,1.7,4.], hull=((-1.,-2.),(.9,-2.),(.8,2.),(-1.,1.7))))
        sim.cars={1:c}
        for heading in (0., .87, -2.57):
            c['yaw']=heading
            p, _, _, f, side, _, *limits = sim.moving_vehicle_corridors()[0]
            poly=traffic.footprint(p,heading,c)
            expected=[]
            for dx,dz in (f,side):
                projected=[(x-p[0])*dx+(z-p[2])*dz for x,z in poly]
                expected.extend([min(projected),max(projected)])
            self.assertEqual(limits,expected)

    def test_native_hull_is_shared_without_projecting_a_polygon_for_bounds(self):
        hull = tuple((math.cos(i*math.pi/16), 2.*math.sin(i*math.pi/16)) for i in range(32))
        c = dict(collisionShape=dict(size=[2., 1.7, 4.], base=.08, hull=hull))
        p = [-12.5, .15, 11.]
        for yaw in (0., .45, math.pi/2, -2.72):
            frame = traffic.chassis_frame(p, yaw, c)
            self.assertIs(traffic._frame_key(frame)[2], hull)
            poly = traffic.footprint(p, yaw, c)
            xs, zs = zip(*poly)
            exact = [[min(xs), p[1]+.08, min(zs)], [max(xs)-min(xs), 1.7, max(zs)-min(zs)]]
            with patch.object(traffic, '_project_outline', side_effect=AssertionError):
                result = traffic.car_bounds(p, yaw, c)
                self.assertEqual(result, exact)
                result[0][0] = 100.
                self.assertEqual(traffic.car_bounds(p, yaw, c), exact)
            # A wire round trip restores mutable arrays with identical physics.
            self.assertEqual(traffic.car_bounds(p, yaw, json.loads(json.dumps(c))), exact)

    def test_upright_bounds_follow_edits_to_mutable_points_and_position(self):
        for container in (list, tuple):
            hull = container([[-1., -2.], [1., -2.], [1., 2.], [-1., 2.]])
            shape = dict(size=[2., 1.7, 4.], base=.08, hull=hull)
            c, p = dict(collisionShape=shape), [0., 0., 0.]
            self.assertEqual(traffic.car_bounds(p, 0., c), [[-1., .08, -2.], [2., 1.7, 4.]])
            hull[1][0] = 1.25
            self.assertEqual(traffic.car_bounds(p, 0., c)[1][0], 2.25)
            p[0], p[1], shape['base'] = 1., 2., .125
            self.assertEqual(traffic.car_bounds(p, 0., c)[0], [0., 2.125, -2.])

    def test_traffic_stops_at_road_crew_then_resumes_even_in_snow(self):
        for weather in (None,{'rain':1.},{'cover':1.}):
            world=flat_world()
            sim=world.traffic
            sim.weather=weather
            car=make_car('approaching',0.,0.)
            car.update(speed=6.,passRetry=100.)
            sim.cars={car['id']:car}
            zone=dict(x=0.,z=-24.,radius=3.65)
            world.maintenance=SimpleNamespace(road_work=lambda now:zone)
            sim.flow.begin_tick(world)
            for i in range(120):
                sim.flow.npc_step(world,car,.05,[],i*.05)
            self.assertTrue(car['brake'])
            self.assertEqual(car['speed'],0.)
            self.assertTrue(8.<car['position'][2]-zone['z']<10.)
            inside=make_car('leaving',0.,-23.)
            self.assertIsNone(sim.flow.work_limit(inside,.05,inside['yaw']))
            self.assertIsNone(sim.flow.work_limit(car,.05,math.pi))
            self.assertIsNone(sim.flow.work_limit(make_car('other',16.,-15.),.05,0.))
            zone=None
            sim.flow.begin_tick(world)
            for i in range(120):sim.flow.npc_step(world,car,.05,[],6.+i*.05)
            self.assertLess(car['position'][2],-24.)

    def test_far_cars_do_not_run_hull_tests_and_shoves_are_immediately_visible(self):
        world = flat_world()
        sim = world.traffic
        sim.cars = {i: make_car(i, 30.+i*5, 0.) for i in range(18)}
        own = make_car('driver', 0., 0.)
        p = own['position']
        with patch.object(traffic, 'car_intersects', wraps=traffic.car_intersects) as pair, \
                patch.object(traffic, 'intersects', wraps=traffic.intersects) as walker:
            self.assertFalse(sim.occupied(world, own, p, 0., [], walkers=False))
            self.assertFalse(sim.walk_blocked(p))
            self.assertEqual((pair.call_count, walker.call_count), (0, 0))
            # The pose can change without advancing the clock or replacing a row.
            other = sim.cars[7]
            other['position'][0] = .4
            self.assertTrue(sim.occupied(world, own, p, 0., [], walkers=False))
            self.assertTrue(sim.walk_blocked(p))
            self.assertFalse(sim.walk_blocked(p, ignore=7))
            self.assertEqual((pair.call_count, walker.call_count), (1, 1))
            other['towed'] = True
            self.assertFalse(sim.occupied(world, own, p, 0., [], walkers=False))
            self.assertFalse(sim.walk_blocked(p))

    def test_tilted_projection_cache_uses_the_full_pose_and_hull(self):
        hull = [[-1., -2.], [1., -2.], [1., 2.], [-1., 2.]]
        c = dict(bodyPhysics=True, pitch=.2, roll=-.1,
                 collisionShape=dict(base=-.06, size=[2., 1.7, 4.], hull=hull))
        p = [.5, .15, -1.5]
        for x, pitch, extent in ((.5, .2, 1.), (.5, .2, 1.), (1., .2, 1.),
                                  (1., .45, 1.), (1., .45, 1.6)):
            p[0], c['pitch'], hull[2][0] = x, pitch, extent
            frame = traffic.chassis_frame(p, .63, c)
            spans = [traffic.chassis_span(frame, axis) for axis in traffic.WORLD_AXES]
            expected = [[a for a, _ in spans], [b-a for a, b in spans]]
            bounds = traffic.car_bounds(p, .63, c)
            self.assertEqual(bounds, expected)
            bounds[0][0] = 100.  # callers can mutate returned bounds
            self.assertEqual(traffic.car_bounds(p, .63, c), expected)

    def test_slower_queue_keeps_final_suspension_probe_and_nearby_hazard(self):
        for weather in (None, {'rain': 1.}, {'cover': 1.}):
            for stop in (False, True):
                world = flat_world()
                sim = world.traffic
                sim.weather = weather
                c = make_car('follower', 0., 0.)
                c.update(speed=3., eventStop=stop, passRetry=4.)
                # Gap gives a small positive target in all weather conditions.
                leader = make_car('leader', 0., -7.5)
                sim.cars = {c['id']: c, leader['id']: leader}
                probes = []

                def occupied(world, car, p, yaw, parts, walkers):
                    probes.append(p[2])
                    return p[2] == -1.

                with patch.object(sim, 'occupied', side_effect=occupied):
                    sim.flow.npc_step(world, c, .05, [], 1.)
                self.assertEqual(probes[:-1], [] if stop else [-1.])
                self.assertEqual(probes[-1], c['position'][2])
                self.assertTrue(c['bodyPhysics'] and c['brake'])
                self.assertAlmostEqual(c['speed'], 3.-9.*sim.adhesion*.05)

    def test_model_axes_match_the_direct_3d_projection(self):
        hull = [[-.95, -2.], [.95, -2.], [1., -1.9], [1., 1.9], [.95, 2.],
                [-.95, 2.], [-1., 1.9], [-1., -1.9]]
        for angle in (.1, 1.3, -2.9):
            c = dict(bodyPhysics=True, pitch=angle*.12, roll=-angle*.21,
                     collisionShape=dict(base=.1, size=[2., 1.6, 4.], hull=hull))
            frame = traffic.chassis_frame([0., .085, 0.], angle, c)
            x, y, z = frame[1]
            expected = [y]
            for i, a in enumerate(hull):
                b = hull[(i+1) % len(hull)]
                dx, dz = b[0]-a[0], b[1]-a[1]
                edge = tuple((dx*u+dz*v)/math.hypot(dx, dz) for u, v in zip(x, z))
                if not any(abs(traffic.dot3(edge, e)) > 1.-1e-9 for e in expected):
                    expected.append(edge)
            self.assertEqual(traffic.frame_edges(frame), tuple(expected))
