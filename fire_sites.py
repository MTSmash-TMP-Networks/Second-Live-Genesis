"""Geometry and restoration adapters for buildings outside VillageStructure."""
from contextlib import closing
import sqlite3

import service_fire


def register(world):
    sites = dict(world.village.structure.rows)
    service_fire.register(world, sites)
    # The yard and parking areas must not shorten the distance between walls.
    for key, station, parts in (('firehouse', world.fire_station, world.fire_parts),
                                ('police', world.police_station, world.police_parts)):
        if station:
            sites[key] = dict(bounds=station['building'], kind='station',
                              parts=[p for p in parts if not p.get('vehicleSurface')])
    for part in (world.village.construction or {}).get('parts', ()):
        key = {'construction-frame': 'construction', 'construction-cabin': 'cabin'}.get(part['asset'])
        if key:
            sites[key] = dict(bounds=part['bounds'], kind='construction', parts=[part])
    world.fire_sites = sites
    world.fire_owners = {part['id']: key for key, site in sites.items()
                         for part in site.get('parts', ())}
    world.building_ruins = {}
    world.fire_blocks = {}
    world.block_groups_dirty = True


def block_site(world, ids):
    from free_world import block_bounds
    parts = [world.blocks[i] for i in ids]
    boxes = [block_bounds(p) for p in parts]
    low = [min(b[i] for b, _ in boxes) for i in range(3)]
    size = [max(b[i]+s[i] for b,s in boxes)-low[i] for i in range(3)]
    if min(size) < 2:
        return
    key = 'block-'+str(min(ids))
    world.fire_sites[key] = dict(bounds=[low,size], kind='blocks', parts=parts)
    world.fire_blocks.update((i,key) for i in ids)


def refresh_blocks(world):
    """Face-connected building blocks, never unrelated props or another owner's work.

    Only on topology changes, only when igniting or checking spread. Freeze
    membership for existing incidents, including when a new wall is attached.
    """
    if not world.block_groups_dirty:
        return
    world.block_groups_dirty = False
    for key in set(world.fire_blocks.values()):
        if key in world.house_fires or key in world.building_ruins:
            continue
        for part in world.fire_sites.pop(key)['parts']:
            del world.fire_blocks[part['id']]
    # Hash each occupied face by axis and coordinate on the half-metre grid.
    # Check only opposing faces, not every pair of blocks in the world.
    faces, parent = {}, {}
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for i, block in world.blocks.items():
        if block.get('model') or i in world.fire_blocks:
            continue
        parent[i] = i
        a, size = block['cell'], block['dims']
        for axis in range(3):
            u,v = (axis+1)%3, (axis+2)%3
            for sign in (0,1):
                face = (block['owner'],axis,a[axis]+sign*size[axis])
                for j,b,t in faces.get((face,1-sign), ()):
                    if (a[u] < b[u]+t[u] and b[u] < a[u]+size[u] and
                            a[v] < b[v]+t[v] and b[v] < a[v]+size[v]):
                        parent[root(i)] = root(j)
                faces.setdefault((face,sign), []).append((i,a,size))
    groups = {}
    for i in parent:
        groups.setdefault(root(i), []).append(i)
    for ids in groups.values():
        if len(ids) >= 2:
            block_site(world, ids)


def owner(world, surface):
    kind, ident = surface
    if kind in ('partition','scenery'):
        return ident.partition(':')[0]
    if kind == 'block':
        refresh_blocks(world)
        return world.fire_blocks.get(ident)
    if isinstance(ident,str):ident = ident.partition(':piece:')[0]
    if kind == 'construction':
        ident = ':'.join(ident.split(':')[:2])
    if kind == 'hospitalShell':
        return 'hospital'
    return world.fire_owners.get(ident)


def locked(world, i):
    key = world.fire_blocks.get(i)
    return key in world.house_fires or key in world.building_ruins


