"""Small authoritative Tactical Ops simulation, separate from the open world.

The sole shared match is advanced by a sleeping fixed-step 30 Hz thread,
with bounded catch-up. Deterministic fixtures can use explicit request ticks. Empty matches consume no ticks; no database writes or
world snapshots occur on the hot path. Slots and avatar identities stay stable
when a human takes over an NPC or disconnects.
"""
from collections import defaultdict, deque
from pathlib import Path
import json
import math
import random
import secrets
import threading
import time
from world_capture import CaptureError

LAYOUT = json.loads((Path(__file__).parent / 'web/engine/tactical_layout.json').read_text())
WIDTH, DEPTH = LAYOUT['width'], LAYOUT['depth']
TEAMS = ('red', 'blue')
WEAPONS = LAYOUT['weapons']
SOLIDS = LAYOUT['walls'] + LAYOUT['furniture']
ZONE = LAYOUT['zone']
STEP = 1 / 30
LEASE = 12.
INPUT_TIMEOUT = .45
SIZE = 4.

def dist(a,b):
    return math.hypot(a['x']-b['x'], a['z']-b['z'])

def clamp(v,lo,hi):
    return min(hi,max(lo,v))

def cell(x,z):
    return math.floor(x/SIZE), math.floor(z/SIZE)

GRID = defaultdict(list)
for i,b in enumerate(SOLIDS):
    x,z = cell(b['x']-b['w']/2-.42,b['z']-b['d']/2-.42)
    X,Z = cell(b['x']+b['w']/2+.42,b['z']+b['d']/2+.42)
    for u in range(x,X+1):
        for v in range(z,Z+1):
            GRID[u,v].append(i)

def blocked(x,z,r=.29,y=0,h=1.65):
    if abs(x)>WIDTH/2-r or abs(z)>DEPTH/2-r:return True
    for i in GRID.get(cell(x,z),()):
        b=SOLIDS[i]
        if (abs(x-b['x'])<b['w']/2+r and abs(z-b['z'])<b['d']/2+r
                and y<b['y']+b['h']/2-.015 and y+h>b['y']-b['h']/2):return True
    return False

def ray_box(o,d,b,maximum):
    lo,hi=0.,maximum
    for k,c,half in zip(range(3),(b['x'],b['y'],b['z']),(b['w']/2,b['h']/2,b['d']/2)):
        if abs(d[k])<1e-8:
            if abs(o[k]-c)>half:return math.inf
        else:
            a=(c-half-o[k])/d[k];z=(c+half-o[k])/d[k]
            lo=max(lo,min(a,z));hi=min(hi,max(a,z))
            if lo>hi:return math.inf
    return lo

def ray_cells(o,d,length):
    # Traverse only crossed cells, not every box in the large arena.
    x,z=cell(o[0],o[2]); ex,ez=cell(o[0]+d[0]*length,o[2]+d[2]*length)
    sx=1 if d[0]>0 else -1;sz=1 if d[2]>0 else -1
    tx=((x+(sx>0))*SIZE-o[0])/d[0] if abs(d[0])>1e-8 else math.inf
    tz=((z+(sz>0))*SIZE-o[2])/d[2] if abs(d[2])>1e-8 else math.inf
    dx=SIZE/abs(d[0]) if abs(d[0])>1e-8 else math.inf
    dz=SIZE/abs(d[2]) if abs(d[2])>1e-8 else math.inf
    seen=set()
    for _ in range(64):
        for i in GRID.get((x,z),()):
            if i not in seen:
                seen.add(i);yield SOLIDS[i]
        if (x,z)==(ex,ez):break
        if tx<=tz:x+=sx;tx+=dx
        else:z+=sz;tz+=dz

def solid_distance(o,d,length=80):
    best=length
    if d[1]<-1e-8:best=min(best,max(0.,-o[1]/d[1]))
    elif d[1]>1e-8:best=min(best,max(0.,(3.25-o[1])/d[1]))
    for b in ray_cells(o,d,best):
        best=min(best,ray_box(o,d,b,best))
    return best

def visible(a,b):
    o=(a['x'],a['y']+1.5,a['z'])
    v=(b['x']-o[0], b['y']+(.85 if b['crouch'] else 1.3)-o[1],b['z']-o[2])
    n=math.hypot(*v)
    return n<.01 or solid_distance(o,tuple(t/n for t in v),n)>=n-.015

