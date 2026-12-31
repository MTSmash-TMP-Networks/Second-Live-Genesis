"""Visible repair transport and bounded, collision-aware pedestrian jobs."""
import heapq
import json
import math
import os
import time
import multiprocessing
import pickle
import weakref
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace, MethodType
from village_structure import prism_overlap, prism_ray, walker_overlap
import free_combat as combat

QUIET_SECONDS=8.
WORK_SECONDS=3.
REBUILD_SECONDS=28.
REBUILD_PHASES=('clear','foundation','frame','roof')
DIG_SECONDS=14.
DIG_DEPTH_CM=35
DIG_MAX_REACH=6.4
STEP=.4
BIN=4.
MAX_DISTANCE=62.

def horizontal_distance(p,part):
    b,s=part['bounds']
    if 'craterRadius' in part:
        return max(0.,math.hypot(p[0]-b[0],p[2]-b[2])-part['craterRadius'])
    return math.hypot(max(b[0]-p[0],0.,p[0]-b[0]-s[0]),max(b[2]-p[2],0.,p[2]-b[2]-s[2]))

def navigation_solids(world):
    """Include parked vehicles in foot detours, not only in live step rejection."""
    yield from world.solid_rows()
    yield from navigation_parked_solids(world)


def navigation_parked_solids(world):
    traffic=getattr(world,'traffic',None)
    if traffic:
        from free_traffic import car_bounds,footprint
        for car in traffic.cars.values():
            if not car.get('towed') and abs(car.get('speed',0.))<.2:
                yield {'bounds':car_bounds(car['position'],car['yaw'],car),'kind':'parked-vehicle',
                       'axes':[0,2,1],'poly':footprint(car['position'],car['yaw'],car)}
        for service in (traffic.service,getattr(world,'medical',None)):
            if service and service.station and not getattr(service,'manualCar',None) and abs(service.speed)<.2:
                yield {'bounds':service.bounds(),'kind':'parked-service','axes':[0,2,1],
                       'poly':footprint(service.position,service.yaw,service.collision_shape)}


def pedestrian_bounds(terrain,p):
    return (abs(p[0])<=148.5 and -148.5<=p[2] and
            (p[2]<=148.5 or p[2]<=getattr(terrain,'doc',{}).get('south',150.)-1.5))


class FootRoute:
    """Incremental local A*: never run an entire search in a frame/poll."""
    def __init__(self,world,start,part=None,destination=None,allow_doors=True,precision=STEP,exact=False,stop=0.,max_distance=MAX_DISTANCE,goal_only=False,people=()):
        self.south=getattr(world.terrain,'doc',{}).get('south',150.)
        self.world=world;self.origin=start[:];self.part=part;self.destination=destination
        self.people=people
        self.step=precision;self.exact=exact;self.stop=stop;self.endpoint=None
        self.max_distance=min(310.,max(MAX_DISTANCE,float(max_distance)))
        self.center=destination or [part['bounds'][0][i]+part['bounds'][1][i]/2 for i in range(3)]
        # Closed door leaves are traversable by a maintenance worker: the
        # walking step opens them through the ordinary authoritative door API.
        self.bins={};self.points={};self.levels={}
        self.live_index=None
        # A local search during a scheduled tick already has a spatial
        # index. Keep a route-local view of the parked vehicles and build
        # just the bins the search visits. Detached worker snapshots still
        # supply their own rows.
        if (goal_only or getattr(world,'_simulation_active',False)) and hasattr(world,'collision_solids'):
            self.live_index=world.collision_solids()
            self.live_parked=list(navigation_parked_solids(world))
            self.live_allow_doors=allow_doors
        for o in (() if self.live_index is not None else navigation_solids(world)):
            if allow_doors and o.get('doorLeaf'):continue
            b,s=o['bounds']
            if not all(b[i]-self.max_distance<=self.center[i]<=b[i]+s[i]+self.max_distance for i in (0,2)):continue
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
            if abs(pos[1]-previous[1])>.301 or self.world.terrain.water(x,z)>max(0.,pos[1]+.05) or not self.clear(pos):return False
            previous=pos
        return abs(previous[1]-q[1])<.035
    def nearby(self,p):
        ix,iz=math.floor(p[0]/BIN),math.floor(p[2]/BIN)
        key=(ix,iz)
        if self.live_index is None or key in self.bins:return self.bins.get(key,())
        # Apply the original 4m cell and .30m padding rules after the query.
        # Include both sides of any floating-point boundary in the broad phase.
        x,z=ix*BIN,iz*BIN
        margin=.30+1e-8
        rows=self.live_index.nearby(x-margin,z-margin,x+BIN+margin,z+BIN+margin)
        rows.extend(self.live_parked)
        out=[]
        for o in rows:
            if self.live_allow_doors and o.get('doorLeaf'):continue
            b,s=o['bounds']
            if not all(b[i]-self.max_distance<=self.center[i]<=b[i]+s[i]+self.max_distance for i in (0,2)):continue
            if (math.floor((b[0]-.30)/BIN)<=ix<=math.floor((b[0]+s[0]+.30)/BIN)
                    and math.floor((b[2]-.30)/BIN)<=iz<=math.floor((b[2]+s[2]+.30)/BIN)):
                out.append(o)
        self.bins[key]=out
        return out
    def clear(self,p):
        if self.people and any(abs(p[1]-y)<1.1 and math.hypot(p[0]-x,p[2]-z)<.62 for x,y,z in self.people):return False
        b,s=self.world.body_box(p)
        return not any(walker_overlap(b,s,o) for o in self.nearby(p))
    def open(self,n):
        if n in self.cache:return self.cache[n]
        p=self.point(n);x,y,z=p
        ok=abs(x)<148. and -148.<z<self.south-2. and math.hypot(x-self.center[0],z-self.center[2])<self.max_distance and self.world.terrain.water(x,z)<=max(0.,y+.04)
        if ok:
            ok=self.clear(p)
        self.cache[n]=ok;return ok
    def heuristic(self,p):
        return horizontal_distance(p,self.part) if self.part else math.hypot(p[0]-self.center[0],p[2]-self.center[2])
    def goal(self,p):
        if self.part:
            if self.part.get('ruinApproach'):
                # Stay close to the surveyed point outside the future wall.
                # A normal repair may stop 1.45 m away on the wrong side.
                return (self.heuristic(p)<=.6 and abs(p[1]-self.part['floorHeight'])<=.45
                        and self.clear(p))
            if 'rebuildFront' in self.part:
                front,side,entry=self.part['rebuildFront']
                # A destroyed door is not a suitable work position. Never
                # stand inside the building that is about to be restored.
                return (.72<=(p[0]-front)*side<=1.46 and abs(p[2]-entry)<=1.05
                        and abs(p[1]-self.part['floorHeight'])<=.45 and self.clear(p))
            distance=self.heuristic(p)
            if distance>1.45:return False
            if 'craterRadius' in self.part and abs(p[1]-self.world.terrain.height(p[0],p[2]))>.3:return False
            floor=self.part.get('floorHeight')
            if floor is not None and abs(p[1]-floor)>.45:return False
            b,s=self.part['bounds']
            # A floor can be rebuilt from a surviving landing/module floor.
            # Its own footprint is safe only when the new surface remains
            # below the worker's feet. Never work from the storey below.
            floor_surface=self.part.get('repairSurface') and distance<.48 and b[1]+s[1]<=p[1]+.025
            if distance<.48 and not floor_surface:return False
            # Don't work on furniture through a closed exterior wall. Walls
            # themselves can be approached from either side at ground level.
            if self.part.get('furniture') and not floor_surface:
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
                pos=self.point(q)
                rise=abs(pos[1]-p[1])
                new=cost+math.hypot(dx,dz)*self.step+.35*rise
                # Back edges and more expensive approaches to the same floor
                # cannot improve the path. Don't resample their entire segment.
                if new>=self.cost.get(q,math.inf) or rise>.301 or not self.open(q):continue
                if dx and dz and not (self.open(self.node(n[0]+dx,n[1],p[1])) and self.open(self.node(n[0],n[1]+dz,p[1]))):continue
                if not self.segment(p,pos):continue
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


# The route solver only reads these exact collision properties. The full
# native model authoring metadata, furnishing, damage marks and GLB profiles
# do not belong in a process-navigation request.
_NAV_SHAPE_FIELDS=frozenset((
    'id','bounds','pieces','poly','axes','kind','hp','doorLeaf',
    'constructionTile','cabinTile','cabinTread','stairAxis','stairBase',
    'stairLanding','nativeFloor','furniture','floorHeight','repairSurface',
))


def navigation_shape(row,remember=None):
    if remember is None:remember={}
    ident=id(row)
    if ident in remember:return remember[ident]
    out={k:value for k,value in row.items()
         if k in _NAV_SHAPE_FIELDS and k!='pieces'}
    remember[ident]=out
    if 'pieces' in row:
        out['pieces']=[navigation_shape(piece,remember) for piece in row['pieces']]
    return out


def station_aprons(village):
    # The apron is a solid slab. Without its matching walk height the
    # detached planner treats even the first footstep out of the van as
    # walking into a wall. Both snapshot formats need the same supports.
    return {name:getattr(village,name,None) for name in ('police_apron','fire_apron')}


def navigation_snapshot(world,start=None,options=None):
    # The FootRoute itself never explores beyond its (62..310m) configured
    # distance from the target. Preserve its exact route search radius while
    # excluding distant untouched geometry before building a process payload.
    # An extra 24m covers the 16m quantized-cache region and body width.
    v=world.village
    options=options or {}
    target=options.get('destination')
    if target is None and options.get('part') is not None:
        p,size=options['part']['bounds']
        target=[p[i]+size[i]/2 for i in range(3)]
    if target is None:target=start
    if target is None:target=(0.,0.,0.)
    max_distance=min(310.,max(MAX_DISTANCE,float(options.get('max_distance',MAX_DISTANCE))))
    cx=math.floor(target[0]/16)*16
    cz=math.floor(target[2]/16)*16
    extent=max_distance+24.
    def relevant(row):
        b,size=row['bounds']
        return b[0]-extent<=cx<=b[0]+size[0]+extent and b[2]-extent<=cz<=b[2]+size[2]+extent
    # A revision updated without building a scene packet remains distinct,
    # but must not synchronously rebuild every collision grid just to create
    # a pedestrian route. Visual-only hits preserve _scene_revision/epoch.
    revision=world.revision
    fresh=(getattr(world,'_scene_packet',None) is not None
           and getattr(world,'_scene_revision',None)==revision)
    topology=('epoch',world._scene_epoch) if fresh else ('revision',revision)
    earth=repr(tuple(sorted(getattr(world,'earth_edits',{}).items())))
    # Tree slots stay in the browser's static grid after a trunk falls.
    # A worker's walking obstacles must still track live trunks.
    key=(topology,getattr(v,'door_revision',0),getattr(v,'tree_revision',0),earth,
         getattr(world,'ground_blasts',{}).get('serial'),cx,cz,max_distance)
    cache=getattr(world,'_navigation_snapshot_cache',None)
    if not isinstance(cache,dict):
        cache={};world._navigation_snapshot_cache=cache
    if key not in cache:
        started=time.perf_counter()
        memo={}
        medical=getattr(world,'medical',None)
        hospital=None
        if medical and medical.station and getattr(medical,'interior',None) and relevant({'bounds':medical.station['bounds']}):
            supports=[navigation_shape(p,memo) for p in
                      (medical.interior_solids()+[p for p in medical.station['parts']
                          if p.get('nativeShell') and p.get('hp',100)>0]) if relevant(p)]
            hospital={'bounds':medical.station['bounds'],'supports':supports}
        building_rows={ident:{'id':row['id'],'bounds':row['bounds'],
                              'door':{'floor':row['door']['floor']},
                              'fit':{'nativeAccess':bool(row.get('fit',{}).get('nativeAccess'))}}
                       for ident,row in v.structure.rows.items() if relevant(row)}
        colliders={ident:[navigation_shape(p,memo) for p in parts if relevant(p)]
                   for ident,parts in v.structure.colliders.items() if ident in building_rows}
        static=pickle.dumps({
            'terrain':world.terrain.doc,'rows':building_rows,'colliders':colliders,
            'construction':[navigation_shape(p,memo) for p in v.construction_solids() if relevant(p)],
            'solids':[navigation_shape(p,memo) for p in world.solid_rows() if relevant(p)],
            'hospital':hospital,'aprons':station_aprons(v)
        },protocol=pickle.HIGHEST_PROTOCOL)
        cache[key]=static
        # Six bounded regions are enough for pedestrians/taxis/repairs; never
        # accumulate a full copy for every waypoint visited on the map.
        while len(cache)>6:cache.pop(next(iter(cache)))
        world._navigation_snapshot_ms=round((time.perf_counter()-started)*1000,1)
        world._navigation_snapshot_bytes=len(static)
        if (world._navigation_snapshot_ms>=75 and time.monotonic()-getattr(world,'_navigation_slow_log_at',-math.inf)>2.):
            world._navigation_slow_log_at=time.monotonic()
            print('SL-WORLD '+json.dumps({'transport':'simulation',
                'event':'slow-route-snapshot','ms':world._navigation_snapshot_ms,
                'bytes':len(static),'solids':len(memo),'regions':len(cache)},
                separators=(',',':')),flush=True)
    return cache[key],pickle.dumps(list(navigation_parked_solids(world)),
                                  protocol=pickle.HIGHEST_PROTOCOL)


