"""Pedestrian weather behaviour on the authoritative fixed-step clock."""
import math
from pathlib import Path
import tempfile
import unittest

from village import NPC_STEP, NPC_WALK_SPEED, NPC_CHASE_SPEED, Village
from village_structure import prism_overlap


class VillageWeatherTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=0.
        self.v=Village(Path(tmp.name)/'village.sqlite', [], lambda:self.now)
        self.a,self.b=self.v.npcs[:2]
        self.players={'observer':{'position':[-65.,0.,-48.]}}

    def advance(self,seconds):
        def body(p):
            return [p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]
        def blocked(p):
            return any(prism_overlap(*body(p),o) for o in self.v.solids())
        for _ in range(round(seconds/NPC_STEP)):
            self.now+=NPC_STEP
            self.v.tick(self.now,self.players,blocked,lambda *a: math.inf,self.v.solids,body,[0,0,0])

    def test_outdoor_pace_and_injury_precedence(self):
        self.v.npcs=[self.a]
        self.v.weather={'rain':1.,'wetness':1.}
        self.advance(.1)
        self.assertGreater(self.a['velocity'][2],NPC_WALK_SPEED)
        self.assertNotEqual(self.v.walking_pace(self.a),self.v.walking_pace(self.b))
        self.v.weather={'cover':1.}
        self.advance(.1)
        self.assertLess(self.a['velocity'][2],NPC_WALK_SPEED)
        self.assertGreater(self.a['velocity'][2],0.)
        self.assertEqual(self.v.walking_pace(self.a,True),NPC_CHASE_SPEED)
        self.a['injured_legs']=['left-leg']
        self.assertEqual(self.v.walking_pace(self.a),NPC_WALK_SPEED*.65)

    def test_earlier_shelter_uses_the_door_then_resumes_patrol(self):
        self.v.npcs=[self.a]
        self.v.weather={'rain':1.,'wetness':1.}
        building,_=self.v.visit_route(self.a)
        self.advance(6.)
        self.assertLess(self.now,self.a['visit_after'])
        self.assertGreaterEqual(self.a['visit_index'],0)
        self.advance(10.)
        self.assertTrue(building['door']['open'])
        self.assertTrue(self.v.sheltered(self.a['position']))
        self.assertEqual(self.v.walking_pace(self.a),NPC_WALK_SPEED)
        self.assertGreater(self.a['visit_wait']-self.now,12.)
        self.v.weather={}
        self.advance(25.)
        self.assertEqual(self.a['visit_index'],-1)
        self.assertFalse(self.v.sheltered(self.a['position']))

    def test_no_outdoor_chat_in_a_snowstorm(self):
        self.v.npcs=[self.a,self.b]
        self.b['position']=self.a['position'][:]
        self.b['position'][2]+=1.7
        self.v.weather={'snow':1.}
        self.v.social_step(self.now,self.players,lambda:[])
        self.assertIsNone(self.a.get('socialPartner'))
        _,path=self.v.visit_route(self.a)
        self.a['position'],self.b['position']=path[2],path[3]
        self.v.social_step(self.now,self.players,lambda:[])
        self.assertEqual(self.a['socialPartner'],self.b['slot'])
        self.assertNotEqual(self.a['socialLine'],self.b['socialLine'])

    def test_wait_at_checkout_is_independent_of_previous_browsing(self):
        self.v.npcs=[self.a]
        building,path=self.v.visit_route(self.a)
        # A nearby two-stop shopping plan without requiring the optional
        # native shelf and register meshes for the test.
        point=path[3]
        self.v.visit_route=lambda npc:(building,[point,point,path[4]])
        self.a.update(position=point[:],visit_index=0,visit_wait=.05,
                      visitActions={0:('browse',None),1:('purchase',(-77.,-48.))})
        self.v.weather={'snow':1.}
        self.advance(.25)
        self.assertEqual(self.a['visit_index'],1)
        self.assertEqual(self.a['activity'],'purchase')
        self.assertAlmostEqual(self.a['visit_wait'],4.6)
        self.advance(4.5)
        self.assertEqual(self.a['visit_index'],2)

    def test_patrol_reversal_turns_progressively(self):
        self.v.npcs=[self.a]
        self.a['position'][2]+=5.
        self.a['yaw']=math.pi
        self.advance(.2)
        self.assertTrue(0.<abs(self.a['yaw'])<math.pi)
        self.assertFalse(self.a['moving'])
        self.advance(.6)
        self.assertAlmostEqual(self.a['yaw'],0.)
        self.assertLess(self.a['velocity'][2],0.)
