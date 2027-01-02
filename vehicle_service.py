"""Bounded fictional recovery service and roadside fuel station."""
import heapq
from itertools import chain
import math
import time
from service_damage import init_service_health, service_health, station_ready, part_group, closed_for_fire
from village_structure import BUILDING_LAYOUT

CELL=3.
MARGIN=1.30
SPATIAL_BIN=8.
PICKUP_WAIT=22.
PARKING_GRACE=35.
LOAD_SECONDS=3.
UNLOAD_SECONDS=3.
REPAIR_SECONDS=8.
MAX_DRIVER_GENERATION=2

def unattended(c):
    """Only unstaffed, stationary road cars fit the service flatbed."""
    return (c.get('npc') is False and c.get('owner') is None and c.get('passenger') is None
            and not (c.get('serviceState') or c.get('towed') or c.get('constructionMachine')
                     or c.get('kind')=='tank' or c.get('maintenanceService') or c.get('serviceMachine') or c.get('fireEngine')
                     or c.get('publicBus') or c.get('patrolDriverOut') or c.get('patrolTarget')
                     or c.get('custodySlot') is not None or c.get('eventDriver') or c.get('eventPassenger')
                     or c.get('trafficStop') or c.get('airborne') or c.get('contactVelocity'))
            and c.get('sinkingAt') is None and c.get('fireAt') is None
            and c.get('driverDisabledAt') is None and c.get('hp',0)>0 and abs(c['speed'])<.2)


def parked_in(c,bays):
    """Test the actual hull, allowing a small bumper/paint overhang."""
    from free_traffic import footprint
    x,y,z=c['position']
    for bay in bays:
        bx,by,bz=bay['position']
        width,_,length=bay['size']
        if abs(y-by)>.65 or abs(x-bx)>2. or abs(z-bz)>2.:continue
        co,si=math.cos(bay['yaw']),math.sin(bay['yaw'])
        local=[(x-bx)*co-(z-bz)*si,0.,(x-bx)*si+(z-bz)*co]
        hull=footprint(local,c['yaw']-bay['yaw'],c)
        if all(abs(u)<=width/2+.18 and abs(v)<=length/2+.25 for u,v in hull):
            return bay
    return None


def driver_index(c):
    return c['driverIndex'] if 'driverIndex' in c else int(c['id'].rsplit('-',1)[1])

