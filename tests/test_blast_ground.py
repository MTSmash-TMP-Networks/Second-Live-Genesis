"""The host owns the explosion time, walkable depression and bounded terrain history."""
import math
import tempfile
import unittest

import free_combat
from free_world import FreeWorld, SPAWN
from game_accounts import DEFAULT_AVATAR

class GroundBlastTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory=directory.name
        self.world=self.load()

    def load(self):
        world=FreeWorld(self.directory,lambda:100.,wall=lambda:200.)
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

    def test_pavement_protection_overlap_and_eviction(self):
        w=self.world
        w.blast_ground(SPAWN)
        w.blast_ground([38,6,66])
        self.assertEqual(w.ground_blasts['marks'],[])
        for _ in range(2):w.blast_ground([38,w.terrain.height(38,66),66])
        self.assertEqual(w.terrain.height(38,66),-.78)
        for _ in range(32):w.blast_ground([-65,0,-25])
        self.assertEqual(w.terrain.height(-65,-25),0)
        self.assertEqual(w.terrain.height(38,66),0)
        self.assertEqual(len(w.ground_blasts['marks']),32)
        self.assertEqual(w.ground_blasts['vertices'],[])
        loaded=self.load()
        self.assertEqual(loaded.ground_blasts['marks'],w.ground_blasts['marks'])
        self.assertEqual(loaded.terrain.height(38,66),0)