class FootSnapshotPreparation:
    """Incrementally freeze advisory geometry while holding the world lock.

    Each batch contains detached bytes, never live references in a worker.
    If topology changes during preparation, do not cache the mixed revision.
    The live movement code still checks every step against current geometry.
    """
    def __init__(self,world,start,options):
        self.world=world;self.start=start[:];self.options=options
        self.done=False;self.value=None;self.chunks=[];self.header=None
        self.rows=None;self.key=None;self.started=time.monotonic();self.cpu=0.;self.peak=0.
        # A cancelled search must release its partially frozen geometry
        # immediately. The suspended generator must not own this job.
        self.iterator=type(self).prepare(weakref.proxy(self))

    def prepare(self):
        w=self.world;v=w.village;opts=self.options
        target=opts.get('destination')
        if target is None and opts.get('part') is not None:
            b,s=opts['part']['bounds'];target=[b[i]+s[i]/2 for i in range(3)]
        if target is None:target=self.start
        radius=min(310.,max(MAX_DISTANCE,float(opts.get('max_distance',MAX_DISTANCE))))
        cx,cz=math.floor(target[0]/16)*16,math.floor(target[2]/16)*16
        extent=radius+24.
        def relevant(row):
            b,s=row['bounds']
            return b[0]-extent<=cx<=b[0]+s[0]+extent and b[2]-extent<=cz<=b[2]+s[2]+extent
        def topology():
            # Match the legacy navigation cache: visual-only revision
            # updates must not force another geometry serialization.
            fresh=(getattr(w,'_scene_packet',None) is not None
                   and getattr(w,'_scene_revision',None)==w.revision)
            scene=('epoch',w._scene_epoch) if fresh else ('revision',w.revision)
            earth=tuple(sorted(getattr(w,'earth_edits',{}).items()))
            return (scene,getattr(v,'door_revision',0),getattr(v,'tree_revision',0),repr(earth),
                    getattr(w,'ground_blasts',{}).get('serial'))
        initial=topology()
        self.key=initial+(cx,cz,radius)
        cache=getattr(w,'_budgeted_foot_cache',None)
        if cache is None:cache={};w._budgeted_foot_cache=cache
        if self.key in cache:
            self.value=cache[self.key];return
        yield
        medical=getattr(w,'medical',None)
        hospital=None
        sources=[]
        zoned=medical is not None and hasattr(w,'hospital_collision_index') and hasattr(w,'exterior_solid_rows')
        hospital_epoch=getattr(w,'_hospital_collision_epoch',0)
        if zoned and getattr(w,'_hospital_nav_epoch',None)!=hospital_epoch:
            w._hospital_nav_epoch=hospital_epoch
            w._hospital_nav_chunks={}
            w._hospital_nav_supports=None
        if medical and medical.station and getattr(medical,'interior',None) and relevant({'bounds':medical.station['bounds']}):
            hospital={'bounds':medical.station['bounds'],'supports':[]}
            supports=getattr(w,'_hospital_nav_supports',None) if zoned else None
            if supports is None:
                supports=medical.interior_solids()+[p for p in medical.station['parts']
                          if p.get('nativeShell') and p.get('hp',100)>0]
                if zoned:w._hospital_nav_supports=supports
            sources.append(('hospital',None,supports))
            yield
        rows={ident:{'id':row['id'],'bounds':row['bounds'],'door':{'floor':row['door']['floor']},
                      'fit':{'nativeAccess':bool(row.get('fit',{}).get('nativeAccess'))}}
              for ident,row in v.structure.rows.items() if relevant(row)}
        sources.extend(('colliders',ident,list(parts)) for ident,parts in v.structure.colliders.items() if ident in rows)
        sources.append(('construction',None,list(v.construction_solids())))
        # Snapshot list membership in one step; never retain an iterator over
        # a live mutable dictionary across ticks.
        if zoned:
            zones=getattr(getattr(w,'_solid_index',None),'zones',None)
            current=getattr(w,'_solid_key',None)==(w.revision,v.door_revision)
            exterior=zones[0] if zones and current else list(w.exterior_solid_rows())
            sources.append(('solids',None,exterior))
            yield
            # A broad "nearby" query here sorted every hospital room before
            # the first yield. The index is already in source order. Reject
            # distant sites in O(1), then filter in the same bounded batches
            # as the other sources, retaining this exact index generation.
            hospital_rows=w.hospital_collision_index()
            box=hospital_rows.extent
            if box and cx+extent>=box[0] and cz+extent>=box[1] and cx-extent<=box[2] and cz-extent<=box[3]:
                sources.append(('hospital-solids',None,hospital_rows))
        else:sources.append(('solids',None,list(w.solid_rows())))
        self.header=pickle.dumps({'terrain':w.terrain.doc,'rows':rows,
            'colliders':{ident:[] for ident in rows},'construction':[],'solids':[],
            'hospital':hospital,'aprons':station_aprons(v)},protocol=pickle.HIGHEST_PROTOCOL)
        yield
        from itertools import islice
        for field,ident,parts in sources:
            iterator=iter(parts)
            while True:
                # A pickle per collider produced 44,400 tracked tuples and
                # byte strings per route. Preserve the same ordered rows
                # but freeze 32 at a time in a single non-yielding operation.
                # All references remain under the lock until serialized.
                batch=list(islice(iterator,32))
                if not batch:break
                selected=[part for part in batch if relevant(part)]
                if selected:
                    zone_cache=(w._hospital_nav_chunks if zoned and field in ('hospital','hospital-solids')
                                and getattr(w,'_hospital_collision_epoch',0)==hospital_epoch
                                and w._hospital_nav_epoch==hospital_epoch else None)
                    chunk_key=tuple(id(part) for part in selected) if zone_cache is not None else None
                    data=zone_cache.get(chunk_key) if zone_cache is not None else None
                    if data is None:
                        memo={}
                        data=pickle.dumps([navigation_shape(part,memo) for part in selected],protocol=pickle.HIGHEST_PROTOCOL)
                        if zone_cache is not None and len(zone_cache)<4096:zone_cache[chunk_key]=data
                    self.chunks.append(('solids' if field=='hospital-solids' else field,ident,data))
                yield
                # A concurrent route for the same unchanged region may
                # have finished first. Reuse its exact detached payload
                # instead of completing a duplicate preparation.
                if self.key in cache and topology()==initial:
                    self.value=cache[self.key];self.chunks.clear();return
        self.value=('foot-v2',self.header,tuple(self.chunks))
        if topology()==initial:
            cache[self.key]=self.value
            while len(cache)>3:cache.pop(next(iter(cache)))

    def advance(self,seconds=.005):
        if self.done:return
        # All active foot jobs share a single per-tick preparation budget.
        # The first queued job can finish; others get later ticks.
        w=self.world;tick=getattr(w,'_tick_count',None)
        if tick is not None:
            if getattr(w,'_foot_budget_tick',None)!=tick:
                w._foot_budget_tick=tick;w._foot_budget_used=0.
            seconds=min(seconds,max(0.,.005-w._foot_budget_used))
        if seconds<=0:return
        began=time.perf_counter();cpu=time.thread_time();deadline=began+seconds
        try:
            while time.perf_counter()<deadline:next(self.iterator)
        except StopIteration:
            self.done=True;self.iterator=None
        finally:
            elapsed=time.perf_counter()-began;self.cpu+=time.thread_time()-cpu
            self.peak=max(self.peak,elapsed)
            if tick is not None:w._foot_budget_used+=elapsed
        if self.done:
            print('SL-WORLD '+json.dumps({'transport':'simulation','event':'route-snapshot-prepared',
                'cpuMs':round(self.cpu*1000,1),'peakSliceMs':round(self.peak*1000,1),
                'elapsedMs':round((time.monotonic()-self.started)*1000,1),
                'chunks':len(self.chunks)},separators=(',',':')),flush=True)


def solve_foot_snapshot(snapshot,start,options):
    if isinstance(snapshot,tuple) and len(snapshot)==2:
        static,parked=snapshot
        if isinstance(static,tuple) and static[0]=='foot-v2':
            _,header,chunks=static
            snapshot=pickle.loads(header)
            for field,ident,chunk in chunks:
                rows=pickle.loads(chunk)
                if field=='colliders':snapshot[field][ident].extend(rows)
                elif field=='hospital':snapshot[field]['supports'].extend(rows)
                else:snapshot[field].extend(rows)
        else:snapshot=pickle.loads(static)
        snapshot['solids'].extend(pickle.loads(parked))
    from free_terrain import Terrain
    from village import Village
    terrain=Terrain(snapshot['terrain'])
    village=SimpleNamespace(terrain=terrain,structure=SimpleNamespace(
        rows=snapshot['rows'],colliders=snapshot['colliders']),**snapshot.get('aprons',{}))
    village.construction={'colliders':snapshot['construction']}
    hospital=snapshot.get('hospital')
    if hospital:
        from village_structure import construction_support
        support_bins={}
        for part in hospital['supports']:
            b,s=part['bounds']
            for ix in range(math.floor((b[0]-.008)/BIN),math.floor((b[0]+s[0]+.008)/BIN)+1):
                for iz in range(math.floor((b[2]-.008)/BIN),math.floor((b[2]+s[2]+.008)/BIN)+1):
                    support_bins.setdefault((ix,iz),[]).append(part)
        def hospital_support(x,z,reference):
            b,s=hospital['bounds']
            if not b[0]<=x<=b[0]+s[0] or not b[2]<=z<=b[2]+s[2]:return -math.inf
            return max((construction_support(p,x,z,reference) for p in support_bins.get((math.floor(x/BIN),math.floor(z/BIN)),())),default=-math.inf)
        village.medical=SimpleNamespace(interior_support=hospital_support)
    village.walk_height=MethodType(Village.walk_height,village)
    world=SimpleNamespace(terrain=terrain,village=village,
        solid_rows=lambda:iter(snapshot['solids']),
        body_box=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]))
    started=time.perf_counter()
    try:
        route=FootRoute(world,start,**options)
        while not route.done:route.advance(128)
        return {'path':route.path,'expanded':route.expanded,
                'pid':os.getpid(),'ms':round((time.perf_counter()-started)*1000,2)}
    finally:
        # The bound method otherwise holds the worker's entire terrain,
        # support bins and building colliders until cyclic collection.
        del village.walk_height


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

    def foot(self,world,start,options,prepared=None):
        def inputs():
            opts={**options}
            part=opts.get('part')
            if part is not None:
                opts['part']={k:deepcopy(part[k]) for k in
                              ('id','bounds','floorHeight','repairSurface','furniture','craterRadius','rebuildFront','ruinApproach')
                              if k in part}
            snapshot=(prepared,pickle.dumps(list(navigation_parked_solids(world)),protocol=pickle.HIGHEST_PROTOCOL)) if prepared is not None else navigation_snapshot(world,start,opts)
            return snapshot,start[:],opts
        return self.submit(solve_foot_snapshot,inputs)

    def market(self,village,building,entry):
        def inputs():
            memo={}
            b={'id':building['id'],'bounds':building['bounds'],
               'door':{'floor':building['door']['floor']}}
            parts=[{k:p[k] for k in ('id','bounds','type','staffTarget','hp','furniture')
                    if k in p} for p in village.structure.by_building[building['id']]
                   if p.get('furniture') and p['hp']>0]
            colliders=[navigation_shape(p,memo) for p in
                       village.structure.colliders[building['id']]]
            return b,list(entry),colliders,parts
        return self.submit(solve_market_snapshot,inputs)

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
        self.preparation=None

    def advance(self,budget=72):
        if self.done:return
        if self.local is None:
            # Pool saturation is not a failure. Leave the existing NPC path
            # pending until a worker is free; never build a complete route
            # synchronously inside the authoritative gameplay tick.
            if self.future is None:
                realtime=getattr(self.world,'_simulation_active',False)
                if realtime:
                    if self.pool.unavailable or self.pool.closed:
                        self.done=True;return
                    if self.preparation is None:
                        self.preparation=FootSnapshotPreparation(self.world,self.start,self.options)
                    self.preparation.advance()
                    if not self.preparation.done:return
                    self.future=self.pool.foot(self.world,self.start,self.options,prepared=self.preparation.value)
                    if self.future is not None:self.preparation=None
                else:self.future=self.pool.foot(self.world,self.start,self.options)
                if self.future is None:
                    if not self.pool.unavailable and not self.pool.closed:return
                    if realtime:self.done=True;return
                    self.pool.fallbacks+=1
                    self.local=FootRoute(self.world,self.start,**self.options)
            if self.local is None:
                if not self.future.done():return
                try:
                    result=self.future.result()
                    self.path=result['path'];self.expanded=result['expanded'];self.done=True
                    # A process path is still validated against live doors,
                    # floor levels and actors before movement is accepted.
                    return
                except Exception:
                    if getattr(self.world,'_simulation_active',False):
                        self.done=True;return
                    self.pool.fallbacks+=1
                    self.local=FootRoute(self.world,self.start,**self.options)
        self.local.advance(budget)
        self.done=self.local.done;self.path=self.local.path;self.expanded=self.local.expanded


def navigation_route(world,start,**options):
    pool=getattr(world,'navigation_workers',None)
    if pool and pool.count:
        if getattr(world,'_simulation_active',False):
            return DeferredFootRoute(pool,world,start,options,None)
        future=pool.foot(world,start,options)
        if future is not None:return DeferredFootRoute(pool,world,start,options,future)
        if not pool.unavailable and not pool.closed:
            return DeferredFootRoute(pool,world,start,options,None)
        pool.fallbacks+=1
    return FootRoute(world,start,**options)


def open_navigation_doors(world,p,q,now):
    village=world.village;structure=getattr(village,'structure',None)
    medical=getattr(world,'medical',None)
    if medical and getattr(medical,'interior',None):
        medical.open_interior_near(p)
    if structure is None:return
    before=village.door_revision
    for row in structure.rows.values():
        d=row['door'];b,s=d['bounds'];leaf=b[0]+s[0]/2
        # The real leaf can be recessed behind the facade. Open it only
        # when moving at its aperture, not when standing beside a wall.
        if ((abs(p[0]-leaf)<=1.15 or abs(q[0]-leaf)<=1.15) and
            min(abs(p[2]-d['z']),abs(q[2]-d['z']))<=d['width']/2+.25 and
            abs(p[1]-d['floor'])<=.40):
            village.set_door(row,True,now,world.players,world.solid_rows,world.body_box)
        if not row.get('roomDoors'):continue
        b,s=row['bounds']
        if not (b[0]<=p[0]<=b[0]+s[0] and b[2]<=p[2]<=b[2]+s[2]):continue
        for key,part in row['roomDoors'].items():
            if part['open']:continue
            b,s=part['bounds']
            axis=0 if s[0]<s[2] else 2
            across=2-axis;plane=b[axis]+s[axis]/2
            if (abs(p[1]-b[1])<=.4 and b[across]+.15<=p[across]<=b[across]+s[across]-.15 and
                    abs(q[axis]-plane)<abs(p[axis]-plane)<=1.):
                village.set_room_door(key,True,now,world.players,world.solid_rows,world.body_box,automatic=True)
    # Maintenance routes may run before the usual village tick.
    if village.door_revision!=before:
        publish=getattr(world,'publish_village_door_revision',None)
        if publish:publish()
        else:world.revision+=1

