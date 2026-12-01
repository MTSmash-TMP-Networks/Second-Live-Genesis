"""Bounded pedestrian maintenance jobs for the existing village residents."""
import heapq
import math
from village_structure import prism_overlap

QUIET_SECONDS=20.
WORK_SECONDS=3.
STEP=0.8

def horizontal_distance(p,part):
    b,s=part['bounds']
    return math.hypot(max(b[0]-p[0],0.,p[0]-b[0]-s[0]),max(b[2]-p[2],0.,p[2]-b[2]-s[2]))

class FootRoute:
    """Incremental local A*: never run an entire search in a frame/poll."""
    def __init__(self,world,start,part=None,destination=None):
        self.world=world;self.origin=start[:];self.part=part;self.destination=destination
        self.center=destination or [part['bounds'][0][i]+part['bounds'][1][i]/2 for i in range(3)]
        self.parts=[]
        for o in world.solid_rows():
            b,s=o['bounds']
            if all(b[i]-35<=self.center[i]<=b[i]+s[i]+35 for i in (0,2)):self.parts.append(o)
        self.cache={};self.prev={};self.cost={(0,0):0.};self.queue=[(self.heuristic(start),0.,(0,0))]
        self.done=False;self.path=None;self.expanded=0
    def point(self,n):
        x=self.origin[0]+n[0]*STEP;z=self.origin[2]+n[1]*STEP
        return [x,self.world.village.walk_height(x,z),z]
    def open(self,n):
        if n in self.cache:return self.cache[n]
        p=self.point(n);x,y,z=p
        ok=max(abs(x),abs(z))<148. and math.hypot(x-self.center[0],z-self.center[2])<36. and self.world.terrain.water(x,z)<=y+.04
        if ok:
            b,s=self.world.body_box(p)
            ok=not any(prism_overlap(b,s,o) for o in self.parts)
        self.cache[n]=ok;return ok
    def heuristic(self,p):
        return horizontal_distance(p,self.part) if self.part else math.hypot(p[0]-self.center[0],p[2]-self.center[2])
    def goal(self,p):
        if self.part:return .48<=self.heuristic(p)<=1.45
        return self.heuristic(p)<=.75
    def advance(self,budget=24):
        if self.done:return
        for _ in range(budget):
            if not self.queue or self.expanded>=1400:self.done=True;return
            _,cost,n=heapq.heappop(self.queue)
            if cost!=self.cost.get(n):continue
            self.expanded+=1;p=self.point(n)
            if self.goal(p):
                path=[n]
                while n in self.prev:n=self.prev[n];path.append(n)
                self.path=[self.point(q) for q in reversed(path[:-1])]
                self.done=True;return
            for dx,dz in ((1,0),(-1,0),(0,1),(0,-1),(1,1),(1,-1),(-1,1),(-1,-1)):
                q=(n[0]+dx,n[1]+dz)
                if not self.open(q):continue
                if dx and dz and not (self.open((n[0]+dx,n[1])) and self.open((n[0],n[1]+dz))):continue
                pos=self.point(q)
                if abs(pos[1]-p[1])>.22:continue
                new=cost+math.hypot(dx,dz)*STEP
                if new>=self.cost.get(q,math.inf):continue
                self.cost[q]=new;self.prev[q]=n
                heapq.heappush(self.queue,(new+self.heuristic(pos),new,q))

class RepairCrew:
    def __init__(self,world):
        self.world=world;self.next_scan=world.clock()+QUIET_SECONDS;self.quiet={};self.retry={};self.job=None
    def damaged(self,building,now):
        self.quiet[building]=now+QUIET_SECONDS
        if self.job and self.job.get('building')==building:self.job['work']=0.
    def worker(self):
        return next((n for n in self.world.village.npcs if self.job and n['slot']==self.job['slot']),None)
    def cancel(self,now,retry=True):
        j=self.job
        if not j:return
        if retry and j.get('part'):self.retry[j['part']]=now+15.
        n=self.worker()
        if n:n.update(activity=None,velocity=[0.,0.,0.],moving=False)
        self.job=None;self.next_scan=now+1.
    def return_home(self,n,now):
        j=self.job
        j.update(part=None,building=None,phase='return',search=FootRoute(self.world,n['position'],destination=n['home']),path=[],work=0.,blocked=0.)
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
        self.next_scan=now+2.
        if not w.players:return
        workers=[n for n in w.village.npcs if n['hp']>0 and not n.get('staffRole') and not n.get('driverCar') and not n.get('target') and n.get('vehicleDownAt') is None and not n.get('injured_legs')]
        if not workers:return
        choices=[]
        for row in w.village.structure.rows.values():
            if not row['damage'] or now<self.quiet.get(row['id'],0.):continue
            if not any(math.hypot(p['position'][0]-row['bounds'][0][0],p['position'][2]-row['bounds'][0][2])<60. for p in w.players.values()):continue
            for part in w.village.structure.by_building[row['id']]:
                if not part['stage'] or now<self.retry.get(part['id'],0.):continue
                n=min(workers,key=lambda n:horizontal_distance(n['position'],part))
                d=horizontal_distance(n['position'],part)
                if d<=28.:choices.append((d+(2. if part.get('furniture') else 0.),part['id'],part,n))
        if not choices:return
        _,_,part,n=min(choices,key=lambda x:(x[0],x[1]))
        self.job={'part':part['id'],'building':part['building'],'slot':n['slot'],'life':n['life'],'phase':'repair',
                  'search':FootRoute(w,n['position'],part=part),'path':[],'work':0.,'blocked':0.}
    def step(self,n,now,dt):
        j=self.job;w=self.world
        if not j or n['slot']!=j['slot']:return False
        n.update(activity=None,velocity=[0.,0.,0.],moving=False,stance='walk',weapon=None)
        if j['search'] or now<n['stagger_until']:return True
        p=n['position']
        if j['path']:
            goal=j['path'][0];dx=goal[0]-p[0];dz=goal[2]-p[2];dist=math.hypot(dx,dz)
            if dist<.035:j['path'].pop(0);return True
            amount=min(dist,dt*1.35);q=[p[0]+dx*amount/dist,0.,p[2]+dz*amount/dist]
            q[1]=w.village.walk_height(q[0],q[2])
            if abs(q[1]-p[1])>.22 or w.blocked(q) or any(math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.58 for r in w.players.values() if not r.get('vehicle')):
                j['blocked']+=dt
                if j['blocked']>3.:
                    if j['phase']=='return':self.cancel(now,False)
                    else:self.retry[j['part']]=now+15.;self.return_home(n,now)
                return True
            n.update(position=q,yaw=math.atan2(-dx,-dz),velocity=[(q[i]-p[i])/dt for i in range(3)],moving=True)
            j['blocked']=0.;return True
        if j['phase']=='return':
            self.cancel(now,False);return True
        part=w.village.structure.parts.get(j['part'])
        if not part or not part['stage']:self.return_home(n,now);return True
        if now<self.quiet.get(j['building'],0.):self.return_home(n,now);return True
        if horizontal_distance(p,part)>1.65:self.cancel(now);return True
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
            j.update(part=next_part['id'],phase='repair',search=FootRoute(w,p,part=next_part),path=[],work=0.,blocked=0.)
        else:self.return_home(n,now)
        return True
