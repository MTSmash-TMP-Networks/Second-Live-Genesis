"""Fire station parcel, walkable interior and two drive-through exits to the road."""
import math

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


# Keep the original nine sites first to preserve existing layouts. The
# additional metre-spaced sites on both verges are only searched at startup.
LEGACY_SITES = (132, 108, 118, 96, 137, 78, 86, 124, 102)
WEST_SITES = LEGACY_SITES + tuple(z for z in range(73, 140) if z not in LEGACY_SITES)
EAST_SITES = (138, 139, 137) + tuple(z for z in range(73, 137))
CANDIDATES = tuple((z, -1) for z in WEST_SITES) + tuple((z, 1) for z in EAST_SITES)


def station_at(z, side=-1):
    """Same original layout, rotated 180 degrees on the opposite verge."""
    f = -side
    x = -20.5*f
    return {'origin': [x, 0., z], 'side': side, 'yaw': f*math.pi/2,
            'bounds': [[x-6. if f>0 else x-16.7, 0., z-10.5], [22.7, 5.6, 21.]],
            'building': [[x-5.5, 0., z-9.8], [11., 5.44, 19.6]],
            'entrance': [-15.*f, .06, z-6.*f],
            'parking': [{'position': [-9.*f, .085, z+offset*f], 'yaw': -f*math.pi/2}
                        for offset in (6., 0.)],
            'parts': floor_plan()}


def load_reservation(db):
    db.execute('CREATE TABLE IF NOT EXISTS fire_station_site(id INTEGER PRIMARY KEY CHECK(id=1), z REAL NOT NULL, side INTEGER NOT NULL)')
    row = db.execute('SELECT z,side FROM fire_station_site WHERE id=1').fetchone()
    return station_at(*row) if row and tuple(row) in CANDIDATES else None


def save_reservation(db, station):
    if station:
        db.execute('INSERT OR REPLACE INTO fire_station_site VALUES(1,?,?)',
                   (station['origin'][2], station['side']))


def reserved_boxes(world, occupied):
    from residential_expansion import path_segments
    from town_growth import reserved_lots
    boxes = list(occupied)
    for row in world.village.rows.values():
        boxes.append(row['bounds'])
        boxes.extend(row.get('estateClearance', ()))
        if row.get('visualBounds'):boxes.append(row['visualBounds'])
        boxes.extend(box for path in row.get('estatePaths', ()) for box in path_segments(path))
    boxes.extend(r['bounds'] for r in world.street_furniture.values())
    boxes.extend(r['bounds'] for r in world.terrain.doc.get('frontier', {}).get('sites', {}).values())
    boxes.extend(p['bounds'] for p in getattr(world, 'frontier_parts', ()))
    boxes.extend(reserved_lots(getattr(world, 'native_buildings', {}).get('village', {})))
    for r in (getattr(world, 'police_station', None), getattr(world.village, 'construction', None)):
        if r:boxes.append(r['bounds'])
    return boxes


def site_free(world, station, boxes):
    base, size = station['bounds']
    z=station['origin'][2]
    side=station['side']
    # Protect the parcel and the short driveway/footway across the verge.
    # Do not reserve the public carriageway itself.
    verge = [[-3.8 if side<0 else 3.25,0.,z-9.], [.55,4.,18.]]
    for a,s in (station['bounds'],verge):
        # Planar reservation includes raised architecture and all saved builds.
        if any(a[0]<b[0]+t[0] and a[0]+s[0]>b[0] and a[2]<b[2]+t[2] and a[2]+s[2]>b[2]
               for b,t in boxes):return False
    # Candidate frontage must not cross another road, e.g. the military
    # base entrance. The hotel road itself is outside the parcel.
    for road in world.terrain.doc.get('roads',()):
        margin=road['width']/2+.1
        for a,b in zip(road['points'],road['points'][1:]):
            dx,dz=b[0]-a[0],b[1]-a[1]
            length=math.hypot(dx,dz)
            if length<1e-8:continue
            u,v=dx/length,dz/length
            hx,hz=size[0]/2,size[2]/2
            x=base[0]+hx-(a[0]+b[0])/2
            t=base[2]+hz-(a[1]+b[1])/2
            # Exact oriented road rectangle, not a square cap that would
            # falsely reserve the opposite side of a T-junction.
            half=length/2+.01
            if (abs(x)<hx+half*abs(u)+margin*abs(v)
                    and abs(t)<hz+half*abs(v)+margin*abs(u)
                    and abs(x*u+t*v)<half+hx*abs(u)+hz*abs(v)
                    and abs(t*u-x*v)<margin+hx*abs(v)+hz*abs(u)):
                return False
    terrain=world.terrain
    xs=range(-28,-1,2) if side<0 else range(2,29,2)
    if any(abs(terrain.height(x,t))>.01 or terrain.water(x,t)>0
           for x in xs for t in range(int(z)-12,int(z)+13,2)):return False
    return not any(base[0]-.5<n['position'][0]<base[0]+size[0]+.5 and abs(n['position'][2]-z)<11.
                   for n in world.village.npcs)


def choose_fire_station(world, occupied, preferred=None, *, only_preferred=False):
    boxes=reserved_boxes(world,occupied)
    if preferred and site_free(world,preferred,boxes):return preferred
    if only_preferred:return None
    for z,side in CANDIDATES:
        station=station_at(z,side)
        if site_free(world,station,boxes):return station
    return None


def fire_solids(station):
    if not station:
        return
    x, _, z = station['origin']
    f=-station.get('side',-1)
    for i, (name, u, y, v, w, h, d) in enumerate(station['parts']):
        yield {'id': f'firehouse:{name}:{i}', 'kind': 'fire-station', 'hp': 100,
               'bounds': [[x+f*v-d/2, y, z-f*u-w/2], [d, h, w]],
               **({'vehicleSurface': True} if name == 'apron' else {})}
