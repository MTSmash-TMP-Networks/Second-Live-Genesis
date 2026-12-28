"""Playable southern extension with stable old save indices and routes."""
from contextlib import closing
import json
import math
import sqlite3
import tempfile
import unittest

from free_terrain import N
from free_world import FreeWorld, SOUTH, shot_boundary
from game_accounts import DEFAULT_AVATAR


class CoastalDistrictTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.directory = root.name
        self.world = self.load()

    def load(self):
        w = FreeWorld(self.directory, lambda: 100., wall=lambda: 0.)
        w._simulation_active = True
        self.addCleanup(w.stop_simulation)
        return w

    def test_persistent_core_and_new_crater_reload(self):
        w = self.world
        with closing(sqlite3.connect(w.path)) as db:
            core = json.loads(db.execute('SELECT data FROM free_terrain').fetchone()[0])
        self.assertEqual(len(core['heights']), N*N)
        self.assertEqual(w.terrain.heights[:N*N], core['heights'])
        self.assertEqual(w.terrain.doc['roads'][:len(core['roads'])], core['roads'])
        self.assertEqual(len(w.terrain.heights), 301*N)
        w.blast_ground([48., 0., 310.])
        self.assertEqual(w.ground_blasts['marks'][0][-1], 'asphalt')
        self.assertLess(w.terrain.height(48, 310), -.5)
        self.assertGreater(w.terrain.craters.height(48, 310), .5)
        self.assertTrue(all(i >= N*N for i,_,_ in w.ground_blasts['vertices']))
        w.stop_simulation()
        reloaded = self.load()
        self.assertEqual(w.terrain.heights, reloaded.terrain.heights)
        self.assertEqual(w.terrain.doc['roads'], reloaded.terrain.doc['roads'])
        self.assertEqual(w.ground_blasts['vertices'], reloaded.ground_blasts['vertices'])

    def test_cross_old_boundary_and_hit_tower(self):
        w = self.world
        state = w.enter('visitor', dict(slot=1, nickname='Visitor', avatar=DEFAULT_AVATAR))
        self.assertEqual(state['terrain']['south'], SOUTH)
        row = w.players['visitor']
        row['position'] = [0., 0., 146.]
        for i in range(1,111):
            z = 146.+i*.2
            cmd = dict(position=[0.,w.terrain.height(0,z),z], yaw=math.pi, life=row['life'])
            self.assertFalse(w.update(row, cmd, row['move_at']+.1), cmd)
        self.assertEqual(row['position'][2], 168.)
        self.assertEqual(shot_boundary([0.,15.,149.], [0.,0.,1.], 500.), SOUTH-149.)
        self.assertGreater(w.traffic.water_depth(200.,310.), 4.)
        self.assertTrue(w.blocked([16.,0.,310.]))
        self.assertFalse(w.blocked([22.,0.,310.]))
        self.assertTrue(w.blocked([22.,47.,310.], airborne=True))
        shot,_ = w._trace_shot('visitor','rifle',[-16.,1.5,310.],[1.,0.,0.])
        self.assertAlmostEqual(shot['distance'], 32.-3.45*math.cos(math.pi/14), places=5)
        buildings = w.scene_packet()['buildings']
        self.assertTrue({o['id'] for o in w.harbor_parts} <= {o['id'] for o in buildings})

    def test_tapered_tower_hit_and_persistent_breach(self):
        from village_structure import prism_ray
        w=self.world
        group=w.world_damage.groups['harbor:11']
        part=group['parts'][0]
        # The old rectangular collider was hit even outside the taper.
        self.assertTrue(math.isinf(prism_ray([19.2,20.,290.],[0,0,1],part,100.)))
        self.assertFalse(w.blocked([19.1,20.,312.9],airborne=True))
        origin=[16.,20.,290.];direction=[0.,0.,1.]
        before=prism_ray(origin,direction,part,100.)
        self.assertGreater(before,17.)
        self.assertLess(before,18.)
        key,hp=w.world_damage.hit(part,130,'launcher',w.clock(),
                                  point=[16.,20.,290.+before])
        record=w.world_damage.fractures[key]
        self.assertGreater(hp,0)
        self.assertEqual(len(record['cuts']),5)
        after=prism_ray(origin,direction,w.world_damage.pieces[part['id']][0],100.)
        self.assertGreater(after,before+1.)
        self.assertAlmostEqual(prism_ray([16.,25.,290.],direction,part,100.),
                               prism_ray([16.,25.,290.],direction,w.world_damage.pieces[part['id']][0],100.))
        # Neither the rounded cut nor its collision changes on reload.
        w.stop_simulation();w=self.load()
        self.assertEqual(w.world_damage.fractures[key],record)
        part=w.world_damage.groups[key]['parts'][0]
        self.assertAlmostEqual(prism_ray(origin,direction,w.world_damage.pieces[part['id']][0],100.),after)
        # A normal repair clears the rounded opening with the same collider.
        self.assertTrue(w.world_damage.repair(key))
        self.assertNotIn(key,w.world_damage.fractures)
        self.assertAlmostEqual(prism_ray(origin,direction,part,100.),before)

    def test_hotel_pavement_handles_a_full_lobby_and_avoids_fire(self):
        from hotel_lobby import CAPACITY
        w = self.world
        hotel, = [b for b in w.terrain.doc['harbor']['buildings'] if b.get('role') == 'hotel']
        front = hotel['z'] - hotel['d']/2
        center = w.hotel_arrival()
        self.assertEqual(center, [hotel['x'], 0., front-2])
        self.assertTrue(w.blocked([hotel['x'], 0., front]))
        for i in range(CAPACITY):
            p = w.hotel_arrival()
            self.assertLess(abs(p[0]-hotel['x']), hotel['w']/2)
            self.assertTrue(front-4 <= p[2] <= front-1)
            self.assertFalse(w.blocked(p))
            self.assertTrue(all(math.dist(p, row['position']) >= .5 for row in w.players.values()))
            w.enter(str(i), dict(slot=i, nickname=str(i), avatar=DEFAULT_AVATAR),
                    arrival=p, deferred_snapshot=True)
            self.assertEqual(w.players[str(i)]['position'], p)
        w.players.clear()
        w.blast_fires.append((1, w.clock()-2, center, True))
        self.assertGreater(math.dist(w.hotel_arrival(), center), 2.)

    def test_pizzeria_aisle_and_hotel_bus_shelter_are_walkable(self):
        w = self.world
        # Walk from the pavement through the open storefront to the counter.
        for i in range(50):
            point = [23.34, 0., 250. + .2*i]
            self.assertFalse(w.blocked(point), point)
        for point in ([22.,0.,255.], [25.,0.,255.], [23.34,0.,260.5], [23.34,4.,256.]):
            self.assertTrue(w.blocked(point), point)
        for i in range(14):
            self.assertFalse(w.blocked([-3.8,0.,250. + .2*i]))
        for x,z in [(-3.8,253.55), (-5.5,252.65), (-2.1,252.65), (16.,251.2)]:
            self.assertTrue(w.blocked([x,0.,z]), (x,z))

    def test_all_new_roads_are_clear_and_graded(self):
        w = self.world
        traffic = w.traffic
        car = traffic.cars['car-1']
        # Probe static clearance with moving cars off the test section.
        traffic.cars = {car['id']:car}
        solids = w.collision_solids()
        roads = [r for r in w.terrain.doc['roads'] if r['id'].startswith('harbor-')]
        self.assertEqual(len(roads), 10)
        h = w.terrain.height
        for road in roads:
            for a,b in zip(road['points'], road['points'][1:]):
                length = math.dist(a,b)
                steps = math.ceil(length*2)
                dx,dz = (b[0]-a[0])/length,(b[1]-a[1])/length
                yaw = math.atan2(-dx,-dz)
                for i in range(steps+1):
                    x,z = a[0]+dx*i*length/steps,a[1]+dz*i*length/steps
                    y = h(x,z)
                    self.assertLess(abs(h(x+dx,z+dz)-h(x-dx,z-dz))/2, .12)
                    self.assertLess(abs(h(x+dz,z-dx)-h(x-dz,z+dx))/2, .05)
                    self.assertEqual(traffic.tire_surfaces.at(x,z), 'asphalt')
                    self.assertFalse(w.blocked([x,y,z], solids=solids), (x,z))
                    self.assertFalse(traffic.occupied(w,car,[x,y+.085,z],yaw,solids,False), (x,z))

    def test_civilian_circuit_in_both_directions(self):
        w = self.world
        t = w.traffic
        t.cars = {k:c for k,c in t.cars.items() if c['route'] in (4,5)}
        self.assertEqual({c['route'] for c in t.cars.values()}, {4,5})
        for route in t.routes[4:]:
            for i in range(math.floor(10*route.length)):
                x,z,yaw = route.sample(i*.1)
                u,v,_ = route.sample((i+1)*.1)
                self.assertGreater((x-u)*math.sin(yaw)+(z-v)*math.cos(yaw), 0.)
        distance = dict.fromkeys(t.cars, 0.)
        parts = t.static(w)
        for i in range(3200):
            t.last = 100.+(i+1)*.05
            t.flow.begin_tick(w)
            t.flow.advance(t.last)
            for key,car in t.cars.items():
                start = car['d']
                t.flow.npc_step(w,car,.05,parts,t.last)
                moved = (car['d']-start)%t.routes[car['route']].length
                self.assertLess(moved, .5)
                distance[key] += moved
        for key,car in t.cars.items():
            self.assertGreater(distance[key], t.routes[car['route']].length)
            self.assertEqual(car['hp'], 100)
