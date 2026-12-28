"""Server-owned dispatch, roadside checks and arrests by the existing patrols."""
from dataclasses import dataclass, field
import math

from police_transport import (Transport, available_station, door_point, driver_boards,
                              driver_exits, free, stop_walking)
from police_reserve import StationResponse
from town_growth import worker
from village import ensure_driver_roam, face_pedestrian_goal
from village_maintenance import pedestrian_step
from village_structure import prism_ray

LIMIT = 50
GRACE = 5
CHECK_TIME = 4.
SEVERITY = {'Gefährlicher Unfall': 2, 'Körperverletzung': 3, 'Tötungsdelikt': 4}
SIGHT_RANGE = 65.
LOSE_SIGHT = 2.
SECONDS_PER_STAR = 15.


@dataclass(eq=False)
class Unit:
    """One existing patrol's crew and progress towards physical contact."""
    patrol: dict
    officer: dict = None
    cover: dict = None
    next_exit: float = 0.
    contact: float = 0.
    regroup_until: float = 0.


@dataclass
class Case:
    actor: dict
    life: int
    reason: str
    phase: str
    expires: float
    player: object = None
    speed: int = 0
    units: list = field(default_factory=list)
    stopped: dict = None
    check_until: float = 0.
    transport: Transport = None
    stars: int = 1
    last_report: float = -math.inf
    sight_test: float = 0.
    seen_at: float = 0.
    last_known: list = None
    searching: bool = False
    escaped: bool = False
    started: float = 0.
    backup_at: float = 0.
    fleeing_since: float = None

    # The first unit is the original dispatch until an arrest leaves only
    # the arresting crew in charge of the transport.
    @property
    def patrol(self):
        return self.units[0].patrol if self.units else None

    @property
    def officer(self):
        return self.units[0].officer if self.units else None

    @officer.setter
    def officer(self, n):
        self.units[0].officer = n

    @property
    def cover(self):
        return self.units[0].cover if self.units else None

    def sighting(self, target, now):
        self.last_known = target['position'][:]
        self.seen_at = now
        self.searching = False
        self.expires = now + LOSE_SIGHT + self.stars * SECONDS_PER_STAR


def distance(a,b):
    return math.dist(a['position'],b['position'])


