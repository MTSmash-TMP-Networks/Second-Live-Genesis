"""Escorted walks, a reserved rear seat and physical intake at the station."""
from dataclasses import dataclass
import math

from free_traffic import local_point, vehicle_dimensions
from police_station import cell_occupied, cell_route, set_cell_locked
from village_maintenance import pedestrian_step

CUSTODY = 12.


def available_station(w):
    return w.police_station and 'police' not in w.building_ruins and 'police' not in w.house_fires


def driver_exits(car):
    # A reserved, unoccupied car neither drives nor exposes a seated hitbox.
    car.update(patrolDriverOut=True,driverAway=True,npc=False,patrolHalt=True,
               speed=0.,brake=True,abandoned=None,driverFlee=False,siren=False)


def driver_boards(car,driver):
    car.pop('patrolDriverOut',None)
    car.update(npc=True,driverAway=False,driverHp=driver['hp'],avatar=driver['avatar'],
               patrolDriverSlot=driver['slot'])


def stop_walking(actor):
    actor.update(moving=False,velocity=[0.,0.,0.])
    actor.pop('navPlan',None)


def walk(w,actor,goal,dt,now,stop=.12):
    actor['moving']=False
    if math.dist(actor['position'],goal)<=stop+.05:
        stop_walking(actor)
        return True
    pedestrian_step(w,actor,goal,dt,now,1.95,stop=stop,avoid_npcs=True,boarding=True)
    if not actor['moving']:actor['velocity']=[0.,0.,0.]
    actor['move_at']=now
    return False


def door_point(w,car,side,front=False):
    width,_,length=vehicle_dimensions(car)
    p=local_point(car['position'],car['yaw'],side*(width/2+.83),length*(-.09 if front else .17))
    p[1]=w.village.walk_height(p[0],p[2])
    if w.terrain.water(p[0],p[2])>max(0.,p[1]+.05) or w.blocked(p):return None
    return p


def free(w,p,actor):
    return not any(a is not actor and a['hp']>0 and not a.get('vehicle') and
                   math.dist(p,a['position'])<.7 for a in (*w.players.values(),*w.village.npcs))


