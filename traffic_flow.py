"""Traffic signal arbitration and local detours for the fictional game world."""
import math
from bisect import bisect_left

STOP=10.
CLEAR=8.
APPROACH=31.
GREEN_MIN=4.
GREEN_MAX=12.
YELLOW=1.6
ALL_RED=.8
TAXI_CRUISE=12.5  # 45 km/h on a dry, clear straight with a passenger

def angle_delta(a,b):
    return math.atan2(math.sin(a-b),math.cos(a-b))

def signed_distance(route,a,b):
    return (b-a+route.length/2)%route.length-route.length/2

def gap(a,b):
    return math.hypot(a[0]-b[0],a[2]-b[2])

class TaxiApproach:
    """Checked workshop driveway as a continuous extension of the traffic loop."""
    def __init__(self,car,path,route,join):
        self.route=route;self.join=join
        self.points=[(car['position'][:],car['yaw'])]
        stations=[0.]
        for _,p,yaw,_ in path:
            length=gap(self.points[-1][0],p)
            if length<1e-6:continue
            stations.append(stations[-1]+length)
            self.points.append((p,yaw))
        # Keep the car's loop coordinate at the merge for destination changes.
        # Negative offsets are legal, even if the merge is near route zero.
        self.stations=[join-(stations[-1]-s) for s in stations]
        self.d=self.stations[0]

    def sample(self,d):
        if d>=self.join:return self.route.sample(d)
        i=bisect_left(self.stations,d,1)
        p,a=self.points[i-1];q,b=self.points[i]
        t=(d-self.stations[i-1])/(self.stations[i]-self.stations[i-1])
        return p[0]+(q[0]-p[0])*t,p[2]+(q[2]-p[2])*t,a+angle_delta(b,a)*t

def overtaking(c):
    # A taxi approaching on its own lane is not an overtaking vehicle.
    path=c.get('passPath')
    return bool(path) and not isinstance(path,TaxiApproach)

def arm_for(point,arms):
    x,z=point
    length=math.hypot(x,z) or 1.
    return max(arms,key=lambda arm:(arm['out'][0]*x+arm['out'][1]*z)/length)['id']

