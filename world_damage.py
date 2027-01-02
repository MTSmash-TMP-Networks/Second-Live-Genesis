"""Destructible scenery that does not own individual fracture cells.

A model may have many collision boxes. Resolve hits against those original
boxes, but charge one hit per model per explosion. The same sparse HPs feed
the regular street-furniture snapshots. Only breaches, destruction and restoration
invalidate physical geometry.
"""
from contextlib import closing
import json
import sqlite3

import harbor_fracture
import round_hit

from free_traffic import SolidIndex, car_bounds, nearby_collision_volume, vehicle_solid_intersects

# Relative hit points in the existing damage scale. One launcher hit is 130.
STRENGTH = {
    'canvas': 34, 'wood': 76, 'metal': 104, 'tree': 115,
    'masonry': 210, 'concrete': 315, 'reinforced': 445,
}
STRUCTURES = ('police', 'firehouse', 'cabin', 'construction')


def group_for(part):
    ident = part['id']
    prefix, name, *_ = ident.split(':')
    if prefix in ('harbor', 'harbor-deck'):
        return 'harbor:'+name, 'concrete'
    if prefix == 'harbor-street':
        return 'harbor-street:'+name, 'metal'
    if prefix == 'harbor-tree':
        return ident, 'tree'
    if prefix == 'airport':
        if name.startswith('hangar-') and name != 'hangar-crates':
            return 'airport:hangar-back:0', 'concrete'
        if name.startswith('tower'):
            return 'airport:tower:6', 'reinforced'
        return ident, 'wood' if name == 'hangar-crates' else 'metal'
    if prefix == 'base':
        if name=='radar':
            return ident, 'concrete'
        if name.startswith('gate'):
            return 'base:gate:5', 'metal'
        if name in ('sign-post','direction'):
            return 'base:sign-post:17', 'metal'
        if name in ('guard', 'barracks', 'garage', 'watch'):
            return ident, 'masonry'
    if prefix == 'site-equipment':
        i = int(name)
        # Outriggers and the rail pallet belong to the crane. The
        # chute and grout skip are part of the mixer.
        return ('site-equipment:0' if i in (0,1,2,6) else 'site-equipment:3'), 'metal'
    if part.get('type') in ('beach-bar', 'bar-frame'):
        return 'beach-east:bar', 'masonry'
    if part.get('type') in ('volley-net', 'volley-post'):
        return 'beach-east:volley-net', 'canvas'
    material = {'umbrella':'canvas','bed':'wood','sofa':'wood','sign':'wood','planter':'wood',
                'rowan':'tree','picnic-table':'wood'}
    return ident, material.get(part.get('type'), 'metal')


def envelope(parts):
    low = [min(p['bounds'][0][i] for p in parts) for i in range(3)]
    high = [max(p['bounds'][0][i]+p['bounds'][1][i] for p in parts) for i in range(3)]
    return [low, [b-a for a,b in zip(low,high)]]


def matching_site(group, saved):
    if saved == group['bounds']:
        return True
    if group['id'].startswith('base:radar:'):
        return saved == [[48.25,0,132.25],[5.5,7.7,5.5]]
    # Older saves report the larger bench. Retain its damage only when
    # the park still occupies the original parcel and the seat has not moved.
    if group['parts'] and group['parts'][0].get('model') == 'park-bench':
        from park_life import box
        base, dims = group['bounds']
        x,z = base[0]+dims[0]/2,base[2]+dims[2]/2
        return saved == box(x-.32,z-1.08,x+.32,z+1.08,.94)
    return False


