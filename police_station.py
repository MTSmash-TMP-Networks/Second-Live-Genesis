"""One municipal station on the west side of the hotel road."""
import math

from village import overlap

# The two cells are mirrors across the reception desk. The strip between
# them and the desk must remain clear for escorts and ordinary visitors.
CELL_SIDES = (-1, 1)
GATE_CENTER = 6.5
GATE_TRAVEL = 1.44


def cell_route(station, index):
    """Clear foot route via the automatic doors, around the counter, into custody."""
    x,_,z = station['origin']
    aisle = z - CELL_SIDES[index] * GATE_CENTER
    return [[x+6.5,.06,z], [x+2.8,.06,z], [x+2.8,.06,aisle], [x-2.,.06,aisle]]


def cell_occupied(world, index, ignore_actor=None):
    """Include the threshold. A bystander must never be locked in with a suspect."""
    x,_,z = world.police_station['origin']
    center = z - CELL_SIDES[index] * 7.07
    for actor in (*world.players.values(), *world.village.npcs):
        if actor is ignore_actor or actor['hp']<=0:continue
        px,py,pz = actor['position']
        if x-4.76<px<x+.5 and py<3.55 and abs(pz-center)<1.70:
            return True
    return False


def set_cell_locked(world, index, locked):
    """Replace only the sliding panel, preserving previous immutable packets."""
    bit = 1 << index
    if bool(world.cell_locks & bit) == locked:return True
    if not world.police_station or 'police' in world.building_ruins:return False
    if locked:
        # A player might have walked into the sliding panel's path while
        # the escort was crossing reception.
        x,_,z = world.police_station['origin']
        center = z - CELL_SIDES[index] * 7.2
        if any(a['hp']>0 and abs(a['position'][0]-x)<.35 and a['position'][1]<2.55
               and abs(a['position'][2]-center)<1.65
               for a in (*world.players.values(), *world.village.npcs)):
            return False
    i = world.police_station['cells'][index]
    world.police_parts[i] = station_part(world.police_station,i,locked)
    world.cell_locks ^= bit
    world.revision += 1
    return True


# Coordinates in the station's frame: right, bottom, outward, width, height,
# depth. Rendering and the authoritative scene index share these exact spans.
def floor_plan():
    parts=[
        ['apron',0.,0.,5.6,20.,.06,21.2],
        ['roof',0.,3.55,0.,18.5,.4,10.5],
        ['canopy',0.,3.12,6.,7.,.3,2.1],
        ['rear',0.,.06,-4.88,18.,3.49,.24],
        ['lintel',0.,2.8,4.9,18.,.75,.2],
        ['counter',0.,.06,.75,4.35,1.05,.85],
        ['office',0.,.06,-2.1,4.35,3.49,.15],
        ['bench',-5.8,.06,3.75,3.3,.91,.7],
        ['lockers',-3.13,.06,-4.42,3.8,2.05,.64],
        ['files',3.13,.06,-4.42,3.8,1.98,.64],
    ]
    for side in CELL_SIDES:
        parts.extend([
            ['wall',side*8.88,.06,0.,.24,3.49,9.76],
            ['wing',side*8.3,.06,4.9,1.4,2.74,.2],
            ['glass',side*4.4,.06,4.9,6.4,2.74,.1],
            ['partition',side*3.65,.06,-1.01,.12,3.49,2.38],
            ['desk',side*2.7,.06,-.85,1.67,.76,.76],
            ['chair',side*2.7,.06,-1.61,.71,1.15,.68],
            ['cellWall',side*5.36,.06,-2.29,.16,3.49,4.94],
            ['cellBars',side*5.63,.06,.12,.38,2.49,.12],
            ['cellBars',side*7.97,.06,.12,1.58,2.49,.12],
            ['cellHeader',side*7.10,2.55,.12,3.32,1.,.2],
            ['cellGate',side*GATE_CENTER,.06,0.,1.36,2.49,.09],
            ['cellBunk',side*8.15,.06,-2.69,1.,.55,2.14],
            ['cellToilet',side*6.04,.06,-4.28,.6,.87,.9],
            ['cellBasin',side*6.95,.06,-4.49,.62,.94,.52],
            ['bollard',side*1.78,.06,7.,.16,.85,.16],
            ['planter',side*8.05,.06,6.11,1.56,.54,.88],
        ])
    return parts


def station_at(z):
    x=-20.
    parts=floor_plan()
    return {'origin':[x,0.,z], 'bounds':[[-30.,0.,z-10.],[26.2,5.,20.]],
            'building':[[-25.,0.,z-9.],[10.,3.95,18.]], 'entrance':[-15.,.06,z],
            'parking':[{'position':[-9.,.085,z+offset],'yaw':-math.pi/2} for offset in (-5.,5.)],
            'parts':parts,'cells':[i for i,p in enumerate(parts) if p[0]=='cellGate'],
            'gateTravel':GATE_TRAVEL}


def choose_police_station(world,occupied):
    # Test the whole parcel, including the route from the two bays to the
    # carriageway. Saved buildings and regrowing trees keep their positions.
    boxes=occupied+[r['bounds'] for r in world.village.rows.values()]
    boxes.extend(r['bounds'] for r in world.street_furniture.values())
    if world.village.construction:boxes.append(world.village.construction['bounds'])
    for z in (85.,98.,129.,78.,92.,104.,123.,134.):
        site=station_at(z)
        base,size=site['bounds']
        if any(overlap(base,size,b,s) for b,s in boxes):continue
        if any(abs(world.terrain.height(x,t))>.01 or world.terrain.water(x,t)>0
               for x in range(-30,-2,2) for t in range(int(z)-10,int(z)+11,2)):continue
        if any(-30.5<n['position'][0]<-3.3 and abs(n['position'][2]-z)<10.5 for n in world.village.npcs):continue
        return site
    return None


def station_part(station,i,locked=False):
    x,_,z=station['origin']
    name,u,y,v,w,h,d=station['parts'][i]
    if name=='cellGate' and not locked:u+=math.copysign(station['gateTravel'],u)
    return {'id':f'police:{name}:{i}','kind':'police-station','hp':100,
            'bounds':[[x+v-d/2,y,z-u-w/2],[d,h,w]],**({'vehicleSurface':True} if name=='apron' else {})}


def police_solids(station):
    if not station:return
    for i in range(len(station['parts'])):
        yield station_part(station,i)
