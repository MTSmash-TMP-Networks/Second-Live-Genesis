"""Bounded pedestrian maintenance jobs for the existing village residents."""
import heapq
import math
import os
import time
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace, MethodType
from village_structure import prism_overlap, prism_ray, walker_overlap

QUIET_SECONDS=8.
WORK_SECONDS=3.
STEP=.4
BIN=4.
MAX_DISTANCE=62.

def horizontal_distance(p,part):
    b,s=part['bounds']
    return math.hypot(max(b[0]-p[0],0.,p[0]-b[0]-s[0]),max(b[2]-p[2],0.,p[2]-b[2]-s[2]))

class FootRoute:
    """Incremental local A*: never run an entire search in a frame/poll."""
    def __init__(self,world,start,part=None,destination=None,allow_doors=True,precision=STEP,exact=False,stop=0.):
        self.world=world;self.origin=start[:];self.part=part;self.destination=destination
        self.step=precision;self.exact=exact;self.stop=stop;self.endpoint=None
        self.center=destination or [part['bounds'][0][i]+part['bounds'][1][i]/2 for i in range(3)]
        # Closed door leaves are traversable by a maintenance worker: the
        # walking step opens them through the ordinary authoritative door API.
        self.bins={};self.points={};self.levels={}
        for o in world.solid_rows():
            if allow_doors and o.get('doorLeaf'):continue
            b,s=o['bounds']
            if not all(b[i]-MAX_DISTANCE<=self.center[i]<=b[i]+s[i]+MAX_DISTANCE for i in (0,2)):continue
            for i in range(math.floor((b[0]-.30)/BIN),math.floor((b[0]+s[0]+.30)/BIN)+1):
                for j in range(math.floor((b[2]-.30)/BIN),math.floor((b[2]+s[2]+.30)/BIN)+1):
                    self.bins.setdefault((i,j),[]).append(o)
        self.cache={};self.prev={}
        start_node=(0,0,round(start[1],5));self.points[start_node]=start[:]
        self.cost={start_node:0.};self.queue=[(self.heuristic(start),0.,start_node)]
        self.done=False;self.path=None;self.expanded=0
    def node(self,i,j,reference):
        # The same X/Z cell can be a different floor. Resolve its support
        # from the previous foot height, just as the real walking solver.
        key=(i,j,round(reference,5))
        if key not in self.levels:
            x=self.origin[0]+i*self.step;z=self.origin[2]+j*self.step
            y=self.world.village.walk_height(x,z,reference)
            node=(i,j,round(y,5));self.levels[key]=node
            self.points.setdefault(node,[x,y,z])
        return self.levels[key]
    def point(self,n):return self.points[n]
    def segment(self,p,q):
        count=max(1,math.ceil(math.hypot(p[0]-q[0],p[2]-q[2])/.10))
        previous=p
        for i in range(1,count+1):
            t=i/count;x=p[0]+(q[0]-p[0])*t;z=p[2]+(q[2]-p[2])*t
            pos=[x,self.world.village.walk_height(x,z,previous[1]),z]
            if abs(pos[1]-previous[1])>.301 or self.world.terrain.water(x,z)>pos[1]+.05 or not self.clear(pos):return False
            previous=pos
        return abs(previous[1]-q[1])<.035
    def nearby(self,p):return self.bins.get((math.floor(p[0]/BIN),math.floor(p[2]/BIN)),())
    def clear(self,p):
        b,s=self.world.body_box(p)
        return not any(walker_overlap(b,s,o) for o in self.nearby(p))
    def open(self,n):
        if n in self.cache:return self.cache[n]
        p=self.point(n);x,y,z=p
        ok=max(abs(x),abs(z))<148. and math.hypot(x-self.center[0],z-self.center[2])<MAX_DISTANCE and self.world.terrain.water(x,z)<=y+.04
        if ok:
            ok=self.clear(p)
        self.cache[n]=ok;return ok
    def heuristic(self,p):
        return horizontal_distance(p,self.part) if self.part else math.hypot(p[0]-self.center[0],p[2]-self.center[2])
    def goal(self,p):
        if self.part:
            if not .48<=self.heuristic(p)<=1.45:return False
            # Don't work on furniture through a closed exterior wall. Walls
            # themselves can be approached from either side at ground level.
            if self.part.get('furniture'):
                origin=[p[0],p[1]+1.,p[2]];target=self.center
                d=[b-a for a,b in zip(origin,target)];dist=math.sqrt(sum(v*v for v in d))
                if dist>.01:
                    ray=[v/dist for v in d];near={id(o):o for t in (0.,.5,1.) for o in self.nearby([a+t*v for a,v in zip(origin,d)])}
                    if any(o.get('id')!=self.part['id'] and prism_ray(origin,ray,o,dist)<dist-.10 for o in near.values()):return False
            return self.clear(p)
        if not self.exact:return self.heuristic(p)<=.75 and abs(p[1]-self.center[1])<.40 and self.clear(p)
        distance=self.heuristic(p)
        if self.stop>.05:
            if distance>self.stop+.035 or abs(p[1]-self.center[1])>.60:return False
            # A stop-radius is useful only on the correct side of the
            # obstacle, not through the next room's wall.
            aim=[self.center[0],self.center[1]+1.2,self.center[2]]
            eye=[p[0],p[1]+1.2,p[2]]
            delta=[a-b for a,b in zip(aim,eye)];length=math.sqrt(sum(v*v for v in delta))
            if length>.04:
                direction=[v/length for v in delta]
                near={id(o):o for i in range(1+max(1,math.ceil(length/BIN))) for o in
                      self.nearby([a+d*min(1.,i*BIN/length) for a,d in zip(eye,delta)])}
                if any(prism_ray(eye,direction,o,length)<length-.1 for o in near.values()):return False
            return self.clear(p)
        if distance>.6:return False
        goal=[self.center[0],self.world.village.walk_height(self.center[0],self.center[2],p[1]),self.center[2]]
        if abs(goal[1]-self.center[1])>.38 or abs(goal[1]-p[1])>.301 or not self.segment(p,goal):return False
        self.endpoint=goal
        return True
    def advance(self,budget=72):
        if self.done:return
        for _ in range(budget):
            if not self.queue or self.expanded>=7200:self.done=True;return
            _,cost,n=heapq.heappop(self.queue)
            if cost!=self.cost.get(n):continue
            self.expanded+=1;p=self.point(n)
            if self.goal(p):
                path=[n]
                while n in self.prev:n=self.prev[n];path.append(n)
                self.path=[self.point(q) for q in reversed(path[:-1])]
                if self.endpoint is not None and (not self.path or math.dist(self.path[-1],self.endpoint)>.015):self.path.append(self.endpoint)
                self.done=True;return
            for dx,dz in ((1,0),(-1,0),(0,1),(0,-1),(1,1),(1,-1),(-1,1),(-1,-1)):
                q=self.node(n[0]+dx,n[1]+dz,p[1])
                if not self.open(q):continue
                if dx and dz and not (self.open(self.node(n[0]+dx,n[1],p[1])) and self.open(self.node(n[0],n[1]+dz,p[1]))):continue
                pos=self.point(q)
                if abs(pos[1]-p[1])>.301 or not self.segment(p,pos):continue
                new=cost+math.hypot(dx,dz)*self.step+.35*abs(pos[1]-p[1])
                if new>=self.cost.get(q,math.inf):continue
                self.cost[q]=new;self.prev[q]=n
                heapq.heappush(self.queue,(new+self.heuristic(pos)+(.4*abs(pos[1]-self.center[1]) if self.exact else 0.),new,q))