@dataclass
class Transport:
    stage: str = 'escort'
    side: int = 0
    until: float = 0.
    cell: int = None
    seat_officer: dict = None
    solo: bool = False
    waypoint: int = 0

    def begin(self,stage,now,seconds):
        self.stage=stage
        self.until=now+seconds

    def board(self,w,case,now):
        c,n,a=case.patrol,case.officer,case.actor
        # The same two people are either on the street or in their seats.
        # Only the player uses the ordinary passenger lease.
        w.village.npcs.remove(n)
        self.seat_officer=n
        case.officer=None
        # After losing their partner the remaining officer takes the wheel.
        # Do not render the same avatar in the escort seat as well.
        self.solo=bool(c.get('patrolDriverOut'))
        if self.solo:driver_boards(c,n)
        else:c['patrolPartner']=n['avatar']
        c.update(custodySide=self.side,patrolHalt=True)
        if case.player is None:
            w.village.npcs.remove(a)
            c.update(custodyNpc=a['avatar'],custodySlot=a['slot'])
        else:
            c['passenger']=case.player
        a.update(position=c['position'][:],yaw=c['yaw'],vehicle=c['id'],vehicleRole='passenger',move_at=now)
        self.begin('boarding',now,1.2)

    def alight(self,w,case,now,p):
        c,a=case.patrol,case.actor
        if case.player is not None:
            w.traffic.release(case.player,a,now)
        else:
            a.pop('vehicle',None)
            a.pop('vehicleRole',None)
            a['motionReset']=a.get('motionReset',0)+1
            w.village.npcs.append(a)
        a.update(position=p,move_at=now,vehiclePushed=True,navSafe=p[:],trail=[])
        stop_walking(a)
        for k in ('custodySide','custodyNpc','custodySlot'):c.pop(k,None)

    def cleanup(self,w,case,now):
        if self.stage=='cell':set_cell_locked(w,self.cell,False)
        c,a=case.patrol,case.actor
        if c and c.get('custodySide'):
            if a.get('vehicle')==c['id'] and a['life']==case.life:
                # Emergency release after a breakdown or fire. Never strand
                # a player under the car or replace a new life's position.
                p=w.traffic.safe_exit(w,c,case.player)
                self.alight(w,case,now,p or w.vehicle_explosion_spawn())
            for k in ('custodySide','custodyNpc','custodySlot'):c.pop(k,None)
        stop_walking(a)
        if case.player is None and w.village.event.actor is a:
            w.village.event.finish(now)

    def escort(self,w,case,now,dt):
        c,a,n=case.patrol,case.actor,case.officer
        if abs(c['speed'])>.2:return
        if not self.side:
            choices=[]
            for side in (-1,1):
                q=door_point(w,c,side)
                front=door_point(w,c,side,True)
                if q and front:
                    # Choose an approach for both people. Picking solely by
                    # the detainee can make them cross at the front bumper.
                    choices.append((math.dist(q,a['position'])+math.dist(front,n['position']),side))
            if not choices:return
            self.side=min(choices)[1]
        q=door_point(w,c,self.side)
        front=door_point(w,c,self.side,True)
        if not q or not front:
            self.side=0
            return
        # If the officer is between the suspect and the car, lead the
        # way. Waiting directly in the return path blocks narrow sidewalks.
        gap=math.dist(a['position'],q)
        if gap>3. and math.dist(n['position'],q)>gap+.25:
            walk(w,n,a['position'],dt,now,1.12)
        elif math.dist(n['position'],a['position'])<2.8 or gap<=3.:
            walk(w,n,front,dt,now,.18)
        else:stop_walking(n)
        if walk(w,a,q,dt,now) and math.dist(n['position'],front)<.27:
            stop_walking(n)
            self.board(w,case,now)

    def unload(self,w,case,now):
        c,a,n=case.patrol,case.actor,self.seat_officer
        for side in (self.side,-self.side):
            p=door_point(w,c,side)
            q=door_point(w,c,side,True)
            if p and q and free(w,p,a) and free(w,q,n):break
        else:return
        if self.side!=side:
            # Give peers an updated seat before opening the opposite door.
            self.side=c['custodySide']=side
            return
        self.alight(w,case,now,p)
        c.pop('patrolPartner',None)
        if self.solo:driver_exits(c)
        case.officer=n
        self.seat_officer=None
        stop_walking(n)
        n.update(position=q,home=q[:],navSafe=q[:],trail=[],motionReset=n.get('motionReset',0)+1,
                 activity=None,dialogue='Zur Zelle, bitte.')
        w.village.npcs.append(n)
        self.begin('intake',now,1.1)

    def step(self,law,case,now,dt):
        w=law.world
        c,a,n=case.patrol,case.actor,case.officer
        timed_out=self.stage not in ('boarding','intake') and 0.<self.until<=now
        if not available_station(w) or timed_out or now>=case.expires:
            law.finish(case,now,True)
            return
        if self.stage=='cell':return
        if self.stage=='escort':
            if self.until==0.:
                self.begin('escort',now,24.)
                n.update(activity=None)
            self.escort(w,case,now,dt)
        elif self.stage=='boarding':
            if now<self.until:return
            x,_,z=w.police_station['origin']
            # Spread concurrent deliveries along the forecourt, keeping
            # clear of the two permanently parked patrol vehicles.
            occupied=any(k is not case and k.transport and k.transport.stage in
                         ('drive','arrival','intake','booking') for k in law.cases.values())
            w.traffic._patrol_drives.pop(c['id'],None)
            c.update(patrolHalt=False,patrolTarget=[x+(16. if occupied else 12.),.085,z],siren=False)
            # A transfer from the harbor or ridge is several times longer
            # than a village trip. Allow a finite travel budget rather than
            # releasing a passenger halfway across the map.
            gap=math.dist(c['position'],c['patrolTarget'])
            seconds=75. if gap<=180. else min(180.,45.+gap/4.)
            if gap>180.:case.expires=max(case.expires,now+seconds+75.)
            self.begin('drive',now,seconds)
        elif self.stage=='drive':
            a['move_at']=now
            if case.player is None:a.update(position=c['position'][:],yaw=c['yaw'])
            if math.dist(c['position'],c['patrolTarget'])<=1.65 and abs(c['speed'])<3.:
                c.update(patrolHalt=True,siren=False)
                self.begin('arrival',now,32.)
        elif self.stage=='arrival':
            if abs(c['speed'])>.1:return
            reserved={k.transport.cell for k in law.cases.values() if k is not case and k.transport}
            self.cell=next((i for i in range(2) if i not in reserved and not cell_occupied(w,i)),None)
            if self.cell is not None:self.unload(w,case,now)
        elif self.stage=='intake':
            if now<self.until:return
            self.begin('booking',now,32.)
        elif self.stage=='booking':
            path=cell_route(w.police_station,self.cell)
            final=self.waypoint==len(path)-1
            if final and cell_occupied(w,self.cell,a):return
            reached=walk(w,a,path[self.waypoint],dt,now)
            # Follow to the corridor only. Never close the gate on the
            # officer or an uninvolved player.
            walk(w,n,path[-2] if final else a['position'],dt,now,.18 if final else 1.15)
            if not reached:return
            if not final:
                self.waypoint+=1
                return
            if not set_cell_locked(w,self.cell,True):return
            a.update(yaw=-math.pi/2,move_at=now)
            self.begin('cell',now,CUSTODY)
            case.expires=self.until
            law.detach(case,now)
