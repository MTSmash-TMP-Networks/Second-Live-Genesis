"""Server-owned dispatch, roadside checks and arrests by the existing patrols."""
from dataclasses import dataclass
import math

from police_transport import Transport, available_station, stop_walking
from town_growth import worker
from village import ensure_driver_roam, face_pedestrian_goal
from village_maintenance import pedestrian_step
from village_structure import prism_ray

LIMIT = 50
GRACE = 5
CHECK_TIME = 4.
SEVERITY = {'Gefährlicher Unfall': 2, 'Körperverletzung': 3, 'Tötungsdelikt': 4}
LOSE_SIGHT = 2.
SECONDS_PER_STAR = 15.


@dataclass
class Case:
    actor: dict
    life: int
    reason: str
    phase: str
    expires: float
    player: object = None
    speed: int = 0
    patrol: dict = None
    officer: dict = None
    stopped: dict = None
    check_until: float = 0.
    next_exit: float = 0.
    contact: float = 0.
    transport: Transport = None
    stars: int = 1
    last_report: float = -math.inf
    sight_test: float = 0.
    seen_at: float = 0.
    last_known: list = None
    searching: bool = False
    escaped: bool = False

    def sighting(self, target, now):
        self.last_known = target['position'][:]
        self.seen_at = now
        self.searching = False
        self.expires = now + LOSE_SIGHT + self.stars * SECONDS_PER_STAR


def distance(a,b):
    return math.dist(a['position'],b['position'])


def operational(c):
    return (c.get('npc') and c.get('owner') is None and not c.get('driverAway') and
            not c.get('parked') and not c.get('towed') and not c.get('serviceState') and
            c['hp']>0 and c.get('driverHp',100)>0 and c.get('fireAt') is None and
            c.get('sinkingAt') is None)


def ready_on_foot(n,now,evading):
    return (n['slot'] not in evading and n.get('vehicleDownAt') is None
            and now>=n['stagger_until'])


