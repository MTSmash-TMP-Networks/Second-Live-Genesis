"""The host owns the explosion time, walkable depression and bounded terrain history."""
import math
import sqlite3
from contextlib import closing
import tempfile
import unittest

import free_combat
from free_world import FreeWorld, SPAWN, CRATER_QUIET
from game_accounts import DEFAULT_AVATAR

class GroundBlastTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.now=100.
        self.wall=200.
        self.directory=directory.name
        self.world=self.load()

    def load(self):
        world=FreeWorld(self.directory,lambda:self.now,wall=lambda:self.wall)
        world._simulation_active=True
        self.addCleanup(world.stop_simulation)
        return world

    def test_arrival_changes_ray_and_walkable_ground_for_both_players(self):
        w=self.world
        for slot,name in enumerate(('a','b')):
            w.enter(name,{'slot':slot,'nickname':name,'avatar':DEFAULT_AVATAR})
        a,b=w.players.values()
        a.update(position=[30.,0.,66.],shield=0.,weapon='launcher')
        direction=[8.,-1.58,0.]
        ray=[v/math.hypot(*direction) for v in direction]
        _,shot=w.pulse('a',a,dict(weapon='launcher',direction=ray),100.)
        self.assertAlmostEqual(shot['explosion']['point'][0],38.,places=2)
        arrival=100.+shot['flight']
        free_combat.settle_blasts(w,arrival-.01)
        self.assertEqual(w.terrain.height(38,66),0)
        free_combat.settle_blasts(w,arrival)
        packet=w.snapshot('a',a,w.revision)['groundBlasts']
        self.assertEqual(packet,w.snapshot('b',b,w.revision)['groundBlasts'])
        self.assertEqual(len(packet['marks']),1)
        self.assertEqual(w.terrain.height(38,66),-.78)
        self.assertEqual(w.village.walk_height(38,66,0),-.78)
        self.assertEqual(w.traffic.water_depth(38,66),0)
        self.assertFalse(w.blocked([38,-.78,66]))
        result,_=w._trace_shot('a','pistol',[38,1.58,66],[0.,-1.,0.])
        self.assertAlmostEqual(result['distance'],2.36,places=3)
        self.assertLessEqual(len(packet['vertices']),16)
        self.assertEqual(self.load().terrain.height(38,66),-.78)

    def test_road_and_soil_overlap_and_eviction(self):
        w=self.world
        w.blast_ground(SPAWN)
        w.blast_ground([64.,-.1,72.])
        w.blast_ground([38,6,66])
        self.assertEqual(w.ground_blasts['marks'],[])
        for _ in range(2):w.blast_ground([38,w.terrain.height(38,66),66])
        self.assertEqual(w.terrain.height(38,66),-.78)
        for _ in range(32):w.blast_ground([-65,0,-15])
        self.assertLess(w.terrain.height(-65,-15),-.3)
        self.assertEqual(w.terrain.height(-69,-15),0)  # adjacent sidewalk
        self.assertEqual(w.terrain.height(38,66),0)
        self.assertEqual(len(w.ground_blasts['marks']),32)
        self.assertTrue(w.ground_blasts['vertices'])
        loaded=self.load()
        self.assertEqual(loaded.ground_blasts['marks'],w.ground_blasts['marks'])
        self.assertEqual(loaded.terrain.height(38,66),0)
        self.now+=CRATER_QUIET
        self.assertTrue(loaded.repair_crater(next(loaded.crater_jobs())['id']))
        self.assertEqual(list(loaded.crater_jobs()),[])
        self.assertEqual(self.load().terrain.height(-65,-15),0)

    def test_asphalt_collision_and_protected_walks(self):
        w=self.world
        for x,z in [(0,106),(-65,-28),(-65,-42)]:
            old=w.terrain.height(x,z)
            w.blast_ground([x,old,z])
            mark=w.ground_blasts['marks'][-1]
            self.assertEqual(mark[4],'asphalt')
            ground=w.terrain.height(x,z)
            self.assertLess(ground,old-.28)
            self.assertEqual(w.village.walk_height(x,z,0),ground)
            self.assertAlmostEqual(w.terrain.ray([x,1.,z],[0.,-1.,0.],5.),1.-ground,places=3)
            self.assertEqual(w.traffic.water_depth(x,z),0)
        self.assertEqual(w.terrain.height(0,106),-.60)
        for x in (-69,-61):
            w.blast_ground([x,0.,-28])
            self.assertEqual(w.terrain.height(x,-28),0)
            self.assertEqual(w.village.walk_height(x,-28),.075)

    def test_repair_after_restart_and_safe_reuse_of_saved_site(self):
        w=self.world
        w.blast_ground([0.,0.,106.])
        site,=w.crater_jobs()
        self.now=22. # host restarted, wall clock continued
        self.wall+=10.
        w=self.load()
        reloaded,=w.crater_jobs()
        self.assertEqual(site['id'],reloaded['id'])
        self.assertEqual(reloaded['ready'],self.now+CRATER_QUIET-10.)
        self.assertEqual(w.terrain.height(0.,106.),-.60)
        self.assertFalse(w.repair_crater(site['id']))
        self.now=reloaded['ready']
        c=w.traffic.cars['car-1']
        c.update(position=[0.,.085,111.],yaw=0.) # rear axle or bumper over the lip
        self.assertFalse(w.repair_crater(site['id']))
        c['position']=[0.,.085,116.]
        self.assertTrue(w.repair_crater(site['id']))
        self.assertIsNone(w.terrain.craters)
        self.assertEqual(self.load().terrain.height(0.,106.),0)
        w.blast_ground([0.,0.,106.])
        self.assertNotEqual(next(w.crater_jobs())['id'],site['id'])
        self.assertFalse(w.repair_crater(site['id']))

    def test_overlapping_blast_resets_quiet_time_preserving_newer_hole(self):
        w=self.world
        original=w.terrain.heights[:]
        w.blast_ground([0.,0.,106.])
        self.now+=CRATER_QUIET
        # Stay on the road centreline, away from the workshop foundation.
        w.blast_ground([0.,w.terrain.height(0.,108.),108.])
        first,last=w.crater_jobs()
        self.assertFalse(w.repair_crater(first['id']))
        self.now+=CRATER_QUIET
        self.assertTrue(w.repair_crater(first['id']))
        self.assertEqual(w.terrain.height(0.,108.),-.60)
        self.assertLess(w.terrain.height(0.,106.),0.)
        self.assertGreater(w.terrain.height(0.,106.),-.60)
        self.assertEqual(self.load().terrain.heights,w.terrain.heights)
        self.assertTrue(w.repair_crater(last['id']))
        self.assertEqual(w.terrain.heights,original)
        self.assertEqual(w.ground_blasts['vertices'],[])

    def test_pre_upgrade_scorch_mark_does_not_create_new_hole(self):
        with closing(sqlite3.connect(self.world.path)) as db,db:
            db.execute('DROP TABLE ground_blasts')
            db.execute('CREATE TABLE ground_blasts (id INTEGER PRIMARY KEY,x REAL,z REAL,r REAL,depth REAL,changes TEXT)')
            db.execute("INSERT INTO ground_blasts VALUES(4,0.,106.,2.45,0.,'[]')")
        w=self.load()
        site,=w.crater_jobs()
        self.assertEqual(site['surface'],'asphalt')
        self.assertEqual(w.terrain.height(0.,106.),0)
        self.assertTrue(w.repair_crater(4))
        self.assertEqual(list(self.load().crater_jobs()),[])
