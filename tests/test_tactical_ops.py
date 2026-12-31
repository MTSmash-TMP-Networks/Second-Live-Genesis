"""Authoritative multiplayer, layout parity, lifecycle and actual HTTP integration."""
import json
import math
import random
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import server
from hotel_lobby import HotelLobby, LAYOUT as HALL
from tactical_ops import TacticalOps, Match, STEP, LEASE, NAV, WIDTH, DEPTH, LAYOUT, SOLIDS, TEAMS, WEAPONS, blocked, visible, ray_box, solid_distance
from world_capture import CaptureError

class TacticalTests(unittest.TestCase):
    def setUp(self):
        self.now=100.
        self.ops=TacticalOps(lambda:self.now)
        self.consume=lambda:None
    def join(self,key,team):return self.ops.join(key,team,self.consume)
    def advance(self,seconds=STEP):
        self.now+=seconds
        self.ops.match.advance(self.now)
    def request(self,key,s,seq=0,**input):
        return self.ops.request(key,dict(action='update',lease=s['lease'],seq=seq,round=self.ops.match.round,input=input,since=0))
    def test_map_navigation_and_ray_parity(self):
        self.assertEqual(WIDTH*DEPTH,3456)
        for t in TEAMS:
            for x,z in LAYOUT['spawns'][t]:
                self.assertFalse(blocked(x,z))
                self.assertGreaterEqual(NAV.fields[t][0][NAV.nearest(dict(x=x,z=z))],0)
        for x,z in LAYOUT['spawns']['red']:
            for u,v in LAYOUT['spawns']['blue']:
                self.assertFalse(visible(dict(x=x,z=z,y=0),dict(x=u,z=v,y=0,crouch=False)))
        # Spatial candidate pruning must not alter exact collision or hit distances.
        rng=random.Random(44)
        for _ in range(600):
            origin=(rng.uniform(-35,35),rng.uniform(.1,3.2),rng.uniform(-23,23))
            v=[rng.uniform(-1,1) for _ in range(3)];n=math.hypot(*v);d=[x/n for x in v]
            best=80.
            if d[1]<-1e-8:best=min(best,-origin[1]/d[1])
            elif d[1]>1e-8:best=min(best,(3.25-origin[1])/d[1])
            for box in SOLIDS:best=min(best,ray_box(origin,d,box,best))
            self.assertAlmostEqual(solid_distance(origin,d),best,places=7)
    def test_membership_team_limits_and_slot_continuity(self):
        lobby_taken=[]
        for i in range(5):self.ops.join(str(i),'red',lambda:lobby_taken.append(True))
        g=self.ops.match
        with self.assertRaises(CaptureError):self.ops.join('extra','red',lambda:lobby_taken.append(False))
        self.assertEqual(len(lobby_taken),5)
        for i in range(5,10):self.join(str(i),'blue')
        self.assertEqual(len(g.actors),10);self.assertEqual(len(g.members),10)
        self.assertEqual(len(g.by_id),10)
        with self.assertRaises(CaptureError):self.join('0','blue')
        self.ops.disconnect('2');a=g.by_id['red2'];a['hp']=42;a['ammo']=3
        s=self.join('new','red')
        self.assertEqual(s['player'],'red2');self.assertEqual(next(x for x in s['actors'] if x['id']=='red2')['hp'],42)
        self.assertEqual(next(x for x in s['actors'] if x['id']=='red2')['ammo'],3)
        self.assertEqual(sum(a['human'] for a in s['actors']),10)
    def test_two_players_share_damage_movement_round_and_replacement(self):
        s=self.join('one','red');t=self.join('two','blue');g=self.ops.match
        self.assertEqual(s['match'],t['match']);self.assertEqual(t['humans'],2)
        p,b=g.by_id[s['player']],g.by_id[t['player']]
        p.update(x=-7,z=0,y=0);b.update(x=-7,z=-3,y=0)
        for a in g.actors:
            if a is not p and a is not b:a['hp']=0
        self.request('one',s,forward=0,yaw=0,tap=True)
        self.advance()
        x=self.request('two',t)
        self.assertEqual(next(a['hp'] for a in x['actors'] if a['id']==b['id']),100-WEAPONS[p['weapon']]['damage'])
        self.assertEqual(x['events'][0]['actor'],p['id'])
        self.assertEqual(x['events'][0]['hit'],b['id'])
        # Repeated/out-of-order inputs never apply another shot.
        self.request('one',s,seq=0,yaw=0,tap=True)
        self.advance(.1)
        self.assertEqual(p['ammo'],WEAPONS[p['weapon']]['clip']-1)
        old=b['x']
        self.request('two',t,seq=1,side=1,yaw=0)
        self.advance(.1);self.assertGreater(b['x'],old)
        self.ops.disconnect('two')
        self.assertEqual(len(g.actors),10)
        self.assertEqual(g.by_id[t['player']]['hp'],81)
        s2=self.join('three','blue');self.assertEqual(s2['player'],t['player'])
        b['hp']=0;self.advance();self.assertEqual(g.score['red'],1)
        for _ in range(125):self.advance()
        self.assertEqual(g.round,2);self.assertEqual(g.by_id[s['player']]['hp'],100)
        self.assertEqual(len(g.members),2)
    def test_lease_validation_and_expiry(self):
        s=self.join('one','red');t=self.join('two','blue')
        with self.assertRaises(CaptureError):self.ops.request('two',dict(action='leave',lease=s['lease']))
        with self.assertRaises(CaptureError):self.request('one',s,yaw=float('nan'))
        self.now+=LEASE+.1
        with self.assertRaises(CaptureError):self.request('one',s)
        self.assertIsNone(self.ops.match)
        self.assertNotEqual(self.join('new','red')['match'],s['match'])
    def test_thread_ticks_only_when_occupied(self):
        ops=TacticalOps();ops.start()
        try:
            self.assertIsNone(ops.match)
            s=ops.join('one','red',self.consume);g=ops.match
            time.sleep(.15)
            self.assertGreater(g.time,.06)
            ops.disconnect('one')
            old=g.time;time.sleep(.12)
            self.assertEqual(g.time,old)
            self.assertIsNone(ops.match)
        finally:ops.stop()

    def test_active_npc_tick_budget_and_complete_match(self):
        s=self.join('one','red');self.join('two','blue');g=self.ops.match;g.rng=random.Random(42)
        peaks=[];shots=0;last=0
        for i in range(27000):
            self.now+=STEP
            for m in g.members.values():m['seen']=self.now
            started=time.perf_counter();g.tick(STEP,self.now);peaks.append((time.perf_counter()-started)*1000)
            shots+=g.event_seq-last;last=g.event_seq
            if i%10==0:
                for a in g.actors:
                    if a['hp']:self.assertFalse(blocked(a['x'],a['z'],.25,a['y'],1.12 if a['crouch'] else 1.6))
            if g.phase=='finished':break
        self.assertEqual(g.phase,'finished');self.assertGreater(shots,10)
        peaks.sort()
        print(f'Authoritative arena: {len(peaks)} ticks; p99 {peaks[int(.99*len(peaks))]:.2f} ms; peak {max(peaks):.2f} ms; {shots} shots')
        self.assertLess(max(peaks),50)

