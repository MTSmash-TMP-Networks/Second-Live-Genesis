"""Harbor errands use the original fleet, actual road access and shared parking."""
import math
import tempfile
import unittest

from city_life import shop_open
from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from residential_parking import residential_bays
from vehicle_service import parked_in


class HarborVisitsTests(unittest.TestCase):
    def make_world(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.]
        wall=[1800.]
        w=FreeWorld(tmp.name,clock=lambda:clock[0],wall=lambda:wall[0])
        self.addCleanup(w.stop_simulation)
        w.enter('observer',{'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['observer']['position']=[-8.,0.,270.]
        w._simulation_active=True;w._simulating=True
        w.village.event.next_at=math.inf
        return w,clock,wall

    def approach(self,w,key,bay_key):
        trip=w.city_life.regional_visitors[key];car=trip['car'];plan=trip['plans'][bay_key]
        trip['cursor']=trip['order'].index(bay_key)
        trip['check_at']=0.
        route=w.traffic.routes[car['route']]
        car['d']=plan['bay']['entry']-17.
        x,z,a=route.sample(car['d']);car.update(position=[x,.085,z],yaw=a,speed=5.)
        return trip,car,plan

    def test_sites_and_shared_parking(self):
        w,clock,wall=self.make_world();city=w.city_life
        self.assertEqual(len(city.harbor_parking),8)
        self.assertGreaterEqual(len(city.regional_visitors),6)
        bays=[b for b in residential_bays(w) if b['kind'] in ('hotel','shop')]
        self.assertEqual(len(bays),8)
        self.assertEqual(len({b['id'] for b in bays}),8)
        for i,b in enumerate(bays):
            for other in bays[i+1:]:
                self.assertGreater(math.dist(b['position'],other['position']),5.)
        sites={p['site'] for v in city.regional_visitors.values() for p in v['plans'].values()}
        self.assertEqual(sites,{'hotel','harbor:2','harbor:4','harbor:6'})
        for index in (2,6):
            site=w.terrain.doc['harbor']['buildings'][index];x,z=site['x'],site['z']-site['d']/2
            self.assertFalse(w.blocked([x,0.,z+.2]),'door')
            self.assertTrue(w.blocked([x+3.,0.,z+.15]),'wall')
            self.assertFalse(w.blocked([x,0.,site['z']-1.]),'checkout access')
            self.assertFalse(shop_open('harbor:'+str(index),3.))
            self.assertTrue(shop_open('harbor:'+str(index),12.))

    def test_occupied_bay_and_closed_shop_not_reserved(self):
        w,clock,wall=self.make_world();city=w.city_life
        for trip in city.all_visits():trip['check_at']=math.inf
        trip,car,plan=self.approach(w,'car-2','book-west')
        wall[0]=3*150.;city.refresh(clock[0],3.)
        city.visit_tick(clock[0]);self.assertEqual(trip['phase'],'cruise')
        wall[0]=12*150.;clock[0]+=2.;city.refresh(clock[0],12.)
        other=w.traffic.cars['car-1'];original=other['position'][:]
        other.update(position=plan['bay']['p'][:],yaw=plan['bay']['yaw'],npc=False)
        city.visit_tick(clock[0]);self.assertEqual(trip['phase'],'cruise')
        other['position']=original;clock[0]+=1.;city.visit_tick(clock[0])
        self.assertEqual(trip['phase'],'road')
        self.assertIn('commuteStopD',car)
        self.assertEqual(trip['bay_key'],'book-west')

    def test_four_real_round_trips(self):
        for key,bay_key in (('car-1','market-east'),('car-2','book-west'),('car-3','pizza-west'),('car-6','car-8')):
            with self.subTest(key=key,destination=bay_key):
                w,clock,_=self.make_world();city=w.city_life;t=w.traffic
                for v in city.all_visits():v['check_at']=math.inf
                trip,c,plan=self.approach(w,key,bay_key)
                phases=[];activities=set();actor=None;old=c['position'][:]
                for i in range(3600):
                    clock[0]+=.05;w.players['observer']['seen']=clock[0]
                    w.village.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
                    t.tick(w,clock[0])
                    phase=trip['phase'];n=trip['actor']
                    self.assertLess(math.dist(old,c['position']),.8,'no position jumps')
                    old=c['position'][:]
                    if not phases or phase!=phases[-1]:phases.append(phase)
                    if n:
                        if actor is None:actor=n
                        self.assertIs(n,actor)
                        self.assertEqual(n['hp'],100)
                        self.assertEqual(n['driverCar'],key)
                        self.assertTrue(parked_in(c,t.service.parking))
                        self.assertTrue(c['parked'])
                        self.assertEqual(sum(m is n for m in w.village.npcs),0 if phase=='inside' else 1)
                        activities.add(n.get('activity'))
                    if phase=='cruise' and 'depart' in phases:break
                expected='inside' if plan['site']=='hotel' else 'shop'
                self.assertEqual(phases,['road','arrive','walk',expected,'return','depart','cruise'])
                if expected=='shop':self.assertIn('purchase',activities)
                self.assertTrue(c['npc']);self.assertEqual(c['hp'],100)
                self.assertNotIn(actor,w.village.npcs)
                self.assertNotIn('commuteConnector',c)


if __name__=='__main__':unittest.main()
