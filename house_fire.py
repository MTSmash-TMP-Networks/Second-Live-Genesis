"""One authoritative incident per residential building, shared by all viewers."""
from contextlib import closing
import math
import sqlite3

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


def restore(world):
    # Checkpoint only at phase transitions. A server restart resumes the last
    # phase, so downtime alone cannot destroy a saved home.
    fires = {}
    now = world.clock()
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute('''CREATE TABLE IF NOT EXISTS house_fires (
                      building TEXT PRIMARY KEY, x REAL, y REAL, z REAL, stage INTEGER)''')
        for key, x, y, z, stage in db.execute('SELECT building,x,y,z,stage FROM house_fires'):
            row = world.village.structure.rows.get(key)
            if not row or row['kind'] != 'house' or row['hp'] == 0:
                db.execute('DELETE FROM house_fires WHERE building=?', (key,))
                continue
            fires[key] = _incident(row, [x, y, z], now - STAGES[stage], stage)
    return fires


def ignite(world, key, point, now):
    row = world.village.structure.rows.get(key)
    if not row or row['kind'] != 'house' or row['hp'] == 0:
        return False
    if key in world.house_fires:
        # A second rocket still deals its normal blast damage, but it cannot
        # reset the first ignition or generate a competing dispatch target.
        return True
    fire = _incident(row, point, now, 0)
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute('INSERT INTO house_fires VALUES (?,?,?,?,0)', (key, *point))
    world.house_fires[key] = fire
    world._active_fires = None
    world.maintenance.damaged(key, now)
    return True


def extinguish(world, key, now):
    if key not in world.house_fires:
        return
    with closing(sqlite3.connect(world.path)) as db, db:
        db.execute('DELETE FROM house_fires WHERE building=?', (key,))
    del world.house_fires[key]
    world._active_fires = None
    # Water stops spread. Repairs are still a separate, delayed job.
    world.maintenance.damaged(key, now)


def snapshot(world, now):
    return [dict(id=key, point=fire['point'], bounds=world.village.structure.rows[key]['bounds'],
                 fronts=fire['fronts'], age=round(max(0., now-fire['started']), 2), stage=fire['stage'])
            for key, fire in world.house_fires.items()]


def _spread(structure, key, fire, stage):
    # A growing front across the facade and contents. Heat travels up faster
    # than down. Keep the ground floor walkable until the actual collapse.
    source = fire['point']
    (_, y, _), (w, _, d) = structure.rows[key]['bounds']
    radius = math.hypot(w, d) * (0., .26, .44, .63, .82)[stage]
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
    for key, fire in tuple(world.house_fires.items()):
        age = now - fire['started']
        if age >= COLLAPSE:
            changed = structure.burn_down(key)
            extinguish(world, key, now)
        else:
            stage = fire['stage']
            if stage + 1 == len(STAGES) or age < STAGES[stage+1]:
                continue
            while stage + 1 < len(STAGES) and age >= STAGES[stage+1]:
                stage += 1
            changed = _spread(structure, key, fire, stage)
            with closing(sqlite3.connect(world.path)) as db, db:
                db.execute('UPDATE house_fires SET stage=? WHERE building=?', (stage, key))
            fire['stage'] = stage
            world._active_fires = None
        if changed or age >= COLLAPSE:
            world.revision += 1
            world.clear_impacts(p['id'] for p in changed)
            world.release_invalid_seats(now)
            for p in changed:
                world.house_actions.pop(p['id'], None)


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
        row = world.village.structure.rows[key]
        (x, y, z), (w, _, d) = row['bounds']
        fronts = sorted(fire['fronts'], key=lambda p: math.dist(p, fire['point']))
        for i, (px, _, pz) in enumerate(fronts[:stage]):
            yield area(key, px, y+1., pz, 1.2 + stage*.36, False)
        if stage >= 2:
            reach = min(w, d)*(.23+.10*stage)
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
    world.revision += 1
    return True
