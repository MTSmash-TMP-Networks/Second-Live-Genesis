"""Persistent service building damage and recoverable service fleet state."""
import math
import sqlite3
from contextlib import closing

BUILDING_REPAIR_DELAY=45.
VEHICLE_REPAIR_DELAY=30.

def part_stage(hp):
    return 4 if hp<=0 else min(3,math.ceil((100-hp)/25.))

def part_group(part):
    ident=part['id']
    if ident.startswith(('hospital:','hospital-module:','hospital-interior:')):return 'hospital'
    if ident.startswith('fuel:shop-'):return 'workshop'
    return 'fuel'

def station_ready(station,group):
    return bool(station and all(p.get('hp',100)>0 for p in station['parts']
                                if p.get('solid') and not p.get('asset') and part_group(p)==group))

class ServiceDamage:
    def __init__(self,world):
        self.world=world;self.next_check=0.;self.repair_due={}
        with closing(sqlite3.connect(world.path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS service_parts (id TEXT PRIMARY KEY, hp INTEGER NOT NULL)')
            saved=dict(db.execute('SELECT id,hp FROM service_parts'))
        for service,part in self.parts():
            # A pre-storey shell save describes all of its new local cells.
            # An explicitly repaired/damaged cell overrides that old value.
            ancestors=part.get('legacyDamageIds',([part['legacyDamageId']] if part.get('legacyDamageId') else []))
            legacy=next((saved[self.key(service,{'id':ident})] for ident in ancestors
                         if self.key(service,{'id':ident}) in saved),100)
            hp=max(0,min(100,saved.get(self.key(service,part),legacy)))
            part.update(hp=hp,stage=part_stage(hp),building=part_group(part))
            if hp<100:self.repair_due[part['id']]=world.clock()+BUILDING_REPAIR_DELAY
        # The hospital's six floors are immutable in topology at runtime:
        # HP changes update the same part objects, never their bounds.
        # Build a spatial broad phase once instead of testing every floor
        # and room against every single pistol/M16/sniper shot.
        from free_traffic import SolidIndex
        self._hit_index=SolidIndex({'bounds':part['bounds'],'service':service,'part':part}
                                   for service,part in self.parts())
        self._hit_topology=self.hit_topology()

    def hit_topology(self):
        # O(services) topology check: damage/repair changes HP in-place, while
        # a rebuilt station/interior may replace the underlying lists.
        return tuple((id(s.station['parts']),len(s.station['parts']),
                      id(getattr(s,'interior_parts',None)),len(getattr(s,'interior_parts',())))
                     for s in self.services())

    def services(self):
        return [s for s in (self.world.traffic.service,self.world.medical) if s and s.station]

    def parts(self):
        for service in self.services():
            for part in (*service.station['parts'],*getattr(service,'interior_parts',())):
                if part.get('solid'):yield service,part

    def key(self,service,part):
        return part['id']+'@'+','.join(str(v) for v in service.station['origin'])

    def save_many(self,entries):
        # Multiple vehicle contacts are one durable transaction rather than
        # opening SQLite for every piece of a damaged hospital/workshop.
        rows=[(self.key(service,p),p['hp']) for service,p in entries]
        if not rows:return
        with closing(sqlite3.connect(self.world.path)) as db,db:
            db.executemany('INSERT INTO service_parts (id,hp) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET hp=excluded.hp',rows)

    def save(self,service,parts):
        self.save_many((service,p) for p in parts)

    def scene_key(self,exclude_hospital=False):
        if exclude_hospital:
            # Do not even enumerate the hospital's thousands of parts
            # when a street fixture changes the exterior scene.
            service=self.world.traffic.service
            return tuple((p['id'],p['hp']>0) for p in (service.station or {}).get('parts',()) if p.get('solid')) if service else ()
        return tuple((p['id'],p['hp']>0) for _,p in self.parts())

    def hit_test(self,origin,direction,limit,ray_box):
        from village_structure import prism_ray
        best=(math.inf,None,None,None)
        topology=self.hit_topology()
        if topology!=self._hit_topology:
            from free_traffic import SolidIndex
            self._hit_index=SolidIndex({'bounds':part['bounds'],'service':service,'part':part}
                                       for service,part in self.parts())
            self._hit_topology=topology
        # Broad-phase X/Z boxes can reject almost the whole hospital
        # without altering exact piece-level ray geometry or damage rules.
        # Unbounded callers retain the original full-scan semantics.
        if math.isfinite(limit):
            end=[a+b*limit for a,b in zip(origin,direction)]
            candidates=self._hit_index.nearby(min(origin[0],end[0]),min(origin[2],end[2]),
                                                max(origin[0],end[0]),max(origin[2],end[2]))
        else:
            candidates=self._hit_index
        for candidate in candidates:
            service,part=candidate['service'],candidate['part']
            if part.get('hp',100)<=0:continue
            # Grouped native surfaces remain exact; index is broad-phase only.
            t=prism_ray(origin,direction,part,limit) if part.get('pieces') else ray_box(origin,direction,*part['bounds'],limit)
            if t<best[0]:best=(t,'part',service,part)
        for service in self.services():
            if getattr(service,'manualCar',None):continue
            t=ray_box(origin,direction,*service.bounds(),limit)
            if t<best[0]:best=(t,'vehicle',service,None)
        return best

    def hit_part(self,service,part,damage,now,point=None,direction=None,*,persist=True,clear_marks=True):
        if part.get('hp',100)<=0:return False
        old_hp=part.get('hp',100)
        part['hp']=max(0,old_hp-max(1,int(damage)))
        part['stage']=part_stage(part['hp'])
        # Transient server-confirmed contact, carried by the same HP snapshot
        # to every observer. It is not persisted/replayed after a reconnect.
        if point is not None and direction is not None:
            part['impact']={'point':[round(v,5) for v in point],
                            'direction':[round(v,5) for v in direction],
                            'strength':min(2.,max(.5,damage/40.))}
        else:part.pop('impact',None)
        self.repair_due[part['id']]=now+BUILDING_REPAIR_DELAY
        invalidate=getattr(self.world,'invalidate_station_snapshot',None)
        if invalidate:invalidate(service,(part['id'],),collision=part['hp']<=0)
        if persist:self.save(service,[part])
        if old_hp>0 and part['hp']>0:self.world.visual_revision()
        else:self.world.revision+=1
        if not part['hp'] and clear_marks:self.world.clear_impacts([part['id']])
        maintenance=getattr(self.world,'maintenance',None)
        if maintenance:maintenance.damaged('service:'+part_group(part),now)
        return True

    def hit_vehicle(self,service,damage,now,point=None):
        if service.hp<=0:return False
        service.hp=max(0,service.hp-max(1,int(damage)))
        if point is None:zone=0
        else:
            dx=point[0]-service.position[0];dz=point[2]-service.position[2]
            x=math.cos(service.yaw)*dx-math.sin(service.yaw)*dz
            z=math.sin(service.yaw)*dx+math.cos(service.yaw)*dz
            zone=(0 if z<0 else 1) if abs(z)>abs(x) else (2 if x<0 else 3)
        service.damage[zone]=min(100,service.damage[zone]+max(1,int(damage)))
        service.repair_at=now+VEHICLE_REPAIR_DELAY
        if service.hp==0:
            service.speed=0.;service.destroyed_at=now
        return True

    def collision(self,position,yaw,amount,now,vehicle=None):
        from free_traffic import car_bounds, vehicle_solid_intersects, service_contact, SolidIndex
        changed=False
        touched=[];removed=[]
        # Share the already-built spatial index used by ray hit-testing.
        # Avoid testing thousands of six-floor hospital parts for each car.
        topology=self.hit_topology()
        if topology!=self._hit_topology:
            self._hit_index=SolidIndex({'bounds':part['bounds'],'service':service,'part':part}
                                       for service,part in self.parts())
            self._hit_topology=topology
        box,size=car_bounds(position,yaw,vehicle)
        candidates=self._hit_index.nearby(box[0],box[2],box[0]+size[0],box[2]+size[2])
        for entry in candidates:
            service,part=entry['service'],entry['part']
            if part.get('hp',100)>0 and vehicle_solid_intersects(position,yaw,part,vehicle):
                if self.hit_part(service,part,amount,now,persist=False,clear_marks=False):
                    touched.append((service,part))
                    if part['hp']<=0:removed.append(part['id'])
                    changed=True
        # One SQLite transaction for all affected pieces in this contact.
        # All runtime HP, hit FX and collider decisions remain authoritative
        # in RAM. We still confirm persistence before acknowledging the hit.
        if touched:self.save_many(touched)
        if removed:self.world.clear_impacts(removed)
        for service in self.services():
            if service_contact(vehicle,position,yaw,service):changed=self.hit_vehicle(service,amount,now,position) or changed
        return changed

    def clear_for_repair(self,parts):
        from free_world import block_bounds
        from village_structure import prism_overlap
        world=self.world
        occupied=[block_bounds(b) for b in world.blocks.values() if b['hp']>0]
        occupied.extend(world.body_box(r['position'],1.12 if r.get('stance')=='crouch' else 1.6)
                        for r in [*world.players.values(),*world.village.npcs]
                        if r.get('hp',100)>0 and not r.get('vehicle'))
        for p in parts:
            if p.get('hp',100)>0:continue
            # An original bed/door assembly may enclose empty space.  Guard
            # the real restoration pieces, never an inflated enclosing box.
            vehicle_blocked=any(world.traffic.build_blocked(*piece['bounds'])
                                for piece in p.get('pieces',[{'bounds':p['bounds']}]))
            if any(prism_overlap(*box,p) for box in occupied) or vehicle_blocked:
                return False
        return True

    def repair_parts(self,service,parts):
        changed=[p for p in parts if p.get('hp',100)<100]
        if not changed or not self.clear_for_repair(changed):return False
        restored=any(p.get('hp',100)<=0 for p in changed)
        for p in changed:
            p.update(hp=100,stage=0)
            p.pop('impact',None)
            self.repair_due.pop(p['id'],None)
        invalidate=getattr(self.world,'invalidate_station_snapshot',None)
        if invalidate:invalidate(service,(p['id'] for p in changed),collision=restored)
        self.save(service,changed)
        self.world.clear_impacts([p['id'] for p in changed]);self.world.revision+=1
        return True

    def repair_request(self,row,ident,whole,now,reach,distance_to_box,need):
        for service,part in self.parts():
            if part['id']!=ident:continue
            origin=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
            distance=min(distance_to_box(origin,*p['bounds']) for p in part.get('pieces',[{'bounds':part['bounds']}]))
            need(distance<=reach,'Serviceteil ausser Reichweite')
            need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
            parts=[p for s,p in self.parts() if s is service and part_group(p)==part_group(part)] if whole else [part]
            need(any(p.get('hp',100)<100 for p in parts),'Serviceteil bereits intakt',409)
            need(self.repair_parts(service,parts),'Wiederaufbau blockiert',409)
            row['edit_at']=now;return 'Servicegebaeude repariert'
        return None

    def repair_vehicle(self,row,ident,now,reach,distance_to_box,need):
        service=next((s for s in self.services() if ident==('ambulance' if s is self.world.medical else 'tow-service')),None)
        if service is None:return None
        need(not getattr(service,'manualCar',None),'Einsatzfahrzeug zuerst verlassen',409)
        origin=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
        need(distance_to_box(origin,*service.bounds())<=reach,'Einsatzfahrzeug ausser Reichweite')
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        need(service.hp<100,'Einsatzfahrzeug bereits intakt',409)
        need(abs(service.speed)<.5,'Bitte warten bis das Einsatzfahrzeug anhaelt',409)
        self.restore_vehicle(service,now)
        row['edit_at']=now
        return 'Einsatzfahrzeug repariert'

    def restore_vehicle(self,service,now=None):
        now=self.world.clock() if now is None else now
        # A long gap between browser polls must not skip the paused loading,
        # unloading or treatment animation. Account for wall-clock downtime
        # exactly once instead of accumulating capped simulation steps.
        if service.destroyed_at is not None and service.phase in ('loading','unloading','treating'):
            service.until+=max(0.,now-service.destroyed_at)
        service.hp=100;service.damage=[0,0,0,0];service.destroyed_at=None;service.repair_at=0.
        if service.reason=='service-vehicle-disabled':service.reason='repaired'

    def tick(self,now):
        if now<self.next_check:return
        self.next_check=now+1.
        for service in self.services():
            if not getattr(service,'manualCar',None) and service.hp<100 and now>=service.repair_at:self.restore_vehicle(service,now)
        # Building parts are restored by the visible maintenance worker or a
        # player's R request.  A timer must not finish the job behind the
        # worker's back, especially while an upper-floor approach is pending.

def init_service_health(service):
    service.hp=100;service.damage=[0,0,0,0];service.repair_at=0.;service.destroyed_at=None

def service_health(service,now):
    hp=service.hp
    return {'hp':hp,'damage':list(service.damage),'condition':
            'exploded' if hp==0 else 'heavy-smoke' if hp<=30 else 'smoke' if hp<=55 else 'damaged' if hp<100 else 'normal',
            'explosionAge':max(0.,now-service.destroyed_at) if service.destroyed_at is not None else None,
            'disabled':hp==0}
