"""One municipal station on the west side of the hotel road."""
import math

from village import overlap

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
        ['lockers',-5.5,.06,-4.42,5.25,2.05,.64],
        ['files',5.5,.06,-4.42,5.25,1.98,.64],
    ]
    for side in (-1,1):
        parts.extend([
            ['wall',side*8.88,.06,0.,.24,3.49,9.76],
            ['wing',side*8.3,.06,4.9,1.4,2.74,.2],
            ['glass',side*4.4,.06,4.9,6.4,2.74,.1],
            ['partition',side*3.65,.06,-2.29,.12,3.49,4.94],
            ['screen',side*7.07,.06,.12,3.4,3.49,.12],
            ['desk',side*6.32,.06,-1.69,2.8,.76,1.04],
            ['chair',side*6.32,.06,-2.74,.71,1.15,.68],
            ['bollard',side*1.78,.06,7.,.16,.85,.16],
            ['planter',side*8.05,.06,6.11,1.56,.54,.88],
        ])
    return parts


def station_at(z):
    x=-20.
    return {'origin':[x,0.,z], 'bounds':[[-30.,0.,z-10.],[26.2,5.,20.]],
            'building':[[-25.,0.,z-9.],[10.,3.95,18.]], 'entrance':[-15.,.06,z],
            'parking':[{'position':[-9.,.085,z+offset],'yaw':-math.pi/2} for offset in (-5.,5.)],
            'parts':floor_plan()}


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


def police_solids(station):
    if not station:return
    x,_,z=station['origin']
    for i,(name,u,y,v,w,h,d) in enumerate(station['parts']):
        yield {'id':f'police:{name}:{i}','kind':'police-station','hp':100,
               'bounds':[[x+v-d/2,y,z-u-w/2],[d,h,w]],**({'vehicleSurface':True} if name=='apron' else {})}