class TacticalHTTPTests(unittest.TestCase):
    def test_two_accounts_and_ten_concurrent_clients(self):
        with tempfile.TemporaryDirectory() as tmp:
            lobby=HotelLobby();ops=TacticalOps()
            with patch.object(server,'HotelLobby',return_value=lobby),patch.object(server,'TacticalOps',return_value=ops):
                srv=server.create_server(port=0,data_dir=tmp,token='test-token',guest_game=True,world_capture=True)
            th=threading.Thread(target=srv.serve_forever,daemon=True);th.start()
            base=f'http://127.0.0.1:{srv.server_port}'
            def req(path,data,cookie=''):
                with urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(data).encode(),headers={'Content-Type':'application/json','Cookie':cookie}),timeout=10) as res:
                    return json.loads(res.read()),res.headers.get('Set-Cookie','').split(';',1)[0]
            try:
                cookies=[];sessions=[]
                with self.assertRaises(urllib.error.HTTPError) as e:req('/api/tactical-ops',dict(action='join',team='red'))
                self.assertEqual(e.exception.code,401)
                for i in range(10):
                    _,c=req('/api/account',dict(action='register',nickname='Arena Test '+str(i),email=f'arena{i}@example.invalid',password='Test-password-123'))
                    cookies.append(c)
                    hall,_=req('/api/lobby',dict(action='enter'),c)
                    if i==0:
                        with self.assertRaises(urllib.error.HTTPError) as e:req('/api/tactical-ops',dict(action='join',team='red',lease=hall['lease']),c)
                        self.assertEqual(e.exception.code,400)
                    # Move the fixture to the validated hotel's tactical door.
                    with lobby.lock:
                        row=next(r for r in lobby.players.values() if r['lease']==hall['lease'])
                        row['position']=[0,0,HALL['halfLength']-1.5]
                    snap,_=req('/api/tactical-ops',dict(action='join',team='red' if i<5 else 'blue',lease=hall['lease']),c)
                    sessions.append(snap)
                self.assertEqual(len({s['match'] for s in sessions}),1)
                self.assertEqual(sessions[-1]['humans'],10)
                self.assertEqual(len(lobby.players),0);self.assertEqual(len(srv.RequestHandlerClass.free_world_simulation.players),0)
                def client(i):
                    s=sessions[i];times=[]
                    for seq in range(35):
                        at=time.perf_counter()
                        s,_=req('/api/tactical-ops',dict(action='update',lease=s['lease'],seq=seq,round=s['round'],since=s['eventSeq'],input=dict(yaw=(-math.pi/2 if i<5 else math.pi/2),forward=1,sprint=True)),cookies[i])
                        times.append((time.perf_counter()-at)*1000)
                        time.sleep(max(0,.067-(time.perf_counter()-at)))
                    return times,s
                with ThreadPoolExecutor(max_workers=10) as pool:results=list(pool.map(client,range(10)))
                times=sorted(t for ts,s in results for t in ts)
                print(f'Actual HTTP: {len(times)} authenticated requests, p99 {times[int(.99*len(times))]:.2f} ms, peak {times[-1]:.2f} ms')
                self.assertTrue(all(s['humans']==10 and len(s['actors'])==10 for _,s in results))
                s=sessions[0]
                req('/api/tactical-ops',dict(action='leave',lease=s['lease']),cookies[0])
                t=sessions[1];r,_=req('/api/tactical-ops',dict(action='update',lease=t['lease'],seq=50,round=t['round'],since=t['eventSeq'],input={}),cookies[1])
                self.assertEqual(r['humans'],9);self.assertEqual(len(r['actors']),10)
                req('/api/lobby',dict(action='enter'),cookies[1])
                self.assertEqual(len(ops.match.members),8)
            finally:srv.shutdown();srv.server_close();th.join()
if __name__=='__main__':unittest.main()
