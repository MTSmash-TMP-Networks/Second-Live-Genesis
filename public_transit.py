"""Two fixed-route community shuttles on the established road network.

Stops are fitted off the live lane with verified swept entry and exit paths.
The ordinary traffic solver still handles the road, signals and contacts.
"""
import math
from city_life import pose,access_curve
from game_accounts import DEFAULT_AVATAR

SHAPE={'size':[2.04,2.38,5.25],'base':.12}
# Road-loop metres, not wall-clock destinations. Try the most direct stop
# first, and shift only within the same local corridor if a save has builds.
STOPS=(
    ('coast','Küstenweg',tuple(range(95,143,3))),
    ('country','Landpark',tuple(range(52,79,3))),
    ('village','Ortsrand',tuple(range(433,472,3))),
)
DWELL_SECONDS=8.

def shelter_offset(key):
    # The hotel bay runs parallel to the kerb. The angled village approaches
    # need room for the front and rear overhang as the shuttle turns in.
    return {'hotel':2.68,'country':2.68,'coast':4.55}.get(key,4.2)


def glass_shelter(key,p,yaw):
    """The GLB faces +Z. One owner, six separate solids and an open front."""
    from free_traffic import local_point
    position=local_point(p,yaw,shelter_offset(key),.1)
    position[1]=.042
    angle=yaw-math.pi/2
    def panel(x,z,w,d,y,h):
        poly=[]
        for u,v in ((-1,-1),(1,-1),(1,1),(-1,1)):
            a,_,b=local_point(position,angle,x+u*w/2,z+v*d/2)
            poly.append([a,b])
        xx,zz=zip(*poly)
        return dict(axes=[0,2,1],poly=poly,bounds=[
            [min(xx),position[1]+y,min(zz)],[max(xx)-min(xx),h,max(zz)-min(zz)]])
    pieces=[panel(0,-.644,4.1,.12,0,2.4),
            panel(-1.95,0,.13,1.34,0,2.4),panel(1.95,0,.15,1.34,0,2.4),
            panel(-.94,-.385,1.93,.48,0,.49),panel(-2.358,.58,.42,.49,0,1.02),
            panel(0,.01,4.14,1.66,2.35,.15)]
    bounds=panel(-.25,0,4.65,1.68,0,2.5)['bounds']
    return dict(id='bus-stop-'+key+':shelter',kind='park-part',bounds=bounds,hp=100,solid=True,
                type='glass-bus-shelter',position=position,yaw=angle,pieces=pieces)