class Navigator:
    def __init__(self):
        self.nodes=[];self.keys={};self.edges=[]
        for j in range(int((DEPTH-1.2)/.75)+1):
            for i in range(int((WIDTH-1.2)/.75)+1):
                x,z=self.point(i,j)
                if not blocked(x,z,.38):
                    self.keys[i,j]=len(self.nodes);self.nodes.append((x,z));self.edges.append([])
        for (i,j),n in self.keys.items():
            x,z=self.nodes[n]
            for a,b in ((1,0),(-1,0),(0,1),(0,-1),(1,1),(1,-1),(-1,1),(-1,-1)):
                other=self.keys.get((i+a,j+b))
                if other is not None and not blocked(x+a*.375,z+b*.375,.38) and (not a or not b or (not blocked(x+a*.75,z,.38) and not blocked(x,z+b*.75,.38))):
                    self.edges[n].append(other)
        self.fields={t:[self.field(p) for p in LAYOUT['approaches'][t]] for t in TEAMS}
    @staticmethod
    def point(i,j):return -WIDTH/2+.6+i*.75,-DEPTH/2+.6+j*.75
    def nearest(self,a):
        i=round((a['x']+WIDTH/2-.6)/.75);j=round((a['z']+DEPTH/2-.6)/.75)
        for r in range(5):
            best=None;dd=math.inf
            for u in range(i-r,i+r+1):
                for v in range(j-r,j+r+1):
                    n=self.keys.get((u,v))
                    if n is not None:
                        x,z=self.nodes[n];d=(x-a['x'])**2+(z-a['z'])**2
                        if d<dd:best=n;dd=d
            if best is not None:return best
        return min(range(len(self.nodes)),key=lambda n:(self.nodes[n][0]-a['x'])**2+(self.nodes[n][1]-a['z'])**2)
    def field(self,p):
        g=self.nearest(p);nxt=[-1]*len(self.nodes);nxt[g]=g;q=deque([g])
        while q:
            i=q.popleft()
            for n in self.edges[i]:
                if nxt[n]<0:nxt[n]=i;q.append(n)
        return nxt
    def step(self,a):
        n=self.fields[a['team']][int(a['id'][-1])%2][self.nearest(a)]
        return self.nodes[n] if n>=0 else None

# Immutable and shared across matches/handlers. Build once, before accepting requests.
NAV=Navigator()

def move(a,dx,dz,actors):
    def can(x,z):
        if blocked(x,z,.29,a['y'],1.12 if a['crouch'] else 1.65):return False
        for b in actors:
            if a is b or not b['hp']:continue
            ds=(x-b['x'])**2+(z-b['z'])**2
            if ds<.55**2 and ds<(a['x']-b['x'])**2+(a['z']-b['z'])**2:return False
        return True
    if can(a['x']+dx,a['z']):a['x']+=dx
    if can(a['x'],a['z']+dz):a['z']+=dz

def controls(raw):
    if not isinstance(raw,dict):raise CaptureError('Ungueltige Tactical-Ops-Steuerung',400)
    def num(key,default=0,limit=1):
        v=raw.get(key,default)
        if type(v) not in (int,float) or abs(v)>1e8 or not math.isfinite(v):raise CaptureError('Ungueltiger Steuerwert',400)
        return clamp(v,-limit,limit)
    weapon=raw.get('weapon')
    if weapon not in (None,'pistol','m16'):raise CaptureError('Ungueltige Waffe',400)
    return dict(forward=num('forward'),side=num('side'),yaw=num('yaw',limit=math.tau),pitch=num('pitch',limit=1.55),
                crouch=raw.get('crouch') is True,sprint=raw.get('sprint') is True,jump=raw.get('jump') is True,
                fire=raw.get('fire') is True,tap=raw.get('tap') is True,reload=raw.get('reload') is True,weapon=weapon)

