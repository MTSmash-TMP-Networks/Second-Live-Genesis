"""Only a confirmed injury should reach the police case system."""
import tempfile
import unittest
from unittest.mock import patch

from free_combat import Contact, settle_blasts
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR


class CrimeReportingTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.world=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:200.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,name in enumerate(('a','b')):
            w.enter(name,{'slot':slot,'nickname':name,'avatar':DEFAULT_AVATAR})
        self.reports=[]
        w.law.report=lambda actor,why,now:self.reports.append((actor,why,now))
        self.actor,self.other=w.players.values()
        self.actor.update(shield=0.,position=[0.,0.,0.])
        self.other.update(shield=0.,position=[-10.,0.,0.])
        self.npc=w.village.npcs[0]
        self.npc.update(position=[1.25,0.,0.],home=[1.25,0.,0.])
        w.village.npcs=[self.npc]

    def fire(self,weapon,direction=(1.,0.,0.)):
        self.actor['weapon']=None if weapon=='punch' else weapon
        data=dict(weapon=weapon,direction=list(direction),target='b',damage=1000)
        return self.world.pulse('a',self.actor,data,self.now)[1]

    def test_only_confirmed_hits_and_one_report_per_shotgun_victim(self):
        self.fire('punch',(0.,0.,1.))
        self.now+=1.
        self.actor['shield']=self.now+1
        self.fire('punch')
        self.assertEqual(self.reports,[])
        self.now+=2.
        self.npc['position']=[2.,0.,0.]
        self.fire('shotgun')
        self.assertEqual(self.npc['hp'],2)
        self.assertEqual(self.reports,[(self.actor,'Körperverletzung',self.now)])

    def test_player_defeat_uses_health_before_respawn(self):
        self.other.update(position=[-1.,0.,0.],shield=self.now+1.,hp=10)
        self.fire('punch',(-1.,0.,0.))
        self.assertEqual(self.reports,[])
        self.now+=2.
        self.fire('punch',(-1.,0.,0.))
        self.assertEqual(self.other['hp'],100)
        self.assertEqual(self.reports,[(self.actor,'Tötungsdelikt',self.now)])

    def test_blast_attribution_requires_valid_arrival_and_another_victim(self):
        self.npc['position']=[3.5,0.,0.]
        shot=self.fire('launcher')
        self.assertEqual(self.reports,[])
        self.now+=shot['flight']+.001
        settle_blasts(self.world,self.now)
        self.assertLess(self.actor['hp'],100)  # own splash must not count
        self.assertEqual(self.npc['hp'],0)
        self.assertEqual(self.reports,[(self.actor,'Tötungsdelikt',self.now)])
        self.now+=3.
        self.npc.update(hp=100,position=[3.5,0.,0.])
        self.fire('launcher')
        self.actor['life']+=1
        settle_blasts(self.world,self.now+2.)
        self.assertEqual(self.npc['hp'],100)
        self.assertEqual(len(self.reports),1)

    def test_driver_injury_requires_actual_driver_damage(self):
        c=self.world.traffic.cars['car-1']
        shot=dict(origin=[0.,1.,0.],direction=[1.,0.,0.],distance=1.)
        c.update(npc=True,owner=None,driverHp=20)
        for _ in range(2):
            self.world._apply_contact('a',self.actor,'pistol',shot,Contact('driver',c),self.now,30)
        self.assertEqual(self.reports,[(self.actor,'Tötungsdelikt',self.now)])

    def test_only_driver_controlled_violent_impacts_count(self):
        t=self.world.traffic
        car=t.cars['car-1']
        car.update(owner='a',ownerLife=self.actor['life'],passenger='b',npc=False,yaw=0.)
        self.actor.update(vehicle=car['id'],vehicleRole='driver')
        self.other.update(vehicle=car['id'],vehicleRole='passenger')
        def strike(speed,passive=False):
            self.npc.update(position=[0.,0.,17.34],hp=100,vehicleDownUntil=0.)
            t.pedestrian_contact(self.world,car,[0.,.085,20.],[0.,.085,19.94],0.,speed,[],self.now,passive=passive)
            self.assertLess(self.npc['hp'],100)
        with patch.object(t,'separate_pedestrian',return_value=False):
            strike(.9)
            strike(9.,passive=True)
            car['ownerLife']+=1
            strike(9.)
            car['ownerLife']-=1
            self.assertEqual(self.reports,[])
            strike(9.)
        self.assertEqual(self.reports,[(self.actor,'Gefährlicher Unfall',self.now)])

    def test_hostile_visitor_owns_attack_and_intervention_is_exempt(self):
        event=self.world.village.event
        self.npc['position']=[4.,0.,0.]
        self.assertTrue(event.start([1.25,0.,0.],self.now))
        event.attack(self.now,.05)
        self.assertEqual(self.npc['hp'],66)
        self.assertEqual(self.reports,[(event.actor,'Körperverletzung',self.now)])
        self.fire('punch')
        self.assertLess(event.actor['hp'],100)
        self.assertEqual(len(self.reports),1)