class PublicTransit:
    def __init__(self,world,line=1):
        self.world=world;self.line=line;self.express=None
        self.car=None;self.stops=[];self.index=0;self.progress=0.;self.phase='road'
        self.until=0.;self.blocked_since=None;self.spawn_seq=0;self.reserved=[]
        self.prepare()
        self.guests=HotelGuests(self) if line==2 and self.car else None
        if line==1 and any(getattr(r,'hotel_shuttle',False) for r in world.traffic.routes):
            self.express=PublicTransit(world,2)
            self.reserved.extend(self.express.reserved)

    def prepare(self):
        from free_traffic import road_car,wrap,car_bounds,intersects as hull_intersects,nearby_collision_volume,vehicle_solid_intersects
        from village_structure import prism_overlap
        from park_life import box
        w=self.world;t=w.traffic
        if not t.routes:return
        route=0 if self.line==1 else next(i for i,r in enumerate(t.routes) if getattr(r,'hotel_shuttle',False))
        r=t.routes[route];static=t.static(w)
        c=road_car('bus-'+str(self.line),'suv','city-shuttle','#ffb519',[0.,0.,0.],0.,route,0.,6.4 if self.line==1 else 10.2,
                   {**DEFAULT_AVATAR,'model':11,'top':2,'topColor':2},w.clock(),SHAPE)
        def fit(key,label,ds):
            for d in ds:
                if d+20>=r.length:continue
                x,z,a=r.sample(d)
                if key!='hotel' and any(math.hypot(x-j['center'][0],z-j['center'][1])<17 for j in t.flow.junctions):continue
                if key!='hotel' and abs(wrap(r.sample(d+12)[2]-r.sample(d-12)[2]))>.55:continue
                for side in ((3.8,) if key=='hotel' else (4.6,5.2,5.8)):
                    bx,bz=x+math.cos(a)*side,z-math.sin(a)*side
                    p=pose(w,bx,bz);q=[bx+math.cos(a)*2.1,0.,bz-math.sin(a)*2.1];q[1]=w.village.walk_height(q[0],q[2])
                    if abs(p[1]-.085)>.025 or abs(q[1])>.025:continue
                    if w.blocked(q) or t.terrain.water(q[0],q[2])>0 or t.occupied(w,c,p,a,static,walkers=False):continue
                    shelter=glass_shelter(key,p,a)
                    if any(prism_overlap(*shelter['bounds'],part)
                           for part in nearby_collision_volume(static,*shelter['bounds'])):continue
                    corners=shelter['pieces'][-1]['poly']
                    if any(abs(w.village.walk_height(u,v))>.04 or t.terrain.water(u,v)>0 for u,v in corners):continue
                    paths=HotelGuests.platform(w,p,a,key) if self.line==2 else {}
                    if any(w.blocked(pt) or t.terrain.water(pt[0],pt[2])>0 for pt in paths.get('walkway',())):continue
                    for lead in (10,13,16):
                        xx,zz,aa=r.sample(d-lead);i=access_curve(w,c,pose(w,xx,zz),aa,p,a,static)
                        if not i:continue
                        xx,zz,aa=r.sample(d+lead);o=access_curve(w,c,p,a,pose(w,xx,zz),aa,static)
                        if not o:continue
                        if any(vehicle_solid_intersects(pp,ay,shelter,c) for path in (i,o) for pp,ay in path.points):continue
                        safe_wait=[*paths.get('queue',()),*paths.get('square',())]
                        if paths.get('gate'):safe_wait.append(paths['gate'])
                        if any(hull_intersects(pp,ay,w.body_box(q),c) for q in safe_wait
                               for path in (i,o) for pp,ay in path.points):continue
                        return dict(id=key,label=label,p=p,yaw=a,board=q,entry=d-lead,join=d+lead,enter=i,leave=o,shelter=shelter,**paths)
        specs=STOPS
        if self.line==2:
            hotel=next(b for b in w.terrain.doc['harbor']['buildings'] if b.get('role')=='hotel')
            # The physical shelter lies four metres west of the door.
            self.door=[hotel['x']-.55,0.,hotel['z']-hotel['d']/2-.45]
            x=hotel['x']-4.
            d=min(range(int(r.length)),key=lambda d:math.dist(r.center(d),(x,244)))
            station=d+x-r.center(d)[0]
            specs=(('village-center','Dorf',range(118,102,-2)),('hotel','Hotel Hafenblick',(station,)))
        for key,label,ds in specs:
            stop=fit(key,label,ds)
            if stop:self.stops.append(stop)
        if len(self.stops)<2:
            self.stops=[];return
        self.stops.sort(key=lambda s:s['entry'])
        # Start upstream with a clear, real road pose, not at an occupied bay.
        for offset in range(10,65 if self.line==1 else 118,4):
            d=(self.stops[0]['entry']-offset)%r.length
            x,z,a=r.sample(d);p=pose(w,x,z)
            if any(math.hypot(x-j['center'][0],z-j['center'][1])<14 for j in t.flow.junctions):continue
            if t.occupied(w,c,p,a,static,walkers=False):continue
            if any(math.hypot(x-car['position'][0],z-car['position'][2])<11 for car in t.cars.values()):continue
            c.update(position=p,yaw=a,d=d,publicBus=True,busLine=self.line,busAtStop=False,busNextStop=self.stops[0]['label'],
                     driverIndex=179+self.line,commuteStopD=self.stops[0]['entry'])
            self.car=c;t.cars[c['id']]=c
            for index,stop in enumerate(self.stops):
                for x,_,z in (stop['board'],*stop.get('walkway',())):
                    self.reserved.append(box(x-.5,z-.5,x+.5,z+.5,2.))
                self.reserved.extend(car_bounds(pp,ay,c) for path in (stop['enter'],stop['leave']) for pp,ay in path.points)
                ident='bus-stop-'+stop['id']
                part=stop['shelter'];bounds=part['bounds']
                self.reserved.append(bounds)
                row=dict(id=ident,kind='transit-stop',label='Bus '+str(self.line)+' · '+stop['label'],bounds=bounds,hp=100,paths=[],colliders=[part],
                         side=1,aisle=stop['board'][0],center=stop['board'][2],
                         platform={'position':stop['p'][:],'board':stop['board'][:],'yaw':stop['yaw'],'shelter':part['position']})
                row['platform']['stops']=[s['label'] for s in self.stops]
                row['platform']['destination']=self.stops[(index+1)%len(self.stops)]['label']
                w.public_life.add(row)
            return
        self.stops=[]

    def next_stop(self,c):
        self.index=(self.index+1)%len(self.stops);s=self.stops[self.index]
        c.update(busAtStop=False,busNextStop=s['label'],commuteStopD=s['entry'])
        self.progress=0.;self.phase='road'

    def yield_blockers(self,probe,yaw,now):
        """A stationary shuttle still needs a clear swept path.

        Ask only live NPCs actually blocking the next movement to step aside.
        Never waive collision checks or move a player out of the way.
        """
        from free_traffic import intersects,local_point
        w=self.world;c=self.car;s=self.stops[self.index]
        checked=0;blocked=False
        # Reserve a few metres of the inbound lane as well as the bay;
        # a late pedestrian can block the entry point itself.
        road_probes=[]
        if self.phase=='road':
            route=w.traffic.routes[c['route']]
            remaining=(s['entry']-c['d'])%route.length
            for offset in range(7):
                x,z,a=route.sample(c['d']+min(remaining,offset))
                road_probes.append(([x,c['position'][1],z],a))
        for n in w.village.npcs:
            if n['hp']<=0 or n.get('medicalInCar') or not intersects(probe,yaw,w.body_box(n['position']),c):continue
            blocked=True
            if n.get('medicalState') or n.get('vehicleDownAt') is not None or n.get('seat'):continue
            request=n.get('busYield')
            if request and request['bus']==c['id'] and now<request['until']:continue
            if now<n.get('busYieldRetry',0.):continue
            if checked>=2:break
            checked+=1;n['busYieldRetry']=now+.8
            p=n['position']
            candidates=[]
            if n.get('busGuest') and self.guests and n['busStop']==self.index:
                candidates.extend(s.get('queue',()))
                candidates.extend(s.get('square',()))
            # Try both sides of the actual bus. Keep the chosen point clear
            # of the full entry and exit paths so nobody blocks it again.
            dx,dz=p[0]-c['position'][0],p[2]-c['position'][2]
            lateral=math.cos(c['yaw'])*dx-math.sin(c['yaw'])*dz
            along=math.sin(c['yaw'])*dx+math.cos(c['yaw'])*dz
            for sign in (1 if lateral>=0 else -1,-1 if lateral>=0 else 1):
                for offset in (2.35,3.15,4.0):
                    for forward in (0.,-1.0,1.0):
                        q=local_point(c['position'],c['yaw'],offset*sign,max(-3.3,min(3.3,along))+forward)
                        q[1]=w.village.walk_height(q[0],q[2],p[1])
                        candidates.append(q)
            for q in sorted(candidates,key=lambda q:math.dist(q,p)):
                if abs(q[1]-p[1])>.30 or math.dist(q,p)<.65 or w.blocked(q):continue
                if w.terrain.water(q[0],q[2])>max(0.,q[1]+.05) or not w.seat_space_clear(n,q):continue
                box=w.body_box(q)
                if any(intersects(pp,a,box,c) for pp,a in road_probes):continue
                if any(intersects(pp,a,box,c) for path in (s['enter'],s['leave']) for pp,a in path.points):continue
                if any(other is not n and (req:=other.get('busYield')) and now<req['until'] and math.dist(q,req['goal'])<.7
                       for other in w.village.npcs):continue
                n.pop('navPlan',None)
                n.pop('vehicleEvadeGoal',None);n['vehicleEvadeUntil']=0.
                n['busYield']={'bus':c['id'],'stop':self.index,'goal':q,'until':now+12.}
                break
        return blocked

    def pedestrian_yield(self,n,now,dt):
        from village_maintenance import pedestrian_step
        request=n.get('busYield')
        if not request:return False
        if self.car is None or request['bus']!=self.car['id']:
            if self.express:return self.express.pedestrian_yield(n,now,dt)
            n.pop('busYield',None);return False
        if (now>=request['until'] or self.index!=request['stop'] or self.phase not in ('road','arrive','depart')
                or not self.car['npc'] or self.car['hp']<=0 or self.car.get('fireAt') is not None
                or self.car.get('driverFlee') or self.car.get('driverAway') or n['hp']<=0
                or n.get('vehicleDownAt') is not None or n.get('medicalState') or n.get('seat')):
            n.pop('busYield',None);return False
        n.update(velocity=[0.,0.,0.],moving=False,activity=None,stance='walk')
        if math.dist(n['position'],request['goal'])>.15:
            pedestrian_step(self.world,n,request['goal'],dt,now,1.7,stop=.05,avoid_npcs=True,search_budget=5)
        return True

    def step(self,c,dt,static,now):
        from free_traffic import approach,transmission,wrap,reset_motion
        from vehicle_dynamics import suspension_step,save_body,restore_body
        if self.car is not c:return self.express.step(c,dt,static,now) if self.express else False
        t=self.world.traffic;r=t.routes[c['route']]
        if not c['npc'] or c.get('driverAway') or c.get('owner') is not None or c.get('serviceState') or c.get('towed') or c['hp']<=0 or c.get('fireAt') is not None or c.get('driverFlee'):
            c['busAtStop']=False
            return False
        if self.spawn_seq!=c['spawnSeq']:
            self.spawn_seq=c['spawnSeq'];self.phase='road';self.progress=0.;self.blocked_since=None
            self.index=min(range(len(self.stops)),key=lambda i:(self.stops[i]['entry']-c['d'])%r.length)
            c.pop('commuteConnector',None);c.update(busAtStop=False,busNextStop=self.stops[self.index]['label'],commuteStopD=self.stops[self.index]['entry'])
        s=self.stops[self.index]
        if self.phase=='road':
            c['commuteStopD']=s['entry']
            remain=(s['entry']-c['d'])%r.length
            if .02<remain<10.:
                # The last metres are a pedestrian zone. Hold before the
                # ordinary road solver can make contact with somebody
                # who is still crossing the entry lane.
                x,z,a=r.sample(c['d']+min(remain,max(.85,abs(c['speed'])*dt+.60)))
                if self.yield_blockers([x,c['position'][1],z],a,now):
                    c.update(speed=0.,brake=True)
                    transmission(c,0.,0.,dt)
                    return True
            t.flow.npc_step(self.world,c,dt,static,now)
            remain=(s['entry']-c['d'])%r.length
            if min(remain,r.length-remain)<.02 and abs(c['speed'])<.2:
                self.phase='arrive';self.progress=0.;self.blocked_since=None
                c.pop('commuteStopD',None);c['commuteConnector']=True
            return True
        if self.phase=='dwell':
            c.update(speed=0.,brake=True,indicator=0)
            transmission(c,0.,0.,dt)
            # Finish an already-started exchange before closing the doors.
            # A bounded grace period still lets the timetable recover.
            if now>=self.until and self.guests and now<self.dwell_limit and self.guests.exchange_pending():
                self.until=min(self.dwell_limit,now+.65)
            if now>=self.until:
                self.phase='depart';self.progress=0.;self.blocked_since=None
                c['busAtStop']=False
            return True
        path=s['enter' if self.phase=='arrive' else 'leave']
        p,a=path.sample(self.progress)
        # A pushed shuttle must not snap back to its saved path. Recovery is
        # handled by the same disabled-driver/service path as ordinary cars.
        if math.hypot(c['position'][0]-p[0],c['position'][2]-p[2])>.55:
            c.update(driverFlee=True,driverFleeAt=now,speed=0.,brake=True,busAtStop=False);return True
        old=max(0.,c['speed']);remaining=path.length-self.progress
        speed=min(approach(old,min(2.4*t.travel_pace,math.sqrt(5*remaining)),2.8*dt),remaining/max(dt,.001))
        nd=self.progress+speed*dt;q,a=path.sample(nd);before=save_body(c)
        probe,body=suspension_step(c,t.terrain,c['position'],q[0],q[2],a,dt,(speed-old)/dt,-speed*wrap(a-c['yaw'])/dt)
        c.update(body)
        if t.occupied(self.world,c,probe,a,static,walkers=True):
            restore_body(c,before);c.update(speed=0.,brake=True);transmission(c,0.,0.,dt)
            self.yield_blockers(probe,a,now)
            if self.blocked_since is None:self.blocked_since=now
            elif now-self.blocked_since>35.:
                c.update(driverFlee=True,driverFleeAt=now,busAtStop=False)
            return True
        self.blocked_since=None
        c.update(position=probe,yaw=a,speed=speed,brake=speed<old-.01,steer=0.,indicator=1 if self.phase=='arrive' else -1)
        self.progress=nd;transmission(c,speed,.3 if speed>.05 else 0.,dt)
        if nd<path.length-.0001:return True
        if self.phase=='arrive':
            c.update(speed=0.,brake=True,indicator=0,busAtStop=True);self.phase='dwell';self.until=now+DWELL_SECONDS;self.dwell_limit=self.until+6.
            c['busNextStop']=self.stops[(self.index+1)%len(self.stops)]['label']
            reset_motion(c,preserve_body=True)
        else:
            c['d']=s['join'];c.pop('commuteConnector',None);self.next_stop(c)
        return True