def assign_replacement_driver(village,c):
    """Keep retired drivers on foot and allocate from a bounded reserve."""
    index=driver_index(c)
    used={c.get('driverGeneration',0)}
    used.update((-n['slot']-200-index)//11 for n in village.npcs if n.get('driverCar')==c['id'])
    generation=next((g for g in range(MAX_DRIVER_GENERATION+1) if g not in used),None)
    if generation is not None:
        roster=(1,14,5,18,3,13,4,16,2,15,6)
        c.update(driverGeneration=generation,driverAway=False,
                 avatar={**c['avatar'],'model':roster[(index-1+generation*4)%len(roster)]})

def overlap_box(a,s,b,t):
    return all(x<y+v and x+u>y for x,u,y,v in zip(a,s,b,t))

def yaw_to(a,b):
    return math.atan2(a[0]-b[0],a[2]-b[2])

def station_at(x,z,native_profiles=None):
    native_profiles=native_profiles or {}
    fits={key:native_profiles.get(key,BUILDING_LAYOUT['service'][key]) for key in ('fuel','workshop')}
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
    workshop=fits['workshop']
    w,h,d=workshop['size'];cx,_,cz=workshop['center'];floor=workshop['floor']
    roof=.38;wall_top=h-roof;opening=min(wall_top-.05,workshop['openingHeight'])
    # These are physics/damage envelopes, not additional rendered architecture.
    add('shop-floor',[cx,floor/2,cz],[w,floor,d],'#aaaeb1',False)
    add('shop-back',[cx+w/2-.5,wall_top/2,cz],[.40,wall_top,d-.4],'#dedbd3')
    for i,pz in enumerate((cz-d/2+.30,cz+d/2-.30)):
        add('shop-side-'+str(i),[cx,wall_top/2,pz],[w-.6,wall_top,.36],'#d9d9d4')
    add('shop-roof',[cx,h-roof/2,cz],[w,roof,d],'#788187')
    add('shop-fascia',[cx-w/2,(opening+wall_top)/2,cz],[.22,wall_top-opening,d],'#b82e29')
    add('price-pole',[-10,1.85,-10],[.26,3.7,.26],'#b5b8b8')
    add('price-board',[-10,3.7,-10],[.30,1.8,2.1],'#263a43')
    for item in workshop.get('furniture',[]):
        a,b,c=item['center'];w0,h0,d0=item['size']
        parts.append({**item,'id':'fuel:shop-prop-'+str(item['index']),'kind':'service-station','bounds':[[x+a-w0/2,b,z+c-d0/2],[w0,h0,d0]],'hp':100,'color':'#888888','solid':True})
    lane=workshop.get('bayZ',cz)
    native=workshop.get('nativeOnly')
    # The repair lane follows a measured native entrance where available.
    # If the asset has no driveable bay, service takes place on the existing
    # exterior forecourt, rather than inventing a garage opening.
    bay_x=workshop.get('bayX',cx-.5) if native else 7.
    if native and not workshop.get('driveable',False):
        bay_x=0.;lane=max(3.2,min(cz,9.5))
    drop_x=-4.5 if native and not workshop.get('driveable',False) else 0.
    # Park nose out along the road-facing edge. The old row crossed the
    # winch/drop lane and could disable every recovery with one parked car.
    for i in range(5):
        add('bay-line-'+str(i),[-12.1,.058,-8.2+i*2.7],[5.6,.012,.075],'#ecebe0',False)
    x_max=max(12.,cx+w/2+.3);z_max=max(11.5,cz+d/2+.3)
    if native:
        # Keep the ground apron aligned to the larger real model footprint.
        parts[0]['bounds']=[[x-15.,0.,z-11.5],[x_max+15.,.05,z_max+11.5]]
    return {'id':'fuel-service','origin':[x,0.,z],'bounds':[[x-15.,0.,z-11.5],[x_max+15.,max(5.3,h),z_max+11.5]],
            'home':[x-9.,.085,z+max(9.,lane+3.)],'drop':[x+drop_x,.085,z+lane],'bay':[x+bay_x,.085,z+lane],
            'driveway':[0.,.085,z+lane],'parts':parts,'modelFit':fits}

def choose_station(world):
    # Existing builds and terrain are not overwritten. If all candidate
    # parcels are occupied, disable the service instead of deleting objects.
    occupied=[r['bounds'] for r in world.solid_rows() if r.get('kind')!='street-furniture']
    # Site reservations must not move when a lamp or signal is destroyed.
    occupied.extend(r['bounds'] for r in getattr(world,'street_furniture',{}).values())
    from free_world import block_bounds
    occupied.extend(block_bounds(b) for b in world.blocks.values())
    fire=getattr(world,'_reserved_fire_station',None)
    if fire:occupied.append(fire['bounds'])
    # Dynamic workshop and taxi parcels must both clear the military road.
    approach=world.terrain.doc.get('frontier',{}).get('sites',{}).get('base',{}).get('approach')
    if approach:occupied.append(approach)
    preferred=(78.,60.,96.,114.,45.)
    # Original GLB footprints and the new traffic poles can rule out all
    # five legacy plots. Search additional bounded positions alongside the
    # hotel road before disabling the station. No scenery is overwritten.
    candidates=[(18.,z) for z in preferred]
    candidates.extend((18.+dx,float(z)) for dx in (0.,2.,4.,6.,8.) for z in range(66,133,2) if dx or z not in preferred)
    first_free=None
    for x,z in candidates:
        s=station_at(x,z,getattr(world,'native_buildings',{}).get('service'));b,t=s['bounds']
        if any(b[i]<-149.5 or b[i]+t[i]>149.5 for i in (0,2)):continue
        if any(overlap_box(b,t,p,d) for p,d in occupied):continue
        samples=[(xx,zz) for xx in (b[0],b[0]+t[0]/2,b[0]+t[0]) for zz in (b[2],b[2]+t[2]/2,b[2]+t[2])]
        if any(world.terrain.height(xx,zz)>.10 or world.terrain.water(xx,zz)>0 for xx,zz in samples):continue
        if first_free is None:first_free=s
        parking=choose_taxi_parking(world,s,occupied)
        if parking:
            s['taxiParking']=parking
            return s
    # Existing player builds may leave room for the service but not for a
    # separate taxi apron. Keep the service, without painting an occupied bay.
    return first_free

def choose_taxi_parking(world,station,occupied):
    """Reserve a real side apron, including its unobstructed road connection.

    The native workshop can be much larger than the source-only shell. The
    stand follows its measured outer edge and the tow loading lane instead of
    keeping a second, unrelated hotel coordinate in the renderer.
    """
    from free_traffic import car_bounds,vehicle_dimensions,vehicle_solid_intersects,service_vehicle_shape
    taxi=world.traffic.cars.get('car-11')
    if not taxi:return None
    width,height,length=vehicle_dimensions(taxi)
    pad_width=max(5.1,width+2.6);pad_length=max(7.1,length+2.)
    fit=station['modelFit']['workshop'];origin=station['origin']
    center_x=origin[0]+fit['center'][0]
    rear=origin[2]+fit['center'][2]+fit['size'][2]/2
    tow=service_vehicle_shape(world,'tow-service');tb,ts=car_bounds(station['home'],math.pi/2,tow)
    rear=max(rear,station['bounds'][0][2]+station['bounds'][1][2],tb[2]+ts[2]+.8,
             station['bay'][2]+3.2,station['drop'][2]+3.2)
    roads=[r for r in world.terrain.doc.get('roads',[]) if r['id'] in ('hotel-south','hotel-link')]
    obstacles=[{'bounds':box} for box in occupied]+[p for p in station['parts'] if p['solid']]
    parked=[car_bounds(c['position'],c['yaw'],c) for c in world.traffic.cars.values() if c is not taxi]
    for extra in (0.,2.,4.,6.,8.,10.,12.):
        z=rear+.8+pad_width/2+extra
        road=next(((r,a,b) for r in roads for a,b in zip(r['points'],r['points'][1:])
                   if min(a[1],b[1])<=z<=max(a[1],b[1]) and abs(b[1]-a[1])>.001),None)
        if not road:continue
        r,a,b=road;road_x=a[0]+(b[0]-a[0])*(z-a[1])/(b[1]-a[1]);edge=road_x+r['width']/2
        far=center_x+pad_length/2
        if center_x-pad_length/2<=edge:continue
        box=[edge,0.,z-pad_width/2];size=[far-edge,max(3.,height+.3),pad_width]
        if any(box[i]<-149.5 or box[i]+size[i]>149.5 for i in (0,2)):continue
        if any(overlap_box(box,size,*bounds) for bounds in occupied+parked+[station['bounds'],[tb,ts]]):continue
        nx=max(1,math.ceil(size[0]/2));nz=max(1,math.ceil(size[2]/2))
        samples=[(box[0]+size[0]*i/nx,box[2]+size[2]*j/nz) for i in range(nx+1) for j in range(nz+1)]
        levels=[world.terrain.height(x,zz) for x,zz in samples]
        if max(levels)>.10 or max(levels)-min(levels)>.035 or any(world.terrain.water(x,zz)>0 for x,zz in samples):continue
        ground=max(levels);position=[center_x,ground+.085,z];entry=[road_x,ground+.085,z]
        # Include the full vehicle hull as it crosses the verge; a clear
        # centre point is not enough for the native SUV or a nearby lamp.
        steps=max(1,math.ceil((center_x-road_x)/.65))
        approach=[[road_x+(center_x-road_x)*i/steps,ground+.085,z] for i in range(steps+1)]
        if any(vehicle_solid_intersects(p,math.pi/2,o,taxi) for o in obstacles for p in approach):continue
        pickup=[center_x,ground,z+width/2+.65]
        if any(overlap_box([pickup[0]-.35,ground,pickup[2]-.35],[.7,1.8,.7],*bounds) for bounds in occupied):continue
        box[1]=ground
        return {'id':'workshop-taxi','position':position,'yaw':math.pi/2,'size':[pad_width,.074,pad_length],
                'bounds':[box,size],'ground':ground,'entry':entry,'pickup':pickup}
    return None

def last_service_row(terrain):
    return math.floor((getattr(terrain,'doc',{}).get('south',150.)-6.)/CELL)


class RecoveryGrid:
    """Lazy, incremental A* with bounded work per server poll."""
    def __init__(self,world,parts,width=2.5,length=6.6,height=2.65,*,extra=()):
        self.south=getattr(world.terrain,'doc',{}).get('south',150.)
        self.last_z=last_service_row(world.terrain)
        self.terrain=world.terrain;self.blocked=set();self.cache={};self.edges={};self.bins={}
        self.width=width;self.length=length;self.height=height;self.margin=min(MARGIN,width/2+.05)
        from village_structure import prism_overlap
        from free_traffic import SolidIndex
        self.overlap=prism_overlap
        # A service vehicle needs a route through a small part of the world.
        # Keep the existing spatial index and bin only the parked vehicles.
        # Requests running in the worker still accept a standalone row list.
        self.static=parts if isinstance(parts,SolidIndex) else None
        self.live=getattr(world,'_simulation_active',False)
        self.static_bins={}
        self.extent=math.hypot(width,length)/2+.2
        # A six-storey building can have thousands of parts covering the
        # same road grid cell. The immutable heightfield is identical for
        # every part at that cell, so sample it only once during construction.
        ground={}
        for part in (extra if self.static is not None else chain(parts,extra)):
            b,s=part['bounds']
            # Keep exact obstacle geometry for directional segment checks.
            extent=self.extent
            for i in range(math.floor((b[0]-extent)/SPATIAL_BIN),math.floor((b[0]+s[0]+extent)/SPATIAL_BIN)+1):
                for j in range(math.floor((b[2]-extent)/SPATIAL_BIN),math.floor((b[2]+s[2]+extent)/SPATIAL_BIN)+1):
                    self.bins.setdefault((i,j),[]).append(part)
            # Floors and high canopy roofs are not obstacles to a truck.
            for i in range(max(-48,math.ceil((b[0]-self.margin)/CELL)),min(48,math.floor((b[0]+s[0]+self.margin)/CELL))+1):
                for j in range(max(-48,math.ceil((b[2]-self.margin)/CELL)),min(self.last_z,math.floor((b[2]+s[2]+self.margin)/CELL))+1):
                    cell=(i,j)
                    if cell not in ground:ground[cell]=self.terrain.height(i*CELL,j*CELL)
                    y=ground[cell]
                    if b[1]+s[1]>y+.205 and b[1]<y+.205+height:self.blocked.add((i,j))
    def static_parts(self,x,y,z):
        # Cache only the cells touched by A*. Include the complete rotated
        # chassis at both extremes of each elevation band. Order and exact
        # prism checks are preserved, even at grid and storey boundaries.
        from free_traffic import nearby_collision_volume
        i,j,k=math.floor(x/SPATIAL_BIN),math.floor(z/SPATIAL_BIN),math.floor(y/4.)
        key=(i,j,k)
        rows=self.static_bins.get(key)
        if rows is None:
            r=self.extent;span=SPATIAL_BIN+2*r
            rows=nearby_collision_volume(self.static,[i*SPATIAL_BIN-r,k*4.,j*SPATIAL_BIN-r],
                                         [span,4.+self.height,span],.001)
            self.static_bins[key]=rows
        return rows
    def point(self,n):
        x,z=n[0]*CELL,n[1]*CELL
        return [x,self.terrain.height(x,z)+.085,z]
    def open(self,n):
        if n in self.cache:return self.cache[n]
        i,j=n
        if n in self.blocked or abs(i)>48 or not -48<=j<=self.last_z:return False
        x,z=i*CELL,j*CELL;y=self.terrain.height(x,z)
        if self.static is not None:
            for part in self.static_parts(x,y+.205,z):
                b,s=part['bounds']
                if (b[0]-self.margin<=x<=b[0]+s[0]+self.margin and
                    b[2]-self.margin<=z<=b[2]+s[2]+self.margin and
                    b[1]+s[1]>y+.205 and b[1]<y+.205+self.height):
                    self.blocked.add(n)
                    return False
        good=self.terrain.water(x,z)<=max(0.,y+.04)
        if good:
            for a,b in ((2,0),(-2,0),(0,2),(0,-2)):
                if abs(self.terrain.height(x+a,z+b)-y)>.66 or self.terrain.water(x+a,z+b)>max(0.,y+.06):good=False;break
        self.cache[n]=good;return good
    def clear(self,p,yaw):
        a,b=abs(math.cos(yaw)),abs(math.sin(yaw))
        width=self.width*a+self.length*b;length=self.width*b+self.length*a
        x,y,z=p
        if abs(x)+width/2>149.5 or z-length/2< -149.5 or z+length/2>self.south-.5:return False
        if self.terrain.water(x,z)>max(0.,y+.05):return False
        box=[x-width/2,y+.12,z-length/2];size=[width,self.height,length]
        # Most candidates in a hospital bin are on other storeys or outside
        # this hull. Cheap enclosing-box rejection before exact prism SAT.
        ax,ay,az=box;ex,ey,ez=ax+width,ay+self.height,az+length
        nearby=self.bins.get((math.floor(x/SPATIAL_BIN),math.floor(z/SPATIAL_BIN)),())
        if self.static is not None:nearby=chain(nearby,self.static_parts(x,ay,z))
        for o in nearby:
            (bx,by,bz),(sx,sy,sz)=o['bounds']
            if ex<=bx or ey<=by or ez<=bz or ax>=bx+sx or ay>=by+sy or az>=bz+sz:continue
            if self.overlap(box,size,o):return False
        return True
    def segment(self,a,b,yaw=None):
        d=math.hypot(a[0]-b[0],a[2]-b[2]);angle=yaw_to(a,b) if yaw is None else yaw
        n=max(1,math.ceil(d/.65))
        prev=a[1]
        for i in range(n+1):
            t=i/n;x=a[0]+(b[0]-a[0])*t;z=a[2]+(b[2]-a[2])*t;y=self.terrain.height(x,z)+.085
            if abs(y-prev)>.40 or not self.clear([x,y,z],angle):return False
            prev=y
        return True
    def edge(self,a,b):
        key=tuple(sorted((a,b)))
        if key not in self.edges:self.edges[key]=self.segment(self.point(a),self.point(b))
        return self.edges[key]
    def nodes(self,p,r=2):
        i,j=round(p[0]/CELL),round(p[2]/CELL)
        nodes=[(i+a,j+b) for a in range(-r,r+1) for b in range(-r,r+1) if self.open((i+a,j+b))]
        return sorted(nodes,key=lambda n:math.hypot(n[0]*CELL-p[0],n[1]*CELL-p[2]))
    def plan(self,start,goals):
        return RecoverySearch(self,start,goals)

class RecoverySearch:
    def __init__(self,grid,start,goals):
        self.grid=grid;self.goals=set(goals);self.cost={};self.prev={};self.queue=[];self.done=False;self.path=None;self.expanded=0
        if not self.goals:self.done=True;return
        # A replan may start between grid cells. A nearest cell on the
        # opposite side of a wall is not a valid connection.
        starts=grid.nodes(start,2)
        for n in starts:
            p=grid.point(n);cost=math.hypot(start[0]-p[0],start[2]-p[2])/CELL
            if cost>.01 and not grid.segment(start,p):continue
            self.cost[n]=cost;heapq.heappush(self.queue,(cost+self.heuristic(n),cost,n))
            if len(self.cost)>=5:break
        if not self.queue:self.done=True
    def heuristic(self,n):
        return min(math.hypot(n[0]-g[0],n[1]-g[1]) for g in self.goals)
    def advance(self,budget=100,*,time_budget=None):
        if self.done:return
        if time_budget is None and getattr(self.grid,'live',False):time_budget=.004
        deadline=None if time_budget is None else time.perf_counter()+time_budget
        for i in range(budget):
            # Leave the queue intact and resume next tick. Never discard an
            # unfinished path or change any edge's collision validation.
            if i and deadline is not None and time.perf_counter()>=deadline:return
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
                if not self.grid.edge(n,q):continue
                new=cost+(1.414214 if dx and dz else 1.)
                if new>=self.cost.get(q,math.inf):continue
                self.cost[q]=new;self.prev[q]=n
                heapq.heappush(self.queue,(new+self.heuristic(q),new,q))

class TowService:
    def __init__(self,traffic,world):
        self.traffic=traffic;self.world=world;self.station=choose_station(world);self.target=None;self.phase='idle'
        from free_traffic import service_vehicle_shape
        self.collision_shape=service_vehicle_shape(world,'tow-service');self.bodyState={}
        self.parking=[]
        self.unattended_since={}
        self.next_parking_scan=0.
        init_service_health(self)
        self.position=self.station['home'][:] if self.station else [0.,0.,0.]
        self.yaw=math.pi/2;self.speed=0.;self.search=None;self.path=[];self.revision=-1
        self.until=0.;self.retry=0.;self.blockedFor=0.;self.loadFrom=None;self.loadYaw=0.;self.job=0;self.attempts=0;self.returnPending=False;self.reason='idle';self.haulPath=[];self.waitSince=None;self.departures={}
    def solids(self,*,include_ruins=False):
        ruins=() if include_ruins else getattr(getattr(self,'world',None),'building_ruins',())
        return [p for p in self.station['parts'] if p['solid'] and p.get('hp',100)>0
                and (not ruins or part_group(p) not in ruins)] if self.station else []
    def snapshot(self,signal_time=None):
        from free_traffic import recovery_at, vehicle_signals
        from vehicle_dynamics import snapshot_body
        from vehicle_handling import tire_snapshot
        if not self.station:return None
        if signal_time is None:signal_time=self.world.clock()
        return {'id':'tow-service',**service_health(self,self.world.clock()),'position':self.position[:],'yaw':self.yaw,'speed':self.speed,
                **vehicle_signals(getattr(self,'manualCar',None),'tow-service',signal_time),
                **({k:self.manualCar.get(k,0) for k in ('rpm','gear','steer','brake','pitch','roll','slip','engineLoad','shiftSeq','shiftLeft')} if getattr(self,'manualCar',None) else {}),
                'driverSlot':self.manualCar.get('seatSlot') if getattr(self,'manualCar',None) else None,
                'avatar':self.world.players.get(self.manualCar.get('owner'),{}).get('avatar') if getattr(self,'manualCar',None) else None,
                'kind':'tow-service','assetModel':'tow-truck',
                'phase':'manual' if getattr(self,'manualCar',None) else self.phase,'target':self.target,'job':self.job,'reason':self.reason,
                'queued':sum(not c.get('towed') and (recovery_at(c) is not None or
                             self.parking_due(c,signal_time)) for c in self.traffic.cars.values()),
                **self.collision_shape,**snapshot_body(getattr(self,'manualCar',None) or self.bodyState),**tire_snapshot(getattr(self,'manualCar',None) or {})}
    def bounds(self,p=None,yaw=None):
        p=self.position if p is None else p;yaw=self.yaw if yaw is None else yaw
        from free_traffic import car_bounds
        return car_bounds(p,yaw,self.collision_shape)
    def blocks(self,b,s):
        from free_traffic import intersects
        return bool(self.station and not getattr(self,'manualCar',None) and intersects(self.position,self.yaw,(b,s),self.collision_shape))
    def reserved(self,b,s):
        return bool(self.station and (overlap_box(b,s,*self.station['bounds']) or
                    self.station.get('taxiParking') and overlap_box(b,s,*self.station['taxiParking']['bounds'])))
    def start_plan(self,world,destination,now,phase):
        self.phase=phase;self.search=None;self.path=[];self.speed=0.;self.blockedFor=0.;self.reason='planning'
        parts=self.traffic.static(world)
        from free_traffic import car_bounds,nearby_collision_volume
        parked=[{'bounds':car_bounds(c['position'],c['yaw'],c)} for c in self.traffic.cars.values()
                if c['id']!=self.target and not c.get('towed') and abs(c['speed'])<.2 and
                (not c.get('npc') or c.get('parked') or c['hp']<=0 or self.attempts>0)]
        # The wreck is an obstacle for driving, but not for its own winch corridor.
        obstacles=parked[:]
        medical=getattr(self.traffic,'medical',None)
        if medical and medical.station:obstacles.append({'bounds':medical.bounds()})
        if phase=='pickup' and self.target in self.traffic.cars:
            wreck=self.traffic.cars[self.target];obstacles=obstacles+[{'bounds':car_bounds(wreck['position'],wreck['yaw'])}]
        grid=RecoveryGrid(world,parts,extra=obstacles)
        if phase=='pickup':
            from free_traffic import vehicle_solid_intersects
            wreck=self.traffic.cars.get(self.target)
            if not wreck:return
            goals=[]
            for n in grid.nodes(destination,4):
                p=grid.point(n);distance=math.hypot(p[0]-destination[0],p[2]-destination[2])
                if not 5.8<=distance<=10.5:continue
                yaw=yaw_to(destination,p)
                # The winch's short fictional transfer must have an open
                # approach; a wreck inside an inaccessible room waits.
                samples=[[destination[k]+(p[k]-destination[k])*t for k in range(3)] for t in (.20,.4,.6,.8)]
                if any(vehicle_solid_intersects(q,yaw,o) for q in samples
                       for o in chain(parked,nearby_collision_volume(parts,*car_bounds(q,yaw),.001))):continue
                if not grid.clear(p,yaw):continue
                if not self.dynamic_clear(world,p,yaw,None,parts):continue
                goals.append(n)
        else:
            goals=grid.nodes(destination,0)
            if phase in ('haul','checking-haul'):
                goals=[n for n in goals if grid.clear(grid.point(n),math.pi/2)]
        self.search=grid.plan(self.position,goals);self.revision=world.revision
    def dynamic_clear(self,world,p,yaw,ignore=None,parts=None,walkers=True,body=None):
        from free_traffic import car_bounds,nearby_collision_volume
        shape={**self.collision_shape,**(self.bodyState if body is None else body)}
        b,s=car_bounds(p,yaw,shape)
        terrain=self.traffic.terrain
        if (abs(p[0])>146. or not -146.<=p[2]<=getattr(terrain,'doc',{}).get('south',150.)-4.
                or terrain.water(p[0],p[2])>max(0.,p[1]+.05)):return False
        from free_traffic import vehicle_solid_intersects,car_intersects,service_contact,intersects
        for part in nearby_collision_volume(world.solid_rows() if parts is None else parts,b,s,.001):
            if vehicle_solid_intersects(p,yaw,part,shape):return False
        if service_contact(shape,p,yaw,getattr(self.traffic,'medical',None)):return False
        for c in self.traffic.cars.values():
            if c['id']==ignore or c.get('towed'):continue
            if car_intersects(p,yaw,c['position'],c['yaw'],shape,c):return False
        if walkers:
            for r in world.players.values():
                if not r.get('vehicle') and intersects(p,yaw,world.body_box(r['position']),self.collision_shape):return False
            for r in world.village.npcs:
                if r['hp']>0 and not r.get('medicalInCar') and intersects(p,yaw,world.body_box(r['position']),self.collision_shape):return False
        return True
    def move(self,world,dt,parts):
        self.speed=0.
        pace=7.*self.traffic.travel_pace
        remaining=dt*pace
        while self.path and remaining>.001:
            goal=self.path[0];distance=math.hypot(goal[0]-self.position[0],goal[2]-self.position[2])
            if distance<.08:self.path.pop(0);continue
            step=min(.28,distance,remaining);yaw=yaw_to(self.position,goal)
            q=[self.position[k]+(goal[k]-self.position[k])*step/distance for k in range(3)]
            from vehicle_dynamics import suspension_step
            c={**self.collision_shape,**self.bodyState,'position':self.position,'yaw':self.yaw}
            q,body=suspension_step(c,self.traffic.terrain,self.position,q[0],q[2],yaw,step/pace)
            if not self.dynamic_clear(world,q,yaw,self.target if self.phase=='haul' else None,parts,walkers=False,body=body):self.speed=0.;return False
            self.bodyState=body;c.update(body)
            self.speed=self.traffic.pedestrian_contact(world,c,self.position,q,yaw,pace,parts,world.clock())
            self.position=q;self.yaw=yaw;remaining-=step
        return True
    def bed(self):
        from free_traffic import chassis_axes
        axes=chassis_axes(self.yaw,self.bodyState)
        return [self.position[i]+axes[1][i]*.86+axes[2][i]*1.12 for i in range(3)]
    def attach(self,c):
        from vehicle_dynamics import clear_body
        clear_body(c)
        c.update(position=self.bed(),yaw=self.yaw,pitch=self.bodyState.get('pitch',0.),roll=self.bodyState.get('roll',0.),speed=self.speed,towed=True,serviceState='towing')
    def load_clear(self,world,c,yaw,parts):
        from free_traffic import local_point,car_bounds,vehicle_solid_intersects,nearby_collision_volume
        to=local_point(self.position,yaw,0,1.12);to[1]=self.position[1]+.86
        origin=c.get('_wreckRoll',{}).get('origin',c['position'])
        upright={**c,'roll':0.,'pitch':0.,'bodyPhysics':False}
        for t in (0.,.20,.40,.60,.80,1.):
            p=[a+(b-a)*t for a,b in zip(origin,to)];p[1]+=math.sin(math.pi*t)*.35
            a=c['yaw']+math.remainder(yaw-c['yaw'],2*math.pi)*t
            box=car_bounds(p,a,upright)
            if any(vehicle_solid_intersects(p,a,o,upright) for o in nearby_collision_volume(parts,*box,.001)):return False
            if any(o is not c and not o.get('towed') and overlap_box(*box,*car_bounds(o['position'],o['yaw'],o)) for o in self.traffic.cars.values()):return False
            if any(not r.get('vehicle') and r.get('hp',100)>0 and overlap_box(*box,*world.body_box(r['position'])) for r in [*world.players.values(),*world.village.npcs]):return False
        return True
    def scan_parking(self,now):
        # Do not project every vehicle onto every bay on each physics tick.
        # The exit time is authoritative even when the player leaves the area.
        if now<self.next_parking_scan:return
        self.next_parking_scan=now+.5
        pending={}
        for c in self.traffic.cars.values():
            if not unattended(c):continue
            if parked_in(c,self.parking):
                c['abandoned']=None
                continue
            key=c['id']
            since=c.get('abandoned')
            if since is None:since=self.unattended_since.get(key,now)
            pending[key]=since
        self.unattended_since=pending

    def parking_due(self,c,now):
        since=self.unattended_since.get(c['id'])
        return (since is not None and now-since>=PARKING_GRACE and unattended(c)
                and (c.get('abandoned') is None or now-c['abandoned']>=PARKING_GRACE))

    def ready(self,c,now):
        from free_traffic import recovery_at
        if (not c or c.get('owner') is not None or c.get('passenger') is not None or c.get('carpool')
                or c.get('towed') or c.get('serviceState')):
            return False
        wreck=recovery_at(c)
        if wreck is not None:return now-wreck>=PICKUP_WAIT
        # The driver may have returned, or a collision may have pushed
        # this car onto a bay during route planning or before winching.
        return self.parking_due(c,now) and not parked_in(c,self.parking)

    def eligible(self,now):
        from free_traffic import car_bounds,recovery_at
        self.scan_parking(now)
        jobs=[c for c in self.traffic.cars.values()
              if (c.get('explodedAt') is not None or c.get('driverDisabledAt') is not None
                  or c['id'] in self.unattended_since)
              and now>=c.get('towRetryAt',0.) and self.ready(c,now)]
        if not jobs:return []
        # An unattended car in the loading lane must itself be collected
        # first. An occupied lane still prevents unsafe unloading.
        bay=self.station['bay'];drop=self.station['drop']
        lane=([drop[0]-2.,bay[1],bay[2]-3.2],[bay[0]-drop[0]+5.,3.,6.4])
        center=[lane[0][i]+lane[1][i]/2 for i in range(3)]
        blocked=set()
        for c in self.traffic.nearby_cars(center,max(lane[1][0],lane[1][2])/2):
            if overlap_box(*car_bounds(c['position'],c['yaw'],c),*lane):blocked.add(c['id'])
        if blocked:
            jobs=[c for c in jobs if c['id'] in blocked]
            if len(jobs)!=len(blocked):
                self.reason='workshop-lane-occupied'
                return []
        def priority(c):
            wreck=recovery_at(c)
            return (wreck is None,math.dist(self.position,c['position']),
                    self.unattended_since[c['id']] if wreck is None else wreck,c['id'])
        return sorted(jobs,key=priority)
    def dispatch(self,world,now):
        if closed_for_fire(world,'workshop'):return False
        jobs=self.eligible(now)
        if not jobs:return False
        c=jobs[0];self.target=c['id'];self.job+=1;self.attempts=0;self.retry=now
        self.start_plan(world,c['position'],now,'pickup')
        return True
    def cancel(self,world,now):
        c=self.traffic.cars.get(self.target)
        if c and c.get('towed'):return
        if self.ready(c,now):c['towRetryAt']=now+20.
        self.target=None;self.retry=now;self.search=None;self.path=[];self.haulPath=[];self.speed=0.;self.waitSince=None
        # Never drive home just because the first wreck is inaccessible.
        # Start planning the next eligible job from the current position.
        if self.dispatch(world,now):return
        self.returnPending=True;self.start_plan(world,self.station['home'],now,'return')
    def tick(self,world,now,dt,parts):
        self.scan_parking(now)
        if not self.station or getattr(self,'manualCar',None):return
        if self.hp<=0:
            self.speed=0.;self.reason='service-vehicle-disabled'
            return
        c=self.traffic.cars.get(self.target)
        if self.phase=='idle':
            if now<self.retry:return
            if self.dispatch(world,now):return
            if self.returnPending:
                self.attempts=0;self.start_plan(world,self.station['home'],now,'return')
            return
        if self.phase=='return' and self.dispatch(world,now):return
        if self.phase in ('pickup','checking-haul','ready-load'):
            if not self.ready(c,now):
                self.cancel(world,now)
                return
            # A displaced target needs a new approach, not a long-distance winch.
            if self.phase!='pickup' and math.dist(self.position,c['position'])>11.:
                self.start_plan(world,c['position'],now,'pickup')
                return
        if self.phase=='checking-haul':
            self.search.advance(100)
            if not self.search.done:return
            if not self.search.path:
                self.reason='no-haul-route';self.cancel(world,now);return
            self.haulPath=self.search.path;self.search=None
            self.phase='ready-load';self.waitSince=now
        if self.phase=='ready-load':
            yaw=yaw_to(c['position'],self.position)
            if not self.dynamic_clear(world,self.position,yaw,c['id'],parts) or not self.load_clear(world,c,yaw,parts):
                self.reason='loading-area-blocked'
                if now-self.waitSince>6.:self.cancel(world,now)
                return
            if '_wreckRoll' in c:self.traffic.restore_wreck(c)
            self.yaw=yaw;self.loadFrom=c['position'][:];self.loadYaw=c['yaw'];self.reason='loading'
            medical=getattr(world,'medical',None)
            if medical:medical.detach_driver(c)
            if self.parking_due(c,now):
                self.unattended_since.pop(c['id'],None)
                c['parkingPickup']=True
                city=getattr(world,'city_life',None)
                if city:city.vehicle_taken(c)
            self.phase='loading';self.until=now+LOAD_SECONDS;c.update(towed=True,serviceState='loading',driverDefeatedAt=None,driverFlee=False);return
        if self.phase in ('pickup','haul','return'):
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
                self.path=path;self.reason='driving'
            if not self.move(world,dt,parts):
                self.reason='route-blocked'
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
                self.phase='idle';self.reason='idle';self.target=None;self.returnPending=False;return
            if self.phase=='pickup':
                if not c:return self.cancel(world,now)
                # Confirm that a loaded truck can actually get back to the
                # workshop before committing the wreck to the flatbed.
                self.start_plan(world,self.station['drop'],now,'checking-haul');return
            if self.phase=='haul':
                if not self.dynamic_clear(world,self.position,math.pi/2,self.target,parts):
                    self.retry=now+2.;return
                self.yaw=math.pi/2
                if c:self.attach(c)
                self.reason='unloading'
                self.phase='unloading';self.until=now+UNLOAD_SECONDS;self.loadFrom=self.bed();self.loadYaw=self.yaw
                if c:c.update(serviceState='unloading',speed=0.)
                return
        if self.phase=='loading' and c:
            t=max(0.,min(1.,1-(self.until-now)/LOAD_SECONDS));to=self.bed()
            c['position']=[a+(b-a)*t for a,b in zip(self.loadFrom,to)];c['position'][1]+=math.sin(math.pi*t)*.35
            c['yaw']=self.loadYaw+math.remainder(self.yaw-self.loadYaw,2*math.pi)*t
            if now>=self.until:
                self.attach(c);self.phase='haul';self.reason='driving';self.path=self.haulPath;self.haulPath=[];self.search=None;self.attempts=0;self.retry=now;self.blockedFor=0.
            return
        if self.phase=='unloading' and c:
            if closed_for_fire(world,'workshop'):
                self.reason='workshop-blocked';self.until+=dt;return
            bay=self.station['bay'];from free_traffic import car_bounds
            b,s=car_bounds(bay,math.pi/2)
            busy=any(o is not c and overlap_box(b,s,*car_bounds(o['position'],o['yaw'],o)) for o in self.traffic.cars.values())
            busy=busy or any(not r.get('vehicle') and overlap_box(b,s,*world.body_box(r['position'])) for r in world.players.values())
            busy=busy or any(r['hp']>0 and overlap_box(b,s,*world.body_box(r['position'])) for r in world.village.npcs)
            from village_structure import prism_overlap
            busy=busy or any(prism_overlap(b,s,o) for o in parts)
            if busy:self.reason='workshop-blocked';self.until+=dt;return
            self.reason='unloading'
            t=max(0.,min(1.,1-(self.until-now)/UNLOAD_SECONDS))
            c['position']=[a+(b-a)*t for a,b in zip(self.loadFrom,bay)]
            c['yaw']=self.loadYaw+math.remainder(math.pi/2-self.loadYaw,2*math.pi)*t;c['speed']=0.
            if now>=self.until:
                c.update(position=bay[:],yaw=math.pi/2,towed=False,serviceState='repairing',serviceUntil=now+REPAIR_SECONDS)
                self.target=None;self.attempts=0;self.returnPending=True;self.start_plan(world,self.station['home'],now,'return')
            return
    def repair_tick(self,world,c,now):
        if c.get('serviceState')!='repairing' or now<c['serviceUntil']:return
        if closed_for_fire(world,'workshop') or not station_ready(self.station,'workshop'):return
        self.traffic.reset_damage(c)
        # Replacements have distinct stable identities; original drivers stay
        # on foot. Keep the roster finite across repeated destruction cycles.
        return_to_bay=c.get('police') and not c.get('patrol')
        if c.pop('parkingPickup',False) and not c.get('police'):
            # A workshop attendant parks a collected civilian vehicle so
            # the player can find it again without chasing a new NPC driver.
            c['driverAway']=True
            return_to_bay=True
        if c.get('driverAway') and not return_to_bay:assign_replacement_driver(world.village,c)
        if c.get('driverAway') and not return_to_bay:
            # Reuse a nearby former driver if the bounded reserve is exhausted.
            # A distant pedestrian must never be silently deleted or teleported.
            old=next((n for n in world.village.npcs if n.get('driverCar')==c['id'] and not n.get('patrolUnit') and
                      n['hp']>0 and now>=n.get('vehicleDownUntil',0.) and
                      math.dist(n['position'],c['position'])<3.6),None)
            if old:
                serial=-old['slot']-200-driver_index(c)
                c.update(avatar=old['avatar'].copy(),driverGeneration=serial//11,driverAway=False)
                world.village.npcs.remove(old)
        if c.get('driverAway'):
            # A workshop valet returns station cars to parking. The same
            # fallback clears the bay if the driver's reserve is exhausted.
            c['serviceAvatar']={**c['avatar'],'model':3}
        # Use the same obstacle-aware route search for workshop departures.
        c.update(serviceState='departing',npc=True,parked=False,abandoned=None,
                 parkAfterService=bool(c.get('driverAway')),speed=0.)
        self.departures.pop(c['id'],None)
    def departure_plan(self,world,c,parts):
        from free_traffic import car_bounds,vehicle_dimensions
        parked=[{'bounds':car_bounds(o['position'],o['yaw'],o)} for o in self.traffic.cars.values()
                if o is not c and not o.get('towed') and abs(o['speed'])<.2]
        width,height,length=vehicle_dimensions(c)
        grid=RecoveryGrid(world,parts,width,length,height,extra=[*parked,{'bounds':self.bounds()}])
        goals={};approaches={}
        def add_parking(q,yaw,entry):
            if not grid.clear(q,yaw) or self.traffic.occupied(world,c,q,yaw,parts):return
            if entry!=q and not grid.segment(entry,q,yaw):return
            for n in grid.nodes(entry,1):
                if n not in goals and grid.segment(grid.point(n),entry):
                    goals[n]=(c['route'],c['d'],q,yaw)
                    if entry!=q:approaches[n]=entry
                    break
        if c.get('police') and not c.get('patrol'):
            add_parking(c['home'],c['homeYaw'],c['home'])
        if c.get('parkAfterService') and not goals:
            # Line up in front of the marked row. Approaching directly on
            # a diagonal can cut across a neighbouring parked car.
            for bay in self.parking:
                if not bay['id'].startswith('workshop-') or bay['id']=='workshop-taxi':continue
                x,y,z=bay['position']
                add_parking([x,y+.085,z],-math.pi/2,[x-6.,y+.085,z])
            if not goals and not c.get('police'):
                # All spaces occupied: release the car into normal traffic
                # with a real spare driver, never onto an unmarked shoulder.
                assign_replacement_driver(world.village,c)
                if not c.get('driverAway'):
                    c.pop('serviceAvatar',None)
                    c['parkAfterService']=False
        if not c.get('parkAfterService') and not goals:
            driveway=self.station['driveway'];samples=[]
            routes=(c['route'],) if c.get('patrol') or getattr(self.traffic.routes[c['route']],'regional',False) else (2,3)
            for index in routes:
                if index>=len(self.traffic.routes):continue
                route=self.traffic.routes[index]
                for d in range(0,math.ceil(route.length),4):
                    x,z,yaw=route.sample(d)
                    p=[x,world.terrain.height(x,z)+.085,z]
                    samples.append((math.hypot(x-driveway[0],z-driveway[2]),index,d,p,yaw))
            for _,index,d,p,yaw in sorted(samples,key=lambda v:v[0])[:48]:
                if not grid.clear(p,yaw) or self.traffic.occupied(world,c,p,yaw,parts):continue
                for n in grid.nodes(p,1):
                    if not grid.segment(grid.point(n),p):continue
                    goals.setdefault(n,(index,d,p,yaw))
                    break
                if len(goals)>=12:break
        return {'search':grid.plan(c['position'],goals),'goals':goals,'approaches':approaches,'path':None,'goal':None,
                'next':world.clock(),'blocked':0.}
    def depart(self,world,c,step,parts):
        now=world.clock();key=c['id'];state=self.departures.get(key)
        # Let the truck vacate the unloading lane first. This avoids two
        # service vehicles waiting nose-to-nose inside the workshop.
        if self.phase=='return' and math.hypot(self.position[0]-self.station['drop'][0],self.position[2]-self.station['drop'][2])<5. and self.attempts<2:
            c['speed']=0.;return
        if state is None:
            state=self.departure_plan(world,c,parts);self.departures[key]=state
        if state['search']:
            if now+1e-8<state['next']:return
            state['next']=now+.04
            state['search'].advance(72)
            if not state['search'].done:return
            path=state['search'].path;state['search']=None
            if not path:
                state['next']=now+2.;state['path']=None;return
            last=path[-1];node=(round(last[0]/CELL),round(last[2]/CELL))
            state['goal']=state['goals'][node]
            if node in state['approaches']:path.append(state['approaches'][node])
            state['path']=path+[state['goal'][2]]
        if state['path'] is None:
            if now>=state['next']:self.departures.pop(key,None)
            c['speed']=0.;return
        path=state['path']
        if not path:
            index,d,q,yaw=state['goal']
            if self.traffic.occupied(world,c,q,yaw,parts,walkers=False):
                state['blocked']+=step
                if state['blocked']>2.:self.departures.pop(key,None)
                c['speed']=0.;return
            self.traffic.pedestrian_contact(world,c,c['position'],q,yaw,c.get('speed',0.),parts,now)
            parked=c.pop('parkAfterService',False);c.pop('serviceAvatar',None)
            c.update(serviceState=None,route=index,d=d,position=q[:],yaw=yaw,speed=0.,npc=not parked,parked=parked,abandoned=None)
            self.departures.pop(key,None);return
        p=c['position'];goal=path[0];distance=math.hypot(goal[0]-p[0],goal[2]-p[2])
        if distance<.025:path.pop(0);c['speed']=0.;return
        yaw=yaw_to(p,goal);pace=4.5*self.traffic.travel_pace;amount=min(distance,pace*step)
        q=[p[k]+(goal[k]-p[k])*amount/distance for k in range(3)];q[1]=world.terrain.height(q[0],q[2])+.085
        if self.traffic.occupied(world,c,q,yaw,parts,walkers=False):
            c['speed']=0.;state['blocked']+=step
            if state['blocked']>2.:self.departures.pop(key,None)
            return
        speed=self.traffic.pedestrian_contact(world,c,p,q,yaw,pace,parts,now)
        state['blocked']=0.;c.update(position=q,yaw=yaw,speed=speed,brake=False)
