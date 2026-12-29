"""Expanded map patrols, real distant dispatches and custody transport."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from police_station import cell_route


class PoliceRegionsTests(unittest.TestCase):
    def make_world(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.]
        w=FreeWorld(tmp.name,lambda:clock[0],wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True;w.village.event.next_at=math.inf
        return w,clock

    def test_two_patrols_cover_districts_and_ridge_with_clear_drivable_lanes(self):
        w,_=self.make_world();t=w.traffic
        patrols=w.law.patrols
        self.assertEqual(len(patrols),2)
        self.assertEqual(len(w.law.reserve.teams),2)
        self.assertGreater(patrols[1]['position'][2],244.)
        self.assertLess(patrols[0]['position'][2],100.)
        points=[];static=t.static(w);original=t.cars;t.cars={}
        try:
            for car in patrols:
                r=t.routes[car['route']]
                self.assertTrue(r.patrol_region)
                points.extend(r.center(d) for d in range(0,int(r.length),4))
                for d in range(0,int(r.length),2):
                    x,z,a=r.sample(d);p=[x,t.terrain.height(x,z)+.085,z]
                    self.assertFalse(t.occupied(w,car,p,a,static,walkers=False),(car['id'],p))
        finally:t.cars=original
        expected=[(x,z) for x in (-78,-16,48,112) for z in (266,310,354)]
        expected.extend((x,z) for x in (-47,16,80) for z in (244,288,332,376))
        expected.extend([(0.,100.),(0.,145.),(-65.,-30.),(0.,-73.7),(-53.,416.)])
        for p in expected:self.assertLess(min(math.dist(p,q) for q in points),3.,p)

    def test_harbor_speed_enforcement(self):
        w,clock=self.make_world();p=w.law.patrols[1];t=w.traffic;r=t.routes[p['route']]
        w.enter('driver',{'slot':1,'nickname':'driver','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        actor=w.players['driver'];c=t.cars['car-1'];d=p['d']+15.
        x,z,a=r.sample(d);pos=[x,.085,z]
        c.update(owner='driver',npc=False,ownerLife=actor['life'],position=pos[:],yaw=a,speed=18.)
        actor.update(vehicle=c['id'],vehicleRole='driver',position=pos[:])
        for _ in range(28):
            clock[0]+=.05;w.law.tick(clock[0],.05,set())
        case=w.law.cases[id(actor)]
        self.assertEqual(case.phase,'stop');self.assertIs(case.patrol,p)
        self.assertTrue(p['blueLight'])

    def test_three_long_range_response_drives(self):
        for key,goal in [('police-patrol-1',[46.45,.085,350.]),('police-patrol-2',[0.,.085,-100.]),('police-station-1',[-76.45,.085,350.])]:
            with self.subTest(key=key):
                w,clock=self.make_world();t=w.traffic;c=t.cars[key]
                if key.startswith('police-station'):
                    c.update(stationDuty=True,npc=True,parked=False,driverAway=False)
                c.update(patrolTarget=goal,patrolUrgency=4,blueLight=True,siren=True)
                start=math.dist(c['position'],goal);self.assertGreater(start,250.)
                old=c['position'][:]
                for i in range(2200):
                    clock[0]+=.05;t.tick(w,clock[0])
                    self.assertLess(math.dist(old,c['position']),1.45)
                    old=c['position'][:]
                    if math.dist(old,goal)<8.:break
                self.assertLess(math.dist(old,goal),8.)
                self.assertEqual(c['hp'],100)

    def test_first_distant_dispatch_has_a_bounded_allowance_and_no_new_sighting(self):
        w,clock=self.make_world();law=w.law;near,far=law.patrols
        near['hp']=0
        w.enter('target',{'slot':1,'nickname':'target','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        actor=w.players['target'];actor['position']=[0.,0.,-100.]
        law.report(actor,'Körperverletzung',clock[0]);case=law.cases[id(actor)];old=case.expires
        law.tick(clock[0],.05,set());self.assertIs(case.patrol,far)
        self.assertGreater(case.expires,old);self.assertLessEqual(case.expires-old,45.)
        previous=case.expires;last=case.last_known[:]
        actor['position']=[100.,0.,-100.]
        clock[0]+=3.;law.tick(clock[0],.05,set())
        self.assertTrue(case.searching);self.assertEqual(case.last_known,last)
        self.assertEqual(case.expires,previous);self.assertEqual(case.stars,3)

    def test_harbor_arrest_transports_to_real_cell(self):
        w,clock=self.make_world();t=w.traffic;c=w.law.patrols[1]
        w.enter('target',{'slot':1,'nickname':'target','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        actor=w.players['target'];r=t.routes[c['route']]
        x,z,_=r.sample(c['d']+9.);actor['position']=[x,0.,z]
        c['speed']=0.;w.law.report(actor,'Körperverletzung',clock[0])
        phases=[];previous=actor['position'][:];long_drive=False
        # This is the live, uncontrolled traffic fixture: a civilian can
        # encounter a stopped patrol while real-time path budgets alter its
        # arrival time. Do not require an invulnerable police car. Require
        # any initial loss of health to be caused by actual external contact.
        original_collision=t.collision;external_impacts=[]
        def collision(world,other,*args,**kwargs):
            before=c['hp']
            result=original_collision(world,other,*args,**kwargs)
            if other is not c and c['hp']<before:
                external_impacts.append((other['id'],before,c['hp']))
            return result
        t.collision=collision
        for _ in range(3500):
            clock[0]+=.05;actor['seen']=clock[0];w.tick_village(clock[0])
            case=w.law.cases.get(id(actor));self.assertIsNotNone(case)
            if case.phase=='arrest':
                stage=case.transport.stage
                if not phases or phases[-1]!=stage:phases.append(stage)
                if stage=='drive':
                    self.assertEqual(actor['vehicle'],c['id'])
                    self.assertEqual(actor['position'],c['position'])
                    long_drive=long_drive or case.transport.until-clock[0]>75.
                if stage=='cell':break
            self.assertLess(math.dist(actor['position'],previous),3.5)
            previous=actor['position'][:]
        self.assertEqual(phases,['escort','boarding','drive','arrival','intake','booking','cell'])
        self.assertTrue(long_drive);self.assertTrue(actor.get('detained'))
        self.assertTrue(w.cell_locks)
        self.assertLess(math.dist(actor['position'],cell_route(w.police_station,case.transport.cell)[-1]),.2)
        self.assertGreater(c['hp'],55)
        self.assertIsNone(c.get('fireAt'))
        self.assertGreater(c.get('driverHp',100),0)
        if c['hp']!=100:
            self.assertTrue(external_impacts, f'Unexplained patrol damage: {c["hp"]}')
            self.assertEqual(external_impacts[0][1],100)
            # Keep diagnostics visible when a real third-party accident
            # occurs. The three dedicated drive tests still require 100 HP.
            print('Custody trip external traffic impacts:',external_impacts)
