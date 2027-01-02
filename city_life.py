"""Small, server-authoritative urban calendar and bounded civilian commutes.

The ordinary traffic fleet and emergency services are never resized or reset.
Two households may share private cars. Fixed parking access paths are
validated at world preparation and checked against live obstacles while driving.
"""
import math
from bisect import bisect_right

SHOP_HOURS = {
    'building-0-1': ((7., 20.5), (8.5, 18.)),
    'building-1-1': ((8., 21.5), (9., 21.)),
    'harbor:2': ((9., 19.), (10., 17.)),     # bookshop
    'harbor:4': ((10., 23.), (11., 23.)),    # pizzeria
    'harbor:6': ((7., 21.), (8., 19.)),     # market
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

    def merge_gap(self,world,car,pace):
        # Do not enter the lane alongside a faster approaching vehicle: it
        # would brake next to the connector and both cars would wait forever.
        q,yaw=self.points[-1];fx,fz=-math.sin(yaw),-math.cos(yaw)
        lead=self.length/max(1.,2.4*pace)+1.2
        for other in world.traffic.nearby_cars(q,55.,car):
            x,_,z=other['position'];dx,dz=x-q[0],z-q[2]
            along=dx*fx+dz*fz
            if abs(dx*fz-dz*fx)>2.1 or math.cos(other['yaw']-yaw)<.75:continue
            if -max(8.,abs(other['speed'])*lead+7.)<along<5.:return False
        return True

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
        self.rider_trips={}
        self.seated={}
        self.hours=self.game_hours()
        self.checked=-math.inf
        self._day_key=None
        self._public={}
        self.prepare()
        self.visitors={}
        self.prepare_hotel()
        self.harbor_parking={key:trip['hotel'] for key,trip in self.visitors.items()}
        self.regional_visitors={}
        self.prepare_harbor_visits()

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
                'commuteCars':len(self.trips),'carpools':len(self.seated)}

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
            # Match people who actually share a home and workplace. No
            # second walker, new vehicle or extra traffic route is created.
            assignments=w.village.life.assignments
            mate=next((k for k in w.village.life.actors if k!=slot and k not in self.rider_trips and
                       assignments[k][:2]==assignments[slot][:2]),None)
            if mate is not None:
                trip['mate']=w.village.life.actors[mate]
                self.rider_trips[mate]=trip

    def shared_agenda(self,slot,agenda,hours,showers,now):
        """Coordinate only the two departure windows, not the whole day."""
        trip=self.rider_trips.get(slot)
        if not trip or trip['phase']!='parked' or weekday(hours)>=5 or now-self.world.traffic.last>.15:
            return agenda
        from house_routines import daily_routine,HOME_ACTIVITIES
        driver=trip['actor']
        if driver['hp']<=0 or driver.get('medicalState') or driver.get('life')!=trip['life']:
            return agenda
        shift=daily_routine(hours,self.world.village.life.schedule[trip['slot']],showers)
        # A partner with a later start must not turn round for breakfast
        # immediately after a short ride to work (likewise on returning).
        if trip.get('sharedShift')==shift and agenda!=shift:return shift
        trip.pop('sharedShift',None)
        if (trip['location']=='home' and shift[0]=='work' or
                trip['location']=='work' and shift[0] in HOME_ACTIVITIES):
            # A passenger might leave the shop before the driver. Set up
            # their meeting on the next normal agenda check in either order.
            if trip['attempt']!=shift:self.invite(trip,shift,now)
            meeting=trip.get('meeting')
            if meeting and meeting['agenda']==shift and now<meeting['until']:return shift
        return agenda

    def invite(self,t,agenda,now):
        n=t.get('mate');bay=t[t['location']]
        family=getattr(self.world,'households',None)
        if (not n or n['hp']<=0 or n.get('medicalState') or n not in self.world.village.npcs
                or family and family.partner(t['slot'])!=n['slot']
                or math.dist(n['position'],bay['board'])>32.
                or t.get('meeting',{}).get('agenda')==agenda):return
        path=self.rider_path(self.world,bay,t['car'],n['position'])
        t['meeting']=dict(path=path,index=2 if math.dist(n['position'],path[-1])<.3 else 0,
                          agenda=agenda,until=now+36.,life=n['life'])

    @staticmethod
    def rider_path(w,bay,car,p):
        # Walk around the nearer end of the actual chassis to the right
        # door. Keep both people outside the swept hull until both arrive.
        from free_traffic import local_point,vehicle_dimensions
        width,_,length=vehicle_dimensions(car)
        z=math.copysign(length*.5+.85,(p[2]-bay['p'][2])*math.cos(bay['yaw']))
        x=width*.5+.70
        path=[]
        for u,v in ((-1.85,z),(x,z),(x,.35)):
            q=local_point(bay['p'],bay['yaw'],u,v)
            q[1]=w.village.walk_height(q[0],q[2])
            path.append(q)
        return path

    @staticmethod
    def available(n,now):
        return (n['hp']>0 and not any(n.get(k) for k in ('medicalState','seat','target','gunfire',
                'vehicleEvadeGoal','vehicleDownAt','driverEjection','homeRoutine'))
                and now>=n['stagger_until'] and now>=n.get('socialUntil',0.))

    def walk_to_ride(self,t,n,agenda,now,dt):
        # A pedestrian removed by the driver may still be in the village's
        # copied iteration list for the current tick.
        if n['slot'] in self.seated:return True
        meeting=t.get('meeting')
        if (not meeting or t['phase']!='parked' or agenda!=meeting['agenda']
                or now>=meeting['until']
                or now-self.world.traffic.last>.15 or not self.available(n,now)):return False
        from house_routines import daily_walk
        path=meeting['path'];index=meeting['index'];goal=path[index]
        if math.dist(n['position'],goal)>.21:
            daily_walk(self.world,n,goal,dt,now)
        elif index<len(path)-1:meeting['index']+=1
        else:
            n['yaw']=t['car']['yaw']+math.pi/2
            meeting['ready']=now
            age=now-meeting.get('start',now)
            if 1.65<=age<3.35:
                n['activity']='talk'
                n['dialogue']='Ja, danke fürs Mitnehmen!' if t['location']=='home' else 'Ja, ich freue mich auf zu Hause.'
        return True

    def meet(self,t,now):
        """Return True to wait at the bay. A late partner can still walk."""
        meeting=t.get('meeting')
        if not meeting:return False
        n=t['mate'];driver=t['actor']
        if (now>=meeting['until']-.1 or n['hp']<=0 or n.get('medicalState') or
                n['life']!=meeting['life'] or n not in self.world.village.npcs):
            t.pop('meeting',None)
            return False
        driver['yaw']=t['car']['yaw']-math.pi/2
        if (now-meeting.get('ready',-math.inf)>.3 or math.dist(n['position'],meeting['path'][-1])>.24
                or not self.available(n,now)):
            meeting.pop('start',None)
            return True
        age=now-meeting.setdefault('start',now)
        if age<1.6:
            driver['activity']='talk'
            driver['dialogue']='Fahren wir zusammen zur Arbeit?' if t['location']=='home' else 'Bereit für den Heimweg?'
        return age<3.5

    def board_rider(self,t,now):
        n=t['mate'];w=self.world;c=t['car']
        w.village.life.journeys[n['slot']].clear(n)
        w.village.npcs.remove(n)
        self.seated[n['slot']]=t
        c['carpool']={'slot':n['slot'],'avatar':dict(n['avatar'])}
        t['pullAwayAt']=now+.95
        t['sharedShift']=t.pop('meeting')['agenda']

    def drop_rider(self,t,now,emergency=False):
        c=t['car']
        if 'carpool' not in c:return True
        w=self.world;n=t['mate']
        if emergency:
            q=w.traffic.safe_exit(w,c)
        else:
            bay=t[t['destination']]
            q=self.rider_path(w,bay,c,c['position'])[-1]
            if not w.seat_space_clear(n,q):
                q=None
                if now-t.setdefault('exitBlockedAt',now)>6.:
                    q=w.traffic.safe_exit(w,c,reserved=bay['board'])
        if q is None:
            t['retryExit']=now+.35
            return False
        c.pop('carpool');self.seated.pop(n['slot'])
        t.pop('retryExit',None)
        t.pop('exitBlockedAt',None)
        n.update(position=q[:],yaw=c['yaw']-math.pi/2,navSafe=q[:],trail=[],velocity=[0.,0.,0.],
                 moving=False,activity=None,dialogue=None,motionReset=n.get('motionReset',0)+1)
        w.village.life.journeys[n['slot']].clear(n)
        w.village.npcs.append(n)
        return True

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
            self.visitors[key]=dict(car=car,hotel=bay,location='hotel',destination='hotel',visitor=True,site='hotel',bay_key=key,
                                    phase='cruise',route=car['route'],path=walk,actor=None,check_at=0.)

    def prepare_harbor_visits(self):
        """Survey fixed shared spaces and access curves once at world setup."""
        from free_traffic import wrap,vehicle_dimensions
        w=self.world;t=w.traffic
        layout=w.terrain.doc.get('harbor',{})
        sites={b.get('role'): (i,b) for i,b in enumerate(layout.get('buildings',())) if b.get('role')}
        if not sites:return
        # The westbound spaces deliberately sit offset from their opposite
        # partners, so a pedestrian never crosses through a parked vehicle.
        specs=[
            ('hotel','car-7',-1,-2.),('hotel','car-8',1,9.),
            ('bookshop','book-east',1,-36.),('bookshop','book-west',-1,-52.),
            ('pizzeria','pizza-east',1,23.),('pizzeria','pizza-west',-1,31.),
            ('market','market-east',1,68.),('market','market-west',-1,81.),
        ]
        static=t.static(w);original=t.cars
        def foot(x,z):return [x,w.village.walk_height(x,z),z]
        def clear_walk(path):
            for a,b in zip(path,path[1:]):
                n=max(1,math.ceil(math.dist(a,b)/.35))
                for i in range(n+1):
                    p=[v+(u-v)*i/n for v,u in zip(a,b)]
                    if w.blocked(p,solids=static):return False
            return True

        # Survey without transient vehicle positions; live collision and
        # reservation checks still run whenever a driver attempts a visit.
        paths={}
        try:
            t.cars={}
            for key,car in original.items():
                route=t.routes[car['route']]
                if not getattr(route,'regional',False):continue
                width,_,length=vehicle_dimensions(car)
                if width>3.1 or length>6.2:continue
                plans={}
                for role,bay_key,direction,bx in specs:
                    if role not in sites:continue
                    index,site=sites[role];yaw=-direction*math.pi/2;road=244.
                    station=next((start+abs(bx-a[0]) for start,a,b,_ in route.sections
                                  if abs(a[1]-road)<1e-5 and abs(b[1]-road)<1e-5
                                  and (bx-a[0])*direction>9 and (b[0]-bx)*direction>9),None)
                    if station is None:continue
                    q=pose(w,bx,road+direction*5.6)
                    begin,end=station-9,station+9
                    ax,az,a=route.sample(begin);cx,cz,b=route.sample(end)
                    if abs(wrap(a-yaw))>.01 or abs(wrap(b-yaw))>.01:continue
                    if bay_key in paths:
                        path=paths[bay_key]
                        if not path:continue
                    elif role=='hotel':
                        # Share the exact existing hotel spaces, entry and
                        # pavement paths, not a second overlapping marking.
                        old=self.visitors.get(bay_key)
                        if not old:continue
                        path=old['path']
                    else:
                        x=site['x']+(2.335 if role=='pizzeria' else site['shop']['doorX'])
                        front=site['z']-site['d']/2+(.86 if role=='pizzeria' else 0.)
                        path=[foot(bx,q[2]+1.7)]
                        sidewalk={'bookshop':252.1,'pizzeria':252.7,'market':254.2}[role]
                        if direction<0:
                            path.extend([foot(bx,road-3.85),foot(bx,sidewalk)])
                        path.extend([foot(x,sidewalk),foot(x,front-.45),
                                     foot(x,front+.7),foot(x,front+4.8 if role=='pizzeria' else site['z']-1.)])
                        if not clear_walk(path):
                            paths[bay_key]=None;continue
                    paths[bay_key]=path
                    enter=access_curve(w,car,pose(w,ax,az),a,q,yaw,static)
                    leave=access_curve(w,car,q,yaw,pose(w,cx,cz),b,static)
                    if not enter or not leave:continue
                    bay=dict(p=q,yaw=yaw,board=path[0],entry=begin,join=end,
                             **{'in':enter,'out':leave})
                    self.harbor_parking.setdefault(bay_key,bay)
                    plans[bay_key]=dict(bay=bay,path=path,site='hotel' if role=='hotel' else 'harbor:'+str(index),
                                        role=role,bay_key=bay_key)
                if plans:
                    self.regional_visitors[key]=dict(car=car,phase='cruise',route=car['route'],visitor=True,
                        regional=True,plans=plans,order=tuple(plans),cursor=0 if key=='car-6' else (int(key.rsplit('-',1)[1])+1)%len(plans),
                        check_at=w.clock()+2.*len(self.regional_visitors),actor=None)
        finally:t.cars=original

    def all_visits(self):
        return (*self.visitors.values(),*self.regional_visitors.values())

    def visit_open(self,trip):
        site=trip.get('site')
        if site=='hotel':return self.world.world_damage.hotel_open
        return site not in self.world.world_damage.removed and self.open(site)

    def visit_for(self,key):
        return self.visitors.get(key) or self.regional_visitors.get(key)

    @staticmethod
    def end_visit(trip,now=None):
        c=trip['car']
        for field in ('commuteConnector','commuteStopD','commuterSlot'):c.pop(field,None)
        if trip['actor'] is not None:trip['actor']['activity']=None
        trip.update(phase='cruise',actor=None)
        if trip.get('regional'):
            trip['check_at']=(now if now is not None else trip.get('check_at',0.))+25.
            trip['cursor']=(trip['cursor']+1)%len(trip['order'])

    def visit_tick(self,now):
        """Bounded visits by existing drivers; one reservation per marked bay."""
        from free_combat import active_fires,near_fire
        from vehicle_service import driver_index
        w=self.world;t=w.traffic
        if self.seated:
            for ride in tuple(self.seated.values()):
                c=ride['car']
                if (now>=ride.get('retryExit',0.) and
                        (c['driverAway'] or not c['npc'] or c['hp']<=0 or c.get('towed') or c.get('serviceState'))):
                    self.drop_rider(ride,now,emergency=True)
        visits=self.all_visits()
        reserved={v['bay_key'] for v in visits if v['phase']!='cruise'}
        occupied_sites={v.get('site') for v in visits if v.get('regional') and v['phase']!='cruise'}
        active=sum(v.get('regional',False) and v['phase']!='cruise' for v in visits)
        fires=None
        for trip in visits:
            c=trip['car'];phase=trip['phase']
            if phase=='cruise':
                if (now<trip['check_at'] or not c['npc'] or c['route']!=trip['route'] or c.get('owner') is not None
                    or c['hp']<=65 or c.get('driverAway') or c.get('driverFlee') or c.get('eventDriver')
                    or c.get('eventStop') or c.get('passPath') or c.get('serviceState') or c.get('trafficStop')
                    or c.get('passenger') is not None or c.get('fireAt') is not None or c.get('towed')):continue
                route=t.routes[c['route']]
                if trip.get('regional'):
                    if active>=3:continue
                    # Pick a purpose, not just the first shop passed every
                    # lap. Rotate through the available destinations and
                    # skip closed businesses without requesting a new route.
                    order=trip['order'];plan=None
                    for offset in range(len(order)):
                        cursor=(trip['cursor']+offset)%len(order)
                        candidate=trip['plans'][order[cursor]]
                        if self.visit_open(candidate):
                            plan=candidate;trip['cursor']=cursor;break
                    if (not plan or plan['bay_key'] in reserved or plan['site'] in occupied_sites
                            or not 10.<(plan['bay']['entry']-c['d'])%route.length<20.):continue
                    key=plan['bay_key'];bay=plan['bay']
                    trip.update(site=plan['site'],role=plan['role'],bay_key=key,
                                destination=key,location=key,path=plan['path'])
                    trip[key]=bay
                else:
                    if not self.visit_open(trip) or trip['bay_key'] in reserved:continue
                    bay=trip['hotel']
                    if not 10.<(bay['entry']-c['d'])%route.length<20.:continue
                trip['check_at']=now+.75
                if fires is None:fires=active_fires(w,now)
                if (t.occupied(w,c,bay['p'],bay['yaw'],t.static(w),walkers=True)
                        or near_fire(w,bay['board'],None,fires,1.)
                        or near_fire(w,trip['path'][-1],None,fires,1.)):continue
                slot=-200-driver_index(c)-11*c.get('driverGeneration',0)
                c.update(commuterSlot=slot,commuteStopD=bay['entry'])
                trip.update(phase='road',progress=0.,blocked_since=None,board_wait=None)
                reserved.add(trip['bay_key'])
                if trip.get('regional'):
                    active+=1;occupied_sites.add(trip['site'])
                continue
            bay=trip[trip['destination']]
            n=trip['actor'];opened=self.visit_open(trip)
            if phase=='road' and not opened:
                self.end_visit(trip,now);continue
            if phase in ('walk','shop') and not opened:
                trip.update(phase='return',index=max(0,trip['index']-1),deadline=now+55.)
            if phase=='shop' and opened and now>=trip['until']:
                trip.update(phase='return',index=len(trip['path'])-2,deadline=now+55.)
            if phase=='inside':
                if opened and now<trip['until']:continue
                p=trip['path'][-1]
                if fires is None:fires=active_fires(w,now)
                if (w.blocked(p) or near_fire(w,p,None,fires,.5)
                        or not w.seat_space_clear(n,p)):continue
                n.update(position=p[:],yaw=0.,moving=False,velocity=[0.,0.,0.],
                         trail=[],motionReset=n.get('motionReset',0)+1)
                w.village.npcs.append(n)
                trip.update(phase='return',index=len(trip['path'])-2,deadline=now+55.)
            if (c.get('owner') is not None or c['hp']<=0 or c.get('towed') or c.get('serviceState')
                or c.get('driverFlee') or c.get('fireAt') is not None or c['route']!=trip['route']
                or (n is None and not c['npc']) or (n is not None and
                     (n['hp']<=0 or n.get('medicalState') or n.get('gunfire') or now>trip['deadline']
                      or not c.get('parked') or math.dist(c['position'],bay['p'])>.5))):
                self.end_visit(trip,now)

    def visit_walk(self,n,now,dt):
        from free_traffic import reset_motion
        from village_maintenance import pedestrian_step
        w=self.world;trip=self.visit_for(n['driverCar'])
        if not trip or trip['actor'] is not n:return False
        c=trip['car'];path=trip['path'];i=trip['index']
        p=n['position'];goal=path[i]
        n.update(moving=False,velocity=[0.,0.,0.],activity=None)
        if trip['phase']=='shop':
            n['activity']='purchase' if trip['until']-now<3. else 'cafe' if trip['role']=='pizzeria' else 'browse'
            return True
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
                if trip.get('site')=='hotel':
                    w.village.npcs.remove(n)
                    trip.update(phase='inside',until=now+12.+abs(n['slot'])%11)
                else:
                    # Stay physically visible inside the store, browse,
                    # then perform the existing purchase gesture.
                    until=now+9.+abs(n['slot'])%5
                    trip.update(phase='shop',until=until,deadline=until+55.)
                    n.update(yaw=math.pi,activity='browse')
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
        if 'mate' in trip:
            self.rider_trips.pop(trip['mate']['slot'],None)
            self.drop_rider(trip,self.world.clock(),emergency=True)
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
        ride=self.rider_trips.get(n['slot'])
        if ride:return self.walk_to_ride(ride,n,agenda,now,dt)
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
            if trip.get('meeting',{}).get('agenda')!=agenda:trip.pop('meeting',None)
            if j.agenda==agenda:self.invite(trip,agenda,now)
            if 'meeting' in trip:trip['meeting']['until']=trip['deadline']-.75
        if now>=trip['deadline']:return False
        if math.dist(n['position'],bay['board'])>.22:
            daily_walk(self.world,n,bay['board'],dt,now)
            return True
        if self.meet(trip,now):return True
        if self.world.traffic.occupied(self.world,c,c['position'],c['yaw'],self.world.traffic.static(self.world),walkers=False):return False
        if 'meeting' in trip:self.board_rider(trip,now)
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
        trip=self.cars.get(car['id']) or self.visit_for(car['id'])
        if not trip or trip['phase'] not in ('road','arrive','depart'):return False
        w=self.world;t=w.traffic;c=car
        # Existing contact, owner, rescue, fire and medical code remains
        # authoritative. Never restore a displaced car to an old access pose.
        if not c['npc'] or c.get('driverAway') or c.get('owner') is not None or c.get('towed') or c.get('serviceState') or c['hp']<=0:return False
        phase=trip['phase'];dest=trip[trip['destination']]
        if phase=='depart' and now<trip.get('pullAwayAt',0.):return True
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
        if (phase=='depart' and not trip['progress'] and (path.crossing_in_use(w,t.travel_pace)
                or (trip.get('regional') or c.get('carpool')) and not path.merge_gap(w,c,t.travel_pace))
                or t.occupied(w,c,probe,a,static,walkers=True)):
            restore_body(c,before);c.update(speed=0.,brake=True);transmission(c,0.,0.,dt)
            if trip.get('blocked_since') is None:trip['blocked_since']=now
            # Don't give up on someone briefly crossing the driveway. On a
            # permanent blockage, the normal driver escape logic handles
            # safe disembark, and the vehicle recovery service can take over.
            elif now-trip['blocked_since']>35. and (not trip.get('regional') or phase!='depart' or trip['progress']>0.):
                c.update(driverFlee=True,driverFleeAt=now)
            elif (c.get('carpool') and now-trip['blocked_since']>.8 and now>=trip.get('nextYield',0.)):
                trip['nextYield']=now+1.
                self.clear_driveway(c,probe,a,now)
            return True
        trip['blocked_since']=None
        c.update(position=probe,yaw=a,speed=speed,brake=speed<old-.01,steer=0.,indicator=1 if phase=='arrive' else -1)
        trip['progress']=nd
        transmission(c,speed,.3 if speed>.05 else 0.,dt)
        if nd<path.length-.0001:return True
        if phase=='depart':
            c['d']=bay['join'];c['commuteStopD']=dest['entry'];c.pop('commuteConnector',None)
            if trip.get('visitor'):self.end_visit(trip,now)
            else:trip['phase']='road'
        else:
            c.update(speed=0.,brake=True,indicator=0)
            q=dest['board']
            if w.blocked(q) or any(math.dist(q,n['position'])<.7 for n in (*w.players.values(),*w.village.npcs) if n['hp']>0):
                # If someone camps beside the door, skip this visit and
                # safely pull back out with the original driver still seated.
                if trip.get('visitor'):
                    if trip['board_wait'] is None:trip['board_wait']=now
                    elif now-trip['board_wait']>8.:trip.update(phase='depart',progress=0.)
                return True
            if trip.get('visitor'):
                n=t.disembark_npc(w,c,q,now)
                trip.update(phase='walk',actor=n,index=1,deadline=now+55.)
            else:
                if now<trip.get('retryExit',0.) or not self.drop_rider(trip,now):return True
                self.reinsert(trip,q,c['yaw'],now)
                trip.update(location=trip['destination'],destination=None,phase='parked',attempt=None)
            c.update(npc=False,parked=True,driverAway=True,abandoned=None)
            c.pop('commuteConnector',None);reset_motion(c)
        return True

    def clear_driveway(self,c,probe,yaw,now):
        # A stopped car is too slow to trigger the moving-vehicle detector.
        # Let one blocking pedestrian walk aside via the regular collision-
        # checked evade step. Never move a player or disable the hull test.
        from free_traffic import intersects
        w=self.world
        for n in w.village.npcs:
            p=n['position']
            if (math.dist(probe,p)>4. or n['moving'] or not self.available(n,now)
                    or not intersects(probe,yaw,w.body_box(p),c)):continue
            x,z=math.cos(yaw),-math.sin(yaw)
            lateral=(p[0]-probe[0])*x+(p[2]-probe[2])*z
            for side in sorted((-2.,2.),key=lambda side:abs(side-lateral)):
                q=[p[0]+x*(side-lateral),0.,p[2]+z*(side-lateral)]
                q[1]=w.village.walk_height(q[0],q[2],p[1])
                if abs(q[1]-p[1])>.30 or not w.seat_space_clear(n,q):continue
                n.update(vehicleEvadeGoal=q,vehicleEvadeAt=now,vehicleEvadeUntil=now+3.,
                         socialUntil=0.,socialPartner=None,dialogue=None)
                return
            return
