"""One authoritative incident per building, shared by all viewers."""
from contextlib import closing
import json
import math
import sqlite3

import fire_sites

# Simulated seconds, independent of the player's day/night clock.
STAGES = (0., 15., 35., 60., 85.)
COLLAPSE = 110.


def _incident(row, point, started, stage):
    (x, y, z), (w, h, d) = row['bounds']
    # Target the outside of the walls, even when the impact removed a whole
    # panel or struck an upstairs partition behind a window.
    level = y + min(h * .5, 2.15)
    fronts = [[x+w+.30, level, z+d/2], [x-.30, level, z+d/2],
              [x+w/2, level, z+d+.30], [x+w/2, level, z-.30]]
    return dict(point=list(point), fronts=fronts, started=started, stage=stage)


def _context(site):
    meta = {'bounds':site['bounds']}
    if site['kind'] == 'blocks':
        meta.update(blocks=[p['id'] for p in site['parts']], ownerSlot=site['parts'][0]['ownerSlot'])
    return meta


def _load_site(world, key, meta):
    ids = meta.get('blocks')
    if ids and all(i in world.blocks for i in ids):
        fire_sites.block_site(world,ids)
    site = world.fire_sites.get(key)
    if not site or not site.get('hp',100):
        return None
    # A new asset pack or a player build can relocate a service station.
    # Never replay an incident on an unrelated plot.
    if 'bounds' in meta and site['kind'] not in ('house','shop') and site['bounds'] != meta['bounds']:
        return None
    return site


