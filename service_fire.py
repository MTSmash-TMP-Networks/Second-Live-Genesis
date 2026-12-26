"""Structural fires on the hospital and the two independent garage plots."""
import heapq
import math

from service_damage import SERVICE_GROUPS, part_group


def _bounds(parts):
    low = [min(p['bounds'][0][i] for p in parts) for i in range(3)]
    low[1] = min(0., low[1])
    high = [max(p['bounds'][0][i]+p['bounds'][1][i] for p in parts) for i in range(3)]
    return [low, [high[i]-low[i] for i in range(3)]]


def register(world, sites):
    groups = {key: [] for key in SERVICE_GROUPS}
    for _, part in world.service_damage.parts():
        groups[part['building']].append(part)
    for key, group in groups.items():
        # A shell cell made entirely of drive paving is roadway, not a facade.
        parts = [p for p in group if not p.get('pieces') or
                 not all(piece.get('vehicleSurface') for piece in p['pieces'])]
        if not parts:
            continue
        # The six-storey model has over 20,000 cells. Sample representative
        # wall sections at load time; keep all real cells for direct hits.
        samples = {}
        for p in parts:
            if p.get('repairSurface') or p.get('doorLeaf'):
                continue
            if p.get('damageCell'):
                b, s = p['bounds']
                if s[1] < .35:
                    continue
                cell = tuple(math.floor((x+w/2)/3.) for x,w in zip(b,s))
            else:
                cell = p['id']
            samples.setdefault(cell,p)
        sites[key] = dict(bounds=_bounds(parts), parts=parts, kind='service',
                          samples=list(samples.values()), plot=_bounds(group))


def spread(world, key, fire, stage, now):
    from free_world import distance_to_box

    site = world.fire_sites[key]
    service = world.medical if key == 'hospital' else world.traffic.service
    source = fire['point']
    radius = math.hypot(*site['bounds'][1]) * stage / 5
    # Damage a bounded set at the advancing edge. Small stations use their
    # actual posts, pumps and panels. No per-frame work or per-cell SQL.
    hot = ((distance_to_box(source,*p['bounds']),p) for p in site['samples'] if p['hp'])
    front = heapq.nsmallest(12, ((r,p) for r,p in hot if r <= radius), key=lambda x:-x[0])
    damage = world.service_damage
    touched = []
    for distance,part in front:
        amount = round((12+stage*5)*(1.-.55*distance/radius))
        # A late save should still leave a standing structure. A direct
        # impact can destroy any cell, heat alone first chars load-bearing
        # surfaces. Furniture and fittings can burn away before collapse.
        if not (part.get('asset') or part.get('furniture') or part['id'].startswith('fuel:pump-')):
            amount = min(amount,part['hp']-5)
        if amount > 0 and damage.hit_part(service,part,amount,now,persist=False,clear_marks=False):
            touched.append(part)
    if touched:
        damage.save(service,touched)
        broken = [p for p in touched if not p['hp']]
        if broken:
            world.clear_impacts(p['id'] for p in broken)
            if service is world.medical:
                world.prune_hospital_collision_index(broken)


def collapse(world, key, now):
    # The durable building_ruins row suppresses the entire service in one
    # operation. Preserve individual damage for a compact transport delta.
    if key == 'hospital':
        world.medical.evacuate_ruins(now)
    world.clear_impacts(mark['target'] for mark in world._impact_marks
                        if mark['kind']=='service' and part_group({'id':mark['target']})==key)


def rebuild(world, key, now):
    site = world.building_ruins[key]
    damage = world.service_damage
    # Keep the entire footprint clear, including the hospital's paving.
    # A wreck already waiting on the workshop lift may stay in its bay
    # only if it does not intersect any of the restored parts.
    if key == 'workshop' and any(c.get('serviceState')=='repairing' for c in world.traffic.cars.values()):
        footprint = [dict(p,hp=0) for p in site['parts']]
    else:
        footprint = [dict(bounds=site['plot'],hp=0)]
    if not damage.clear_for_repair(footprint):
        return False
    service = world.medical if key == 'hospital' else world.traffic.service
    changed = [p for p in site['parts'] if p['hp']<100]
    if changed:
        missing_cells = key == 'hospital' and any(not p['hp'] for p in changed)
        damage.restore_parts(service,changed)
        if missing_cells:
            world.restore_hospital_layout()
    return True