class PoliceDuty:
    def __init__(self,world):
        self.world=world
        self.cases={}
        self.readings={}
        self.next_radar=0.
        self.returning={}
        self.patrols=[c for c in world.traffic.cars.values() if c.get('patrol')]
        # A patrol owns a single partner for its entire life. Only the on-foot
        # representation belongs in village.npcs. Boarding never heals them.
        self.officers={}
        for car in self.patrols:
            n=worker(0,car['position'],world.village.last_tick)
            n.pop('builderRole')
            n.update(slot=-710-int(car['id'].rsplit('-',1)[1]),police=True,
                     patrolUnit=car['id'],nickname='Polizei',avatar=dict(car['avatar']))
            self.officers[car['id']]=n
            car['patrolPartnerSlot']=n['slot']

    def public(self,row,now):
        case=self.cases.get(id(row))
        if not case or row['life']!=case.life or row['hp']<=0:return None
        state=dict(phase=case.phase,reason=case.reason,serious=not case.speed,vehicle=bool(row.get('vehicle')))
        active=case.phase in ('stop','checking','wanted')
        state['stars']=case.stars if active else 0
        if active and case.searching:
            state.update(searching=True,remaining=max(0,math.ceil(case.expires-now)))
        if case.escaped:state['escaped']=True
        if case.speed:state.update(speed=case.speed,limit=LIMIT)
        if case.transport:
            t=case.transport
            state.update(stage=t.stage,walking=bool(row.get('moving')))
            if t.stage=='cell':state['cell']=t.cell+1
        if case.phase in ('checking','released') or state.get('stage')=='cell':
            end=case.check_until if case.phase=='checking' else case.expires
            state['remaining']=max(0,math.ceil(end-now))
        return state

    def report(self,actor,reason,now):
        # Resolve against the live object, not just its slot. A delayed blast
        # must not implicate the next driver or a newly joined character.
        w=self.world
        player=next((k for k,r in w.players.items() if r is actor),None)
        if player is None and actor is not w.village.event.actor:return
        if actor['hp']<=0 or not self.patrols:return
        case=self.cases.get(id(actor))
        if case and (case.life!=actor['life'] or case.phase=='released' or now>=case.expires and case.phase!='arrest'):
            self.finish(case,now)
            case=None
        if case and case.phase=='arrest':return
        severity=SEVERITY.get(reason,3)
        if case:
            # A blast can report several injuries together. Only separate
            # incidents escalate beyond the most serious confirmed offence.
            if SEVERITY.get(case.reason,1)<=severity:case.reason=reason
            repeat=not case.speed and now-case.last_report>=3.
            case.stars=min(5,max(severity,case.stars+int(repeat)))
            case.phase='wanted'
            case.speed=0
            case.expires=now+120
            case.contact=0.
        else:
            case=Case(actor,actor['life'],reason,'wanted',now+120,player,stars=severity)
            self.cases[id(actor)]=case
        case.last_report=now
        if player is not None:case.sighting(actor,now)

    def track(self,case,target,now):
        # Limit visibility rays to two samples per second per pursuit.
        # Only the dispatched crew can refresh its last confirmed position.
        if now>=case.sight_test:
            case.sight_test=now+.5
            c=case.patrol
            if c and operational(c):
                for observer in (case.officer,c):
                    if (observer and observer['hp']>0 and not observer.get('medicalState')
                            and distance(observer,target)<=65. and self.visible(observer,target)):
                        case.sighting(target,now)
                        return
        if now-case.seen_at>=LOSE_SIGHT:
            case.searching=True
            case.contact=0.
            if case.phase=='checking':case.phase='stop'
            case.stars=max(1,math.ceil((case.expires-now)/SECONDS_PER_STAR))

    def visible(self,a,b):
        # Query only the local spatial bins, and only for a speed candidate
        # or for the last metres before contact. No arrests through walls.
        p,q=a['position'],b['position']
        start=[p[0],p[1]+1.25,p[2]]
        length=distance(a,b)
        if length<.01:return True
        ray=[(y-x)/length for x,y in zip(p,q)]
        w=self.world
        if w.terrain.ray(start,ray,length)<length-.1:return False
        solids=w.collision_solids()
        nearby=solids.nearby(min(p[0],q[0])-.1,min(p[2],q[2])-.1,
                             max(p[0],q[0])+.1,max(p[2],q[2])+.1)
        return not any(prism_ray(start,ray,s,length)<length-.1 for s in nearby)

    def available(self):
        occupied={n['slot'] for n in self.world.village.npcs}
        return [c for c in self.patrols if operational(c) and not c.get('passPath') and c.get('passenger') is None
                and not c.get('patrolTarget') and c['id'] not in self.returning
                and c['patrolPartnerSlot'] not in occupied]

    def radar(self,now):
        w=self.world
        free=self.available()
        previous,self.readings=self.readings,{}
        if not free:return
        for c in w.traffic.cars.values():
            kmh=abs(c['speed'])*3.6
            if (kmh<=LIMIT+GRACE or c.get('airborne') or c.get('towed') or c.get('serviceState')
                or c.get('contactVelocity') or c.get('fireAt') is not None or c['hp']<=0 or
                c.get('maintenanceService') or c.get('constructionMachine') or c.get('blueLight')):
                continue
            player=c.get('owner')
            actor=w.players.get(player) if player is not None else c
            if player is None:
                if (not operational(c) or c.get('police') or c.get('fireDuty') or c.get('eventDriver')
                    or c.get('eventTaxi') or c.get('passenger') or c.get('passPath')):continue
            elif not actor or actor.get('vehicle')!=c['id'] or actor.get('vehicleRole')!='driver':continue
            if id(actor) in self.cases:continue
            if w.traffic.tire_surfaces.at(c['position'][0],c['position'][2]) not in ('street','asphalt'):continue
            patrol=min(free,key=lambda p:distance(p,c))
            if distance(patrol,c)>65:continue
            key=(id(actor),c['id'],patrol['id'])
            start,last=previous.get(key,(now,now))
            if now-last>.45:start=now
            self.readings[key]=(start,now)
            if now-start<.6 or not self.visible(patrol,c):continue
            case=Case(actor,actor.get('life',0),'Geschwindigkeitsüberschreitung','stop',
                      now+55.,player,round(kmh))
            if player is not None:case.sighting(c,now)
            self.cases[id(actor)]=case
            self.assign(case,patrol,c)
            free.remove(patrol)
            if not free:break

    def assign(self,case,patrol,target):
        case.patrol=patrol
        patrol.update(patrolTarget=target['position'][:],patrolHalt=False,blueLight=True,siren=True,
                      patrolPartner=self.officers[patrol['id']]['avatar'])

    def stop_car(self,case,car):
        if case.stopped is not None and case.stopped is not car:
            case.stopped.pop('trafficStop',None)
        case.stopped=car
        if car is not None:car['trafficStop']=True

    def detach(self,case,now):
        self.stop_car(case,None)
        case.contact=0.
        c=case.patrol
        if c is None:return
        c.pop('patrolPartner',None)
        if c.get('owner') is None:c.update(blueLight=False,siren=False)
        if case.officer:
            c['patrolHalt']=True
            stop_walking(case.officer)
            case.officer.update(activity=None,dialogue=None)
            self.returning[c['id']]=(case.officer,c,now+18)
            case.next_exit=now+1.
            case.officer=None
        else:
            c.pop('patrolTarget',None)
            c.pop('patrolHalt',None)
        case.patrol=None

    def finish(self,case,now,announce=False):
        if case.transport:
            case.transport.cleanup(self.world,case,now)
            case.transport=None
        self.detach(case,now)
        case.actor.pop('detained',None)
        if announce and case.player is not None:
            case.phase='released'
            case.expires=now+3.
        else:
            self.cases.pop(id(case.actor),None)

    def forget(self,row,now):
        # Drop a reserved seat or unlock immediately, including when the
        # last player leaves and the simulation goes idle.
        case=self.cases.get(id(row))
        if case:self.finish(case,now)

    def recall(self,now,dt,evading):
        for key,(n,c,end) in list(self.returning.items()):
            patient=n['hp']<=0 or n.get('medicalState')
            if patient or not operational(c):
                # Leave the driver free to circulate during treatment, but
                # keep the unit off dispatch until both people are back.
                if patient and n.get('patrolOfficer'):
                    n.update(patrolOfficer=False,driverCar=key)
                    ensure_driver_roam(n,now)
                c.pop('patrolHalt',None)
                c.pop('patrolTarget',None)
                if end is not None:self.returning[key]=(n,c,None)
                continue
            n.pop('driverCar',None)
            n['patrolOfficer']=True
            if not ready_on_foot(n,now,evading):continue
            gap=distance(n,c)
            if end is None or now>=end:
                # After discharge the patrol may be far from its old exit.
                # Pick the officer up instead of despawning them on a timer.
                c.update(patrolTarget=n['position'][:],patrolHalt=gap<=7.)
                if gap>7. or abs(c['speed'])>1.:continue
                if gap>2.8:
                    exit_point=self.world.traffic.safe_exit(self.world,c)
                    if exit_point is None:continue
                    n['home']=exit_point
                self.returning[key]=(n,c,now+18)
            if gap>2.8 or not self.visible(n,c):
                pace=self.world.village.walking_pace(n) if n['injured_legs'] else 1.9
                pedestrian_step(self.world,n,n['home'],dt,now,pace,.2,avoid_npcs=True)
                continue
            if abs(c['speed'])>1.:continue
            self.world.village.npcs.remove(n)
            c.pop('patrolHalt',None)
            c.pop('patrolTarget',None)
            del self.returning[key]

    def arrest(self,case,now):
        w=self.world
        row=case.actor
        if not available_station(w):
            self.finish(case,now,True)
            return
        if case.player is not None:
            if row.get('seat'):w.stand(row,now,forced=True)
            if row.get('vehicle'):
                car=w.traffic.get(row)
                if not car:return
                p=w.traffic.safe_exit(w,car,case.player)
                if p is None:return
                w.traffic.release(case.player,row,now)
                w.drive_buffer.forget(case.player)
                row['position']=p
            row.update(weapon=None,stance='walk',move_at=now,vehiclePushed=True)
            row.pop('_walk_budget',None)
        else:
            event=w.village.event
            if event.phase=='escape':
                car=w.traffic.cars.get(event.car_id)
                if not car:return
                p=w.traffic.safe_exit(w,car)
                if p is None:return
                event.leave_car(now)
                row.update(position=p,navSafe=p[:],trail=[],motionReset=row.get('motionReset',0)+1)
                w.village.npcs.append(row)
            else:event.release_reservation()
            event.phase='custody'
            row.update(weapon=None,moving=False,activity=None,velocity=[0.,0.,0.])
        self.stop_car(case,None)
        row.pop('navPlan',None)
        row['detained']=True
        case.phase='arrest'
        case.transport=Transport()
        case.expires=now+120.
        case.officer.update(dialogue='Sie sind festgenommen.',activity='talk')

    def tick(self,now,dt,evading):
        if not self.patrols:return
        self.recall(now,dt,evading)
        w=self.world
        for case in list(self.cases.values()):
            a=case.actor
            event=w.village.event
            if ((case.player is not None and w.players.get(case.player) is not a)
                or (case.player is None and (not operational(a) if case.speed else event.actor is not a))
                or a.get('life',0)!=case.life or a['hp']<=0):
                self.finish(case,now)
                continue
            if case.phase=='arrest':
                c,n=case.patrol,case.officer
                if ((c and not operational(c)) or (n and (n['hp']<=0 or n.get('medicalState'))) or
                    (case.transport.stage in ('boarding','drive','arrival') and a.get('vehicle')!=c['id'])):
                    self.finish(case,now,True)
                elif not n or ready_on_foot(n,now,evading) or now>=case.expires:
                    case.transport.step(self,case,now,dt)
                continue
            if now>=case.expires:
                case.escaped=case.player is not None and case.phase!='released'
                self.finish(case,now,case.escaped)
                continue
            if case.phase=='released':continue
            if case.player is not None:
                self.track(case,w.traffic.get(a) or a,now)
            if a.get('parachute') or (case.player is not None and w.swimming(a)) or a.get('vehicleRole')=='pilot':
                self.detach(case,now)
                continue
            if case.player is not None:
                car=w.traffic.get(a)
            elif case.speed:
                car=a
            else:
                car=w.traffic.cars.get(event.car_id) if event.phase=='escape' else None
            target=car or a
            c=case.patrol
            if c is not None and (not operational(c) or case.officer and
                (case.officer['hp']<=0 or case.officer.get('medicalState'))):
                self.detach(case,now)
                continue
            if c is None:
                free=self.available()
                if not free:continue
                if case.searching:target={'position':case.last_known}
                c=min(free,key=lambda p:distance(p,target))
                self.assign(case,c,target)
            if case.searching:
                # Do not let a patrol home in on a hidden player. Recall an
                # officer on foot before sending the car to the last sighting.
                if case.officer:
                    self.detach(case,now)
                else:
                    self.stop_car(case,None)
                    c.update(patrolTarget=case.last_known,patrolHalt=False,blueLight=True,siren=False)
                continue
            if car and car.get('npc') and (case.player is None or car.get('passenger')==case.player):
                self.stop_car(case,car)
            elif case.stopped is not None:self.stop_car(case,None)
            gap=distance(c,target)
            stationary=not car or abs(car['speed'])<.55 and not car.get('airborne')
            if case.speed:
                if stationary and gap<18 and self.visible(c,target):
                    if case.phase!='checking':
                        case.phase='checking'
                        case.check_until=now+CHECK_TIME
                    if now>=case.check_until:
                        self.finish(case,now,True)
                        continue
                else:case.phase='stop'
            c.update(patrolTarget=target['position'][:],blueLight=True,
                     patrolHalt=bool(case.officer) or gap<11 and stationary,
                     siren=not stationary or gap>16)
            if case.speed:continue
            if case.officer is None:
                # A momentary braking dip should not send the partner out
                # and back in again on each stop-and-go traffic tick.
                if not stationary:
                    case.next_exit=now+.65
                    continue
                if abs(c['speed'])>1. or gap>16 or now<case.next_exit:continue
                case.next_exit=now+1.
                p=w.traffic.safe_exit(w,c)
                if p is None:continue
                n=self.officers[c['id']]
                if (n['hp']<=0 or n.get('medicalState') or
                        any(other['slot']==n['slot'] for other in w.village.npcs)):continue
                c.pop('patrolPartner',None)
                c['patrolHalt']=True
                w.reset_resident_motion(n)
                n.update(position=p,home=p[:],navSafe=p[:],patrolOfficer=True,
                         yaw=c['yaw'],activity=None,dialogue='Polizei! Stehen bleiben!')
                w.village.npcs.append(n)
                case.officer=n
            officer=case.officer
            if gap>22 or not stationary:
                self.detach(case,now)
                continue
            if not ready_on_foot(officer,now,evading):
                case.contact=0.
                continue
            reach=3.1 if car else 1.65
            if distance(officer,target)>reach or not self.visible(officer,target):
                case.contact=0.
                pace=w.village.walking_pace(officer,True) if officer['injured_legs'] else 2.4
                pedestrian_step(w,officer,target['position'],dt,now,pace,reach-.25,avoid_npcs=True)
                continue
            face_pedestrian_goal(officer,target['position'][0]-officer['position'][0],
                                 target['position'][2]-officer['position'][2],dt)
            officer.update(moving=False,velocity=[0.,0.,0.])
            case.contact+=dt
            if case.contact>=.45:self.arrest(case,now)
        if now>=self.next_radar and w.players:
            self.next_radar=now+.2
            self.radar(now)
