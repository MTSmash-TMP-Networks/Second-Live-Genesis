"""Taxi motion from the workshop stand through the two hotel signals."""
import math
import tempfile
import unittest
from types import SimpleNamespace

from free_traffic import STEP, Traffic
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from traffic_flow import STOP, TaxiApproach, TrafficFlow
from vehicle_handling import reset_motion


class TaxiMotionTests(unittest.TestCase):
    def test_workshop_departure_and_trip_to_village(self):
        with tempfile.TemporaryDirectory() as tmp:
            w=FreeWorld(tmp,lambda:100.)
            w.enter('rider',{'slot':0,'nickname':'Rider','avatar':DEFAULT_AVATAR})
            t=w.traffic
            car=t.cars['car-11']
            # Keep the actual terrain, obstacles and lights, with no queue.
            t.cars={car['id']:car}
            w.village.npcs=[]
            t.weather=None
            rider=w.players['rider']
            rider['position']=t.service.station['taxiParking']['pickup'][:]
            t.ride(w,'rider',rider,{'id':car['id']},100.)
            t.taxi_destination(w,'rider',rider,{'destination':[-65.,-25.]},100.)
            self.assertFalse(t.snapshot(w.players)[0]['passing'])
            joined=None
            for i in range(1200):
                p=car['position'][:]
                speed=car['speed']
                t.tick(w,100.+(i+1)*STEP)
                self.assertEqual(car['position'],rider['position'])
                self.assertLessEqual(speed-car['speed'],.55,'abrupt stop at the adjacent signal')
                if joined is None:
                    self.assertGreater(math.dist(p,car['position']),.0005,'paused at a curve sample')
                    if not car.get('taxiDeparture'):joined=(i+1)*STEP
                if car.get('taxiWait'):break
            self.assertIsNotNone(joined)
            self.assertLess(joined,18.)
            self.assertTrue(car.get('taxiWait'))
            self.assertLess(math.dist(car['position'][::2],car['taxiDestination']),.025)
            self.assertEqual(car['speed'],0.)
            self.assertEqual(car['hp'],100)

    def test_passenger_cruise_respects_weather_and_ordinary_traffic(self):
        terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.,doc={})
        t=Traffic(terrain,lambda:0.)
        t.routes=[SimpleNamespace(length=300.,sample=lambda d:(0.,-d,0.))]
        flow=TrafficFlow(t,{})
        world=SimpleNamespace(revision=0,players={},village=SimpleNamespace(npcs=[]))
        def speed(weather,active):
            t.weather=weather
            car=dict(id='ride',kind='taxi',route=0,d=0.,speed=0.,steer=0.,cruise=6.25,
                     assetModel='luxury-suv',position=[0.,.085,0.],yaw=0.,hp=100,npc=True)
            reset_motion(car)
            if active:car.update(passenger='rider',taxiDropoffD=180.)
            t.cars={car['id']:car}
            for i in range(120):flow.npc_step(world,car,STEP,[],i*STEP)
            return car['speed']
        self.assertAlmostEqual(speed(None,False),6.25)
        dry=speed(None,True)
        wet=speed({'rain':1.,'wetness':1.,'temperature':10.},True)
        snow=speed({'snow':1.,'cover':1.,'temperature':-4.},True)
        self.assertAlmostEqual(dry*3.6,45.)
        self.assertGreater(dry,wet)
        self.assertGreater(wet,snow)

    def test_departure_obeys_its_own_signal_and_keeps_merge_distance(self):
        terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.,doc={})
        t=Traffic(terrain,lambda:0.)
        route=SimpleNamespace(length=300.,sample=lambda d:(0.,56.-d,0.))
        t.routes=[route]
        flow=TrafficFlow(t,{})
        world=SimpleNamespace(revision=0,players={},village=SimpleNamespace(npcs=[]))
        car=dict(id='ride',kind='taxi',route=0,d=0.,speed=0.,steer=0.,cruise=6.25,
                 assetModel='luxury-suv',position=[0.,.085,84.],yaw=0.,hp=100,npc=True,
                 passenger='rider',taxiDropoffD=20.,taxiDeparture=True)
        reset_motion(car)
        t.cars={car['id']:car}
        car['passPath']=TaxiApproach(car,[(0.,[0.,.085,56.],0.,False)],route,0.)
        oncoming={**car,'position':[-3.,.085,70.],'yaw':math.pi}
        self.assertEqual(flow.follow_speed(oncoming,6.),6.)
        signal=dict(center=[0.,62.],arms=[{'id':'west-country'},{'id':'hotel-south'}],
                    phase='green',active=0,holder=None,blocked={})
        flow.routes[0]=[dict(junction=signal,arm='west-country',d=294.)]
        for i in range(120):
            flow.npc_step(world,car,STEP,[],i*STEP)
            self.assertGreaterEqual(car['position'][2],62.+STOP-1e-6)
        self.assertAlmostEqual(car['position'][2],62.+STOP)
        self.assertAlmostEqual(car['speed'],0.)
        signal['active']=1
        for i in range(120,320):
            flow.npc_step(world,car,STEP,[],i*STEP)
            if car.get('taxiWait'):break
        self.assertEqual(signal['holder'],car['id'])
        self.assertNotIn('passPath',car)
        self.assertTrue(car.get('taxiWait'))
        self.assertAlmostEqual(car['position'][2],36.,delta=.001)
