"""Transient fire is tied to server-confirmed rocket arrivals."""
import tempfile
import unittest
from unittest.mock import patch

import free_combat as combat
from free_traffic import SolidIndex
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR


class BlastFireTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,key in enumerate(('a','b')):
            w.enter(key,{'slot':slot,'nickname':key,'avatar':DEFAULT_AVATAR})
        self.actor=w.players['a']
        w.village.npcs.clear()
        w.traffic.cars.clear()

    def launch(self,x,z):
        origin=[x,8.,z];ray=[0.,-1.,0.]
        shot,contact=self.w._trace_shot('a','launcher',origin,ray)
        combat.launch(self.w,'a',self.actor,shot,contact,self.now)
        return self.now+shot['flight']

    def test_arrival_late_join_shared_age_expiry_and_post_crater_height(self):
        w=self.w
        w.blast_ground([38.,0.,66.])
        due=self.launch(0.,106.)
        combat.settle_blasts(w,due-.01)
        self.assertEqual(w.window_snapshot(w.revision)['blastFires'],[])
        self.now=due+.4
        combat.settle_blasts(w,self.now)
        fire,=w.snapshot('a',self.actor,w.revision)['blastFires']
        self.assertEqual(fire['point'],[0.,-.6,106.])
        self.assertTrue(fire['ground'])
        self.assertAlmostEqual(fire['age'],.4)
        self.assertEqual([fire],w.snapshot('b',w.players['b'])['blastFires'])
        self.now+=2.
        combat.settle_blasts(w,self.now)
        window,=w.window_snapshot(w.revision)['blastFires']
        self.assertEqual(fire['id'],window['id'])
        self.assertAlmostEqual(window['age'],2.4)
        self.now=due+12.
        self.assertEqual(w.window_snapshot()['blastFires'],[])
        self.assertEqual(w.snapshot('a',self.actor)['blastFires'],[])

    def test_cap_lease_and_no_replay_after_restart(self):
        w=self.w
        for i in range(8):
            self.now=self.launch(38.,66.)
            combat.settle_blasts(w,self.now)
        self.assertEqual([f['id'] for f in w.window_snapshot()['blastFires']],list(range(3,9)))
        self.now=self.launch(38.,66.)
        self.actor['lease']='reconnected'
        combat.settle_blasts(w,self.now)
        self.assertEqual(w.blast_fire_sequence,8)
        fresh=FreeWorld(w.path.parent,lambda:self.now)
        self.addCleanup(fresh.stop_simulation)
        self.assertTrue(fresh.ground_blasts['marks'])
        self.assertFalse(fresh.window_snapshot()['blastFires'])

    def test_sky_water_moving_target_and_standing_wall(self):
        w=self.w
        origin=[38.,5.,66.]
        shot,contact=w._trace_shot('a','launcher',origin,[0.,1.,0.])
        combat.launch(w,'a',self.actor,shot,contact,self.now)
        self.now+=1.5
        combat.settle_blasts(w,self.now)
        lake=w.terrain.doc['lakes'][0]
        self.now=self.launch(lake['x'],lake['z'])
        combat.settle_blasts(w,self.now)
        self.assertFalse(w.blast_fires)
        combat._residual_fire(w,(38.,4.,66.),'vehicle',self.now)
        combat._residual_fire(w,(38.,4.,66.),'world',self.now)
        self.assertFalse(w.blast_fires)
        wall=SolidIndex([dict(bounds=[[38.,0.,65.],[.2,5.,2.]])])
        with patch.object(w,'collision_solids',return_value=wall):
            combat._residual_fire(w,(38.,4.,66.),'world',self.now)
        combat._residual_fire(w,(38.,1.6,66.),'npc',self.now)
        wall,feet=w.window_snapshot()['blastFires']
        self.assertFalse(wall['ground'])
        self.assertTrue(feet['ground'])
        self.assertEqual(feet['point'],[38.,0.,66.])
