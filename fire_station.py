"""Fire station parcel, walkable interior and two drive-through exits to the road."""
import math

from village import overlap


# Local metres (right, bottom, outward, width, height, depth). The facade
# faces east. The two appliances face the same direction, ready to pull out.
def floor_plan():
    parts = [
        ['apron', 0., 0., 5.35, 21., .06, 22.7],
        ['roof', 0., 4.88, 0., 20., .56, 11.6],
        ['rear', 0., .06, -5.38, 19.6, 4.82, .24],
        ['canopy', 6., 3.04, 6.1, 7.24, .24, 1.65],
        ['lintel', 6., 2.85, 5.4, 7.6, 2.03, .2],
        ['glass', 3.5, .06, 5.4, 2.6, 2.79, .10],
        ['glass', 8.5, .06, 5.4, 2.6, 2.79, .10],
        ['partition', 2.2, .06, -3.1, .2, 4.82, 4.8],
        ['partition', 2.2, .06, 3.6, .2, 4.82, 3.8],
        ['transom', 2.2, 2.65, .5, .2, 2.23, 2.4],
        ['dispatch', 6., .06, .25, 3.2, 1.06, .85],
        ['chair', 6., .06, -.9, .68, 1.16, .64],
        ['bench', 9.1, .06, 2.35, .7, .91, 3.64],
        ['board', 5.98, 1.24, -5.16, 5.08, 1.94, .2],
        ['console', 6., .06, -4.87, 5.08, .93, .76],
        ['lockers', -3., .06, -4.86, 7.2, 2.2, .78],
        ['reels', -8.16, .06, -4.88, 2.16, 2.18, .74],
        ['rack', -9.14, .06, -.32, .8, 2.24, 4.8],
        ['pier', -3., .06, 5.34, 1.36, 4.11, .34],
        ['jamb', -8.98, .06, 5.34, 1.32, 4.11, .34],
        ['jamb', 2.20, .06, 5.34, .24, 4.11, .34],
    ]
    for side in (-1, 1):
        parts.append(['wall', side*9.68, .06, 0., .24, 4.82, 10.96])
    for u in (-6., 0.):
        parts.append(['bay', u, 4.17, 5.36, 6., .71, .28])
    return parts


def station_at(z):
    return {'origin': [-20.5, 0., z], 'bounds': [[-26.5, 0., z-10.5], [22.7, 5.6, 21.]],
            'building': [[-26., 0., z-9.8], [11., 5.44, 19.6]],
            'entrance': [-15., .06, z-6.],
            'parking': [{'position': [-9., .085, z+offset], 'yaw': -math.pi/2}
                        for offset in (6., 0.)],
            'parts': floor_plan()}


def choose_fire_station(world, occupied):
    # The west verge of the hotel road leaves the crossing and the hotel
    # entrance clear. Even destroyed or felled scenery can be restored.
    boxes = list(occupied)
    boxes.extend(r['bounds'] for r in world.village.rows.values())
    boxes.extend(r['bounds'] for r in world.street_furniture.values())
    for r in (world.police_station, world.village.construction):
        if r:
            boxes.append(r['bounds'])
    for z in (132., 108., 118., 96., 137., 78., 86., 124., 102.):
        station = station_at(z)
        base, size = station['bounds']
        if any(overlap(base, size, b, s) for b, s in boxes):
            continue
        if any(abs(world.terrain.height(x, t)) > .01 or world.terrain.water(x, t) > 0
               for x in range(-28, -1, 2) for t in range(int(z)-12, int(z)+13, 2)):
            continue
        if any(-27. < n['position'][0] < -3.3 and abs(n['position'][2]-z) < 11.
               for n in world.village.npcs):
            continue
        return station
    return None


def fire_solids(station):
    if not station:
        return
    x, _, z = station['origin']
    for i, (name, u, y, v, w, h, d) in enumerate(station['parts']):
        yield {'id': f'firehouse:{name}:{i}', 'kind': 'fire-station', 'hp': 100,
               'bounds': [[x+v-d/2, y, z-u-w/2], [d, h, w]],
               **({'vehicleSurface': True} if name == 'apron' else {})}
