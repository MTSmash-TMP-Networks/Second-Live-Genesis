"""Coastal landforms. Coordinates are shared with the browser in the terrain packet."""
import json
from pathlib import Path

ENGINE = Path(__file__).resolve().parent / 'web' / 'engine'
COAST = json.loads((ENGINE / 'frontier_layout.json').read_text('utf8'))
SITES = json.loads((ENGINE / 'frontier_sites.json').read_text('utf8'))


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
    for key, site in [*frontier['sites'].items(), ('bridge', frontier['bridge'])]:
        for i, (name, x, y, z, w, h, d) in enumerate(site['parts']):
            yield {'id': f'{key}:{name}:{i}', 'kind': key, 'hp': 100,
                   'bounds': [[x-w/2, y, z-d/2], [w, h, d]]}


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


def ensure_frontier(doc, blocks):
    if 'frontier' in doc:
        return False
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
