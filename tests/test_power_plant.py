"""Power station grading, saved parcels and access from the harbour."""
import copy
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing

from flight import roof_clearance
from free_terrain import build_terrain, coastal_district
from free_world import FreeWorld, SOUTH, overlap
from world_capture import CaptureError


class PowerPlantTests(unittest.TestCase):
    def world(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        w=FreeWorld(tmp.name,lambda:100.,wall=lambda:1800.)
        self.addCleanup(w.stop_simulation)
        return w

    def test_two_clear_lanes_from_the_harbour(self):
        w=self.world()
        terrain=w.terrain
        roads={r['id']:r for r in terrain.doc['roads']}
        road=roads['power-link']
        self.assertEqual(road['points'][0],roads['harbor-avenue-0']['points'][0])
        self.assertIn(road['points'][0],terrain.doc['roadJunctions'])
        self.assertEqual(road['width'],8)
        solids=w.collision_solids()
        for lane,yaw in ((1.85,0.),(-1.85,math.pi)):
            for step in range(141):
                x,z=-78+lane,248-step*.25
                # The existing junction rises one centimetre toward the ridge.
                y=terrain.height(x,z)
                self.assertLessEqual(abs(y),.01)
                self.assertFalse(terrain.water(x,z))
                self.assertFalse(w.blocked([x,y,z],solids=solids))
                surface=w.traffic.tire_surfaces.at(x,z)
                self.assertIn(surface,('asphalt','yard'))
                if z>=229:self.assertEqual(surface,'asphalt')
                for key in ('car-1','fire-engine-1'):
                    car=w.traffic.cars[key]
                    self.assertFalse(w.traffic.occupied(w,car,[x,y+.085,z],yaw,solids,False),(key,x,z))
        self.assertEqual(w.traffic.tire_surfaces.at(-78,220),'yard')

    def test_fixed_footprints_round_tower_and_glide(self):
        w=self.world()
        site=w.terrain.doc['frontier']['sites']['power']
        self.assertFalse(any(overlap(*p['bounds'],*site['bounds'])
                             for p in w.solid_rows() if p.get('kind')!='power'))
        for route in w.traffic.routes:
            for meter in range(math.ceil(route.length)):
                x,z,_=route.sample(meter)
                self.assertFalse(overlap([x-1,0,z-1],[2,2,2],*site['bounds']))
        parts=[p for p in w.scene_packet()['buildings'] if p.get('kind')=='power']
        self.assertEqual(len(parts),len(site['parts']))
        for part in parts:
            self.assertIsNone(w.world_damage.key(part))
            (x,_,z),(width,_,depth)=part['bounds']
            self.assertTrue(w.blocked([x+width/2,0,z+depth/2]))
        tower=next(p for p in parts if ':cooling-tower:' in p['id'])
        self.assertLessEqual(len(tower['pieces']),24)
        self.assertFalse(w.blocked([-136,0,132]))  # outside the curved wall
        self.assertTrue(w.blocked([-78,0,162]))
        self.assertFalse(w.blocked([-78,65,162],airborne=True))
        self.assertTrue(w.blocked([-90,65,162],airborne=True))
        # Glide away from a lower ring as well as the very top.
        for x,y in ((-106,92),(-83,40)):
            nx,_,clearance=roof_clearance(w,x,y,162,x,162,.025)
            self.assertGreater(nx,x)
            self.assertGreater(clearance,0.)
        with self.assertRaisesRegex(CaptureError,'Kraftwerk'):
            w.validate_placement({'position':[-65.,0.,138.]},[-130,0,276],[2,2,2],None)

    def test_runtime_grade_preserves_old_roads_and_saves(self):
        original=build_terrain()
        before=copy.deepcopy(original)
        current=coastal_district(original,SOUTH)
        legacy=coastal_district(original,SOUTH,[[[-65,0,138],[1,1,1]]])
        self.assertEqual(before,original)
        self.assertNotIn('power',legacy.doc['frontier']['sites'])
        self.assertNotIn('power-link',[r['id'] for r in legacy.doc['roads']])
        self.assertGreater(legacy.height(-106,194),10.)
        self.assertEqual(current.max_height(*current.doc['frontier']['sites']['power']['bounds']),0.)
        for road in legacy.doc['roads']:
            for a,b in zip(road['points'],road['points'][1:]):
                dx,dz=b[0]-a[0],b[1]-a[1]
                dist=math.hypot(dx,dz)
                count=math.ceil(dist)
                if not count:continue
                edge=road['width']/2+.65
                for i in range(count+1):
                    for side in (-edge,0.,edge):
                        x=a[0]+dx*i/count+side*dz/dist
                        z=a[1]+dz*i/count-side*dx/dist
                        self.assertEqual(current.height(x,z),legacy.height(x,z),(road['id'],x,z))

    def test_existing_player_build_survives_restart(self):
        w=self.world()
        plan=w.asset_plan_snapshot()
        self.assertTrue(plan['powerSite'])
        sites=plan['siteScenery']
        self.assertEqual(sum(r.get('platform',{}).get('shelter',False) for r in sites),5)
        self.assertEqual({r['id'] for r in sites if r['kind']=='park'},
                         {'park-west','park-east','park-country','park-central'})
        self.assertEqual({p.get('model',p['type']) for r in sites for p in r.get('colliders',[])},
                         {'park-bench','rowan','picnic-table'})
        w.stop_simulation()
        with closing(sqlite3.connect(w.path)) as db,db:
            db.execute("INSERT INTO blocks(owner,slot,cell,dims) VALUES('player',1,'[-130,0,276]','[2,2,2]')")
        reopened=FreeWorld(w.path.parent,lambda:100.,wall=lambda:1800.)
        self.addCleanup(reopened.stop_simulation)
        self.assertEqual(len(reopened.blocks),1)
        self.assertNotIn('power',reopened.terrain.doc['frontier']['sites'])
        self.assertFalse(reopened.asset_plan_snapshot()['powerSite'])
        self.assertFalse(any(p['kind']=='power' for p in reopened.frontier_parts))
        self.assertTrue(reopened.blocked([-64.5,0.,138.5]))
