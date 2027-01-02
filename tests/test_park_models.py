"""Model footprints, seating and damage in the four public parks."""
import json
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing

from free_world import FreeWorld, chair_pose
from park_life import ParkLife, SITES, box, intersects
from public_life import PARKS, PublicLife


class ParkModelTests(unittest.TestCase):
    def test_pocket_bench_seats_face_the_path_on_all_parcels(self):
        for key,label,lane,side,sites in SITES:
            for site in sites:
                row=ParkLife.layout(key,label,lane,side,site)
                for bench in row['colliders'][:2]:
                    self.assertEqual(bench['model'],'park-bench')
                    lo,size=bench['bounds']
                    for actual,wanted in zip(size,(.684,.918,1.8)):
                        self.assertAlmostEqual(actual,wanted)
                    a,b=(chair_pose(bench,i) for i in range(2))
                    self.assertGreater(b['position'][2]-a['position'][2],.5)
                    for seat in (a,b):
                        x,_,z=seat['position']
                        self.assertEqual(seat['capacity'],2)
                        self.assertGreater((row['aisle']-x)*-math.sin(seat['yaw']),0)
                        self.assertTrue(lo[2]+.3 < z < lo[2]+size[2]-.3)
                        self.assertAlmostEqual(seat['hip'],.63)
                        self.assertAlmostEqual(seat['eye'],1.14)

    def test_park_models_do_not_displace_existing_trees_or_paths(self):
        for key,label,sites in PARKS:
            for x,z in sites:
                row=PublicLife.layout(key,label,x,z)
                props=[p for p in row['colliders'] if p['type'] in ('rowan','picnic-table')]
                self.assertEqual(sum(p['type']=='rowan' for p in props),2)
                self.assertEqual(sum(p['type']=='picnic-table' for p in props),int(key=='park-country'))
                for part in props:
                    bounds=part['bounds']
                    if key=='park-central':
                        # The patrol lane centred on X=-1.55 must remain
                        # clear on both the preferred and alternate sites.
                        self.assertFalse(intersects(bounds,box(-3.05,z,-.05,z+18)))
                    self.assertFalse(any(intersects(bounds,path,.25) for path in row['paths']))
                    self.assertFalse(any(intersects(bounds,q['bounds'],.25)
                                         for q in row['colliders'] if q!=part))
                    # Obstructing one addition must not renumber other fixtures.
                    revised=PublicLife.layout(key,label,x,z,[bounds])
                    self.assertEqual(revised['colliders'],[p for p in row['colliders'] if p!=part])

    def test_collision_removal_repair_and_old_bench_save(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        def load():
            w=FreeWorld(tmp.name,clock=lambda:100.,wall=lambda:1800.)
            self.addCleanup(w.stop_simulation)
            return w
        w=load()
        fixtures={p['id']:p for p in w.village.park_parts.values()
                  if p['type'] in ('rowan','picnic-table')}
        self.assertEqual(len(fixtures),5)
        slots={p['id']:i for i,p in enumerate(w.scene_packet()['buildings'])}
        for key,part in fixtures.items():
            lo,size=part['bounds']
            center=[lo[0]+size[0]/2,0.,lo[2]+size[2]/2]
            self.assertTrue(w.blocked(center))
            self.assertEqual(w.scene_packet()['buildings'][slots[key]]['hp'],100)
            self.assertEqual(w.world_damage.groups[key]['material'],'tree' if part['type']=='rowan' else 'wood')
            self.assertEqual(w.world_damage.hit(part,130,'launcher',100.),(key,0))
            self.assertFalse(w.blocked(center))
            inactive=w.scene_packet()['buildings'][slots[key]]
            self.assertEqual(inactive['id'],key)
            self.assertTrue(inactive['collisionInactive'])
        # A player damaged a bench before the shorter model was installed.
        with closing(sqlite3.connect(w.path)) as db,db:
            for i in range(2):
                key='park-west:bench-'+str(i)
                lo,size=w.village.park_parts[key]['bounds']
                x,z=lo[0]+size[0]/2,lo[2]+size[2]/2
                if i:z+=35.  # Different parcel, stale damage must be ignored.
                old=box(x-.32,z-1.08,x+.32,z+1.08,.94)
                db.execute('INSERT INTO world_damage(id,hp,bounds) VALUES(?,?,?)',(key,40,json.dumps(old)))
        w.stop_simulation()
        w=load()
        self.assertEqual(w.village.park_parts['park-west:bench-0']['hp'],40)
        self.assertEqual(w.village.park_parts['park-west:bench-1']['hp'],100)
        for key in fixtures:
            self.assertEqual(w.street_damage_snapshot()[key],0)
            self.assertTrue(w.world_damage.repair(key))
            self.assertIn(w.village.park_parts[key],w.scene_packet()['buildings'])

    def test_all_shuttle_stops_have_one_open_shelter(self):
        from free_traffic import vehicle_solid_intersects
        from village_structure import prism_overlap
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        world=FreeWorld(tmp.name,clock=lambda:100.,wall=lambda:1800.)
        self.addCleanup(world.stop_simulation)
        rows=[r for r in world.window_snapshot()['scenery'] if r['kind']=='transit-stop']
        self.assertEqual(len(rows),5)
        self.assertFalse(any(p['id'].startswith('harbor-street:0') for p in world.frontier_parts))
        for line in (world.public_transit,world.public_transit.express):
            for i,stop in enumerate(line.stops):
                row=next(row for row in rows if row['id']=='bus-stop-'+stop['id'])
                self.assertEqual(row['platform']['destination'],line.stops[(i+1)%len(line.stops)]['label'])
                part,=row['colliders']
                self.assertEqual(part['type'],'glass-bus-shelter')
                self.assertIn(part['bounds'],world.public_transit.reserved)
                self.assertEqual(row['platform']['shelter'],part['position'])
                for path in (stop['enter'],stop['leave']):
                    self.assertFalse(any(vehicle_solid_intersects(p,a,part,line.car) for p,a in path.points))
                for p in [stop['board'],*stop.get('walkway',())]:
                    self.assertFalse(world.blocked(p),stop['id'])
                for q in stop.get('queue',()):
                    self.assertTrue(prism_overlap([q[0]-.01,2.44,q[2]-.01],[.02,.1,.02],part))
                    for a,b in [(q,stop['gate']),(stop['gate'],stop['door'])]:
                        for step in range(31):
                            p=[u+(v-u)*step/30 for u,v in zip(a,b)]
                            self.assertFalse(prism_overlap(*world.body_box(p),part))