class WorldDamage:
    def __init__(self, world):
        self.world = world
        self.groups = {}
        self.owners = {}
        self.damaged = {}
        self.removed = set()
        self.snapshot = {}
        self.fractures = {}
        self.pieces = {}
        self.breach_epoch = 0
        self.shells = {'harbor:'+str(i) for i in range(len(world.terrain.doc['harbor']['buildings']))}
        self.shells.update(('airport:hangar-back:0','airport:tower:6','beach-east:bar',*STRUCTURES))
        self._construction_cache = None
        self._station_cache = {}
        world.village.world_damage = self
        self.round_sites = {'harbor:'+str(i): b for i,b in enumerate(world.terrain.doc['harbor']['buildings']) if b.get('roundBands')}
        self.hotel = next(('harbor:'+str(i) for i,b in enumerate(world.terrain.doc['harbor']['buildings'])
                           if b.get('role') == 'hotel'), None)
        equipment = (p for p in (world.village.construction or {}).get('colliders', ())
                     if p['id'].startswith('site-equipment:'))
        for part in (*world.frontier_parts, *world.village.park_parts.values(), *equipment):
            # The power station is fixed scenery, not a destructible prop.
            if part.get('kind') == 'power':
                continue
            if part.get('type')=='umbrella':
                b,d=part['bounds']
                # This thin projectile-only canopy is deliberately not a
                # pedestrian or vehicle solid over the neighbouring lounger.
                profile=round_hit.CATALOG['umbrella']
                round_hit.configure(part,b[0]+d[0]/2,b[1],b[2]+d[2]/2,profile['solid'],profile['shell'])
            key, material = group_for(part)
            self.groups.setdefault(key, dict(id=key, hp=100, material=material, parts=[]))['parts'].append(part)
            self.owners[part['id']] = key
            if part.get('roundProfile'):
                self.round_sites[key]=part['roundProfile']
                self.shells.add(key)
            if key.startswith('base:') and material=='masonry':
                self.shells.add(key)
        for key in STRUCTURES:
            if key in world.fire_sites:
                site = world.fire_sites[key]
                self.groups[key] = dict(id=key, hp=100, material='reinforced' if key!='cabin' else 'masonry',
                                        parts=site['parts'], bounds=site['bounds'])
                for part in site['parts']:
                    self.owners[part['id']] = key
        for group in self.groups.values():
            if 'bounds' not in group:
                group['bounds'] = envelope(group['parts'])
        # Keep a lightweight, stationary vehicle-contact index. The main
        # collision index can be stale during the same crash when a wall
        # or tree falls first. Rebuilding it here would do that work twice.
        self.roadside = SolidIndex(p for g in self.groups.values() if STRENGTH[g['material']] < 200
                                  for p in g['parts'])
        with closing(sqlite3.connect(world.path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS world_damage(id TEXT PRIMARY KEY, hp INTEGER, bounds TEXT, fracture TEXT)')
            if 'fracture' not in {r[1] for r in db.execute('PRAGMA table_info(world_damage)')}:
                db.execute('ALTER TABLE world_damage ADD COLUMN fracture TEXT')
            for key, hp, bounds, fracture in db.execute('SELECT id,hp,bounds,fracture FROM world_damage'):
                g = self.groups.get(key)
                if not g or key in world.building_ruins or not matching_site(g,json.loads(bounds)):
                    # A different asset pack may relocate a building or park.
                    db.execute('DELETE FROM world_damage WHERE id=?',(key,))
                elif 0 <= hp < 100:
                    self.update(g, hp)
                    if hp and fracture:
                        try:
                            record = json.loads(fracture)
                        except ValueError:
                            continue
                        if harbor_fracture.valid(record) and (key in self.shells or not record['cuts']):
                            self.fractures[key] = record
        for key, record in self.fractures.items():
            if record['cuts']:
                self.refresh_shell(key)

    def refresh_shell(self, key):
        # The original parts remain the placement and repair footprints. All
        # active walks, rays, vehicles and spatial bins use the same pieces.
        # Only re-cut the shell hit, even if several buildings are damaged.
        w = self.world
        parts = self.groups[key]['parts']
        cuts = self.fractures.get(key,{}).get('cuts')
        self.breach_epoch += 1
        if key in STRUCTURES:
            # Door poses and newly built floors replace their source rows.
            # Resolve those against live geometry, not the initial fire site.
            self._station_cache.pop(key,None)
            self._construction_cache = None
            return
        fragments = {p['id']:list(harbor_fracture.fragments(p,cuts)) for p in parts} if cuts else {}
        if fragments and not any(fragments.values()):
            # A corrupt saved cut cannot erase a building with positive HP.
            self.fractures[key] = dict(self.fractures[key],cuts=[])
            fragments.clear()
        for part in parts:
            for piece in self.pieces.pop(part['id'],())[1:]:
                self.owners.pop(piece['id'],None)
        self.pieces.update(fragments)
        for group in fragments.values():
            for piece in group:
                self.owners[piece['id']] = key
        def active(rows):
            return [p for part in rows for p in self.pieces.get(part['id'],(part,))]
        w.active_frontier = active(w.frontier_parts) if self.pieces else w.frontier_parts
        w.active_coast = active(w._coast_parts) if self.pieces else w._coast_parts
        self.park_rows = active(w.village.park_parts.values()) if self.pieces else None

    def park_solids(self):
        rows = getattr(self,'park_rows',None)
        return self.world.village.park_parts.values() if rows is None else rows

    def station_rows(self,key,rows):
        cuts = self.fractures.get(key,{}).get('cuts')
        if not cuts:return rows
        cached = self._station_cache.get(key)
        locks = self.world.cell_locks if key=='police' else 0
        if not cached or rows is not cached[0] or locks!=cached[1]:
            pieces = []
            for part in rows:
                if part.get('vehicleSurface'):
                    pieces.append(part)
                else:
                    pieces.extend(harbor_fracture.fragments(part,cuts))
            self._station_cache[key] = cached = rows,locks,pieces
        return cached[2]

    def construction_rows(self,rows):
        if not (self.fractures.get('construction',{}).get('cuts') or
                self.fractures.get('cabin',{}).get('cuts')):
            return rows
        cache = self._construction_cache
        if not cache or rows is not cache[0] or len(rows)!=cache[1]:
            pieces = []
            for part in rows:
                cuts = self.fractures.get(self.key(part),{}).get('cuts')
                if cuts:
                    pieces.extend(harbor_fracture.cut_tile(part,cuts))
                else:
                    pieces.append(part)
            self._construction_cache = cache = rows,len(rows),pieces
        return cache[2]

    def can_restore(self,key):
        """Only test the missing volume. A pedestrian elsewhere inside the
        building, or a car in an untouched bay, must not stall the crew."""
        cuts = self.fractures.get(key,{}).get('cuts')
        if not cuts:return True
        w = self.world
        parts = self.groups[key]['parts']
        if key in ('construction','cabin'):
            parts = (p for p in w.village.construction['colliders'] if self.key(p)==key)
        elif key=='police':
            parts = (p for p in w.police_parts if not p.get('vehicleSurface'))
        for p in parts:
            for leaf in p.get('pieces',(p,)):
                base,size = leaf['bounds']
                for cut in cuts:
                    lo = [max(u,v) for u,v in zip(base,cut)]
                    extent = [min(base[i]+size[i],cut[i]+cut[i+3])-lo[i] for i in range(3)]
                    if min(extent)>1e-6 and w.growth.occupied([lo,extent],ruin=True):
                        return False
        return True

    def update(self, group, hp):
        key = group['id']
        group['hp'] = hp
        if hp >= 100:
            self.damaged.pop(key,None)
        else:
            self.damaged[key] = group
        if key in STRUCTURES:
            if hp < 100:self.snapshot[key] = hp
            else:self.snapshot.pop(key,None)
            return
        if hp:self.removed.discard(key)
        else:self.removed.add(key)
        for p in group['parts']:
            p['hp'] = hp
            for piece in self.pieces.get(p['id'],()):
                piece['hp'] = hp
            if hp < 100:self.snapshot[p['id']] = hp
            else:self.snapshot.pop(p['id'],None)

    def save(self, keys):
        with closing(sqlite3.connect(self.world.path)) as db,db:
            for key in keys:
                g = self.groups[key]
                if g['hp'] >= 100:
                    db.execute('DELETE FROM world_damage WHERE id=?',(key,))
                else:
                    record = self.fractures.get(key)
                    db.execute('INSERT OR REPLACE INTO world_damage(id,hp,bounds,fracture) VALUES (?,?,?,?)',
                               (key,g['hp'],json.dumps(g['bounds']),json.dumps(record) if record else None))

    def reset_structure(self, key):
        # The existing fire/ruin tables take over as soon as the shell falls.
        if key in self.damaged:
            if self.fractures.pop(key,None):
                self.refresh_shell(key)
            self.update(self.groups[key],100)
            self.save([key])

    def key(self, part):
        if part.get('kind') == 'worksite':
            return part['id']
        ident = part.get('id')
        if isinstance(ident,str):ident = ident.partition(':piece:')[0]
        if part.get('constructionTile'):
            ident = ':'.join(ident.split(':')[:2])
        return self.owners.get(ident)

    @property
    def hotel_open(self):
        return self.hotel not in self.removed

    def feedback(self, key, hp):
        # Before the next authoritative snapshot, the shooter's client
        # can apply one confirmed impact to the complete set of meshes.
        event = dict(kind='street', id=key, hp=hp)
        if key in self.fractures:
            event['fracture'] = self.fractures[key]
        if key in self.groups and key not in STRUCTURES:
            parts = self.groups[key]['parts']
            if len(parts) > 1:
                event['ids'] = [p['id'] for p in parts]
        return event

    def packet(self):
        w = self.world
        out = self.snapshot.copy()
        for key in STRUCTURES:
            if key in w.building_ruins:out[key] = 0
        for p in w.growth.colliders:
            if p['hp'] < 100:out[p['id']] = p['hp']
        active = w.growth.active
        if active and active.get('integrity') == 0:
            out['worksite:'+active['id']] = 0
        return out

    def worksite(self, part, amount, now):
        w = self.world
        hp = max(0,part['hp']-amount)
        part['hp'] = hp
        if part is w.maintenance.rebuild_solid:
            if not hp:
                # The underlying ruin is already persisted. The crew must
                # clear this attempt and plan a fresh approach after the hit.
                w.maintenance.cancel(now)
            else:w.visual_revision()
        elif part in w.growth.colliders and w.growth.active:
            project = w.growth.active
            project['integrity'] = hp
            if not hp:
                project['work'] = 0.
                project['retry'] = now+5.
            w.growth.save(project)
            if hp:w.visual_revision()
            else:
                w.growth.refresh()
                w.revision += 1
        return hp

    def hit(self, part, damage, weapon, now, pending=None, *, point=None):
        """Return (object ID, health), or None for stale/invalid contacts."""
        key = self.key(part)
        w = self.world
        if not key or key in w.building_ruins or damage <= 0:return None
        if part.get('kind') == 'worksite':
            return key,self.worksite(part,damage,now)
        g = self.groups[key]
        if not g['hp']:return None
        strength = STRENGTH[g['material']]
        # The launcher has its own area falloff before material resistance.
        # Solid masonry withstands small arms better than wooden props.
        if strength >= 200 and weapon != 'launcher':
            if weapon in ('punch','kick'):
                return None
            damage *= .18
        hp = max(0,g['hp']-max(1,round(damage*100/strength)))
        if not hp and key in STRUCTURES:
            import house_fire
            house_fire.collapse_structure(w,key,now)
            return key,0
        self.update(g,hp)
        old = self.fractures.get(key)
        previous = old['cuts'] if old else []
        cuts = previous
        if not hp:
            self.fractures.pop(key,None)
        elif point is not None:
            if key in self.shells and weapon=='launcher' and damage>=58:
                cuts = (harbor_fracture.round_breach(g['bounds'],point,damage,previous,self.round_sites[key])
                        if key in self.round_sites else harbor_fracture.breach(g['bounds'],point,damage,previous))
            self.fractures[key] = {'point':[round(x,3) for x in point],'cuts':cuts}
        if cuts!=previous or (not hp and previous):
            self.refresh_shell(key)
        if pending is None:self.save([key])
        else:pending.add(key)
        w.maintenance.damaged('world:'+key,now)
        if hp and cuts==previous:w.visual_revision()
        else:
            w.revision += 1
            if part['kind'] == 'park-part':
                w.release_invalid_seats(now)
        return key,hp

    def vehicle_impact(self, position, yaw, speed, vehicle):
        # A bus shelter with several collision boxes receives one hit.
        pending = set()
        bounds = car_bounds(position, yaw, vehicle)
        damage = min(130, round(abs(speed)*15))
        for p in nearby_collision_volume(self.roadside, *bounds, .001):
            if not p['hp'] or self.owners[p['id']] in pending:
                continue
            if vehicle_solid_intersects(position, yaw, p, vehicle):
                self.hit(p, damage, 'vehicle', self.world.clock(), pending)
        if pending:
            self.save(pending)
        return bool(pending)

    def repair(self,key):
        w = self.world
        g = self.damaged.get(key)
        if not g or key in w.house_fires or key in w.building_ruins or key in w.building_scars:
            return False
        # The town's occupancy check includes aircraft as well as parked
        # cars, people and player builds. Test each real piece, not an
        # enclosing box across an open doorway or inside the hangar.
        breached = bool(self.fractures.get(key,{}).get('cuts'))
        destroyed = not g['hp'] or breached
        if breached and not self.can_restore(key):return False
        if not g['hp'] and any(w.growth.occupied(p['bounds'], ruin=True) for p in g['parts']):return False
        self.fractures.pop(key,None)
        if breached:self.refresh_shell(key)
        self.update(g,100)
        self.save([key])
        if destroyed:w.revision += 1
        else:w.visual_revision()
        return True
