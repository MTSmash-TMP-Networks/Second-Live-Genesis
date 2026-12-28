"""Public transit, larger parks and weather-aware beach visitors."""
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing

from free_world import FreeWorld, SPAWN, ray_box, chair_pose
from game_accounts import DEFAULT_AVATAR
from park_life import intersects
from world_capture import CaptureError

class PublicLifeTests(unittest.TestCase):
    def make_world(self,wall_time=12.*150.,*,saved=None):
        if saved is None:
            tmp=tempfile.TemporaryDirectory()
            self.addCleanup(tmp.cleanup)
            saved=tmp.name
        clock=[100.];wall=[wall_time]
        w=FreeWorld(saved,clock=lambda:clock[0],wall=lambda:wall[0])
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
        beach=sites['beach-east'];self.assertEqual(sum(p['type'] in ('bed','umbrella') for p in beach['colliders']),16)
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

    def test_beach_swim_round_trip_and_reoccupied_lounger(self):
        w,clock=self.make_world()
        viewer=self.observer(w,'visitor',1,[131.,.55,50.])
        w.village.weather.update(temperature=25.,rain=0.,snow=0.,storm=0.,wetness=0.,cover=0.)
        visitors=[n for n in w.village.npcs if w.public_life.manages(n) and n['dailyPlace']=='beach-east']
        self.assertEqual([(n['avatar']['model'],n['avatar']['beachOutfit']) for n in visitors],
                         [(5,1),(16,2),(2,3),(15,4)])
        rested={};waded=set();swam={};returned=set();overlap=False
        for _ in range(1450):
            old={n['slot']:(n['position'][:],bool(n.get('seat'))) for n in visitors}
            self.tick(w,clock)
            if all(n.get('swimming') for n in visitors):overlap=True
            for n in visitors:
                slot=n['slot'];q=n['position']
                if n.get('seat'):
                    rested.setdefault(slot,n['seat']['id'])
                    if slot in swam:
                        returned.add(slot)
                        self.assertNotEqual(n['seat']['id'],viewer['seat']['id'])
                    continue
                if not old[slot][1]:self.assertLess(math.dist(old[slot][0],q),.13)
                self.assertFalse(w.blocked(q))
                self.assertAlmostEqual(q[1],w.swim_floor(q[0],q[2]),places=4)
                self.assertEqual(bool(n.get('swimming')),w.swimming(n))
                self.assertEqual(w.public_life.in_water(n),bool(w.terrain.water(q[0],q[2])))
                if not n.get('swimming'):
                    if w.public_life.in_water(n):waded.add(slot)
                    continue
                self.assertEqual(n['activity'],'swim')
                self.assertIn(slot,rested)
                self.assertIn(slot,waded)
                if slot in swam:continue
                swam[slot]=clock[0]
                snapshot=next(a for a in w.village.snapshot() if a['slot']==slot)
                self.assertTrue(snapshot['swimming'])
                if len(swam)==1:
                    # No reservation remains while the visitor swims.
                    _,_,entry,_=w.public_life.visitors[slot]
                    viewer['position']=entry[:]
                    w.sit(viewer,{'id':rested[slot]},clock[0])
            if len(returned)==4:break
        self.assertEqual(len(returned),4)
        self.assertTrue(overlap)
        self.assertGreater(max(swam.values())-min(swam.values()),10.)

    def test_surviving_swimmer_returns_and_casualty_respawns_on_land(self):
        w,clock=self.make_world()
        self.observer(w,'visitor',1,[131.,.55,50.])
        v=w.village
        v.weather.update(temperature=25.,rain=0.,snow=0.,storm=0.,wetness=0.,cover=0.)
        visitors=[n for n in v.npcs if w.public_life.manages(n) and n['dailyPlace']=='beach-east']
        for _ in range(160):
            self.tick(w,clock)
            if all(n.get('seat') for n in visitors):break
        for n in visitors:n['publicRestUntil']=clock[0]
        for _ in range(240):
            self.tick(w,clock)
            if all(n.get('swimming') for n in visitors):break
        self.assertTrue(all(n.get('swimming') for n in visitors))
        survivor,casualty=visitors[:2]
        life=casualty['life']
        self.assertFalse(v.damage_npc(survivor,'visitor',12,clock[0],weapon='pistol',direction=(1.,0.,0.)))
        self.assertTrue(v.damage_npc(casualty,'visitor',100,clock[0],weapon='pistol',direction=(1.,0.,0.)))
        self.assertFalse(casualty.get('swimming') or casualty.get('publicSwim') or casualty.get('medicalState'))
        for _ in range(160):
            x=survivor['position'][0]
            self.tick(w,clock)
            self.assertFalse(survivor.get('target') or survivor.get('weapon'))
            self.assertLessEqual(survivor['position'][0],x)
            if not w.public_life.in_water(survivor):break
        self.assertFalse(w.public_life.in_water(survivor))
        self.assertEqual(survivor['hp'],88)
        for _ in range(330):
            self.tick(w,clock)
            if casualty['life']!=life:break
        self.assertEqual(casualty['life'],life+1)
        self.assertEqual(casualty['hp'],100)
        self.assertFalse(casualty.get('swimming') or casualty.get('publicSwim'))
        self.assertEqual(w.terrain.water(casualty['position'][0],casualty['position'][2]),0.)
        self.assertFalse(w.blocked(casualty['position']))

    def test_swimmers_turn_back_when_interrupted(self):
        for reason in ('storm','empty'):
            with self.subTest(reason=reason):
                w,clock=self.make_world()
                player=self.observer(w,'visitor',1,[131.,.55,50.])
                weather=w.village.weather
                weather.update(temperature=25.,rain=0.,snow=0.,storm=0.,wetness=0.,cover=0.)
                n=next(n for n in w.village.npcs if n.get('dailyPlace')=='beach-east')
                def step():
                    clock[0]+=.05
                    w.public_life.step(n,clock[0],.05,12.,w.players,weather['rain'])
                for _ in range(1050):
                    step()
                    if n.get('swimming'):break
                self.assertTrue(n.get('swimming'))
                x,_,z=n['position']
                if reason=='storm':
                    weather.update(storm=1.,rain=.9)
                    # A second person is standing in the way out of the sea.
                    player['position']=[x-1.7,w.swim_floor(x-1.7,z),z]
                else:w.players.clear()
                for _ in range(200):
                    p=n['position'][:]
                    step()
                    q=n['position']
                    self.assertLess(math.dist(p,q),.13)
                    self.assertLessEqual(q[0],p[0])
                    self.assertGreaterEqual(math.hypot(q[0]-player['position'][0],q[2]-player['position'][2]),.62)
                    if not n.get('publicSwim'):break
                self.assertFalse(n.get('publicSwim'))
                self.assertFalse(n.get('swimming'))
                self.assertFalse(w.terrain.water(n['position'][0],n['position'][2]))

    def beach_service(self,temperature,*,move_bar=False):
        """Real 20 Hz village simulation, restricted to the five beach actors."""
        w,clock=self.make_world()
        if move_bar:
            # A pre-kiosk save leaves only the far end of the beach free.
            with closing(sqlite3.connect(w.path)) as db,db:
                db.executemany('INSERT INTO blocks(owner,slot,cell,dims) VALUES(?,?,?,?)',[
                    ('guest',1,'[270,2,126]','[2,2,12]'),('guest',1,'[264,2,80]','[1,1,1]')])
            w.stop_simulation()
            w,clock=self.make_world(saved=w.path.parent)
            self.assertLess(w.public_life.bar.counter[2],40.)
        viewer=self.observer(w,'visitor',1,[131.,.55,50.])
        v=w.village
        guests=[n for n in v.npcs if w.public_life.manages(n) and n.get('dailyPlace')=='beach-east']
        staff=next(n for n in v.npcs if n.get('staffRole')=='beach')
        self.assertEqual(len(guests),4)
        v.npcs[:]=[*guests,staff]
        v.growth=None  # No construction crew spawns during the long visit.
        v.weather.update(temperature=temperature,rain=0.,snow=0.,storm=0.,wetness=0.,cover=0.)
        def step():
            clock[0]+=.05
            v.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
        return w,clock,viewer,guests,staff,step

    def test_volleyball_rally_between_lounger_breaks(self):
        w,clock,viewer,guests,staff,step=self.beach_service(16.)
        court=w.public_life.court
        x,z=court['x'],court['z']
        parts=w.public_life.sites['beach-east']['colliders']
        net,=[p for p in parts if p['type']=='volley-net']
        self.assertEqual(sum(p['type']=='volley-post' for p in parts),2)
        net_top=net['bounds'][0][1]+net['bounds'][1][1]
        seated=set();pair=set();hits=set();returned=set();flights=[]
        for _ in range(20*150):
            old={n['slot']:n['position'][:] for n in guests if not n.get('seat')}
            step()
            for n in guests:
                slot=n['slot'];p=n['position']
                if n.get('seat'):
                    if slot in pair:returned.add(slot)
                    seated.add(slot)
                    continue
                # Check the whole walk, including the detour around the net.
                if slot in old:self.assertLess(math.dist(old[slot],p),.23)
                self.assertFalse(w.blocked(p))
                self.assertFalse(w.terrain.water(p[0],p[2]))
                if n['activity']=='volleyHit':hits.add(slot)
            balls=[n for n in guests if n.get('volleyBall')]
            self.assertLessEqual(len(balls),1)
            if balls:
                ball=balls[0]['volleyBall']
                if flights and flights[-1]==ball['start']:continue
                flights.append(ball['start'])
                players=[n for n in guests if n['activity'] in ('volleyReady','volleyHit','volleyMove')]
                self.assertEqual(len(players),2)
                for n in players:
                    self.assertIn(n['slot'],seated)
                    self.assertFalse(n.get('seat'))
                    pair.add(n['slot'])
                    self.assertLess(abs(n['position'][0]-x),court['width']/2)
                    self.assertLess(abs(n['position'][2]-z),court['length']/2)
                a,b=(n['position'] for n in players)
                self.assertLess((a[2]-z)*(b[2]-z),0.)
                actor,=[a for a in w.village.snapshot() if a.get('volleyBall')]
                self.assertEqual(actor['volleyBall'],ball)
                self.assertLessEqual(ball['start'],actor['motionTime']+.05)
                self.assertLess(actor['motionTime'],ball['start']+ball['duration'])
                # At the plane of the net the whole ball must clear the tape.
                start,end=ball['from'],ball['to']
                self.assertLess((start[2]-z)*(end[2]-z),0.)
                t=(z-start[2])/(end[2]-start[2])
                self.assertLess(abs(start[0]*(1-t)+end[0]*t-x),court['width']/2)
                height=start[1]*(1-t)+end[1]*t+4*ball['rise']*t*(1-t)
                self.assertGreater(height,net_top+.1)
            if len(returned)==2:break
        self.assertEqual(len(pair),2)
        self.assertEqual(hits,pair)
        self.assertEqual(returned,pair)
        self.assertGreater(len(flights),6)
        self.assertGreater(flights[-1]-flights[0],25.)
        self.assertFalse(any('volleyBall' in n for n in w.village.snapshot()))

    def test_volleyball_stops_in_a_storm(self):
        w,clock,viewer,guests,staff,step=self.beach_service(16.)
        for _ in range(20*75):
            step()
            if any(n.get('volleyBall') for n in guests):break
        else:self.fail('No game started in dry weather')
        players=[n for n in guests if n['activity'] in ('volleyReady','volleyHit','volleyMove')]
        self.assertEqual(len(players),2)
        w.village.weather.update(rain=.9,storm=.8,wetness=.9)
        court=w.public_life.court
        for i in range(20*50):
            step()
            if i>=10:
                self.assertFalse(any(n.get('volleyBall') or n['activity']=='volleyHit' for n in guests))
                if all(abs(n['position'][2]-court['z'])>court['length']/2 for n in players):break
        else:self.fail('Players did not leave the court during the storm')
        self.assertFalse(any('volleyBall' in n for n in w.village.snapshot()))

    def test_interrupted_receiver_walks_around_the_net(self):
        w,clock,viewer,guests,staff,step=self.beach_service(16.)
        z=w.public_life.court['z']
        for _ in range(20*90):
            step()
            if any(n.get('volleyBall') and n['volleyBall']['to'][2]<z for n in guests):break
        else:self.fail('No return to the far side of the court')
        player=next(n for n in guests if n['position'][2]<z)
        self.assertFalse(w.village.damage_npc(player,None,12,clock[0]))
        # A request can snapshot the partner mid-strike, before the next tick.
        self.assertFalse(any('volleyBall' in n for n in w.village.snapshot()))
        for _ in range(20*45):
            p=player['position'][:]
            step()
            if player.get('seat'):break
            self.assertFalse(w.blocked(player['position']))
            self.assertLess(math.dist(p,player['position']),.23)
        else:self.fail('An interrupted guest remained trapped behind the net')
        self.assertEqual(player['seat']['kind'],'lie')

    def test_swimmers_order_receive_carry_and_drink_on_free_loungers(self):
        self.check_drink_round(25.,move_bar=False)

    def test_guest_visits_with_relocated_bar_on_a_cool_day(self):
        self.check_drink_round(16.,move_bar=True)

    def check_drink_round(self,temperature,*,move_bar):
        w,clock,viewer,guests,staff,step=self.beach_service(temperature,move_bar=move_bar)
        sequence=('orderDrink','takeDrink','carryDrink','sipDrink','rest')
        swam=set();beds={};visits={};served=set();finished=set();carried={}
        displaced=None
        for _ in range(20*360):
            step()
            at_counter=[n for n in guests if n['activity'] in ('orderDrink','takeDrink')]
            self.assertLessEqual(len(at_counter),1)
            for n in guests:
                slot=n['slot'];activity=n['activity'];seat=n.get('seat')
                if slot in finished:continue
                if n.get('swimming'):swam.add(slot)
                if slot not in visits:
                    if seat:beds[slot]=seat['id']
                    if activity!='orderDrink':continue
                    self.assertEqual(slot in swam,temperature>=19.)
                    self.assertIn(slot,beds)
                    visits[slot]={}
                    if displaced is None:
                        # Sitting down at the free lounger must succeed even
                        # while its last occupant is placing an order.
                        displaced=slot
                        viewer['position']=next(p[:] for part,p in w.public_life.access[slot]
                                                if part['id']==beds[slot])
                        self.assertEqual(w.sit(viewer,{'id':beds[slot]},clock[0]),'Hinlegen')
                if activity not in sequence:continue
                if activity in ('orderDrink','takeDrink'):
                    self.assertFalse(seat)
                    self.assertGreater(n['position'][0],staff['position'][0])
                    self.assertLess(math.dist(n['position'],staff['position']),2.)
                    if activity=='takeDrink' and staff['activity']=='serveDrink':served.add(slot)
                elif activity=='carryDrink' and not seat:
                    p=n['position']
                    self.assertFalse(w.blocked(p))
                    self.assertFalse(w.terrain.water(p[0],p[2]))
                    self.assertLess(math.dist(p,carried.get(slot,p)),.13)
                    carried[slot]=p[:]
                elif activity=='sipDrink':
                    self.assertEqual(seat['kind'],'lie')
                    self.assertLess(math.dist(carried[slot],n['position']),1.1)
                    self.assertEqual(n['position'],chair_pose(w.furniture_part(seat['id']))['position'])
                    self.assertNotEqual(seat['id'],viewer['seat']['id'])
                    if slot==displaced:self.assertLessEqual(abs(n['position'][2]-viewer['position'][2]),2.1)
                times=visits[slot]
                if activity in times:continue
                self.assertEqual(activity,sequence[len(times)],(slot,times))
                times[activity]=clock[0]
                actor=next(a for a in w.village.snapshot() if a['slot']==slot)
                self.assertEqual(actor['activity'],activity)
                if activity=='rest':
                    self.assertIn(slot,served)
                    self.assertGreater(times['takeDrink']-times['orderDrink'],.8)
                    self.assertGreater(times['carryDrink']-times['takeDrink'],.8)
                    self.assertGreater(times['sipDrink']-times['carryDrink'],2.)
                    self.assertGreater(times['rest']-times['sipDrink'],12.)
                    self.assertEqual(seat['kind'],'lie')
                    finished.add(slot)
            if len(finished)==4:break
        self.assertEqual(finished,{n['slot'] for n in guests},visits)
        self.assertEqual(viewer['seat']['id'],beds[displaced])
        if move_bar:
            # Keep the original bed occupied until the *next* order. The
            # guest must be able to leave the alternate and switch back.
            guest=next(n for n in guests if n['slot']==displaced)
            for _ in range(20*200):
                step()
                if guest['activity']=='orderDrink':break
            self.assertEqual(guest['activity'],'orderDrink')
            self.assertGreater(clock[0]-visits[displaced]['sipDrink'],100.)
            self.assertEqual(w.stand(viewer,clock[0]),'Aufgestanden')
            viewer['position']=[131.,.55,50.]
            for _ in range(20*48):
                step()
                if guest['activity']=='sipDrink':break
            self.assertEqual(guest['activity'],'sipDrink')
            self.assertEqual(guest['seat']['id'],beds[displaced])

    def test_beach_orders_stop_when_service_is_unsafe_or_unavailable(self):
        for reason in ('storm','staff','fire'):
            with self.subTest(reason=reason):
                w,clock,viewer,guests,staff,step=self.beach_service(16.,move_bar=reason=='storm')
                action='carryDrink' if reason=='fire' else 'orderDrink'
                for _ in range(20*90):
                    step()
                    guest=next((n for n in guests if n['activity']==action),None)
                    if guest:break
                self.assertIsNotNone(guest)
                if reason=='storm':w.village.weather.update(rain=.9,storm=.8,wetness=.9)
                elif reason=='staff':w.village.damage_npc(staff,None,100,clock[0])
                else:w.blast_fires.append((1,clock[0]-.6,tuple(guest['position']),True))
                for _ in range(20*6):
                    step()
                    self.assertNotIn(guest['activity'],('takeDrink','sipDrink'))
                self.assertNotIn(guest['activity'],('orderDrink','carryDrink'))
                self.assertFalse(guest.get('publicDrink'))
                self.assertIsNot(w.public_life.bar.customer,guest)
                if reason=='storm':
                    self.assertTrue(all(not n.get('seat') for n in guests))
                    w.village.weather.update(rain=0.,storm=0.,wetness=0.)
                for _ in range(20*45):
                    step()
                    if guest.get('seat'):break
                self.assertEqual(guest['activity'],'rest')
                self.assertEqual(guest['seat']['kind'],'lie')
                if reason=='storm':
                    for _ in range(20*180):
                        step()
                        if guest['activity']=='sipDrink':break
                    else:self.fail('The guest never returned for a drink after the storm')

    def test_hotel_line_exchanges_guests_and_returns_to_the_village(self):
        w,clock=self.make_world()
        line=w.public_transit.express
        c=line.car
        self.assertEqual([s['id'] for s in line.stops],['village-center','hotel'])
        self.assertAlmostEqual(line.stops[1]['board'][2],251.45)
        player=self.observer(w,'visitor',1,line.stops[0]['board'])
        boarded=exited=False
        guests=line.guests.riders
        outbound={n['slot'] for n in guests if n['busReady']<=clock[0]}
        inbound={n['slot'] for n in guests if n['busState']=='hotel'}
        self.assertEqual((len(outbound),len(inbound)),(2,2))
        departed=[];entered=set();returned=set();walked=set()
        for _ in range(5600):
            self.tick(w,clock)
            if c['busAtStop'] and not boarded:
                self.assertIn('Buslinie 2',w.traffic.ride(w,'visitor',player,{'id':c['id']},clock[0]))
                boarded=True
            elif c['busAtStop'] and line.index==1 and not exited:
                self.assertEqual(w.traffic.exit(w,'visitor',player,clock[0]),'Ausgestiegen')
                exited=True
            for n in guests:
                slot=n['slot']
                if slot in outbound and n['busState']=='entering':
                    self.assertIn(n,w.village.npcs)
                    if n['moving']:walked.add(slot)
                if slot in outbound and n['busState']=='hotel':
                    self.assertLess(math.dist(n['position'],line.door),.15)
                    entered.add(slot)
                if slot in inbound and n['busStop']==0 and n['moving']:
                    self.assertIn(n,w.village.npcs)
                    returned.add(slot)
            if line.phase!='depart' or (departed and departed[-1]==line.index):continue
            departed.append(line.index)
            row=next(r for r in w.traffic.snapshot(w.players) if r['id']==c['id'])
            aboard={p['slot'] for p in row['busPassengers']}
            self.assertEqual(row['busLine'],2)
            self.assertEqual({p['seat'] for p in row['busPassengers']},{0,1})
            self.assertFalse(aboard.intersection(n['slot'] for n in w.village.npcs))
            if len(departed)==3:break
            self.assertEqual(aboard,inbound if line.index else outbound)
        self.assertTrue(boarded and exited)
        self.assertEqual(departed,[0,1,0])
        self.assertEqual(walked,entered)
        self.assertEqual(entered,outbound)
        self.assertEqual(returned,inbound)
        self.assertEqual(c['hp'],100)
        self.assertTrue(c['npc'])

    def test_bus_brakes_on_entry_lane_until_pedestrian_is_clear(self):
        from city_life import pose
        from free_traffic import local_point,intersects
        for weather in ('rain','snow'):
            with self.subTest(weather=weather):
                w,clock=self.make_world()
                w.village.weather.update(rain=.9 if weather=='rain' else 0.,
                                         snow=.9 if weather=='snow' else 0.,wetness=.9,
                                         temperature=-4. if weather=='snow' else 8.)
                line=w.public_transit.express
                c=line.car;s=line.stops[0];route=w.traffic.routes[c['route']]
                w.traffic.cars={c['id']:c}
                d=s['entry']-4.9;x,z,a=route.sample(d);p=pose(w,x,z)
                c.update(position=p,yaw=a,d=d,speed=0.,brake=True,commuteStopD=s['entry'])
                line.phase='road'
                q=local_point(p,a,0.,-3.1)
                q[1]=w.village.walk_height(q[0],q[2])
                n=w.public_life.pedestrian(-9871,'Wartender',7,1,q,'bus-test')
                w.village.npcs=[n]
                self.assertFalse(intersects(p,a,w.body_box(q),c))
                static=w.traffic.static(w)
                requested=False
                for _ in range(20*30):
                    clock[0]+=.05
                    line.step(c,.05,static,clock[0])
                    if n.get('busYield'):
                        requested=True
                        line.pedestrian_yield(n,clock[0],.05)
                    self.assertEqual(n['hp'],100)
                    self.assertIsNone(n.get('vehicleDownAt'))
                    if line.phase=='dwell':break
                self.assertTrue(requested)
                self.assertEqual(c['hp'],100)
                self.assertEqual(line.phase,'dwell')

    def test_waiting_guest_and_bystander_clear_stationary_shuttle(self):
        from free_traffic import intersects,local_point
        w,clock=self.make_world()
        line=w.public_transit.express
        c=line.car;s=line.stops[0];path=s['enter']
        # Reproduce the reported jam independently of the timetable.
        # Both pedestrians start inside the approach sweep, outside the
        # current hull. Even at zero speed, ordinary collisions remain on.
        w.traffic.cars={c['id']:c}
        guests=line.guests.riders
        guest=guests[0]
        p,a=path.sample(path.length-4.9)
        c.update(position=p[:],yaw=a,speed=0.,brake=True,commuteConnector=True)
        line.phase='arrive';line.progress=path.length-4.9;line.index=0
        spot=local_point(s['p'],s['yaw'],.7,.0)
        spot[1]=w.village.walk_height(spot[0],spot[2])
        guest.update(position=spot[:],home=spot[:],busReady=clock[0])
        other=w.public_life.pedestrian(-9871,'Wartender',3,2,spot,'bus-test')
        other['eventRole']='bystander'
        other['position']=local_point(s['p'],s['yaw'],-.3,-1.7)
        other['position'][1]=w.village.walk_height(other['position'][0],other['position'][2])
        self.assertFalse(intersects(p,a,w.body_box(guest['position']),c))
        self.assertFalse(intersects(p,a,w.body_box(other['position']),c))
        w.village.npcs=[guest,guests[1],other]
        # Hold the obstructing positions until the stopped bus explicitly
        # asks for room, as can happen with a queue or stationary pedestrian.
        requested=set()
        static=w.traffic.static(w)
        for _ in range(20*30):
            clock[0]+=.05
            line.step(c,.05,static,clock[0])
            for n in (guest,other):
                if n.get('busYield'):
                    requested.add(n['slot'])
                    line.pedestrian_yield(n,clock[0],.05)
            if line.phase=='dwell':break
        self.assertEqual(requested,{guest['slot'],other['slot']})
        self.assertEqual(line.phase,'dwell')
        self.assertTrue(c['busAtStop'])
        self.assertFalse(c.get('driverFlee'))
        self.assertFalse(any(intersects(c['position'],c['yaw'],w.body_box(n['position']),c)
                             for n in w.village.npcs))
        for _ in range(20*14):
            clock[0]+=.05
            line.guests.tick(clock[0])
            for n in list(w.village.npcs):
                if n.get('busGuest'):line.guests.walk(n,clock[0],.05)
            line.step(c,.05,static,clock[0])
            if line.phase=='depart':break
        self.assertEqual({p['slot'] for p in c['busPassengers']},{guest['slot'],guests[1]['slot']})
        self.assertEqual(line.phase,'depart')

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

    def test_burst_turns_swimmer_around_and_staff_resume_work(self):
        w,clock,viewer,guests,staff,step=self.beach_service(25.)
        for _ in range(20*80):
            step()
            swimmer=next((n for n in guests if n.get('swimming') and n['publicSwim']['path']),None)
            if swimmer:break
        self.assertIsNotNone(swimmer)
        viewer.update(weapon='mini-uzi',shield=0.)
        fled=set()
        for i in range(20*30):
            if i<72 and i%4==0:
                w.pulse('visitor',viewer,dict(weapon='mini-uzi',direction=[0.,1.,0.]),clock[0])
                if i==0:reaction=staff['gunfire']
                self.assertIs(staff['gunfire'],reaction)
            x=swimmer['position'][0]
            step()
            if w.public_life.in_water(swimmer):
                self.assertLessEqual(swimmer['position'][0],x)
                self.assertFalse(swimmer['publicSwim']['path'])
            for n in [*guests,staff]:
                if n.get('activity')=='flee':
                    self.assertFalse(w.public_life.in_water(n))
                    fled.add(n['slot'])
        self.assertEqual(fled,{n['slot'] for n in [*guests,staff]})
        self.assertFalse(any(n.get('gunfire') for n in [*guests,staff]))
        self.assertFalse(swimmer.get('publicSwim'))
        self.assertEqual(staff['activity'],'barista')

    def test_beach_guests_leave_loungers_and_interrupt_game_on_gunfire(self):
        w,clock,viewer,guests,staff,step=self.beach_service(16.)
        for _ in range(20*70):
            step()
            if any(n.get('volleyBall') for n in guests) and any(n.get('seat') for n in guests):break
        else:self.fail('No game alongside a resting guest')
        resting=[n for n in guests if n.get('seat')]
        viewer.update(position=[127.,.5,43.],weapon='pistol',shield=0.)
        w.pulse('visitor',viewer,dict(weapon='pistol',direction=[0.,1.,0.]),clock[0])
        fled=set()
        for _ in range(40):
            step()
            for n in guests:
                if n['activity']=='flee' and n['moving']:
                    self.assertFalse(n.get('seat'))
                    self.assertFalse(w.terrain.water(n['position'][0],n['position'][2]))
                    self.assertFalse(w.blocked(n['position']))
                    fled.add(n['slot'])
        self.assertFalse(w.public_life.match.players)
        self.assertIsNone(w.public_life.bar.customer)
        self.assertFalse(any(n.get('volleyBall') for n in guests))
        self.assertTrue(all(n['slot'] in fled for n in resting))
        self.assertEqual(len(fled),len(guests))

if __name__=='__main__':unittest.main()