class Match:
    def __init__(self,now,rng=None):
        self.id=secrets.token_urlsafe(12);self.rng=rng or random.Random()
        self.tick_at=now;self.score=dict(red=0,blue=0);self.round=0;self.time=0
        self.members={};self.events=deque(maxlen=80);self.event_seq=0
        self.start_round()
    def start_round(self):
        self.round+=1;self.phase='live';self.remaining=LAYOUT['roundSeconds'];self.phase_time=0.;self.winner=None
        self.control=dict(red=0.,blue=0.);self.time=0.;self.actors=[]
        for t in TEAMS:
            for i,(x,z) in enumerate(LAYOUT['spawns'][t]):
                weapon='m16' if i==0 else 'pistol'
                self.actors.append(dict(id=t+str(i),team=t,x=x,z=z,y=0.,vy=0.,yaw=(-math.pi/2 if t=='red' else math.pi/2),
                        hp=100,crouch=False,weapon=weapon,ammo=WEAPONS[weapon]['clip'],cooldown=0.,reload=0.,
                        decision=i*.09+(0 if t=='red' else .045),moving=False,saved={},target=None,next=None,cover=None,hitTime=None))
        self.by_id={a['id']:a for a in self.actors}
        for m in self.members.values():m['input']=None;m['tap']=False;m['reload']=False
    def select(self,a,weapon):
        if weapon and weapon!=a['weapon']:
            a['saved'][a['weapon']]=a['ammo'];a['weapon']=weapon
            a['ammo']=a['saved'].get(weapon,WEAPONS[weapon]['clip']);a['reload']=0.;a['cooldown']=max(.18,a['cooldown'])
    def reload(self,a):
        w=WEAPONS[a['weapon']]
        if not a['reload'] and a['ammo']<w['clip']:a['reload']=w['reload']
    def shoot(self,a,origin,direction):
        if a['cooldown']>0 or a['reload'] or not a['hp']:return
        if not a['ammo']:self.reload(a);return
        w=WEAPONS[a['weapon']];a['ammo']-=1;a['cooldown']=w['interval']
        best=solid_distance(origin,direction);hit=None
        for b in self.actors:
            if b is a or not b['hp']:continue
            h=1.12 if b['crouch'] else 1.75
            box=dict(x=b['x'],z=b['z'],y=b['y']+h/2,w=.54,d=.54,h=h)
            v=ray_box(origin,direction,box,best)
            if v<best:best=v;hit=b
        if hit and hit['team']!=a['team']:
            hit['hp']=max(0,hit['hp']-w['damage']);hit['hitTime']=self.time
            if not hit['hp']:hit['moving']=False
        self.event_seq+=1
        self.events.append(dict(seq=self.event_seq,round=self.round,actor=a['id'],weapon=a['weapon'],
                                origin=origin,direction=direction,distance=best,hit=hit and hit['id']))
    def human(self,a,m,dt,now):
        i=m['input'] if now-m['seen']<INPUT_TIMEOUT else None
        a['moving']=False
        if not i:
            m['tap']=False;m['reload']=False
            i=dict(forward=0,side=0,yaw=a['yaw'],pitch=0,crouch=a['crouch'],sprint=False,jump=False,fire=False,weapon=None)
        self.select(a,i['weapon'])
        if m['reload']:self.reload(a);m['reload']=False
        a['yaw']=i['yaw'];a['crouch']=(i['crouch'] or a['crouch'] and blocked(a['x'],a['z'],.29,a['y'])) and a['y']<.01
        f,s=i['forward'],i['side'];y=a['yaw'];x,z=a['x'],a['z']
        speed=(1.65 if a['crouch'] else 4.7 if i['sprint'] else 3.1)*dt/max(1.,math.hypot(f,s))
        move(a,(-math.sin(y)*f+math.cos(y)*s)*speed,(-math.cos(y)*f-math.sin(y)*s)*speed,self.actors)
        a['moving']=math.hypot(a['x']-x,a['z']-z)>.001
        if i['jump'] and not a['crouch'] and not a['y']:a['vy']=3.5
        a['vy']-=9.81*dt;ny=max(0.,a['y']+a['vy']*dt)
        if not blocked(a['x'],a['z'],.29,ny,1.12 if a['crouch'] else 1.65):a['y']=ny
        else:a['vy']=0.
        if not a['y']:a['vy']=0.
        if m['tap'] or i['fire'] and a['weapon']=='m16':
            p=i['pitch'];self.shoot(a,(a['x'],a['y']+(1.05 if a['crouch'] else 1.6),a['z']),(-math.sin(y)*math.cos(p),-math.sin(p),-math.cos(y)*math.cos(p)))
        m['tap']=False
    def bot(self,a,dt):
        # A disconnected player may have jumped or crouched. Keep the same
        # slot and finish the motion rather than leaving a floating NPC.
        if a['y']>0:
            a['vy']-=9.81*dt;ny=max(0.,a['y']+a['vy']*dt)
            if not blocked(a['x'],a['z'],.29,ny,1.12 if a['crouch'] else 1.65):a['y']=ny
            else:a['vy']=0.
        if not a['y']:a['vy']=0.
        if a['crouch'] and not blocked(a['x'],a['z'],.29,a['y']):a['crouch']=False
        x,z=a['x'],a['z'];a['decision']-=dt
        if a['decision']<=0:
            a['decision']=.24+self.rng.random()*.12
            candidates=sorted((b for b in self.actors if b['hp'] and b['team']!=a['team'] and dist(a,b)<22),key=lambda b:dist(a,b))
            a['target']=next((b for b in candidates if visible(a,b)),None)
            a['next']=NAV.step(a);a['cover']=None
            t=a['target']
            if t and (a['reload'] or a['hp']<45):
                for n in NAV.edges[NAV.nearest(a)]:
                    u,v=NAV.nodes[n]
                    if not visible(dict(x=u,z=v,y=0),t):a['cover']=(u,v);break
        t=a['target']
        if t and t['hp'] and visible(a,t):
            a['yaw']=math.atan2(a['x']-t['x'],a['z']-t['z']);length=dist(a,t)
            if not a['ammo']:self.reload(a)
            if not a['reload'] and a['cooldown']<=0:
                spread=.10+length*.006
                v=(t['x']-a['x']+(self.rng.random()-.5)*spread*length,t['y']+(.8 if t['crouch'] else 1.28)-1.52+(self.rng.random()-.5)*spread*length,t['z']-a['z']+(self.rng.random()-.5)*spread*length)
                n=math.hypot(*v)
                if n>1e-6:self.shoot(a,(a['x'],1.52,a['z']),tuple(q/n for q in v));a['cooldown']+=.25+self.rng.random()*.32
            if a['cover']:
                self.toward(a,a['cover'],dt*1.8)
            elif a['reload'] or a['hp']<45:
                side=1 if int(a['id'][-1])%2 else -1
                move(a,math.cos(a['yaw'])*side*dt*1.5,-math.sin(a['yaw'])*side*dt*1.5,self.actors)
        elif a['next']:
            if math.hypot(a['next'][0]-x,a['next'][1]-z)<.24:a['next']=NAV.step(a)
            if a['next']:
                a['yaw']=math.atan2(x-a['next'][0],z-a['next'][1])
                self.toward(a,a['next'],dt*2.35)
        a['moving']=math.hypot(a['x']-x,a['z']-z)>.002
    def toward(self,a,n,step):
        dx,dz=n[0]-a['x'],n[1]-a['z'];d=math.hypot(dx,dz)
        if d>.04:
            factor=min(d,step)/d;move(a,dx*factor,dz*factor,self.actors)
    def finish(self,team):
        if team:self.score[team]+=1
        self.winner=team;self.phase='finished' if max(self.score.values())>=LAYOUT['winRounds'] else 'between';self.phase_time=4
    def tick(self,dt,now):
        self.time+=dt
        if self.phase!='live':
            if self.phase=='between':
                self.phase_time-=dt
                if self.phase_time<=0:self.start_round()
            return
        self.remaining=max(0.,self.remaining-dt)
        human={m['slot']:m for m in self.members.values()}
        for a in self.actors:
            a['cooldown']=max(0.,a['cooldown']-dt)
            if a['reload']:
                a['reload']=max(0.,a['reload']-dt)
                if not a['reload']:a['ammo']=WEAPONS[a['weapon']]['clip']
        for a in self.actors:
            if not a['hp']:continue
            if a['id'] in human:self.human(a,human[a['id']],dt,now)
            else:self.bot(a,dt)
        alive={t:0 for t in TEAMS};inside={t:0 for t in TEAMS}
        for a in self.actors:
            if a['hp']:
                t=a['team'];alive[t]+=1
                if dist(a,ZONE)<ZONE['r']:inside[t]+=1
        for t,other in (('red','blue'),('blue','red')):
            if inside[t] and not inside[other]:self.control[t]+=dt
        if not alive['red'] and not alive['blue']:self.finish(None)
        elif not alive['red'] or self.control['blue']>=14:self.finish('blue')
        elif not alive['blue'] or self.control['red']>=14:self.finish('red')
        elif not self.remaining:
            red,blue=(self.control[t] for t in TEAMS)
            self.finish('red' if red>blue+.01 else 'blue' if blue>red+.01 else 'red' if alive['red']>alive['blue'] else 'blue' if alive['blue']>alive['red'] else None)
    def advance(self,now):
        # Drop stale accumulated wall time after suspension; bound one request
        # to no more than six ticks and never run an empty match.
        self.tick_at=max(self.tick_at,now-6*STEP)
        while self.tick_at+STEP<=now+1e-8:
            self.tick_at+=STEP;self.tick(STEP,self.tick_at)
    def snapshot(self,m,since):
        humans={v['slot'] for v in self.members.values()}
        fields=('id','team','x','y','z','yaw','vy','hp','crouch','weapon','ammo','reload','moving','hitTime')
        actors=[]
        for a in self.actors:
            row={k:(round(a[k],4) if type(a[k]) is float else a[k]) for k in fields}
            row['human']=a['id'] in humans;row['player']=a['id']==m['slot'];actors.append(row)
        return dict(match=self.id,lease=m['lease'],player=m['slot'],team=m['slot'][:-1],round=self.round,phase=self.phase,
                    remaining=round(self.remaining,3),time=round(self.time,3),winner=self.winner,score=self.score.copy(),
                    control={t:round(v,3) for t,v in self.control.items()},actors=actors,humans=len(humans),ack=m['seq'],
                    eventSeq=self.event_seq,events=[e for e in self.events if e['seq']>since and e['round']==self.round])
