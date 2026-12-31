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
    def test_walker_preselection_preserves_exact_contacts_for_native_and_tilted_hulls(self):
        world=flat_world()
        sim=world.traffic
        sim.cars={}
        world.body_box=lambda p: ([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5])
        own=make_car('own',0.,0.)
        own['npc']=False
        p=own['position']
        for shape in (None,dict(size=[2.,1.7,4.],base=.12,hull=((-1.,-2.),(.9,-2.),(.8,2.),(-1.,1.7)))):
            if shape:own['collisionShape']=shape
            for pitch in (0.,.22):
                own.update(bodyPhysics=bool(pitch),pitch=pitch,roll=.1 if pitch else 0.)
                for yaw in (0.,.7,2.1):
                    for q in ([0.,.085,0.],[1.,.085,-1.],[2.5,.085,0.],[0.,3.,1.],[50.,.085,50.]):
                        with self.subTest(shape=bool(shape),pitch=pitch,yaw=yaw,q=q):
                            world.village.npcs=[dict(position=q,hp=100)]
                            expected=traffic.intersects(p,yaw,world.body_box(q),own)
                            self.assertEqual(sim.occupied(world,own,p,yaw,[],walkers=True),expected)
        world.village.npcs=[dict(position=[100.+i,0.,0.],hp=100) for i in range(25)]
        with patch.object(traffic,'intersects',wraps=traffic.intersects) as exact:
            self.assertFalse(sim.occupied(world,own,p,0.,[],walkers=True))
            self.assertEqual(exact.call_count,0)

    def test_live_broad_phase_uses_current_native_and_machine_dimensions(self):
        sim=flat_world().traffic
        car=make_car('native',15.,0.)
        machine=make_car('machine',0.,15.)
        machine.update(serviceMachine=True,width=2.,height=3.,length=16.)
        sim.cars={car['id']:car,machine['id']:machine}
        self.assertEqual(list(sim.nearby_cars([0.,0.,0.],0.)),[machine])
        car['collisionShape']={'size':[2.,2.,16.]}
        self.assertEqual(list(sim.nearby_cars([0.,0.,0.],0.)),[car,machine])
        car['collisionShape']['size'][2]=3.
        machine['length']=3.
        self.assertEqual(list(sim.nearby_cars([0.,0.,0.],0.)),[])

    def test_tighter_candidates_keep_all_exact_contacts_after_live_edits(self):
        import random
        rng=random.Random(92173)
        sim=flat_world().traffic
        own=make_car('own',0.,0.)
        native=make_car('native',0.,0.)
        native['collisionShape']=dict(size=[2.6,2.,5.],base=-.12,
            hull=([-1.3,-1.7],[.9,-2.5],[1.3,1.8],[-1.,2.2]))
        machine=make_car('machine',0.,0.)
        machine.update(serviceMachine=True,width=2.5,height=3.,length=8.)
        normal=make_car('normal',0.,0.)
        sim.cars={c['id']:c for c in (own,native,machine,normal)}
        for i in range(120):
            own.update(bodyPhysics=bool(i%2),pitch=rng.uniform(-.5,.5),roll=rng.uniform(-.5,.5))
            native['collisionShape']['hull'][2][0]=rng.uniform(.8,1.3)
            for c in (native,machine,normal):
                c.update(position=[rng.uniform(-7.,7.),rng.uniform(-.2,.6),rng.uniform(-7.,7.)],
                         yaw=rng.uniform(-math.pi,math.pi),bodyPhysics=bool(i%3),
                         pitch=rng.uniform(-.7,.7),roll=rng.uniform(-.7,.7),towed=(i%11==0))
            yaw=rng.uniform(-math.pi,math.pi)
            p=own['position']
            all_hits=[c['id'] for c in sim.cars.values() if c is not own and not c.get('towed')
                      and traffic.car_intersects(p,yaw,c['position'],c['yaw'],own,c)]
            candidates=list(sim.collision_candidates(p,traffic.collision_radius(own)+.12,own))
            hits=[c['id'] for c in candidates if traffic.car_intersects(p,yaw,c['position'],c['yaw'],own,c)]
            self.assertEqual(hits,all_hits)
            q=[rng.uniform(-5.,5.),.085,rng.uniform(-5.,5.)]
            box=([q[0]-.25,q[1]+.015,q[2]-.25],[.5,1.585,.5])
            self.assertEqual(sim.walk_blocked(q),
                any(not c.get('towed') and traffic.intersects(c['position'],c['yaw'],box,c)
                    for c in sim.cars.values()))

    def test_reused_solid_spans_match_fresh_index_and_preserve_order(self):
        def row(i,x,hp=100):return {'id':i,'bounds':[[x,0.,0.],[2.,2.,2.]],'hp':hp}
        original=[row('a',1.),row('b',14.),row('c',1.8)]
        previous=traffic.SolidIndex(original)
        # Reorder, delete, move across a cell boundary and add a new object.
        changed=[row('c',1.8,20),row('b',7.9),row('d',-1.)]
        fresh=traffic.SolidIndex(changed)
        with patch.object(traffic.SolidIndex,'_span',wraps=traffic.SolidIndex._span) as span:
            current=traffic.SolidIndex(changed,previous)
            self.assertEqual(span.call_count,2)
        for x in (-5.,0.,5.,8.,14.):
            self.assertEqual(list(current.nearby(x,-1.,x+3.,3.)),list(fresh.nearby(x,-1.,x+3.,3.)))
        self.assertEqual(list(previous.nearby(0.,-1.,4.,3.)),[original[0],original[2]])
        self.assertEqual(current[0]['hp'],20)

    def test_disjoint_native_extents_skip_polygon_sat_but_touching_hulls_still_test(self):
        c=dict(collisionShape=dict(size=[1.,1.7,8.],base=.12,hull=((-0.5,-4.),(.5,-4.),(.5,4.),(-.5,4.))))
        p=[0.,0.,0.]
        # Inside the broad diagonal check, but clearly outside the narrow body.
        with patch.object(traffic,'planar_manifold',wraps=traffic.planar_manifold) as exact:
            self.assertFalse(traffic.intersects(p,0.,([1.5,.1,-.25],[.5,1.6,.5]),c))
            self.assertFalse(traffic.car_intersects(p,0.,[2.,0.,0.],0.,c,c))
            self.assertEqual(exact.call_count,0)
            self.assertTrue(traffic.intersects(p,0.,([.25,.1,-.25],[.5,1.6,.5]),c))
            self.assertTrue(traffic.car_intersects(p,0.,[.8,0.,0.],0.,c,c))
            self.assertEqual(exact.call_count,2)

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


