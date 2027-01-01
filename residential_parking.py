"""Marked parking on the village verges and beside completed front gardens."""
import math


def _bay(key, x, y, z, yaw, *, house=None, slot=None, length=6.):
    width, height = 3., .085
    w, d = (length, width) if abs(math.sin(yaw)) > .5 else (width, length)
    row = dict(id='parking:'+key, kind='home' if house else 'work', house=house,
               position=[x, y, z], yaw=yaw, size=[width, height, length],
               bounds=[[x-w/2, y, z-d/2], [w, height, d]])
    if slot is not None:
        row['commuterSlot'] = slot
    return row


def growth_bay(key):
    """Reserve this footprint while clearing the lot, before handing it over."""
    from town_growth import LOTS
    front, z, lane, *_ = LOTS[key]
    side = 1 if front < lane else -1
    curb = lane-side*2.6
    # The front garden extends five metres either side of its centre.
    # Enter the short final lot past its garden to keep the junction clear.
    center = z-6.5 if z-8. >= 8.6 else z+6.5
    return _bay(key, (front+curb)/2, 0., center, side*math.pi/2,
                house=key, length=abs(curb-front))


def residential_bays(world):
    """Rebuild at world setup and construction handover, never per traffic tick."""
    from house_routines import HOUSEHOLDS
    city = world.city_life
    rows = []
    for slot, side, _, home_z, work_z in city.SPECS:
        home, work, _ = HOUSEHOLDS[slot]
        # If a blocked driveway prevents creation of a commute, keep the
        # marked space at its default location. Never infer it from a car.
        surveyed = city.parking.get(slot, {})
        x = -65+side*7.5
        yaw = math.pi if side < 0 else 0.
        for kind, key, z in (('home', home, home_z[0]), ('work', work, work_z[0])):
            px, _, pz = surveyed.get(kind, (x, 0., z))
            rows.append(_bay(key, px, world.terrain.height(px, pz), pz, yaw,
                             house=home if kind == 'home' else None, slot=slot))
    # The two southern homes are within walking distance of work. Their
    # bays sit on the same verge, just north of the two short access paths.
    for key, x, yaw in (('building-0-2', -72.5, math.pi), ('building-1-2', -57.5, 0.)):
        rows.append(_bay(key, x, world.terrain.height(x, -16.), -16., yaw, house=key))
    # Fixed curbside spaces for arriving hotel guests, including the opposite
    # carriageway. The towing service uses the same footprints as the renderer.
    for key, bay in city.harbor_parking.items():
        x,_,z=bay['p']
        hotel=key in city.visitors
        row=_bay(('hotel-' if hotel else 'harbor-')+key,x,world.terrain.height(x,z),z,bay['yaw'])
        row['kind']='hotel' if hotel else 'shop'
        rows.append(row)
    # Actual villa parking, protected from automatic towing even when the
    # owner leaves the car overnight. Never add spaces to the cropped GLB.
    for house in world.village.structure.rows.values():
        if not house.get('fit',{}).get('garageAdaptation'):continue
        b,d=house['bounds'];cx=b[0]+d[0]/2;cz=b[2]+d[2]/2
        for i,lx in enumerate((-2.044,2.039)):
            x,z=cx+18.19,cz+lx
            row=_bay('villa-garage-'+str(i),x,world.terrain.height(x,z),z,math.pi/2,
                     house=house['id'],length=5.56)
            row['kind']='garage';rows.append(row)
    for key, project in world.growth.projects.items():
        if project['phase'] in ('garden', 'done'):
            rows.append(growth_bay(key))
    return rows