def _construction(world, site, destroyed):
    body, = site['parts']
    parts = world.village.construction['colliders']
    if body.get('cabinDoor'):
        village = world.village
        # Both authored door poses reuse collision rows. Reset the closed
        # pose before removing the cabin and prevent moving a missing door.
        for key in village.construction['doors']:
            village.set_cabin_door(False,key)
        parts = village.construction['colliders']
    for p in parts:
        if p['id'] == body['id'] or p['id'].startswith(body['id']+':'):
            p['hp'] = 0 if destroyed else 100
    body['hp'] = 0 if destroyed else 100


def _blocks(world, parts, hp):
    if not parts:
        return
    with closing(sqlite3.connect(world.path)) as db, db:
        db.executemany('UPDATE blocks SET hp=?,version=version+1 WHERE id=?', ((hp,p['id']) for p in parts))
    for p in parts:
        p.update(hp=hp, version=p['version']+1)
    world.clear_impacts('block:'+str(p['id']) for p in parts)
    world.revision += 1


def spread(world, key, fire, stage, now):
    site = world.fire_sites[key]
    if site['kind'] == 'service':
        service_fire.spread(world,key,fire,stage,now)
    elif site['kind'] == 'blocks':
        from free_world import block_bounds, distance_to_box
        radius = max(site['bounds'][1]) * stage / 5
        _blocks(world, [p for p in site['parts'] if p['hp'] and
                distance_to_box(fire['point'], *block_bounds(p)) <= radius], 0)


def collapse(world, key, now):
    if hasattr(world,'world_damage'):world.world_damage.reset_structure(key)
    site = world.fire_sites[key]
    world.building_ruins[key] = site
    if site['kind'] == 'service':
        service_fire.collapse(world,key,now)
    elif site['kind'] == 'station':
        field = 'fire_parts' if key == 'firehouse' else 'police_parts'
        # A rebuilt police station always starts with its holding cells open.
        if key == 'police':
            world.cell_locks = 0
            world.law.reserve.evacuate()
        setattr(world,field,[p for p in getattr(world,field) if p.get('vehicleSurface')])
    elif site['kind'] == 'construction':
        _construction(world,site,True)
    elif site['kind'] == 'blocks':
        _blocks(world,[p for p in site['parts'] if p['hp']],0)
    world.revision += 1


def rebuild(world, key, now, player=None, *, by_crew=False):
    site = world.building_ruins.get(key)
    if key in world.house_fires:
        return False
    if not site:
        if key not in world.building_scars or not world.world_damage.can_restore(key):
            return False
        with closing(sqlite3.connect(world.path)) as db,db:
            db.execute('DELETE FROM building_scars WHERE building=?',(key,))
        del world.building_scars[key]
        world.world_damage.reset_structure(key)
        world.revision += 1
        return True
    if site['kind'] == 'service':
        if not service_fire.rebuild(world,key,now):
            return False
    else:
        if site['kind'] == 'blocks':
            from free_world import block_bounds
            # No client can request a crew repair. An automatic handover
            # restores only the original connected group, with ownership intact.
            if by_crew:
                player = site['parts'][0]['owner']
                if any(world.blocks.get(p['id']) is not p or world.fire_blocks.get(p['id']) != key
                       for p in site['parts']):
                    return False
            if any(p['owner'] != player for p in site['parts']):
                return False
            parts = [dict(bounds=block_bounds(p),hp=0) for p in site['parts']]
        else:
            parts = [dict(bounds=site['bounds'],hp=0)]
        if not world.service_damage.clear_for_repair(parts):
            return False
        if site['kind'] == 'station':
            field = 'fire_parts' if key == 'firehouse' else 'police_parts'
            setattr(world,field,getattr(world,field)+site['parts'])
        elif site['kind'] == 'construction':
            _construction(world,site,False)
            world.persist_construction_damage(site['parts'])
        else:
            _blocks(world,site['parts'],100)
            world.block_groups_dirty = True
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute('DELETE FROM building_ruins WHERE building=?',(key,))
    del world.building_ruins[key]
    world.maintenance.clear_rebuild(key)
    world.revision += 1
    return True
