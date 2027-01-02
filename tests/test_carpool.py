"""Coordinated commutes keep each resident in exactly one place."""
import math
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from house_routines import daily_routine, HOUSEHOLD_INDEX
from world_capture import CaptureError


class CarpoolTests(unittest.TestCase):
    def setUp(self):
        data=tempfile.TemporaryDirectory()
        self.addCleanup(data.cleanup)
        self.now=100.
        w=self.w=FreeWorld(data.name,clock=lambda:self.now,wall=lambda:8.5*150.)
        self.addCleanup(w.stop_simulation)
        w.enter('observer',{'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['observer']['position']=[-69.57,.075,-5.]
        w._simulating=True;w._simulation_active=True
        self.addCleanup(setattr,w,'_simulation_active',False)
        w.village.event.next_at=math.inf
        self.city=w.city_life
        self.trip=self.city.trips[-100]

    def test_households_meet_talk_share_cars_and_disembark(self):
        w=self.w
        fleet=set(w.traffic.cars)
        spoken=set();departed=set()
        for _ in range(950):
            self.now+=.05
            w.village.tick(self.now,w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            w.traffic.tick(w,self.now)
            for slot,t in self.city.trips.items():
                c=t['car'];rider=t['mate']
                for n in (t['actor'],rider):
                    if n.get('activity')=='talk' and n.get('dialogue'):
                        spoken.add(n['slot'])
                    self.assertEqual(sum(a is n for a in w.village.npcs),int(t['phase']=='parked'))
                if t['phase']=='road' and slot not in departed:
                    row=next(row for row in w.traffic.snapshot(w.players) if row['id']==c['id'])
                    self.assertIsNone(row['driverSlot'])
                    self.assertEqual(row['carpoolDriverSlot'],slot)
                    self.assertEqual(row['passengerSlot'],rider['slot'])
                    self.assertEqual(row['passengerAvatar'],rider['avatar'])
                    self.assertIn(rider['slot'],self.city.seated)
                    departed.add(slot)
            if self.trip['location']=='work' and len(departed)==2:break
        self.assertEqual(departed,{-100,-101})
        self.assertEqual(spoken,{-100,-101,-108,-105})
        self.assertEqual(set(w.traffic.cars),fleet)
        self.assertEqual(self.trip['location'],'work')
        self.assertNotIn('carpool',self.trip['car'])
        self.assertNotIn(-108,self.city.seated)
        rider=self.trip['mate']
        self.assertIs(w.village.life.actors[-108],rider)
        self.assertGreater(math.dist(rider['position'],self.trip['actor']['position']),.8)
        self.assertTrue(w.seat_space_clear(rider,rider['position']))
        # A short morning ride can finish before the later partner's
        # original breakfast ends. Stay at work until that shift catches up.
        original=daily_routine(7.7,HOUSEHOLD_INDEX[-108])
        self.assertEqual(original[0],'breakfast')
        self.assertEqual(self.city.shared_agenda(-108,original,7.7,0.,self.now)[0],'work')
        later=daily_routine(12.3,HOUSEHOLD_INDEX[-108])
        self.assertEqual(self.city.shared_agenda(-108,later,12.3,0.,self.now),later)

    def test_driver_does_not_transport_absent_or_late_partner(self):
        w=self.w;t=self.trip;driver=t['actor'];rider=t['mate']
        driver['position']=t['home']['board'][:]
        j=w.village.life.journeys[driver['slot']]
        j.agenda=('work',0,0)
        p=rider['position'][:]
        self.assertTrue(self.city.before_walk(driver,j,j.agenda,self.now,.05))
        self.assertEqual(t['phase'],'parked')
        self.now=t['deadline']-.25
        w.traffic.last=self.now
        self.assertTrue(self.city.before_walk(driver,j,j.agenda,self.now,.05))
        self.assertEqual(t['phase'],'depart')
        self.assertNotIn('carpool',t['car'])
        self.assertIn(rider,w.village.npcs)
        self.assertEqual(rider['position'],p)

    def board(self):
        w=self.w;t=self.trip;bay=t['home'];c=t['car'];agenda=('work',0,0)
        driver,rider=t['actor'],t['mate']
        driver['position']=bay['board'][:]
        rider['position']=self.city.rider_path(w,bay,c,c['position'])[-1]
        for _ in range(90):
            self.now+=.05
            w.traffic.last=self.now
            for n in (driver,rider):
                j=w.village.life.journeys[n['slot']]
                j.agenda=agenda
                self.city.before_walk(n,j,agenda,self.now,.05)
            if t['phase']=='depart':break
        self.assertIn('carpool',c)
        self.assertEqual(self.city.snapshot()['carpools'],1)
        return c

    def test_casualty_returns_original_passenger_after_safe_exit(self):
        w=self.w;c=self.board();player=w.players['observer']
        with self.assertRaisesRegex(CaptureError,'besetzt'):
            w.traffic.enter(w,'observer',player,{'id':c['id']},self.now)
        with self.assertRaisesRegex(CaptureError,'unbesetzt'):
            w.traffic.repair(w,player,{'id':c['id']})
        with patch.object(w.traffic,'safe_exit',return_value=None):
            self.assertTrue(w.traffic.hit_driver(w,c,100,self.now))
            self.assertIn('carpool',c)
            self.assertNotIn(self.trip['mate'],w.village.npcs)
        self.now+=.5
        self.city.visit_tick(self.now)
        self.city.visit_tick(self.now+.5)
        self.assertNotIn('carpool',c)
        self.assertNotIn(-100,self.city.trips)
        self.assertNotIn(-108,self.city.rider_trips)
        self.assertEqual(self.city.snapshot()['carpools'],0)
        self.assertEqual(sum(n is self.trip['mate'] for n in w.village.npcs),1)
        self.assertTrue(w.seat_space_clear(self.trip['mate'],self.trip['mate']['position']))

    def test_right_door_blocked_does_not_stack_rider_on_driver(self):
        w=self.w;t=self.trip;c=self.board();bay=t['work']
        c['position']=bay['p'][:]
        player=w.players['observer']
        player['position']=self.city.rider_path(w,bay,c,c['position'])[-1]
        self.assertFalse(self.city.drop_rider(t,self.now))
        self.assertTrue(self.city.drop_rider(t,self.now+7.))
        self.assertGreater(math.dist(t['mate']['position'],bay['board']),.8)
        self.assertGreater(math.dist(t['mate']['position'],player['position']),.8)
