"""Reinforcement calls reuse a bounded roster, the actual doors and the real traffic solver."""
import math
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from police_reserve import at_home
from world_capture import CaptureError


class StationResponseTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,key in enumerate(('driver','other'),1):
            w.enter(key,dict(slot=slot,nickname=key,avatar=DEFAULT_AVATAR))
        self.actor=w.players['driver']
        self.law=w.law
        self.reserve=w.law.reserve
        self.teams=self.reserve.teams
        self.z=w.police_station['origin'][2]
        w.village.event.next_at=math.inf

    def step(self,full=False):
        self.now+=.05
        w=self.w
        if full:
            for a in w.players.values():a['seen']=self.now
            w.village._step(self.now,.05,w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            w.traffic.tick(w,self.now)
        else:self.law.tick(self.now,.05,set())

    def wanted(self,reason='Tötungsdelikt'):
        # A visible moving target stays in the lead car's field of view.
        c=self.law.patrols[0]
        x,z,_=self.w.traffic.routes[c['route']].sample(c['d']+15.)
        car=self.w.traffic.cars['car-1']
        car.update(owner='driver',npc=False,ownerLife=self.actor['life'],position=[x,.085,z],speed=17.)
        self.actor.update(vehicle=car['id'],vehicleRole='driver',position=car['position'][:])
        if reason:self.law.report(self.actor,reason,self.now)
        return car

    def test_two_crews_walk_to_their_actual_cars_then_join_once(self):
        self.wanted()
        crews=[n for t in self.teams for n in self.reserve.crew(t)]
        self.assertEqual(len({n['slot'] for n in crews}),4)
        w=self.w
        x,_,z=w.police_station['origin']
        seen=set()
        for n in crews:
            self.assertIn(n,w.village.npcs)
            self.assertLess(n['position'][0],x+5.)
            self.assertFalse(w.blocked(n['position']))
        for i in range(330):
            self.step()
            for n in crews:
                if n in w.village.npcs and abs(n['position'][0]-x-5.)<.12:
                    self.assertLess(abs(n['position'][2]-z),1.2)
                    seen.add(n['slot'])
            if i==55:
                status=self.law.public(self.actor,self.now)
                self.assertEqual(status['reinforcements'],1)
                self.assertEqual(status['patrolCount'],1)
                with self.assertRaisesRegex(CaptureError,'Streifenwagen im Einsatz'):
                    w.traffic.enter(w,'other',w.players['other'],{'id':self.teams[0].car['id']},self.now)
        self.assertEqual(seen,{n['slot'] for n in crews})
        status=self.law.public(self.actor,self.now)
        self.assertEqual(status['patrolCount'],4)
        self.assertNotIn('reinforcements',status)
        self.assertIn(self.reserve.desk,w.village.npcs)
        self.assertFalse(w.blocked(self.reserve.desk['position']))
        self.assertLess(math.dist(self.reserve.desk['position'],self.reserve.desk['post']),1.3)
        packet={c['id']:c for c in w.traffic.snapshot(w.players)}
        for t in self.teams:
            row=packet[t.car['id']]
            self.assertTrue(row['stationDuty'] and row['npc'] and row['blueLight'] and row['siren'])
            self.assertEqual((row['patrolDriverSlot'],row['passengerSlot']),
                             tuple(n['slot'] for n in self.reserve.crew(t)))
        for n in crews:self.assertNotIn(n,w.village.npcs)
        for _ in range(8):
            self.law.report(self.actor,'Körperverletzung',self.now)
            self.step()
        self.assertEqual(len(self.law.cases[id(self.actor)].units),4)
        w.disconnect('driver')
        for _ in range(260):self.step()
        for n in crews:self.assertEqual(sum(m is n for m in w.village.npcs),1)
        for t in self.teams:self.assertFalse(t.car.get('stationDuty') or t.car['npc'])

    def test_station_crew_makes_arrest_transports_and_walks_back_inside(self):
        # Even with both road patrols unavailable, an ordinary case can
        # reach the cell without spawning officers at the suspect.
        for c in self.law.patrols:c['hp']=0
        self.actor['position']=[0.,.085,self.z-32.]
        self.law.report(self.actor,'Körperverletzung',self.now)
        dispatched=self.teams[0]
        stages=set()
        for i in range(2100):
            self.step(True)
            state=self.law.public(self.actor,self.now) or {}
            stages.add(state.get('stage'))
            if state.get('stage')=='drive':
                self.assertEqual(self.actor['vehicle'],dispatched.car['id'])
            if i>100 and not self.law.cases and all(t.stage=='station' and
                    all(math.dist(n['position'],n['post'])<1.6 for n in self.reserve.crew(t)) for t in self.teams):
                break
        else:self.fail((stages,[t.stage for t in self.teams]))
        self.assertTrue({'escort','drive','booking','cell'}<=stages)
        self.assertFalse(self.w.cell_locks)
        for t in self.teams:
            self.assertTrue(at_home(t.car) and t.car['parked'] and not t.car.get('stationDuty'))
            self.assertTrue(all(n in self.w.village.npcs for n in self.reserve.crew(t)))

    def test_abort_or_blocked_car_never_takes_a_player_or_patient(self):
        self.wanted()
        first,second=self.teams
        first.car['owner']='other'
        for _ in range(60):self.step()
        self.assertEqual(second.stage,'approach')
        self.assertFalse(first.car.get('stationDuty'))
        patient=self.reserve.crew(second)[0]
        patient['medicalState']='waiting'
        self.step()
        self.assertFalse(second.car.get('stationDuty'))
        self.law.forget(self.actor,self.now)
        for _ in range(100):self.step()
        self.assertEqual(first.car['owner'],'other')
        self.assertEqual(patient['medicalState'],'waiting')
        self.assertFalse(any(t.car['npc'] for t in self.teams))

    def test_driver_hit_uses_existing_officer_and_releases_disabled_car(self):
        self.wanted()
        team=self.teams[0]
        for _ in range(240):self.step()
        c=team.car
        self.assertEqual(team.stage,'out')
        driver,partner=self.reserve.crew(team)
        self.assertTrue(self.w.traffic.hit_driver(self.w,c,100,self.now))
        self.step()
        self.assertEqual(c['medicalSlot'],driver['slot'])
        self.assertTrue(driver['medicalState'])
        self.assertEqual(driver['hp'],0)
        self.assertIn(partner,self.w.village.npcs)
        case=self.law.cases[id(self.actor)]
        self.assertEqual([f.officer for f in case.foot],[partner])
        self.assertTrue(partner['patrolOfficer'] and not partner.get('stationOfficer'))
        self.assertFalse(c.get('stationDuty') or c.get('patrolTarget') or c.get('npc'))
        self.assertEqual(sum(n is driver for n in self.w.village.npcs),1)
        self.law.forget(self.actor,self.now)
        self.assertNotIn(c['id'],self.law.returning)
        self.assertTrue(partner['stationOfficer'] and driver['stationOfficer'])
        self.assertEqual(driver['hp'],0)

    def test_disconnect_while_suv_is_airborne_keeps_both_station_officers(self):
        self.wanted()
        for _ in range(270):self.step()
        team=self.teams[0]
        c=team.car
        x,y,z=c['position']
        self.w.traffic.blast_car(c,[x-1.,y+.4,z],[1.,0.,0.],130,1.,self.now)
        self.step(True)
        self.assertTrue(c.get('contactVelocity'))
        self.assertIn(c['id'],self.law.exits)
        for n in self.reserve.crew(team):self.assertNotIn(n,self.w.village.npcs)
        self.w.disconnect('driver')
        for _ in range(160):self.step(True)
        self.assertNotIn(c['id'],self.law.exits)
        self.assertEqual(team.stage,'station')
        for n in self.reserve.crew(team):
            self.assertTrue(n['stationOfficer'] and not n.get('patrolOfficer'))
            self.assertEqual(sum(m['slot']==n['slot'] for m in self.w.village.npcs),1)

    def test_officer_can_run_after_a_sprinting_suspect(self):
        c=self.law.patrols[0]
        c['speed']=0.
        x,z,_=self.w.traffic.routes[c['route']].sample(c['d']+12.)
        self.actor.update(stance='sprint',position=[x,0.,z])
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.step()
        officer=self.law.cases[id(self.actor)].officer
        start=officer['position'][:]
        for _ in range(20):self.step()
        self.assertGreater(math.dist(start,officer['position']),3.5)
        self.assertLessEqual(math.dist(start,officer['position']),4.8)

    def test_pull_away_keeps_the_same_team_on_the_case(self):
        car=self.wanted('Körperverletzung')
        c=self.law.patrols[0]
        car['speed']=c['speed']=0.
        self.step()
        case=self.law.cases[id(self.actor)]
        unit=case.units[0]
        self.assertIsNotNone(unit.officer)
        self.assertIsNotNone(unit.cover)
        car['speed']=10.
        for _ in range(20):
            self.step()
            self.assertIn(unit,case.units)
            self.assertTrue(c['blueLight'])
        self.assertTrue(c['npc'] and c['siren'] and not c['patrolHalt'])
        self.assertFalse(self.law.returning)

    def test_prolonged_flight_escalates_a_speed_check(self):
        self.wanted(None)
        for _ in range(45):self.step()
        self.assertEqual(self.law.public(self.actor,self.now)['phase'],'stop')
        for _ in range(100):self.step()
        status=self.law.public(self.actor,self.now)
        self.assertEqual(status['phase'],'wanted')
        self.assertEqual(status['reason'],'Flucht vor Verkehrskontrolle')
        self.assertEqual(status['stars'],3)
