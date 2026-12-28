"""Resting masonry. Recreate it from durable ruins, not a second save file."""

def _lots(world):
    damage = world.world_damage
    for key in sorted(damage.removed & damage.shells):
        yield key, damage.groups[key]['bounds']
    for key, site in world.building_ruins.items():
        yield key, site['bounds']
    for key, row in world.village.structure.rows.items():
        if row.get('damage', {}).get('-1') == 4:
            yield key, row['bounds']


def static_slots(world):
    """The service mask switches six pre-indexed solids on with the ruins.

    A fire in the hospital must not rebuild or retransmit the native grid.
    The client masks these slots in the opposite direction to the walls.
    """
    services = ((k,site['bounds']) for k,site in world.fire_sites.items() if site['kind']=='service')
    return [p for p in settled(world) if 'rubbleFor' not in p] + _piles(world, services)


def settled(world):
    """Two solid piles at opposite corners leave the centre accessible.

    Cache by the same revision as the static spatial index. The original
    structure remains the repair target. Its replacement clears the piles.
    """
    if not hasattr(world, 'world_damage'):
        return []
    if getattr(world, '_rubble_revision', None) == world.revision:
        return world._rubble
    world._rubble = _piles(world, _lots(world))
    world._rubble_revision = world.revision
    return world._rubble


def _piles(world, lots):
    rows = []
    for key, ((x, y, z), (w, h, d)) in lots:
        if min(w,d)<2.4 or h<1.6:
            continue
        # The lookout's observation platform is wider than its foundation.
        if key.startswith('harbor:') and h>70:
            x += (w-7)*.5
            z += (d-7)*.5
            w = d = 7.
        width, depth = min(3.,w*.28), min(1.7,d*.22)
        for i,side in enumerate((-1,1)):
            a = x+w*(.5+side*.29)
            b = z+d*(.5+side*.32)
            door = world.village.structure.rows.get(key, {}).get('door', {})
            if ('front' in door and (a-x-w/2)*door['side']>0 and
                    abs(b-door['z'])<depth/2+1.1):
                # Native homes can have an offset door near either corner.
                # Preserve the builder's approach and exit from the plot.
                b = z+d*(.18 if door['z']>z+d*.5 else .82)
            ground = world.terrain.height(a,b)
            peak = min(1.04,.55+h*.036) * (1.-.12*i)
            bounds = [[round(a-width/2,4),round(ground,4),round(b-depth/2,4)],
                      [round(width,4),round(peak,4),round(depth,4)]]
            rows.append(dict(id=f'rubble:{key}:{i}',kind='rubble',bounds=bounds,hp=100))
            if world.fire_sites.get(key, {}).get('kind') == 'service':
                rows[-1]['rubbleFor'] = key
    return rows
