"""Regional traffic must be real lane-following cars, not a second local fleet."""
import math
import tempfile
import unittest

from free_traffic import STEP
from free_world import FreeWorld


class RegionalTrafficTests(unittest.TestCase):
    def make_world(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        world=FreeWorld(directory.name,clock=lambda:100.,wall=lambda:200.)
        self.addCleanup(world.stop_simulation)
        return world

    def test_existing_fleet_covers_public_road_grid(self):
        world=self.make_world()
        t=world.traffic
        cars=[t.cars['car-'+str(i)] for i in range(1,7)]
        self.assertEqual(len({c['route'] for c in cars}),6)
        self.assertTrue(all(getattr(t.routes[c['route']],'regional',False) for c in cars))
        self.assertEqual([t.cars['car-'+str(i)]['route'] for i in (7,8,9,10,11)],
                         [4,5,0,1,2])
        self.assertEqual(t.cars['bus-2']['route'],6)
        self.assertTrue(getattr(t.routes[6],'hotel_shuttle',False))
        self.assertTrue(any(c['position'][2]>244 for c in cars))
        self.assertTrue(any(c['position'][2]<44 for c in cars))
        self.assertTrue(any(62<c['position'][2]<244 for c in cars))

        # Each direction reaches the north and the harbor, not a separate
        # disconnected loop. Collectively they cover every city-grid block.
        points=[]
        for c in cars:
            route=t.routes[c['route']]
            samples=[route.center(d) for d in range(0,math.ceil(route.length),4)]
            self.assertLess(min(p[1] for p in samples),-60.)
            self.assertGreater(max(p[1] for p in samples),370.)
            points.extend(samples)
        centers=[(x,z) for x in (-78,-16,48,112) for z in (266,310,354)]
        centers.extend((x,z) for x in (-47,16,80) for z in (244,288,332,376))
        for center in centers+[(0.,100.),(0.,145.),(-65.,-30.),(0.,-73.7)]:
            self.assertLess(min(math.dist(center,p) for p in points),3.,center)

        # Internal right-of-way controls should not create physical
        # traffic lamps/colliders or emit nonexistent light state.
        hidden=[j for j in t.flow.junctions if j.get('virtual')]
        self.assertGreater(len(hidden),0)
        visible={j['id'] for j in t.flow.snapshot()}
        self.assertTrue(all(j['id'] not in visible for j in hidden))
        self.assertTrue(all(not key.startswith('signal:'+j['id']+':')
                            for key in world.street_furniture for j in hidden))

    def test_both_weather_conditions_complete_real_regional_loops(self):
        for weather in ({'rain':1.,'wetness':1.,'temperature':10.},
                        {'snow':1.,'cover':1.,'temperature':-4.}):
            with self.subTest(weather=weather):
                world=self.make_world();t=world.traffic;t.weather=weather
                # Isolate road driving with actual static colliders, lane
                # following, suspension, local traffic and signal priority.
                # Timed NPC errands, taxi calls and bus stops have their own tests.
                world.village.npcs=[];world.players={}
                t.cars={key:c for key,c in t.cars.items() if c['npc'] and not c['parked']
                        and not c.get('publicBus') and not c.get('commuterSlot')
                        and not c.get('taxiDeparture')}
                regional={key:c for key,c in t.cars.items() if getattr(t.routes[c['route']],'regional',False)}
                self.assertEqual(len(regional),6)
                distance=dict.fromkeys(regional,0.)
                static=t.static(world)
                for i in range(16000):
                    t.last=100.+(i+1)*STEP
                    t.flow.begin_tick(world);t.flow.advance(t.last)
                    for key,c in t.cars.items():
                        start=c['d']
                        t.flow.npc_step(world,c,STEP,static,t.last)
                        if key in distance:
                            delta=(c['d']-start)%t.routes[c['route']].length
                            # A legitimate small reverse motion may wrap
                            # the station coordinate, but isn't a full lap.
                            if delta<2.:distance[key]+=delta
                    if all(distance[key]>=t.routes[c['route']].length for key,c in regional.items()):
                        break
                for key,c in regional.items():
                    self.assertGreaterEqual(distance[key],t.routes[c['route']].length,
                                            (weather,key,c['position'],distance[key]))
                    self.assertEqual(c['hp'],100)
                    self.assertTrue(c['npc'])
