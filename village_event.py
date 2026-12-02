"""Occasional fictional NPC encounter using the normal shared game simulation."""
import math
import random

from game_accounts import DEFAULT_AVATAR
from village import CENTER, NPC_SIDEWALKS
from village_structure import prism_ray
from free_traffic import local_point, vehicle_ray
from vehicle_handling import reset_motion
from village_maintenance import pedestrian_step

EVENT_SLOT=-500
EVENT_AVATAR={**DEFAULT_AVATAR,'model':9,'top':1,'topColor':7,'trousers':1,'trousersColor':1,'beard':0}


def distance(a,b):
    return math.hypot(a[0]-b[0],a[2]-b[2])


class VillageEvent:
    """One bounded, server-owned encounter. No extra player lease or NPC loop."""
    def __init__(self,world,rng=None):
        self.world=world
        self.rng=rng or random.Random()
        self.next_at=world.clock()+self.rng.uniform(180.,360.)
        self.actor=None
        self.car_id=None
        self.phase='idle'
        self.deadline=0.
        self.target_slot=None
        self.life=0

    def observed(self,p,radius):
        return any(distance(r['position'],p)<radius for r in self.world.players.values())

    def clear_ground(self,x,z,origin=None):
        w=self.world
        q=[x,w.village.walk_height(x,z,origin[1] if origin is not None else None),z]
        if origin is not None and abs(q[1]-origin[1])>.301:return None
        if w.blocked(q) or w.terrain.water(x,z)>q[1]+.05:return None
        if any(not r.get('vehicle') and distance(q,r['position'])<.7 for r in w.players.values()):return None
        if any(n is not self.actor and n['hp']>0 and distance(q,n['position'])<.65 for n in w.village.npcs):return None
        return q

    def spawn(self,now):
        w=self.world
        candidates=[(lane['x'],z) for lane in NPC_SIDEWALKS for z in (-55.,-44.,-33.,-22.,-11.,-5.)]
        self.rng.shuffle(candidates)
        for x,z in candidates:
            q=self.clear_ground(x,z)
            if q is None or self.observed(q,12.) or not self.observed(q,70.):continue
            self.start(q,now)
            return True
        return False

    def start(self,p,now):
        if self.actor is not None:return False
        self.life+=1
        self.actor={'slot':EVENT_SLOT,'nickname':'Unbekannter Besucher','avatar':dict(EVENT_AVATAR),'eventRole':'visitor',
                    'position':p[:],'home':p[:],'yaw':0.,'stance':'walk','weapon':None,'hp':100,'life':self.life,'score':0,
                    'target':None,'velocity':[0.,0.,0.],'moving':False,'trail':[],'route':0,'patrol_turn_until':0.,
                    'next_action':now,'respawn':math.inf,'dead_at':None,'shot_seq':0,'shot':None,
                    'hit_seq':0,'hit_zone':None,'hit_at':None,'injured_legs':[],'stagger_until':0.,
                    'visit_building':None,'visit_elapsed':0.,'visit_after':math.inf,'visit_index':-1,'visit_wait':0.,'activity':None}
        self.world.village.npcs.append(self.actor)
        self.phase='approach';self.deadline=now+22.;self.target_slot=None
        return True

    def walk(self,goal,dt,now,stop=0.):
        n=self.actor
        if now<n['stagger_until']:return False
        pace=1.6*(.65 if n['injured_legs'] else 1.)
        return pedestrian_step(self.world,n,goal,dt,now,pace,stop=stop,avoid_npcs=True)

    def line_of_sight(self,target):
        from free_world import ray_box
        w=self.world;n=self.actor
        p=n['position'];q=target['position'];origin=[p[0],p[1]+1.4,p[2]]
        aim=[q[0],q[1]+1.1,q[2]];delta=[b-a for a,b in zip(origin,aim)]
        length=math.sqrt(sum(v*v for v in delta))
        if not .6<length<=8.:return None
        direction=[v/length for v in delta]
        if w.terrain.ray(origin,direction,length)<length-.05:return None
        if any(prism_ray(origin,direction,o,length)<length-.05 for o in w.solid_rows()):return None
        if any(vehicle_ray(c,origin,direction,length,ray_box)<length-.05 for c in w.traffic.cars.values() if not c.get('towed')):return None
        if any(ray_box(origin,direction,*w.body_box(p['position']),length)<length-.25 for p in w.players.values() if not p.get('vehicle')):return None
        if any(other is not n and other is not target and other['hp']>0 and
               ray_box(origin,direction,*w.body_box(other['position']),length)<length-.25
               for other in w.village.npcs):return None
        return {'origin':origin,'direction':direction,'distance':length,'impact':True}

    def attack(self,now,dt):
        n=self.actor;w=self.world
        if now>=self.deadline:self.begin_theft(now);return
        candidates=[p for p in w.village.npcs if p is not n and p['hp']>0 and not p.get('eventRole') and
                    not p.get('staffRole') and not p.get('medicalState') and not p.get('driverCar')]
        target=next((p for p in candidates if p['slot']==self.target_slot),None)
        if target is None:
            if self.target_slot is not None:self.begin_theft(now);return
            if not candidates:self.begin_theft(now);return
            target=min(candidates,key=lambda p:distance(p['position'],n['position']))
            self.target_slot=target['slot']
        p=n['position'];q=target['position'];n['yaw']=math.atan2(p[0]-q[0],p[2]-q[2])
        shot=self.line_of_sight(target)
        if shot is None:
            self.walk(q,dt,now,stop=.72)
            if (n.get('navBlocked',0.)>3. or n.get('navFailures',0)>=2) and not n.get('navPlan'):self.begin_theft(now)
            return
        n['weapon']='pistol'
        if now<n['next_action'] or now<n['stagger_until']:return
        n['next_action']=now+1.15
        n['shot_seq']+=1;n['shot']=shot
        if w.village.damage_npc(target,None,34,now,'torso'):
            self.begin_theft(now)

    def reserve_generation(self,c):
        from vehicle_service import MAX_DRIVER_GENERATION
        index=int(c['id'].rsplit('-',1)[1])
        used={c.get('driverGeneration',0)}
        used.update((-n['slot']-200-index)//11 for n in self.world.village.npcs if n.get('driverCar')==c['id'])
        return next((g for g in range(MAX_DRIVER_GENERATION+1) if g not in used),None)

    def eligible_car(self,c):
        if not (c and c['npc'] and not c.get('owner') and not c.get('driverAway') and not c.get('parked') and
                c['hp']>65 and not c.get('towed') and not c.get('serviceState') and not c.get('passPath') and
                c.get('fireAt') is None and not c.get('driverFlee') and not c.get('eventDriver')):return False
        if self.reserve_generation(c) is None:return False
        # The existing traffic controller follows this route; never jump an
        # off-route wreck or a player-parked car onto the road network.
        route=self.world.traffic.routes[c['route']]
        x,z,_=route.sample(c['d'])
        return math.hypot(c['position'][0]-x,c['position'][2]-z)<1.2

    def begin_theft(self,now):
        self.phase='theft';self.deadline=now+48.
        self.actor.pop('navPlan',None);self.actor['navBlocked']=0.
        self.actor.update(weapon=None,next_action=now,activity=None)

    def release_reservation(self):
        c=self.world.traffic.cars.get(self.car_id)
        if c:c.pop('eventStop',None)
        self.car_id=None

    def take_car(self,c,now):
        w=self.world;n=self.actor
        if not self.eligible_car(c) or abs(c['speed'])>.4:return False
        exit_p=w.traffic.safe_exit(w,c)
        if exit_p is None:return False
        w.traffic.disembark_npc(w,c,exit_p,now)
        # One visible event character: remove the walking instance before
        # publishing its avatar as the seated driver of this very car.
        c.pop('eventStop',None)
        c.update(eventDriver=True,eventAvatar=dict(n['avatar']),eventCruise=c['cruise'],
                 driverHp=n['hp'],npc=True,parked=False,abandoned=None,cruise=max(7.,c['cruise']))
        reset_motion(c)
        w.village.npcs.remove(n)
        self.phase='escape';self.car_id=c['id'];self.deadline=now+120.
        return True

    def theft(self,now,dt):
        w=self.world;n=self.actor
        if now>=self.deadline:
            self.release_reservation();self.phase='leave';return
        c=w.traffic.cars.get(self.car_id)
        if not self.eligible_car(c):
            self.release_reservation()
            choices=[v for v in w.traffic.cars.values() if self.eligible_car(v) and distance(v['position'],n['position'])<25.]
            if not choices:return
            c=min(choices,key=lambda v:distance(v['position'],n['position']))
            self.car_id=c['id'];c['eventStop']=True
        if distance(c['position'],n['position'])>35.:
            self.release_reservation();return
        sides=[local_point(c['position'],c['yaw'],side*1.75,.15) for side in (-1,1)]
        choices=[q for p in sides if (q:=self.clear_ground(p[0],p[2],n['position'])) is not None]
        if not choices:return
        goal=min(choices,key=lambda p:distance(p,n['position']))
        if distance(goal,n['position'])<.22:
            self.take_car(c,now)
        else:
            self.walk(goal,dt,now)
            if (n.get('navBlocked',0.)>3. or n.get('navFailures',0)>=2) and not n.get('navPlan'):
                self.release_reservation();n['navBlocked']=0.

    def finish(self,now):
        w=self.world;c=w.traffic.cars.get(self.car_id)
        if c:
            c.pop('eventStop',None)
            if c.pop('eventDriver',False):
                c['cruise']=c.pop('eventCruise',c['cruise'])
                if c.get('driverDefeatedAt') is None:c.pop('eventAvatar',None)
                if c['npc'] and c['hp']>0 and c.get('fireAt') is None and c.get('owner') is None and not c.get('towed'):
                    generation=self.reserve_generation(c)
                    if generation is not None:
                        roster=(1,14,5,18,3,13,4,16,2,15,6)
                        index=int(c['id'].rsplit('-',1)[1])
                        c.update(driverGeneration=generation,driverAway=False,driverHp=100,
                                 avatar={**c['avatar'],'model':roster[(index-1+generation*4)%len(roster)]})
                    else:c.update(npc=False,abandoned=now,speed=0.,brake=True)
                elif c.get('owner') is None and (c['hp']<=0 or c.get('fireAt') is not None):
                    c.update(npc=False,speed=0.,brake=True)
        if self.actor is not None and self.actor in w.village.npcs:w.village.npcs.remove(self.actor)
        self.actor=None;self.car_id=None;self.target_slot=None;self.phase='idle'
        self.next_at=now+self.rng.uniform(300.,600.)

    def step(self,now,dt):
        w=self.world;n=self.actor
        if n is None:
            if now>=self.next_at:
                if not self.spawn(now):self.next_at=now+10.
            return
        if self.phase=='escape':
            c=w.traffic.cars.get(self.car_id)
            if not c or not c.get('eventDriver') or c.get('owner') or not c['npc'] or c.get('serviceState'):
                self.finish(now);return
            if c.get('fireAt') is not None or c['hp']<=0:
                if abs(c['speed'])<=2.2:
                    exit_p=w.traffic.safe_exit(w,c)
                    if exit_p is not None:
                        # Keep this same NPC identity when leaving a disabled
                        # vehicle. Never create an extra pedestrian in the car.
                        c.pop('eventDriver',None);c.pop('eventAvatar',None)
                        c['cruise']=c.pop('eventCruise',c['cruise'])
                        c.update(npc=False,speed=0.,brake=True,abandoned=now)
                        reset_motion(c)
                        n.update(position=exit_p,hp=max(1,c.get('driverHp',n['hp'])),weapon=None,
                                 velocity=[0.,0.,0.],moving=False,trail=[],motionReset=n.get('motionReset',0)+1)
                        w.village.npcs.append(n)
                        self.phase='leave';self.car_id=None
                return
            # Keep the actual car visible while a player follows it. Once
            # away from the village and observers, a reserve driver resumes.
            p=c['position']
            if (math.hypot(p[0]-CENTER[0],p[2]-CENTER[1])>60. or now>=self.deadline) and not self.observed(p,65.):
                self.finish(now)
            return
        if n.get('vehicleEvadingAt')==now:return
        n.update(velocity=[0.,0.,0.],moving=False,activity=None)
        if n['hp']<=0:
            self.release_reservation()
            if now-(n['dead_at'] if n['dead_at'] is not None else now)>=10.:self.finish(now)
            return
        if now<n.get('vehicleDownUntil',0.):return
        if n.get('vehicleDownAt') is not None:
            if w.blocked(n['position']) and w.traffic.walk_blocked(n['position']):
                w.traffic.separate_pedestrian(w,n,static=list(w.solid_rows()))
            if w.blocked(n['position']):return
            n.update(vehicleDownAt=None,vehicleDownUntil=0.)
        if not self.observed(n['position'],80.):
            self.finish(now);return
        if self.phase=='approach':self.attack(now,dt)
        elif self.phase=='theft':self.theft(now,dt)
        else:
            n['weapon']=None
            if not self.observed(n['position'],45.):self.finish(now);return
            lane=min(NPC_SIDEWALKS,key=lambda r:abs(r['x']-n['position'][0]))
            x,z=lane['x'],8. if n['position'][2]>-30. else -70.
            goal=[x,w.village.walk_height(x,z),z]
            self.walk(goal,dt,now)
