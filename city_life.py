"""Small, server-authoritative urban calendar and bounded civilian commutes.

The ordinary traffic fleet and emergency services are never resized or reset.
Two existing residents may use private cars. Fixed parking access paths are
validated at world preparation and checked against live obstacles while driving.
"""
import math
from bisect import bisect_right

SHOP_HOURS = {
    'building-0-1': ((7., 20.5), (8.5, 18.)),
    'building-1-1': ((8., 21.5), (9., 21.)),
}
DAYS = ('Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag')


def weekday(hours):
    return math.floor(hours / 24.) % 7


def opening_hours(key, hours):
    entry = SHOP_HOURS.get(key)
    return entry[weekday(hours) >= 5] if entry else None


def shop_open(key, hours):
    interval = opening_hours(key, hours)
    return interval is None or interval[0] <= hours % 24. < interval[1]


def pose(world, x, z):
    return [x, world.terrain.height(x,z)+.085,z]


def access_curve(world, car, p, a, q, b, static):
    """Fixed smooth lane-change with a full swept hull check every <= 0.3m."""
    from free_traffic import wrap
    length = math.hypot(p[0]-q[0],p[2]-q[2])
    lead = length/3
    u = [p[0]-math.sin(a)*lead,p[2]-math.cos(a)*lead]
    v = [q[0]+math.sin(b)*lead,q[2]+math.cos(b)*lead]
    points = [(p,a)]
    n = math.ceil((length+2*lead)/.25)
    for i in range(1,n+1):
        t=i/n;s=1-t
        x=s**3*p[0]+3*s*s*t*u[0]+3*s*t*t*v[0]+t**3*q[0]
        z=s**3*p[2]+3*s*s*t*u[1]+3*s*t*t*v[1]+t**3*q[2]
        dx=3*s*s*(u[0]-p[0])+6*s*t*(v[0]-u[0])+3*t*t*(q[0]-v[0])
        dz=3*s*s*(u[1]-p[2])+6*s*t*(v[1]-u[1])+3*t*t*(q[2]-v[1])
        angle=b if i==n else math.atan2(-dx,-dz)
        r=pose(world,x,z)
        if abs(wrap(angle-points[-1][1]))>.35 or world.traffic.occupied(world,car,r,angle,static,walkers=False):
            return None
        points.append((r,angle))
    return Access(points)


class Access:
    def __init__(self,points):
        self.points=points
        self.stations=[0.]
        for (p,_),(q,_) in zip(points,points[1:]):
            self.stations.append(self.stations[-1]+math.hypot(q[0]-p[0],q[2]-p[2]))
        self.length=self.stations[-1]
        self.crossing=self.sample(self.length*.5)[0]

    def crossing_in_use(self,world,pace):
        # A driver needs time to accelerate from the bay to the sidewalk.
        # Give approaching pedestrians priority *before* pulling across it.
        # The exact live hull checks still run throughout the manoeuvre.
        x,_,z=self.crossing
        lead=min(4.,.4+self.length*.5/max(1.,2.4*pace))
        for n in world.village.npcs:
            if not n['moving'] or n['hp']<=0:continue
            px,py,pz=n['position']
            if py>1.5 or abs(px-x)>4. or abs(pz-z)>10.:continue
            vx,_,vz=n['velocity']
            if abs(px+vx*lead-x)<1.9 and abs(pz+vz*lead-z)<2.8:return True
        return False

    def sample(self,d):
        from free_traffic import wrap
        if d>=self.length:return self.points[-1]
        i=max(1,bisect_right(self.stations,d))
        p,a=self.points[i-1];q,b=self.points[i]
        t=(d-self.stations[i-1])/(self.stations[i]-self.stations[i-1])
        return [v+(w-v)*t for v,w in zip(p,q)],wrap(a+wrap(b-a)*t)


