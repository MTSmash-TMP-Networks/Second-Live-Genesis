"""Fit one singles court to the existing sand without reshaping the shore."""
import math

from park_life import box, intersects


WIDTH, LENGTH = 5.6, 12.
NET_ID = 'beach-east:volley-net'


def court_parts(terrain, x, z):
    def part(key, kind, bounds, **extra):
        return dict(id=key, kind='park-part', theme='beach', type=kind, hp=100,
                    solid=True, bounds=bounds, **extra)
    bottom = terrain.height(x, z)+1.25
    yield part(NET_ID, 'volley-net', [[x-WIDTH/2, bottom, z-.04], [WIDTH, 1., .08]],
               width=WIDTH, length=LENGTH)
    for i, px in enumerate((x-WIDTH/2, x+WIDTH/2)):
        yield part('beach-east:volley-post-'+str(i), 'volley-post',
                   [[px-.07, terrain.height(px, z), z-.07], [.14, 2.55, .14]])


def dry_sand(terrain, x, z):
    # Include the full playable surface and reject holes in older saves.
    # Each player needs a traversable slope and the net needs level headroom.
    low, high = math.inf, -math.inf
    for i in range(13):
        px = x-WIDTH/2+i*WIDTH/12
        for j in range(25):
            pz = z-LENGTH/2+j*LENGTH/24
            y = terrain.height(px, pz)
            if y < .15 or terrain.water(px, pz):
                return False
            low, high = min(low, y), max(high, y)
    return high-low <= .5


def clear_approach(public, x, z, end, obstacles):
    # Follow the same two lanes and turns as BeachMatch, including the
    # stretch from the sea-side sideline to each player's starting spot.
    terrain = public.world.terrain

    def blocked(px, pz):
        step = box(px-.35, pz-.35, px+.35, pz+.35)
        return terrain.water(px, pz) or any(intersects(step, other) for other in obstacles)

    for start, offset in ((z-3.2, 1.14), (z+3.2, 2.09)):
        lane = public.shore(start)-offset
        count = max(1, math.ceil((lane-x)/.4))
        if any(blocked(x+(lane-x)*i/count, start) for i in range(count+1)):
            return False
        count = max(1, math.ceil((end-start)/.4))
        for i in range(1, count+1):
            pz = start+(end-start)*i/count
            if blocked(public.shore(pz)-offset, pz):
                return False
    return True


def install_court(public):
    from free_world import block_bounds
    row = public.sites.get('beach-east')
    if not row:
        return
    w = public.world
    installed = w.village.park_parts.get(NET_ID)
    if installed:
        b, s = installed['bounds']
        return dict(x=b[0]+s[0]/2, z=b[2]+s[2]/2, width=WIDTH, length=LENGTH)

    # Keep damaged player builds, regrowing trees and the kiosk's own
    # reservation clear even when their collision geometry is absent.
    occupied = [block_bounds(b) for b in w.blocks.values()]
    occupied.extend(r['bounds'] for r in w.village.rows.values() if r is not row)
    occupied.extend(r['bounds'] for r in w.street_furniture.values())
    occupied.extend(w.growth.reserved)
    occupied.extend(p['bounds'] for p in row['colliders'])
    end = row['bounds'][0][2]+row['bounds'][1][2]
    vicinity = box(126., 4., 142., end+.5)
    near = [a for a in occupied if intersects(a, vicinity)]
    for z in (30., 25.5, 11.):
        x = 130.
        area = box(x-WIDTH/2-.4, z-LENGTH/2-.4, x+WIDTH/2+.4, z+LENGTH/2+.4, 4.)
        if (w.park_life.reserved(*area) or w.traffic.build_blocked(*area)
                or any(intersects(area, other, .12) for other in near)):
            continue
        if not dry_sand(w.terrain, x, z) or not clear_approach(public, x, z, end, near):
            continue
        parts = list(court_parts(w.terrain, x, z))
        row['colliders'].extend(parts)
        row['paths'].append(area)
        w.village.park_parts.update((part['id'], part) for part in parts)
        return dict(x=x, z=z, width=WIDTH, length=LENGTH)