def restore(world):
    # Checkpoint only at phase transitions. A server restart resumes the last
    # phase, so downtime alone cannot destroy a saved building.
    fires = {}
    now = world.clock()
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS house_fires (
                      building TEXT PRIMARY KEY, x REAL, y REAL, z REAL, stage INTEGER)""")
        if 'context' not in (r[1] for r in db.execute('PRAGMA table_info(house_fires)')):
            db.execute("ALTER TABLE house_fires ADD COLUMN context TEXT NOT NULL DEFAULT '{}'")
        db.execute('CREATE TABLE IF NOT EXISTS building_ruins(building TEXT PRIMARY KEY, context TEXT)')
        db.execute('CREATE TABLE IF NOT EXISTS building_scars(building TEXT PRIMARY KEY, context TEXT)')
        world.building_scars = {}
        for key, raw in list(db.execute('SELECT building,context FROM building_scars')):
            meta = json.loads(raw)
            if _load_site(world,key,meta):
                world.building_scars[key] = meta
            else:
                db.execute('DELETE FROM building_scars WHERE building=?',(key,))
        ruins = list(db.execute('SELECT building,context FROM building_ruins'))
    for key,raw in ruins:
        if _load_site(world,key,json.loads(raw)):
            if key not in world.building_ruins:
                fire_sites.collapse(world,key,now)
        else:
            with closing(sqlite3.connect(world.path)) as db, db:
                db.execute('DELETE FROM building_ruins WHERE building=?',(key,))
    with closing(sqlite3.connect(world.path)) as db, db:
        for key,x,y,z,stage,raw in db.execute('SELECT building,x,y,z,stage,context FROM house_fires'):
            meta = json.loads(raw)
            row = _load_site(world,key,meta)
            if not row or key in world.building_ruins or stage not in range(len(STAGES)):
                db.execute('DELETE FROM house_fires WHERE building=?',(key,))
                continue
            fire = _incident(row,[x,y,z],now-STAGES[stage],stage)
            fire['ancestors'] = meta.get('ancestors',[])
            fires[key] = fire
    return fires


def ignite(world, key, point, now, *, source=None, ancestors=()):
    row = world.fire_sites.get(key)
    if not row or key in world.building_ruins or not row.get('hp',100):
        return False
    if key in world.house_fires:
        return True
    if row['kind'] == 'blocks':
        if sum(k.startswith('block-') for k in world.house_fires) >= 16:
            return False
    fire = _incident(row,point,now,0)
    fire['ancestors'] = list(ancestors)
    if source is not None:
        fire['spreadFrom'] = source
    meta = dict(_context(row),ancestors=fire['ancestors'])
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute('INSERT INTO house_fires VALUES (?,?,?,?,0,?)',(key,*point,json.dumps(meta)))
    world.house_fires[key] = fire
    world._active_fires = None
    world.maintenance.damaged(key, now)
    return True


def extinguish(world, key, now, *, collapsed=False):
    if key not in world.house_fires:
        return
    row,fire = world.fire_sites[key],world.house_fires[key]
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute('DELETE FROM house_fires WHERE building=?', (key,))
        if collapsed and key not in world.village.structure.rows:
            db.execute('INSERT OR REPLACE INTO building_ruins VALUES (?,?)',(key,json.dumps(_context(row))))
            db.execute('DELETE FROM building_scars WHERE building=?',(key,))
            world.building_scars.pop(key,None)
        elif row['kind'] in ('station','construction'):
            old = world.building_scars.get(key)
            if not old or old['stage'] <= fire['stage']:
                scar = dict(id=key,bounds=row['bounds'],point=fire['point'],stage=fire['stage'])
                world.building_scars[key] = scar
                db.execute('INSERT OR REPLACE INTO building_scars VALUES (?,?)',(key,json.dumps(scar)))
    del world.house_fires[key]
    if row['kind'] == 'blocks':
        world.block_groups_dirty = True
    world._active_fires = None
    world.maintenance.damaged(key,now)
    if row['kind'] == 'service':
        world.maintenance.damaged('service:'+key,now)


def snapshot(world, now):
    return [dict(_context(world.fire_sites[key]),id=key,point=fire['point'],fronts=fire['fronts'],
                 age=round(max(0.,now-fire['started']),2),stage=fire['stage'],
                 **({'spreadFrom':fire['spreadFrom']} if 'spreadFrom' in fire else {}))
            for key,fire in world.house_fires.items()]


def ruins(world):
    return [dict(_context(site),id=key) for key,site in world.building_ruins.items()]


# Heat reaches short gaps first, longer ones only during a sustained full fire.
# Evaluate each band once per incident, never 20 times per second per building.
REACH = (0.,0.,4.,7.,10.)


def facing_points(first, second):
    a,s = first
    b,t = second
    source, target = [], []
    for i in range(3):
        lo,hi = max(a[i],b[i]),min(a[i]+s[i],b[i]+t[i])
        if lo <= hi:
            # Embers cross at window height, including when a high wall
            # faces a low roof. Aim midway along the overlapping frontage.
            x = y = lo+min(2.4,(hi-lo)*.7) if i == 1 else (lo+hi)*.5
        elif a[i] < b[i]:
            x,y = a[i]+s[i],b[i]
        else:
            x,y = a[i],b[i]+t[i]
        source.append(x)
        target.append(y)
    return source,target


def _transfer(world, key, fire, stage, now):
    from free_world import ray_box
    if stage < 2:
        return
    fire_sites.refresh_blocks(world)
    sites = world.fire_sites
    standing = {k:site for k,site in sites.items() if k not in world.building_ruins
                and site.get('hp',100) and (site['kind'] != 'blocks' or k in world.house_fires
                                            or any(p['hp'] for p in site['parts']))}
    ancestors = [*fire['ancestors'],key]
    for other,row in standing.items():
        if other in ancestors or other in world.house_fires:
            continue
        a,b = facing_points(sites[key]['bounds'],row['bounds'])
        gap = math.dist(a,b)
        if gap > REACH[stage] or (fire['stage'] >= 2 and gap <= REACH[fire['stage']]):
            continue
        delta = [y-x for x,y in zip(a,b)]
        # A third building in the way has to catch first. A newly lit site
        # gets its own full clock; no chain reaction within a single tick.
        if gap > .01 and any(k not in (key,other) and ray_box(a,delta,*site['bounds'],1.) < 1.
                              for k,site in standing.items()):
            continue
        ignite(world,other,b,now,source=a,ancestors=ancestors)


def _spread(structure, key, fire, stage):
    # A growing front across the facade and contents. Heat travels up faster
    # than down. Keep the ground floor walkable until the actual collapse.
    source = fire['point']
    row = structure.rows[key]
    (_, y, _), (w, _, d) = row['bounds']
    # The long, single-storey shops would lose their entire shell halfway
    # through a fire at the entrance if scaled like the two-storey homes.
    reach = (0., .15, .235, .315, .405) if row['kind'] == 'shop' else (0., .26, .44, .63, .82)
    radius = math.hypot(w, d) * reach[stage]
    hot = []
    for part in structure.by_building[key]:
        if not part['hp']:
            continue
        b, size = part['bounds']
        if part.get('axes', (None, None, None))[2] == 1 and b[1] <= y + .001:
            continue
        dx, dy, dz = (a + s/2 - v for a, s, v in zip(b, size, source))
        if math.hypot(dx, dy*(.57 if dy > 0 else 1.), dz) <= radius:
            hot.append(part)
    # One transaction and one collision refresh for the entire phase. The
    # affected set is cumulative, so a delayed tick never replays old phases.
    return structure.damage_many(hot, 4)


def tick(world, now):
    if not world.house_fires:
        return
    structure = world.village.structure
    for key,fire in tuple(world.house_fires.items()):
        age = now-fire['started']+1e-8  # avoid losing a tick to clock cancellation
        stage = fire['stage']
        while stage+1 < len(STAGES) and age >= STAGES[stage+1]:
            stage += 1
        if stage == fire['stage'] and age < COLLAPSE:
            continue
        if stage > fire['stage']:
            _transfer(world,key,fire,stage,now)
        changed = []
        if age >= COLLAPSE:
            if key in structure.rows:
                changed = structure.burn_down(key)
            else:
                fire_sites.collapse(world,key,now)
            extinguish(world,key,now,collapsed=True)
        else:
            if key in structure.rows:
                changed = _spread(structure,key,fire,stage)
            else:
                fire_sites.spread(world,key,fire,stage,now)
            with closing(sqlite3.connect(world.path)) as db,db:
                db.execute('UPDATE house_fires SET stage=? WHERE building=?',(stage,key))
            fire['stage'] = stage
            world._active_fires = None
        if changed or age >= COLLAPSE:
            if key in structure.rows:
                world.revision += 1
            world.clear_impacts(p['id'] for p in changed)
            world.release_invalid_seats(now)
            if age >= COLLAPSE:
                _lost_support(world,key,now)
            for p in changed:
                world.house_actions.pop(p['id'],None)


def collapse_structure(world,key,now):
    """Repeated impacts can bring down a shell before its fire burns out."""
    if key in world.building_ruins:return
    fire_sites.collapse(world,key,now)
    if key in world.house_fires:
        extinguish(world,key,now,collapsed=True)
    else:
        with closing(sqlite3.connect(world.path)) as db,db:
            db.execute('INSERT OR REPLACE INTO building_ruins VALUES (?,?)',
                       (key,json.dumps(_context(world.fire_sites[key]))))
            db.execute('DELETE FROM building_scars WHERE building=?',(key,))
        world.building_scars.pop(key,None)
        world.maintenance.damaged(key,now)
    world.release_invalid_seats(now)
    _lost_support(world,key,now)


def _lost_support(world, key, now):
    # The local player falls with client gravity. Detached NPCs have no
    # gravity integrator, so invalidate obsolete upstairs paths on collapse.
    b,s = world.fire_sites[key]['bounds']
    for npc in world.village.npcs:
        if npc.get('medicalInCar') or npc.get('vehicle') or npc.get('hospitalRole'):
            continue
        x,y,z = npc['position']
        if not (b[0] <= x <= b[0]+s[0] and b[2] <= z <= b[2]+s[2] and
                b[1] <= y <= b[1]+s[1]+.3):
            continue
        npc.pop('navPlan',None)
        floor = world.village.walk_height(x,z,y)
        if y > floor+.03:
            q = [x,floor,z]
            npc.update(position=q,navSafe=q[:],velocity=[0.,0.,0.],moving=False,
                       trail=[],motionReset=npc.get('motionReset',0)+1,navAuditAt=now)


def heat_sources(world, now, area):
    # Reuse the pedestrian fire-contact and obstacle rules. Emit a bounded
    # number of sources per house, independent of the number of broken cells.
    for key, fire in world.house_fires.items():
        if now - fire['started'] < .32:
            continue
        stage = fire['stage']
        yield area(key, *fire['point'], 1.15 + .35*stage, False)
        if not stage:
            continue
        row = world.fire_sites[key]
        (x, y, z), (w, _, d) = row['bounds']
        fronts = sorted(fire['fronts'], key=lambda p: math.dist(p, fire['point']))
        for i, (px, _, pz) in enumerate(fronts[:stage]):
            yield area(key, px, y+1., pz, 1.2 + stage*.36, False)
        if stage >= 2:
            reach = min(7.,min(w,d)*(.23+.10*stage))
            yield area(key, x+w/2, y+1., z+d/2, reach, False)
            upper = row.get('fit', {}).get('nativeWalk', {}).get('upper')
            if upper:
                yield area(key, x+w/2, y+upper+1., z+d/2, reach, False)


def rebuild(world, key):
    """Both the maintenance crew and players must restore a safe footprint."""
    from free_world import block_bounds
    from village_structure import prism_overlap

    structure = world.village.structure
    row = structure.rows[key]
    if key in world.house_fires or row['hp']:
        return False
    # Reject vehicles anywhere on the lot. The stairwell, room partitions,
    # furniture and closed entrance all reappear in the same transaction.
    if world.traffic.build_blocked(*row['bounds']):
        return False
    boxes = [block_bounds(b) for b in world.blocks.values() if b['hp'] > 0]
    boxes.extend(world.body_box(r['position'], 1.12 if r.get('stance') == 'crouch' else 1.6)
                 for r in (*world.players.values(), *world.village.npcs)
                 if r.get('hp', 100) > 0 and not r.get('vehicle'))
    parts = structure.rebuild_colliders(key)
    if any(prism_overlap(*box, part) for box in boxes for part in parts):
        return False
    structure.repair(structure.by_building[key][0], whole=True)
    world.maintenance.clear_rebuild(key)
    world.revision += 1
    return True
