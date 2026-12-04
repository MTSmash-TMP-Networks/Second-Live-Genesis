"""Shared taxi stand, access and site-reservation regressions.

Run with PYTHONPATH=. python -B scripts/taxi_parking_smoke.py.
SECOND_LIVE_TAXI_PROFILE may name a JSON profile measured from the original
workshop by taxi_parking_smoke.mjs; the source fixtures always run as well.
"""
import json
import math
import os
from pathlib import Path
import tempfile
import unittest

from free_world import FreeWorld, SPAWN
from free_traffic import car_bounds
from vehicle_service import choose_taxi_parking, overlap_box
from village_structure import BUILDING_LAYOUT, load_native_buildings


def profiles():
    yield 'source', {}
    for driveable in (True, False):
        workshop={**BUILDING_LAYOUT['service']['workshop'], 'nativeOnly':True,
                  'nativeScale':.7, 'size':[14.5,4.54,15.], 'center':[9.95,0.,9.05],
                  'driveable':driveable, 'bayX':9.2, 'bayZ':8.9}
        # The real luxury SUV is wider than the old fallback collision box.
        vehicle={'size':[2.354037,1.848110,4.964593], 'base':0.}
        yield 'native-driveable' if driveable else 'native-exterior', {
            'service':{'workshop':workshop}, 'vehicles':{'luxury-suv':vehicle}}
    if os.environ.get('SECOND_LIVE_TAXI_PROFILE'):
        path=Path(os.environ['SECOND_LIVE_TAXI_PROFILE']);profile=json.loads(path.read_text())
        if profile.get('format')=='second-live-native-buildings-v1':
            # The Docker bank includes separate validated hospital/interior
            # profiles. Use the same loader as the server, not just its JSON.
            yield 'complete-native-bank', load_native_buildings(path.parent)
        else:
            yield 'original-workshop', profile


class TaxiParkingTest(unittest.TestCase):
    def test_stand_matches_server_and_has_clear_vehicle_and_pedestrian_access(self):
        for label, profile in profiles():
            with self.subTest(layout=label), tempfile.TemporaryDirectory() as tmp:
                world=FreeWorld(tmp,lambda:100.,native_buildings=profile)
                traffic=world.traffic;service=traffic.service;station=service.station
                self.assertIsNotNone(station)
                parking=station.get('taxiParking');self.assertIsNotNone(parking)
                taxi=traffic.cars['car-11'];self.assertTrue(taxi['parked'])
                self.assertEqual(taxi['position'],parking['position'])
                self.assertEqual(taxi['yaw'],parking['yaw'])
                self.assertEqual(taxi['kind'],'taxi')
                self.assertTrue(traffic.taxi_available(taxi),'The waiting NPC taxi accepts a passenger')
                self.assertEqual(world.window_snapshot()['serviceStation']['taxiParking'],parking)
                b,s=parking['bounds'];fit=station['modelFit']['workshop']
                native_rear=station['origin'][2]+fit['center'][2]+fit['size'][2]/2
                self.assertGreater(b[2],native_rear+.75,'Taxi apron intersects actual workshop footprint')
                self.assertFalse(overlap_box(b,s,*car_bounds(service.position,service.yaw,service.collision_shape)))
                if world.medical.station:
                    self.assertFalse(overlap_box(b,s,*world.medical.station['bounds']))
                    self.assertTrue(world.medical.clear(world.medical.position,world.medical.yaw,list(world.solid_rows()),walkers=False))
                self.assertTrue(service.dynamic_clear(world,service.position,service.yaw,parts=list(world.solid_rows()),walkers=False))
                self.assertTrue(service.reserved(b,s))
                self.assertEqual(traffic.tire_surfaces.at(*taxi['position'][::2]),'parking')
                self.assertEqual(traffic.tire_surfaces.at(b[0]+.5,parking['position'][2]),'parking')
                self.assertNotEqual(taxi['position'][::2],[5.8,133.])
                static=traffic.static(world)
                start,end=parking['position'],parking['entry']
                steps=math.ceil(math.dist(start,end)/.25)
                for i in range(steps+1):
                    p=[a+(b-a)*i/steps for a,b in zip(start,end)]
                    self.assertFalse(traffic.occupied(world,taxi,p,parking['yaw'],static,walkers=False),('blocked road access',p))
                # Walk from the hotel spawn along the road and then beside
                # the driver's door, without entering the taxi's hull.
                pickup=parking['pickup'];path=[SPAWN[:],[0.,0.,pickup[2]],pickup]
                for start,end in zip(path,path[1:]):
                    steps=max(1,math.ceil(math.dist(start,end)/.25))
                    for i in range(steps+1):
                        p=[a+(b-a)*i/steps for a,b in zip(start,end)]
                        p[1]=world.village.walk_height(p[0],p[2])
                        self.assertFalse(world.blocked(p),('blocked pickup footpath',p))
                self.assertTrue(traffic.in_reach(taxi,pickup))
                # Reserving the whole access remains necessary after the
                # taxi leaves, otherwise a player build can trap it later.
                taxi['position']=[0.,.085,135.]
                self.assertTrue(service.reserved([b[0]+.5,0.,b[2]+.5],[1.,2.,1.]))
                print(label, 'workshop',station['origin'], 'taxi',parking['position'], 'road',parking['entry'])

    def test_waiting_taxi_boards_without_replacing_driver(self):
        from game_accounts import DEFAULT_AVATAR
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            traffic=world.traffic;taxi=traffic.cars['car-11']
            session=world.enter('rider',{'slot':0,'nickname':'Rider','avatar':DEFAULT_AVATAR})
            row=world.players['rider'];row['position']=traffic.service.station['taxiParking']['pickup'][:]
            traffic.ride(world,'rider',row,{'id':taxi['id']},100.)
            self.assertEqual(row['vehicleRole'],'passenger')
            self.assertTrue(taxi['npc']);self.assertTrue(taxi['taxiWait']);self.assertIsNone(taxi['owner'])
            self.assertTrue(taxi['parked'])
            before=taxi['position'][:]
            departure=traffic.taxi_departure_plan(world,taxi)
            self.assertIsNotNone(departure,'Taxi must have a checked way from its stand onto a road')
            index,d,path=departure;self.assertTrue(path);self.assertEqual(taxi['position'],before)
            self.assertLess(math.dist(path[0][1],before),.8)
            x,z,_=traffic.routes[index].sample(d+24.)
            traffic.taxi_destination(world,'rider',row,{'destination':[x,z]},100.)
            self.assertFalse(taxi['parked']);self.assertTrue(taxi['taxiDeparture']);self.assertEqual(taxi['position'],before)
            self.assertFalse(taxi['taxiWait']);self.assertTrue(taxi['passPath'])
            traffic.release('rider',row,100.)
            self.assertIsNone(taxi.get('passenger'));self.assertTrue(taxi['npc'])

    def test_occupied_apron_is_skipped_without_removing_scenery(self):
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            station=world.traffic.service.station;before=station['taxiParking']
            occupied=[r['bounds'] for r in world.solid_rows()]
            occupied.extend(r['bounds'] for r in world.street_furniture.values())
            obstacle=[[before['position'][0]-1.,0.,before['position'][2]-1.],[2.,4.,2.]]
            after=choose_taxi_parking(world,station,occupied+[obstacle])
            self.assertIsNotNone(after)
            self.assertNotEqual(before['position'],after['position'])
            self.assertFalse(overlap_box(*after['bounds'],*obstacle))
            self.assertEqual(station['taxiParking'],before,'Search must not mutate the existing station')


if __name__=='__main__':
    unittest.main(verbosity=2)
