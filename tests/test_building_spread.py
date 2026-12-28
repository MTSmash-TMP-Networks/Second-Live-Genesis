"""Direct hits, heat transfer and repairs use the authoritative world clock."""
import sqlite3
import tempfile
import unittest
from contextlib import closing

import free_combat
import house_fire
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class BuildingFireTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = tmp.name
        self.now = 100.
        self.w = w = self.world()
        w._simulation_active = True
        w.enter('p',dict(slot=1,nickname='A',avatar=DEFAULT_AVATAR))
        self.actor = w.players['p']
        self.actor.update(shield=0.,weapon='launcher')
        w.village.npcs.clear()
        w.traffic.cars.clear()

    def world(self):
        w = FreeWorld(self.directory, lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        return w

    def shoot(self, origin, ray):
        w = self.w
        self.actor['position'] = [origin[0],origin[1]-1.58,origin[2]]
        shot,contact = w._trace_shot('p','launcher',origin,ray)
        free_combat.launch(w,'p',self.actor,shot,contact,self.now)
        self.now += shot['flight']
        free_combat.settle_blasts(w,self.now)
        return contact

    def after(self, seconds):
        self.now += seconds
        house_fire.tick(self.w,self.now)

    def test_market_ignites_near_houses_only_after_sustained_fire(self):
        w = self.w
        key = 'building-0-1'
        self.assertEqual(self.shoot([-65.,2.,-30.],[-1.,0.,0.]).entity['building'],key)
        self.after(84)
        self.assertEqual(list(w.house_fires),[key])
        self.after(1)
        self.assertEqual(set(w.house_fires),{key,'building-0-0','building-0-2'})
        for fire in house_fire.snapshot(w,self.now):
            if fire['id'] == key:continue
            self.assertEqual((fire['age'],fire['stage']),(0.,0))
            self.assertAlmostEqual(abs(fire['spreadFrom'][2]-fire['point'][2]),9.)
            self.assertIn(fire['point'][2],(-44.,-16.))
        self.assertEqual(w.snapshot('p',self.actor)['houseFires'],w.window_snapshot()['houseFires'])
        self.after(25)
        self.assertEqual(w.fire_sites[key]['hp'],0)
        self.assertEqual(len(w.house_fires),2)
        self.assertTrue(all(f['stage']==1 for f in w.house_fires.values()))
        self.assertTrue(house_fire.rebuild(w,key))
        # Descendants must not reignite their parent after a quick rebuild.
        self.w = self.world()
        self.w.traffic.cars.clear()
        self.after(76)
        self.assertNotIn(key,self.w.house_fires)
        self.assertFalse(self.w.fire_sites[key]['damage'])

    def test_cafe_suppression_prevents_spread_even_after_reload(self):
        w = self.w
        self.shoot([-65.,2.,-30.],[1.,0.,0.])
        self.assertIn('building-1-1',w.house_fires)
        self.after(81)
        house_fire.extinguish(w,'building-1-1',self.now)
        self.after(120)
        self.assertFalse(w.house_fires)
        self.assertFalse(self.world().house_fires)
        self.assertTrue(w.fire_sites['building-1-1']['damage'])
        for key in ('building-1-0','building-1-2'):
            self.assertFalse(w.fire_sites[key]['damage'])

    def test_close_then_medium_then_far_no_instant_or_duplicate_ignitions(self):
        w = self.w
        keys = ['building-0-0','building-0-1','building-0-2','building-1-2']
        # One-dimensional row with 3, 5 and 10.1 metre clearances.
        for key,z in zip(keys,(0.,13.,28.,48.1)):
            w.fire_sites[key]['bounds']=[[61.,0.,z],[10.,6.,10.]]
        house_fire.ignite(w,keys[0],[70.,2.,9.],self.now)
        self.after(34)
        self.assertEqual(list(w.house_fires),keys[:1])
        self.after(1)
        self.assertEqual(list(w.house_fires),keys[:2])
        self.after(59)
        self.assertEqual(list(w.house_fires),keys[:2])
        self.after(1)
        self.assertEqual(list(w.house_fires),keys[:3])
        self.assertEqual(w.house_fires[keys[2]]['stage'],0)
        house_fire.extinguish(w,keys[1],self.now)
        self.after(90)
        self.assertEqual(list(w.house_fires),[keys[2]])

    def test_sheltered_neighbour_cannot_catch_through_another_building(self):
        w = self.w
        first,middle,last = 'building-0-0','building-0-1','building-0-2'
        for key,z in zip((first,middle,last),(0.,5.,10.)):
            w.fire_sites[key]['bounds']=[[61.,0.,z],[10.,6.,3.]]
        house_fire.ignite(w,first,[66.,2.,3.],self.now)
        # A delayed update crosses several thresholds. The 7 m gap from
        # first to last is in range but the middle shop blocks the path.
        self.after(85)
        self.assertEqual(set(w.house_fires),{first,middle})
        self.after(35)
        self.assertEqual(set(w.house_fires),{middle,last})
        self.assertEqual(w.house_fires[last]['ancestors'],[first,middle])

    def test_station_rocket_ruin_no_ghost_walls_restart_and_occupied_rebuild(self):
        w = self.w
        for key,station in (('firehouse',w.fire_station),('police',w.police_station)):
            with self.subTest(key=key):
                x,_,z = station['origin']
                origin,ray = [x,9.,z],[0.,-1.,0.]
                hit = self.shoot(origin,ray)
                self.assertEqual(hit.kind,'station')
                self.assertEqual(list(w.house_fires),[key])
                self.assertFalse(w.blast_fires)
                scene = w.scene_packet()
                self.actor['position'] = [x+8.,.06,z]
                self.after(110)
                self.assertNotIn(key,w.house_fires)
                self.assertIn(key,w.building_ruins)
                self.assertEqual(w.snapshot('p',self.actor)['buildingRuins'],w.window_snapshot()['buildingRuins'])
                self.assertNotEqual(w.scene_packet()['epoch'],scene['epoch'])
                self.assertFalse(any(p['id']==hit.entity['id'] for p in w.solid_rows()))
                slot = next(p for p in w.scene_packet()['buildings'] if p['id']==hit.entity['id'])
                self.assertTrue(slot['collisionInactive'])
                self.assertEqual(slot['hp'],0)
                fresh = self.world()
                self.assertIn(key,fresh.building_ruins)
                self.assertFalse(any(p['id']==hit.entity['id'] for p in fresh.solid_rows()))
                job = next(t for t in w.maintenance.targets() if t['building']==key)
                self.actor['position'] = [x,.06,z]
                self.assertFalse(w.maintenance.repair(job))
                req = dict(id='ruin:'+key,whole=True)
                with self.assertRaisesRegex(CaptureError,'blockiert'):
                    w.repair('p',self.actor,req,self.now)
                self.actor['position'] = [x+8.,.06,z]
                self.assertIn('wiederaufgebaut',w.repair('p',self.actor,req,self.now))
                self.assertTrue(any(p['id']==hit.entity['id'] for p in w.solid_rows()))
                self.assertFalse(self.world().building_ruins)

    def test_parking_apron_does_not_start_fire_and_scars_can_be_repaired(self):
        w = self.w
        x,_,z = w.fire_station['origin']
        self.shoot([x+12.,9.,z],[0.,-1.,0.])
        self.assertFalse(w.house_fires)
        self.shoot([x,9.,z],[0.,-1.,0.])
        self.after(37)
        house_fire.extinguish(w,'firehouse',self.now)
        self.assertFalse(w.building_ruins)
        self.assertEqual(self.world().window_snapshot()['buildingScars'][0]['stage'],2)
        self.actor['position'] = [x+8.,.06,z]
        job = next(t for t in w.maintenance.targets() if t['building']=='firehouse')
        self.assertTrue(w.maintenance.repair(job))
        self.assertFalse(self.world().building_scars)

    def test_player_builds_do_not_consume_unrelated_props_or_override_ownership(self):
        w = self.w
        self.actor['position'] = [0.,0.,0.]
        for k,pos in enumerate(([6,0,-2],[6,0,2],[6,0,6])):
            w.build('p',self.actor,dict(cell=pos,dims=[4,4,4]),self.now+k)
        w.build('p',self.actor,dict(cell=[-5,0,0],dims=[1,1,1]),self.now+3)
        self.now += 4
        self.shoot([0.,1.58,0.],[1.,0.,0.])
        fire, = w.window_snapshot()['houseFires']
        self.assertEqual(fire['blocks'],[1,2,3])
        self.assertNotIn('owner',fire)
        self.assertEqual(fire['ownerSlot'],1)
        with self.assertRaisesRegex(CaptureError,'Brand'):
            w.repair('p',self.actor,dict(id=1),self.now)
        self.after(110)
        self.assertEqual([p['hp'] for p in w.blocks.values()],[0,0,0,100])
        fresh = self.world()
        self.assertEqual(fire['blocks'],fresh.window_snapshot()['buildingRuins'][0]['blocks'])
        # The registered ruin is now eligible for crew dispatch, but not
        # while it is hot. No player gains rights to someone else's blocks.
        job, = (t for t in w.maintenance.targets() if t['building']==fire['id'])
        self.assertTrue(job.get('rebuild'))
        self.assertFalse(w.maintenance.ready(job,self.now))
        self.assertTrue(w.maintenance.ready(job,self.now+10.))
        req = dict(id='ruin:'+fire['id'],whole=True)
        with self.assertRaisesRegex(CaptureError,'eigene'):
            w.repair('other',self.actor,req,self.now)
        w.repair('p',self.actor,req,self.now)
        self.assertFalse(self.world().building_ruins)
        self.assertTrue(all(b['hp']==100 for b in w.blocks.values()))

    def test_previous_version_save_resumes_without_replaying_downtime(self):
        with closing(sqlite3.connect(self.w.path)) as db,db:
            db.execute('DROP TABLE house_fires')
            db.execute('CREATE TABLE house_fires(building TEXT PRIMARY KEY,x REAL,y REAL,z REAL,stage INTEGER)')
            db.execute("INSERT INTO house_fires VALUES ('building-0-0',-75.,2.,-49.,3)")
        self.now += 900.
        w = self.world()
        self.assertEqual(w.house_fires['building-0-0']['stage'],3)
        house_fire.tick(w,self.now+25)
        self.assertIn('building-0-1',w.house_fires)