class HotelGuests:
    """Three pairs rotate between the village, bus and hotel. The rear
    seats leave the normal passenger seat available to the player."""
    @staticmethod
    def platform(world,p,yaw,key):
        from free_traffic import local_point
        points=[]
        def point(x,z):
            q=local_point(p,yaw,x,z)
            q[1]=world.village.walk_height(q[0],q[2])
            points.append(q)
            return q
        waiting=shelter_offset(key)-.58
        path=dict(door=point(1.58,-.82),gate=point(2.1,-.82),queue=[point(waiting,1.28),point(waiting,.30)])
        if key=='hotel':
            path['front']=point(2.05,-2.97)
            path['square']=[point(2.5,-2.8),point(2.5,-3.8)]
        else:path['square']=[point(3.,-4.8),point(3.,-3.45)]
        return dict(path,walkway=points)

    def __init__(self,line):
        self.line=line;self.world=w=line.world
        self.riders=[];self.next_exit=0.
        for i,model in enumerate((3,12,8,15,2,11)):
            stop=1 if i in (2,3) else 0
            q=line.door if stop else line.stops[stop]['queue' if i<2 else 'square'][i%2]
            n=w.public_life.pedestrian(-1430-i,'Hotelgast',model,i+2,q,'hotel')
            n.update(busGuest=True,busSeat=i%2,busStop=stop,busState='hotel' if stop else 'waiting',
                     busReady=w.clock()+(30.+i*2. if i>=2 else 0.))
            self.riders.append(n)
            if not stop:w.village.npcs.append(n)

    def manifest(self):
        self.line.car['busPassengers']=[dict(slot=n['slot'],avatar=n['avatar'],seat=n['busSeat'])
                                        for n in self.riders if n['busState']=='riding']

    def appear(self,n,q,state):
        w=self.world
        if not q or not w.seat_space_clear(n,q):return False
        w.reset_resident_motion(n)
        n.update(position=q[:],home=q[:],navSafe=q[:],busState=state)
        w.village.npcs.append(n)
        return True

    def tick(self,now):
        line=self.line;c=line.car
        if self.world.traffic.cars.get(c['id']) is not c:return
        broken=not c['npc'] or c['hp']<=0 or c.get('driverFlee') or c.get('driverAway') or c.get('fireAt') is not None
        for n in self.riders:
            if not self.world.world_damage.hotel_open:
                if n['busState']=='hotel' and not n.get('evacuating'):
                    n.update(busReady=now,evacuating=True)
                if n['busState'] in ('entering','arriving'):
                    n['busState']='leaving'
            if n['busState']=='hotel' and now>=n['busReady']:
                if not self.appear(n,line.door,'leaving'):n['busReady']=now+.5
            if n['busState']!='riding' or now<self.next_exit:continue
            if broken:
                q=self.world.traffic.safe_exit(self.world,c)
                if self.appear(n,q,'waiting'):
                    n['busStop']=min(range(2),key=lambda i:math.dist(q,line.stops[i]['board']))
                    self.manifest()
                self.next_exit=now+1.
            elif c.get('busAtStop') and line.index!=n['busStop']:
                stop=line.index
                if self.appear(n,line.stops[stop]['door'],'arriving' if stop else 'waiting'):
                    n.update(busStop=stop,busReady=now+40.+n['busSeat']*4. if not stop else now)
                    self.manifest()
                self.next_exit=now+.9

    def exchange_pending(self):
        stop=self.line.index
        return any(n['busState']=='riding' and n['busStop']!=stop or
                   n.get('busBoarding') and n['busStop']==stop and n['busState']=='waiting'
                   and n['hp']>0 for n in self.riders)

    def walk(self,n,now,dt):
        from village_maintenance import pedestrian_step
        line=self.line;seat=n['busSeat'];stop=n['busStop'];s=line.stops[stop]
        n.update(velocity=[0.,0.,0.],moving=False,activity=None)
        state=n['busState'];boarding=False
        # Don't send two pairs towards the same door/queue position.
        prior=any(x is not n and x['busStop']==stop and x['busSeat']==seat and x['busState']=='waiting'
                  and x['hp']>0 and (x['busReady'],x['slot'])<(n['busReady'],n['slot']) for x in self.riders)
        if (state=='waiting' and prior) or (not stop and now<n['busReady']):
            goal=s['square'][seat]
        elif state in ('arriving','leaving'):
            # Turn at the open end of the shelter, clear of the glass.
            goal=s['front']
        elif state=='entering':
            goal=line.door
        else:
            boarding=((stop or self.world.world_damage.hotel_open) and line.car.get('busAtStop') and line.index==stop and now>=n['busReady']
                      and now>=self.next_exit and not prior and (n.get('busBoarding') or now<line.until-.15)
                      # Only one person can cross the narrow gate at a time.
                      # Keep the second rider under the canopy until it clears.
                      and not any(x is not n and x.get('busBoarding') and x['busState']=='waiting'
                                  and x['busStop']==stop and x['hp']>0 for x in self.riders)
                      and not any(x['busState']=='riding' and (x['busStop']!=stop or x['busSeat']==seat)
                                  for x in self.riders))
            if boarding:
                n['busBoarding']=True
                # Reach the curb-side gate before approaching the door.
                # This keeps approach paths outside the swept shuttle hull.
                if n.get('busAtGate') or math.dist(n['position'],s['gate'])<.18:
                    n['busAtGate']=True;goal=s['door']
                else:goal=s['gate']
            else:goal=s['queue'][seat]
        if not boarding:
            n.pop('busBoarding',None);n.pop('busAtGate',None)
        if math.dist(n['position'],goal)>.13:
            pedestrian_step(self.world,n,goal,dt,now,1.5,stop=.05,avoid_npcs=True,search_budget=5)
        elif state in ('arriving','leaving'):
            n['busState']='entering' if state=='arriving' else 'waiting'
        elif state=='entering':
            self.world.village.npcs.remove(n)
            n.update(busState='hotel',busReady=now+62.+seat*4.,evacuating=False)
        elif boarding and goal is s['gate']:
            n['busAtGate']=True
        elif boarding:
            n.pop('busBoarding',None);n.pop('busAtGate',None)
            self.world.village.npcs.remove(n)
            n['busState']='riding'
            self.manifest()
        else:
            n['yaw']=s['yaw']+math.pi/2
