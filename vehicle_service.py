"""Bounded fictional recovery service and roadside fuel station."""
import heapq
import math

CELL=3.
MARGIN=3.45
PICKUP_WAIT=22.
LOAD_SECONDS=3.
UNLOAD_SECONDS=3.
REPAIR_SECONDS=8.
MAX_DRIVER_GENERATION=2

def overlap_box(a,s,b,t):
    return all(x<y+v and x+u>y for x,u,y,v in zip(a,s,b,t))

def yaw_to(a,b):
    return math.atan2(a[0]-b[0],a[2]-b[2])

def station_at(x,z):
    parts=[]
    def add(name,p,s,color,solid=True):
        b=[x+p[0]-s[0]/2,p[1]-s[1]/2,z+p[2]-s[2]/2]
        parts.append({'id':'fuel:'+name,'kind':'service-station','bounds':[b,s],'hp':100,'color':color,'solid':solid})
    add('forecourt',[-1.5,.025,0],[27.,.05,23.],'#55595c',False)
    add('canopy',[0,4.35,-5],[17.,.46,10.],'#e8e9e7')
    add('fascia',[0,4.26,.12],[17.,.45,.24],'#b82e29')
    for i,px in enumerate((-7.,7.)):
        for j,pz in enumerate((-9.,-1.)):
            add('column-%s-%s'%(i,j),[px,2.1,pz],[.44,4.2,.44],'#e4e6e5')
    for i,px in enumerate((-3.,3.)):
        add('island-'+str(i),[px,.10,-5],[2.5,.20,3.8],'#aaaeb1')
        add('pump-'+str(i),[px,.94,-5],[.88,1.58,.65],'#eeeeed')
        add('pump-head-'+str(i),[px,1.52,-5.34],[.65,.32,.035],'#202f39',False)
        add('pump-stripe-'+str(i),[px,.53,-5.35],[.78,.26,.045],'#bd3431',False)
    add('shop-back',[11.8,1.75,6],[.40,3.5,8.5],'#dedbd3')
    for i,pz in enumerate((1.85,10.15)):
        add('shop-side-'+str(i),[7.5,1.75,pz],[9.,3.5,.36],'#d9d9d4')
    add('shop-roof',[7.5,3.80,6],[9.6,.38,8.9],'#788187')
    add('shop-fascia',[2.7,3.55,6],[.22,.55,8.9],'#b82e29')
    add('price-pole',[-10,1.85,-10],[.26,3.7,.26],'#b5b8b8')
    add('price-board',[-10,3.7,-10],[.30,1.8,2.1],'#263a43')
    for i in range(5):
        add('bay-line-'+str(i),[-7+i*2.7,.058,6],[.075,.012,5.6],'#ecebe0',False)
    return {'id':'fuel-service','origin':[x,0.,z],'bounds':[[x-15.,0.,z-11.5],[27.,5.3,23.]],
            'home':[x-9.,.085,z+9.],'drop':[x,.085,z+6.],'bay':[x+7.,.085,z+6.],
            'driveway':[0.,.085,z+6.],'parts':parts}

def choose_station(world):
    # Existing builds and terrain are not overwritten. If all candidate
    # parcels are occupied, disable the service instead of deleting objects.
    occupied=[r['bounds'] for r in world.solid_rows()]
    from free_world import block_bounds
    occupied.extend(block_bounds(b) for b in world.blocks.values())
    for z in (78.,60.,96.,114.,45.):
        s=station_at(18.,z);b,t=s['bounds']
        if any(overlap_box(b,t,p,d) for p,d in occupied):continue
        samples=[(xx,zz) for xx in (b[0],b[0]+t[0]/2,b[0]+t[0]) for zz in (b[2],b[2]+t[2]/2,b[2]+t[2])]
        if any(world.terrain.height(xx,zz)>.10 or world.terrain.water(xx,zz)>0 for xx,zz in samples):continue
        return s
    return None

