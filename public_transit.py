"""One fixed-route community shuttle on the established road network.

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

class PublicTransit:
    def __init__(self,world):
        self.world=world
        self.car=None;self.stops=[];self.index=0;self.progress=0.;self.phase='road'
        self.until=0.;self.blocked_since=None;self.spawn_seq=0;self.reserved=[]
        self.prepare()

    def prepare(self):
        from free_traffic import road_car,wrap,car_bounds,intersects as hull_intersects
        from park_life import box
        w=self.world;t=w.traffic
        if not t.routes:return
        r=t.routes[0];static=t.static(w)
        c=road_car('bus-1','suv','city-shuttle','#ffb519',[0.,0.,0.],0.,0,0.,6.4,
                   {**DEFAULT_AVATAR,'model':11,'top':2,'topColor':2},w.clock(),SHAPE)
        def fit(key,label,ds):
            for d in ds:
                if d+20>=r.length:continue
                x,z,a=r.sample(d)
                if any(math.hypot(x-j['center'][0],z-j['center'][1])<17 for j in t.flow.junctions):continue
                if abs(wrap(r.sample(d+12)[2]-r.sample(d-12)[2]))>.55:continue
                for side in (4.6,5.2,5.8):
                    bx,bz=x+math.cos(a)*side,z-math.sin(a)*side
                    p=pose(w,bx,bz);q=[bx+math.cos(a)*2.1,0.,bz-math.sin(a)*2.1];q[1]=w.village.walk_height(q[0],q[2])
                    if abs(p[1]-.085)>.025 or abs(q[1])>.025:continue
                    if w.blocked(q) or t.terrain.water(q[0],q[2])>0 or t.occupied(w,c,p,a,static,walkers=False):continue
                    sx,sz=q[0]+math.cos(a)*1.5,q[2]-math.sin(a)*1.5
                    y=w.village.walk_height(sx,sz)
                    sign=box(sx-.12,sz-.56,sx+.12,sz+.56,1.55)
                    sign[0][1]=y
                    if w.blocked([sx,y,sz]) or t.terrain.water(sx,sz)>0:continue
                    for lead in (10,13,16):
                        xx,zz,aa=r.sample(d-lead);i=access_curve(w,c,pose(w,xx,zz),aa,p,a,static)
                        if not i:continue
                        xx,zz,aa=r.sample(d+lead);o=access_curve(w,c,p,a,pose(w,xx,zz),aa,static)
                        if not o:continue
                        if any(hull_intersects(pp,ay,sign,c) for path in (i,o) for pp,ay in path.points):continue
                        return dict(id=key,label=label,p=p,yaw=a,board=q,entry=d-lead,join=d+lead,enter=i,leave=o,sign=sign)
        for key,label,ds in STOPS:
            stop=fit(key,label,ds)
            if stop:self.stops.append(stop)
        if len(self.stops)<2:
            self.stops=[];return
        self.stops.sort(key=lambda s:s['entry'])
        # Start upstream with a clear, real road pose, not at an occupied bay.
        for offset in range(10,65,4):
            d=(self.stops[0]['entry']-offset)%r.length
            x,z,a=r.sample(d);p=pose(w,x,z)
            if any(math.hypot(x-j['center'][0],z-j['center'][1])<14 for j in t.flow.junctions):continue
            if t.occupied(w,c,p,a,static,walkers=False):continue
            if any(math.hypot(x-car['position'][0],z-car['position'][2])<11 for car in t.cars.values()):continue
            c.update(position=p,yaw=a,d=d,publicBus=True,busAtStop=False,busNextStop=self.stops[0]['label'],
                     driverIndex=180,commuteStopD=self.stops[0]['entry'])
            self.car=c;t.cars[c['id']]=c
            for stop in self.stops:
                self.reserved.append(box(stop['board'][0]-.5,stop['board'][2]-.5,stop['board'][0]+.5,stop['board'][2]+.5,2.))
                self.reserved.extend(car_bounds(pp,ay,c) for path in (stop['enter'],stop['leave']) for pp,ay in path.points)
                bounds=stop['sign'];ident='bus-stop-'+stop['id']
                part=dict(id=ident+':sign',kind='park-part',bounds=bounds,hp=100,solid=True,type='sign')
                row=dict(id=ident,kind='transit-stop',label='Bus 1 · '+stop['label'],bounds=bounds,hp=100,paths=[],colliders=[part],
                         side=1,aisle=stop['board'][0],center=stop['board'][2],
                         platform={'position':stop['p'][:],'board':stop['board'][:],'yaw':stop['yaw']})
                w.public_life.add(row)
            return
        self.stops=[]

    def next_stop(self,c):
        self.index=(self.index+1)%len(self.stops);s=self.stops[self.index]
        c.update(busAtStop=False,busNextStop=s['label'],commuteStopD=s['entry'])
        self.progress=0.;self.phase='road'

    def step(self,c,dt,static,now):
        from free_traffic import approach,transmission,wrap,reset_motion
        from vehicle_dynamics import suspension_step,save_body,restore_body
        if self.car is not c:return False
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
            t.flow.npc_step(self.world,c,dt,static,now)
            remain=(s['entry']-c['d'])%r.length
            if min(remain,r.length-remain)<.02 and abs(c['speed'])<.2:
                self.phase='arrive';self.progress=0.;self.blocked_since=None
                c.pop('commuteStopD',None);c['commuteConnector']=True
            return True
        if self.phase=='dwell':
            c.update(speed=0.,brake=True,indicator=0)
            transmission(c,0.,0.,dt)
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
            if self.blocked_since is None:self.blocked_since=now
            elif now-self.blocked_since>35.:
                c.update(driverFlee=True,driverFleeAt=now,busAtStop=False)
            return True
        self.blocked_since=None
        c.update(position=probe,yaw=a,speed=speed,brake=speed<old-.01,steer=0.,indicator=1 if self.phase=='arrive' else -1)
        self.progress=nd;transmission(c,speed,.3 if speed>.05 else 0.,dt)
        if nd<path.length-.0001:return True
        if self.phase=='arrive':
            c.update(speed=0.,brake=True,indicator=0,busAtStop=True);self.phase='dwell';self.until=now+DWELL_SECONDS
            c['busNextStop']=self.stops[(self.index+1)%len(self.stops)]['label']
            reset_motion(c,preserve_body=True)
        else:
            c['d']=s['join'];c.pop('commuteConnector',None);self.next_stop(c)
        return True