def available_cpu_count():
    # Respect the Docker/cgroup CPU quota as well as affinity. No artificial
    # CPU limit is introduced for a normal bare-metal or Docker install.
    count=(getattr(os,'process_cpu_count',os.cpu_count)() or 1)
    if hasattr(os,'sched_getaffinity'):
        try:count=min(count,len(os.sched_getaffinity(0)))
        except OSError:pass
    try:
        quota,period=Path('/sys/fs/cgroup/cpu.max').read_text().split()
        if quota!='max':count=min(count,max(1,math.ceil(int(quota)/int(period))))
    except (OSError,ValueError,ZeroDivisionError):
        try:
            quota=int(Path('/sys/fs/cgroup/cpu/cpu.cfs_quota_us').read_text())
            period=int(Path('/sys/fs/cgroup/cpu/cpu.cfs_period_us').read_text())
            if quota>0:count=min(count,max(1,math.ceil(quota/period)))
        except (OSError,ValueError,ZeroDivisionError):pass
    return max(1,count)


def configured_navigation_workers(value='auto',cpus=None):
    cpus=available_cpu_count() if cpus is None else max(1,cpus)
    try:requested=int(value)
    except (TypeError,ValueError):requested=min(4,max(0,cpus-1))
    return max(0,min(8,requested,max(0,cpus-1)))


