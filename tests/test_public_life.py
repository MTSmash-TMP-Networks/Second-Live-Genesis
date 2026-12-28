"""Public transit, larger parks and weather-aware beach visitors."""
import math
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box, chair_pose
from game_accounts import DEFAULT_AVATAR
from park_life import intersects
from world_capture import CaptureError

class PublicLifeTests(unittest.TestCase):
    def make_world(self,wall_time=12.*150.):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.];wall=[wall_time]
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
        # Stagger the end of breaks. A shower interrupts even a long one.
        self.assertEqual(len({n['publicRestUntil'] for n in actors.values()}),6)
        v.weather.update(rain=.8,temperature=10.)
        for _ in range(100):self.tick(w,clock)
        self.assertTrue(all(not n.get('seat') for n in actors.values()))
        self.assertTrue(all(n['hp']>0 and w.terrain.water(n['position'][0],n['position'][2])==0 for n in actors.values()))
        for _ in range(60):self.tick(w,clock)
        poles=[p['bounds'][0] for p in w.public_life.sites['beach-east']['colliders'] if p['type']=='umbrella']
        for n in actors.values():
            if n['dailyPlace']!='beach-east':continue
            self.assertLess(min(math.dist(n['position'],pole) for pole in poles),1.)
            self.assertFalse(w.blocked(n['position']))

    def test_cool_dry_morning_has_both_reclining_and_walking_visitors(self):
        # Use the actual clock and seasonal front (07:35, about 7 C). A
        # permanent 12 C cut-off used to idle all four guests on the sand.
        w,clock=self.make_world(1798453137.)
        self.observer(w,'visitor',1,[131.,.55,50.])
        start={n['slot']:n['position'][:] for n in w.village.npcs if n.get('dailyPlace')=='beach-east'}
        walked=set()
        for _ in range(160):
            clock[0]+=.05
            w.tick_village(clock[0])
            for n in w.village.npcs:
                if n['slot'] in start and n['moving'] and math.dist(n['position'],start[n['slot']])>2.:
                    walked.add(n['slot'])
        guests=[n for n in w.village.snapshot() if n['slot'] in start]
        resting=[n for n in guests if n.get('seat')]
        self.assertTrue(resting and walked)
        self.assertEqual(len(resting)+len(walked),4)
        for n in resting:
            self.assertEqual(n['seat']['kind'],'lie')
            self.assertEqual(n['activity'],'rest')
            self.assertEqual(n['position'],chair_pose(w.furniture_part(n['seat']['id']))['position'])
            self.assertFalse(n['moving'])

    def test_beach_guests_wait_for_cushions_to_dry_after_rain(self):
        # A mild day immediately after a shower, then dry conditions.
        w,clock=self.make_world(1798943346.)
        self.observer(w,'visitor',1,[131.,.55,50.])
        guests=[n for n in w.village.npcs if n.get('dailyPlace')=='beach-east']
        for _ in range(120):
            clock[0]+=.05
            w.tick_village(clock[0])
            self.assertFalse(any(n.get('seat') for n in guests))
        self.assertGreater(w.village.weather['temperature'],12.)
        self.assertEqual(w.village.weather['rain'],0.)
        self.assertGreater(w.village.weather['wetness'],.5)
        w.day.wall=lambda:1798943646.
        for _ in range(400):
            clock[0]+=.05
            w.tick_village(clock[0])
        self.assertEqual(w.village.weather['wetness'],0.)
        self.assertTrue(any(n.get('seat') for n in guests))

    def test_preferred_loungers_occupied_or_blocked_choose_free_neighbours(self):
        w,clock=self.make_world()
        visitors=[n for n in w.village.npcs if n.get('dailyPlace')=='beach-east']
        busy=set()
        for i,n in enumerate(visitors):
            _,part,entry,_=w.public_life.visitors[n['slot']]
            player=self.observer(w,'beach-'+str(i),i+1,entry)
            if i%2==0:w.sit(player,{'id':part['id']},clock[0])
            busy.add(part['id'])
        w.village.weather.update(temperature=24.,rain=0.,snow=0.)
        for _ in range(320):
            self.tick(w,clock)
            for n in visitors:
                if not n.get('seat'):
                    self.assertFalse(w.blocked(n['position']))
                    self.assertFalse(w.terrain.water(n['position'][0],n['position'][2]))
        taken={n['seat']['id'] for n in visitors if n.get('seat')}
        self.assertEqual(len(taken),4)
        self.assertFalse(taken & busy)
        self.assertEqual(sum(bool(p.get('seat')) for p in w.players.values()),2)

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
