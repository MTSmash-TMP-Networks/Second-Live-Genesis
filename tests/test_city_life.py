"""World Life Phase 2: calendar, real driving, shop shifts and encounters."""
import math
import tempfile
import unittest
from unittest.mock import patch

from city_life import DAYS, opening_hours, shop_open, weekday
from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from house_routines import daily_routine


class CityLifeTests(unittest.TestCase):
    def make_world(self, hours=8.5):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.]
        wall=[hours*150.]
        w=FreeWorld(tmp.name,clock=lambda:clock[0],wall=lambda:wall[0])
        self.addCleanup(w.stop_simulation)
        w.enter('observer',{'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['observer']['position']=[-69.57,.075,-5.]
        w._simulating=True;w._simulation_active=True
        self.addCleanup(setattr,w,'_simulation_active',False)
        w.village.event.next_at=math.inf
        return w,clock,wall

    def tick(self,w,clock):
        clock[0]+=.05
        w.village.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
        w.traffic.tick(w,clock[0])

    def test_calendar_and_weekend_shifts(self):
        market,cafe='building-0-1','building-1-1'
        self.assertEqual(DAYS[weekday(5*24+1)],'Samstag')
        self.assertEqual(weekday(7*24+1),0)
        self.assertTrue(shop_open(market,7.))
        self.assertFalse(shop_open(market,20.5))
        self.assertFalse(shop_open(cafe,7.5))
        self.assertTrue(shop_open(cafe,8.))
        self.assertEqual(opening_hours(market,5*24),(8.5,18.))
        self.assertFalse(shop_open(market,6*24+18.))
        self.assertTrue(shop_open(cafe,6*24+20.))
        self.assertEqual(daily_routine(5*24+23,0),daily_routine(6*24+.5,0))
        self.assertTrue(all(daily_routine(10,i)[0]=='work' for i in range(7)))
        self.assertTrue(0<sum(daily_routine(5*24+10.9,i)[0]=='work' for i in range(7))<7)
        self.assertEqual(daily_routine(6*24+7,0)[0],'sleep')

    def test_snapshot_and_orderly_closing(self):
        w,clock,wall=self.make_world(10)
        v=w.village;city=w.city_life
        public=city.snapshot()
        self.assertEqual(public['weekday'],'Montag')
        self.assertTrue(public['shops']['building-0-1']['open'])
        self.assertEqual(w.window_snapshot()['cityLife']['commuteCars'],2)
        n=v.life.actors[-100];j=v.life.journeys[-100]
        j.life=n['life'];j.agenda=('shopping',0,0)
        v.life.start(n,j,j.agenda,clock[0])
        self.assertTrue(j.route)
        j.index=2;n['position']=list(j.route[1])
        wall[0]=21.25*150.
        clock[0]+=2.
        city.refresh(clock[0])
        v.life.step(n,clock[0],.05,21.25,w.players,0.)
        # A shop closing changes the agenda, never the character's HP
        # or the door's ability to be opened for safe egress.
        self.assertTrue(not j.route or not j.outbound)
        self.assertEqual(n['hp'],100)
        self.assertFalse(city.snapshot()['shops']['building-0-1']['open'])
        self.assertTrue(city.snapshot()['shops']['building-1-1']['open'])

    def test_round_trip_actual_traffic_and_unique_identity(self):
        w,clock,wall=self.make_world()
        city=w.city_life;trips=list(city.trips.values())
        self.assertEqual(len(trips),2)
        ordinary={k:c for k,c in w.traffic.cars.items() if k.startswith('car-')}
        initial={k:c['position'][:] for k,c in ordinary.items()}
        for hour,destination in ((8.5,'work'),(21.5,'home')):
            wall[0]=hour*150.
            phases={t['slot']:set() for t in trips}
            for _ in range(4600):
                before={t['slot']:t['car']['position'][:] for t in trips}
                self.tick(w,clock)
                for t in trips:
                    n,c=t['actor'],t['car'];phase=t['phase']
                    phases[t['slot']].add(phase)
                    self.assertLess(math.dist(before[t['slot']],c['position']),.6)
                    self.assertEqual(sum(r is n for r in w.village.npcs),int(phase=='parked'))
                    self.assertEqual(c['npc'],phase!='parked')
                    self.assertEqual(c['avatar'],n['avatar'])
                if all(t['phase']=='parked' and t['location']==destination for t in trips):break
            for t in trips:
                self.assertEqual(t['location'],destination,(hour,t['slot'],t['phase'],t['car']['position']))
                self.assertEqual(t['phase'],'parked')
                self.assertTrue({'depart','road','arrive','parked'}<=phases[t['slot']])
            self.assertEqual(city.snapshot()['commuters'],0)
        self.assertGreaterEqual(sum(math.dist(initial[k],c['position'])>1 for k,c in ordinary.items()),8)

    def test_hotel_loop_drivers_park_visit_and_rejoin_traffic(self):
        from vehicle_service import parked_in
        w,clock,_=self.make_world()
        w.players['observer']['position']=w.hotel_arrival()
        visits=w.city_life.visitors
        self.assertEqual(len(visits),2)
        phases={key:set() for key in visits}
        drivers={}
        # Use the real start positions. A driver crossing from the far
        # side must wait until the bus has pulled away from the stop.
        for _ in range(3100):
            before={k:v['car']['position'][:] for k,v in visits.items()}
            self.tick(w,clock)
            for key,trip in visits.items():
                c,n,phase=trip['car'],trip['actor'],trip['phase']
                phases[key].add(phase)
                self.assertLess(math.dist(before[key],c['position']),.6)
                outdoors=[r for r in w.village.npcs if r.get('driverCar')==key]
                self.assertEqual(len(outdoors),int(phase in ('walk','return')))
                if phase in ('walk','return','inside'):
                    self.assertIs(drivers.setdefault(key,n),n)
                    self.assertEqual(parked_in(c,w.residential_parking)['kind'],'hotel')
                    self.assertFalse(c['npc'])
                    if phase=='inside':self.assertLess(math.dist(n['position'],[1.6,0.,254.]),.9)
                    else:self.assertIs(outdoors[0],n)
            if all('depart' in phases[k] and v['phase']=='cruise' for k,v in visits.items()):break
        for key,trip in visits.items():
            self.assertTrue({'road','arrive','walk','inside','return','depart'}<=phases[key])
            self.assertEqual(trip['phase'],'cruise')
            self.assertTrue(trip['car']['npc'])
            self.assertNotIn('commuterSlot',trip['car'])

    def test_guest_returns_without_reclaiming_a_taken_car(self):
        w,clock,_=self.make_world()
        player=w.players['observer']
        player['position']=[0.,0.,252.]
        trip=w.city_life.visitors['car-8']
        c=trip['car']
        c['d']=trip['hotel']['entry']-18.
        x,z,a=w.traffic.routes[c['route']].sample(c['d'])
        c.update(position=[x,.085,z],yaw=a,speed=5.)
        for _ in range(400):
            self.tick(w,clock)
            if trip['phase']=='inside':break
        self.assertEqual(trip['phase'],'inside')
        n,c=trip['actor'],trip['car']
        player['position']=trip['hotel']['board'][:]
        w.traffic.enter(w,'observer',player,{'id':c['id']},clock[0])
        w.city_life.visit_tick(trip['until']+.1)
        self.assertEqual(c['owner'],'observer')
        self.assertFalse(c['npc'])
        self.assertEqual(trip['phase'],'cruise')
        self.assertNotIn('commuterSlot',c)
        self.assertEqual(sum(r is n for r in w.village.npcs),1)

    def test_live_obstacle_and_driver_takeover(self):
        w,clock,_=self.make_world()
        city=w.city_life;trip=city.trips[-100];n=trip['actor'];c=trip['car']
        n['position']=trip['home']['board'][:]
        j=w.village.life.journeys[n['slot']]
        self.assertTrue(city.before_walk(n,j,('work',0,0),clock[0],.05))
        self.assertNotIn(n,w.village.npcs)
        start=c['position'][:]
        with patch.object(w.traffic,'occupied',return_value=True):
            city.step_car(c,.05,w.traffic.static(w),clock[0])
        self.assertEqual(c['position'],start)
        self.assertEqual(c['speed'],0.)
        # The existing vehicle ejection path returns the same civilian,
        # not a generated reserve driver.
        actor=w.traffic.disembark_npc(w,c,trip['home']['board'],clock[0])
        self.assertIs(actor,n)
        self.assertEqual(sum(r is n for r in w.village.npcs),1)
        self.assertNotIn(c['id'],city.cars)
        self.assertNotIn('commuteStopD',c)
        self.assertNotIn('commuteConnector',c)

    def test_commuter_waits_in_the_bay_for_a_pedestrian_then_pulls_out(self):
        w,clock,_ = self.make_world()
        city = w.city_life
        trip = city.trips[-100]
        driver,car = trip['actor'],trip['car']
        driver['position'] = trip['home']['board'][:]
        j=w.village.life.journeys[driver['slot']]
        self.assertTrue(city.before_walk(driver,j,('work',0,0),clock[0],.05))
        walker = w.village.life.actors[-102]
        x,_,z = trip['home']['out'].crossing
        walker.update(moving=True,position=[x,.075,z+3.5],velocity=[0.,0.,-1.35])
        static = w.traffic.static(w)
        start = car['position'][:]
        city.step_car(car,.05,static,clock[0])
        self.assertEqual(car['position'],start)
        self.assertEqual(trip['progress'],0.)
        walker['position'][2]=z-4.
        city.step_car(car,.05,static,clock[0]+.05)
        self.assertGreater(trip['progress'],0.)
        self.assertIsNone(trip['blocked_since'])

    def test_parked_car_player_takeover_cancels_only_its_commute(self):
        w,clock,_=self.make_world()
        city=w.city_life;trip=city.trips[-100];n=trip['actor'];c=trip['car']
        player=w.players['observer']
        player['position']=trip['home']['board'][:]
        w.traffic.enter(w,'observer',player,{'id':c['id']},clock[0])
        self.assertEqual(c['owner'],'observer')
        self.assertIn(n,w.village.npcs)
        self.assertNotIn(n['slot'],city.trips)
        self.assertIn(-101,city.trips)
        self.assertNotIn('commuterSlot',c)

    def test_driver_defeat_keeps_original_resident(self):
        w,clock,_=self.make_world()
        city=w.city_life;trip=city.trips[-100];n=trip['actor'];c=trip['car']
        n['position']=trip['home']['board'][:]
        j=w.village.life.journeys[n['slot']]
        self.assertTrue(city.before_walk(n,j,('work',0,0),clock[0],.05))
        self.assertTrue(w.traffic.hit_driver(w,c,100,clock[0]))
        self.assertIs(next(r for r in w.village.npcs if r['slot']==n['slot']),n)
        self.assertEqual(n['hp'],0)
        self.assertNotIn(n['slot'],city.trips)

    def test_weekend_does_not_launch_commute(self):
        w,clock,_=self.make_world(5*24+10.)
        city=w.city_life;t=city.trips[-100];n=t['actor']
        n['position']=t['home']['board'][:]
        j=w.village.life.journeys[n['slot']]
        city.refresh(clock[0])
        self.assertFalse(city.before_walk(n,j,('work',5,0),clock[0],.05))
        self.assertIn(n,w.village.npcs)
        self.assertFalse(t['car']['npc'])

    def test_peaceful_visitor_uses_existing_actor_and_no_attack(self):
        w,clock,_=self.make_world()
        event=w.village.event
        n=w.village.life.actors[-100]
        # Put the observer and visitor by the same existing pedestrian.
        p=n['position'][:];p[2]+=1.2
        w.players['observer']['position']=[p[0],p[1],p[2]+3.]
        self.assertTrue(event.start(p,clock[0],mode='social'))
        with patch.object(event,'line_of_sight',return_value={'impact':True}),patch.object(event,'attack') as attack:
            event.step(clock[0]+.1,.05)
            self.assertEqual(event.actor['activity'],'talk')
            self.assertIsNotNone(event.actor['dialogue'])
            self.assertIsNone(event.actor['weapon'])
            event.step(clock[0]+5.,.05)
            self.assertEqual(event.phase,'leave')
            attack.assert_not_called()
        event.finish(clock[0]+6.)
        self.assertFalse(any(n.get('eventRole') for n in w.village.npcs))


if __name__=='__main__':unittest.main()
