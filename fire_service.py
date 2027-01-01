"""One municipal fire crew, one drivable reserve, authoritative roof monitors."""
from collections import deque
import math

from free_combat import FIRE_LIFETIME
from free_traffic import (WRECK_FIRE_SECONDS, approach, car_bounds, chassis_axes,
                          local_point, nearby_collision_volume, road_car,
                          signal_powered, wrap)
from game_accounts import DEFAULT_AVATAR
from vehicle_handling import transmission
from vehicle_service import CELL as GRID_CELL, RecoveryGrid, yaw_to
from village_structure import prism_ray

JET_RANGE=26.
SHAPE={'size':[2.5,3.15,7.15],'base':.12,
       'wheelPoints':[[-1.,-2.],[1.,-2.],[-1.,1.96],[1.,1.96]]}


def targets(world,now):
    # Route to the street side even when the initial blast was indoors
    # or hit the rear of a building. The jet can reach any exposed face.
    truck=world.traffic.cars.get('fire-engine-1')
    for key,fire in getattr(world,'house_fires',{}).items():
        row=world.village.structure.rows.get(key)
        if row:
            side=row['door']['side']
            yield key,max(fire['fronts'],key=lambda p:p[0]*side)
        else:
            # Municipal stations, service buildings and player builds have
            # no village door. Pick the near side for dispatch only. The
            # monitor and final approach both check every exposed facade.
            origin=truck['position'] if truck else fire['point']
            yield key,min(fire['fronts'],key=lambda p:math.dist(origin,p))
    # A mobile burning car remains the same incident after it explodes.
    for car in world.traffic.cars.values():
        blast=car.get('explodedAt')
        if car.get('extinguished') or (car.get('fireAt') is None and blast is None):continue
        if blast is not None and now-blast>=WRECK_FIRE_SECONDS:continue
        x,y,z=car['position']
        yield car['id'],[x,y+1.,z]
    for ident,due,(x,y,z),ground in world.blast_fires:
        if due<=now<due+FIRE_LIFETIME:
            yield ident,[x,y+(.42 if ground else 0.),z]


def nozzle(c):
    _,up,rear=chassis_axes(c['yaw'],c)
    return [x+2.95*u-.62*r for x,u,r in zip(c['position'],up,rear)]


def obstruction(origin,target,parts):
    delta=[b-a for a,b in zip(origin,target)]
    lo=list(map(min,origin,target))
    rows=nearby_collision_volume(parts,lo,list(map(abs,delta)),.001)
    # Parametrize in fractions of the jet, including the actual nozzle
    # height. Windows and upper-storey slabs must block water too.
    return min((prism_ray(origin,delta,p,1.) for p in rows),default=math.inf)


def extinguish(world,key,now):
    if key in getattr(world,'house_fires',{}):
        from house_fire import extinguish as extinguish_house
        extinguish_house(world,key,now)
    elif isinstance(key,int):
        for fire in world.blast_fires:
            if fire[0]==key:
                world.blast_fires.remove(fire)
                world._active_fires=None
                return
    else:
        c=world.traffic.cars[key]
        c.update(fireAt=None,extinguished=True)
        # Cooling never repairs bodywork, clears an exploded pose or resets
        # its explosion sequence. A total loss still needs recovery.
        if c['hp']<=0 and c.get('explodedAt') is None:c['driverDisabledAt']=now