def navigation_snapshot(world):
    # Copy only data. Never pickle the live FreeWorld, locks, HTTP request,
    # player sessions, credentials, SQLite connections or mutable NPCs.
    v=world.village
    return deepcopy({'terrain':world.terrain.doc,'rows':v.structure.rows,
                     'colliders':v.structure.colliders,
                     'construction':list(v.construction_solids()),
                     'solids':list(world.solid_rows())})


def solve_foot_snapshot(snapshot,start,options):
    from free_terrain import Terrain
    from village import Village
    terrain=Terrain(snapshot['terrain'])
    village=SimpleNamespace(terrain=terrain,structure=SimpleNamespace(
        rows=snapshot['rows'],colliders=snapshot['colliders']))
    village.construction_solids=lambda:iter(snapshot['construction'])
    village.walk_height=MethodType(Village.walk_height,village)
    world=SimpleNamespace(terrain=terrain,village=village,
        solid_rows=lambda:iter(snapshot['solids']),
        body_box=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]))
    started=time.perf_counter()
    route=FootRoute(world,start,**options)
    while not route.done:route.advance(128)
    return {'path':route.path,'expanded':route.expanded,
            'pid':os.getpid(),'ms':round((time.perf_counter()-started)*1000,2)}


def solve_market_snapshot(building,entry,colliders,parts):
    from village import Village
    started=time.perf_counter()
    village=SimpleNamespace(structure=SimpleNamespace(
        colliders={building['id']:colliders},by_building={building['id']:parts}))
    plan=Village.market_walk_plan(village,building,entry)
    return {'path':plan,'pid':os.getpid(),'ms':round((time.perf_counter()-started)*1000,2)}


class NavigationWorkers:
    """Bounded, spawn-based process pool; no game state is owned by a worker.

    The GIL in the main Python server does not serialize these CPU jobs.
    Polling their futures never waits for a route inside a simulation tick.
    A saturated or broken pool falls back to the original bounded solver.
    """
    def __init__(self,count):
        self.count=max(0,min(8,int(count)));self.limit=self.count*2
        self.executor=None;self.unavailable=False
        if self.count:
            try:self.executor=ProcessPoolExecutor(max_workers=self.count,mp_context=multiprocessing.get_context('spawn'))
            except (OSError,RuntimeError):self.unavailable=True
        self.pending=set();self.pids=set();self.completed=0;self.failed=int(self.unavailable);self.fallbacks=0
        self.last_ms=0.;self.closed=False

    def reap(self):
        for future in tuple(self.pending):
            if not future.done():continue
            self.pending.remove(future)
            try:
                result=future.result()
                self.pids.add(result['pid']);self.last_ms=result['ms'];self.completed+=1
            except Exception:self.failed+=1

    def submit(self,job,args):
        self.reap()
        if not self.executor or self.unavailable or self.closed or len(self.pending)>=self.limit:return None
        try:future=self.executor.submit(job,*args())
        except Exception:
            self.failed+=1;self.unavailable=True;return None
        self.pending.add(future)
        return future

    def foot(self,world,start,options):
        return self.submit(solve_foot_snapshot,lambda:(navigation_snapshot(world),start[:],deepcopy(options)))

    def market(self,village,building,entry):
        return self.submit(solve_market_snapshot,lambda:deepcopy((
            building,entry,village.structure.colliders[building['id']],
            [p for p in village.structure.by_building[building['id']] if p.get('furniture') and p['hp']>0])))

    def stats(self):
        self.reap()
        return {'configured':self.count,'activeProcesses':len(self.pids),'pending':len(self.pending),
                'completed':self.completed,'failed':self.failed,'fallbacks':self.fallbacks,
                'lastJobMs':self.last_ms}

    def close(self):
        self.closed=True
        if self.executor:self.executor.shutdown(wait=True,cancel_futures=True)