class RecoveryGrid:
    """Lazy, incremental A* with bounded work per server poll."""
    def __init__(self,world,parts):
        self.terrain=world.terrain;self.blocked=set();self.cache={}
        for part in parts:
            b,s=part['bounds']
            # Floors and high canopy roofs are not obstacles to a truck.
            for i in range(max(-48,math.ceil((b[0]-MARGIN)/CELL)),min(48,math.floor((b[0]+s[0]+MARGIN)/CELL))+1):
                for j in range(max(-48,math.ceil((b[2]-MARGIN)/CELL)),min(48,math.floor((b[2]+s[2]+MARGIN)/CELL))+1):
                    y=self.terrain.height(i*CELL,j*CELL)
                    if b[1]+s[1]>y+.20 and b[1]<y+3.1:self.blocked.add((i,j))
    def point(self,n):
        x,z=n[0]*CELL,n[1]*CELL
        return [x,self.terrain.height(x,z)+.085,z]
    def open(self,n):
        if n in self.cache:return self.cache[n]
        i,j=n
        if n in self.blocked or max(abs(i),abs(j))>48:return False
        x,z=i*CELL,j*CELL;y=self.terrain.height(x,z)
        good=self.terrain.water(x,z)<=y+.04
        if good:
            for a,b in ((2,0),(-2,0),(0,2),(0,-2)):
                if abs(self.terrain.height(x+a,z+b)-y)>.66 or self.terrain.water(x+a,z+b)>y+.06:good=False;break
        self.cache[n]=good;return good
    def nodes(self,p,r=2):
        i,j=round(p[0]/CELL),round(p[2]/CELL)
        nodes=[(i+a,j+b) for a in range(-r,r+1) for b in range(-r,r+1) if self.open((i+a,j+b))]
        return sorted(nodes,key=lambda n:math.hypot(n[0]*CELL-p[0],n[1]*CELL-p[2]))
    def plan(self,start,goals):
        return RecoverySearch(self,start,goals)

class RecoverySearch:
    def __init__(self,grid,start,goals):
        self.grid=grid;self.goals=set(goals);self.cost={};self.prev={};self.queue=[];self.done=False;self.path=None;self.expanded=0
        starts=grid.nodes(start,1)
        if not starts or not self.goals:self.done=True;return
        n=starts[0];self.cost[n]=0.
        heapq.heappush(self.queue,(self.heuristic(n),0.,n))
    def heuristic(self,n):
        return min(math.hypot(n[0]-g[0],n[1]-g[1]) for g in self.goals)
    def advance(self,budget=100):
        if self.done:return
        for _ in range(budget):
            if not self.queue or self.expanded>=6000:self.done=True;return
            _,cost,n=heapq.heappop(self.queue)
            if cost!=self.cost.get(n):continue
            self.expanded+=1
            if n in self.goals:
                nodes=[n]
                while n in self.prev:n=self.prev[n];nodes.append(n)
                self.path=[self.grid.point(p) for p in reversed(nodes)]
                self.done=True;return
            for dx,dz in ((1,0),(-1,0),(0,1),(0,-1),(1,1),(1,-1),(-1,1),(-1,-1)):
                q=(n[0]+dx,n[1]+dz)
                if not self.grid.open(q):continue
                if dx and dz and not (self.grid.open((n[0]+dx,n[1])) and self.grid.open((n[0],n[1]+dz))):continue
                if abs(self.grid.point(q)[1]-self.grid.point(n)[1])>1.:continue
                new=cost+(1.414214 if dx and dz else 1.)
                if new>=self.cost.get(q,math.inf):continue
                self.cost[q]=new;self.prev[q]=n
                heapq.heappush(self.queue,(new+self.heuristic(q),new,q))