def spray(world,c,fires,now,dt,parts,*,manual=False):
    origin=nozzle(c)
    houses=getattr(world,'house_fires',{})
    candidates=((k,p) for k,target in fires.items() if k!=c['id']
                for p in (houses[k]['fronts'] if k in houses else (target,))
                if math.dist(origin,p)<=JET_RANGE)
    # Finish a continuous jet even if a closer neighbouring roof catches
    # fire. Still recheck the player's aim and sight line on every tick.
    for key,point in sorted(candidates,key=lambda item:(item[0]!=c.get('soaking'),math.dist(origin,item[1]))):
        if manual and abs(wrap(yaw_to(origin,point)-c['yaw']))>math.radians(65):continue
        if obstruction(origin,point,parts)<.998:continue
        if c.get('soaking')!=key:c.update(soaking=key,soakTime=0.)
        c['waterTarget']=point
        c['soakTime']+=min(.1,dt)
        # A growing house fire takes progressively longer to put out.
        # Time counts only while this incident is actually being sprayed.
        required=3.+houses[key]['stage'] if key in houses else .85
        if c['soakTime']+1e-8>=required:
            extinguish(world,key,now)
            del fires[key]
            c['soaking']=None
        return True
    c.update(soaking=None,waterTarget=None)
    if manual:
        # Even with no incident in view the player can use the monitor.
        goal=local_point(c['position'],c['yaw'],0.,-JET_RANGE)
        goal[1]=world.terrain.height(goal[0],goal[2])+.06
        t=min(1.,obstruction(origin,goal,parts))
        c['waterTarget']=[x+t*(y-x) for x,y in zip(origin,goal)]
    return False


