"""Coastal landforms. Coordinates are shared with the browser in the terrain packet."""
from copy import deepcopy
import json
from pathlib import Path

ENGINE = Path(__file__).resolve().parent / 'web' / 'engine'
COAST = json.loads((ENGINE / 'frontier_layout.json').read_text('utf8'))
SITES = json.loads((ENGINE / 'frontier_sites.json').read_text('utf8'))


def power_reserved(bounds):
    """Pad plus the short graded north bank and the public access lane."""
    (x, _, z), (w, _, d) = bounds
    return ((x < -28 and x+w > -144 and z < 230 and z+d > 120) or
            (x < -72 and x+w > -84 and z < 244 and z+d > 229))


def power_site():
    # One profile for the scene index, local prediction and aircraft.
    # Close to the ground follow the measured taper. Upper levels use
    # broader rings to avoid dozens of redundant collision polygons.
    tower = [[0,34,.8,34,40],[.8,34,7.3,32.8,40],[7.3,32.8,8.1,32.8,40]]
    for bottom, top, radius in ((8.1,12,32),(12,17,30.4),(17,23,28.5),(23,30,26.6),
                                (30,37,24.7),(37,45,23),(45,55,21.25),(55,68,20),
                                (68,75,19.55),(75,84,20),(84,88.3,21.25),(88.3,90.185,21.5)):
        tower.append([bottom,radius,top,radius,24])
    dome = [[0,11.5,14.5,11.5,32]]
    for bottom, top, radius in ((14.5,18,11.3),(18,21,10.4),(21,23,8.7),
                                (23,24.5,6.8),(24.5,25.5,4.7),(25.5,26,2.4)):
        dome.append([bottom,radius,top,radius,24])
    # Local +Z faces the existing northern junction of the harbour road.
    return dict(bounds=[[-144,0,126],[116,90.185,104]], approach=[[-84,0,229],[12,6,15]],
                parts=[['cooling-tower',-106,0,162,68,90.185,68],
                       ['factory-hall',-48,0,154,25.3,12.4,40.7],
                       ['substation',-48,0,195,31,14.53,21],
                       ['dome',-112,0,211,23,26,23],
                       ['office',-89,0,206,14,7,9]],
                roundProfiles={'cooling-tower':tower,'dome':dome})


def interpolate(points, value, column=1):
    for a, b in zip(points, points[1:]):
        if value <= b[0]:
            return a[column] + (b[column]-a[column])*max(0., value-a[0])/(b[0]-a[0])
    return points[-1][column]


def wet_area(x, z):
    # The original lakes, excavation and old craters keep their own water rules.
    if x >= 131 and x >= interpolate(COAST['shore'], z)-2:
        return True
    if -103 < z < -40 and -150 <= x <= 155:
        r = COAST['river']
        return abs(z-interpolate(r, x)) < interpolate(r, x, 2)+2
    return False


def site_at(sites, x, z, margin=0):
    for site in sites.values():
        b, s = site['bounds']
        if b[0]-margin <= x <= b[0]+s[0]+margin and b[2]-margin <= z <= b[2]+s[2]+margin:
            return True
    return False


def solids(frontier):
    from harbor_fracture import round_part
    for key, site in [*frontier['sites'].items(), ('bridge', frontier['bridge'])]:
        for i, (name, x, y, z, w, h, d) in enumerate(site['parts']):
            part = {'id': f'{key}:{name}:{i}', 'kind': key, 'hp': 100,
                    'bounds': [[x-w/2, y, z-d/2], [w, h, d]]}
            # Old saved maps do not yet carry roundProfiles. Resolve the
            # catalogue by name without changing placement or persistent IDs.
            profiles = site.get('roundProfiles', SITES.get(key,{}).get('roundProfiles',{}))
            if name in profiles:
                part = round_part(part,dict(x=x,z=z,roundBands=profiles[name]))
            yield part


def shape(x, z, height, river, width, shore):
    # Dimensions in metres, independent of the resolution of the saved grid.
    coast = x-shore
    if coast > -12:
        fade = min(1., (coast+12)/5.)
        beach = .12-min(5.12, coast*(.43 if coast > 0 else .096))
        height += (beach-height)*fade
    offset = abs(z-river)-width
    if offset < 5 and coast < 10:
        bank = .12+min(.42, offset*.17) if offset >= 0 else max(-2.2, .12+offset*.55)
        blend = max(0., min(1., (5-offset)/3))
        if coast > -4:
            bank = min(height, bank)
        height += (bank-height)*blend
    # Carry the flat roadway across the incision. Rail ends and ramps share
    # the same heights on the collision grid and the graded road mesh.
    if abs(x) <= 6 and abs(z+90) <= 16:
        height = .4*min(1., (16-abs(z+90))/8)
    return height


