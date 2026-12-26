"""Small walking graphs for the two authored residential interiors.

Like the furnishings, the corridors are local to each kit. The layouts do
not vary per instance. Transform the measured paths once instead of running
a grid search for each resident during a simulation tick. Runtime movement
still checks for closed doors, people, blocked paths and altered geometry.
"""


def nearby_doors(building, position):
    """Closed leaves a resident can reach from this side of the doorway."""
    x,y,z=position
    door=building['door']
    b,s=door['bounds']
    if (not door['open'] and abs(y-door['floor'])<.4 and
            abs(x-b[0]-.5*s[0])<=1.1 and abs(z-door['z'])<=door['width']*.5):
        yield building['id']
    for key,leaf in building.get('roomDoors',{}).items():
        if leaf['open']:continue
        b,s=leaf['bounds']
        if abs(y-b[1])>.4:continue
        axis=0 if s[0]<s[2] else 2
        across=2-axis
        if (abs(position[axis]-b[axis]-.5*s[axis])<=1. and
                b[across]+.12<=position[across]<=b[across]+s[across]-.12):
            yield key


def house_routes(village, building):
    """Map each usable furniture ID to a reversible approach from outside.

    The caller follows each segment using walk_height at walking speed, so
    the staircase needs only its two endpoints. Shared prefixes also allow
    a room change without returning to the street. Treat plans as read-only.
    """
    fit=building.get('fit',{})
    profile=fit.get('nativeWalk')
    kit=building.get('modelKey')
    if (not profile or not fit.get('nativeAccess') or kit not in ('house-a','house-b')
            or not building['door'].get('usable',True)):
        return {}
    cache=getattr(village,'_house_routes',None)
    if cache is None:cache=village._house_routes={}
    key=building['id']
    if key in cache:return cache[key]

    b,s=building['bounds']
    door=building['door']
    cx,cz=b[0]+s[0]*.5,b[2]+s[2]*.5
    side=door['side']
    def point(x,z,up=False):
        y=b[1]+profile['upper' if up else 'base']
        return [cx+side*x,y,cz+side*z]

    outside=door['front']+side*1.1
    entry=[[outside,village.walk_height(outside,door['z'],door['floor']),door['z']]]
    # Do not use waypoints for a different floor plan. A central
    # entrance, for example, would be behind a bookcase in the first kit.
    entry_z=2.2 if kit=='house-a' else -1.735
    if abs((door['z']-cz)*side-entry_z)>.1:return {}
    stairs=profile.get('steps',())
    two_storeys=len(stairs)>1 and profile['axis']!=0
    if kit=='house-a':
        foyer=entry+[point(3.,2.2)]
        lounge=foyer+[point(1.45,2.1),point(1.45,.05)]
        kitchen=lounge+[point(.40,-.45),point(-2.23,-.45)]
        # The chair next to the counter has no standing approach from
        # this doorway. Serve from the short side if the other seat is busy.
        paths={
            535:lounge+[point(2.82,-.02)],
            530:kitchen+[point(-2.71,-.80)],
            531:kitchen+[point(-2.38,-1.28)],
            533:kitchen+[point(-2.16,-1.32),point(-1.62,-1.405)],
        }
        if two_storeys:
            z=-(stairs[0][0]+stairs[0][2])*.5
            top=foyer+[point(2.85,z),point(-1.08,z,True)]
            paths[539]=top+[point(-1.08,1.96,True),point(-2.82,1.96,True)]
            paths[541]=top+[point(-.65,1.62,True),point(-.65,-.65,True),point(-2.48,-.65,True)]
    else:
        # The near entrance to the sitting room is narrower than a walker
        # beside the dresser. Go around the stairwell through the kitchen.
        foyer=entry+[point(2.40,-1.735),point(1.85,-1.44),point(-1.78,-1.44)]
        kitchen=foyer+[point(-1.78,-1.18),point(-2.62,-1.18),point(-2.62,-.09)]
        paths={
            528:kitchen+[point(-2.65,1.30)],
            529:kitchen+[point(.92,-.09)],
        }
        if two_storeys:
            z=-(stairs[0][0]+stairs[0][2])*.5
            top=foyer+[point(-1.78,z),point(1.80,z,True)]
            landing=top+[point(1.80,-1.72,True),point(-.31,-1.72,True)]
            paths[535]=landing+[point(-.31,1.55,True),point(-2.52,1.55,True)]
            paths[537]=landing+[point(-.31,-1.04,True),point(-2.57,-1.04,True)]
            paths[545]=top+[point(1.83,.56,True),point(2.41,.56,True)]

    cache[key]={p['id']:paths[p['index']] for p in village.structure.by_building[key]
                if p.get('theme')=='home' and p['index'] in paths}
    return cache[key]
