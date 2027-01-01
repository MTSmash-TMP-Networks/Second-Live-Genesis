"""Public entry, equipment, vehicle clearances and saved plots in Free World."""
import tempfile
import sqlite3
import json
import math
from pathlib import Path
import unittest

from fire_station import choose_fire_station, fire_solids, station_at
from free_traffic import vehicle_solid_intersects
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from village import overlap
from world_capture import CaptureError


class FireStationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.world = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        self.site = w.fire_station
        self.x, _, self.z = self.site['origin']

    def test_enter_from_street_walk_behind_dispatch_and_visit_garage(self):
        w = self.world
        start = w.enter('visitor', dict(slot=0, nickname='Visitor', avatar=DEFAULT_AVATAR))
        self.assertEqual(start['terrain']['fireStation'], self.site)
        parts = [p for p in start['sceneCollision']['buildings'] if p.get('kind') == 'fire-station']
        self.assertEqual(parts, w.fire_parts)
        self.assertEqual(self.site['apron'], w.village.fire_apron)
        self.assertEqual(parts[0]['bounds'], self.site['apron'])
        self.assertTrue(parts[0]['vehicleSurface'])
        row = w.players['visitor']
        row['position'] = [-3., 0., self.site['entrance'][2]]
        # No jump, teleport or collision exemption at the entrance. Walk
        # through the internal doorway and back out along the clear sidewalk.
        path = [(-17, -6), (-17, -3.2), (-23, -3.2), (-23, -7.5), (-23, -3.2),
                (-20, -3.2), (-20, 6), (-23, 6), (-20, 6), (-20, -3.2),
                (-17, -3.2), (-17, -6), (-3, -6)]
        for x, offset in path:
            old = row['position'][:]
            for i in range(1, 49):
                px = old[0] + (x-old[0])*i/48
                pz = old[2] + (self.z+offset-old[2])*i/48
                p = [px, w.village.walk_height(px, pz), pz]
                self.now += .08
                self.assertFalse(w.update(row, dict(life=row['life'], position=p, yaw=0.), self.now), p)
        self.assertEqual(row['position'], [-3., 0., self.z-6])

    def test_two_clear_vehicle_paths(self):
        w = self.world
        self.assertEqual(len(self.site['parking']), 2)
        for i, bay in enumerate(self.site['parking'], 1):
            car = w.traffic.cars['fire-engine-'+str(i)]
            self.assertEqual(car['position'], bay['position'])
            self.assertEqual(w.traffic.tire_surfaces.at(car['position'][0], car['position'][2]), 'yard')
            for n in range(40):
                p = [self.x+n*.5, .085, car['position'][2]]
                for part in w.fire_parts:
                    self.assertFalse(vehicle_solid_intersects(p, bay['yaw'], part, car), (n, part))

    def test_glazing_equipment_and_placement(self):
        w = self.world
        for role in ('rear', 'glass', 'wall', 'dispatch', 'bench', 'lockers', 'rack', 'reels'):
            part = next(p for p in w.fire_parts if p['id'].startswith('firehouse:'+role+':'))
            b, s = part['bounds']
            self.assertTrue(w.blocked([b[0]+s[0]/2, .06, b[2]+s[2]/2]), role)
        hit, contact = w._trace_shot('visitor', 'rifle', [-13., 1.3, self.z-8.5], [-1., 0., 0.])
        self.assertEqual(contact.kind, 'world')
        self.assertAlmostEqual(hit['distance'], 2.05)
        with self.assertRaisesRegex(CaptureError, 'Feuerwehr'):
            w.validate_placement({'position': self.site['entrance']}, [-30, 1, int(2*self.z-12)], [1, 1, 1], None)

    def test_plot_selection_preserves_police_and_saved_structures(self):
        w = self.world
        # Match FreeWorld's placement phase. Country lamps are generated
        # only afterwards, around the site actually selected for the station.
        w.init_street_furniture()
        other = choose_fire_station(w, [self.site['bounds']])
        self.assertIsNotNone(other)
        for site in (w.police_station, self.site):
            self.assertFalse(overlap(*site['bounds'], *other['bounds']))
        west=[[-30.,0.,60.],[30.,8.,90.]]
        alternate=choose_fire_station(w,[west])
        self.assertIsNotNone(alternate)
        self.assertEqual(alternate['side'],1)
        self.assertFalse(overlap(*west,*alternate['bounds']))
        # Never destroy or overlap saved builds even if both verges are full.
        self.assertIsNone(choose_fire_station(w,[west,[[0.,0.,60.],[30.,8.,90.]]]))

