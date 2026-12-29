"""Station crews walk from their posts to the two real, player-driveable SUVs."""
from dataclasses import dataclass
import math

from police_transport import available_station, door_point, driver_boards, free, stop_walking
from town_growth import worker
from village import face_pedestrian_goal
from village_maintenance import pedestrian_step


@dataclass
class Team:
    car: dict
    side: int
    case: object = None
    stage: str = 'station'
    until: float = 0.
    retry: float = 0.


def usable(c):
    return (c['hp']>0 and c.get('owner') is None and c.get('passenger') is None
            and not (c.get('serviceState') or c.get('towed') or c.get('airborne') or c.get('contactVelocity'))
            and c.get('sinkingAt') is None and c.get('fireAt') is None
            and c.get('driverDisabledAt') is None)


def fit(n):
    return n['hp']>0 and not n.get('medicalState') and n.get('vehicleDownAt') is None


def at_home(c):
    return (math.dist(c['position'],c['home'])<.35 and abs(c['speed'])<.2
            and abs(math.remainder(c['yaw']-c['homeYaw'],math.tau))<.15)


class StationResponse:
    def __init__(self,law,cars):
        self.law=law
        self.world=w=law.world
        self.teams=[]
        self.desk=None
        if not w.police_station:return
        x,_,z=w.police_station['origin']
        # Reception remains staffed even when both cars have left.
        p=[x-.83,.06,z]
        self.desk=n=worker(0,p,w.village.last_tick)
        n.pop('builderRole')
        n.update(slot=-750,police=True,stationOfficer=True,nickname='Wache',post=p,
                 yaw=-math.pi/2,next_action=w.village.last_tick+6.)
        w.village.npcs.append(n)
        for c in cars:
            side=1 if c['home'][2]>z else -1
            team=Team(c,side)
            self.teams.append(team)
            for i,n in enumerate(self.crew(team)):
                # Leave both the intake aisle and the door swing clear.
                p=[x+1.65,.06,z+side*(2.85+i*2.35)]
                n.update(home=p[:],position=p,post=p[:],stationOfficer=True,
                         yaw=-math.pi/2,next_action=w.village.last_tick+3.+i*4.+side)
                w.village.npcs.append(n)

    def crew(self,team):
        key=team.car['id']
        return self.law.drivers[key],self.law.officers[key]

    def count(self,case):
        return sum(t.case is case and t.stage in ('approach','boarding') for t in self.teams)

    def request(self,case,now):
        if not available_station(self.world) or now<case.backup_at:return
        assigned=sum(t.case is case for t in self.teams)
        # One team first, then the second if the pursuit lasts or escalates.
        # A speed warning alone never mobilises the station.
        if case.stars<3 and (case.units or assigned):return
        if assigned and case.stars<4 and now-case.started<14. and case.units:return
        if case.searching and case.stars<3 and not case.units:return
        for team in self.teams:
            c=team.car
            if (team.stage!='station' or now<team.retry or self.world.traffic.cars.get(c['id']) is not c
                    or not usable(c) or c.get('npc') or not at_home(c)
                    or c.get('patrolTarget') or c['id'] in self.law.returning):continue
            if any(not fit(n) or not n.get('stationOfficer') or n not in self.world.village.npcs
                   or math.dist(n['position'],n['post'])>1.8 for n in self.crew(team)):continue
            c['stationDuty']=True
            team.stage='approach'
            team.until=now+18.
            team.case=case
            case.backup_at=now+3.5
            for n in self.crew(team):
                stop_walking(n)
                n.update(activity=None,dialogue='Einsatz!',walkIndex=0)
            break

    def cancel(self,case,now):
        for team in self.teams:
            if team.case is case:
                team.case=None
                if team.stage=='approach':self.stand_down(team,now)

    def stand_down(self,team,now):
        c=team.car
        team.stage='station'
        team.case=None
        team.retry=now+2.
        c.pop('stationDuty',None)
        c.pop('stationReturn',None)
        for n in self.crew(team):
            if n.get('stationOfficer'):
                n.update(dialogue=None,activity=None)
                n.pop('walkIndex',None)
                stop_walking(n)

    def evacuate(self):
        # A saved ruin can load without any of the preceding fire ticks.
        # Clear only staff still trapped inside the collapsed footprint.
        w=self.world
        x,_,z=w.police_station['origin']
        posts=[(self.desk,0.)] if self.desk else []
        posts.extend((n,team.side*(.85+i*1.1)) for team in self.teams for i,n in enumerate(self.crew(team)))
        for n,offset in posts:
            p=n['position']
            if (not n.get('stationOfficer') or not fit(n)
                    or abs(p[0]-x)>5.4 or abs(p[2]-z)>9.4):continue
            for dx in (8.,9.,10.,11.):
                q=[x+dx,.06,z+offset]
                if free(w,q,n) and not w.traffic.walk_blocked(q):
                    w.reset_resident_motion(n)
                    n.update(position=q,navSafe=q[:],activity=None,dialogue=None)
                    break

    def walk(self,n,points,now,dt,evading,pace):
        if n['slot'] in evading or not fit(n) or now<n['stagger_until']:return False
        i=n.get('walkIndex',0)
        if i>=len(points):return True
        goal=points[i]
        if math.dist(n['position'],goal)<.22:
            stop_walking(n)
            n['walkIndex']=i+1
            return i+1==len(points)
        n.update(moving=False,activity=None)
        if n['injured_legs']:pace=self.world.village.walking_pace(n)
        if not pedestrian_step(self.world,n,goal,dt,now,pace,.1,avoid_npcs=True,boarding=True,search_budget=10):
            n['velocity']=[0.,0.,0.]
        return False

    def aisle(self,team,door):
        x,_,z=self.world.police_station['origin']
        offset=z+team.side*.48
        # The bollards outside the narrow double doors prevent a direct
        # diagonal approach. Split toward the two doors behind the bumper.
        return [[x+2.9,.06,offset],[x+7.86,.06,offset],[x+7.86,.06,door[2]]]

    def approach(self,team,now,dt,evading):
        c=team.car
        crew=self.crew(team)
        w=self.world
        if (now>=team.until or not available_station(w) or not usable(c) or not at_home(c)
                or c.get('npc') or any(not fit(n) or n not in w.village.npcs for n in crew)):
            self.stand_down(team,now)
            return
        ready=True
        for side,n in zip((-1,1),crew):
            door=door_point(w,c,side,True)
            if not door or not self.walk(n,self.aisle(team,door)+[door],now,dt,evading,3.8):
                ready=False
            elif math.dist(n['position'],door)>.4:
                n['walkIndex']=3
                ready=False
        if not ready:return
        for n in crew:
            w.village.npcs.remove(n)
            n.pop('stationOfficer',None)
            n.pop('walkIndex',None)
            n.update(dialogue=None,activity=None)
        driver,partner=crew
        driver_boards(c,driver)
        c.update(parked=False,abandoned=None,patrolHalt=True,patrolPartner=partner['avatar'],
                 blueLight=True,siren=False,speed=0.,brake=True)
        team.stage='boarding'
        team.until=now+1.1

    def park(self,team,now):
        w=self.world
        c=team.car
        crew=self.crew(team)
        doors=[door_point(w,c,side,True) for side in (-1,1)]
        if any(not p or not free(w,p,n) for p,n in zip(doors,crew)):return
        for n,p in zip(crew,doors):
            w.reset_resident_motion(n)
            n.update(position=p,home=n['post'][:],navSafe=p[:],stationOfficer=True,
                     patrolOfficer=False,weapon=None,dialogue=None,activity=None,
                     walkIndex=0,postRoute=self.aisle(team,p)[::-1]+[n['post']])
            w.village.npcs.append(n)
        crew[0]['hp']=c['driverHp']
        w.traffic._patrol_drives.pop(c['id'],None)
        for field in ('patrolPartner','patrolHalt','patrolTarget','patrolDriverOut'):c.pop(field,None)
        c.update(npc=False,driverAway=True,parked=True,speed=0.,brake=True,blueLight=False,siren=False)
        self.stand_down(team,now)

    def return_on_foot(self,n):
        team=next(t for t in self.teams if t.car['id']==n['patrolUnit'])
        stop_walking(n)
        n.pop('driverCar',None)
        n.update(stationOfficer=True,patrolOfficer=False,home=n['post'][:],
                 weapon=None,activity=None,dialogue=None,walkIndex=0,
                 postRoute=self.aisle(team,n['position'])[1::-1]+[n['post']])

    def posts(self,team,now,dt,evading):
        w=self.world
        opened=available_station(w)
        x,_,z=w.police_station['origin']
        for i,n in enumerate(self.crew(team)):
            if not n.get('stationOfficer') or not fit(n) or n['slot'] in evading:continue
            if not opened:
                n.pop('postRoute',None)
                n.pop('walkIndex',None)
                n['activity']=None
                self.walk(n,[[x+8.,.06,z+team.side*(.65+i*1.25)]],now,dt,evading,3.)
                continue
            if 'postRoute' in n:
                if self.walk(n,n['postRoute'],now,dt,evading,1.9):
                    n.pop('postRoute')
                    n.pop('walkIndex',None)
                continue
            # Short rounds in the two reception wings. No per-tick route
            # search while the officer is reading or speaking to a visitor.
            if now>=n['next_action']:
                n['round']=not n.get('round')
                n['next_action']=now+8.+(abs(n['slot'])%5)
            p=n['post']
            # Keep short desk rounds off the x+2.8 escort aisle. A returning
            # patrol must be able to book a detainee even with both reserve
            # teams still at their posts.
            goal=[p[0]-.65,p[1],p[2]+team.side*.41] if n.get('round') else p
            if math.dist(n['position'],goal)>.24:
                n.pop('walkIndex',None)
                self.walk(n,[goal],now,dt,evading,1.3)
            else:
                if n['moving']:stop_walking(n)
                n.update(yaw=math.pi/2 if n.get('round') else -math.pi/2,activity='talk' if n.get('round') else None)

    def reception(self,now,dt,evading):
        n=self.desk
        if not n or not fit(n) or n['slot'] in evading or now<n['stagger_until']:return
        x,y,z=n['post']
        opened=available_station(self.world)
        call=opened and any(t.stage=='approach' for t in self.teams)
        visitor=next((a for a in self.world.players.values() if a['hp']>0 and
                      not a.get('vehicle') and math.dist(a['position'],n['position'])<3.6),None)
        if now>=n['next_action']:
            n['round']=not n.get('round')
            n['next_action']=now+7.
        goal=[x,y,z+(1.15 if n.get('round') and not (call or visitor) else 0.)] if opened else [x+9.,y,z]
        if math.dist(n['position'],goal)>.25:
            n.pop('walkIndex',None)
            n['dialogue']=None
            self.walk(n,[goal],now,dt,evading,1.3 if opened else 3.)
            return
        if n['moving']:stop_walking(n)
        px,_,pz=visitor['position'] if visitor else [x+5.,y,z]
        face_pedestrian_goal(n,px-n['position'][0],pz-n['position'][2],dt)
        n.update(activity='talk' if call or visitor else None,
                 dialogue='Verstärkung angefordert.' if call else 'Guten Tag!' if visitor and opened else None)

    def tick(self,now,dt,evading):
        w=self.world
        self.reception(now,dt,evading)
        for team in self.teams:
            c=team.car
            if team.stage=='station':
                self.posts(team,now,dt,evading)
                continue
            case=team.case
            if case and (case.phase!='wanted' or self.law.cases.get(id(case.actor)) is not case):
                team.case=case=None
            if team.stage=='approach':
                if case:self.approach(team,now,dt,evading)
                else:self.stand_down(team,now)
                continue
            if c['id'] in self.law.exits or any(u.patrol is c for k in self.law.cases.values() for u in k.units):continue
            if c.get('airborne') or c.get('contactVelocity'):continue
            if team.stage=='recover' or not usable(c):
                self.recover(team,now)
                continue
            if not available_station(w):
                c.update(patrolHalt=True,siren=False,blueLight=False)
                continue
            if c['id'] in self.law.returning or c.get('patrolDriverOut'):continue
            if team.stage=='boarding' and now<team.until:continue
            if case:
                team.stage='out'
                self.law.assign(case,c,{'position':case.last_known})
            elif team.stage!='return':
                team.stage='return'
                w.traffic._patrol_drives.pop(c['id'],None)
                c.update(stationReturn=True,patrolTarget=c['home'],patrolHalt=False,
                         blueLight=False,siren=False,patrolPartner=self.law.officers[c['id']]['avatar'])
            elif at_home(c):
                self.park(team,now)
            else:
                c['patrolHalt']=False

    def recover(self,team,now):
        # A lost car is handled by the normal tow/medical services. Never
        # put either officer back in an occupied seat or clone a casualty.
        w=self.world
        c=team.car
        self.law.returning.pop(c['id'],None)
        w.traffic._patrol_drives.pop(c['id'],None)
        if c.get('owner') is None and not c.get('serviceState'):
            c.update(npc=False,driverAway=True,speed=0.,brake=True,blueLight=False,siren=False)
        for i,n in enumerate(self.crew(team)):
            if n not in w.village.npcs:
                p=door_point(w,c,-1 if not i else 1,True) or w.traffic.safe_exit(w,c)
                if p is None:
                    team.stage='recover'
                    return
                w.reset_resident_motion(n)
                n.update(position=p,navSafe=p[:])
                w.village.npcs.append(n)
            n.pop('driverCar',None)
            n.update(stationOfficer=True,patrolOfficer=False,home=n['post'][:],weapon=None)
        for k in ('patrolDriverOut','patrolHalt','patrolTarget','patrolPartner'):c.pop(k,None)
        self.stand_down(team,now)