def base_access(doc, blocks):
    """Align the gate, sign, reservation and road once per saved parcel."""
    sites = doc['frontier']['sites']
    if 'base' not in sites or 'approach' in sites['base']:
        return False
    site = sites['base'] = deepcopy(SITES['base'])
    # Earlier saves allowed player builds in the approach. Prefer the
    # original alignment. The second runs south of it on the same flat pad.
    def blocked(z):
        return any(b[0] < 34 and b[0]+s[0] > 0 and b[1] < 5.5 and
                   b[2] < z+5 and b[2]+s[2] > z-4.5 for b, s in blocks)

    gate = 131.5 if blocked(122) and not blocked(131.5) else 122
    site['approach'] = [[0, 0, gate-4.5], [34, 5.5, 9.5]]
    if gate != 122:
        for part in site['parts']:
            name, x, _, z, w, _, d = part
            if name in ('gate', 'gate-top', 'direction', 'sign-post'):
                part[3] += gate-122
            elif name == 'fence' and x < 35 and w < d:
                low, high = (107.2, gate-4.4) if z < 122 else (gate+4.4, 142.8)
                part[3], part[6] = (low+high)/2, high-low
        for road in doc.get('roads', []):
            if road['id'] == 'base-link':
                road['points'] = [[x, gate] for x, _ in road['points']]
        doc['roadJunctions'] = [[0, gate] if p == [0, 122] else p for p in doc.get('roadJunctions', [])]
    return True


def ensure_frontier(doc, blocks):
    if 'frontier' in doc:
        return base_access(doc, blocks)
    # Never evict a saved building. Keep terrain pads under legacy builds and
    # leave a conflicting parcel unallocated, including its parking spaces.
    sites = {}
    keep = set()
    h, step = doc['half'], doc['step']
    n = 2*h//step+1
    for b, s in blocks:
        for i in range(max(0, int((b[0]+h)//step)), min(n, int((b[0]+s[0]+h)//step)+2)):
            for j in range(max(0, int((b[2]+h)//step)), min(n, int((b[2]+s[2]+h)//step)+2)):
                keep.add(j*n+i)
    for name, site in SITES.items():
        a, t = site['bounds']
        if not any(all(b[k] < a[k]+t[k] and b[k]+s[k] > a[k] for k in (0, 2)) for b, s in blocks):
            sites[name] = site
    doc['frontier'] = dict(COAST, sites=sites)
    base_access(doc, blocks)
    river, coast = COAST['river'], COAST['shore']
    shores = [interpolate(coast, j*step-h) for j in range(n)]
    for i in range(n):
        x = i*step-h
        center, width = interpolate(river, x), interpolate(river, x, 2)
        for j, shore in enumerate(shores):
            z, k = j*step-h, j*n+i
            if k in keep or (x < shore-12 and abs(z-center) > width+6 and not (abs(x) <= 6 and abs(z+90) <= 16)):
                continue
            doc['heights'][k] = round(100*shape(x, z, doc['heights'][k]/100., center, width, shore))
    return True


def harbor_solids(layout):
    from harbor_fracture import tower_solids
    from round_hit import CATALOG,configure
    def pieces(row, prefix):
        for j,(dx,y,dz,w,h,d) in enumerate(row['parts']):
            yield dict(id=prefix if not j else f'{prefix}:{j}',kind='harbor',hp=100,
                       bounds=[[row['x']+dx,y,row['z']+dz],[w,h,d]])
    for i,b in enumerate(layout['buildings']):
        if b.get('parts'):
            yield from pieces(b,f'harbor:{i}')
            continue
        w,d=b['w'],b['d']
        row=dict(id=f'harbor:{i}',kind='harbor',hp=100,
                 bounds=[[b['x']-w/2,0,b['z']-d/2],[w,b['h'],d]])
        if b.get('roundBands'):
            row.update(roundTower=True,pieces=tower_solids(b))
            row['bounds']=[[b['x']-3.85,0,b['z']-3.85],[7.7,b['h'],7.7]]
        yield row
    for i,item in enumerate(layout.get('furniture',[])):
        for part in pieces(item,f'harbor-street:{i}'):
            profile=CATALOG['harbor'].get(item.get('kind'))
            if profile:configure(part,item['x'],0.019,item['z'],profile)
            yield part
    for i,t in enumerate(layout.get('trees',[])):
        yield dict(id=f'harbor-tree:{i}',kind='harbor',hp=100,
                   bounds=[[t['x']-.18,0,t['z']-.18],[.36,2.4,.36]])
    # Keep the plaza walkable below the overhanging observation deck.
    for i,b in enumerate(layout['buildings']):
        if b.get('style') == 'tower':
            row=dict(id=f'harbor-deck:{i}',kind='harbor',hp=100,
                     bounds=[[b['x']-8.75,41,b['z']-8.75],[17.5,14.8,17.5]])
            if b.get('roundBands'):row.update(roundTower=True,pieces=tower_solids(b,deck=True))
            yield row