def recover_pedestrian(world,npc,now,*,known_blocked=False):
    """Repair actual penetrations, not ordinary pauses or shopping activity.
    Prefer the last valid position; search a small same-level neighbourhood
    only if the saved position is gone or has become obstructed."""
    p=npc['position']
    def dry_clear(q):
        return (abs(q[1]-p[1])<=.301 and pedestrian_bounds(world.terrain,q) and
                world.terrain.water(q[0],q[2])<=max(0.,q[1]+.05) and not world.blocked(q) and
                not any(not r.get('vehicle') and abs(q[1]-r['position'][1])<1.1 and
                        math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.62 for r in world.players.values()) and
                not any(n is not npc and n.get('hp',0)>0 and not n.get('medicalInCar') and
                        abs(q[1]-n['position'][1])<1.1 and math.hypot(q[0]-n['position'][0],q[2]-n['position'][2])<.55
                        for n in world.village.npcs))
    if not known_blocked and not world.blocked(p):
        npc['navSafe']=p[:]
        npc.pop('_recoverySearch',None);npc.pop('_recoveryCursor',None)
        return False
    realtime=getattr(world,'_simulation_active',False)
    # A car occupying a pedestrian's position is not a broken building
    # floor. The traffic solver already owns this recovery. Running the
    # generic wall-recovery search as well is particularly expensive in
    # traffic queues (112 height queries per NPC before testing a site).
    traffic=getattr(world,'traffic',None)
    if realtime and traffic is not None and traffic.walk_blocked(p):
        npc.pop('_recoverySearch',None);npc.pop('_recoveryCursor',None)
        return False
    if now<npc.get('recoverAt',-math.inf):return False
    npc['recoverAt']=now+(.15 if realtime else .5)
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
    # Evaluate height lazily, not 112 times before checking the saved safe
    # pose. A genuinely embedded NPC continues a bounded search on later
    # ticks. Keep the precise collision/path validation for every candidate.
    radii=(.18,.32,.50,.70,.90,1.15,1.4)
    safe=npc.get('navSafe')
    if safe and math.dist(safe,p)>1.25:safe=None
    key=(tuple(p),tuple(safe) if safe else None)
    if npc.get('_recoverySearch')!=key:
        npc['_recoverySearch']=key;npc['_recoveryCursor']=0
    start=npc.get('_recoveryCursor',0) if realtime else 0
    total=16*len(radii)+int(safe is not None)
    stop=min(total,start+6) if realtime else total
    q=None
    for index in range(start,stop):
        if safe is not None and index==0:
            probe=safe[:]
        else:
            offset=index-int(safe is not None)
            radius=radii[offset//16];a=(offset%16)*math.pi/8
            x=p[0]+radius*math.cos(a);z=p[2]+radius*math.sin(a)
            probe=[x,world.village.walk_height(x,z,p[1]),z]
        if dry_clear(probe) and exits_overlap(probe):
            q=probe;break
    if q is None:
        npc['_recoveryCursor']=stop if stop<total else 0
        return False
    npc.pop('_recoverySearch',None);npc.pop('_recoveryCursor',None)
    npc.update(position=q,velocity=[0.,0.,0.],moving=False,trail=[],activity=None,
               motionReset=npc.get('motionReset',0)+1,navSafe=q[:],navBlocked=0.,navFailures=0)
    npc.pop('navPlan',None);npc.pop('navRetry',None)
    if npc.get('medicalState')=='returning':npc.update(medicalPath=None,medicalRetry=now)
    return True

def crew_detours(world,npc,*,boarding=False):
    # Freeze nearby bystanders only for this route, outside the long-lived
    # terrain/structure cache. Live collision checks still decide every step.
    p=npc['position']
    return [tuple(n['position']) for n in (*world.players.values(),*world.village.npcs)
            if n is not npc and (boarding or not n.get('maintenanceRole')) and n.get('hp',100)>0 and not n.get('vehicle') and not n.get('medicalInCar')
            and .62<=math.hypot(n['position'][0]-p[0],n['position'][2]-p[2])<25.]

# A full ring for a trapped pedestrian, a narrower fan while following a route.
_ESCAPE_TURNS=tuple(i*math.pi/4 for i in range(8))
_DETOUR_TURNS=tuple(i*math.pi/12 for i in range(-6,7) if i)


def _fire_exit_distance(ux,uz,circles):
    """First clear point along a heading through up to six overlapping fires.

    Merely maximizing distance to the nearest flame traps pedestrians between
    two burning rows. Merge the hot intervals starting at the pedestrian.
    """
    spans=[]
    for x,z,r in circles:
        width2=(r+.24)**2-(ux*z-uz*x)**2
        if width2<=0:continue
        along=ux*x+uz*z
        half=math.sqrt(width2)
        if along+half>0:spans.append((along-half,along+half))
    end=0.
    for enter,leave in sorted(spans):
        if enter>end:break
        end=max(end,leave)
    return end


def fire_step(world,npc,now,dt,goal=None,pace=3.5,*,fixed=False):
    """Local steering only. None leaves the ordinary route in charge.
    With no goal, evacuate even a stationary pedestrian in the flames."""
    fires=combat.active_fires(world,now)
    if not fires or dt<=0 or npc['hp']<=0 or npc.get('medicalInCar'):return None
    p=npc['position']
    if goal is None:
        if (npc.get('medicalState') in ('onboard','treating')
                or npc.get('vehicleDownAt') is not None or now<npc.get('stagger_until',0.)):return None
        dx=dz=reach=0.
    else:
        dx,dz=goal[0]-p[0],goal[2]-p[2]
        distance=math.hypot(dx,dz)
        if distance<.001:return None
        dx/=distance;dz/=distance;reach=min(1.35,distance)
    # Test the nearest point of the intended step plus a short lookahead.
    # Use the same height and wall rules as the authoritative contact test.
    near=[]
    for f in fires:
        x,z=f.x-p[0],f.z-p[2]
        if x*x+z*z>(f.radius+reach+.32)**2 or not combat.fire_reaches(f,p):continue
        ahead=max(0.,min(reach,x*dx+z*dz))
        if goal is None:
            if x*x+z*z>(f.radius+.12)**2:continue
        elif not ahead or (x-dx*ahead)**2+(z-dz*ahead)**2>(f.radius+.32)**2:continue
        if combat.fire_exposed(world,f,p):near.append(f)
    if not near:return None
    if goal is None and world.blocked(p):return None  # Let wall and vehicle recovery take priority.
    npc.update(velocity=[0.,0.,0.],moving=False,stance='walk',activity=None,dialogue=None)
    # Stairs and narrow hospital exits have measured, ordered waypoints.
    # Wait on the safe side instead of cutting across their support.
    if fixed:return False
    if goal is None:
        continuing=now-npc.get('fireEvadingAt',-math.inf)<.3
        npc.update(socialUntil=0.,socialPartner=None,fireEvadingAt=now)
        if npc.get('staffRole'):npc['vehicleEvadeReturn']=True
        npc.pop('navPlan',None)
        closest=min(near,key=lambda f:math.hypot(f.x-p[0],f.z-p[2])-f.radius)
        dx,dz=p[0]-closest.x,p[2]-closest.z
        if abs(dx)+abs(dz)<.001:dx,dz=-math.sin(npc['yaw']),-math.cos(npc['yaw'])
    elif any(math.hypot(goal[0]-f.x,goal[2]-f.z)<f.radius+.32 for f in near):
        return False
    if now<npc.get('fireRetry',0.):return False
    # Score directions with circle arithmetic first. Limit expensive live
    # floor/obstacle probes, never queue a full path search for a brief fire.
    circles=[(f.x-p[0],f.z-p[2],f.radius)
             for f in fires if combat.fire_reaches(f,p)]
    heading=math.atan2(dz,dx)
    choices=[]
    for offset in (_ESCAPE_TURNS if goal is None else _DETOUR_TURNS):
        ux,uz=math.cos(heading+offset),math.sin(heading+offset)
        if goal is None:
            # Prefer the last viable heading when two exits are nearly tied.
            alignment=-ux*math.sin(npc['yaw'])-uz*math.cos(npc['yaw']) if continuing else 0.
            choices.append((.32*alignment-_fire_exit_distance(ux,uz,circles),ux,uz))
            continue
        for x,z,r in circles:
            t=max(0.,min(reach,ux*x+uz*z))
            if math.hypot(x-ux*t,z-uz*t)<min(math.hypot(x,z),r+.25)-1e-5:break
        else:choices.append((-abs(offset),ux,uz))
    step=min(.18,dt*pace)
    def clear(q):
        if (abs(q[1]-p[1])>.301 or not pedestrian_bounds(world.terrain,q) or
                world.terrain.water(q[0],q[2])>max(0.,q[1]+.05) or world.blocked(q)):return False
        for actor in (*world.players.values(),*world.village.npcs):
            if actor is npc or actor.get('vehicle') or actor.get('medicalInCar') or actor.get('hp',100)<=0:continue
            a=actor['position']
            if (abs(a[1]-q[1])<1.1 and math.hypot(a[0]-q[0],a[2]-q[2])<
                    min(.60,math.hypot(a[0]-p[0],a[2]-p[2]))):return False
        return True
    for _,ux,uz in sorted(choices,reverse=True)[:5]:
        for t in (step*.5,step):
            x,z=p[0]+t*ux,p[2]+t*uz
            q=[x,world.village.walk_height(x,z,p[1]),z]
            if not clear(q):break
        else:
            npc.update(position=q,yaw=math.atan2(-ux,-uz),moving=True,navSafe=q[:],
                       velocity=[(q[i]-p[i])/dt for i in range(3)],navBlocked=0.,navFailures=0)
            if goal is None:npc.update(stance='sprint',activity='evade')
            if npc.get('driverCar'):npc.update(roamYaw=npc['yaw'],roamTurnAt=now+4.)
            return True
    npc['fireRetry']=now+.2
    return False

_WALK_STEP_LIMIT=.12
_WALK_CLEARANCE=.62

def _walking_obstacles(world,npc,avoid_npcs):
    """Conservative neighbours for this one step, including every detour."""
    x,_,z=npc['position']
    reach=_WALK_CLEARANCE+_WALK_STEP_LIMIT+1e-6
    obstacles=[]
    for player in world.players.values():
        if player is npc or player.get('vehicle'):continue
        a=player['position']
        if abs(a[0]-x)<=reach and abs(a[2]-z)<=reach:obstacles.append(a)
    if avoid_npcs:
        for other in world.village.npcs:
            if other is npc or other['hp']<=0 or other.get('vehicle'):continue
            a=other['position']
            if abs(a[0]-x)<=reach and abs(a[2]-z)<=reach:obstacles.append(a)
    return obstacles

def pedestrian_step(world,npc,goal,dt,now,pace,stop=0.,avoid_npcs=False,*,boarding=False,search_budget=36):
    """Bounded detours for village pedestrians. A path is a proposal, never
    permission to ignore live collision, changed floors or moving vehicles."""
    p=npc['position']
    obstacles=None
    def clear(q,reference):
        nonlocal obstacles
        if abs(q[1]-reference[1])>.301 or not pedestrian_bounds(world.terrain,q):
            return False
        if world.terrain.water(q[0],q[2])>max(0.,q[1]+.05) or world.blocked(q):return False
        # All probes start from p. Rebuild on the next step so even an NPC
        # that moved earlier in the same tick is seen at its current position.
        if obstacles is None:obstacles=_walking_obstacles(world,npc,avoid_npcs)
        for a in obstacles:
            if abs(q[1]-a[1])<1.1 and math.hypot(q[0]-a[0],q[2]-a[2])<_WALK_CLEARANCE:return False
        return True
    def toward(destination,buffer=0.):
        dx,dz=destination[0]-p[0],destination[2]-p[2]
        distance=math.hypot(dx,dz)
        step=min(max(0.,distance-buffer),pace*dt,_WALK_STEP_LIMIT)
        if step<1e-5:return None
        x,z=p[0]+dx/distance*step,p[2]+dz/distance*step
        q=[x,world.village.walk_height(x,z,p[1]),z]
        mx,mz=(p[0]+x)/2,(p[2]+z)/2
        mid=[mx,world.village.walk_height(mx,mz,p[1]),mz]
        open_navigation_doors(world,p,q,now)
        return q if clear(mid,p) and clear(q,p) else None
    def crowd_bypass():
        if search_budget==36 or not avoid_npcs or world.village.sheltered(p):
            return None
        dx,dz=goal[0]-p[0],goal[2]-p[2]
        length=math.hypot(dx,dz)
        if length<.30:return None
        ux,uz=dx/length,dz/length
        if not any(n is not npc and n.get('hp',0)>0 and abs(n['position'][1]-p[1])<.5
                   and math.hypot(n['position'][0]-p[0],n['position'][2]-p[2])<1.10
                   for n in world.village.npcs):
            return None
        for sign in (1.,-1.):
            x,z=p[0]+.55*ux+.8*sign*uz,p[2]+.55*uz-.8*sign*ux
            q=toward((x,p[1],z))
            if q is not None:return q
        return None
    def move(q):
        npc.update(position=q,yaw=math.atan2(p[0]-q[0],p[2]-q[2]),
                   velocity=[(q[i]-p[i])/dt for i in range(3)],moving=True,
                   navSafe=q[:],navBlocked=0.,navFailures=0)
        return True
    if dt<=0 or pace<=0:return False
    if world.blocked(p):
        if not recover_pedestrian(world,npc,now,known_blocked=True):npc['navBlocked']=npc.get('navBlocked',0.)+dt
        return False
    npc['navSafe']=p[:]
    if math.hypot(goal[0]-p[0],goal[2]-p[2])<=stop+.035 and abs(goal[1]-p[1])<.40:
        eye=[p[0],p[1]+1.2,p[2]];aim=[goal[0],goal[1]+1.2,goal[2]]
        delta=[a-b for a,b in zip(aim,eye)];length=math.sqrt(sum(v*v for v in delta))
        visible=stop<=.05 or length<=.05
        if not visible:
            solids=world.collision_solids() if hasattr(world,'collision_solids') else world.solid_rows()
            candidates=(solids.nearby(min(eye[0],aim[0])-.001,min(eye[2],aim[2])-.001,
                                      max(eye[0],aim[0])+.001,max(eye[2],aim[2])+.001)
                        if hasattr(solids,'nearby') else solids)
            ray=[v/length for v in delta]
            visible=not any(prism_ray(eye,ray,o,length)<length-.1 for o in candidates)
        if visible:
            npc.pop('navPlan',None);npc['navBlocked']=0.;return False
    plan=npc.get('navPlan')
    if plan and (math.hypot(goal[0]-plan['goal'][0],goal[2]-plan['goal'][2])>1.4 or abs(goal[1]-plan['goal'][1])>.4):
        npc.pop('navPlan',None);plan=None
    if plan is not None:
        route=plan['route']
        if not route.done:
            # A scheduled civilian's temporary obstruction may have walked
            # away while its bounded search was waiting for a turn.
            if search_budget!=36:
                steer=fire_step(world,npc,now,dt,goal,pace)
                if steer is not None:return steer
                q=toward(goal,stop) or crowd_bypass()
                if q is not None:
                    npc.pop('navPlan',None)
                    return move(q)
            if search_budget:
                route.advance(search_budget)
            return False
        if plan['path'] is None:
            plan['path']=list(route.path or ())
        path=plan['path']
        while path and math.hypot(path[0][0]-p[0],path[0][2]-p[2])<.055 and abs(path[0][1]-p[1])<.06:path.pop(0)
        if path:
            steer=fire_step(world,npc,now,dt,path[0],pace)
            if steer is not None:return steer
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
    steer=fire_step(world,npc,now,dt,goal,pace)
    if steer is not None:return steer
    q=toward(goal,stop) or crowd_bypass()
    if q is not None:return move(q)
    npc['navBlocked']=npc.get('navBlocked',0.)+dt
    # Multi-level local search uses real support transitions; no vertical
    # shortcut between stacked floor cells is ever added to the graph.
    if search_budget and npc['navBlocked']>=.30 and now>=npc.get('navRetry',0.):
        npc['navPlan']={'goal':list(goal),'route':navigation_route(world,p,destination=goal,allow_doors=True,precision=.25,exact=True,stop=stop,
                                                   people=crew_detours(world,npc,boarding=boarding) if npc.get('maintenanceRole') or boarding or (avoid_npcs and search_budget!=36) else (),
                                                   max_distance=max(MAX_DISTANCE,math.hypot(goal[0]-p[0],goal[2]-p[2])+3.)),
                        'path':None,'blocked':0.}
        npc['navRetry']=now+2.
    return False

def solve_recovery_grid(payload,start,goals):
    # The worker receives a detached, immutable collision snapshot, never the
    # authoritative world. The live car still validates each movement step.
    started=time.perf_counter()
    grid=pickle.loads(payload)
    search=grid.plan(start,goals)
    while not search.done:search.advance(256)
    return {'path':search.path,'expanded':search.expanded,
            'pid':os.getpid(),'ms':round((time.perf_counter()-started)*1000,2)}


class DeferredRecoverySearch:
    def __init__(self,future,grid,start,goals):
        self.future=future;self.grid=grid;self.start=start[:];self.goals=list(goals)
        self.done=False;self.path=None;self.local=None

    def advance(self,budget=80,*,time_budget=None):
        if self.done:return
        if self.local is None:
            if not self.future.done():return
            try:
                result=self.future.result()
                self.path=result['path'];self.done=True
                return
            except Exception:
                # A failed worker cannot stall the service indefinitely.
                self.local=self.grid.plan(self.start,self.goals)
        self.local.advance(budget,time_budget=time_budget)
        self.done=self.local.done;self.path=self.local.path


def solve_repair_plan(terrain_bytes,chunks,dimensions,start,destination,candidates):
    """Build the grid AND search in a process, not in the world tick."""
    from free_terrain import Terrain
    from vehicle_service import RecoveryGrid,yaw_to
    started=time.perf_counter()
    terrain=Terrain(pickle.loads(terrain_bytes))
    parts=(part for chunk in chunks for part in pickle.loads(chunk))
    width,height,length=dimensions
    grid=RecoveryGrid(SimpleNamespace(terrain=terrain),parts,width,length,height)
    goals=[]
    for node in candidates:
        if not grid.open(node):continue
        point=grid.point(node)
        if not grid.clear(point,yaw_to(point,destination)):continue
        goals.append(node)
        if len(goals)>=18:break
    search=grid.plan(start,goals)
    while not search.done:search.advance(256)
    return {'path':search.path,'expanded':search.expanded,
            'pid':os.getpid(),'ms':round((time.perf_counter()-started)*1000,2)}


class DeferredRepairPlan:
    """Budget live goal checks and snapshot preparation; never solve inline.

    Geometry is detached in small batches under the authoritative lock.
    An edited scene can invalidate an advisory route, but the normal live
    movement and disembark checks remain authoritative.
    """
    def __init__(self,transport,pool,dest,dimensions,returning):
        from vehicle_service import CELL,last_service_row
        self.transport=transport;self.pool=pool;self.dest=dest[:]
        self.start=transport.car['position'][:];self.dimensions=dimensions
        self.done=False;self.path=None;self.future=None;self.error=None
        self.stage='goals';self.chunks=[];self.rows=None;self.terrain_bytes=None
        i,j=round(dest[0]/CELL),round(dest[2]/CELL);r=0 if returning else 6
        nodes=[(i+a,j+b) for a in range(-r,r+1) for b in range(-r,r+1)]
        nodes.sort(key=lambda n:math.hypot(n[0]*CELL-dest[0],n[1]*CELL-dest[2]))
        last_z=last_service_row(getattr(transport.world,'terrain',None))
        self.nodes=iter(n for n in nodes if abs(n[0])<=48 and -48<=n[1]<=last_z
                        and (math.hypot(n[0]*CELL-dest[0],n[1]*CELL-dest[2])<=3.1 if returning else
                             4.<=math.hypot(n[0]*CELL-dest[0],n[1]*CELL-dest[2])<=18.
                             and n not in transport.parking_reject))
        self.candidates=[];self.returning=returning

    def advance(self,budget=80,*,time_budget=None):
        from itertools import islice
        from vehicle_service import CELL,yaw_to
        if self.done:return
        deadline=time.perf_counter()+(time_budget if time_budget is not None else .006)
        t=self.transport;w=t.world;c=t.car
        while time.perf_counter()<deadline:
            if self.stage=='goals':
                node=next(self.nodes,None)
                if node is None:
                    if not self.candidates:self.done=True;return
                    self.stage='snapshot';continue
                x,z=node[0]*CELL,node[1]*CELL
                q=[x,w.terrain.height(x,z)+.085,z];yaw=yaw_to(q,self.dest)
                if not self.returning and not t.parking_clear(q,self.dest):continue
                if w.traffic.occupied(w,c,q,yaw,w.traffic.static(w),walkers=False):continue
                if not self.returning and len(t.exits(q,yaw))<2:continue
                self.candidates.append(node)
            elif self.stage=='snapshot':
                if self.rows is None:
                    self.terrain_bytes=pickle.dumps(w.terrain.doc,protocol=pickle.HIGHEST_PROTOCOL)
                    self.rows=iter(t.obstacles())
                    return
                batch=list(islice(self.rows,64))
                if batch:
                    memo={}
                    self.chunks.append(pickle.dumps([navigation_shape(row,memo) for row in batch],
                                                   protocol=pickle.HIGHEST_PROTOCOL))
                else:self.rows=None;self.stage='submit'
            elif self.stage=='submit':
                if self.pool.unavailable or self.pool.closed:
                    self.error='pool unavailable';self.done=True;return
                self.future=self.pool.submit(solve_repair_plan,lambda:(
                    self.terrain_bytes,tuple(self.chunks),self.dimensions,self.start,self.dest,self.candidates))
                if self.future is None:return
                self.stage='worker';return
            elif self.stage=='worker':
                if not self.future.done():return
                try:self.path=self.future.result()['path']
                except Exception as exc:self.error=type(exc).__name__
                self.done=True;return


class LocalRepairPlan:
    """The identical local planner, resumed across ticks if workers are off.

    Goal ordering, terrain checks, actual chassis checks and exits retain
    their existing conditions. Only the time of examining a candidate
    changes; the vehicle still checks live obstacles during movement.
    """
    def __init__(self,transport,grid,dest,returning):
        from vehicle_service import CELL
        self.transport=transport;self.grid=grid;self.dest=dest[:]
        self.start=transport.car['position'][:];self.returning=returning
        self.done=False;self.path=None;self.local=None;self.goals=[]
        self.stage='goals'
        i,j=round(dest[0]/CELL),round(dest[2]/CELL);r=0 if returning else 6
        nodes=[(i+a,j+b) for a in range(-r,r+1) for b in range(-r,r+1)]
        nodes.sort(key=lambda n:math.hypot(n[0]*CELL-dest[0],n[1]*CELL-dest[2]))
        self.nodes=iter(nodes)

    def advance(self,budget=80,*,time_budget=None):
        from vehicle_service import yaw_to
        if self.done:return
        deadline=time.perf_counter()+(time_budget if time_budget is not None else .006)
        t=self.transport;w=t.world;c=t.car;grid=self.grid;dest=self.dest
        if self.stage=='goals':
            for _ in range(budget):
                if time.perf_counter()>=deadline:return
                node=next(self.nodes,None)
                if node is None or len(self.goals)>=18:
                    self.stage='start';return
                if not grid.open(node):continue
                q=grid.point(node);distance=math.hypot(q[0]-dest[0],q[2]-dest[2])
                if self.returning:
                    if distance>3.1:continue
                elif not 4.<=distance<=18. or node in t.parking_reject:continue
                elif not t.parking_clear(q,dest):continue
                yaw=yaw_to(q,dest)
                if not grid.clear(q,yaw) or w.traffic.occupied(w,c,q,yaw,w.traffic.static(w),walkers=False):continue
                if not self.returning and len(t.exits(q,yaw))<2:continue
                self.goals.append(node)
            return
        if self.stage=='start':
            self.local=grid.plan(self.start,self.goals)
            self.stage='search'
            self.done=self.local.done;self.path=self.local.path
            return
        self.local.advance(budget,time_budget=time_budget)
        self.done=self.local.done;self.path=self.local.path



class RepairTransport:
    """One service truck; crew identities exist either in its seats or on foot.

    Driving uses the recovery service's bounded search and the normal measured
    car collision/suspension. The existing RepairCrew remains responsible for
    walking, floor access and safe, persistent restoration at the actual target.
    """
    def __init__(self,crew):
        self.crew=crew;self.world=crew.world;self.car=None;self.home=None
        self.phase='idle';self.target=None;self.search=None;self.path=[]
        self.last=self.world.clock();self.retry=0.;self.blocked=0.;self.plan_at=0.
        self.members=[];self.follow=[];self.returning=False;self.parking_reject=set();self.scan_at=0.
        self.track=[];self.backing=False
        self.seek_dig=False;self.dig_time=0.;self.dig_wait=0.;self.parking_gear=0

    def obstacles(self,static=None):
        from free_traffic import car_bounds
        w=self.world
        if static is None:
            current=getattr(w,'_solid_key',None)==(w.revision,w.village.door_revision)
            static=w._solid_index if current and getattr(w,'_solid_index',None) is not None else w.solid_rows()
        parts=list(static)
        parts.extend({'bounds':car_bounds(c['position'],c['yaw'],c)} for c in w.traffic.cars.values()
                     if c is not self.car and not c.get('towed') and
                     (not c.get('npc') or c.get('parked') or c['hp']<=0 or abs(c.get('speed',0.))<.2))
        if self.car and self.phase in ('planning','returning'):
            # A stationary pedestrian may be watching the works. Detour
            # rather than retrying the same blocked segment indefinitely.
            parts.extend({'bounds':w.body_box(p['position'])} for p in (*w.players.values(),*w.village.npcs)
                         if p.get('hp',100)>0 and not p.get('vehicle') and not p.get('medicalInCar')
                         and not p.get('moving'))
        for service in (w.traffic.service,getattr(w,'medical',None)):
            if service and service.station:parts.append({'bounds':service.bounds()})
        return parts

    def install(self,now):
        from game_accounts import DEFAULT_AVATAR
        from free_traffic import vehicle_dimensions
        from vehicle_handling import reset_motion
        from vehicle_service import RecoveryGrid, CELL, MARGIN
        w=self.world;traffic=w.traffic
        if not traffic.routes:return False
        avatars=[{**DEFAULT_AVATAR,'model':model,'top':2,'topColor':4,'trousers':1,'trousersColor':3}
                 for model in (3,5)]
        c={'id':'car-12','kind':'road-truck','assetModel':'road-truck','color':'#e87a1d',
           'collisionShape':{'size':[2.2,2.85,5.6],'base':.12,
                             'wheelPoints':[[-.9,-1.59],[.9,-1.59],[-.9,1.43],[.9,1.43]]},
           'maintenanceService':True,'maintenancePhase':'idle','maintenanceCrew':[-620,-621],
           'position':[0.,.085,0.],'yaw':math.pi/2,'speed':0.,'steer':0.,'brake':True,'indicator':0,
           'route':0,'d':0.,'cruise':5.5,'owner':None,'ownerLife':None,'npc':True,'avatar':avatars[0],
           'serviceAvatar':avatars[0],'maintenancePassenger':avatars[1],'parked':True,'input':[0.,0.],
           'inputAt':now,'abandoned':None,'seatSlot':None,'hp':100,'damage':[0,0,0,0],
           'impactAt':-math.inf,'wreckedAt':None,'spawnSeq':0,'fireAt':None,'explodedAt':None,
           'explosionSeq':0,'driverAway':True,'driverGeneration':0,'serviceState':'maintenance','towed':False}
        self.car=c;reset_motion(c)
        width,height,length=vehicle_dimensions(c)
        station=(traffic.service.station or {}) if traffic.service else {}
        depot=station.get('driveway',[0.,.085,60.])
        static=traffic.static(w)
        # Install only checks parking nodes, never a path across the map.
        # Cover the rounded grid centre, every candidate and all orientations
        # of its chassis. Route planning still receives the full world.
        radius=6
        pad=(radius+.5)*CELL+max(MARGIN,math.hypot(width,length)/2+.2)
        x,_,z=depot
        local=static.nearby(x-pad,z-pad,x+pad,z+pad)
        grid=RecoveryGrid(w,self.obstacles(local),width,length,height)
        for node in grid.nodes(depot,radius):
            q=grid.point(node)
            # Keep the workshop drive and the main lane open while waiting.
            if math.hypot(q[0]-depot[0],q[2]-depot[2])<5.5:continue
            road_overlap=False
            for ax,az,dx,dz,ll,radius in traffic.road_segments:
                t=max(0.,min(1.,((q[0]-ax)*dx+(q[2]-az)*dz)/ll))
                if math.hypot(q[0]-ax-t*dx,q[2]-az-t*dz)<radius+math.hypot(width,length)/2+.15:
                    road_overlap=True;break
            if road_overlap:continue
            if not grid.clear(q,c['yaw']) or traffic.occupied(w,c,q,c['yaw'],static):continue
            c['position']=q;self.home=q[:];traffic.cars[c['id']]=c
            self.members=[self.member(i,avatars[i],q,now) for i in range(2)]
            return True
        self.car=None;self.retry=now+5.;return False

    @staticmethod
    def member(index,avatar,p,now):
        return {'slot':-620-index,'nickname':'Reparaturkolonne '+str(index+1),'avatar':dict(avatar),
                'maintenanceRole':'lead' if index==0 else 'helper',
                'position':p[:],'home':p[:],'yaw':0.,'stance':'walk','weapon':None,'hp':100,'life':1,'score':0,
                'target':None,'velocity':[0.,0.,0.],'moving':False,'trail':[],'route':0,'patrol_turn_until':0.,
                'next_action':now,'respawn':0.,'dead_at':None,'shot_seq':0,'shot':None,
                'hit_seq':0,'hit_zone':None,'hit_at':None,'injured_legs':[],'stagger_until':0.,
                'visit_building':None,'visit_elapsed':0.,'visit_after':math.inf,'visit_index':-1,
                'visit_wait':0.,'activity':None}

    def aboard(self):
        return bool(self.members) and not any(n in self.world.village.npcs for n in self.members)

    def seat_state(self):
        c=self.car
        if not c:return
        aboard=self.aboard()
        c.update(maintenancePhase=self.phase,npc=aboard,parked=self.phase not in ('driving','returning'))
        if aboard:
            c['serviceAvatar']=self.members[0]['avatar'];c['maintenancePassenger']=self.members[1]['avatar']
        else:
            c.pop('serviceAvatar',None);c.pop('maintenancePassenger',None)

    def destination(self,target):
        if target['source']=='ruin' and 'gate' in target['part']:
            return target['part']['gate'][:]
        medical=getattr(self.world,'medical',None)
        route=medical.repair_route(target['part']) if target['source']=='service' and medical and hasattr(medical,'repair_route') else []
        if route:return route[0][:]
        b,s=target['part']['bounds'];p=[b[i]+s[i]/2 for i in range(3)]
        p[1]=self.world.village.walk_height(p[0],p[2])
        return p

    def parking_clear(self,q,dest):
        # Leave the damaged footprint, both exits and the travelling lanes
        # free. The same test applies to live and detached route planning.
        if self.target['source']=='village':
            row=self.world.village.structure.rows[self.target['building']]
            if not row['hp']:
                # Approach the entry from the street. Parking inside the
                # missing shell would block the crew's own rebuild.
                d=row['door']
                forward=(q[0]-d['front'])*d['side']
                if self.target.get('rebuild'):
                    # Keep through traffic away from the cab for the entire
                    # job. On narrow streets park beyond a front corner.
                    b,s=row['bounds']
                    beyond=max(b[2]-q[2],q[2]-b[2]-s[2])
                    return forward>=0. and max(forward,beyond)>=4. and self.off_road(q)
                return forward>=4.
        if self.target['source']=='ruin':
            part=self.target['part']
            footprints=[part['footprint']]
            if 'gate' in part:
                # The frame and cabin share a fenced parcel. Do not park
                # in the sister building's future footprint either.
                footprints=[s['bounds'] for s in self.world.fire_sites.values() if s['kind']=='construction']
            if self.target.get('rebuild') and 'gate' not in part and not self.off_road(q):return False
            return all(any(q[i]<b[i]-3.2 or q[i]>b[i]+s[i]+3.2 for i in (0,2)) for b,s in footprints)
        if self.target['source']=='world':return horizontal_distance(q,self.target['part'])>=3.2
        if self.target['source']!='crater':return True
        gap=math.hypot(q[0]-dest[0],q[2]-dest[2])-self.target['part']['craterRadius']
        if gap<4. or self.seek_dig and gap>DIG_MAX_REACH-.55:return False
        return self.off_road(q)

    def off_road(self,q):
        surfaces=self.world.traffic.tire_surfaces
        return all(surfaces.at(q[0]+x,q[2]+z) not in ('street','asphalt')
                   for x,z in ((0,0),(-2.5,0),(2.5,0),(0,2.5),(0,-2.5)))

    def exits(self,p=None,yaw=None,*,boarding=None):
        from free_traffic import local_point,vehicle_dimensions,intersects,nearby_solids
        w=self.world;c=self.car;p=c['position'] if p is None else p;yaw=c['yaw'] if yaw is None else yaw
        width,_,length=vehicle_dimensions(c);out=[]
        side=width/2+.72
        spots=((-side,-1.52),(side,-1.52),(-side,.20),(side,.20),(0.,length/2+.8),(0.,-length/2-.8))
        if boarding is not None:
            # A stopped car can obstruct the original door approach. Also
            # try the front edge of the cab, then the opposite side.
            spots=((-side,-2.62),(side,-2.62),*spots[:4])
        for x,z in spots:
            q=local_point(p,yaw,x,z);q[1]=w.village.walk_height(q[0],q[2])
            if abs(q[1]-p[1])>.4 or w.terrain.water(q[0],q[2])>max(0.,q[1]+.05):continue
            if boarding is not None and (w.blocked(q) or any(math.dist(q,m['home'])<.8 for m in self.members)):continue
            b,s=w.body_box(q)
            if any(walker_overlap(b,s,o) for o in nearby_solids(w.collision_solids(),b,s,.001)):continue
            if any(intersects(o['position'],o['yaw'],(b,s),o) for o in w.traffic.nearby_cars(q,.250001,c)):continue
            if any(r is not boarding and r.get('hp',100)>0 and not r.get('vehicle') and not r.get('medicalInCar') and
                   abs(q[1]-r['position'][1])<1.1 and math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.7
                   for r in [*w.players.values(),*w.village.npcs]):continue
            if any(math.dist(q,other)<.8 for other in out):continue
            out.append(q)
            if boarding is None and len(out)==2:break
        return out

    def plan(self,now,returning=False):
        from free_traffic import vehicle_dimensions
        from vehicle_service import RecoveryGrid,yaw_to
        c=self.car;w=self.world;self.returning=returning
        if returning:self.seek_dig=False
        c.pop('maintenanceDig',None)
        self.phase='returning' if returning else 'planning';self.path=[];self.blocked=0.;c['speed']=0.
        self.track.clear();self.backing=False;self.parking_gear=0
        width,height,length=vehicle_dimensions(c)
        dest=self.home if returning else self.destination(self.target)
        # A nearby crater can be reached from the existing parking spot.
        # Leave exit and boarding checks to the same live steps as a drive.
        distance=math.dist(c['position'],dest)
        if (returning and distance<.035 or not returning and self.target['source']=='crater'
                and not self.parking_reject and distance<=12. and self.parking_clear(c['position'],dest)):
            self.search=None
            if not returning:self.phase='driving'
            self.seat_state()
            return
        pool=getattr(w,'navigation_workers',None)
        if getattr(w,'_simulation_active',False) and pool and pool.count and not pool.unavailable and not pool.closed:
            self.search=DeferredRepairPlan(self,pool,dest,(width,height,length),returning)
            self.plan_at=now
            self.seat_state()
            return
        # Reuse the indexed static world in the local planner. Otherwise a
        # traffic detour bins every hospital floor again in a single tick.
        static=w.traffic.static(w)
        grid=RecoveryGrid(w,static,width,length,height,extra=self.obstacles([]))
        if getattr(w,'_simulation_active',False):
            self.search=LocalRepairPlan(self,grid,dest,returning)
            self.plan_at=now
            self.seat_state()
            return
        goals=[]
        for node in grid.nodes(dest,0 if returning else 6):
            q=grid.point(node);distance=math.hypot(q[0]-dest[0],q[2]-dest[2])
            if returning:
                if distance>3.1:continue
            elif not 4.<=distance<=18. or node in self.parking_reject:continue
            elif not self.parking_clear(q,dest):continue
            yaw=yaw_to(q,dest)
            if not grid.clear(q,yaw) or w.traffic.occupied(w,c,q,yaw,static,walkers=False):continue
            if not returning and len(self.exits(q,yaw))<2:continue
            goals.append(node)
            if len(goals)>=18:break
        self.search=grid.plan(c['position'],goals)
        self.plan_at=now
        self.seat_state()

    def dispatch(self,target,now):
        self.seek_dig=self.crew.heavy_patch(target)
        if target.get('rebuild'):
            key=target['building']
            previous=self.crew.rebuild_attempts.get(key,(0.,0))[1]
            self.crew.rebuild_attempts[key]=(now,previous+1)
            part=target['part'];sides=part.get('approaches')
            if sides:
                # The nearest facade may face parked ambulances or the
                # staff assembly area. Try a new side after a failed trip.
                w=self.world;offset=previous%len(sides)
                for x,z in sides[offset:]+sides[:offset]:
                    point=[x,w.village.walk_height(x,z),z]
                    if w.blocked(point):continue
                    if any(n.get('hp',100)>0 and math.dist(n['position'],point)<1.
                           for n in (*w.players.values(),*w.village.npcs)):continue
                    part['bounds'][0]=point
                    break
        self.target=target;self.parking_reject.clear();self.plan(now)

    def failed(self,now):
        if self.target:self.crew.retry[self.target['part']['id']]=now+15.
        self.search=None;self.path=[];self.car['speed']=0.;self.retry=now+2.
        self.phase='blocked'
        self.seat_state()

    def parking_curve(self,p,goal,dist):
        # Ease into the final heading along a short quadratic arc. Reverse
        # if the approach leads towards the hole. Each sample still passes
        # through the normal live chassis, suspension and pedestrian checks.
        from vehicle_service import yaw_to
        from free_traffic import local_point
        yaw=yaw_to(self.destination(self.target),goal)
        self.parking_gear=1 if math.cos(yaw-yaw_to(p,goal))>=0 else -1
        control=local_point(goal,yaw,0.,self.parking_gear*.45*dist)
        count=math.ceil(dist/.25)
        for i in range(1,count):
            t=i/count
            yield [(1.-t)**2*a+2.*t*(1.-t)*b+t*t*c for a,b,c in zip(p,control,goal)]
        yield goal

    def move(self,now,dt):
        from vehicle_service import yaw_to
        from vehicle_dynamics import suspension_step
        w=self.world;c=self.car;static=w.traffic.static(w)
        pace=(2.25 if self.backing or self.parking_gear else 5.5)*w.traffic.travel_pace
        remaining=dt*pace;c['speed']=0.
        while self.path and remaining>.001:
            goal=self.path[0];p=c['position'];dist=math.hypot(goal[0]-p[0],goal[2]-p[2])
            if dist<.035:self.path.pop(0);continue
            if self.seek_dig and not self.backing and not self.parking_gear and len(self.path)==1 and dist>.6:
                self.path=list(self.parking_curve(p,goal,dist))
                remaining*=2.25/5.5;pace=2.25*w.traffic.travel_pace
                continue
            reverse=self.backing or self.parking_gear<0
            amount=min(dist,remaining,.22);yaw=yaw_to(goal,p) if reverse else yaw_to(p,goal)
            q,body=suspension_step(c,w.terrain,p,p[0]+(goal[0]-p[0])*amount/dist,
                                   p[2]+(goal[2]-p[2])*amount/dist,yaw,amount/pace)
            # Check the proposed native hull without treating its old pose as
            # another car. Normal traffic and people remain real obstacles.
            saved={k:c.get(k) for k in body};c.update(body)
            occupied=w.traffic.occupied(w,c,q,yaw,static,walkers=True)
            if occupied:
                for key,value in saved.items():
                    if value is None:c.pop(key,None)
                    else:c[key]=value
                self.blocked+=dt;c.update(speed=0.,brake=True)
                if self.backing:
                    self.plan(now,self.returning)
                elif self.parking_gear and self.blocked>2.:
                    self.seek_dig=False;self.plan(now)
                elif self.blocked>2.:
                    # The exact hull can pull up closer to a stopped car than
                    # the planner's conservative boxes allow. Back along the
                    # last straight run, checking each pose again, to make
                    # room for the traffic to clear and the van to turn.
                    if self.track:
                        self.path=self.track[::-1];self.track.clear()
                        self.backing=True;self.blocked=0.
                    else:self.plan(now,self.returning)
                return
            if not self.backing:
                if abs(yaw-c['yaw'])>.1:self.track.clear()
                self.track.append(p)
                if len(self.track)>32:self.track.pop(0)
            c.update(position=q,yaw=yaw,speed=-pace if reverse else pace,brake=False,
                     rpm=1450.,gear=-1 if reverse else 1,engineLoad=.35)
            remaining-=amount;self.blocked=0.
        if not self.path:
            c.update(speed=0.,gear=0,brake=True,rpm=700.,engineLoad=.0)
            if self.backing:
                self.plan(now,self.returning)
            elif self.returning:
                self.phase='idle';self.target=None;self.returning=False;self.retry=now+.5;self.seat_state()
            elif self.seek_dig:
                self.phase='positioning';self.dig_time=self.dig_wait=0.
            else:self.disembark(now)

    def position_digger(self,now,dt):
        """Park rear first. Check each turning increment against live traffic."""
        from vehicle_service import yaw_to
        w=self.world;c=self.car;p=c['position']
        dest=self.destination(self.target);yaw=yaw_to(dest,p)
        delta=math.remainder(yaw-c['yaw'],2*math.pi)
        turn=max(-dt,min(dt,delta))
        if w.traffic.occupied(w,c,p,c['yaw']+turn,w.traffic.static(w)):
            self.seek_dig=False;self.disembark(now);return
        c['yaw']+=turn
        if abs(delta)>dt:return
        gap=math.hypot(dest[0]-p[0],dest[2]-p[2])-self.target['job']['radius']
        # Aim inside the near lip, not at an unreachable crater centre.
        self.reach=min(DIG_MAX_REACH,gap+1.35)
        if (gap<3.95 or self.reach-gap<.48 or len(self.exits())<2 or not self.boom_clear()):
            self.seek_dig=False;self.disembark(now);return
        self.phase='excavating'

    def boom_clear(self):
        """One local swept envelope for the outriggers, boom and bucket."""
        from free_traffic import (local_point,car_bounds,nearby_collision_volume,
                                  vehicle_solid_intersects,intersects,car_intersects)
        c=self.car;w=self.world;p=c['position'];yaw=c['yaw']
        if abs(c.get('roll',0.))>.09 or abs(c.get('pitch',0.))>.09:return False
        for side in (-1.6,1.6):
            x,_,z=local_point(p,yaw,side,2.26)
            y=w.terrain.height(x,z)
            if abs(y+.085-p[1])>.18 or w.terrain.water(x,z)>max(0.,y+.04):return False
        end=self.reach+.75
        box={'collisionShape':{'size':[3.6,4.6,end-1.6],'base':.12}}
        mid=local_point(p,yaw,0.,(end+1.6)/2)
        b,s=car_bounds(mid,yaw,box)
        if any(vehicle_solid_intersects(mid,yaw,o,box) for o in
               nearby_collision_volume(w.traffic.static(w),b,s,.001)):return False
        if any(car_intersects(mid,yaw,o['position'],o['yaw'],box,o) for o in
               w.traffic.nearby_cars(mid,4.,c)):return False
        if any(not getattr(svc,'manualCar',None) and intersects(mid,yaw,svc.bounds(),box)
               for svc in w.service_damage.services()):return False
        return not any(actor.get('hp',100)>0 and not actor.get('vehicle') and not actor.get('medicalInCar')
                       and intersects(mid,yaw,w.body_box(actor['position']),box)
                       for actor in (*w.players.values(),*w.village.npcs))

    def excavate(self,now,dt):
        from free_traffic import local_point,vehicle_local
        c=self.car;w=self.world;site=self.target['job'];live=w.crater_job(site['id'])
        if not live or live['ready']!=site['ready'] or now<live['ready']:
            self.target=None;self.plan(now,True);return
        if not w.crater_clear(site['id']) or not self.boom_clear():
            # Freeze the pose immediately. Do not repair under an observer
            # or let an obstructed shoulder monopolise the only truck.
            self.dig_wait+=dt
            if self.dig_wait>=12.:
                self.crew.retry[self.target['part']['id']]=now+15.
                self.target=None;self.plan(now,True)
            return
        self.dig_wait=0.;self.dig_time+=dt
        if self.dig_time>=DIG_SECONDS:
            c.pop('maintenanceDig',None)
            self.disembark(now);return
        point=local_point(c['position'],c['yaw'],0.,self.reach)
        point[1]=w.terrain.height(point[0],point[2])
        x,y,z=vehicle_local(c,point)
        c['maintenanceDig']={'x':round(x,3),'y':round(y,3),'z':round(z,3),
                             'progress':round(self.dig_time/DIG_SECONDS,4)}

    def disembark(self,now):
        from vehicle_service import yaw_to
        c=self.car;w=self.world;dest=self.destination(self.target);yaw=yaw_to(c['position'],dest)
        if self.phase not in ('excavating','positioning') and not w.traffic.occupied(w,c,c['position'],yaw,w.traffic.static(w),walkers=True):c['yaw']=yaw
        points=self.exits()
        if len(points)<2:
            self.parking_reject.add((round(c['position'][0]/3.),round(c['position'][2]/3.)))
            self.plan(now);return
        excavated=self.phase=='excavating'
        self.phase='working';self.follow=[]
        for n,p in zip(self.members,points):
            n.update(position=p[:],home=p[:],navSafe=p[:],trail=[],velocity=[0.,0.,0.],moving=False,
                     maintenanceRole='lead' if n is self.members[0] else 'helper',activity=None)
            w.village.npcs.append(n)
        self.follow=[self.members[0]['position'][:]]
        n=self.members[0]
        self.crew.job={'slot':n['slot'],'life':n['life'],'walked':[n['position'][:]],'completed':0}
        self.crew.plan_target(self.crew.job,n,self.target,now)
        if excavated:self.crew.job['excavated']=self.target['part']['id']
        self.seat_state()

    def board(self,now):
        w=self.world;c=self.car
        for n in self.members:
            if n not in w.village.npcs or not self.crew.available(n,now):continue
            if now<n.get('doorCheckAt',0.):continue
            n['doorCheckAt']=now+2.
            if not (w.blocked(n['home']) or math.dist(n['home'],c['position'])>=4.2 or
                    n.get('navBlocked',0.)>=2.):continue
            options=self.exits(boarding=n)
            if options:
                n['home']=min(options,key=lambda point:math.dist(n['position'],point))
                n.pop('navPlan',None)
                n.update(navBlocked=0.,navRetry=now)
        # Both identities must reach their actual door. Never remove a distant
        # worker or a hospital patient merely because the lead has finished.
        if not all(n in w.village.npcs and self.crew.available(n,now) and
                   math.dist(n['position'],n['home'])<.32 and math.dist(n['position'],c['position'])<4.2 for n in self.members):return False
        for n in self.members:
            w.village.npcs.remove(n);n.pop('repairJob',None);n.pop('navPlan',None)
            n.update(activity=None,velocity=[0.,0.,0.],moving=False,trail=[])
        self.follow=[];self.target=None;self.plan(now,True)
        return True

    def actor_step(self,n,now,dt):
        if n not in self.members:return False
        if n.get('medicalState') or n['hp']<=0:return False
        lead=self.members[0]
        n.pop('rebuildPhase',None)
        n.update(activity=None,roadRepair=False,velocity=[0.,0.,0.],moving=False,stance='walk',target=None,weapon=None)
        if self.crew.job and n is lead:return False
        if not self.crew.job or self.crew.job['phase']=='return':
            pedestrian_step(self.world,n,n['home'],dt,now,1.35,avoid_npcs=True,boarding=True)
            return True
        p=lead['position']
        job=self.crew.job
        if job['target']['source']=='world':
            # Long rails and fences are often approached from opposite
            # doors of the truck. Keep the helper out of the lead's final
            # steps, then join them alongside the future object.
            if job['search'] or job['path'] or job['legs']:return True
            goal=self.crew.helper_point(job['target'],p,n['position'])
            if math.dist(n['position'],goal)>.18:
                pedestrian_step(self.world,n,goal,dt,now,1.5,avoid_npcs=True)
            elif lead.get('activity')=='repair':
                n.update(activity='repair',yaw=lead['yaw'])
            return True
        if job['target'].get('rebuild') and not (job['search'] or job['path'] or job['legs']):
            # Never let a helper following the lead across rubble stand in
            # tomorrow's wall. Walk out normally before raising the slab.
            site=self.world.fire_sites[job['building']]
            b,size=site.get('plot',site['bounds'])
            if prism_overlap(*self.world.body_box(n['position']),dict(bounds=[b,size])):
                goal=self.crew.helper_point(job['target'],p,n['position'])
                pedestrian_step(self.world,n,goal,dt,now,1.5,avoid_npcs=True)
                return True
        if not self.follow or math.dist(self.follow[-1],p)>.18:self.follow.append(p[:])
        while self.follow and math.dist(n['position'],self.follow[0])<.16:self.follow.pop(0)
        distance=math.dist(n['position'],p)
        if self.follow and (len(self.follow)>5 or distance>1.15):
            pedestrian_step(self.world,n,self.follow[0],dt,now,1.5,avoid_npcs=True)
        elif lead.get('activity')=='repair':
            target=self.crew.target()
            if target and distance<2.6 and abs(n['position'][1]-p[1])<.3:
                # The second mechanic assists the working lead; only the
                # lead's safe restoration check applies structural changes.
                n.update(activity='repair',roadRepair=lead.get('roadRepair',False),yaw=lead['yaw'])
                if lead.get('rebuildPhase'):n['rebuildPhase']=lead['rebuildPhase']
        return True

    def tick(self,now):
        dt=max(0.,min(.25,now-self.last));self.last=now
        if self.car is None:
            if now<self.retry or not self.install(now):return
        c=self.car
        disabled=c['hp']<=0 or c.get('fireAt') is not None or c.get('driverDefeatedAt') is not None
        if disabled and c.get('serviceState')=='maintenance':c['serviceState']=None
        if disabled or c.get('towed') or c.get('serviceState') not in (None,'maintenance'):
            c.pop('maintenanceDig',None)
            # Hand a disabled car to the ordinary tow lifecycle. Never reset
            # its loading/towing/repair/departure state or move it ourselves.
            if disabled and not c.get('towed'):c['speed']=0.
            self.phase='recovery';c['maintenancePhase']=self.phase;self.search=None;self.path=[]
            if self.crew.job:self.crew.schedule(now)
            return
        if c.get('owner') is not None:return
        c['serviceState']='maintenance'
        if c.get('contactVelocity'):
            # Traffic owns this body until it has landed and stopped sliding.
            # Plan again from its new position instead of snapping to a route.
            c.pop('maintenanceDig',None)
            self.phase='recovery';self.search=None;self.path=[]
            self.seat_state()
            return
        if self.phase=='recovery':
            if self.aboard():self.plan(now,True)
            else:
                points=self.exits()
                if len(points)<2:return
                for n,p in zip(self.members,points):n['home']=p
                self.phase='working'
        if self.phase in ('positioning','excavating'):
            if self.phase=='positioning':self.position_digger(now,dt)
            else:self.excavate(now,dt)
            self.seat_state();return
        if self.phase=='working':
            if self.crew.job:self.crew.schedule(now)
            else:
                self.phase='boarding';self.board(now)
            self.seat_state();return
        if self.phase=='boarding':
            self.board(now);self.seat_state();return
        if self.target and (self.target['building'] in getattr(self.world,'house_fires',()) or
                self.target['source']=='world' and (self.target['part']['id'] in self.world.house_fires
                                                      or self.target['part']['hp']>=100) or
                self.target['source']=='service' and self.world.service_damage.closed(self.target['part'])):
            self.target=None;self.search=None;self.plan(now,True)
            return
        if self.search:
            if getattr(self.world,'_simulation_active',False):
                self.search.advance(80,time_budget=.006)
            else:self.search.advance(80)
            if self.search.done:
                path=self.search.path;error=getattr(self.search,'error',None);self.search=None
                if error:
                    print('SL-WORLD '+json.dumps({'transport':'simulation','event':'repair-plan-failure',
                        'error':error},separators=(',',':')),flush=True)
                if path is None:
                    if self.seek_dig and not error:
                        # No reachable verge within bucket range. Retry with
                        # the full walking radius, still off the live lanes.
                        self.seek_dig=False;self.plan(now)
                    else:self.failed(now)
                    return
                self.path=list(path);self.phase='returning' if self.returning else 'driving';self.seat_state()
            elif now-self.plan_at>20.:self.failed(now)
            return
        if self.phase in ('driving','returning'):
            self.move(now,dt);self.seat_state();return
        if self.phase=='blocked':
            if now>=self.retry:
                if self.returning:self.plan(now,True)
                else:
                    self.target=None;self.plan(now,True)
            return
        if now<self.retry or now<self.scan_at:return
        self.scan_at=now+1.
        self.crew.expire_retries(now)
        targets=[t for t in self.crew.targets() if self.crew.ready(t,now,dispatch=True)]
        if targets:
            def priority(t):
                distance=min((horizontal_distance(r['position'],t['part']) for r in self.world.players.values()),default=0.)
                # A long return trip can outlast the retry cooldown. Give
                # every other eligible ruin a turn before repeating that trip.
                attempted=self.crew.rebuild_attempts.get(t['building'],(0.,0))[0] if t.get('rebuild') else 0.
                return (not self.crew.road_hole(t),attempted,distance+.1*horizontal_distance(c['position'],t['part']),t['part']['id'])
            target=min(targets,key=priority)
            self.dispatch(target,now)
        self.seat_state()


class RepairCrew:
    """One visible crew, shared by public buildings and street fixtures.

    Targets retain their owning damage API. Only a registered, collapsed
    structure qualifies for reconstruction, never a loose player block.
    """
    def __init__(self,world):
        self.world=world;self.next_scan=world.clock()+1.;self.quiet={};self.retry={};self.worker_retry={}
        self.job=None;self.reason='idle';self.pending=0;self.pending_at=0.;self.scan_cursor=0
        self.clearing=None
        self.rebuild_site=None;self.rebuild_solid=None
        self.rebuild_attempts={}
        self.transport=RepairTransport(self)

    def tick(self,now):
        # Production dispatch starts at the depot; schedule() is the shared
        # on-foot executor, also usable for an already present repair worker.
        if self.world.players:self.transport.tick(now)

    def damaged(self,building,now):
        self.rebuild_attempts.pop(building,None)
        self.quiet[building]=now+QUIET_SECONDS
        self.next_scan=min(self.next_scan,now+.15)
        self.pending_at=0.;self.transport.scan_at=min(self.transport.scan_at,now+.15)
        if self.job and self.job.get('building')==building:
            self.job['work']=0.
            self.clear_rebuild(building)

    def targets(self):
        w=self.world
        for row in w.village.structure.rows.values():
            if not row['damage'] or row['id'] in getattr(w,'house_fires',()):continue
            if not row['hp']:
                # One rebuild job at the entrance, not hundreds of individual
                # requests to patch a structure that no longer exists.
                part=next(p for p in w.village.structure.by_building[row['id']] if p.get('doorLeaf'))
                target={'source':'village','part':part,'building':row['id']}
                if row['kind'] in ('house','shop'):
                    door=row['door']
                    target['rebuild']=(door['front'],door['side'],door['z'])
                yield target
                continue
            for part in w.village.structure.by_building[row['id']]:
                if part.get('stage',0):yield {'source':'village','part':part,'building':part['building']}
        for group in (getattr(w,'building_ruins',{}),getattr(w,'building_scars',{})):
            for key,site in group.items():
                if key in w.house_fires:continue
                # Meet the team at the side facing the nearest road. Stay
                # outside the future footprint, even with a large hospital.
                # The hospital drive paving is part of the restoration
                # clearance, even though it cannot transfer fire.
                footprint=site.get('plot',site['bounds'])
                b,s=footprint
                part={'id':'ruin:'+key,'footprint':footprint,'hp':0}
                if key in ('construction','cabin'):
                    # The north gate serves the frame, the east one the
                    # cabin. Park near that opening and walk to the corner
                    # facing it, instead of approaching a closed fence.
                    gate=part['gate']=w.village.construction['gates'][0 if key=='construction' else 1]
                    x,z=(min(max(b[i]-2.,gate[i]),b[i]+s[i]+2.) for i in (0,2))
                else:
                    x,z=b[0]+s[0]/2,b[2]+s[2]/2
                    sides=((x,b[2]-1.7),(x,b[2]+s[2]+1.7),(b[0]-1.7,z),(b[0]+s[0]+1.7,z))
                    roads=w.terrain.doc.get('roads',())
                    ordered=sorted(sides,key=lambda q:min(((q[0]-r[0])**2+(q[1]-r[-1])**2
                        for road in roads for r in road.get('points',())),default=0.))
                    x,z=ordered[0]
                    if key in w.building_ruins:part['approaches']=ordered
                part['bounds']=[[x,w.terrain.height(x,z),z],[.01,.5,.01]]
                target={'source':'ruin','part':part,'building':key}
                if key in w.building_ruins:
                    front,size=site['bounds']
                    target['rebuild']=(front[0]+size[0],1,front[2]+size[2]/2)
                yield target
        service_damage=getattr(w,'service_damage',None)
        if service_damage:
            for service,part in service_damage.repair_candidates():
                if part.get('hp',100)<100:
                    yield {'source':'service','part':part,'building':'service:'+part['building'],'service':service}
        for group in w.world_damage.damaged.values():
            key=group['id']
            if key not in w.house_fires and key not in w.building_ruins and key not in w.building_scars:
                yield {'source':'world','part':group,'building':'world:'+key}
        for part in getattr(w,'street_furniture',{}).values():
            if part.get('hp',100)<100:yield {'source':'street','part':part,'building':'street:'+part['id']}
        for part in (getattr(w.village,'construction',None) or {}).get('parts',()):
            if part.get('asset')=='construction-fence' and part.get('hp',100)<100:
                yield {'source':'construction','part':part,'building':'construction:'+part['id']}
        for job in w.crater_jobs():
            # Use a circular work site. The normal part goal then approaches
            # its rim, keeping the workers off the section being raised.
            x,z=job['x'],job['z']
            key='crater:'+str(job['id'])
            part={'id':key,'bounds':[[x,w.terrain.height(x,z),z],[0.,.1,0.]],
                  'craterRadius':job['radius'],'furniture':True}
            yield {'source':'crater','part':part,'building':key,'job':job}

    def expire_retries(self,now):
        self.retry={key:due for key,due in self.retry.items() if due>now}
        self.worker_retry={key:due for key,due in self.worker_retry.items() if due>now}
        self.quiet={key:due for key,due in self.quiet.items() if due>now}

    @staticmethod
    def road_hole(target):
        return (target['source']=='crater' and target['job']['surface']=='asphalt'
                and target['job']['depth']>0)

    @classmethod
    def heavy_patch(cls,target):
        return cls.road_hole(target) and target['job']['depth']>=DIG_DEPTH_CM

    def road_work(self,now):
        """Stop traffic for both excavation and the hand finishing pass."""
        if self.transport.phase=='excavating':return self.transport.target['job']
        j=self.job
        if j and j.get('target') and self.road_hole(j['target']) and self.transport.phase=='working':
            return j['target']['job']
        if self.clearing:
            site,until=self.clearing
            if now<until and any(math.hypot(n['position'][0]-site['x'],n['position'][2]-site['z'])<site['radius']+4.
                                 for n in self.transport.members):
                return site
            self.clearing=None
        return None

    def site_clear(self,key):
        w=self.world;site=w.fire_sites[key]
        # A wreck on the lift cannot leave until the garage reopens. Keep
        # the whole plot clear of other traffic and people even in that case.
        if w.growth.occupied(site.get('plot',site['bounds']),ruin=site['kind']=='blocks',allow_lift=key=='workshop'):
            return False
        if key=='workshop' and any(c.get('serviceState')=='repairing' for c in w.traffic.cars.values()):
            return w.service_damage.clear_for_repair([dict(p,hp=0) for p in site['parts']])
        return True

    def helper_point(self,target,lead,position):
        site=target['part'] if target['source']=='world' else self.world.fire_sites[target['building']]
        b,s=site.get('plot',site['bounds'])
        # Stand alongside the lead rather than crossing their position.
        axis=max((0,2),key=lambda i:max(b[i]-lead[i],lead[i]-b[i]-s[i]))
        other=2-axis
        q=lead[:];q[other]+=.95 if position[other]>=lead[other] else -.95
        q[1]=self.world.village.walk_height(q[0],q[2],lead[1])
        return q

    def ready(self,target,now,*,dispatch=False):
        if now<self.quiet.get(target['building'],0.) or now<self.retry.get(target['part']['id'],0.):return False
        if target.get('rebuild'):
            key=target['building']
            ruined=(key in self.world.building_ruins if target['source']=='ruin'
                    else not self.world.village.structure.rows[key]['hp'])
            return ruined and self.site_clear(key)
        if target['source']!='crater':return True
        # A player parked in the nearest hole must not monopolize the team.
        job=target['job']
        return now>=job['ready'] and self.world.crater_clear(job['id'],dispatch=dispatch and self.road_hole(target))

    def target(self,j=None):
        j=self.job if j is None else j
        if not j or not j.get('part'):return None
        target=j['target'];part=target['part'];source=target['source']
        if source=='service' and self.world.service_damage.closed(part):return None
        if source=='ruin':
            key=target['building']
            if key in self.world.house_fires:return None
            if key not in self.world.building_ruins and key not in self.world.building_scars:return None
        if source=='village':
            if target['building'] in getattr(self.world,'house_fires',()):return None
            if target.get('rebuild') and self.world.village.structure.rows[target['building']]['hp']:return None
            part=self.world.village.structure.parts.get(j['part'])
        elif source=='world':
            if j['part'] in self.world.house_fires:return None
            part=self.world.world_damage.damaged.get(j['part'])
        elif source=='street':part=self.world.street_furniture.get(j['part'])
        elif source=='construction':part=self.world.construction_fence(j['part'])
        elif source=='crater':
            # A more recent blast may have retired this site while driving.
            live=self.world.crater_job(target['job']['id'])
            return {**target,'job':live} if live else None
        if not part or part.get('hp',100)>=100:return None
        return {**target,'part':part}

    @staticmethod
    def navigation_part(target):
        part=dict(target['part'])
        if target.get('rebuild'):
            part['floorHeight']=part['bounds'][0][1]
            if target['source']=='ruin':part['ruinApproach']=True
            else:part['rebuildFront']=target['rebuild']
        elif target['source']=='world':
            # Approach the group's footprint from outside. Upper decks
            # share the supporting building's ground-level repair target.
            part.update(furniture=False,floorHeight=part['bounds'][0][1])
        elif target['source'] in ('street','construction'):
            part.update(furniture=True,floorHeight=part['bounds'][0][1])
        elif target['source']=='service':
            # The compact clinic's upper ward is a facade above a solid
            # ceiling. Only furniture needs line of sight to its centre.
            part['furniture']=not (part.get('nativeShell') or part.get('hospitalStructure')
                                   or part.get('id')=='hospital:upper-ward')
        return part

    @staticmethod
    def available(n,now):
        # A detached driver still belongs to the traffic/medical lifecycle.
        # Hospital patients and staff retain their floor-specific schedules.
        return (n.get('hp',0)>0 and not any(n.get(k) for k in
                ('staffRole','builderRole','hospitalRole','driverCar','busGuest','eventRole','medicalState','medicalInCar',
                 'target','weapon','vehicle','seat','injured_legs')) and
                not n.get('homeRoutine') and n.get('vehicleDownAt') is None and now>=n.get('stagger_until',0.) and
                now>=n.get('vehicleEvadeUntil',0.) and n.get('vehicleEvadingAt')!=now)

    def worker(self):
        return next((n for n in self.world.village.npcs if self.job and n['slot']==self.job['slot']),None)

    def clear_rebuild(self,key):
        if not self.rebuild_site or self.rebuild_site['id']!=key:return
        if self.rebuild_solid:self.world.revision+=1
        self.rebuild_site=None;self.rebuild_solid=None
        for worker in self.transport.members:
            worker.pop('rebuildPhase',None)

    def advance_rebuild(self,n,target,now,dt):
        # The authoritative ruin persists until the existing safe, atomic
        # restoration succeeds. No partial houses are written to the save.
        j=self.job;key=target['building']
        row=self.world.fire_sites[key]
        count=len(REBUILD_PHASES)
        phase=REBUILD_PHASES[min(count-1,int(j['work']*count/REBUILD_SECONDS))]
        changed=not self.rebuild_site or self.rebuild_site['phase']!=phase
        if changed or j['work']+dt>=REBUILD_SECONDS:
            # Occupancy checks run at transitions, never for every part of
            # every house on every frame. Wait briefly, then yield the truck.
            if now<j.get('check_site_at',0.):return False
            if not self.site_clear(key):
                j.setdefault('obstructed',now)
                j['check_site_at']=now+.25
                if now-j['obstructed']>=8.:self.fail(n,now)
                return False
            j.pop('obstructed',None)
            if changed:
                b,s=row['bounds'];_,side,entry=target['rebuild']
                self.rebuild_site=dict(id=key,kind=row['kind'],bounds=row['bounds'],side=side,entryZ=entry,phase=phase)
                height={'clear':0.,'foundation':.32,'frame':min(3.,s[1]),'roof':s[1]}[phase]
                if height:
                    self.rebuild_solid=dict(id='rebuild:'+key,kind='worksite',hp=100,
                                            bounds=[b[:],[s[0],height,s[2]]])
                    self.world.revision+=1
        n['rebuildPhase']=phase
        return True

    def cancel(self,now,retry=True):
        j=self.job
        if not j:return
        self.clear_rebuild(j.get('building'))
        if retry and j.get('part'):
            self.worker_retry[(j['part'],j['slot'])]=now+18.
            self.retry[j['part']]=max(self.retry.get(j['part'],0.),now+4.)
        n=self.worker()
        if n:
            n.pop('repairJob',None);n.pop('navPlan',None);n.pop('navRetry',None)
            n.update(velocity=[0.,0.,0.],moving=False,visit_index=-1,visit_elapsed=0.,visit_wait=0.)
            if n.get('activity')=='repair':n['activity']=None
        self.job=None;self.next_scan=now+.5;self.reason='retry' if retry else 'idle'

    def snapshot(self):
        now=self.world.clock()
        if now>=self.pending_at:
            self.pending=sum(1 for _ in self.targets());self.pending_at=now+1.
        j=self.job
        phase=('planning' if j.get('search') else 'return' if j['phase']=='return' else
               'walking' if j['path'] or j['legs'] else 'repairing') if j else self.reason
        transport=self.transport;target=transport.target
        if not j and transport.phase!='idle':phase=transport.phase
        site={}
        duration=WORK_SECONDS
        if self.rebuild_site:
            site['rebuild']=self.rebuild_site
            duration=REBUILD_SECONDS
            if j and 'obstructed' in j:phase='waiting'
        if transport.phase=='excavating':
            site['crater']={k:target['job'][k] for k in ('x','z','radius','surface')}
            site['aggregate']=.6*max(0.,min(1.,(transport.dig_time/DIG_SECONDS-.28)/.56))
            if transport.dig_wait:phase='waiting'
        elif j and j.get('target') and j['target']['source']=='crater':
            site['crater']={k:j['target']['job'][k] for k in ('x','z','radius','surface')}
            if j.get('excavated')==j['part']:site['aggregate']=.6+.4*min(1.,j['work']/WORK_SECONDS)
            if j.get('quiet_since') is not None or j.get('evading'):phase='waiting'
        return {'phase':phase,'worker':j['slot'] if j else None,'building':j['building'] if j else target['building'] if target else None,
                'part':j['part'] if j else target['part']['id'] if target else None,'pending':self.pending,
                'vehicle':transport.car['id'] if transport.car else None,'crew':[-620,-621] if transport.car else [],
                'progress':min(1.,j['work']/duration) if j and phase in ('repairing','waiting') else 0.,**site}

    def search(self,j,n,leg,now):
        p=n['position']
        if leg['kind']=='part':
            target=self.target(j)
            if target is None:return False
            part=self.navigation_part(target);center=[b+s/2 for b,s in zip(*part['bounds'])]
            options={'part':part,'precision':.25 if part.get('repairRoute') else STEP}
        else:
            center=leg['goal'];options={'destination':center,'exact':True,'precision':STEP}
        # The six residents live in the west village. Distant lamps and the
        # workshop must remain eligible, with the same bounded A* node budget.
        options['max_distance']=max(MAX_DISTANCE,math.hypot(center[0]-p[0],center[2]-p[2])+3.)
        if n.get('maintenanceRole'):options['people']=crew_detours(self.world,n,boarding=j['phase']=='return')
        j.update(search=navigation_route(self.world,p,**options),search_at=now,path=[])
        return True

    def next_leg(self,j,n,now):
        while j['legs']:
            leg=j['legs'].pop(0)
            if (j['phase']=='return' and leg['kind']=='destination' and
                    math.dist(n['position'],leg['goal'])<.035):
                # Retracing the approach normally ends right at the van.
                # Avoid a redundant worker request for a zero-length walk.
                continue
            if leg['kind']=='verified':
                if not leg['path']:continue
                j['path']=[p[:] for p in leg['path']];return
            if self.search(j,n,leg,now):return
        j['search']=None

    def hospital_exit_legs(self,p):
        medical=getattr(self.world,'medical',None)
        if not medical or not medical.station or not getattr(medical,'interior_profile',None):return []
        b,s=medical.station['bounds'];origin=medical.station['origin'];layout=medical.interior_profile['layout']
        if not b[0]<=p[0]<=b[0]+s[0] or not b[2]<=p[2]<=b[2]+s[2]:return []
        if p[1]<=origin[1]+layout['levels'][0]+.4:return []
        closest=None
        for points in layout['routes'].values():
            path=[[round(v+origin[i],5) for i,v in enumerate(q)] for q in points]
            for i,q in enumerate(path):
                if abs(q[1]-p[1])>.3:continue
                distance=math.dist(p,q)
                if closest is None or distance<closest[0]:closest=(distance,i,path)
        if closest is None:return []
        _,index,path=closest
        return [{'kind':'destination','goal':path[index]},
                {'kind':'verified','path':path[:index+1][::-1]}]

    def hospital_legs(self,n,target):
        part=target['part'];medical=getattr(self.world,'medical',None)
        route=medical.repair_route(part) if medical and hasattr(medical,'repair_route') and target['source']=='service' else []
        if not route:return []
        p=n['position'];floor=part.get('floorHeight',route[-1][1])
        # Once on the target storey use a local supported approach, avoiding
        # a needless trip downstairs between neighbouring damaged objects.
        if abs(p[1]-floor)<=.4 and horizontal_distance(p,part)<18.:return []
        choices=[i for i,q in enumerate(route) if abs(q[1]-floor)<=.4]
        if choices:
            close=[i for i in choices if horizontal_distance(route[i],part)<=2.2]
            index=min(close) if close else min(choices,key=lambda i:(horizontal_distance(route[i],part),i))
            route=route[:index+1]
        legs=[]
        if abs(p[1]-route[0][1])>.4:
            # An interrupted visit may start upstairs. Join a measured route
            # on that same floor and walk it backwards before changing floors.
            legs.extend(self.hospital_exit_legs(p))
        legs.extend([{'kind':'destination','goal':route[0]},{'kind':'verified','path':route}])
        return legs

    def plan_target(self,j,n,target,now):
        part=target['part']
        n['repairJob']=part['id']
        j.update(part=part['id'],building=target['building'],target=target,phase='repair',search=None,
                 path=[],legs=self.hospital_legs(n,target)+[{'kind':'part'}],work=0.,blocked=0.,replans=0,quiet_since=None)
        j.pop('crew_wait',None)
        self.next_leg(j,n,now)

    def return_home(self,n,now):
        j=self.job
        if not j:return
        self.clear_rebuild(j.get('building'))
        # These points were actually walked with live support/collision checks.
        # Retracing them keeps upper-floor workers on the verified stairs.
        # A route walked through rubble may now cross solid walls.
        path=[] if j.get('target') and j['target'].get('rebuild') and j['completed'] else [
            p[:] for p in reversed(j['walked'])]
        j.update(part=None,building=None,target=None,phase='return',search=None,path=path,
                 legs=self.hospital_exit_legs(path[-1] if path else n['position'])+
                      [{'kind':'destination','goal':n['home'][:]}],work=0.,blocked=0.,replans=0)
        n['repairJob']='return'
        if not path:self.next_leg(j,n,now)

    def continue_nearby(self,n,now):
        j=self.job;previous=j['target'];p=n['position']
        if j['completed']>=8:self.return_home(n,now);return
        choices=[]
        for target in self.targets():
            part=target['part']
            if target['source']!=previous['source']:continue
            if self.heavy_patch(target) and n in self.transport.members:continue
            if target['source'] not in ('street','construction','crater','world') and target['building']!=previous['building']:continue
            if not self.ready(target,now):continue
            if now<self.worker_retry.get((part['id'],n['slot']),0.):continue
            if part.get('floorHeight') is not None and abs(part['floorHeight']-p[1])>.45:continue
            distance=horizontal_distance(p,part)
            if distance<12.:choices.append((not self.road_hole(target),distance,part['id'],target))
        if choices:self.plan_target(j,n,min(choices,key=lambda row:row[:3])[3],now)
        else:self.return_home(n,now)

    def fail(self,n,now,delay=15.):
        j=self.job
        if j['phase']=='return':self.cancel(now,False);return
        self.clear_rebuild(j.get('building'))
        self.retry[j['part']]=now+delay
        self.worker_retry[(j['part'],j['slot'])]=now+max(18.,delay)
        self.continue_nearby(n,now)

    def schedule(self,now):
        w=self.world;j=self.job
        if j:
            n=self.worker()
            if not n or n['life']!=j['life']:
                self.cancel(now);return
            target=self.target(j)
            crater=target and target['source']=='crater'
            if (crater and now<n.get('vehicleEvadeUntil',0.) and n['hp']>0
                    and not n.get('medicalState') and n.get('vehicleDownAt') is None):
                j['evading']=True
                return
            if not self.available(n,now):self.cancel(now);return
            # A second impact invalidates the old approach and work.
            if j.get('part') and (not target or (crater and now<target['job']['ready'])):
                self.return_home(n,now);return
            if crater and j.pop('evading',False):
                # Rejoin the rim from the actual dodge position.
                j['legs']=[]
                j['quiet_since']=now
                self.search(j,n,{'kind':'part'},now)
            search=j.get('search')
            if search:
                search.advance()
                if search.done:
                    j['search']=None
                    if search.path is None:self.fail(n,now);return
                    j['path']=list(search.path)
                elif now-j['search_at']>24.:
                    self.fail(n,now)
            return
        if now<self.next_scan:return
        self.next_scan=now+1.
        if not w.players:self.reason='idle';return
        self.expire_retries(now)
        targets=list(self.targets());self.pending=len(targets);self.pending_at=now+1.
        workers=[n for n in w.village.npcs if self.available(n,now)]
        if not workers:self.reason='no-worker';return
        # Cap candidate/worker comparisons per scan; rotate over large scenes.
        if targets:
            start=self.scan_cursor%len(targets);targets=(targets[start:]+targets[:start])[:128]
            self.scan_cursor=start+len(targets)
        choices=[]
        for target in targets:
            part=target['part']
            if not self.ready(target,now):continue
            for n in workers:
                if now<self.worker_retry.get((part['id'],n['slot']),0.):continue
                distance=horizontal_distance(n['position'],part)
                floor=part.get('floorHeight',n['position'][1])
                score=distance+5.*abs(n['position'][1]-floor)+(2. if part.get('furniture') else 0.)
                choices.append((score,part['id'],n['slot'],target,n))
        if not choices:self.reason='waiting' if self.pending else 'idle';return
        _,_,_,target,n=min(choices,key=lambda row:row[:3])
        n.pop('navPlan',None);n.pop('navRetry',None)
        n.update(visit_index=-1,visit_elapsed=0.,visit_wait=0.,activity=None,socialPartner=None,socialUntil=0.,dialogue=None)
        self.job={'slot':n['slot'],'life':n['life'],'walked':[n['position'][:]],'completed':0}
        self.plan_target(self.job,n,target,now)

    def open_doors(self,p,q,now):
        open_navigation_doors(self.world,p,q,now)

    def repair(self,target):
        w=self.world;part=target['part']
        if target['source']=='ruin':
            from fire_sites import rebuild
            return rebuild(w,target['building'],w.clock(),by_crew=True)
        if target['source']=='service':return w.service_damage.repair_parts(target['service'],[part])
        if target['source']=='world':return w.world_damage.repair(part['id'])
        if target['source']=='street':return w.repair_street_furniture(part['id'])
        if target['source']=='construction':return w.repair_construction_fence(part['id'])
        if target['source']=='crater':return w.repair_crater(target['job']['id'])
        if target['building'] in getattr(w,'house_fires',()):return False
        if not w.village.structure.rows[target['building']]['hp']:
            from house_fire import rebuild
            return rebuild(w,target['building'])
        # The ordinary village shares the same safe-rebuild rule as manual R.
        from free_world import block_bounds
        boxes=[block_bounds(b) for b in w.blocks.values() if b.get('hp',100)>0]
        boxes.extend(w.body_box(r['position'],1.12 if r.get('stance')=='crouch' else 1.6)
                     for r in [*w.players.values(),*w.village.npcs] if r.get('hp',100)>0 and not r.get('vehicle'))
        if part['stage']>=4 and (any(prism_overlap(*box,part) for box in boxes) or w.traffic.build_blocked(*part['bounds'])):return False
        w.village.structure.repair(part);w.clear_impacts([part['id']]);w.revision+=1
        return True

    def can_work(self,n,target):
        # Recheck visibility and the exact floor against live geometry at the
        # beginning and end of work; a newly built wall cannot be bypassed.
        return FootRoute(self.world,n['position'],part=self.navigation_part(target),allow_doors=False,goal_only=True).goal(n['position'])

    def step(self,n,now,dt):
        if self.transport.actor_step(n,now,dt):return True
        j=self.job;w=self.world
        if not j or n['slot']!=j['slot']:return False
        if j.get('evading') and now<n.get('vehicleEvadeUntil',0.):return True
        if n['life']!=j['life'] or not self.available(n,now):self.cancel(now);return False
        n.update(activity=None,velocity=[0.,0.,0.],moving=False,stance='walk')
        if j['search']:return True
        p=n['position']
        if j['path']:
            goal=j['path'][0];dx=goal[0]-p[0];dz=goal[2]-p[2];dist=math.hypot(dx,dz)
            # Reach the measured work position exactly. Even a few mm
            # short can fail the final reach check on every retry.
            last_work_step=j['phase']=='repair' and len(j['path'])==1 and not j['legs']
            if dist<(.000001 if last_work_step else .035) and abs(goal[1]-p[1])<.07:
                j['path'].pop(0)
                if j['phase']!='return' and math.dist(j['walked'][-1],p)>.025:j['walked'].append(p[:])
                return True
            if dist<1e-6:self.fail(n,now);return True
            if fire_step(w,n,now,dt,goal,fixed=True) is not None:return True
            amount=min(dist,dt*1.35,.10);q=[p[0]+dx*amount/dist,0.,p[2]+dz*amount/dist]
            q[1]=w.village.walk_height(q[0],q[2],p[1])
            mid=[(a+b)/2 for a,b in zip(p,q)];mid[1]=w.village.walk_height(mid[0],mid[2],p[1])
            self.open_doors(p,q,now)
            occupied=[r for r in [*w.players.values(),*w.village.npcs] if r is not n and r.get('hp',100)>0 and not r.get('vehicle')]
            blocked=any(abs(v[1]-p[1])>.301 or w.terrain.water(v[0],v[2])>max(0.,v[1]+.05) or w.blocked(v) or
                        any(abs(v[1]-r['position'][1])<1.1 and math.hypot(v[0]-r['position'][0],v[2]-r['position'][2])<.62 for r in occupied)
                        for v in (mid,q))
            if blocked:
                j['blocked']+=dt
                if j['blocked']>2.:
                    j['replans']+=1;j['blocked']=0.
                    if j['replans']>=2:self.fail(n,now)
                    elif j.get('target') and j['target']['source']=='crater':
                        # A stopped car can occupy the old waypoint. Any
                        # accessible section of the rim is a valid goal.
                        j['legs']=[]
                        self.search(j,n,{'kind':'part'},now)
                    else:
                        # Detour only to the next measured waypoint, keeping
                        # the remaining stair route and its supported heights.
                        remaining=j['path'];j['legs'].insert(0,{'kind':'verified','path':remaining})
                        self.search(j,n,{'kind':'destination','goal':goal},now)
                return True
            n.update(position=q,yaw=math.atan2(-dx,-dz),velocity=[(q[i]-p[i])/dt for i in range(3)],moving=True,navSafe=q[:])
            j['blocked']=0.;return True
        if j['legs']:
            self.next_leg(j,n,now);return True
        if j['phase']=='return':self.cancel(now,False);return True
        target=self.target(j)
        if target is None:self.return_home(n,now);return True
        if (now<self.quiet.get(j['building'],0.) or
                target['source']=='crater' and (now<target['job']['ready'] or not w.crater_clear(target['job']['id']))):
            # Brief traffic interruptions pause a road patch. A new blast
            # restarts the quiet period and invalidates all prior work.
            if not self.road_hole(target) or now<target['job']['ready']:j['work']=0.
            if j['quiet_since'] is None:j['quiet_since']=now
            # Repeated gunfire in one large building must not hold the only
            # crew forever while unrelated street fixtures remain broken.
            if now-j['quiet_since']>=12.:self.fail(n,now)
            return True
        if (j['work']==0. or j['quiet_since'] is not None) and not self.can_work(n,target):self.fail(n,now);return True
        j['quiet_since']=None
        if j['work']==0. and self.transport.members and n is self.transport.members[0]:
            helper=self.transport.members[1]
            if helper in w.village.npcs and self.available(helper,now) and math.dist(helper['position'],p)>2.6:
                # Give the second worker a short chance to round the car and
                # join the task. An obstructed helper cannot halt all repairs.
                j.setdefault('crew_wait',now)
                if now-j['crew_wait']<8.:return True
        part=target['part'];b,s=part['bounds']
        if w.blocked(p) or (part.get('floorHeight') is not None and abs(p[1]-part['floorHeight'])>.45):self.fail(n,now);return True
        n['yaw']=math.atan2(p[0]-b[0]-s[0]/2,p[2]-b[2]-s[2]/2)
        if target.get('rebuild'):
            base,size=w.fire_sites[target['building']]['bounds']
            n['yaw']=math.atan2(p[0]-base[0]-size[0]/2,p[2]-base[2]-size[2]/2)
            if not self.advance_rebuild(n,target,now,dt):return True
        n['activity']='repair';n['roadRepair']=self.road_hole(target);j['work']+=dt
        if j['work']<(REBUILD_SECONDS if target.get('rebuild') else WORK_SECONDS):return True
        if not self.can_work(n,target) or not self.repair(target):self.fail(n,now);return True
        if self.road_hole(target):self.clearing=(target['job'],now+5.)
        if target.get('rebuild'):self.rebuild_attempts.pop(target['building'],None)
        self.pending=max(0,self.pending-1);j['completed']+=1
        self.continue_nearby(n,now)
        return True
