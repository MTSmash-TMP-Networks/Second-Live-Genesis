"""Exercise the actual pedestrian step against time-limited rocket fires."""
from copy import deepcopy
import math
import tempfile
import unittest
from unittest.mock import patch

import free_combat as combat
from free_traffic import SolidIndex
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from village_maintenance import fire_step


class FireEvasionTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.enter('a',{'slot':0,'nickname':'a','avatar':DEFAULT_AVATAR})
        w.players['a']['position']=[41.,0.,65.]
        w.traffic.cars.clear()
        self.staff=next(n for n in w.village.npcs if n.get('staffRole')=='cafe')
        self.n=w.village.npcs[0]
        self.n.update(position=[38.,0.,66.],home=[38.,0.,66.],route=0,visit_after=math.inf)
        w.village.npcs[:]=[self.n]

    def fire(self,x,z):
        p=(x,self.w.village.walk_height(x,z),z)
        combat._residual_fire(self.w,p,'world',self.now-.5)

    def walk(self,count):
        n=self.w.village.npcs[0]
        positions=[]
        for _ in range(count):
            previous=n['position'][:]
            self.now+=.05
            self.w.tick_village(self.now)
            p=n['position']
            self.assertLessEqual(math.hypot(p[0]-previous[0],p[2]-previous[2]),.18)
            self.assertFalse(self.w.blocked(p))
            positions.append(p[:])
        return positions

    def test_patrol_curves_around_flames_without_waiting_for_extinction(self):
        # This fixture moves an actor to a patrol 100 m away from the city.
        # Do not let the live day's shopping/commute override that target.
        self.w.village.life.journeys.pop(self.n['slot'],None)
        self.fire(38.,68.5)
        path=self.walk(143)
        self.assertGreater(min(math.hypot(x-38.,z-68.5) for x,_,z in path),1.55)
        self.assertGreater(max(abs(x-38.) for x,_,_ in path),1.55)
        self.assertLess(min(math.dist(p,[38.,0.,71.]) for p in path),.08)
        self.assertEqual(self.n['hp'],100)
        self.assertTrue(combat.active_fires(self.w,self.now))

    def test_overlapping_fires_interrupt_conversation_and_allow_escape(self):
        self.n.update(activity='talk',socialPartner=-99,socialUntil=self.now+5.)
        self.fire(37.4,66.)
        self.fire(38.6,66.)
        self.walk(1)
        self.assertEqual(self.n['activity'],'evade')
        self.assertIsNone(self.n.get('socialPartner'))
        self.assertEqual(self.n['hp'],100-combat.FIRE_DAMAGE)
        self.walk(18)
        x,_,z=self.n['position']
        self.assertGreater(min(math.hypot(x-cx,z-66.) for cx in (37.4,38.6)),1.55)
        hp=self.n['hp']
        self.walk(25)
        self.assertEqual(self.n['hp'],hp)
        self.assertIsNone(self.n['weapon'])

    def test_pedestrians_escape_between_two_rows_of_three_fires(self):
        # A local "turn away from the closest fire" rule gets stuck here.
        walkers=self.w.village.npcs

        for i in range(1,6):
            walkers.append(deepcopy(self.n))
        for i,n in enumerate(walkers):
            p=[38.+1.5*(i%3),0.,64.+i//3]
            n.update(slot=-100-i,position=p,home=p[:])
            self.fire(38.+1.65*(i%3),64.+3.2*(i//3))
        self.walk(45)
        areas=combat.active_fires(self.w,self.now)
        self.assertEqual(len(areas),6)
        for n in walkers:
            x,_,z=n['position']
            self.assertTrue(all(math.hypot(f.x-x,f.z-z)>f.radius for f in areas))
            self.assertGreaterEqual(n['hp'],100-2*combat.FIRE_DAMAGE)

    def test_employee_leaves_counter_then_walks_back(self):
        # The cafe only resumes service during opening hours. Do not let
        # the host clock choose between the daytime and overnight cases.
        self.w.day.wall=lambda:self.w.village.day_seconds*.5
        self.w.village.npcs[:]=[self.staff]
        home=self.staff['home'][:]
        self.fire(home[0],home[2])
        self.walk(32)
        self.assertGreater(math.dist(self.staff['position'],home),1.55)
        self.assertIsNone(self.staff['activity'])
        self.walk(179)
        self.assertEqual(self.staff['position'],home)
        self.assertEqual(self.staff['activity'],self.staff['staffActivity'])
        self.w.day.wall=lambda:0.
        self.walk(20)
        self.assertEqual(self.staff['position'],home)
        self.assertIsNone(self.staff['activity'])

    def test_returning_patient_waits_out_an_unsafe_waypoint(self):
        self.fire(38.,68.5)
        waypoint=[38.,0.,68.5]
        self.n.update(medicalState='returning',medicalPath=[waypoint])
        self.walk(30)
        self.assertEqual(self.n['position'],self.n['home'])
        self.assertEqual(self.n['medicalPath'],[waypoint])
        self.walk(154)
        self.assertGreater(self.n['position'][2],66.4)
        self.assertEqual(self.n['hp'],100)

    def test_wall_upper_floor_and_ambulance_protect_from_false_evasion(self):
        self.fire(38.9,66.)
        wall=SolidIndex([dict(bounds=[[38.4,0.,65.],[.2,3.,2.]])])
        with patch.object(self.w,'collision_solids',return_value=wall):
            self.assertIsNone(fire_step(self.w,self.n,self.now,.05))
        self.n['position'][1]=3.
        self.assertIsNone(fire_step(self.w,self.n,self.now,.05))
        self.n.update(position=self.n['home'][:],medicalInCar=True)
        self.assertIsNone(fire_step(self.w,self.n,self.now,.05))