class TacticalOps:
    def __init__(self,clock=time.monotonic):
        self.clock=clock;self.lock=threading.RLock();self.match=None
        self.thread=None;self.wake=threading.Event();self.stop_event=threading.Event()
    def start(self):
        with self.lock:
            if self.thread is not None:return
            self.stop_event.clear()
            self.thread=threading.Thread(target=self.loop,name='second-live-tactical-tick',daemon=True)
            self.thread.start()
    def loop(self):
        while not self.stop_event.is_set():
            self.wake.clear()
            with self.lock:
                now=self.clock();self.prune(now);g=self.match
                if g and g.phase!='finished':
                    g.advance(now)
                    delay=max(.002,g.tick_at+STEP-self.clock())
                elif g:
                    delay=1. # Finished games only need lease cleanup.
                else:delay=None
            if self.stop_event.is_set():break
            self.wake.wait(delay)
    def stop(self):
        self.stop_event.set();self.wake.set()
        if self.thread is not None:self.thread.join()
        self.thread=None
    def prune(self,now):
        g=self.match
        if g:
            for key,m in list(g.members.items()):
                if now-m['seen']>=LEASE:del g.members[key]
            if not g.members:self.match=None
    def join(self,player,team,consume_lobby):
        if team not in TEAMS:raise CaptureError('Ungueltiges Team',400)
        with self.lock:
            now=self.clock();self.prune(now)
            g=self.match or Match(now)
            if player in g.members:raise CaptureError('Bereits in Tactical Ops',409)
            if g.phase=='finished':raise CaptureError('Partie beendet – bitte warten, bis die Spieler zurückgekehrt sind.',409)
            used={m['slot'] for m in g.members.values()}
            slot=next((team+str(i) for i in range(5) if team+str(i) not in used),None)
            if slot is None:raise CaptureError('Team ist voll. Bitte anderes Team wählen.',409)
            consume_lobby()
            if g.members and self.thread is None:g.advance(now)
            self.match=g
            m=dict(slot=slot,lease=secrets.token_urlsafe(24),seen=now,seq=-1,input=None,tap=False,reload=False)
            g.members[player]=m;self.wake.set()
            return g.snapshot(m,g.event_seq)
    def disconnect(self,player):
        with self.lock:
            if self.match:
                self.match.members.pop(player,None)
                if not self.match.members:self.match=None
    def request(self,player,data):
        with self.lock:
            now=self.clock();self.prune(now);g=self.match
            m=g.members.get(player) if g else None;lease=data.get('lease')
            if not m or not isinstance(lease,str) or len(lease)>64 or not secrets.compare_digest(m['lease'],lease):raise CaptureError('Tactical-Ops-Sitzung abgelaufen',409)
            op=data.get('action')
            if op=='leave':self.disconnect(player);return {'left':True}
            if op!='update':raise CaptureError('Unbekannte Tactical-Ops-Aktion',400)
            seq=data.get('seq');since=data.get('since',0)
            if type(seq) is not int or not 0<=seq<=2**53-1 or type(since) is not int or not 0<=since<=2**53-1:raise CaptureError('Ungueltige Sequenz',400)
            i=controls(data.get('input',{}))
            if self.thread is None:g.advance(now)
            if seq>m['seq']:
                m['seq']=seq;m['seen']=now
                if type(data.get('round')) is int and data['round']==g.round:
                    m['input']=i;m['tap']|=i['tap'];m['reload']|=i['reload']
            return g.snapshot(m,since)
