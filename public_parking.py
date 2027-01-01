"""Existing painted parking spaces in the Free World, excluding access lanes."""

import math


def _striped_bays(station, name, prefix, *, face_road=False):
    # The measured workshop and hospital can both move. Use the actual
    # painted stripes, never the entire forecourt or the repair lane.
    across, along = (2, 0) if face_road else (0, 2)
    lines = {}
    for part in station.get('parts', ()):
        if part['id'].startswith(prefix):
            p, s = part['bounds']
            lines[int(part['id'][len(prefix):])] = (p[across]+s[across]/2, p[along], p[along]+s[along])
    for i, (left, start, end) in sorted(lines.items()):
        if i+1 not in lines:
            continue
        right, lo, hi = lines[i+1]
        start, end = max(start, lo), min(end, hi)
        if right > left and end > start:
            p = station['origin'][:]
            p[across], p[along] = (left+right)/2, (start+end)/2
            yield dict(id=f'{name}-{i+1}', kind='public', yaw=math.pi/2 if face_road else 0.,
                       position=p, size=[right-left, .05, end-start])


def public_bays(world):
    """Use once at world setup. Only the striped part of each apron is legal."""
    service = getattr(world.traffic, 'service', None)
    workshop = getattr(service, 'station', None) or {}
    clinic = getattr(getattr(world, 'medical', None), 'station', None) or {}
    bays = list(_striped_bays(workshop, 'workshop', 'fuel:bay-line-', face_road=True))
    bays.extend(_striped_bays(clinic, 'hospital', 'hospital:parking-line-'))

    taxi = workshop.get('taxiParking')
    if taxi:
        # createTaxiParking insets the yellow stripes from the pad edges.
        # Its wider 'bounds' also include the driveway back to the road.
        width, height, length = taxi['size']
        x, _, z = taxi['position']
        bays.append(dict(id=taxi['id'], kind='public', yaw=taxi['yaw'],
                         position=[x, taxi['ground'], z],
                         size=[width-.8, height, length-1.1]))

    # Match the municipal apron paint in police_station.js and fire_station.js.
    # Both face east. The fire trucks spawn half a metre forward of centre.
    for station, prefix, width, length in (
            (world.police_station, 'police-station', 3.6, 6.),
            (world.fire_station, 'fire-engine', 4.3, 10.)):
        if not station:
            continue
        x, y, _ = station['origin']
        for i, slot in enumerate(station['parking'], 1):
            bays.append(dict(id=f'{prefix}-{i}', kind='public', yaw=slot['yaw'],
                             position=[x+11.*(-station.get('side',-1)), y, slot['position'][2]],
                             size=[width, .06, length]))
    return bays