def operational(c):
    return ((c.get('npc') and not c.get('driverAway') or c.get('patrolDriverOut')) and
            c.get('owner') is None and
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
        # Both identities survive every dispatch. Only dismounted people
        # belong in the pedestrian list, and neither seat can heal a wound.
        self.officers={}
        self.drivers={}
        station=[c for c in world.traffic.cars.values() if c.get('police') and 'home' in c and not c.get('patrol')]
        for car in [*self.patrols,*station]:
            key=car['id']
            index=int(key.rsplit('-',1)[1])+(0 if car.get('patrol') else 20)
            for roster,slot in ((self.officers,-710-index),(self.drivers,-720-index)):
                n=worker(0,car['position'],world.village.last_tick)
                n.pop('builderRole')
                n.update(slot=slot,police=True,patrolUnit=key,nickname='Polizei',avatar=dict(car['avatar']))
                roster[key]=n
            self.officers[key]['avatar']['model']=(14 if car['avatar']['model']==9 else 9)
            car['patrolPartnerSlot']=self.officers[key]['slot']
            car['patrolDriverSlot']=self.drivers[key]['slot']
        self.reserve=StationResponse(self,station)

    def public(self,row,now):
        case=self.cases.get(id(row))
        if not case or row['life']!=case.life or row['hp']<=0:return None
        state=dict(phase=case.phase,reason=case.reason,serious=not case.speed,vehicle=bool(row.get('vehicle')))
        active=case.phase in ('stop','checking','wanted')
        state['stars']=case.stars if active else 0
        if case.phase=='wanted':
            state['patrolCount']=len(case.units)
            pending=self.reserve.count(case)
            if pending:state['reinforcements']=pending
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
        if actor['hp']<=0 or not (self.patrols or self.reserve.teams):return
        case=self.cases.get(id(actor))
        if case and (case.life!=actor['life'] or case.phase=='released' or now>=case.expires and case.phase!='arrest'):
            self.finish(case,now)
            case=None
        if case and case.phase=='arrest':return
        severity=SEVERITY.get(reason,3)
        new_call=not case or case.phase!='wanted'
        if case:
            # A blast can report several injuries together. Only separate
            # incidents escalate beyond the most serious confirmed offence.
            if SEVERITY.get(case.reason,1)<=severity:case.reason=reason
            repeat=not case.speed and now-case.last_report>=3.
            case.stars=min(5,max(severity,case.stars+int(repeat)))
            case.phase='wanted'
            case.speed=0
            case.expires=now+120
            for unit in case.units:unit.contact=0.
        else:
            case=Case(actor,actor['life'],reason,'wanted',now+120,player,stars=severity)
            self.cases[id(actor)]=case
        if new_call:
            case.started=now
            case.backup_at=now+1.5
        case.last_report=now
        if player is not None:case.sighting(actor,now)
        else:case.last_known=actor['position'][:]

    def sees(self,observer,target):
        return (observer and observer['hp']>0 and not observer.get('medicalState')
                and distance(observer,target)<=SIGHT_RANGE and self.visible(observer,target))

    def track(self,case,target,now,allow_support=True):
        # Share one sighting check per case every half second. A radio call
        # is never itself evidence of a new location.
        if now>=case.sight_test:
            case.sight_test=now+.5
            seen=any(self.sees(u.officer,target) or
                     self.sees(u.cover if u.patrol.get('patrolDriverOut') else u.patrol,target)
                     for u in case.units)
            if allow_support and case.phase=='wanted':
                for patrol in self.available():
                    if self.sees(patrol,target):
                        self.assign(case,patrol,target)
                        seen=True
                    elif seen and case.stars>=4 and now-case.started>=4.:
                        # The lead can radio in a confirmed sighting to a distant car.
                        self.assign(case,patrol,target)
            if seen:case.sighting(target,now)
        if now-case.seen_at>=LOSE_SIGHT:
            case.searching=True
            for unit in case.units:unit.contact=0.
            if case.phase=='checking':case.phase='stop'
            case.stars=max(1,math.ceil((case.expires-now)/SECONDS_PER_STAR))

    def visible(self,a,b):
        # Use local spatial bins for sightings, speed checks and contact.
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
        return [c for c in self.patrols if operational(c) and not c.get('patrolDriverOut') and not c.get('passPath') and c.get('passenger') is None
                and not c.get('patrolTarget') and c['id'] not in self.returning
                and c['patrolPartnerSlot'] not in occupied and self.drivers[c['id']]['slot'] not in occupied]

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
            if distance(patrol,c)>SIGHT_RANGE:continue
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
        case.units.append(Unit(patrol))
        patrol.update(patrolTarget=target['position'][:],patrolHalt=False,blueLight=True,siren=True,
                      patrolPartner=self.officers[patrol['id']]['avatar'])

    def stop_car(self,case,car):
        if case.stopped is not None and case.stopped is not car:
            case.stopped.pop('trafficStop',None)
        case.stopped=car
        if car is not None:car['trafficStop']=True

    def recall_member(self,n,c,now):
        stop_walking(n)
        n.update(activity=None,dialogue=None,weapon=None)
        self.returning.setdefault(c['id'],{})[n['slot']]=(n,now+18.)

    def detach(self,case,now):
        self.reserve.cancel(case,now)
        self.stop_car(case,None)
        for unit in case.units[:]:self.release_unit(case,unit,now)

    def release_unit(self,case,unit,now):
        case.units.remove(unit)
        c=unit.patrol
        c.pop('patrolUrgency',None)
        c.pop('patrolPartner',None)
        if c.get('owner') is None:c.update(blueLight=False,siren=False)
        for n in (unit.officer,unit.cover):
            if n:self.recall_member(n,c,now)
        if c['id'] in self.returning:
            c['patrolHalt']=True
        else:
            c.pop('patrolTarget',None)
            c.pop('patrolHalt',None)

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

    def return_step(self,n,c,now,dt,evading):
        if not ready_on_foot(n,now,evading) or abs(c['speed'])>1.:return False
        if distance(n,c)>2.8 or not self.visible(n,c):
            pace=self.world.village.walking_pace(n) if n['injured_legs'] else 1.9
            pedestrian_step(self.world,n,n['home'],dt,now,pace,.2,avoid_npcs=True,boarding=True)
            return False
        self.world.village.npcs.remove(n)
        if self.drivers[c['id']] is n:driver_boards(c,n)
        return True

    def recall(self,now,dt,evading):
        for key,crew in list(self.returning.items()):
            w=self.world;c=w.traffic.cars[key]
            assigned=any(u.patrol is c for case in self.cases.values() for u in case.units)
            waiting=False
            for slot,(n,end) in list(crew.items()):
                if n['hp']<=0 or n.get('medicalState') or not operational(c):
                    if n.get('patrolOfficer'):
                        n.update(patrolOfficer=False,driverCar=key)
                        ensure_driver_roam(n,now)
                    crew[slot]=(n,None)
                    continue
                # A patient must not interrupt their partner's pursuit,
                # custody transport or station intake upon discharge.
                if assigned:continue
                n.pop('driverCar',None)
                n['patrolOfficer']=True
                gap=distance(n,c)
                if end is None or now>=end:
                    # Only a manned patrol can collect a distant patient.
                    if gap>7. and not c.get('patrolDriverOut'):
                        c.update(patrolTarget=n['position'][:],patrolHalt=False)
                        waiting=True
                        continue
                    if gap>2.8:
                        p=w.traffic.safe_exit(w,c)
                        if p is None:
                            waiting=True
                            continue
                        n['home']=p
                    crew[slot]=(n,now+18.)
                c['patrolHalt']=True
                if self.return_step(n,c,now,dt,evading):del crew[slot]
                else:waiting=True
            if not crew:del self.returning[key]
            if not assigned and not waiting:
                c.pop('patrolHalt',None)
                c.pop('patrolTarget',None)

    def deploy(self,unit,now,driver):
        c=unit.patrol;w=self.world;key=c['id']
        n=(self.drivers if driver else self.officers)[key]
        if (n['hp']<=0 or n.get('medicalState') or
            any(other['slot']==n['slot'] for other in w.village.npcs)):return None
        p=door_point(w,c,-1 if driver else 1,True)
        if p is None or not free(w,p,n):p=w.traffic.safe_exit(w,c)
        if p is None:return None
        if driver:
            n.update(hp=c.get('driverHp',100),avatar=dict(c['avatar']))
            driver_exits(c)
        else:
            c.pop('patrolPartner',None)
            c['patrolHalt']=True
        w.reset_resident_motion(n)
        n.update(position=p,home=p[:],navSafe=p[:],patrolOfficer=True,yaw=c['yaw'],
                 activity=None,dialogue='Ich sichere!' if driver else 'Polizei! Stehen bleiben!')
        w.village.npcs.append(n)
        return n

    def casualties(self,unit,now):
        c=unit.patrol;key=c['id']
        for field in ('officer','cover'):
            n=getattr(unit,field)
            if not n or n['hp']>0 and not n.get('medicalState'):continue
            self.recall_member(n,c,now)
            setattr(unit,field,None)
            unit.contact=0.
        if unit.officer is None and unit.cover:
            unit.officer,unit.cover=unit.cover,None
            unit.officer['dialogue']='Polizei! Stehen bleiben!'
        if unit.officer and not unit.cover and c.get('patrolDriverOut') and self.drivers[key] is not unit.officer:
            # The driver is down. The surviving partner now holds the
            # driver role and may transport the suspect alone.
            self.drivers[key],self.officers[key]=unit.officer,self.drivers[key]
            c['patrolPartnerSlot']=self.officers[key]['slot']
            c['patrolDriverSlot']=self.drivers[key]['slot']

    def arrest(self,case,unit,now):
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
        # Only commit custody once the suspect can safely leave the vehicle.
        # All other crews return to their own cars, even on a same-tick tie.
        self.reserve.cancel(case,now)
        unit.patrol.pop('patrolUrgency',None)
        for other in case.units[:]:
            if other is not unit:self.release_unit(case,other,now)
        self.stop_car(case,None)
        row.pop('navPlan',None)
        row['detained']=True
        case.phase='arrest'
        case.transport=Transport()
        case.expires=now+120.
        case.officer.update(dialogue='Sie sind festgenommen.',activity='talk',weapon=None)
        if case.cover:case.cover.update(weapon=None,dialogue=None)

    def tick(self,now,dt,evading):
        if not (self.patrols or self.reserve.teams):return
        self.recall(now,dt,evading)
        w=self.world
        active=[]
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
                if case.cover and operational(c):
                    self.casualties(case.units[0],now)
                    n=case.officer
                    if case.cover and now<case.expires:
                        if not self.return_step(case.cover,c,now,dt,evading):continue
                        case.units[0].cover=None
                if ((c and not operational(c)) or (case.transport.stage=='escort' and not n) or
                    (n and (n['hp']<=0 or n.get('medicalState'))) or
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
            if a.get('parachute') or (case.player is not None and w.swimming(a)) or a.get('vehicleRole')=='pilot':
                self.detach(case,now)
                if case.player is not None:self.track(case,a,now,allow_support=False)
                continue
            if case.player is not None:
                car=w.traffic.get(a)
            elif case.speed:
                car=a
            else:
                car=w.traffic.cars.get(event.car_id) if event.phase=='escape' else None
            target=car or a
            for unit in case.units[:]:
                c=unit.patrol
                if not operational(c):
                    self.release_unit(case,unit,now)
                elif unit.officer:
                    self.casualties(unit,now)
                    if unit.officer is None and not c.get('patrolDriverOut'):
                        unit.officer=self.deploy(unit,now,True)
                    if unit.officer is None:self.release_unit(case,unit,now)
            if not case.units:
                free=self.available()
                if free:
                    goal={'position':case.last_known} if case.searching else target
                    self.assign(case,min(free,key=lambda p:distance(p,goal)),goal)
            active.append((case,car,target))

        # Give concurrent reports their first dispatch before any case can
        # claim another crew. Stars and last sighting belong to the suspect.
        for case,car,target in active:
            if case.player is not None:self.track(case,target,now)
            if case.phase=='wanted':
                self.reserve.request(case,now)
                for unit in case.units:unit.patrol['patrolUrgency']=case.stars
            if case.searching:
                self.stop_car(case,None)
                for unit in case.units[:]:
                    if unit.officer:
                        self.release_unit(case,unit,now)
                    else:
                        unit.patrol.update(patrolTarget=case.last_known,patrolHalt=False,blueLight=True,siren=False)
                continue
            if case.units and car and car.get('npc') and (case.player is None or car.get('passenger')==case.player):
                self.stop_car(case,car)
            elif case.stopped is not None:self.stop_car(case,None)
            for unit in case.units[:]:
                self.pursue(case,unit,car,target,now,dt,evading)
                if case.phase in ('arrest','released'):break
            if not case.units and case.stopped is not None:self.stop_car(case,None)
        self.reserve.tick(now,dt,evading)
        if now>=self.next_radar and w.players:
            self.next_radar=now+.2
            self.radar(now)

    def regroup(self,case,unit,now,dt,evading):
        # Pulling away from an arrest must not cancel the assignment or
        # switch off the lights. The driver takes the wheel first.
        c=unit.patrol
        if not unit.regroup_until:unit.regroup_until=now+12.
        if now>=unit.regroup_until:
            self.release_unit(case,unit,now)
            return
        unit.contact=0.
        c.update(patrolHalt=True,siren=False)
        for field in ('cover','officer'):
            n=getattr(unit,field)
            if not n:continue
            n.update(weapon=None,dialogue=None)
            if not self.return_step(n,c,now,dt,evading):return
            if n is self.officers[c['id']]:c['patrolPartner']=n['avatar']
            setattr(unit,field,None)
        unit.regroup_until=0.
        unit.next_exit=now+.9

    def pursue(self,case,unit,car,target,now,dt,evading):
        c=unit.patrol;a=case.actor;w=self.world
        gap=distance(c,target)
        stationary=not car or abs(car['speed'])<.55 and not car.get('airborne')
        if case.speed:
            # A sustained high-speed escape after a visible signal is a
            # pursuit. Normal braking and a brief speed spike are not.
            if case.player is not None and car and abs(car['speed'])*3.6>LIMIT+GRACE and gap<SIGHT_RANGE:
                if case.fleeing_since is None:case.fleeing_since=now
                if now-case.fleeing_since>=6. and self.visible(c,target):
                    self.report(a,'Flucht vor Verkehrskontrolle',now)
                    return
            else:case.fleeing_since=None
            if stationary and gap<18 and self.visible(c,target):
                if case.phase!='checking':
                    case.phase='checking'
                    case.check_until=now+CHECK_TIME
                if now>=case.check_until:
                    self.finish(case,now,True)
                    return
            else:case.phase='stop'
        c.update(patrolTarget=target['position'][:],blueLight=True,
                 patrolHalt=bool(unit.officer) or gap<11 and stationary,
                 siren=not c.get('patrolDriverOut') and (not stationary or gap>16))
        if case.speed:return
        if unit.officer is None:
            # A momentary braking dip should not send the partner out
            # and back in again on each stop-and-go traffic tick.
            if not stationary:
                unit.next_exit=now+.65
                return
            if abs(c['speed'])>1. or gap>16 or now<unit.next_exit:return
            unit.next_exit=now+1.
            unit.officer=self.deploy(unit,now,False)
            if unit.officer is None:return
            unit.next_exit=now
        officer=unit.officer
        if unit.regroup_until or gap>30 or not stationary:
            self.regroup(case,unit,now,dt,evading)
            return
        if not c.get('patrolDriverOut') and now>=unit.next_exit and abs(c['speed'])<=1.:
            unit.next_exit=now+.65
            unit.cover=self.deploy(unit,now,True)
        # Guard the door while the contact officer approaches. The
        # second member takes over immediately if the first goes down.
        armed='pistol' if case.stars>=4 or a.get('weapon') else None
        if unit.cover and ready_on_foot(unit.cover,now,evading):
            n=unit.cover
            n.update(weapon=armed,moving=False,velocity=[0.,0.,0.])
            face_pedestrian_goal(n,target['position'][0]-n['position'][0],
                                 target['position'][2]-n['position'][2],dt)
        officer['weapon']=armed
        if not ready_on_foot(officer,now,evading):
            unit.contact=0.
            return
        reach=3.1 if car else 1.65
        if distance(officer,target)>reach or not self.visible(officer,target):
            unit.contact=0.
            # Each walk probe is capped at 12 cm. Split a running stride
            # without increasing the search budget when the first probe fails.
            sprint=not car and a.get('stance')=='sprint' and not officer['injured_legs']
            pace=4.75 if sprint else w.village.walking_pace(officer,True) if officer['injured_legs'] else 3.45 if armed else 2.4
            steps=2 if sprint else 1
            for _ in range(steps):
                if not pedestrian_step(w,officer,target['position'],dt/steps,now,pace,reach-.25,avoid_npcs=True):break
            return
        face_pedestrian_goal(officer,target['position'][0]-officer['position'][0],
                             target['position'][2]-officer['position'][2],dt)
        officer.update(moving=False,velocity=[0.,0.,0.])
        unit.contact+=dt
        if unit.contact>=.45:self.arrest(case,unit,now)
