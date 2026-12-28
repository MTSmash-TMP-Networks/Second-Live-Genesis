"""One authoritative clock and the same seats, screens and portions as players."""
import math
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld, HouseAction, L, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from house_routines import timetable
from house_fire import COLLAPSE, ignite, tick as tick_house_fires
from test_house_routes import route_houses


class HouseRoutines(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        # Civilian shifts are staggered. Pick times when all four households
        # share the same activity in the current world clock.
        self.hour=21.7
        self.hour_seconds=L['daySeconds']/24.
        w=self.w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:self.hour*self.hour_seconds,
                           native_buildings={'village':route_houses()})
        self.addCleanup(w.stop_simulation)
        self.v=w.village
        w._simulation_active=True
        w.enter('p',dict(slot=0,nickname='Visitor',avatar=DEFAULT_AVATAR))
        self.observer=w.players['p']
        self.observer['position']=[-65.,.075,-30.]
        w.traffic.cars.clear()
        self.v.weather={}
        # Isolate one resident per home as before the shared-household
        # expansion. Keep the actual day planner and walking simulation.
        self.v.npcs=[n for n in self.v.npcs if n['slot'] in (-100,-102,-103,-105)]
        self.assertEqual(len({self.v.residents[n['slot']].building['id'] for n in self.v.npcs}),4)

    def advance(self,seconds):
        w=self.w
        # A construction crew can join while the household is eating.
        # Track the same residents for this entire observation window.
        household=[n for n in self.v.npcs if n['slot'] in self.v.residents]
        seen={n['slot']:set() for n in household}
        for i in range(round(20*seconds)):
            self.now+=.05
            self.v.tick(self.now,w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            if not i%5:w.furniture_snapshot(self.now)
            for n in household:
                seen[n['slot']].add(n.get('activity'))
                if n.get('seat'):
                    self.assertFalse(n['moving'])
                    self.assertEqual(n['seat']['position'],n['position'])
        return list(seen.values())

    def first(self):
        n=self.v.npcs[0]
        self.v.npcs=[n]
        return n,self.v.residents[n['slot']]

    def check_home_alarm(self,activity,furniture):
        self.v.npcs=list(self.v.life.actors.values())  # Include both occupants of shared sofas.
        residents=self.v.npcs[:]
        self.advance(30.)
        for n in residents:
            self.assertEqual(n['activity'],activity)
            self.assertEqual(n['seat']['type'],furniture)
            if activity=='sleeping':self.assertGreater(n['position'][1],2.)
        self.observer.update(weapon='pistol',shield=0.)
        self.w.pulse('p',self.observer,dict(weapon='pistol',direction=[0.,1.,0.]),self.now)
        fled=set()
        for _ in range(20*60):
            previous={n['slot']:n['position'][:] for n in residents if not n.get('seat')}
            self.advance(.05)
            for n in residents:
                if n.get('seat'):continue
                slot=n['slot'];p=n['position']
                self.assertFalse(self.w.blocked(p),(slot,p))
                # Seat poses may shift to the saved approach. All other
                # motion must stay within one step, including on stairs.
                if slot in previous:
                    old=previous[slot]
                    self.assertLessEqual(math.hypot(p[0]-old[0],p[2]-old[2]),.23,(slot,old,p))
                    self.assertLessEqual(abs(p[1]-old[1]),.301,(slot,old,p))
                if n['activity']=='flee' and n['moving']:
                    self.assertEqual(n['stance'],'sprint')
                    fled.add(slot)
            if len(fled)==len(residents) and all(n.get('seat') and n['activity']==activity for n in residents):break
        self.assertEqual(fled,{n['slot'] for n in residents})
        for n in residents:
            with self.subTest(activity=activity,slot=n['slot']):
                self.assertFalse(n.get('gunfire'))
                self.assertEqual(n['activity'],activity,n['position'])
                self.assertEqual(n['seat']['type'],furniture)
                part=self.w.furniture_part(n['seat']['id'])
                self.assertEqual(part['building'],self.v.residents[n['slot']].building['id'])
                if activity=='sleeping':self.assertGreater(n['position'][1],2.)

    def test_return_to_sofas_after_gunfire(self):
        self.check_home_alarm('watchingTV','sofa')

    def test_return_to_upstairs_beds_after_gunfire(self):
        self.hour=23.25
        self.check_home_alarm('sleeping','bed')

    def test_fire_wakes_resident_and_suspends_visits(self):
        npc, resident = self.first()
        self.hour = 23.
        self.advance(28.)
        self.assertEqual(npc['activity'],'sleeping')
        house = resident.building
        b, size = house['bounds']
        self.assertTrue(ignite(self.w,house['id'],[b[0],b[1]+1.,b[2]+size[2]/2],self.now))
        self.advance(.1)
        self.assertFalse(npc.get('seat'))
        self.assertNotEqual(npc['activity'],'sleeping')
        self.advance(26.)
        self.assertFalse(self.v.sheltered(npc['position']))
        self.assertFalse(npc['homeRoutine'])
        self.assertFalse(npc.get('seat'))

    def test_housemates_pass_the_shared_lamp_after_rebuild(self):
        self.hour = 23.25
        self.w.growth.remaining = math.inf
        self.v.npcs = [self.v.life.actors[slot] for slot in (-101, -105)]
        key = 'building-1-0'
        house = self.v.structure.rows[key]
        self.advance(32.)
        for npc in self.v.npcs:
            self.assertEqual(npc['activity'], 'sleeping')
        self.assertTrue(ignite(self.w, key, house['bounds'][0], self.now))
        for _ in range(round(20*COLLAPSE)+1):
            tick_house_fires(self.w, self.now+.05)
            self.advance(.05)
        self.assertEqual(house['hp'], 0)
        for npc in self.v.npcs:
            self.assertFalse(npc.get('seat'))
            self.assertFalse(self.v.sheltered(npc['position']))

        # Both occupants wait beside the same lamp. The one nearer the
        # entrance must not walk back into the other to start the route.
        job = next(t for t in self.w.maintenance.targets() if t['building']==key)
        self.assertTrue(self.w.maintenance.repair(job))
        self.advance(40.)
        beds = set()
        for npc in self.v.npcs:
            self.assertEqual(npc['activity'], 'sleeping')
            self.assertEqual(npc['seat']['type'], 'bed')
            self.assertEqual(self.w.furniture_part(npc['seat']['id'])['building'], key)
            beds.add(npc['seat']['id'])
        self.assertEqual(len(beds), 2)

    def test_timetable_stagger_and_midnight(self):
        self.assertEqual(timetable(21.6,0),('sleep',0))
        self.assertEqual(timetable(21.6,3),('evening',0))
        for index in range(4):
            self.assertEqual(timetable(23.,index),timetable(28.,index))
            self.assertEqual(timetable(31.5,index),('breakfast',1))
            self.assertEqual(timetable(37.,index),('lunch',1))
            self.assertEqual(timetable(43.,index),('dinner',1))

    def test_supper_to_morning_all_homes_and_stairs(self):
        self.advance(25)
        def household_snapshot():
            rows=self.v.snapshot()
            self.assertEqual(sum(bool(n.get('builderRole')) for n in rows),2)
            residents=[n for n in rows if n['slot'] in self.v.residents]
            self.assertEqual(len(residents),4)
            return residents
        snap=household_snapshot()
        self.assertEqual({n['activity'] for n in snap},{'watchingTV'})
        self.assertEqual({n['seat']['type'] for n in snap},{'sofa'})
        self.assertEqual(len(self.w.furniture_snapshot(self.now)),4)
        self.hour=23.25
        self.advance(24)
        self.assertFalse(self.w.house_actions)
        beds=household_snapshot()
        self.assertEqual({n['activity'] for n in beds},{'sleeping'})
        self.assertTrue(all(n['seat']['kind']=='lie' and n['position'][1]>2. for n in beds))
        self.assertEqual(len({n['seat']['id'] for n in beds}),4)
        self.hour=26.
        with patch.object(self.w,'seat_resident',side_effect=AssertionError('repeated reservation')):
            self.advance(1.)
        self.assertEqual([n['seat'] for n in beds],[n['seat'] for n in household_snapshot()])
        # A vote can advance the shared clock, including while the village
        # is out of sight. All residents must wake up without a client event.
        self.w.day.offset=5.25*self.hour_seconds
        seen=self.advance(49)
        self.assertTrue(all({'cooking','eating'}<=actions for actions in seen),seen)
        self.assertTrue(all(not n.get('seat') and not n.get('homeRoutine') for n in self.v.npcs))
        meals=self.w.furniture_snapshot(self.now)
        self.assertEqual([m.get('portions') for m in meals],[1,1])

    def test_player_keeps_control_of_tv_and_occupied_bed(self):
        npc,r=self.first()
        tv=r.fixture('media')
        self.w.house_actions[tv]=HouseAction('media',self.now)
        self.advance(18.)
        self.assertEqual(npc['activity'],'watchingTV')
        self.w.house_actions.pop(tv)
        self.advance(.1)
        self.assertEqual(npc['activity'],'relaxing')
        self.assertNotIn(tv,self.w.house_actions)
        self.w.house_actions[tv]=HouseAction('media',self.now)
        bed=r.available('bed')[0]
        self.observer['position']=r.paths[bed][-1][:]
        self.w.sit(self.observer,dict(id=bed),self.now)
        self.hour=23.
        self.advance(24)
        self.assertEqual(npc['activity'],'sleeping')
        self.assertNotEqual(npc['seat']['id'],bed)
        self.assertEqual(self.observer['seat']['id'],bed)
        self.assertIn(tv,self.w.house_actions)

    def test_player_meal_is_not_stolen(self):
        npc,r=self.first()
        self.hour=6.25
        table=r.fixture('dining')
        self.w.house_actions[table]=HouseAction('dining',self.now,1)
        seen,=self.advance(26.)
        self.assertNotIn('eating',seen)
        self.assertNotIn('cooking',seen)
        self.assertEqual(self.w.house_actions[table].portions,1)

    def test_seat_damage_and_emergency_release(self):
        npc,r=self.first()
        self.advance(20.)
        self.assertEqual(npc['activity'],'watchingTV')
        r.part(r.destination)['hp']=0
        self.w.revision+=1
        self.w.release_invalid_seats(self.now)
        self.advance(.15)
        self.assertIsNone(npc.get('seat'))
        self.assertNotIn(r.fixture('media'),self.w.house_actions)
        self.hour=23.
        self.advance(39.)
        self.assertEqual(npc['activity'],'sleeping')
        self.v.damage_npc(npc,None,8,self.now,'fire',weapon='fire')
        self.assertIsNone(npc['seat'])
        self.assertFalse(npc.get('homeRoutine'))
        self.assertEqual(npc['hp'],92)
        self.assertFalse(self.w.blocked(npc['position']))

    def test_player_in_doorway_stops_resident_and_can_move_away(self):
        npc,r=self.first()
        self.observer['position']=r.paths[r.available('sofa')[0]][0][:]
        self.advance(8.)
        self.assertGreaterEqual(math.dist(npc['position'],self.observer['position']),.62)
        self.assertFalse(npc.get('seat'))
        self.observer['position']=[-65.,.075,-30.]
        self.advance(28.)
        self.assertEqual(npc['activity'],'watchingTV')