class FireStationMigrationTests(unittest.TestCase):
    def test_existing_world_with_villa_and_blocked_west_verge(self):
        from residential_expansion import load_profiles
        from free_world import block_bounds
        profiles={'village':load_profiles(Path(__file__).resolve().parents[1]/'optional-residential')}
        self.assertIn('residence-concept',profiles['village'])
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            def start():
                w=FreeWorld(tmp,lambda:now[0],wall=lambda:0.,native_buildings=profiles)
                self.addCleanup(w.stop_simulation)
                return w
            old=start()
            self.assertTrue(old.fire_station)
            old.stop_simulation()
            # Simulate previously saved structures along every original plot.
            # No blocks cover the road or the east verge.
            with sqlite3.connect(old.path) as db:
                for z in range(65,151,15):
                    db.execute('INSERT INTO blocks(owner,slot,cell,dims,hp) VALUES(?,?,?,?,?)',
                               ('old',0,json.dumps([-50,0,2*z]),json.dumps([2,4,2]),100))
            w=start()
            site=w.fire_station
            self.assertIsNotNone(site)
            self.assertEqual(site['side'],1)
            self.assertEqual(len(w.blocks),6)
            self.assertTrue(all(b['hp']==100 for b in w.blocks.values()))
            self.assertTrue(all(not overlap(*site['bounds'],*block_bounds(b)) for b in w.blocks.values()))
            self.assertEqual(w.terrain.doc['fireStation'],site)
            self.assertIn('firehouse',w.fire_sites)
            self.assertEqual(w.fire_parts,list(fire_solids(site)))
            for i,bay in enumerate(site['parking'],1):
                car=w.traffic.cars['fire-engine-'+str(i)]
                self.assertEqual(car['position'],bay['position'])
                self.assertEqual(w.traffic.tire_surfaces.at(*[car['position'][j] for j in (0,2)]),'yard')
                for k in range(25):
                    p=[bay['position'][0]-k*.4,.085,bay['position'][2]]
                    for part in w.fire_parts:
                        self.assertFalse(vehicle_solid_intersects(p,bay['yaw'],part,car),(k,part['id']))
            for name in ('fire-engine-1','fire-engine-2'):
                bay=next(p for p in w.public_parking if p['id']==name)
                self.assertLess(bay['position'][0],site['origin'][0])
            self.assertTrue(w.traffic.fire_service.road_path(w.traffic.cars['fire-engine-1'],[0.,0.,100.],False)[0][0]>0)
            crew=w.traffic.cars['fire-engine-1']
            w.blast_fires.append((1,now[0],(0.,0.,46.),True))
            parts=w.traffic.static(w)
            stages=[]
            for _ in range(1000):
                now[0]+=.05
                w.traffic.fire_service.tick(w,now[0],.05,parts)
                phase=crew['fireDuty']
                if not stages or phase!=stages[-1]:stages.append(phase)
                if phase=='standby' and 'returning' in stages:break
            self.assertEqual(stages,['responding','spraying','returning','standby'],crew['position'])
            self.assertFalse(w.blast_fires)
            self.assertLess(math.dist(crew['position'],crew['home']),.16)
            w.stop_simulation()
            # Same saved station is retained across restarts and other services
            # cannot take the municipal lot.
            again=start()
            self.assertEqual(again.fire_station,site)
            for other in (again.medical.station,again.police_station,again.traffic.service.station):
                if other:self.assertFalse(overlap(*site['bounds'],*other['bounds']))
            self.assertEqual(len(again.blocks),6)
            self.assertIn('fire-engine-1',again.traffic.cars)
            self.assertIn('fire-engine-2',again.traffic.cars)

    def test_mirrored_collision_parts_match_original(self):
        west=list(fire_solids(station_at(132)))
        east=list(fire_solids(station_at(132,1)))
        for a,b in zip(west,east):
            p,s=a['bounds'];q,t=b['bounds']
            self.assertEqual(s,t)
            self.assertAlmostEqual(q[0],-p[0]-s[0])
            self.assertAlmostEqual(q[2],264-p[2]-s[2])