class DeferredFootRoute:
    def __init__(self,pool,world,start,options,future):
        self.pool=pool;self.world=world;self.start=start[:];self.options=options
        self.future=future;self.done=False;self.path=None;self.expanded=0;self.local=None

    def advance(self,budget=72):
        if self.done:return
        if self.local is None:
            if not self.future.done():return
            try:
                result=self.future.result()
                self.path=result['path'];self.expanded=result['expanded'];self.done=True
                # A path is only a suggestion; every movement and changed
                # floor/door is still checked against the live world.
                return
            except Exception:
                self.pool.fallbacks+=1
                self.local=FootRoute(self.world,self.start,**self.options)
        self.local.advance(budget)
        self.done=self.local.done;self.path=self.local.path;self.expanded=self.local.expanded


def navigation_route(world,start,**options):
    pool=getattr(world,'navigation_workers',None)
    if pool and pool.count:
        future=pool.foot(world,start,options)
        if future is not None:return DeferredFootRoute(pool,world,start,options,future)
        pool.fallbacks+=1
    return FootRoute(world,start,**options)


def open_navigation_doors(world,p,q,now):
    village=world.village;structure=getattr(village,'structure',None)
    if structure is None:return
    for row in structure.rows.values():
        d=row['door'];b,s=d['bounds'];leaf=b[0]+s[0]/2
        # The real leaf can be recessed behind the facade. Open it only
        # when moving at its aperture, not when standing beside a wall.
        if (min(abs(v[0]-leaf) for v in (p,q))<=1.15 and
            min(abs(v[2]-d['z']) for v in (p,q))<=d['width']/2+.25 and
            abs(p[1]-d['floor'])<=.40):
            village.set_door(row,True,now,world.players,world.solid_rows,world.body_box)

def recover_pedestrian(world,npc,now):
    """Repair actual penetrations, not ordinary pauses or shopping activity.
    Prefer the last valid position; search a small same-level neighbourhood
    only if the saved position is gone or has become obstructed."""
    p=npc['position']
    def dry_clear(q):
        return (abs(q[1]-p[1])<=.301 and max(abs(q[0]),abs(q[2]))<=148.5 and
                world.terrain.water(q[0],q[2])<=q[1]+.05 and not world.blocked(q) and
                not any(not r.get('vehicle') and abs(q[1]-r['position'][1])<1.1 and
                        math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.62 for r in world.players.values()) and
                not any(n is not npc and n.get('hp',0)>0 and not n.get('medicalInCar') and
                        abs(q[1]-n['position'][1])<1.1 and math.hypot(q[0]-n['position'][0],q[2]-n['position'][2])<.55
                        for n in world.village.npcs))
    if not world.blocked(p):
        npc['navSafe']=p[:];return False
    if now<npc.get('recoverAt',-math.inf):return False
    npc['recoverAt']=now+.5
    def exits_overlap(q):
        # Starting inside the offending wall is allowed only for recovery.
        # After the first clear sample, no new obstacle may be crossed.
        count=max(1,math.ceil(math.dist(p,q)/.06));clear=False
        for i in range(1,count+1):
            t=i/count;v=[a+(b-a)*t for a,b in zip(p,q)]
            blocked=world.blocked(v)
            if clear and blocked:return False
            if not blocked:clear=True
        return clear
    candidates=[]
    safe=npc.get('navSafe')
    if safe and math.dist(safe,p)<=1.25:candidates.append(safe[:])
    for radius in (.18,.32,.50,.70,.90,1.15,1.4):
        for i in range(16):
            a=i*math.pi/8;x=p[0]+radius*math.cos(a);z=p[2]+radius*math.sin(a)
            y=world.village.walk_height(x,z,p[1])
            candidates.append([x,y,z])
    q=next((q for q in candidates if dry_clear(q) and exits_overlap(q)),None)
    if q is None:return False
    npc.update(position=q,velocity=[0.,0.,0.],moving=False,trail=[],activity=None,
               motionReset=npc.get('motionReset',0)+1,navSafe=q[:],navBlocked=0.,navFailures=0)
    npc.pop('navPlan',None);npc.pop('navRetry',None)
    if npc.get('medicalState')=='returning':npc.update(medicalPath=None,medicalRetry=now)
    return True