class EmergencyTrafficTests(unittest.TestCase):
    """Run the actual civilian controller against a moving dispatch."""

    def encounter(self, service, *, phase='pickup', manual=False, signal=None):
        from fire_service import SHAPE
        world = flat_world()
        sim = world.traffic
        car = make_car('civilian', 0., -20.)
        car.update(kind='sedan', d=20., speed=6., brake=False, indicator=0)
        sim.cars[car['id']] = car
        unit = make_car(service, 0., -2.)
        unit.update(speed=7., d=2., npc=not manual, owner=1 if manual else None,
                    blueLight=not manual or signal == 'blueLight',
                    siren=not manual or signal == 'siren')
        if service == 'ambulance':
            shape = traffic.service_vehicle_shape(world, service)
            unit.update(shape, kind=service)
            world.medical = sim.medical = SimpleNamespace(
                position=unit['position'], yaw=0., speed=unit['speed'], station={'id': 'hospital'},
                phase='idle' if manual else phase, path=[[0., .085, -100.]], hp=100,
                collision_shape=shape, manualCar=unit if manual else None)
            if not manual:
                # Automatic ambulances live outside the normal traffic map.
                return world, car, unit
        elif service in ('fire-engine-1', 'fire-engine-2'):
            unit.update(kind='fire-engine', assetModel='fire-engine', fireEngine=True,
                        collisionShape=SHAPE, fireDuty=None if manual else 'responding')
        elif service == 'tow-service':
            unit.update(traffic.service_vehicle_shape(world, service), kind=service, amberLight=True)
        else:
            unit.update(kind='suv', assetModel='luxury-suv', police=True, patrol=not manual,
                        patrolTarget=None if manual else [0., .085, -100.])
        sim.cars[service] = unit
        if manual:
            world.players[1] = dict(vehicle=service, vehicleRole='driver', position=unit['position'])
        return world, car, unit

    def drive(self, world, car, unit, ticks, obstacles=()):
        sim = world.traffic
        parts = traffic.SolidIndex(obstacles)
        history = []
        for _ in range(ticks):
            sim.last += traffic.STEP
            sim.flow.begin_tick(world)
            sim.flow.advance(sim.last)
            sim.flow.npc_step(world, car, traffic.STEP, parts, sim.last)
            history.append((car['position'][0], car['indicator'], car['speed']))
            for axis, direction in ((0, math.sin(unit['yaw'])), (2, math.cos(unit['yaw']))):
                unit['position'][axis] -= direction * unit['speed'] * traffic.STEP
            self.assertFalse(traffic.car_intersects(car['position'], car['yaw'],
                                                  unit['position'], unit['yaw'], car, unit))
            for obstacle in obstacles:
                self.assertFalse(traffic.vehicle_solid_intersects(
                    car['position'], car['yaw'], obstacle, car))
        return history

    def test_pull_right_for_each_dispatch_then_merge_after_it_passes(self):
        for service, phase in [('ambulance', 'pickup'), ('ambulance', 'transport'),
                               ('police-patrol-1', None), ('fire-engine-1', None)]:
            with self.subTest(service=service, phase=phase):
                world, car, unit = self.encounter(service, phase=phase)
                frames = self.drive(world, car, unit, 180)
                offsets, indicators, speeds = zip(*frames)
                self.assertGreater(max(offsets), 1.)
                self.assertIn(1, indicators[:40])
                self.assertIn(-1, indicators[indicators.index(1)+1:])
                self.assertLess(min(speeds), car['cruise'])
                self.assertLess(max(abs(b-a) for a, b in zip((0., *offsets), offsets)), .3)
                self.assertAlmostEqual(offsets[-1], 0., delta=.05)
                self.assertEqual(indicators[-1], 0)
                self.assertGreater(speeds[-1], 3.)
                self.assertLess(unit['position'][2], car['position'][2])

    def test_patrol_joining_pursuit_merges_back_without_yielding_to_itself(self):
        world, car, unit = self.encounter('police-patrol-1')
        car.update(kind='suv', assetModel='luxury-suv', police=True, patrol=True)
        self.drive(world, car, unit, 15)
        shift = car['position'][0]
        self.assertGreater(shift, 1.)
        # The first patrol stops. Only the newly dispatched car signals now.
        unit.update(patrolHalt=True, speed=0.)
        car.update(patrolTarget=unit['patrolTarget'], blueLight=True, siren=True)
        frames = self.drive(world, car, unit, 120)
        offsets = [shift] + [x for x, _, _ in frames]
        self.assertTrue(all(0. <= a-b < .3 for a, b in zip(offsets, offsets[1:])))
        self.assertAlmostEqual(offsets[-1], 0., delta=.05)
        self.assertNotIn('_yield', car)
        self.assertGreater(car['speed'], 5.)

    def test_manual_blue_light_or_siren_each_give_priority(self):
        for service in ('police-station-1', 'fire-engine-2', 'ambulance'):
            for signal in ('blueLight', 'siren'):
                with self.subTest(service=service, signal=signal):
                    world, car, unit = self.encounter(service, manual=True, signal=signal)
                    self.drive(world, car, unit, 32)
                    self.assertGreater(car['position'][0], .6)

    def test_inactive_towed_or_amber_only_vehicles_do_not_clear_a_lane(self):
        for service, options, changes in [
                ('ambulance', dict(phase='idle'), dict(speed=0.)),
                ('ambulance', dict(phase='loading'), dict(speed=0.)),
                ('police-patrol-1', {}, dict(patrolTarget=None, blueLight=False, siren=False)),
                ('police-patrol-1', {}, dict(patrolHalt=True, siren=False, speed=0.)),
                ('police-patrol-1', {}, dict(towed=True)),
                ('fire-engine-1', {}, dict(fireDuty='spraying', siren=False, speed=0.)),
                ('ambulance', dict(manual=True), {}),
                ('tow-service', dict(manual=True), {})]:
            with self.subTest(service=service, options=options, changes=changes):
                world, car, unit = self.encounter(service, **options)
                unit.update(changes)
                if not unit['speed']:
                    unit['position'][2] = -11.  # Even stationary units are close enough to matter.
                if service == 'ambulance':
                    world.medical.speed = unit['speed']
                    world.medical.path = []
                frames = self.drive(world, car, unit, 32)
                self.assertTrue(all(x == 0. and indicator == 0 and speed == 6.
                                    for x, indicator, speed in frames))

    def test_blocked_shoulder_does_not_send_car_through_wall(self):
        world, car, unit = self.encounter('ambulance')
        wall = dict(id='wall', bounds=[[1.35, 0., -80.], [1., 3., 80.]])
        frames = self.drive(world, car, unit, 32, [wall])
        self.assertLess(min(speed for _, _, speed in frames), car['cruise'])
        self.assertLess(car['position'][2], -23.)  # Keep rolling along the free lane.

    def test_pedestrian_on_shoulder_is_not_pushed_out_of_the_way(self):
        world, car, unit = self.encounter('police-patrol-1')
        world.body_box = lambda p: ([p[0]-.25, p[1]+.015, p[2]-.25], [.5, 1.585, .5])
        walker = dict(slot=-101, position=[2.5, 0., -23.], hp=100)
        world.village.npcs.append(walker)
        self.drive(world, car, unit, 32)
        self.assertEqual(walker['hp'], 100)
        self.assertEqual(walker['position'], [2.5, 0., -23.])
        self.assertFalse(traffic.intersects(car['position'], car['yaw'],
                                            world.body_box(walker['position']), car))

    def test_crossing_patrol_keeps_intersection_clear_then_releases_car(self):
        world, car, unit = self.encounter('police-patrol-1')
        unit.update(position=[-14., .085, -32.], yaw=-math.pi/2, patrolTarget=[60., .085, -32.])
        self.drive(world, car, unit, 40)
        self.assertGreater(car['position'][2], -29.)
        self.drive(world, car, unit, 90)
        self.assertLess(car['position'][2], -32.)

    def test_stopped_blue_light_car_does_not_hold_cross_traffic_forever(self):
        world, car, unit = self.encounter('police-station-1', manual=True, signal='blueLight')
        unit.update(position=[-10., .085, -32.], yaw=-math.pi/2, speed=0.)
        self.drive(world, car, unit, 38)
        self.assertGreater(car['position'][2], -29.)
        self.drive(world, car, unit, 140)
        self.assertLess(car['position'][2], -32.)

    def test_opposing_driver_uses_own_right_and_resumes(self):
        world, car, unit = self.encounter('fire-engine-1')
        unit.update(position=[0., .085, -48.], yaw=math.pi)
        frames = self.drive(world, car, unit, 160)
        self.assertGreater(max(x for x, _, _ in frames), 2.)
        self.assertGreaterEqual(min(x for x, _, _ in frames), 0.)
        self.assertAlmostEqual(car['position'][0], 0., delta=.05)
        self.assertGreater(car['speed'], 3.)