class FireService:
    def __init__(self,traffic,world,bays):
        self.traffic=traffic
        self.job=None
        self.deferred={}
        self.trail=[]
        self.home_lane={}
        self.departed=traffic.last
        self.clear_path()
        self.routes={r['id']:r['points'] for r in world.terrain.doc.get('roads',())}
        parts=traffic.static(world)
        for i,bay in enumerate(bays[:2],1):
            p=bay['position'][:]
            driver={**DEFAULT_AVATAR,'model':7,'top':2,'topColor':2,'trousers':1,
                    'trousersColor':0,'shoes':2}
            car=road_car('fire-engine-'+str(i),'fire-engine','fire-engine','#bf171c',p,
                         bay['yaw'],0,0.,0.,driver,traffic.last,SHAPE)
            if traffic.occupied(world,car,p,bay['yaw'],parts,walkers=False):continue
            car.update(fireEngine=True,home=p[:],homeYaw=bay['yaw'],npc=i==1,parked=True,
                       driverAway=i!=1,driverIndex=37+i,blueLight=False,siren=False,
                       fireDuty='standby' if i==1 else None)
            if i==1:car['fireCrew']={**driver,'model':14}
            traffic.cars[car['id']]=car

    def clear_path(self,*,keep_track=False):
        self.search=None
        self.path=[]
        self.bad_turns=deque(maxlen=3)
        self.retry=0.
        self.blocked=0.
        self.back_until=0.
        self.detour=False
        if not keep_track:self.track=deque(maxlen=24)
        self.backing=False

    def road_path(self,c,goal,returning,house=False):
        # Leave the apron before turning, then stay on the hotel road
        # and its real branches wherever they reach the incident. Dynamic
        # collision probes still check each substep, including edited saves.
        home=c['home']
        side=-1 if home[0]<0 else 1
        x,_,z=c['position']
        if 'hotel-south' not in self.routes:return []
        def point(x,z):return [x,self.traffic.terrain.height(x,z)+.085,z]
        if returning:
            # Follow our already validated approach in reverse order.
            # Grid planning is only needed when the way back is blocked.
            if abs(z-home[2])<.3 and 0.<side*x<side*home[0]:return [goal]
            if not self.trail:return []
            return [self.home_lane.get(tuple(p),p) for p in reversed(self.trail)]+[goal]
        departing=math.dist(c['position'],home)<=1.
        if departing and math.dist(goal,home)<JET_RANGE:
            # Never close the distance to a fire that's already on the apron.
            return [point(home[0]-side*3.,home[2])]
        # Both verges join the same hotel road. Use the existing intersections
        # rather than cutting across the police yard or a player building.
        junction=self.routes['hotel-south'][-1]
        link=self.routes['hotel-link'][-1]
        if house and 'village-south' in self.routes:
            # The west/east country loops come close to the back walls of
            # the northern houses, but lead around the entire map. Take the
            # village approach instead and keep to its right-hand lane.
            approach=self.routes['village-south'][::-1]
            road=[junction,*approach,[approach[-1][0],goal[2]]]
            path=[point(side*3.6,home[2]),point(1.55,home[2]-3.6)]
            for i,(x,z) in enumerate(road):
                a,b=road[max(i-1,0)],road[min(i+1,len(road)-1)]
                dx,dz=b[0]-a[0],b[1]-a[1]
                offset=1.55/(math.hypot(dx,dz) or 1.)
                path.append(point(x-dz*offset,z+dx*offset))
                self.home_lane[tuple(path[-1])]=point(x+dz*offset,z-dx*offset)
            if departing:return path
            # Continue along the same road between neighbouring incidents.
            # A fresh grid search here would cut across the sidewalk and
            # swing a long vehicle into the lamps at the village entrance.
            x,_,z=c['position']
            if abs(x)<3. and z>=junction[1]:return path[2:]
            if z<=approach[-1][1] and abs(x-approach[-1][0])<4.:return path[-1:]
            i=min(range(2,len(path)),key=lambda i:math.dist(c['position'],path[i]))
            return path[i:] if math.dist(c['position'],path[i])<4. else []
        if not departing and (abs(x)>3. or z<junction[1]):return []
        paths=[[junction], [junction,link]]
        for name,reverse in (('west-country',True),('village-south',True),('east-country',False)):
            branch=self.routes.get(name,[])
            if reverse:branch=branch[::-1]
            paths.append(([junction] if name=='west-country' else [junction,link])+branch[1:])
        x,z=goal[0],goal[2]
        if abs(x)<JET_RANGE and junction[1]<z<150.:route=[[0.,z]]
        elif abs(x)<JET_RANGE and abs(z)<junction[1]:route=[junction,link]
        else:
            _,n,i=min((math.hypot(x-a,z-b),n,i) for n,path in enumerate(paths) for i,(a,b) in enumerate(path))
            route=paths[n][:i+1]
        exit_lane=[point(side*3.6,home[2]),point(0.,home[2]-3.6)] if departing else []
        return exit_lane+[point(a,b) for a,b in route]

    def plan(self,world,c,goal,parts,returning):
        parked=[{'bounds':car_bounds(v['position'],v['yaw'],v)}
                for v in self.traffic.cars.values() if v is not c and
                not v.get('towed') and abs(v['speed'])<.2]
        for service in (self.traffic.service,self.traffic.medical):
            if service and service.station:parked.append({'bounds':service.bounds()})
        # A walker can be waiting at a crossing or watching the fire.
        # Replanning through that same spot would trap the truck there.
        parked.extend({'bounds':world.body_box(r['position'])}
                      for r in (*world.players.values(),*world.village.npcs)
                      if r['hp']>0 and not r.get('vehicle') and not r.get('medicalInCar'))
        grid=RecoveryGrid(world,parts,2.50,7.15,3.15,extra=parked)
        grid.blocked.update(self.bad_turns)
        start=c['position']
        if returning:
            # Approach from the road and reverse into the original bay.
            entry=local_point(goal,c['homeYaw'],0.,-8.)
            self.dock=entry
            goals=[n for n in grid.nodes(entry,1) if grid.segment(grid.point(n),entry)]
            goals=goals[:1]
        else:
            # Approach exposed sides. A neighbour can obstruct the nearest
            # facade completely. Keep the candidate count independent of
            # building size or the number of damaged parts.
            goals=[]
            building=getattr(world,'house_fires',{}).get(self.job)
            # Village addresses have a known street approach. Routing to
            # their back walls would send the engine through dense woods.
            if building and self.job not in world.village.structure.rows:
                fronts=building['fronts']
                center=[sum(axis)/len(fronts) for axis in zip(*fronts)]
                attempts=((p,yaw_to(center,p)+offset) for p in fronts for offset in (0.,.85,-.85))
            else:
                toward=yaw_to(goal,start)
                attempts=((goal,toward+angle) for angle in (0.,.65,-.65,1.35,-1.35,2.2,-2.2,math.pi))
            for target,angle in attempts:
                node=grid.nodes(local_point(target,angle,0.,-17.),0)
                if not node:continue
                q=grid.point(node[0])
                if obstruction([q[0],q[1]+2.95,q[2]],target,parts)>=.998:goals.extend(node)
        self.search=grid.plan(start,goals)

    def advance(self,world,c,now,dt,parts,goal,returning):
        if now<self.retry:return
        if self.backing:
            # Back out of tight turns along known poses (e.g. at a lamp
            # post). Check the escape path again in case a player moved.
            budget=dt*3.
            while self.track and budget>0.:
                p,a=self.track[-1]
                if math.dist(p,c['position'])>.33:break
                if self.traffic.occupied(world,c,p,a,parts):
                    c.update(speed=0.,brake=True)
                    break
                self.track.pop()
                budget-=math.dist(p,c['position'])+3.8*abs(wrap(c['yaw']-a))
                c.update(position=p,yaw=a,speed=-3.,brake=True)
            if self.track and budget<=0.:return
            self.backing=False
            self.track.clear()
            c.update(speed=0.,brake=True)
            return
        if not self.path and not self.detour and self.search is None:
            self.path=self.road_path(c,goal,returning,self.job in world.village.structure.rows)
            self.detour=True
        if not self.path:
            if self.search is None:self.plan(world,c,goal,parts,returning)
            # Same incremental obstacle search as the recovery truck.
            self.search.advance(48,time_budget=.002)
            if not self.search.done:return
            path=self.search.path
            self.search=None
            if not path:
                self.bad_turns.clear()
                self.retry=now+1.
                return
            self.path=path
            if returning:self.path.extend([self.dock,goal])
        while self.path and math.hypot(c['position'][0]-self.path[0][0],c['position'][2]-self.path[0][2])<.1:
            node=self.path.pop(0)
            if not returning and len(self.trail)<160:self.trail.append(node)
        if not self.path:
            c.update(speed=0.,brake=True)
            return
        p=c['position']
        target=self.path[0]
        distance=math.hypot(target[0]-p[0],target[2]-p[2])
        docking=returning and len(self.path)==1
        yaw=yaw_to(p,target)
        # Back clear of narrow intersections before attempting a U-turn.
        # At a kerb, rotating a seven-metre body can hit a traffic light
        # even when the previous straight run was completely unobstructed.
        reverse=docking or (abs(wrap(yaw-c['yaw']))>2.6 and
                            (returning and distance<8. or now<self.back_until))
        if docking:yaw=c['homeYaw']
        elif reverse:yaw=wrap(yaw+math.pi)
        turn=wrap(yaw-c['yaw'])
        pace=(3. if reverse else 9. if returning else 19.)*self.traffic.travel_pace
        if abs(turn)>.5:pace=min(pace,4.)
        speed=approach(abs(c['speed']),pace,dt*6.5)
        step=min(speed*dt,distance)
        if docking:step=min(step,3.*dt)
        angle=approach(0.,turn,dt*1.8)
        # Sweep the whole rotated hull. Each substep rechecks pedestrians,
        # moving cars and edits made after the route was planned.
        n=max(1,math.ceil((step+3.8*abs(angle))/.32))
        passed=[]
        for j in range(1,n+1):
            t=step*j/(n*max(.001,distance))
            x=p[0]+t*(target[0]-p[0]);z=p[2]+t*(target[2]-p[2])
            q=[x,world.terrain.height(x,z)+.085,z]
            a=wrap(c['yaw']+angle*j/n)
            if self.traffic.occupied(world,c,q,a,parts):
                c.update(speed=0.,brake=True)
                self.blocked+=dt
                if self.blocked>.65:
                    self.blocked=0.
                    self.detour=True
                    self.backing=bool(self.track)
                    self.back_until=now+3.
                    # The segment test does not model the long rear end
                    # swinging out in a turn. Avoid repeating that turn.
                    if distance<7.:
                        self.bad_turns.append((round(target[0]/GRID_CELL),round(target[2]/GRID_CELL)))
                    self.path=[]
                return
            passed.append((q,a))
        self.track.append((p,c['yaw']))
        self.track.extend(passed[:-1])
        self.blocked=0.
        c.update(position=q,yaw=a,steer=angle/max(.001,dt*1.8),
                 speed=-speed if reverse else speed,brake=reverse)
        transmission(c,c['speed'],.55,dt)

    def tick(self,world,now,dt,parts):
        t=self.traffic
        reserve=t.cars.get('fire-engine-2')
        c=t.cars.get('fire-engine-1')
        fires=dict(targets(world,now))
        if reserve:
            if reserve.get('water') and signal_powered(reserve) and now-reserve['inputAt']<.8:
                spray(world,reserve,fires,now,dt,parts,manual=True)
            elif reserve.get('waterTarget') is not None:
                reserve.update(waterTarget=None,soaking=None)
        for truck in (reserve,c):
            if not truck or truck.get('owner') or truck.get('contactVelocity'):continue
            if truck['hp']<=0 or truck.get('driverAway') and truck.get('fireDuty'):
                since=truck.setdefault('unavailableSince',now)
                if now-since>40. and all(math.dist(r['position'],truck['position'])>35. for r in world.players.values()):
                    t.restore_unseen(world,truck,parts,35.)
            else:truck.pop('unavailableSince',None)
        if not c:return
        if (not c['npc'] or c['hp']<=0 or c.get('fireAt') is not None or c.get('contactVelocity')):
            c.update(blueLight=False,siren=False,waterTarget=None,soaking=None)
            self.clear_path()
            self.job=None
            return
        if c['fireDuty']=='standby' and not fires:return
        if c['fireDuty']=='standby':
            self.trail=[]
            self.home_lane.clear()
            self.departed=now
            c.update(fireDuty='responding',blueLight=True,siren=True)
        # A player-built wall or a blocked access road must not pin the
        # only engine to one job while the next building burns. Retry a
        # stalled approach once another incident has had a chance.
        if self.job in fires:
            if c.get('soaking') is not None or math.dist(c['position'],self.checkpoint)>5.:
                self.checkpoint=c['position'][:]
                self.progress=now
            elif len(fires)>1 and now-self.progress>8.:
                self.deferred[self.job]=now+15.
                self.job=None
        if self.job not in fires:
            self.deferred={k:t for k,t in self.deferred.items() if k in fires and t>now}
            key=min(fires,key=lambda k:(self.deferred.get(k,0.),math.dist(c['position'],fires[k])),default=None)
            if self.job!=key:
                # Keep the last few swept poses so we can reverse out of
                # a tight spray position on the way to the next building.
                self.clear_path(keep_track=True)
                self.job=key
                self.checkpoint=c['position'][:]
                self.progress=now
        if self.job is not None:
            point=fires[self.job]
            c.update(parked=False,blueLight=True)
            if now-self.departed<.35:return
            # Roll out before spraying a nearby street fire. Stay put
            # when the truck itself would otherwise drive into the flames.
            if (now-self.departed>1.3 or math.dist(point,c['home'])<10.) and spray(world,c,fires,now,dt,parts):
                c.update(fireDuty='spraying',speed=0.,brake=True,siren=False)
                self.clear_path(keep_track=True)
                return
            c.update(fireDuty='responding',siren=True)
            self.advance(world,c,now,dt,parts,point,False)
        else:
            c.update(waterTarget=None,soaking=None,blueLight=False,siren=False)
            if math.dist(c['home'],c['position'])<.15:
                c.update(speed=0.,brake=True,parked=True,steer=0.)
                change=wrap(c['homeYaw']-c['yaw'])
                yaw=wrap(c['yaw']+approach(0.,change,min(.08,dt*1.8)))
                if not t.occupied(world,c,c['home'],yaw,parts):
                    c.update(position=c['home'][:],yaw=yaw)
                    if abs(wrap(yaw-c['homeYaw']))>.0001:return
                c.update(fireDuty='standby')
                self.clear_path()
                return
            if c['fireDuty']!='returning':
                self.returnedAfter=now+40.
                self.back_until=now+2.6
            if (now>=self.returnedAfter and
                    all(math.dist(c['position'],r['position'])>35. for r in world.players.values())):
                t.restore_unseen(world,c,parts,35.)
                if c['fireDuty']=='standby':
                    self.clear_path()
                    return
            c.update(fireDuty='returning')
            self.advance(world,c,now,dt,parts,c['home'],True)