def pedestrian_step(world,npc,goal,dt,now,pace,stop=0.,avoid_npcs=False):
    """Bounded detours for village pedestrians. A path is a proposal, never
    permission to ignore live collision, changed floors or moving vehicles."""
    p=npc['position']
    def clear(q,reference):
        if abs(q[1]-reference[1])>.301 or max(abs(q[0]),abs(q[2]))>148.5:
            return False
        if world.terrain.water(q[0],q[2])>q[1]+.05 or world.blocked(q):return False
        others=list(world.players.values())
        if avoid_npcs:others.extend(n for n in world.village.npcs if n is not npc and n['hp']>0)
        return not any(not r.get('vehicle') and abs(q[1]-r['position'][1])<1.1 and
                       math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.62 for r in others)
    def toward(destination,buffer=0.):
        dx,dz=destination[0]-p[0],destination[2]-p[2]
        distance=math.hypot(dx,dz)
        step=min(max(0.,distance-buffer),pace*dt,.12)
        if step<1e-5:return None
        x,z=p[0]+dx/distance*step,p[2]+dz/distance*step
        q=[x,world.village.walk_height(x,z,p[1]),z]
        mid=[(a+b)/2 for a,b in zip(p,q)]
        mid[1]=world.village.walk_height(mid[0],mid[2],p[1])
        open_navigation_doors(world,p,q,now)
        return q if clear(mid,p) and clear(q,p) else None
    def move(q):
        npc.update(position=q,yaw=math.atan2(p[0]-q[0],p[2]-q[2]),
                   velocity=[(q[i]-p[i])/dt for i in range(3)],moving=True,
                   navSafe=q[:],navBlocked=0.,navFailures=0)
        return True
    if dt<=0 or pace<=0:return False
    if world.blocked(p):
        if not recover_pedestrian(world,npc,now):npc['navBlocked']=npc.get('navBlocked',0.)+dt
        return False
    npc['navSafe']=p[:]
    if math.hypot(goal[0]-p[0],goal[2]-p[2])<=stop+.035 and abs(goal[1]-p[1])<.40:
        eye=[p[0],p[1]+1.2,p[2]];aim=[goal[0],goal[1]+1.2,goal[2]]
        delta=[a-b for a,b in zip(aim,eye)];length=math.sqrt(sum(v*v for v in delta))
        visible=stop<=.05 or length<=.05 or not any(prism_ray(eye,[v/length for v in delta],o,length)<length-.1 for o in world.solid_rows())
        if visible:
            npc.pop('navPlan',None);npc['navBlocked']=0.;return False
    plan=npc.get('navPlan')
    if plan and (math.hypot(goal[0]-plan['goal'][0],goal[2]-plan['goal'][2])>1.4 or abs(goal[1]-plan['goal'][1])>.4):
        npc.pop('navPlan',None);plan=None
    if plan is not None:
        route=plan['route']
        if not route.done:
            route.advance(36)
            return False
        if plan['path'] is None:
            plan['path']=list(route.path or ())
        path=plan['path']
        while path and math.hypot(path[0][0]-p[0],path[0][2]-p[2])<.055 and abs(path[0][1]-p[1])<.06:path.pop(0)
        if path:
            q=toward(path[0])
            if q is not None:
                plan['blocked']=0.;return move(q)
            plan['blocked']+=dt
            if plan['blocked']<.7:return False
        npc.pop('navPlan',None)
        npc['navRetry']=now+.8
        if not route.path or plan['blocked']>=.7:
            npc['navFailures']=npc.get('navFailures',0)+1
            npc['navBlocked']=max(2.,npc.get('navBlocked',0.))
    q=toward(goal,stop)
    if q is not None:return move(q)
    npc['navBlocked']=npc.get('navBlocked',0.)+dt
    # Multi-level local search uses real support transitions; no vertical
    # shortcut between stacked floor cells is ever added to the graph.
    if npc['navBlocked']>=.30 and now>=npc.get('navRetry',0.):
        npc['navPlan']={'goal':list(goal),'route':navigation_route(world,p,destination=goal,allow_doors=True,precision=.25,exact=True,stop=stop),
                        'path':None,'blocked':0.}
        npc['navRetry']=now+2.
    return False