class CityLife:
    # Compact residential pilot: two private cars, existing pedestrian actors.
    # Leave the full six-metre parking bay clear of house and shop paths,
    # including entrances offset from the facade centre in the native kits.
    SPECS = ((-100,-1,0,(-54.5,-41,-40),(-25,-24,-23)),
             (-101,1,1,(-55.5,-42,-41),(-25,-26)))

    def __init__(self,world):
        self.world=world
        self.trips={}
        self.cars={}
        # A player can take a car and cancel its commute. Keep only the
        # surveyed parking coordinates, independent of the live vehicle.
        self.parking={}
        self.hours=self.game_hours()
        self.checked=-math.inf
        self._day_key=None
        self._public={}
        self.prepare()
        self.visitors={}
        self.prepare_hotel()

    def game_hours(self):
        w=self.world
        return (w.day.wall()+w.day.offset)*24/w.village.day_seconds

    def refresh(self,now,hours=None):
        if now>=self.checked:
            self.checked=now+.8
            self.hours=self.game_hours() if hours is None else hours
            key=(weekday(self.hours),tuple(shop_open(k,self.hours) for k in SHOP_HOURS))
            if key!=self._day_key:
                self._day_key=key
                self._public={'weekday':DAYS[key[0]],'dayIndex':key[0],'weekend':key[0]>=5,
                              'shops':{k:{'open':shop_open(k,self.hours),'hours':opening_hours(k,self.hours)}
                                       for k in SHOP_HOURS}}

    def snapshot(self):
        self.refresh(self.world.clock())
        return {**self._public,'commuters':sum(t['phase'] in ('depart','road','arrive') for t in self.trips.values()),
                'commuteCars':len(self.trips)}

    def open(self,key):
        return shop_open(key,self.hours)

    def prepare(self):
        from free_traffic import car_bounds,road_car,wrap
        w=self.world;t=w.traffic
        if len(t.routes)<2:return
        static=t.static(w)
        # A driveway can be physically free and still cross the measured
        # walking route from a pavement to a house's front door. Check the
        # parked footprint once here, not separately for every pedestrian.
        accesses=[]
        for resident in w.village.residents.values():
            approach=next(iter(resident.paths.values()),None)
            if not approach:continue
            end=approach[0]
            start=resident.lane
            accesses.append([(min(start[i],end[i])-.4,max(start[i],end[i])+.4) for i in (0,2)])
        for i,(slot,side,index,home_z,work_z) in enumerate(self.SPECS,1):
            if slot not in w.village.life.actors:continue
            yaw=math.pi if side<0 else 0.
            direction=-math.cos(yaw)
            route=t.routes[index]
            samples=[]
            for j in range(int(route.length*4)):
                d=j*.25;x,z,a=route.sample(d)
                # Include the straight approach for bays by the first houses.
                if abs(x+65)<2 and -66<z<-3 and abs(wrap(a-yaw))<.02:samples.append((d,x,z,a))
            if not samples:continue
            npc=w.village.life.actors[slot]
            car=road_car('commute-car-'+str(i),'sedan','grand-tourer',('#536571','#8a6c58')[i-1],
                          pose(w,-65+side*7.5,home_z[0]),yaw,index,samples[0][0],5.8,
                          dict(npc['avatar']),w.clock(),w.native_buildings.get('vehicles',{}).get('grand-tourer'))
            def bay(zs):
                for z in zs:
                    for offset in (7.5,7.8,8.1):
                        x=-65+side*offset;p=pose(w,x,z)
                        if t.occupied(w,car,p,yaw,static,walkers=False):continue
                        b,s=car_bounds(p,yaw,car)
                        if any(b[0]<x1 and b[0]+s[0]>x0 and b[2]<z1 and b[2]+s[2]>z0
                               for (x0,x1),(z0,z1) in accesses):continue
                        board=[x-side*1.85,w.village.walk_height(x-side*1.85,z),z]
                        if w.blocked(board):continue
                        for lead in (9,12,15,7.5):
                            d1,x1,z1,a1=min(samples,key=lambda v:abs(v[2]-(z-direction*lead)))
                            d2,x2,z2,a2=min(samples,key=lambda v:abs(v[2]-(z+direction*lead)))
                            if min(abs(z1-z),abs(z2-z))<7.:continue
                            inbound=access_curve(w,car,pose(w,x1,z1),a1,p,yaw,static)
                            if not inbound:continue
                            outbound=access_curve(w,car,p,yaw,pose(w,x2,z2),a2,static)
                            if outbound:return {'p':p,'yaw':yaw,'board':board,'in':inbound,'out':outbound,'entry':d1,'join':d2}
                return None
            home,work=bay(home_z),bay(work_z)
            if not home or not work:continue
            self.parking[slot]={'home':home['p'][:], 'work':work['p'][:]}
            car.update(position=home['p'][:],yaw=yaw,d=home['join'],npc=False,
                       parked=True,driverAway=True,driverIndex=120+i,commuterSlot=slot)
            t.cars[car['id']]=car
            # A damaged or stolen vehicle is never invisibly reclaimed.
            trip={'slot':slot,'car':car,'home':home,'work':work,'location':'home',
                  'destination':None,'phase':'parked','progress':0.,'attempt':None,
                  'deadline':0.,'actor':npc,'life':npc['life']}
            self.trips[slot]=trip;self.cars[car['id']]=trip

    def prepare_hotel(self):
        """One legal pull-off per direction on the existing waterfront loop."""
        from free_traffic import wrap
        w=self.world;t=w.traffic
        hotel=next((b for b in w.terrain.doc.get('harbor',{}).get('buildings',())
                    if b.get('role')=='hotel'),None)
        if not hotel:return
        x=hotel['x'];front=hotel['z']-hotel['d']/2
        street=next((r for r in w.terrain.doc['roads'] if r['id']=='harbor-cross-0'),None)
        if not street:return
        road=street['points'][0][1]
        static=t.static(w)
        # Both routes already cross this block. Only sample their east/west
        # straight once; the rest of the circuit remains ordinary traffic.
        for key,direction,bx in (('car-7',-1,x-3),('car-8',1,x+8)):
            car=t.cars.get(key)
            if not car:continue
            r=t.routes[car['route']];yaw=-direction*math.pi/2
            d=next((start+abs(bx-a[0]) for start,a,b,_ in r.sections if
                    a[1]==b[1]==road and (bx-a[0])*direction>9 and (b[0]-bx)*direction>9),None)
            if d is None:continue
            q=pose(w,bx,road+direction*5.6)
            begin,end=d-9,d+9
            ax,az,a=r.sample(begin);cx,cz,b=r.sample(end)
            if abs(wrap(a-yaw))>.01 or abs(wrap(b-yaw))>.01:continue
            enter=access_curve(w,car,pose(w,ax,az),a,q,yaw,static)
            leave=access_curve(w,car,q,yaw,pose(w,cx,cz),b,static)
            if not enter or not leave:continue
            # Keep clear of the coach bay on the west side of the entrance.
            def foot(u,v):return [u,w.village.walk_height(u,v),v]
            walk=[foot(bx,q[2]+1.7)]
            if direction<0:
                walk.extend([foot(x+1.6,road-3.85),foot(x+1.6,road+4.3)])
            walk.append(foot(x+(.3 if direction<0 else .9),front-.45))
            bay={'p':q,'yaw':yaw,'board':walk[0],'in':enter,'out':leave,
                 'entry':begin,'join':end}
            self.visitors[key]=dict(car=car,hotel=bay,location='hotel',destination='hotel',
                                    phase='cruise',route=car['route'],path=walk,actor=None,check_at=0.)

    @staticmethod
    def end_visit(trip):
        c=trip['car']
        for field in ('commuteConnector','commuteStopD','commuterSlot'):c.pop(field,None)
        trip.update(phase='cruise',actor=None)

    def visit_tick(self,now):
        """Two fixed drivers. Guests inside are absent from outdoor snapshots."""
        from free_combat import active_fires,near_fire
        from vehicle_service import driver_index
        w=self.world;t=w.traffic
        for trip in self.visitors.values():
            c=trip['car'];bay=trip['hotel'];phase=trip['phase']
            if phase=='cruise':
                if (not w.world_damage.hotel_open or now<trip['check_at'] or not c['npc'] or c['route']!=trip['route'] or c.get('owner') is not None
                    or c['hp']<=65 or c.get('driverAway') or c.get('driverFlee') or c.get('eventDriver')
                    or c.get('eventStop') or c.get('passPath') or c.get('serviceState') or c.get('trafficStop')
                    or c.get('passenger') is not None or c.get('fireAt') is not None or c.get('towed')):continue
                if not 10.<(bay['entry']-c['d'])%t.routes[c['route']].length<20.:continue
                trip['check_at']=now+.75
                if (t.occupied(w,c,bay['p'],bay['yaw'],t.static(w),walkers=True)
                        or near_fire(w,bay['board'],None,active_fires(w,now),1.)):continue
                slot=-200-driver_index(c)-11*c.get('driverGeneration',0)
                c.update(commuterSlot=slot,commuteStopD=bay['entry'])
                trip.update(phase='road',progress=0.,blocked_since=None,board_wait=None)
                continue
            n=trip['actor']
            if phase=='walk' and not w.world_damage.hotel_open:
                trip['phase']='return'
            if phase=='inside':
                if w.world_damage.hotel_open and now<trip['until']:continue
                p=trip['path'][-1]
                if (w.blocked(p) or near_fire(w,p,None,active_fires(w,now),.5)
                        or not w.seat_space_clear(n,p)):continue
                n.update(position=p[:],yaw=0.,moving=False,velocity=[0.,0.,0.],
                         trail=[],motionReset=n.get('motionReset',0)+1)
                w.village.npcs.append(n)
                trip.update(phase='return',index=len(trip['path'])-2,deadline=now+35.)
            if (c.get('owner') is not None or c['hp']<=0 or c.get('towed') or c.get('serviceState')
                or c.get('driverFlee') or c.get('fireAt') is not None or c['route']!=trip['route']
                or (n is None and not c['npc']) or (n is not None and
                     (n['hp']<=0 or n.get('medicalState') or n.get('gunfire') or now>trip['deadline']
                      or not c.get('parked') or math.dist(c['position'],bay['p'])>.5))):
                self.end_visit(trip)

    def visit_walk(self,n,now,dt):
        from free_traffic import reset_motion
        from village_maintenance import pedestrian_step
        w=self.world;trip=self.visitors.get(n['driverCar'])
        if not trip or trip['actor'] is not n:return False
        c=trip['car'];path=trip['path'];i=trip['index']
        p=n['position'];goal=path[i]
        n.update(moving=False,velocity=[0.,0.,0.],activity=None)
        if math.dist(p,goal)>.16:
            if abs(goal[2]-p[2])>7.5:
                # Wait at the kerb if a vehicle will reach the crossing first.
                for other in w.traffic.nearby_cars(p,38.,c):
                    dx=other['position'][0]-goal[0];vx=-math.sin(other['yaw'])*other['speed']
                    dz=abs(other['position'][2]-(goal[2]+p[2])/2)
                    # A stopped bus swings across the crossing when leaving
                    # the bay. Its current velocity alone misses that hazard.
                    if other.get('publicBus') and other.get('commuteConnector') and dz<6. and -15.<dx<4.:return True
                    if dz<3.6 and (abs(dx)<3.5 or dx*vx<0 and abs(dx)<abs(vx)*5+3):return True
            pedestrian_step(w,n,goal,dt,now,w.village.walking_pace(n),avoid_npcs=True,search_budget=3)
        elif trip['phase']=='walk':
            if i<len(path)-1:trip['index']+=1
            else:
                w.village.npcs.remove(n)
                trip.update(phase='inside',until=now+12.+abs(n['slot'])%11)
        elif i:trip['index']-=1
        else:
            if c.get('passenger') is not None:return True
            w.village.npcs.remove(n)
            c.update(parked=False,npc=True,driverAway=False,driverHp=n['hp'],
                     speed=0.,brake=True,commuteConnector=True,abandoned=None)
            reset_motion(c)
            trip.update(phase='depart',progress=0.,blocked_since=None,actor=None)
        return True

    def cancel(self,trip):
        car=trip['car']
        for k in ('commuteConnector','commuteStopD','commuterSlot'):car.pop(k,None)
        self.cars.pop(car['id'],None)
        self.trips.pop(trip['slot'],None)

    def reinsert(self,trip,p,yaw,now,abandon=False):
        w=self.world;n=trip['actor'];c=trip['car']
        if n not in w.village.npcs:
            n.update(position=p[:],yaw=yaw,velocity=[0.,0.,0.],moving=False,trail=[],
                     activity=None,weapon=None,target=None,motionReset=n.get('motionReset',0)+1)
            w.village.npcs.append(n)
        w.village.life.journeys[n['slot']].clear(n)
        if abandon:self.cancel(trip)
        return n

    def vehicle_taken(self,car):
        trip=self.cars.get(car['id'])
        if trip and trip['actor'] in self.world.village.npcs:
            self.cancel(trip)

    def displaced_driver(self,car,p,yaw,now):
        trip=self.cars.get(car['id'])
        if trip and trip['actor'] not in self.world.village.npcs:
            return self.reinsert(trip,p,yaw,now,abandon=True)
        return None

    def before_walk(self,n,j,agenda,now,dt):
        """One short walk to the door; fall back to ordinary work on foot."""
        from house_routines import HOME_ACTIVITIES, HOUSEHOLDS, daily_walk
        from free_traffic import reset_motion
        trip=self.trips.get(n['slot'])
        if not trip:return False
        c=trip['car'];bay=trip[trip['location']]
        if (trip['life']!=n['life'] or c.get('owner') is not None or c['npc'] or
            c['hp']<=65 or c.get('towed') or c.get('fireAt') is not None or
            math.dist(c['position'],bay['p'])>.45):
            self.cancel(trip);return False
        # A village-only tick (tests, loading or paused traffic) must never
        # remove a pedestrian and leave them seated in an unsimulated car.
        if now-self.world.traffic.last>.15:return False
        if agenda[0]=='work' and trip['location']=='home' and weekday(self.hours)<5:
            destination='work'
        elif agenda[0] in HOME_ACTIVITIES and trip['location']=='work':
            destination='home'
        else:return False
        key=HOUSEHOLDS[n['slot']][destination=='work']
        if not self.world.village.life.usable(key) or destination=='work' and not self.open(key):return False
        if c.get('passenger') is not None:return False
        if trip['attempt']!=agenda:
            trip['attempt']=agenda;trip['deadline']=now+30.
        if now>=trip['deadline']:return False
        if math.dist(n['position'],bay['board'])>.22:
            daily_walk(self.world,n,bay['board'],dt,now)
            return True
        if self.world.traffic.occupied(self.world,c,c['position'],c['yaw'],self.world.traffic.static(self.world),walkers=False):return False
        j.clear(n)
        self.world.village.npcs.remove(n)
        c.update(npc=True,parked=False,driverAway=False,driverHp=n['hp'],commuteConnector=True,
                 avatar=dict(n['avatar']),speed=0.,brake=True,abandoned=None)
        reset_motion(c)
        trip.update(phase='depart',destination=destination,progress=0.,blocked_since=None)
        return True

    def step_car(self,car,dt,static,now):
        from free_traffic import approach,transmission,wrap,reset_motion
        from vehicle_dynamics import suspension_step,save_body,restore_body
        trip=self.cars.get(car['id']) or self.visitors.get(car['id'])
        if not trip or trip['phase'] not in ('road','arrive','depart'):return False
        w=self.world;t=w.traffic;c=car
        # Existing contact, owner, rescue, fire and medical code remains
        # authoritative. Never restore a displaced car to an old access pose.
        if not c['npc'] or c.get('driverAway') or c.get('owner') is not None or c.get('towed') or c.get('serviceState') or c['hp']<=0:return False
        phase=trip['phase'];dest=trip[trip['destination']]
        if phase=='road':
            t.flow.npc_step(w,c,dt,static,now)
            route=t.routes[c['route']]
            remaining=(dest['entry']-c['d'])%route.length
            if min(remaining,route.length-remaining)<.02 and abs(c['speed'])<.2:
                trip.update(phase='arrive',progress=0.,blocked_since=None)
                c.pop('commuteStopD',None);c['commuteConnector']=True
            return True
        bay=trip[trip['location']] if phase=='depart' else dest
        path=bay['out' if phase=='depart' else 'in']
        p,a=path.sample(trip['progress'])
        if math.hypot(c['position'][0]-p[0],c['position'][2]-p[2])>.5:
            c.update(driverFlee=True,driverFleeAt=now,speed=0.,brake=True)
            return True
        if c.get('driverFlee') or c.get('fireAt') is not None:
            c.update(speed=0.,brake=True);return True
        old=max(0.,c['speed'])
        remaining=path.length-trip['progress']
        speed=min(approach(old,min(2.4*t.travel_pace,math.sqrt(5*remaining)),2.8*dt),
                  remaining/max(dt,.001))
        nd=trip['progress']+speed*dt;q,a=path.sample(nd)
        before=save_body(c)
        probe,body=suspension_step(c,t.terrain,c['position'],q[0],q[2],a,dt,(speed-old)/dt,-speed*wrap(a-c['yaw'])/dt)
        c.update(body)
        if (phase=='depart' and not trip['progress'] and path.crossing_in_use(w,t.travel_pace)
                or t.occupied(w,c,probe,a,static,walkers=True)):
            restore_body(c,before);c.update(speed=0.,brake=True);transmission(c,0.,0.,dt)
            if trip.get('blocked_since') is None:trip['blocked_since']=now
            # Don't give up on someone briefly crossing the driveway. On a
            # permanent blockage, the normal driver escape logic handles
            # safe disembark, and the vehicle recovery service can take over.
            elif now-trip['blocked_since']>35.:
                c.update(driverFlee=True,driverFleeAt=now)
            return True
        trip['blocked_since']=None
        c.update(position=probe,yaw=a,speed=speed,brake=speed<old-.01,steer=0.,indicator=1 if phase=='arrive' else -1)
        trip['progress']=nd
        transmission(c,speed,.3 if speed>.05 else 0.,dt)
        if nd<path.length-.0001:return True
        if phase=='depart':
            c['d']=bay['join'];c['commuteStopD']=dest['entry'];c.pop('commuteConnector',None)
            if 'hotel' in trip:self.end_visit(trip)
            else:trip['phase']='road'
        else:
            c.update(speed=0.,brake=True,indicator=0)
            q=dest['board']
            if w.blocked(q) or any(math.dist(q,n['position'])<.7 for n in (*w.players.values(),*w.village.npcs) if n['hp']>0):
                # If someone camps beside the door, skip this visit and
                # safely pull back out with the original driver still seated.
                if 'hotel' in trip:
                    if trip['board_wait'] is None:trip['board_wait']=now
                    elif now-trip['board_wait']>8.:trip.update(phase='depart',progress=0.)
                return True
            if 'hotel' in trip:
                n=t.disembark_npc(w,c,q,now)
                trip.update(phase='walk',actor=n,index=1,deadline=now+35.)
            else:
                self.reinsert(trip,q,c['yaw'],now)
                trip.update(location=trip['destination'],destination=None,phase='parked',attempt=None)
            c.update(npc=False,parked=True,driverAway=True,abandoned=None)
            c.pop('commuteConnector',None);reset_motion(c)
        return True