class TrafficFlow:
    def __init__(self,traffic,doc):
        self.traffic=traffic;self.junctions=[];self.routes=[[] for _ in traffic.routes]
        self.road_work=None
        self.responders=[];self.signal_stops={}
        self.local_cache={};self.local_revision=None;self.next_plan=traffic.last
        # Reuse the fixed route samples for all signals and priority junctions.
        samples=[[(k*route.length/n,route.center(k*route.length/n)) for k in range(n)]
                 for route in traffic.routes for n in (max(1,math.ceil(route.length/.5)),)] if doc.get('roadJunctions') else []
        for index,(x,z) in enumerate(doc.get('roadJunctions',[])):
            arms=[]
            for road in doc.get('roads',[]):
                points=road['points']
                if math.hypot(points[0][0]-x,points[0][1]-z)<.1:pass
                elif math.hypot(points[-1][0]-x,points[-1][1]-z)<.1:points=points[::-1]
                else:continue
                q=next((p for p in points[1:] if math.hypot(p[0]-x,p[1]-z)>=9.),points[-1])
                dx,dz=q[0]-x,q[1]-z;norm=math.hypot(dx,dz)
                if norm<.1:continue
                ux,uz=dx/norm,dz/norm
                width=road['width'];px=x+ux*(STOP+1.4)+uz*(width/2+.5);pz=z+uz*(STOP+1.4)-ux*(width/2+.5)
                arms.append({'id':road['id'],'out':[ux,uz],'position':[px,traffic.terrain.height(px,pz),pz],'yaw':math.atan2(ux,uz)})
            # City roads run through several intersections without ending
            # there. Keep existing physical lights; add internal right-of-way
            # reservations for the other city-grid crossings.
            virtual=len(arms)<3 and z>=244 and bool(doc.get('harbor'))
            if virtual:
                for road in doc.get('roads',()):
                    if not road['id'].startswith(('harbor-avenue-','harbor-cross-')):continue
                    a,b=road['points'][0],road['points'][-1]
                    dx,dz=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dz)
                    if length<.1:continue
                    ux,uz=dx/length,dz/length
                    along=(x-a[0])*ux+(z-a[1])*uz
                    if not .1<along<length-.1 or abs((x-a[0])*uz-(z-a[1])*ux)>.1:continue
                    for side in (-1,1):
                        arms.append({'id':road['id']+(':-' if side<0 else ':+'),
                                     'out':[side*ux,side*uz]})
            if len(arms)<3:continue
            j={'id':'junction-'+str(index),'center':[x,z],'arms':arms,'active':0,'phase':'green','since':traffic.last,'holder':None,'lastProgress':traffic.last,'holderD':None,'blocked':{},'next':0,'wait':{},'virtual':virtual}
            self.junctions.append(j)
            for i,route in enumerate(traffic.routes):
                # An out-and-back service can traverse this same signal
                # twice, approaching from opposite sides on separate legs.
                passes=[]
                for d,p in samples[i]:
                    delta=math.dist(p,(x,z))
                    if delta>3.:continue
                    if passes and abs(signed_distance(route,passes[-1][1],d))<10.:
                        passes[-1]=min(passes[-1],(delta,d))
                    else:passes.append((delta,d))
                for _,d in passes:
                    before=route.center(d-14.)
                    arm=arm_for([before[0]-x,before[1]-z],arms)
                    self.routes[i].append({'junction':j,'d':d,'arm':arm})
    def info(self,c):
        if not c.get('npc') or c.get('parked') or c.get('commuteConnector') or c.get('fireEngine') or c.get('serviceState') or c.get('owner') is not None or c['hp']<=0:return None
        # A dispatched crew is driving in world coordinates. Its old loop
        # position must not hold an unrelated junction red.
        if c.get('stationDuty') or c['id'] in getattr(self.traffic,'_patrol_drives',()):return None
        index=c['route'];route=self.traffic.routes[index]
        if isinstance(c.get('passPath'),TaxiApproach):
            # The stand joins from the south. The loop itself approaches
            # this signal from the west, so use the actual incoming arm.
            for entry in self.routes[index]:
                j=entry['junction']
                distance=c['position'][2]-j['center'][1]
                if -CLEAR<=distance<=APPROACH and any(a['id']=='hotel-south' for a in j['arms']):
                    return distance,{'junction':j,'arm':'hotel-south'}
            return None
        rows=[(signed_distance(route,c['d'],r['d']),r) for r in self.routes[index]]
        rows=[(d,r) for d,r in rows if -CLEAR<=d<=APPROACH]
        return min(rows,key=lambda a:abs(a[0]),default=None)
    def advance(self,now):
        cars=self.traffic.cars
        infos={}
        for c in cars.values():
            value=self.info(c)
            if value:infos[c['id']]=value
        grouped={}
        for key,(d,r) in infos.items():grouped.setdefault(r['junction']['id'],[]).append((key,d,r))
        for j in self.junctions:
            entries=grouped.get(j['id'],())
            holder=cars.get(j['holder'])

            if holder is not None:
                v=infos.get(holder['id'])
                if not v or v[1]['junction'] is not j or v[0]<-CLEAR or not holder.get('npc'):
                    j['holder']=None;j['holderD']=None
                elif j['holderD'] is None or abs(v[0]-j['holderD'])>.4:
                    j['holderD']=v[0];j['lastProgress']=now
                elif now-j['lastProgress']>6. and (not overtaking(holder) or holder.get('passBlocked',0.)>4.):
                    # Do not let a stopped car hold all approaches red forever.
                    j['blocked'][holder['id']]=now+4.
                    j['holder']=None;j['holderD']=None
            elif j['holder'] is not None:j['holder']=None
            j['blocked']={key:until for key,until in j['blocked'].items() if now<until}
            if j['holder'] is None:
                inside=[(d,key) for key,d,r in entries if -CLEAR<=d<5.5 and key not in j['blocked']]
                if inside and (j.get('virtual',False) or j['phase']!='green'):
                    j['holder']=min(inside)[1];j['lastProgress']=now;j['holderD']=None
            present={}
            for key,d,r in entries:
                if -CLEAR<=d<=APPROACH and key not in j['blocked']:
                    present.setdefault(r['arm'],[]).append((d,key))
            if j.get('virtual',False):
                # First arrived near the junction, first served. Reserve
                # only one car until it clears, never wait on an empty arm.
                ready={key:d for key,d,_ in entries if -CLEAR<=d<=STOP+2.5 and key not in j['blocked']}
                j['wait']={key:j['wait'].get(key,now) for key in ready}
                j['preferred']=min(ready,key=lambda key:(j['wait'][key],ready[key],key),default=None)
                continue
            j['wait']={a:j['wait'].get(a,now) for a in present}
            age=now-j['since'];arms=j['arms'];active=arms[j['active']]['id']
            if j['phase']=='green':
                other=[a for a in present if a!=active]
                if age>=GREEN_MIN and (not present.get(active) or age>=GREEN_MAX):
                    if other:
                        wanted=min(other,key=lambda a:(j['wait'][a],a))
                        j['next']=next(i for i,a in enumerate(arms) if a['id']==wanted)
                        j.update(phase='yellow',since=now)
                    elif not present and age>=GREEN_MAX:
                        j['next']=(j['active']+1)%len(arms);j.update(phase='yellow',since=now)
            elif j['phase']=='yellow' and age>=YELLOW:j.update(phase='red',since=now)
            elif j['phase']=='red' and age>=ALL_RED and j['holder'] is None:
                j.update(active=j['next'],phase='green',since=now)
    def limit(self,c,desired,dt,now):
        v=self.info(c)
        if not v:return desired,None
        distance,r=v;j=r['junction']
        if c.get('taxiDropoffD') is not None:
            # At the hotel the next stop line starts at the end of the
            # current crossing. Brake ahead of it while still holding this
            # signal; only the primary gate may claim/release a junction.
            path=c.get('passPath')
            d=path.d if isinstance(path,TaxiApproach) else c['d']
            for entry in self.routes[c['route']]:
                if entry['junction'] is j:continue
                ahead=signed_distance(self.traffic.routes[c['route']],d,entry['d'])
                if distance<ahead<=APPROACH:
                    desired=min(desired,max(.5,math.sqrt(8.*self.traffic.adhesion*max(0.,ahead-STOP))))
        if j['holder']==c['id']:return desired,None
        if j.get('virtual',False) and j['holder'] is None and j.get('preferred') in (None,c['id']) and c['id'] not in j['blocked']:
            if distance<=STOP+2.5:
                j['holder']=c['id'];j['lastProgress']=now;j['holderD']=distance
            return desired,None
        green=not j.get('virtual',False) and j['phase']=='green' and j['arms'][j['active']]['id']==r['arm']
        remaining=max(0.,distance-STOP)
        if green and j['holder'] is None and remaining<=2.5 and c['id'] not in j['blocked']:
            j['holder']=c['id'];j['lastProgress']=now;j['holderD']=distance;return desired,None
        # Exact gate cap is applied after acceleration as well, so the car
        # cannot coast across a red light during a delayed simulation step.
        cap=min(math.sqrt(2*4.5*self.traffic.adhesion*remaining),remaining/max(.001,dt))
        return min(desired,cap),cap
    def snapshot(self):
        furniture=getattr(self,'street_furniture',{})
        return [{'id':j['id'],'arms':[{**a,'hp':furniture.get('signal:'+j['id']+':'+a['id'],{}).get('hp',100),
                 'state':('off' if furniture.get('signal:'+j['id']+':'+a['id'],{}).get('hp',100)<=0 else
                          j['phase'] if j['phase']!='red' and i==j['active'] else 'red')}
                 for i,a in enumerate(j['arms'])]} for j in self.junctions if not j.get('virtual',False)]
    def begin_tick(self,world):
        self.local_cache.clear();self.local_revision=world.revision
        crew=getattr(world,'maintenance',None)
        self.road_work=crew.road_work(self.traffic.last) if crew else None
        self.responders.clear()
        stopped=self.signal_stops;self.signal_stops={}
        # Autonomous ambulances have their own controller. A player-driven
        # one is already a normal car and must never be announced twice.
        m=getattr(self.traffic,'medical',None)
        if (m and getattr(m,'phase',None) in ('pickup','transport') and m.station
                and not getattr(m,'manualCar',None) and m.hp>0):
            yaw=next((math.atan2(m.position[0]-p[0],m.position[2]-p[2])
                      for p in m.path[:2] if gap(p,m.position)>.05),m.yaw)
            self.announce(m.position,yaw,m.speed,m.collision_shape,stopped)
        for car in self.traffic.cars.values():
            if not (car.get('blueLight') or car.get('siren')):continue
            if not (car.get('police') or car.get('fireEngine') or car['id']=='ambulance'):continue
            if (car['hp']<=0 or car.get('towed') or car.get('sinkingAt') is not None
                    or car.get('fireAt') is not None or car.get('explodedAt') is not None):continue
            if car.get('owner') is None and not (car.get('npc') and
                    (car.get('fireDuty')=='responding' or car.get('patrolTarget') and not car.get('patrolHalt'))):
                continue
            self.announce(car['position'],car['yaw'],car['speed'],car,stopped)
        # Traffic AI planning is background work, not vehicle integration.
        # Share a finite probe budget across the entire real-time world tick.
        self._pass_probe_budget=12
        plan=getattr(self,'_pass_plan',None)
        if plan:
            car=plan['car']
            if (self.traffic.cars.get(car['id']) is not car or not car.get('npc') or
                car.get('parked') or car.get('owner') is not None or car.get('towed') or
                car['hp']<=0 or car.get('serviceState') or car.get('fireAt') is not None or
                car.get('driverFlee') or car.get('eventStop') or car.get('eventDropoffD') is not None or
                car.get('publicBus') or car.get('commuterSlot') is not None or car.get('taxiDropoffD') is not None or car.get('taxiWait') or
                self.traffic.last<car.get('taxiHailUntil',0.) or
                car.get('passPath') or gap(car['position'],plan['position'])>.15 or
                car['route']!=plan['route'] or abs(car['d']-plan['d'])>.15 or
                abs(angle_delta(car['yaw'],plan['yaw']))>.05 or abs(car['speed'])>.1):
                self._pass_plan=None

    def announce(self,p,yaw,speed,car,stopped):
        from free_traffic import vehicle_dimensions
        if speed<-.1:return
        # Allow a moment to clear a jam, but never block an entire street
        # indefinitely for a parked vehicle with its lights still on.
        if speed<.25:
            now=self.traffic.last
            since=self.signal_stops[car['id']]=stopped.get(car['id'],now)
            if now-since>3.:return
        self.responders.append((p,-math.sin(yaw),-math.cos(yaw),
                                min(48.,16.+1.9*speed),vehicle_dimensions(car)[0]/2))

    def give_way(self,c,route,now):
        """Return the desired rightward offset and an optional speed cap."""
        from free_traffic import vehicle_dimensions
        x,z,a=route.sample(c['d'])
        hx,hz=-math.sin(a),-math.cos(a)
        width,_,length=vehicle_dimensions(c)
        offset=0.
        crossing=False
        # A patrol dispatched mid-yield is itself a responder. Retain the
        # lateral shift for a collision-checked merge, but stop pulling over.
        dispatched=c.get('patrolTarget')
        for p,fx,fz,reach,half in (() if dispatched else self.responders):
            dx,dz=x-p[0],z-p[2]
            if abs(dx)>reach+20. or abs(dz)>reach+20. or abs(c['position'][1]-p[1])>2.5:continue
            along=fx*dx+fz*dz
            side=fx*dz-fz*dx
            alignment=hx*fx+hz*fz
            if abs(alignment)<.72:
                # Cross traffic stops before the conflict point. A driver
                # already in the crossing must keep moving out of the way.
                hit=-side/(fx*hz-fz*hx)
                if length*.5+half+.4<hit<21. and -2.<along+hit*alignment<reach:
                    crossing=True
            elif -6.5<along<reach and abs(side)<half+width*.5+1.6:
                # Traffic on both sides uses its own right shoulder. Do not
                # steer into a vehicle already passing on the outside.
                if side*alignment<-.85:continue
                room=half+width*.5+.52
                offset=max(offset,min(2.85,max(.65,room-side*alignment)))
        state=c.get('_yield')
        if (offset or crossing) and not state:
            junction=self.info(c)
            if junction and junction[0]<5.5 and junction[1]['junction']['holder']==c['id']:
                return None
        if offset or crossing:
            if not state:state=c['_yield']={'shift':0.}
            state.update(until=now+.45,goal=offset,crossing=crossing)
        if not state:return None
        if dispatched or now>=state['until']:
            state.update(goal=0.,crossing=False)
        if state['goal']==0 and not state['crossing'] and state['shift']==0:
            c.pop('_yield')
            return None
        return state

    def shoulder_step(self,world,c,route,state,speed,step,parts):
        """Keep route progress while moving aside and merging back under live collision checks."""
        from free_traffic import approach,transmission,wrap
        from vehicle_dynamics import suspension_step,save_body,restore_body
        p=c['position'];yaw=c['yaw'];old=c['speed']
        shift=state['shift'];goal=state['goal']
        rate=min(1.9 if goal>shift else 1.45,abs(goal-shift)*5.)
        next_shift=approach(shift,goal,rate*self.traffic.travel_pace*step)
        if abs(next_shift-goal)<.015:next_shift=goal
        signal=1 if goal>shift else -1 if goal<shift else 0
        # If blocked ahead, make room without advancing into the queue.
        # Never move a walker or deal impact damage in order to pull over.
        moves=[(speed,next_shift)]
        if speed and next_shift!=shift:
            moves.extend(((0.,next_shift),(speed,shift)))
        for travel,lateral in moves:
            nd=c['d']+travel*step
            x,z,a=route.sample(nd)
            x+=lateral*math.cos(a);z-=lateral*math.sin(a)
            turn=max(-.24,min(.24,(lateral-shift)/step/max(6.,travel)))
            angle=wrap(yaw+approach(0.,angle_delta(a-turn,yaw),step*1.35))
            if math.hypot(x-p[0],z-p[2])>step*(travel*1.6+2.1):continue
            before=save_body(c)
            q,body=suspension_step(c,self.traffic.terrain,p,x,z,angle,step,(travel-old)/step,-travel*wrap(angle-yaw)/step)
            c.update(body)
            if self.traffic.occupied(world,c,q,angle,parts,walkers=True):
                restore_body(c,before)
                continue
            state['shift']=lateral
            c.update(position=q,d=nd%route.length,yaw=angle,speed=travel,steer=turn*3.,
                     indicator=signal,brake=travel<old-.015 or travel<.2)
            transmission(c,travel,.2 if travel>0 else 0.,step)
            return
        # If the entrance back into the lane has closed, use the same
        # low-speed recovery as a car displaced by a bump.
        if not goal and not state['crossing']:c['_rejoin']=True
        c.update(speed=0.,steer=0.,brake=True,indicator=signal)
        transmission(c,0.,0.,step)

    def local_static(self,world,c,parts):
        from free_traffic import SolidIndex
        # The shared broad phase already selects nearby candidates at each
        # swept probe. Avoid constructing redundant per-car spatial indices.
        if isinstance(parts,SolidIndex):return parts
        if self.local_revision!=world.revision:self.begin_tick(world)
        x,_,z=c['position'];key=(math.floor(x/12.),math.floor(z/12.))
        if key not in self.local_cache:
            px,pz=(key[0]+.5)*12.,(key[1]+.5)*12.
            from free_traffic import SolidIndex,nearby_solids
            nearby=nearby_solids(parts,[px-43.,0.,pz-43.],[86.,0.,86.])
            self.local_cache[key]=SolidIndex(o for o in nearby if all(o['bounds'][0][i]-43.<=v<=o['bounds'][0][i]+o['bounds'][1][i]+43. for i,v in ((0,px),(2,pz))))
        return self.local_cache[key]
    def obstruction(self,c,route,reach):
        # Only actual slower/stationary vehicle traffic ahead; a pedestrian
        # or wall is not a reason to enter the other lane.
        from free_traffic import car_intersects,service_contact
        candidates=[o for o in self.traffic.cars.values() if o is not c and not o.get('towed') and abs(o['speed'])<1.6 and gap(c['position'],o['position'])<reach+6.]
        service=self.traffic.service
        for d in (3.,5.,8.,11.,14.,17.):
            if d>reach:break
            x,z,yaw=route.sample(c['d']+d);p=[x,self.traffic.terrain.height(x,z)+.085,z]
            if any(car_intersects(p,yaw,o['position'],o['yaw'],c,o) for o in candidates):return d
            if any(s and abs(s.speed)<1.6 and service_contact(c,p,yaw,s) for s in (service,getattr(self.traffic,'medical',None))):return d
        return None
    def _pass_candidates(self,c,route,total):
        """Generate exact candidate probes without monopolizing the world lock."""
        from free_traffic import local_point
        # A car standing crosswise can span both normal passing paths.
        # The wider fallback still has to clear every probe on both sides.
        for side in (-3.15,2.85,-4.1,4.1):
            for lead in (6.,3.8):
                for back in (0.,3.5,6.):
                    if back and any(-CLEAR-back<signed_distance(route,c['d'],e['d'])< -CLEAR for e in self.routes[c['route']]):continue
                    start=c['d']-back;path=[];prev=c['position'];angle=c['yaw'];ok=True
                    if back:
                        for i in range(1,math.ceil(back/.65)+1):
                            d=c['d']-back*i/math.ceil(back/.65)
                            x,z,a=route.sample(d);q=[x,self.traffic.terrain.height(x,z)+.085,z]
                            if (yield (q,a)):ok=False;break
                            path.append((d,q,a,True));prev=q;angle=a
                    if not ok:continue
                    span=total+back;n=math.ceil(span/.65)
                    for i in range(1,n+1):
                        s=span*i/n;d=start+s
                        t=min(1.,s/lead,max(0.,(span-s)/7.))
                        offset=side*t*t*(3.-2.*t)
                        x,z,a=route.sample(d);q=local_point([x,0.,z],a,offset,0.)
                        q[1]=self.traffic.terrain.height(q[0],q[2])+.085
                        yaw=math.atan2(prev[0]-q[0],prev[2]-q[2])
                        if abs(angle_delta(yaw,angle))>1.5 or (yield (q,yaw)):
                            ok=False;break
                        path.append((d,q,yaw,False));prev=q;angle=yaw
                    if ok and path:return path,side
        return None

    def build_pass(self,world,c,route,parts,now):
        live=getattr(world,'_simulation_active',False)
        plan=getattr(self,'_pass_plan',None) if live else None
        if plan and plan['car'] is not c:return False
        if not plan:
            # Waiting for the shared planning slot is not a failed attempt.
            # Otherwise cars ticking in the same order can starve forever.
            if now<self.next_plan or now<c.get('passRetry',0.):return False
            # A queued NPC first brakes normally. Its immutable starting pose
            # is needed for incremental detour planning. Manual drivers are
            # never subjected to this AI scheduling.
            if live and abs(c['speed'])>.02:return False
            c['passRetry']=now+1.2
        info=self.info(c)
        blocked=self.obstruction(c,route,17.)
        conflict=bool(info and info[0]<STOP and info[1]['junction']['holder']!=c['id'])
        conflict=conflict or blocked is None
        conflict=conflict or any(o is not c and overtaking(o) and gap(c['position'],o['position'])<45 for o in self.traffic.cars.values())
        # Preserve oncoming traffic priority even while a plan is in progress.
        conflict=conflict or any(o is not c and not o.get('towed') and o['hp']>0 and
            abs(angle_delta(c['yaw'],o['yaw']))>2.25 and o.get('npc') and
            gap(c['position'],o['position'])<33 and abs(o['speed'])>1.5
            for o in self.traffic.cars.values())
        if conflict:
            if plan:self._pass_plan=None
            return False
        if not plan:
            if live and getattr(self,'_pass_probe_budget',12)<=0:return False
            total=max(18.,blocked+13.)
            # Leave merging space beyond a second stopped car in a short
            # queue. Never extend the plan past an unclaimed junction.
            x,_,z=c['position'];sx,sz=-math.sin(c['yaw']),-math.cos(c['yaw'])
            for other in self.traffic.cars.values():
                if other is c or other.get('towed') or abs(other['speed'])>1.6:continue
                dx=other['position'][0]-x;dz=other['position'][2]-z
                along=sx*dx+sz*dz
                if 0.<along<=20. and abs(sx*dz-sz*dx)<2.:
                    total=max(total,along+12.)
            for entry in self.routes[c['route']]:
                ahead=signed_distance(route,c['d'],entry['d'])
                if -CLEAR<=ahead<=total+STOP and entry['junction']['holder']!=c['id']:
                    total=min(total,ahead-STOP-.8)
            if total<max(15.,blocked+8.):return False
            self.next_plan=now+.35
            # Freeze only the route origin; all subsequent occupied() checks
            # use the current authoritative vehicle and scene.
            origin={**c,'position':c['position'][:]}
            search=self._pass_candidates(origin,route,total)
            try:probe=next(search)
            except StopIteration:return False
            plan={'car':c,'position':origin['position'],'route':c['route'],'d':c['d'],
                  'yaw':c['yaw'],'search':search,'probe':probe}
            if live:self._pass_plan=plan
        # Never construct an entire multi-candidate overtaking route during
        # one 50ms tick. Existing occupied() still validates every probe;
        # pass_step also rechecks the live scene at each executed movement.
        budget=getattr(self,'_pass_probe_budget',12) if live else math.inf
        while budget>0:
            q,yaw=plan['probe']
            occupied=self.traffic.occupied(world,c,q,yaw,parts,walkers=False)
            budget-=1
            if live:self._pass_probe_budget=budget
            try:plan['probe']=plan['search'].send(occupied)
            except StopIteration as done:
                if live:self._pass_plan=None
                if done.value is None:return False
                path,side=done.value
                c.update(passPath=path,passSide=side,passSince=now,passBlocked=0.,passRetreat=False,
                         passTrail=[(c['d'],c['position'][:],c['yaw'])])
                return True
        return False

    def blocked_pass(self,world,c,step,parts):
        c.update(speed=0.,brake=True,passBlocked=c.get('passBlocked',0.)+step)
        if c['passBlocked']<=4. or c.get('passRetreat'):return True
        retreat=[];prev=c['position']
        for rd,rp,ra in reversed(c.get('passTrail',[])):
            # An overtake can start by reversing on the original lane.
            # Retreat only to that lane, not forward into a gap which the
            # car ahead may since have closed.
            if gap(prev,rp)<.025:continue
            dx=rp[0]-prev[0];dz=rp[2]-prev[2]
            reverse=math.sin(ra)*dx+math.cos(ra)*dz>0
            if retreat and retreat[-1][3] and not reverse and not c.get('taxiDeparture'):break
            retreat.append((rd,rp,ra,reverse));prev=rp
        # A vehicle trapped in a queue can spend hundreds of ticks testing
        # the same retreat. Probe the last obstruction first, then recheck
        # every other point against the live world before starting to reverse.
        failed=c.pop('_blockedRetreat',None)
        if failed is not None and failed<len(retreat):
            _,rp,ra,_=retreat[failed]
            if self.traffic.occupied(world,c,rp,ra,parts,walkers=False):
                c['_blockedRetreat']=failed
                return True
        for i,(_,rp,ra,_) in enumerate(retreat):
            if i!=failed and self.traffic.occupied(world,c,rp,ra,parts,walkers=False):
                c['_blockedRetreat']=i
                return True
        if retreat:c.update(passPath=retreat,passRetreat=True,passBlocked=0.)
        return True

    def work_limit(self,c,step,yaw,reverse=False):
        """Stop approaching NPC traffic clear of the crew and the crater.

        A vehicle inside the work area when the crew arrives has to leave
        first. Keep player controls and the physical collision model intact.
        """
        from free_traffic import vehicle_dimensions
        site=self.road_work
        x,_,z=c['position']
        dx,dz=site['x']-x,site['z']-z
        if abs(dx)>42. or abs(dz)>42.:return None
        fx,fz=-math.sin(yaw),-math.cos(yaw)
        if reverse:fx,fz=-fx,-fz
        width,_,length=vehicle_dimensions(c)
        # Leave room to approach the cones on foot even when the van is
        # parked behind the queue. Include the longest corner of the car.
        stop=site['radius']+3.5+math.hypot(width,length)/2
        if fx*dx+fz*dz<=0. or abs(fz*dx-fx*dz)>stop:return None
        room=math.hypot(dx,dz)-stop
        if room<-.25:return None
        room=max(0.,room)
        return min(math.sqrt(8.*self.traffic.adhesion*room),room/max(.001,step))

    def pass_step(self,world,c,step,parts,now=None):
        path=c.get('passPath')
        if not path or isinstance(path,TaxiApproach):return False
        d,q,yaw,reverse=path[0];p=c['position'];distance=gap(p,q)
        cap=self.work_limit(c,step,yaw,reverse) if self.road_work else None
        if cap is not None and cap*step<min(.025,distance):
            c.update(speed=0.,brake=True)
            return True

        if distance<.025:
            from vehicle_dynamics import suspension_step,save_body,restore_body
            before=save_body(c);q,body=suspension_step(c,self.traffic.terrain,p,q[0],q[2],yaw,step)
            c.update(body)
            if self.traffic.occupied(world,c,q,yaw,parts,walkers=False):
                restore_body(c,before);return self.blocked_pass(world,c,step,parts)
            speed=self.traffic.pedestrian_contact(world,c,p,q,yaw,c['speed'],parts,self.traffic.last if now is None else now)
            c.update(position=q[:],yaw=yaw,speed=speed,passBlocked=0.)
            c['d']=d%self.traffic.routes[c['route']].length;path.pop(0)
            if not c.get('passRetreat'):c['passTrail'].append((c['d'],c['position'][:],c['yaw']))
            if not path:
                c.pop('passPath',None);c.pop('passTrail',None);c.pop('taxiDeparture',None);c['indicator']=0
            return True
        v=min(distance,(2.3 if reverse else 4.5)*self.traffic.travel_pace*step)
        if cap is not None:v=min(v,cap*step)
        next_p=[p[i]+(q[i]-p[i])*v/distance for i in range(3)]
        from vehicle_dynamics import suspension_step,save_body,restore_body
        before=save_body(c)
        next_p,body=suspension_step(c,self.traffic.terrain,p,next_p[0],next_p[2],yaw,step)
        c.update(body)
        if self.traffic.occupied(world,c,next_p,yaw,parts,walkers=False):
            restore_body(c,before);return self.blocked_pass(world,c,step,parts)
        speed=self.traffic.pedestrian_contact(world,c,p,next_p,yaw,(-1 if reverse else 1)*v/step,parts,self.traffic.last if now is None else now)
        c.update(position=next_p,yaw=yaw,speed=speed,steer=angle_delta(yaw,c['yaw']),brake=False,
                 indicator=-1 if c.get('passSide',0)<0 else 1,passBlocked=0.)
        return True
    def follow_speed(self,c,target):
        """Ease into a queue with a time gap, before the exact obstacle probes."""
        from free_traffic import vehicle_dimensions
        x,y,z=c['position'];yaw=c['yaw'];fx,fz=-math.sin(yaw),-math.cos(yaw)
        width,_,length=vehicle_dimensions(c)
        loss=1.-self.traffic.adhesion
        # A driver's existing cruise preference gives a stable, modest
        # difference in following distance without frame-to-frame jitter.
        headway=1.15+max(-.15,min(.15,(6.25-c['cruise'])*.2))+2.*loss
        for other in self.traffic.cars.values():
            if other is c or other.get('towed'):continue
            ox,oy,oz=other['position'];dx,dz=ox-x,oz-z
            if dx*dx+dz*dz>=28.*28.:continue
            ahead=fx*dx+fz*dz
            if ahead<=0.:continue
            heading=abs(angle_delta(yaw,other['yaw']))
            # The opposing lane is reserved for a checked detour.
            if heading>1.9 and overtaking(other):return 0.
            if heading>.48 or abs(oy-y)>2.5:continue
            w,_,l=vehicle_dimensions(other)
            if abs(fz*dx-fx*dz)>(width+w)*.42:continue
            room=ahead-(length+l)*.5-(1.4+1.6*loss)
            if room<=.20:return 0.
            target=min(target,room/headway)
        return target

    def recover_lane(self,world,c,route,parts,step,now):
        """Clear existing overlap and drive back to the same loop in short, checked steps."""
        from free_traffic import car_intersects,footprint,planar_manifold,transmission,vehicle_dimensions,wrap
        from vehicle_dynamics import suspension_step,save_body,restore_body
        p=c['position'];yaw=c['yaw']
        c['_checkOverlap']=now+.25
        overlaps={};normals=[]
        reach=math.hypot(*vehicle_dimensions(c))*.5+.12
        for other in self.traffic.nearby_cars(p,reach,c):
            q,a=other['position'],other['yaw']
            if not car_intersects(p,yaw,q,a,c,other):continue
            hit=planar_manifold(footprint(p,yaw,c),footprint(q,a,other))
            if hit:
                overlaps[other['id']]=hit[0]
                normals.append(hit[1])
        if not overlaps and not c.get('_rejoin'):return False
        c['_rejoin']=True
        c.pop('_yield',None)
        if overtaking(c):
            c.pop('passPath',None);c.pop('passTrail',None)
        if getattr(self,'_pass_plan',None) and self._pass_plan['car'] is c:self._pass_plan=None
        access=c.get('passPath')
        lane=access or route
        d=access.d if access else c['d']
        pace=2.*self.traffic.travel_pace
        stride=step*pace
        if overlaps:
            # Try the shortest separation, then oblique motion if a kerb,
            # wall or another car prevents moving along the contact normal.
            dx=sum(n[0] for n in normals);dz=sum(n[1] for n in normals)
            length=math.hypot(dx,dz)
            if length<.001:dx,dz=normals[0]
            else:dx/=length;dz/=length
            moves=[(d,stride*(dx*co-dz*si),stride*(dz*co+dx*si),yaw)
                   for co,si in ((1.,0.),(.6,.8),(.6,-.8))]
        else:
            # Project locally, never onto a different road at a crossing.
            # Only the route coordinate changes here, not the physical pose.
            for _ in range(3):
                x,z,a=lane.sample(d)
                advance=(x-p[0])*math.sin(a)+(z-p[2])*math.cos(a)
                if abs(advance)<.005:break
                d+=max(-4.,min(4.,advance))
                if access:d=max(access.stations[0],min(access.join,d))
            x,z,a=lane.sample(d)
            if access:access.d=d
            else:c['d']=d%route.length
            if math.hypot(x-p[0],z-p[2])<.015 and abs(angle_delta(a,yaw))<.035:
                c.pop('_rejoin')
                return False
            # Rejoin diagonally. If the original lane is still occupied,
            # continue alongside it until a safe gap opens.
            speed,_=self.limit(c,pace,step,now)
            if self.road_work:
                cap=self.work_limit(c,step,a)
                if cap is not None:speed=min(speed,cap)
            if c.get('eventStop') or c.get('taxiWait') or c.get('trafficStop'):speed=0.
            for key in ('commuteStopD','taxiDropoffD','eventDropoffD'):
                if c.get(key) is not None:speed=min(speed,((c[key]-d)%route.length)/step)
            # Parallel cars must not keep identical speeds forever. The
            # leading car merges first, with a stable tie break at equal d.
            for other in self.traffic.nearby_cars(p,5.,c):
                if not other.get('_rejoin') or other.get('route')!=c['route']:continue
                ox,oy,oz=other['position']
                along=(p[0]-ox)*math.sin(a)+(p[2]-oz)*math.cos(a)
                if abs(oy-p[1])<2.5 and (along>.01 or abs(along)<=.01 and str(other['id'])<str(c['id'])):
                    speed=0.
                    break
            forward=min(speed*step,stride*.8)
            angle=wrap(yaw+max(-step,min(step,angle_delta(a,yaw))))
            tx,tz,_=lane.sample(d+forward)
            lateral=math.hypot(x-p[0],z-p[2])
            scale=min(1.,stride*.6/max(.001,lateral))
            moves=[(d+forward,tx-x+(x-p[0])*scale,tz-z+(z-p[2])*scale,angle)]
            if forward:
                moves.extend(((d+forward,tx-x,tz-z,yaw),
                              (d,(x-p[0])*scale,(z-p[2])*scale,angle)))
            if forward and lateral<4.:
                # A diagonal parked car can obstruct both forward probes.
                # Give it extra clearance before trying the merge again.
                side=1 if (p[0]-x)*math.cos(a)-(p[2]-z)*math.sin(a)>0 else -1
                moves.append((d,side*stride*math.cos(a),-side*stride*math.sin(a),yaw))
        for nd,dx,dz,angle in moves:
            if math.hypot(dx,dz)>stride*1.25:continue
            before=save_body(c)
            q,body=suspension_step(c,self.traffic.terrain,p,p[0]+dx,p[2]+dz,angle,step)
            c.update(body)
            if self.traffic.occupied(world,c,q,angle,parts,walkers=True,relief=overlaps):
                restore_body(c,before)
                continue
            if access:access.d=min(access.join,nd)
            else:c['d']=nd%route.length
            speed=-(dx*math.sin(angle)+dz*math.cos(angle))/step
            side=dx*math.cos(angle)-dz*math.sin(angle)
            c.update(position=q,yaw=angle,speed=speed,steer=-angle_delta(angle,yaw)/step,
                     indicator=1 if side>.005 else -1 if side<-.005 else 0,brake=speed<=0.)
            transmission(c,speed,.15,step)
            return True
        c.update(speed=0.,steer=0.,brake=True)
        transmission(c,0.,0.,step)
        return True

    def npc_step(self,world,c,step,parts,now):
        from free_traffic import approach,wrap,clamp,transmission
        from vehicle_dynamics import suspension_step,save_body,restore_body
        route=self.traffic.routes[c['route']];p=c['position'];yaw=c['yaw'];old=max(0.,c['speed'])
        local=self.local_static(world,c,parts)
        # Even the checked way back can become blocked after a pass was
        # planned. Abandon the stale path and merge from the actual pose.
        if overtaking(c) and c.get('passBlocked',0.)>6.:c['_rejoin']=True
        if ((c.get('_rejoin') or (old<.2 and now>=c.get('_checkOverlap',0.)))
                and not c.get('driverFlee') and c.get('fireAt') is None
                and self.recover_lane(world,c,route,local,step,now)):
            return
        access=c.get('passPath') if isinstance(c.get('passPath'),TaxiApproach) else None
        if not access and self.pass_step(world,c,step,local,now):
            transmission(c,c['speed'],.45,step);return
        # Spend a complete tick's distance, even across several tiny Bézier
        # segments. Run the same traffic and contact checks on both roads.
        sample=access.sample if access else route.sample
        d=access.d if access else c['d']
        _,_,ahead=sample(d+4.5)
        turn=wrap(ahead-yaw)
        grip=self.traffic.adhesion
        taxi_drop=c.get('taxiDropoffD')
        cruise=c['cruise']*max(.38,1-abs(turn)*.7)
        if taxi_drop is not None and c.get('passenger'):
            # Preview bends before a faster taxi reaches the turn. Limit
            # lateral acceleration using the heading change per metre.
            curve=max(abs(turn)/4.5,abs(wrap(sample(d+12.)[2]-yaw))/12.)
            cruise=min(TAXI_CRUISE,math.sqrt(3./max(.001,curve)))
        target=cruise*self.traffic.travel_pace*(.35+.65*c['hp']/100)
        burning=c.get('fireAt') is not None and c.get('explodedAt') is None
        taxi_hold=c.get('taxiWait') or now<c.get('taxiHailUntil',0.)
        if burning or c.get('driverFlee') or c.get('eventStop') or taxi_hold:target=0.
        desired,gate=self.limit(c,target,step,now);target=desired
        work_cap=self.work_limit(c,step,yaw) if self.road_work else None
        if work_cap is not None:
            target=min(target,work_cap)
            gate=work_cap if gate is None else min(gate,work_cap)
        commute_drop=c.get('commuteStopD')
        drop=taxi_drop if taxi_drop is not None else commute_drop if commute_drop is not None else c.get('eventDropoffD')
        if drop is not None:
            remaining=(drop-c['d'])%route.length if taxi_drop is not None or commute_drop is not None else max(0.,signed_distance(route,c['d'],drop))
            if commute_drop is not None and (remaining<.001 or remaining>route.length-.001):remaining=0.
            if access:remaining+=access.join-d
            elif taxi_drop is not None and (remaining<.001 or remaining>route.length-.001):
                remaining=0.;c.pop('taxiDropoffD',None);c['taxiWait']=True
            # The next step already consumes speed * step of braking room.
            loss=4.5*grip*step if taxi_drop is not None or commute_drop is not None else 0.
            target=min(target,math.sqrt(9.*grip*remaining+loss*loss)-loss)
            stop_cap=remaining/max(.001,step)
            gate=stop_cap if gate is None else min(gate,stop_cap)
        yielding=None
        if (self.responders or c.get('_yield')) and not access and not c.get('fireEngine') and (
                c.get('_yield') or not c.get('patrolTarget')):
            if c.get('_yield') or not (burning or taxi_hold or c.get('eventStop') or c.get('driverFlee') or
                                        drop is not None and remaining<8.):
                yielding=self.give_way(c,route,now)
            if yielding:
                # A bus bay or driveway starts at the original lane centre.
                # Finish the merge before the connector takes ownership.
                if drop is not None and remaining<8.:
                    yielding['goal']=0.
                    if yielding['shift']>0:
                        target=0.
                        gate=min(gate,max(0.,remaining-.25)/step)
                if yielding['crossing']:target=0.
                elif yielding['goal']:
                    target=min(target,2.4 if yielding['shift']+.15<yielding['goal'] else 0.)
                else:target=min(target,3.8)
                if getattr(self,'_pass_plan',None) and self._pass_plan['car'] is c:self._pass_plan=None
        if target>0.:target=self.follow_speed(c,target)
        # Detect a traffic obstruction early, not only after touching it.
        if not yielding and work_cap is None and not access and not burning and not c.get('driverFlee') and not c.get('eventStop') and c.get('eventDropoffD') is None and not c.get('publicBus') and c.get('commuterSlot') is None and taxi_drop is None and not taxi_hold and self.build_pass(world,c,route,local,now):
            if self.pass_step(world,c,step,local,now):transmission(c,c['speed'],.45,step);return
        pending=getattr(self,'_pass_plan',None)
        if pending and pending['car'] is c:target=0.
        look=max(4.,old*.9+2.,old*old/(8.*grip)+2.)
        for dist in (1.,3.,5.,8.,12.,16.,20.,24.):
            if dist>look+2.:break
            # The braking cap increases monotonically with probe distance.
            # Once the existing queue/light/turn limit is lower, no farther
            # probe can change the target. Still test the actual sprung pose.
            cap=math.sqrt(8.*grip*max(0.,dist-1.1))
            if target<=cap:break
            x,z,a=sample(d+dist);q=[x,self.traffic.terrain.height(x,z)+.085,z]
            if self.traffic.occupied(world,c,q,a,local,walkers=False):
                target=cap;break
        target=self.traffic.pedestrian_caution(world,c,target)
        speed=approach(old,target,(9.*grip if target<old else 2.8*self.traffic.travel_pace)*step)
        if gate is not None:speed=min(speed,gate)
        if yielding:
            self.shoulder_step(world,c,route,yielding,speed,step,local)
            return
        nd=d+speed*step;x,z,a=sample(nd)
        before=save_body(c)
        q,body=suspension_step(c,self.traffic.terrain,p,x,z,a,step,(speed-old)/step,-speed*wrap(a-yaw)/step)
        c.update(body)
        if self.traffic.occupied(world,c,q,a,local,walkers=False):
            self.traffic.collision(world,c,q,a,speed,local,now,blocked=True);restore_body(c,before)
            speed=0.;nd=d;q=self.traffic.settle_body(world,c,p,yaw,step,local);a=yaw
        else:speed=self.traffic.pedestrian_contact(world,c,p,q,a,speed,local,now)
        if access and nd<access.join:access.d=nd
        else:
            c['d']=nd%route.length
            if access:c.pop('passPath');c.pop('taxiDeparture')
        c.update(position=q,yaw=a,speed=speed,steer=approach(c['steer'],clamp(-turn*1.5,-1.,1.),3.4*step),
                 brake=speed<old-.015 or target==0.,indicator=1 if turn<-.24 else -1 if turn>.24 else 0)
        transmission(c,speed,clamp((target-speed)*.25+.25,0.,1.) if target>0 else 0.,step)
