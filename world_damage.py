"""Destructible scenery that does not own individual fracture cells.

A model may have many collision boxes. Resolve hits against those original
boxes, but charge one hit per model per explosion. The same sparse HPs feed
the regular street-furniture snapshots. Only destruction/restoration
invalidates physical geometry.
"""
from contextlib import closing
import json
import sqlite3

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
    material = {'umbrella':'canvas','bed':'wood','sofa':'wood','sign':'wood','planter':'wood'}
    return ident, material.get(part.get('type'), 'metal')


def envelope(parts):
    low = [min(p['bounds'][0][i] for p in parts) for i in range(3)]
    high = [max(p['bounds'][0][i]+p['bounds'][1][i] for p in parts) for i in range(3)]
    return [low, [b-a for a,b in zip(low,high)]]


class WorldDamage:
    def __init__(self, world):
        self.world = world
        self.groups = {}
        self.owners = {}
        self.damaged = {}
        self.removed = set()
        self.snapshot = {}
        self.hotel = next(('harbor:'+str(i) for i,b in enumerate(world.terrain.doc['harbor']['buildings'])
                           if b.get('role') == 'hotel'), None)
        equipment = (p for p in (world.village.construction or {}).get('colliders', ())
                     if p['id'].startswith('site-equipment:'))
        for part in (*world.frontier_parts, *world.village.park_parts.values(), *equipment):
            key, material = group_for(part)
            self.groups.setdefault(key, dict(id=key, hp=100, material=material, parts=[]))['parts'].append(part)
            self.owners[part['id']] = key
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
            db.execute('CREATE TABLE IF NOT EXISTS world_damage(id TEXT PRIMARY KEY, hp INTEGER, bounds TEXT)')
            for key, hp, bounds in db.execute('SELECT id,hp,bounds FROM world_damage'):
                g = self.groups.get(key)
                if not g or key in world.building_ruins or json.loads(bounds) != g['bounds']:
                    # A different asset pack may relocate a building or park.
                    db.execute('DELETE FROM world_damage WHERE id=?',(key,))
                elif 0 <= hp < 100:
                    self.update(g, hp)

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
            if hp < 100:self.snapshot[p['id']] = hp
            else:self.snapshot.pop(p['id'],None)

    def save(self, keys):
        with closing(sqlite3.connect(self.world.path)) as db,db:
            for key in keys:
                g = self.groups[key]
                if g['hp'] >= 100:
                    db.execute('DELETE FROM world_damage WHERE id=?',(key,))
                else:
                    db.execute('INSERT OR REPLACE INTO world_damage VALUES (?,?,?)',
                               (key,g['hp'],json.dumps(g['bounds'])))

    def reset_structure(self, key):
        # The existing fire/ruin tables take over as soon as the shell falls.
        if key in self.damaged:
            self.update(self.groups[key],100)
            self.save([key])

    def key(self, part):
        if part.get('kind') == 'worksite':
            return part['id']
        ident = part.get('id')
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

    def hit(self, part, damage, weapon, now, pending=None):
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
        if pending is None:self.save([key])
        else:pending.add(key)
        w.maintenance.damaged('world:'+key,now)
        if hp:w.visual_revision()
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
        if not g['hp'] and any(w.growth.occupied(p['bounds'], ruin=True) for p in g['parts']):return False
        destroyed = not g['hp']
        self.update(g,100)
        self.save([key])
        if destroyed:w.revision += 1
        else:w.visual_revision()
        return True