class RepairCrew:
    def __init__(self,world):
        self.world=world;self.next_scan=world.clock()+1.;self.quiet={};self.retry={};self.worker_retry={};self.job=None;self.reason='idle'
    def damaged(self,building,now):
        self.quiet[building]=now+QUIET_SECONDS
        if self.job and self.job.get('building')==building:self.job['work']=0.
    def worker(self):
        return next((n for n in self.world.village.npcs if self.job and n['slot']==self.job['slot']),None)
    def cancel(self,now,retry=True):
        j=self.job
        if not j:return
        if retry and j.get('part'):self.worker_retry[(j['building'],j['slot'])]=now+18.
        n=self.worker()
        if n:n.update(activity=None,velocity=[0.,0.,0.],moving=False,visit_index=-1,visit_elapsed=0.,visit_wait=0.)
        self.job=None;self.next_scan=now+.5;self.reason='retry' if retry else 'idle'
    def return_home(self,n,now):
        j=self.job
        if n.get('driverCar'):
            self.cancel(now,False);return
        j.update(part=None,building=None,phase='return',search=navigation_route(self.world,n['position'],destination=n['home']),path=[],work=0.,blocked=0.,replans=0)
    def snapshot(self):
        j=self.job
        return {'phase':('planning' if j.get('search') else j['phase'] if j['phase']=='return' else 'walking' if j['path'] else 'repairing') if j else self.reason,
                'worker':j['slot'] if j else None,'building':j['building'] if j else None,'part':j['part'] if j else None,
                'pending':sum(len(r['damage']) for r in self.world.village.structure.rows.values())}
    def schedule(self,now):
        w=self.world;j=self.job
        if j:
            n=self.worker()
            if not n or n['hp']<=0 or n['life']!=j['life'] or n.get('target') or n.get('vehicleDownAt') is not None:
                self.cancel(now);return
            if j.get('part'):
                part=w.village.structure.parts.get(j['part'])
                if not part or part['stage']==0:self.return_home(n,now);return
            search=j.get('search')
            if search:
                search.advance()
                if search.done:
                    j['search']=None
                    if search.path is None:self.cancel(now);return
                    j['path']=search.path
            return
        if now<self.next_scan:return
        self.next_scan=now+1.
        if not w.players:self.reason='idle';return
        workers=[n for n in w.village.npcs if n['hp']>0 and not n.get('staffRole') and not n.get('eventRole') and not n.get('target') and n.get('vehicleDownAt') is None and not n.get('injured_legs')]
        if not workers:self.reason='no-worker';return
        choices=[]
        for row in w.village.structure.rows.values():
            if not row['damage'] or now<self.quiet.get(row['id'],0.):continue
            for part in w.village.structure.by_building[row['id']]:
                if not part['stage'] or now<self.retry.get(part['id'],0.):continue
                for n in workers:
                    if now<self.worker_retry.get((part['building'],n['slot']),0.):continue
                    d=horizontal_distance(n['position'],part)
                    if d<=MAX_DISTANCE-3.:choices.append((d+(2. if part.get('furniture') else 0.),part['id'],part,n))
        if not choices:self.reason='waiting' if any(r['damage'] for r in w.village.structure.rows.values()) else 'idle';return
        _,_,part,n=min(choices,key=lambda x:(x[0],x[1],x[3]['slot']))
        n.update(visit_index=-1,visit_elapsed=0.,visit_wait=0.,activity=None)
        self.job={'part':part['id'],'building':part['building'],'slot':n['slot'],'life':n['life'],'phase':'repair',
                  'search':navigation_route(w,n['position'],part=part),'path':[],'work':0.,'blocked':0.,'replans':0}
    def open_doors(self,p,q,now):
        open_navigation_doors(self.world,p,q,now)
    def step(self,n,now,dt):
        j=self.job;w=self.world
        if not j or n['slot']!=j['slot']:return False
        n.update(activity=None,velocity=[0.,0.,0.],moving=False,stance='walk',weapon=None)
        if j['search'] or now<n['stagger_until']:return True
        p=n['position']
        if j['path']:
            goal=j['path'][0];dx=goal[0]-p[0];dz=goal[2]-p[2];dist=math.hypot(dx,dz)
            if dist<.035 and abs(goal[1]-p[1])<.07:j['path'].pop(0);return True
            if dist<1e-6:self.cancel(now);return True
            amount=min(dist,dt*1.35);q=[p[0]+dx*amount/dist,0.,p[2]+dz*amount/dist]
            q[1]=w.village.walk_height(q[0],q[2],p[1])
            self.open_doors(p,q,now)
            if abs(q[1]-p[1])>.301 or w.blocked(q) or any(math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.58 for r in w.players.values() if not r.get('vehicle')):
                j['blocked']+=dt
                if j['blocked']>2.:
                    j['replans']=j.get('replans',0)+1;j['blocked']=0.
                    if j['replans']>=2:self.cancel(now,j['phase']!='return')
                    else:
                        part=w.village.structure.parts.get(j['part']) if j.get('part') else None
                        j.update(search=navigation_route(w,p,part=part,destination=None if part else n['home']),path=[])
                return True
            n.update(position=q,yaw=math.atan2(-dx,-dz),velocity=[(q[i]-p[i])/dt for i in range(3)],moving=True)
            j['blocked']=0.;return True
        if j['phase']=='return':
            self.cancel(now,False);return True
        part=w.village.structure.parts.get(j['part'])
        if not part or not part['stage']:self.return_home(n,now);return True
        if now<self.quiet.get(j['building'],0.):self.return_home(n,now);return True
        if horizontal_distance(p,part)>1.65 or w.blocked(p):self.cancel(now);return True
        b,s=part['bounds'];n['yaw']=math.atan2(p[0]-b[0]-s[0]/2,p[2]-b[2]-s[2]/2)
        n['activity']='repair';j['work']+=dt
        if j['work']<WORK_SECONDS:return True
        # The same safe-rebuild rule as manual repair, including vehicles.
        from free_world import block_bounds
        boxes=[block_bounds(b) for b in w.blocks.values()]
        boxes.extend(w.body_box(r['position']) for r in [*w.players.values(),*w.village.npcs] if r.get('hp',100)>0)
        if part['stage']>=4 and (any(prism_overlap(*box,part) for box in boxes) or w.traffic.build_blocked(*part['bounds'])):
            self.retry[part['id']]=now+15.;self.return_home(n,now);return True
        w.village.structure.repair(part);w.clear_impacts([part['id']]);w.revision+=1
        # Continue with nearby cells of the same building instead of walking
        # home and back for every fragment of a large crash opening.
        remaining=[q for q in w.village.structure.by_building[part['building']]
                   if q['stage'] and now>=self.retry.get(q['id'],0.) and horizontal_distance(p,q)<12.]
        if remaining:
            next_part=min(remaining,key=lambda q:(horizontal_distance(p,q),q['id']))
            j.update(part=next_part['id'],phase='repair',search=navigation_route(w,p,part=next_part),path=[],work=0.,blocked=0.,replans=0)
        else:self.return_home(n,now)
        return True
