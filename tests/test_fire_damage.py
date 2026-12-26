"""Server-owned contact with the remaining flames, independent of poll rate."""
import math
import tempfile
import unittest
from unittest.mock import patch

import free_combat as combat
from free_traffic import SolidIndex
from free_world import FreeWorld, SPAWN
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class FireDamageTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.enter('p',{'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR})
        self.p=p=w.players['p']
        p.update(shield=0.,position=[0.,0.,106.],move_at=98.5)
        self.n=w.village.npcs[0]
        self.n.update(position=[0.,0.,106.],home=[0.,0.,106.])
        w.village.npcs=[self.n]
        w.traffic.cars.clear()

    def site(self,due=99.,x=0.,y=0.,z=106.,ground=True):
        self.w.blast_fire_sequence+=1
        self.w.blast_fires.append((self.w.blast_fire_sequence,due,(x,y,z),ground))

    def move(self,x,z=106.,trail=None):
        return self.w.update(self.p,dict(position=[x,0.,z],life=self.p['life'],
                                         yaw=0.,walkTrail=trail),self.now)

    def test_one_contact_per_interval_for_both_populations_then_smoke(self):
        self.site(due=100.)
        self.site(due=100.,x=.6)
        for t,expected in [(100.31,100),(100.32,92),(100.32,92),(100.81,92),
                           (100.82,84),(108.99,76),(109.,76),(110.,76),(112.,76)]:
            self.now=t
            combat.tick_fires(self.w,t)
            self.assertEqual((self.p['hp'],self.n['hp']),(expected,expected))
        self.assertFalse(self.w.blast_fires)
        self.assertFalse(self.n['weapon'])
        self.assertIsNone(self.n['target'])
        self.assertLess(self.n['stagger_until'],100.)
        for actor in (self.p,self.n):
            hit=combat.hit_fields(actor,self.now)
            self.assertEqual((hit['hitZone'],hit['hitWeapon'],hit['hitSeq']),('fire','fire',3))
            self.assertNotIn('hitDirection',hit)
            self.assertNotIn('hitDisplacement',hit)
            self.assertFalse(actor.get('wounds'))
            self.assertNotIn('_push',actor)

    def test_only_exposed_actors_on_the_same_floor(self):
        self.site()
        p,n=self.p,self.n
        p['shield']=101.
        n['medicalInCar']='ambulance'
        combat.tick_fires(self.w,100.)
        p.update(shield=0.,vehicle='car-1')
        n.update(medicalInCar=None,position=[0.,3.1,106.])
        combat.tick_fires(self.w,101.)
        p.update(vehicle=None,position=[0.,-3.,106.])
        n.update(position=[1.,0.,106.])
        wall=SolidIndex([dict(bounds=[[.5,0.,105.],[.12,2.4,2.]])])
        with patch.object(self.w,'collision_solids',return_value=wall):
            combat.tick_fires(self.w,102.)
        self.assertEqual((p['hp'],n['hp']),(100,100))
        combat.tick_fires(self.w,102.05)
        self.assertEqual((p['hp'],n['hp']),(100,92))
        self.site(x=0.,y=1.3,ground=False)
        p['position']=[0.,0.,106.]
        self.w.blast_fires.popleft()
        combat.tick_fires(self.w,102.1)
        self.assertEqual(p['hp'],92)

    def test_swept_walk_hits_once_but_never_cuts_a_corner(self):
        self.site()
        self.p['position']=[-2.,0.,106.]
        trail=[[-2.+i*.2,0.,106.] for i in range(21)]
        self.assertFalse(self.move(2.,trail=trail))
        self.assertEqual(self.p['hp'],92)
        self.now+=1.5
        trail=[[2.*math.cos(i*math.pi/32),0.,106.+2.*math.sin(i*math.pi/32)] for i in range(33)]
        self.assertFalse(self.move(-2.,trail=trail))
        self.assertEqual(self.p['hp'],92)
        self.now+=1.5
        self.assertFalse(self.move(2.))
        self.assertEqual(self.p['hp'],84)

    def test_rejected_walk_does_not_apply_unverified_damage(self):
        self.site()
        self.p['position']=[-2.,0.,106.]
        trail=[[-2.+i*.2,0.,106.] for i in range(21)]
        with patch.object(self.w,'blocked',side_effect=lambda p,*_:p[0]>=-1.6):
            self.assertTrue(self.move(2.,trail=trail))
        self.assertAlmostEqual(self.p['position'][0],-1.8)
        self.assertEqual(self.p['hp'],100)
        self.assertTrue(self.move(20.))
        self.assertEqual(self.p['hp'],100)

    def test_death_uses_respawn_and_medical_flow_once_without_ballistic_wounds(self):
        self.site()
        self.p['hp']=self.n['hp']=8
        self.p['seat']='chair'
        with patch.object(self.w.medical,'enqueue',wraps=self.w.medical.enqueue) as enqueue:
            combat.tick_fires(self.w,self.now)
            combat.tick_fires(self.w,self.now+.5)
            enqueue.assert_called_once_with(self.n,self.now)
        self.assertEqual((self.p['life'],self.p['hp'],self.p['position']),(2,100,list(SPAWN)))
        self.assertIsNone(self.p['seat'])
        self.assertEqual(self.p['shield'],self.now+3.)
        self.assertEqual(self.n['hp'],0)
        self.assertNotIn('hitWeapon',combat.hit_fields(self.p,self.now))
        bodies=self.w.player_defeats(self.now)+self.w.village.corpses(self.now)
        self.assertEqual(len(bodies),2)
        for body in bodies:
            self.assertEqual(body['hitWeapon'],'fire')
            self.assertTrue(body['fatalHit'])
            self.assertEqual(body['wounds'],[])

    def test_fatal_crossing_cannot_fire_from_the_new_life(self):
        self.site()
        self.p.update(position=[-2.,0.,106.],hp=8)
        with self.assertRaises(CaptureError):
            self.w.request('p',dict(action='pulse',lease=self.p['lease'],life=1,
                           yaw=0.,position=[2.,0.,106.],syncMove=True,weapon='launcher',direction=[0.,0.,-1.]))
        self.assertEqual(self.p['life'],2)
        self.assertFalse(self.w.pending_blasts)
        self.assertFalse(self.w.shot_events)
        self.assertEqual(self.w.player_defeats(self.now)[0]['position'],[0.,0.,106.])

    def test_no_contact_queries_outside_hazards(self):
        self.site(x=10.)
        with patch.object(self.w,'collision_solids',side_effect=AssertionError('unexpected geometry scan')):
            combat.tick_fires(self.w,100.)
            combat.tick_fires(self.w,110.)
            combat.tick_fires(self.w,112.)
        self.assertFalse(self.w.blast_fires)
