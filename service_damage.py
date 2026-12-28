"""Persistent service building damage and recoverable service fleet state."""
import math
import sqlite3
from bisect import insort
from contextlib import closing
from itertools import chain

BUILDING_REPAIR_DELAY=45.
VEHICLE_REPAIR_DELAY=30.
SERVICE_GROUPS=('fuel','workshop','hospital')

def closed_for_fire(world,group):
    return group in getattr(world,'house_fires',()) or group in getattr(world,'building_ruins',())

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
        # A busy town still has relatively few damaged fixtures. Remember
        # their source order, including inherited damage from old saves.
        self._repair_topology=self._hit_topology
        self._repair_slots={r['part']['id']:i for i,r in enumerate(self._hit_index)}

    def hit_topology(self):
        # O(services) topology check: damage/repair changes HP in-place, while
        # a rebuilt station/interior may replace the underlying lists.
        return tuple((id(s.station['parts']),len(s.station['parts']),
                      id(getattr(s,'interior_parts',None)),len(getattr(s,'interior_parts',())))
                     for s in self.services())

    def move_door_parts(self,service,parts):
        """Relocate native leaves in the private hit grid under the world lock.

        Its entries have numeric slots in source order. The repair queue
        references those same slots, including temporarily destroyed leaves.
        Validate the entire move before changing any membership.
        """
        index=self._hit_index
        if (not parts or service is not self.world.medical or index._stable
                or self._hit_topology!=self._repair_topology or self.hit_topology()!=self._hit_topology
                or len(self._repair_slots)!=len(index)):
            return False
        moves={}
        for part in parts:
            i=self._repair_slots.get(part['id'])
            if (i is None or i in moves or index[i]['part'] is not part or index[i]['service'] is not service
                    or not part.get('solid') or not part.get('doorLeaf') or not part.get('hospitalDamage')):
                return False
            b,s=part['bounds']
            rect=(b[0],b[2],b[0]+s[0],b[2]+s[2])
            before=set(index._cells(index._span(index.bounds[i])))
            after=set(index._cells(index._span(rect)))
            moves[i]=(rect,before-after,after-before)
        for i,(rect,remove,add) in moves.items():
            index[i]['bounds']=index[i]['part']['bounds']
            index.bounds[i]=rect
            for cell in remove:
                index.bins[cell].remove(i)
                if not index.bins[cell]:del index.bins[cell]
            for cell in add:
                insort(index.bins.setdefault(cell,[]),i)
            # Cached candidate slots remain valid within a cell. nearby()
            # still tests the new exact rectangle on every query.
            if remove or add:index._candidate_cache.clear()
        return True

    def services(self):
        return [s for s in (self.world.traffic.service,self.world.medical) if s and s.station]

    def inactive_groups(self):
        ruins=getattr(self.world,'building_ruins',())
        return [key for key in SERVICE_GROUPS if key in ruins]

    def closed(self,part):
        return closed_for_fire(self.world,part_group(part))

    def parts(self):
        for service in self.services():
            for part in chain(service.station['parts'],getattr(service,'interior_parts',())):
                if part.get('solid'):yield service,part

    def repair_candidates(self):
        # Every authoritative hit schedules an entry, and only a successful
        # repair removes it. Replacements and manual fixture worlds retain
        # the general scan. Never let a rebuilt station reuse stale indices.
        if (not getattr(self.world,'_simulation_active',False)
                or self.hit_topology()!=self._repair_topology
                or self._hit_topology!=self._repair_topology
                or len(self._repair_slots)!=len(self._hit_index)
                or any(k not in self._repair_slots for k in self.repair_due)):
            for service,part in self.parts():
                if not self.closed(part):yield service,part
            return
        for i in sorted(self._repair_slots[k] for k in self.repair_due):
            entry=self._hit_index[i]
            if not self.closed(entry['part']):yield entry['service'],entry['part']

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
        # A long diagonal used to fetch the entire six-storey hospital.
        # Walk the existing grid one cell length at a time, retaining source
        # order at each distance and exact authored piece tests. A grouped
        # surface may contain gaps, so an AABB alone never ends the search.
        indexed=0.<=limit<=1024.
        ruins=getattr(self.world,'building_ruins',())
        steps=max(1,math.ceil(limit/self._hit_index.CELL)) if indexed else 1
        start=origin
        for step in range(1,steps+1):
            if indexed:
                end_t=min(limit,step*self._hit_index.CELL)
                end=[a+b*end_t for a,b in zip(origin,direction)]
                candidates=self._hit_index.nearby(min(start[0],end[0])-.00001,min(start[2],end[2])-.00001,
                                                  max(start[0],end[0])+.00001,max(start[2],end[2])+.00001)
                low,high=min(start[1],end[1])-.00001,max(start[1],end[1])+.00001
            else:
                end,candidates=start,self._hit_index
                low,high,end_t=-math.inf,math.inf,limit
            for candidate in candidates:
                service,part=candidate['service'],candidate['part']
                b,s=part['bounds']
                if b[1]>high or b[1]+s[1]<low or part.get('hp',100)<=0:continue
                if ruins and part_group(part) in ruins:continue
                t=prism_ray(origin,direction,part,end_t) if part.get('pieces') else ray_box(origin,direction,b,s,end_t)
                if t<best[0]:best=(t,'part',service,part)
            if best[0]<=end_t:break
            start=end
        for service in self.services():
            if getattr(service,'manualCar',None):continue
            t=ray_box(origin,direction,*service.bounds(),limit)
            if t<best[0]:best=(t,'vehicle',service,None)
        return best

    def hit_part(self,service,part,damage,now,point=None,direction=None,*,persist=True,clear_marks=True):
        if part.get('hp',100)<=0 or part_group(part) in getattr(self.world,'building_ruins',()):return False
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
        ruins=getattr(self.world,'building_ruins',())
        for entry in candidates:
            service,part=entry['service'],entry['part']
            if ruins and part_group(part) in ruins:continue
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
        if not changed or any(self.closed(p) for p in changed) or not self.clear_for_repair(changed):return False
        clinic_restored=service is self.world.medical and any(p['hp']<=0 for p in changed)
        self.restore_parts(service,changed)
        # A single repair can complete the clinic just like a full rebuild.
        # Reuse its floor bins only if the checked geometry matches exactly.
        if clinic_restored:self.world.restore_hospital_layout()
        return True

    def restore_parts(self,service,changed):
        """Commit a repair after the caller has reserved a safe footprint."""
        restored=any(p.get('hp',100)<=0 for p in changed)
        for p in changed:
            p.update(hp=100,stage=0)
            p.pop('impact',None)
            self.repair_due.pop(p['id'],None)
        invalidate=getattr(self.world,'invalidate_station_snapshot',None)
        if invalidate:invalidate(service,(p['id'] for p in changed),collision=restored)
        self.save(service,changed)
        self.world.clear_impacts([p['id'] for p in changed]);self.world.revision+=1

    def repair_request(self,row,ident,whole,now,reach,distance_to_box,need):
        for service,part in self.parts():
            if part['id']!=ident:continue
            origin=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
            distance=min(distance_to_box(origin,*p['bounds']) for p in part.get('pieces',[{'bounds':part['bounds']}]))
            need(distance<=reach,'Serviceteil ausser Reichweite')
            need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
            need(not self.closed(part),'Gebäude brennt oder ist eingestürzt',409)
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