class TowService:
    def __init__(self,traffic,world):
        self.traffic=traffic;self.station=choose_station(world);self.target=None;self.phase='idle'
        self.position=self.station['home'][:] if self.station else [0.,0.,0.]
        self.yaw=math.pi/2;self.speed=0.;self.search=None;self.path=[];self.revision=-1
        self.until=0.;self.retry=0.;self.blockedFor=0.;self.loadFrom=None;self.loadYaw=0.;self.job=0;self.attempts=0;self.returnPending=False
    def solids(self):
        return [p for p in self.station['parts'] if p['solid']] if self.station else []
    def snapshot(self):
        if not self.station:return None
        return {'id':'tow-service','position':self.position[:],'yaw':self.yaw,'speed':self.speed,
                'phase':self.phase,'target':self.target,'job':self.job,'width':2.5,'length':6.6,'height':2.65}
    def bounds(self,p=None,yaw=None):
        p=self.position if p is None else p;yaw=self.yaw if yaw is None else yaw
        a,b=abs(math.cos(yaw)),abs(math.sin(yaw));w=2.5*a+6.6*b;l=2.5*b+6.6*a
        return [[p[0]-w/2,p[1]+.12,p[2]-l/2],[w,2.65,l]]
    def blocks(self,b,s):
        return bool(self.station and overlap_box(b,s,*self.bounds()))
    def reserved(self,b,s):
        return bool(self.station and overlap_box(b,s,*self.station['bounds']))
    def start_plan(self,world,destination,now,phase):
        self.phase=phase;self.search=None;self.path=[];self.speed=0.;self.blockedFor=0.
        parts=list(world.solid_rows())
        from free_traffic import car_bounds
        parked=[{'bounds':car_bounds(c['position'],c['yaw'])} for c in self.traffic.cars.values()
                if c['id']!=self.target and not c.get('towed') and abs(c['speed'])<.2 and
                (not c.get('npc') or c.get('parked') or c['hp']<=0)]
        # The wreck is an obstacle for driving, but not for its own winch corridor.
        obstacles=parts+parked
        if phase=='pickup' and self.target in self.traffic.cars:
            wreck=self.traffic.cars[self.target];obstacles=obstacles+[{'bounds':car_bounds(wreck['position'],wreck['yaw'])}]
        grid=RecoveryGrid(world,obstacles)
        if phase=='pickup':
            from free_traffic import vehicle_solid_intersects
            wreck=self.traffic.cars.get(self.target)
            if not wreck:return
            goals=[]
            nearby=[o for o in parts+parked if all(o['bounds'][0][i]-13.<=destination[i]<=o['bounds'][0][i]+o['bounds'][1][i]+13. for i in (0,2))]
            for n in grid.nodes(destination,3):
                p=grid.point(n);distance=math.hypot(p[0]-destination[0],p[2]-destination[2])
                if not 5.8<=distance<=9.:continue
                yaw=yaw_to(destination,p)
                # The winch's short fictional transfer must have an open
                # approach; a wreck inside an inaccessible room waits.
                samples=[[destination[k]+(p[k]-destination[k])*t for k in range(3)] for t in (.20,.4,.6,.8)]
                if any(vehicle_solid_intersects(q,yaw,o) for o in nearby for q in samples):continue
                if not self.dynamic_clear(world,p,yaw,None,parts):continue
                goals.append(n)
        else:
            goals=grid.nodes(destination,0)
        self.search=grid.plan(self.position,goals);self.revision=world.revision
    def dynamic_clear(self,world,p,yaw,ignore=None,parts=None):
        b,s=self.bounds(p,yaw)
        if max(abs(p[0]),abs(p[2]))>146. or self.traffic.terrain.water(p[0],p[2])>p[1]+.05:return False
        from village_structure import prism_overlap
        for part in (world.solid_rows() if parts is None else parts):
            if prism_overlap(b,s,part):return False
        from free_traffic import car_bounds
        for c in self.traffic.cars.values():
            if c['id']==ignore or c.get('towed'):continue
            if overlap_box(b,s,*car_bounds(c['position'],c['yaw'])):return False
        for r in world.players.values():
            if not r.get('vehicle') and overlap_box(b,s,*world.body_box(r['position'])):return False
        for r in world.village.npcs:
            if r['hp']>0 and overlap_box(b,s,*world.body_box(r['position'])):return False
        return True
    def move(self,world,dt,parts):
        self.speed=0.
        remaining=dt*7.
        while self.path and remaining>.001:
            goal=self.path[0];distance=math.hypot(goal[0]-self.position[0],goal[2]-self.position[2])
            if distance<.08:self.path.pop(0);continue
            step=min(.6,distance,remaining);yaw=yaw_to(self.position,goal)
            q=[self.position[k]+(goal[k]-self.position[k])*step/distance for k in range(3)]
            q[1]=self.traffic.terrain.height(q[0],q[2])+.085
            if not self.dynamic_clear(world,q,yaw,self.target if self.phase=='haul' else None,parts):self.speed=0.;return False
            self.position=q;self.yaw=yaw;self.speed=7.;remaining-=step
        return True
    def bed(self):
        from free_traffic import local_point
        q=local_point(self.position,self.yaw,0,1.12);q[1]=self.position[1]+.86
        return q
    def attach(self,c):
        c.update(position=self.bed(),yaw=self.yaw,speed=self.speed,towed=True,serviceState='towing')
    def eligible(self,now):
        if any(c.get('serviceState') in ('repairing','departing') for c in self.traffic.cars.values()):return []
        return sorted((c for c in self.traffic.cars.values() if c.get('explodedAt') is not None and
                       now-c['explodedAt']>=PICKUP_WAIT and c.get('owner') is None and not c.get('serviceState') and
                       now>=c.get('towRetryAt',0.)),key=lambda c:(math.dist(self.position,c['position']),c['explodedAt'],c['id']))
    def dispatch(self,world,now):
        jobs=self.eligible(now)
        if not jobs:return False
        c=jobs[0];self.target=c['id'];self.job+=1;self.attempts=0;self.retry=now
        self.start_plan(world,c['position'],now,'pickup')
        return True
    def cancel(self,world,now):
        c=self.traffic.cars.get(self.target)
        if c and c.get('towed'):return
        if c and c.get('explodedAt') is not None:c['towRetryAt']=now+20.
        self.target=None;self.retry=now;self.search=None;self.path=[];self.speed=0.
        # Never drive home just because the first wreck is inaccessible.
        # Start planning the next eligible job from the current position.
        if self.dispatch(world,now):return
        self.returnPending=True;self.start_plan(world,self.station['home'],now,'return')
    def tick(self,world,now,dt,parts):
        if not self.station:return
        c=self.traffic.cars.get(self.target)
        if self.phase=='idle':
            if now<self.retry:return
            if self.dispatch(world,now):return
            if self.returnPending:
                self.attempts=0;self.start_plan(world,self.station['home'],now,'return')
            return
        if self.phase=='return' and self.dispatch(world,now):return
        if self.phase in ('pickup','haul','return'):
            if self.phase=='pickup' and (not c or c.get('explodedAt') is None):self.cancel(world,now);return
            dest=c['position'] if self.phase=='pickup' else self.station['drop'] if self.phase=='haul' else self.station['home']
            if self.search is None and not self.path:
                if now<self.retry:return
                self.start_plan(world,dest,now,self.phase)
            if self.search:
                self.search.advance(100)
                if not self.search.done:return
                path=self.search.path;self.search=None
                if not path:
                    if self.phase=='pickup':self.cancel(world,now)
                    elif self.phase=='return':self.phase='idle';self.returnPending=True;self.retry=now+4.
                    else:self.retry=now+4.;self.speed=0.
                    return
                self.path=path
            if not self.move(world,dt,parts):
                self.blockedFor+=dt
                if self.blockedFor>3.:
                    self.attempts+=1
                    if self.phase=='pickup' and self.attempts>=2:
                        self.cancel(world,now);return
                    if self.phase=='return' and self.attempts>=2:
                        self.phase='idle';self.returnPending=True;self.path=[];self.search=None;self.retry=now+4.;return
                    self.path=[];self.search=None;self.retry=now+1.;self.blockedFor=0.
                if self.phase=='haul' and c:self.attach(c)
                return
            self.blockedFor=0.
            if self.phase=='haul' and c:self.attach(c)
            if self.path:return
            self.speed=0.
            if self.phase=='return':
                if self.dynamic_clear(world,self.position,math.pi/2,None,parts):self.yaw=math.pi/2
                self.phase='idle';self.target=None;self.returnPending=False;return
            if self.phase=='pickup':
                if not c:return self.cancel(world,now)
                yaw=yaw_to(c['position'],self.position)
                # Reverse the rear bed toward the stationary wreck.
                if not self.dynamic_clear(world,self.position,yaw,c['id'],parts):
                    self.cancel(world,now);return
                self.yaw=yaw;self.loadFrom=c['position'][:];self.loadYaw=c['yaw']
                self.phase='loading';self.until=now+LOAD_SECONDS;c.update(towed=True,serviceState='loading');return
            if self.phase=='haul':
                if not self.dynamic_clear(world,self.position,math.pi/2,self.target,parts):
                    self.retry=now+2.;return
                self.yaw=math.pi/2
                if c:self.attach(c)
                self.phase='unloading';self.until=now+UNLOAD_SECONDS;self.loadFrom=self.bed();self.loadYaw=self.yaw
                if c:c.update(serviceState='unloading',speed=0.)
                return
        if self.phase=='loading' and c:
            t=max(0.,min(1.,1-(self.until-now)/LOAD_SECONDS));to=self.bed()
            c['position']=[a+(b-a)*t for a,b in zip(self.loadFrom,to)];c['position'][1]+=math.sin(math.pi*t)*.35
            c['yaw']=self.loadYaw+math.remainder(self.yaw-self.loadYaw,2*math.pi)*t
            if now>=self.until:
                self.attach(c);self.start_plan(world,self.station['drop'],now,'haul')
            return
        if self.phase=='unloading' and c:
            bay=self.station['bay'];from free_traffic import car_bounds
            b,s=car_bounds(bay,math.pi/2)
            busy=any(o is not c and overlap_box(b,s,*car_bounds(o['position'],o['yaw'])) for o in self.traffic.cars.values())
            busy=busy or any(not r.get('vehicle') and overlap_box(b,s,*world.body_box(r['position'])) for r in world.players.values())
            busy=busy or any(r['hp']>0 and overlap_box(b,s,*world.body_box(r['position'])) for r in world.village.npcs)
            if busy:self.until+=dt;return
            t=max(0.,min(1.,1-(self.until-now)/UNLOAD_SECONDS))
            c['position']=[a+(b-a)*t for a,b in zip(self.loadFrom,bay)]
            c['yaw']=self.loadYaw+math.remainder(math.pi/2-self.loadYaw,2*math.pi)*t;c['speed']=0.
            if now>=self.until:
                c.update(position=bay[:],yaw=math.pi/2,towed=False,serviceState='repairing',serviceUntil=now+REPAIR_SECONDS)
                self.target=None;self.attempts=0;self.returnPending=True;self.start_plan(world,self.station['home'],now,'return')
            return
    def repair_tick(self,world,c,now):
        if c.get('serviceState')!='repairing' or now<c['serviceUntil']:return
        self.traffic.reset_damage(c)
        # Replacements have distinct stable identities; original drivers stay
        # on foot. Keep the roster finite across repeated destruction cycles.
        if c.get('driverAway'):
            index=int(c['id'].rsplit('-',1)[1])
            used={c.get('driverGeneration',0)}
            used.update((-n['slot']-200-index)//11 for n in world.village.npcs if n.get('driverCar')==c['id'])
            generation=next((g for g in range(MAX_DRIVER_GENERATION+1) if g not in used),None)
            if generation is not None:
                c['driverGeneration']=generation
                roster=(1,14,5,18,3,13,4,16,2,15,6)
                c['avatar']={**c['avatar'],'model':roster[(index-1+generation*4)%len(roster)]}
                c['driverAway']=False
        if c.get('driverAway'):
            # Reuse a nearby former driver if the bounded reserve is exhausted.
            # A distant pedestrian must never be silently deleted or teleported.
            old=next((n for n in world.village.npcs if n.get('driverCar')==c['id'] and
                      n['hp']>0 and now>=n.get('vehicleDownUntil',0.) and
                      math.dist(n['position'],c['position'])<3.6),None)
            if old:
                serial=-old['slot']-200-int(c['id'].rsplit('-',1)[1])
                c.update(avatar=old['avatar'].copy(),driverGeneration=serial//11,driverAway=False)
                world.village.npcs.remove(old)
            else:
                c.update(serviceState=None,npc=False,parked=True,abandoned=None);return
        # From the workshop, follow the driveway to the west traffic loop.
        route=self.traffic.routes[2]
        join=min(range(0,math.ceil(route.length),2),key=lambda d:math.hypot(route.sample(d)[0],route.sample(d)[1]-62.))
        x,z,yaw=route.sample(join)
        drop=self.station['drop'];drive=self.station['driveway'];lane=[self.station['home'][0],.085,drop[2]]
        c.update(serviceState='departing',servicePath=[drop[:],lane,drive[:],[0.,.085,62.],[x,world.terrain.height(x,z)+.085,z]],
                 serviceRoute=2,serviceDistance=join,npc=True,parked=False,abandoned=None)
    def depart(self,world,c,step,parts):
        path=c.get('servicePath',[])
        if not path:
            route=self.traffic.routes[c['serviceRoute']];x,z,yaw=route.sample(c['serviceDistance'])
            c.update(serviceState=None,route=c['serviceRoute'],d=c['serviceDistance'],position=[x,world.terrain.height(x,z)+.085,z],yaw=yaw,speed=0.);return
        p=c['position'];goal=path[0];distance=math.hypot(goal[0]-p[0],goal[2]-p[2])
        if distance<.12:path.pop(0);c['speed']=0.;return
        yaw=yaw_to(p,goal);amount=min(distance,4.5*step)
        q=[p[k]+(goal[k]-p[k])*amount/distance for k in range(3)];q[1]=world.terrain.height(q[0],q[2])+.085
        if self.traffic.occupied(world,c,q,yaw,parts):c['speed']=0.;return
        c.update(position=q,yaw=yaw,speed=4.5,brake=False)
