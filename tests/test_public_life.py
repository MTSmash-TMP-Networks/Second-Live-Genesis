"""Public transit, larger parks and weather-aware beach visitors."""
import math
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box, chair_pose
from game_accounts import DEFAULT_AVATAR
from park_life import intersects
from world_capture import CaptureError

class PublicLifeTests(unittest.TestCase):
    def make_world(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.];wall=[12.*150.]
        w=FreeWorld(tmp.name,clock=lambda:clock[0],wall=lambda:wall[0])
        self.addCleanup(w.stop_simulation)
        self.addCleanup(setattr,w,'_simulation_active',False)
        w._simulating=True;w._simulation_active=True;w.village.event.next_at=math.inf
        w.village.weather.update(rain=0.,snow=0.,temperature=24.)
        return w,clock

    def observer(self,w,key,slot,p):
        w.enter(key,{'slot':slot,'nickname':key,'avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players[key]['position']=p[:]
        return w.players[key]

    def tick(self,w,clock):
        clock[0]+=.05
        w.village.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
        w.traffic.tick(w,clock[0]);w.traffic.separate_pedestrians(w)

    def test_sites_and_colliders(self):
        w,_=self.make_world();sites=w.public_life.sites
        self.assertEqual({k for k,r in sites.items() if r['kind']=='park'},{'park-central','park-country'})
        self.assertEqual(len(w.public_life.visitors),6)
        for k,r in sites.items():
            self.assertTrue(w.park_life.reserved(*r['bounds']))
            for part in r['colliders']:
                self.assertIn(part,w.collision_solids())
                self.assertIs(w.furniture_part(part['id']),part)
                self.assertIn(part['id'],{p['id'] for p in w.scene_packet()['buildings']})
            if r['kind']=='park':
                self.assertEqual(r['bounds'][1][0]*r['bounds'][1][2],432.)
                self.assertFalse(w.blocked([r['aisle'],0.,r['center']]))
                self.assertEqual(sum(p['type']=='sofa' for p in r['colliders']),4)
        beach=sites['beach-east'];self.assertEqual(len(beach['colliders']),16)
        for part in beach['colliders']:
            if part['type']!='bed':continue
            x,y,z=chair_pose(part)['position']
            self.assertAlmostEqual(w.village.walk_height(x,z),y,places=5)
            self.assertEqual(w.terrain.water(x,z),0.)

    def test_player_lounges_and_stands_on_the_actual_slope(self):
        w,clock=self.make_world()
        chair=next(p for p in w.public_life.sites['beach-east']['colliders'] if p['id'].endswith('lounger-1'))
        x,y,z=chair_pose(chair)['position'];p=[x,w.village.walk_height(x,z-.88),z-.88]
        player=self.observer(w,'visitor',1,p)
        self.assertEqual(w.sit(player,{'id':chair['id']},clock[0]),'Hinlegen')
        self.assertEqual(player['seat']['kind'],'lie')
        w.release_invalid_seats(clock[0]);self.assertTrue(player.get('seat'))
        self.assertEqual(w.stand(player,clock[0]+1),'Aufgestanden')
        self.assertFalse(w.blocked(player['position']))

    def test_actual_npc_sunbathing_and_weather_departure(self):
        w,clock=self.make_world();v=w.village
        self.observer(w,'beach',1,[131.,.55,50.])
        for i,k in enumerate(('park-central','park-country'),2):
            r=w.public_life.sites[k];self.observer(w,k,i,[r['aisle'],0.,r['center']])
        v.weather.update(rain=0.,snow=0.,temperature=24.)
        for _ in range(320):self.tick(w,clock)
        actors={n['slot']:n for n in v.npcs if w.public_life.manages(n)}
        self.assertEqual(sum((n.get('seat') or {}).get('kind')=='lie' for n in actors.values()),4)
        self.assertEqual(sum((n.get('seat') or {}).get('kind')=='sit' for n in actors.values()),2)
        v.weather.update(rain=.8,temperature=10.)
        for _ in range(100):self.tick(w,clock)
        self.assertTrue(all(not n.get('seat') for n in actors.values()))
        self.assertTrue(all(n['hp']>0 and w.terrain.water(n['position'][0],n['position'][2])==0 for n in actors.values()))

    def test_full_bus_loop_and_boarding_in_live_traffic(self):
        w,clock=self.make_world();t=w.traffic;b=w.public_transit;c=b.car
        self.assertIsNotNone(c)
        self.assertEqual([s['id'] for s in b.stops],['country','coast','village'])
        # All three bays have a validated connector outside the travel lane,
        # not a parked car blocking a permanent stop in the road.
        for s in b.stops:
            self.assertTrue(b.reserved)
            self.assertGreater(math.dist(s['p'],s['board']),1.6)
            self.assertGreater(len(s['enter'].points),20)
            self.assertGreater(len(s['leave'].points),20)
            self.assertTrue(any(intersects(r,([s['p'][0]-.1,0.,s['p'][2]-.1],[.2,2.,.2])) for r in b.reserved))
        self.observer(w,'beach',1,[131.,.55,50.])
        player=self.observer(w,'rider',2,[-69.57,.075,-5.])
        visited=[];boarded=exited=False;movement={k:0. for k in t.cars}
        for _ in range(3900):
            before={k:cc['position'][:] for k,cc in t.cars.items()}
            self.tick(w,clock)
            for k,cc in t.cars.items():movement[k]+=math.dist(before[k],cc['position'])
            if c['busAtStop'] and (not visited or visited[-1]!=b.index):
                visited.append(b.index)
                if not boarded:
                    player['position']=b.stops[b.index]['board'][:]
                    with self.assertRaises(CaptureError):t.enter(w,'rider',player,{'id':c['id']},clock[0])
                    self.assertIn('Buslinie 1',t.ride(w,'rider',player,{'id':c['id']},clock[0]))
                    boarded=True
                elif not exited:
                    self.assertEqual(player['position'],c['position'])
                    self.assertEqual(t.exit(w,'rider',player,clock[0]),'Ausgestiegen')
                    exited=True
                if len(visited)>=4:break
            elif boarded and not exited and c['speed']>2.2:
                self.assertEqual(player['position'],c['position'])
        self.assertEqual(visited,[0,1,2,0])
        self.assertTrue(boarded and exited)
        self.assertGreaterEqual(sum(d>10. for d in movement.values()),8)
        self.assertEqual(c['hp'],100)
        self.assertTrue(c['npc'])
        self.assertIsNone(c.get('passenger'))
        row=next(r for r in t.snapshot(w.players) if r['id']==c['id'])
        self.assertTrue(row['publicBus'] and row['busAtStop'])
        self.assertEqual(row['busNextStop'],'Küstenweg')

if __name__=='__main__':unittest.main()
