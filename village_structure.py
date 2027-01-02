"""Village shell uses the same jittered Voronoi sites as the hotel walls.
The former grid IDs remain stable so stored damage and repairs survive upgrades.
These are convex game-surface prisms, not a structural-collapse simulation.
"""
import math
import json
from pathlib import Path
import sqlite3
from contextlib import closing
from functools import lru_cache
from wall_damage import site, REMOVED

XZ=(0,.085,.25,.375,.5,.625,.75,.915,1)
Y=(0,.025,.20,.375,.55,.725,.86,1)
NX=len(XZ)-1
NY=len(Y)-1
DOOR_INDEX=448
# Negative cell IDs never overlap authored parts. This marks the loss of
# non-cell geometry (stairs, partitions and the upper floor) in the same save.
BURNED_OUT=-1
BUILDING_LAYOUT=json.loads((Path(__file__).parent/'web/engine/building_layout.json').read_text('utf8'))

def load_native_buildings(asset_root):
    """Use only the build-generated physical profile of the installed GLBs.

    A missing/invalid profile never authorizes a different asset. The browser
    additionally checks the manifest identity before installing the model.
    """
    root=Path(asset_root)
    path=root/'native-buildings.json'
    if not path.is_file():return {}
    data=json.loads(path.read_text('utf8'))
    if data.get('format')!='second-live-native-buildings-v1':
        raise ValueError('Invalid native building profile format')
    result={'village':{},'service':{}}
    def finite(v):
        return type(v) in (int,float) and math.isfinite(v)
    def vector(v,limit=60):
        return isinstance(v,list) and len(v)==3 and all(finite(n) and abs(n)<=limit for n in v)
    def valid_box(box):
        return isinstance(box,list) and len(box)==2 and vector(box[0]) and vector(box[1]) and all(.001<=v<=60 for v in box[1])
    def contains_box(outer,inner,tolerance=.001):
        b,s=outer;p,d=inner
        return all(b[i]-tolerance<=p[i] and p[i]+d[i]<=b[i]+s[i]+tolerance for i in range(3))
    def minmax_box(lo,hi):
        return [lo,[hi[i]-lo[i] for i in range(3)]] if vector(lo) and vector(hi) else None
    prop_records={r['file']:r for r in json.loads((root/'world-models'/'manifest.json').read_text('utf8')).get('files',[])}
    for group,folder in (('village','world-models'),('service','service-models')):
        bank=data.get(group,{})
        manifest=json.loads((root/folder/'manifest.json').read_text('utf8'))
        records={r['file']:r for r in manifest.get('files',[])}
        for key in BUILDING_LAYOUT[group]:
            if key not in bank:continue
            spec=bank[key];record=records.get(key+'-png.glb')
            if not isinstance(spec,dict) or not record or record.get('sha256')!=spec.get('nativeHash'):
                raise ValueError('Native building profile identity mismatch: '+key)
            size=spec.get('size',[])
            if len(size)!=3 or not all(finite(v) and .05<v<=60 for v in size):
                raise ValueError('Invalid native building dimensions: '+key)
            scale=spec.get('nativeScale')
            if not finite(scale) or not 0<scale<=20 or spec.get('nativeOnly') is not True:
                raise ValueError('Invalid native building scale: '+key)
            if group=='village':
                d=spec.get('entrance',{})
                if not all(finite(d.get(k)) for k in ('x','z','width','height','floor')) or not 0<=d['width']<=size[2] or not 0<=d['height']<=size[1]+.05:
                    raise ValueError('Invalid native entrance profile: '+key)
                aperture=spec.get('apertureRepair')
                if aperture is not None:
                    allowed={'house-a':'body_dark','house-b':'body_dark','shop-b':'noodle_shop'}
                    if not isinstance(aperture,dict) or aperture.get('node')!=allowed.get(key):raise ValueError('Invalid native aperture node: '+key)
                    lo,hi=aperture.get('min',[]),aperture.get('max',[])
                    if len(lo)!=3 or len(hi)!=3 or not all(finite(a) and finite(b) and abs(a)<=60 and abs(b)<=60 and .001<b-a<=3.5 for a,b in zip(lo,hi)):
                        raise ValueError('Invalid native aperture bounds: '+key)
            else:
                center=spec.get('center',[])
                if len(center)!=3 or not all(finite(v) and abs(v)<=60 for v in center):
                    raise ValueError('Invalid service building anchor: '+key)
            shell=spec.get('shell')
            if shell is not None:
                # This measured shell belongs to the exact GLB identity checked
                # above; it cannot be attached to a different service/model.
                if group!='service' or key!='hospital' or not isinstance(shell,dict) or shell.get('format')!='second-live-hospital-shell-v1':
                    raise ValueError('Invalid native hospital shell source')
                envelope=shell.get('envelope');interior=shell.get('interiorBounds')
                if not valid_box(envelope) or not valid_box(interior) or not contains_box(envelope,interior,.15):
                    raise ValueError('Invalid native hospital shell envelope')
                # The fitted facade anchor differs from the asymmetric outer
                # canopy/helipad envelope. Bind the measurement to the actual
                # source and fit, rather than assuming equal bounding centres.
                if shell.get('nativeHash')!=spec['nativeHash'] or not finite(shell.get('nativeScale')) or abs(shell['nativeScale']-scale)>1e-10 or not vector(shell.get('anchor')) or any(abs(shell['anchor'][i]-center[i])>1e-5 for i in range(3)):
                    raise ValueError('Hospital shell fit identity mismatch')
                if any(size[i]>envelope[1][i]+.05 or not envelope[0][i]-.05<=center[i]<=envelope[0][i]+envelope[1][i]+.05 for i in (0,2)) or abs(envelope[0][1]+envelope[1][1]-size[1])>.02:
                    raise ValueError('Hospital shell does not match the fitted original')
                floor,roof=shell.get('floor'),shell.get('roof')
                if not finite(floor) or not finite(roof) or not 0<=floor<roof<=size[1] or abs(roof-interior[0][1]-interior[1][1])>.02:
                    raise ValueError('Invalid native hospital floor/roof')
                entrance=shell.get('entrance',{})
                opening=minmax_box(entrance.get('min'),entrance.get('max')) if isinstance(entrance,dict) else None
                if not valid_box(opening) or not vector(entrance.get('center')) or not contains_box(envelope,opening,.15) or not .8<=opening[1][0]<=6 or not 1.8<=opening[1][1]<=4 or opening[1][2]>.5:
                    raise ValueError('Invalid measured hospital entrance')
                if any(not entrance['min'][i]-.01<=entrance['center'][i]<=entrance['max'][i]+.01 for i in range(3)) or abs(entrance['min'][1]-floor)>.03:
                    raise ValueError('Invalid measured hospital entry anchor')
                apertures=shell.get('apertures',[])
                if not isinstance(apertures,list) or not 1<=len(apertures)<=4:
                    raise ValueError('Invalid original hospital aperture count')
                for aperture in apertures:
                    cut=minmax_box(aperture.get('min'),aperture.get('max')) if isinstance(aperture,dict) else None
                    if not isinstance(aperture,dict) or aperture.get('node')!='entrances_7' or not valid_box(cut) or not contains_box(opening,cut,.1):
                        raise ValueError('Invalid original hospital aperture repair')
                groups=shell.get('colliders',[])
                if not isinstance(groups,list) or not 1<=len(groups)<=144 or any(not isinstance(g,dict) or not isinstance(g.get('pieces'),list) for g in groups) or sum(len(g['pieces']) for g in groups)>12000:
                    raise ValueError('Invalid native hospital shell collider budget')
                for g in groups:
                    if not valid_box(g.get('bounds')) or not contains_box(envelope,g['bounds'],.35) or not g['pieces'] or any(not isinstance(p,dict) or not valid_box(p.get('bounds')) or not contains_box(g['bounds'],p['bounds'],.0001) for p in g['pieces']):
                        raise ValueError('Invalid native hospital shell collision')
            walk=spec.get('nativeWalk')
            modern_house=group=='village' and record.get('asset_id') in ('house-suburban-a-kit','house-tokyo-box-b-kit')
            if modern_house and not walk:raise ValueError('Missing native stair/floor profile: '+key)
            if walk is not None:
                if not modern_house or not isinstance(walk,dict) or type(walk.get('axis')) is not int or walk['axis'] not in (0,1):
                    raise ValueError('Invalid native stair source: '+key)
                if not all(finite(walk.get(k)) for k in ('base','upper','bottom')) or not 0<=walk['base']<walk['bottom']<walk['upper']<size[1] or not .079<=walk['upper']-walk['bottom']<=.651:
                    raise ValueError('Invalid native upper floor levels: '+key)
                steps=walk.get('steps',[]);triangles=walk.get('triangles',[])
                if not isinstance(steps,list) or not 8<=len(steps)<=32 or not isinstance(triangles,list) or not 1<=len(triangles)<=512:
                    raise ValueError('Invalid native stairs/floor size: '+key)
                def point_ok(x,z):
                    return finite(x) and finite(z) and abs(x)<=size[2]/2+.25 and abs(z)<=size[0]/2+.25
                last=walk['base']
                for q in steps:
                    if not isinstance(q,list) or len(q)!=5 or not point_ok(q[0],q[1]) or not point_ok(q[2],q[3]) or not finite(q[4]) or not q[2]>q[0] or not q[3]>q[1] or not .034<=q[4]-last<=.302:
                        raise ValueError('Invalid native stair tread: '+key)
                    last=q[4]
                if not 0<walk['upper']-last<=.302:raise ValueError('Invalid stair landing: '+key)
                for tri in triangles:
                    if not isinstance(tri,list) or len(tri)!=3 or not all(isinstance(p,list) and len(p)==2 and point_ok(*p) for p in tri):
                        raise ValueError('Invalid native floor triangle: '+key)
                    a,b,c=tri
                    if (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<=0:raise ValueError('Degenerate upper floor triangle: '+key)
            windows=spec.get('windows',[])
            if modern_house:
                if not isinstance(windows,list) or len(windows)!=(20 if key=='house-a' else 14):
                    raise ValueError('Missing independent native windows: '+key)
                names=set()
                for j,pane in enumerate(windows):
                    name=pane.get('node','');face=pane.get('face');bounds=pane.get('bounds',[])
                    if not isinstance(name,str) or not name.startswith(('HouseWindow_','BoxB_Win_')) or name in names or pane.get('index')!=576+j or face not in (-2,-1,1,2):
                        raise ValueError('Invalid native window identity: '+key)
                    names.add(name)
                    if len(bounds)!=2 or any(len(v)!=3 for v in bounds) or not all(finite(v) and abs(v)<=60 for v in bounds[0]) or not all(finite(v) and .001<=v<=6 for v in bounds[1]):
                        raise ValueError('Invalid native window bounds: '+key)
                    if bounds[1][0 if abs(face)==1 else 2]>.15:raise ValueError('Invalid native glass thickness: '+key)
            elif windows:raise ValueError('Unexpected independent glazing profile: '+key)
            rooms=spec.get('rooms',[])
            if modern_house:
                if not isinstance(rooms,list) or not 4<=len(rooms)<=24:raise ValueError('Missing original room lighting: '+key)
                for j,room in enumerate(rooms):
                    storey=room.get('storey');floor=room.get('floor')
                    if room.get('index')!=j or storey not in (1,2) or not finite(floor) or abs(floor-walk['base' if storey==1 else 'upper'])>.02:
                        raise ValueError('Invalid native room identity: '+key)
                    for prop in ('lamp','switch'):
                        p=room.get(prop,[])
                        if len(p)!=3 or not all(finite(v) and abs(v)<=60 for v in p):raise ValueError('Invalid room light anchor: '+key)
                    if not floor+1.9<=room['lamp'][1]<=floor+3.1 or not floor+1.1<=room['switch'][1]<=floor+1.25 or room.get('normal') not in ([1,0,0],[-1,0,0],[0,0,1],[0,0,-1]):
                        raise ValueError('Invalid room light position: '+key)
                    if not finite(room.get('radius')) or not 2.9<=room['radius']<=5.6:raise ValueError('Invalid room light radius: '+key)
                    zones=room.get('zones',[])
                    if not isinstance(zones,list) or not 1<=len(zones)<=256 or any(len(z)!=4 or not all(finite(v) and abs(v)<=60 for v in z) or z[0]>=z[2] or z[1]>=z[3] for z in zones):
                        raise ValueError('Invalid room footprint: '+key)
                if any(sum(r['storey']==n for r in rooms)<2 for n in (1,2)):raise ValueError('Incomplete house room lighting: '+key)
            elif rooms:raise ValueError('Unexpected house lighting profile: '+key)
            shop_lights=spec.get('interiorLights',[])
            if not isinstance(shop_lights,list) or len(shop_lights)>64:
                raise ValueError('Invalid native shop lighting budget: '+key)
            if shop_lights and (group!='village' or not key.startswith('shop')):
                raise ValueError('Unexpected native shop lighting: '+key)
            if group=='village' and key.startswith('shop'):
                floor=spec['entrance']['floor']
                if any(not isinstance(q,list) or len(q)!=3 or not all(finite(v) for v in q)
                       or abs(q[0])>size[2]/2 or abs(q[2])>size[0]/2
                       or not floor+1.85<=q[1]<size[1] for q in shop_lights):
                    raise ValueError('Invalid native shop ceiling light: '+key)
            obstacles=spec.get('nativeObstacles',[])
            market=group=='village' and record.get('asset_id')=='tokyo-convenience-store-kit'
            noodle=(group=='village' and key=='shop-b' and record.get('provider')=='Tevy' and
                    record.get('license')=='CC0-1.0' and record.get('source')=='https://tevy.dev/models/noodle-shop/v1/lod0.glb')
            noodle_names={'NoodleRearPartition','NoodleCounter','NoodleKitchen','NoodleVending'}|{'NoodleStool'+str(i) for i in range(6)}
            if not isinstance(obstacles,list) or len(obstacles)>160 or (modern_house and len(obstacles)<20) or (market and len(obstacles)!=2) or (noodle and len(obstacles)!=10):
                raise ValueError('Missing or invalid original interior obstacles: '+key)
            if obstacles and not (modern_house or market or noodle):raise ValueError('Unexpected interior obstacles: '+key)
            names=set()
            for item in obstacles:
                name=item.get('node');bounds=item.get('bounds',[])
                if not isinstance(name,str) or len(name)>100 or name in names or (modern_house and not name.startswith(('P1_W','P2_W'))) or (market and name not in ('CVS_Partition','CVS_WalkInCooler')) or (noodle and name not in noodle_names):
                    raise ValueError('Invalid native obstacle identity: '+key)
                names.add(name)
                if len(bounds)!=2 or any(len(v)!=3 for v in bounds) or not all(finite(v) and abs(v)<=60 for v in bounds[0]) or not all(finite(v) and .011<=v<=60 for v in bounds[1]):
                    raise ValueError('Invalid native obstacle dimensions: '+key)
                if noodle and (not contains_box([[-size[2]/2,-.01,-size[0]/2],[size[2],size[1]+.01,size[0]]],bounds,.05) or 'hinge' in item):
                    raise ValueError('Noodle shop obstacle exceeds original shell: '+key)
                if 'hinge' in item:
                    hinge=item['hinge']
                    if (not name.endswith('_Leaf') or not isinstance(hinge,list) or len(hinge)!=2 or
                            any(not finite(v) or not bounds[0][i]-.05<=v<=bounds[0][i]+bounds[1][i]+.05
                                for i,v in zip((0,2),hinge))):
                        raise ValueError('Invalid room door hinge: '+key)
            furniture=spec.get('furniture',[])
            if not isinstance(furniture,list) or len(furniture)>32:raise ValueError('Invalid native furniture list: '+key)
            seen=set()
            for item in furniture:
                asset=item.get('asset','');index=item.get('index')
                if item.get('nativeNode'):
                    if (group!='village' or key!='shop-a' or item['nativeNode']!='NativeCheckout' or
                        item.get('type')!='checkout' or record.get('asset_id')!='tokyo-convenience-store-kit' or
                        item.get('hash')!=spec.get('nativeHash')):
                        raise ValueError('Native embedded fixture identity mismatch: '+key)
                elif asset not in ('prop-shelf','prop-checkout','prop-chiller','prop-fridge-row','prop-workbench','prop-wheelchair') or prop_records.get(asset+'-png.glb',{}).get('sha256')!=item.get('hash'):
                    raise ValueError('Native furniture identity mismatch: '+key)
                if type(index) is not int or not 512<=index<576 or index in seen:raise ValueError('Invalid furniture index: '+key)
                seen.add(index)
                if len(item.get('center',[]))!=3 or not all(finite(v) and abs(v)<=60 for v in item['center']) or len(item.get('size',[]))!=3 or not all(finite(v) and .05<v<=8 for v in item['size']) or not finite(item.get('yaw')):
                    raise ValueError('Invalid furniture dimensions: '+key)
            result[group][key]=spec
    # These four static assets have no legacy building shell, door or
    # damage profile. The exact build-measured metric envelope is required.
    construction=data.get('construction',{})
    keys={'construction-frame','construction-excavator','construction-fence','construction-cabin'}
    if construction:
        if set(construction)!=keys:raise ValueError('Incomplete native construction bank')
        result['construction']={}
        for key,spec in construction.items():
            record=prop_records.get(key+'-png.glb')
            size=spec.get('size',[])
            if not record or record.get('sha256')!=spec.get('nativeHash') or record.get('provider')!='Tevy' or record.get('license')!='CC0-1.0':
                raise ValueError('Construction model identity mismatch: '+key)
            if len(size)!=3 or not all(finite(v) and .05<v<=35 for v in size) or not finite(spec.get('scale')) or not 0<spec['scale']<=1.:
                raise ValueError('Invalid native construction profile: '+key)
            if key=='construction-frame' or (key=='construction-cabin' and spec.get('cabinProfile')):
                cabin=spec.get('cabinProfile') if key=='construction-cabin' else None
                if cabin:
                    doors=[cabin]+([cabin['upper']] if cabin.get('upper') else [])
                    for door in doors:
                        if door.get('axis') not in ('x','z') or door.get('side') not in (-1,1) or door.get('motion') not in (-1,1) or not finite(door.get('width')) or not .58<=door['width']<=4:
                            raise ValueError('Invalid original cabin entrance')
                    if len(doors)==2 and (not cabin['upper'].get('elevated') or cabin['upper'].get('names')==cabin.get('names')):
                        raise ValueError('Invalid independent upper cabin door')
                    states=[cabin.get('closed',[]),cabin.get('opened',[])]+([cabin.get('upperOpened',[]),cabin.get('bothOpened',[])] if len(doors)==2 else [])
                    if any(not isinstance(state,list) or not 1<=len(state)<=144 for state in states):raise ValueError('Missing cabin door collision state')
                    groups=[group for state in states for group in state]
                else:groups=spec.get('collisionGroups',[])
                def physical_box(box):
                    if not isinstance(box,list) or len(box)!=2:return False
                    b,d=box
                    return len(b)==len(d)==3 and all(finite(v) and abs(v)<=36 for v in b) and all(finite(v) and 0<v<=36 for v in d)
                if cabin:
                    for door in doors:
                        if not isinstance(door.get('bounds'),list) or not door['bounds'] or not all(physical_box(b) for b in door['bounds']):raise ValueError('Invalid cabin door geometry')
                if not isinstance(groups,list) or not 1<=len(groups)<=(144*len(states) if cabin else 144):raise ValueError('Missing native concrete-frame collision tiles')
                total=0
                for group in groups:
                    if not physical_box(group.get('bounds')) or not isinstance(group.get('pieces'),list) or not group['pieces']:
                        raise ValueError('Invalid native concrete-frame collision tile')
                    b,d=group['bounds']
                    for piece in group['pieces']:
                        if not physical_box(piece.get('bounds')):raise ValueError('Invalid native concrete-frame collision box')
                        p,t=piece['bounds']
                        if not all(b[i]-.0002<=p[i] and p[i]+t[i]<=b[i]+d[i]+.0002 for i in range(3)):
                            raise ValueError('Native concrete-frame box outside tile')
                    total+=len(group['pieces'])
                if total>(12000*len(states) if cabin else 12000):raise ValueError('Native construction collision budget exceeded')
            if key=='construction-excavator':
                arm=spec.get('armProfile')
                if not isinstance(arm,dict):raise ValueError('Missing original excavator articulation')
                points=arm.get('pivots',[])+[arm.get('tip',[])]
                if len(points)!=4 or any(not isinstance(p,list) or len(p)!=3 or not all(finite(v) and abs(v)<=12 for v in p) for p in points):
                    raise ValueError('Invalid original excavator articulation')
                eye=spec.get('operatorEye',[])
                if len(eye)!=3 or not all(finite(v) and abs(v)<=12 for v in eye):raise ValueError('Invalid excavator operator camera')
                driver=spec.get('operatorDriver')
                if driver is not None and (not isinstance(driver,dict) or any(len(driver.get(k,[]))!=3 or not all(finite(v) and abs(v)<=12 for v in driver[k]) for k in ('eye','position')) or not finite(driver.get('scale')) or not 0<driver['scale']<=1. or not finite(driver.get('roof'))):
                    raise ValueError('Invalid excavator cab profile')
            result['construction'][key]=spec
    vehicles=data.get('vehicles')
    if vehicles is not None:
        models={'boxy-off-roader','grand-tourer','luxury-suv','mid-engine-supercar','muscle-coupe','ambulance','tow-truck'}
        if not isinstance(vehicles,dict) or not models<=set(vehicles)<=models|{'mustang-fastback'}:raise ValueError('Incomplete original vehicle collision profiles')
        premium={r['file']:r for r in json.loads((root/'premium-vehicles'/'manifest.json').read_text('utf8')).get('files',[])}
        services={r['file']:r for r in json.loads((root/'service-models'/'manifest.json').read_text('utf8')).get('files',[])}
        result['vehicles']={}
        for key,spec in vehicles.items():
            record=services.get(key+'-png.glb') if key in ('ambulance','tow-truck') else premium.get(key+'-lod0-png.glb')
            if not record or record.get('sha256')!=spec.get('nativeHash'):raise ValueError('Vehicle collision profile identity mismatch: '+key)
            size=spec.get('size',[]);hull=spec.get('hull',[]);base=spec.get('base')
            if len(size)!=3 or not all(finite(v) and .25<v<=8 for v in size) or not finite(base) or abs(base)>.15:
                raise ValueError('Invalid original vehicle collision dimensions: '+key)
            if not isinstance(hull,list) or not 4<=len(hull)<=32 or any(len(p)!=2 or not all(finite(v) and abs(v)<=5 for v in p) for p in hull):
                raise ValueError('Invalid original vehicle collision outline: '+key)
            for i,a in enumerate(hull):
                b=hull[(i+1)%len(hull)];c=hull[(i+2)%len(hull)]
                if (b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0])<=0:raise ValueError('Nonconvex vehicle outline: '+key)
            for axis,dim in ((0,0),(1,2)):
                lo=min(p[axis] for p in hull);hi=max(p[axis] for p in hull)
                if abs(hi-lo-size[dim])>.002 or abs(hi+lo)>.15:raise ValueError('Off-centre vehicle collision outline: '+key)
            points=spec.get('wheelPoints')
            if points is not None:
                if not isinstance(points,list) or len(points)!=4 or any(len(p)!=2 or not all(finite(v) for v in p) or abs(p[0])>size[0]/2+.12 or abs(p[1])>size[2]/2+.12 for p in points):
                    raise ValueError('Invalid original wheel anchors: '+key)
                if points[1][0]-points[0][0]<.5 or points[3][0]-points[2][0]<.5 or points[2][1]-points[0][1]<.7 or points[3][1]-points[1][1]<.7:
                    raise ValueError('Invalid axle geometry: '+key)
            wheel_bounds=spec.get('wheelBounds')
            if wheel_bounds is not None:
                if not isinstance(wheel_bounds,list) or len(wheel_bounds)!=4:
                    raise ValueError('Invalid wheel hit groups: '+key)
                for group in wheel_bounds:
                    if not isinstance(group,list) or not 1<=len(group)<=3:
                        raise ValueError('Invalid wheel hit group: '+key)
                    for box in group:
                        if not isinstance(box,list) or len(box)!=2:
                            raise ValueError('Invalid wheel hit box: '+key)
                        b,d=box
                        if len(b)!=3 or len(d)!=3 or not all(finite(v) for v in b+d) or not all(.035<v<2.1 for v in d):
                            raise ValueError('Invalid wheel hit dimensions: '+key)
                        if any(abs(b[i])>size[i]+1. or abs(b[i]+d[i])>size[i]+1. for i in range(3)):
                            raise ValueError('Wheel hit box outside vehicle: '+key)
            driver=spec.get('driver')
            if driver is not None:
                if not isinstance(driver,dict) or not all(isinstance(driver.get(k),list) and len(driver[k])==3 and all(finite(v) and abs(v)<=8 for v in driver[k]) for k in ('position','hip','eye','wheel')) or not finite(driver.get('scale')) or not .42<=driver['scale']<=1. or not isinstance(driver.get('source'),str):
                    raise ValueError('Invalid original cabin profile: '+key)
            # Share the exact immutable outline between physics cache keys.
            # Plain tuples remain serializable as the same JSON arrays.
            spec['hull']=tuple(map(tuple,hull))
            result['vehicles'][key]=spec
    # Only an explicitly connected, build-verified hospital layout may be
    # published. The measured module bank alone never authorizes gameplay.
    hospital_profile=root/'hospital-interior-profile.json'
    if hospital_profile.is_file():
        doc=json.loads(hospital_profile.read_text('utf8'))
        bank=doc.get('modules',{})
        layout=doc.get('layout')
        allowed={'hospital-ward','hospital-theatre','hospital-reception','hospital-corridor','hospital-corridor-doors','hospital-corridor-tee','hospital-stairs'}
        if doc.get('format')!='second-live-hospital-interior-v1' or set(bank)!=allowed:
            raise ValueError('Invalid hospital interior profile')
        for asset,module in bank.items():
            if prop_records.get(asset+'-png.glb',{}).get('sha256')!=module.get('nativeHash'):
                raise ValueError('Hospital module identity mismatch: '+asset)
            variants=[module]
            if asset=='hospital-stairs':
                terminal=module.get('terminal')
                if not isinstance(terminal,dict):raise ValueError('Missing terminal hospital stair collision')
                variants.append(terminal)
            elif 'terminal' in module:raise ValueError('Unexpected terminal hospital module')
            for variant in variants:
                for state in ('closed','open'):
                    groups=variant.get(state,[])
                    if not isinstance(groups,list) or not 1<=len(groups)<=144 or any(not isinstance(g,dict) or not isinstance(g.get('pieces'),list) for g in groups) or sum(len(g['pieces']) for g in groups)>12000:
                        raise ValueError('Invalid hospital collider budget: '+asset)
                    for g in groups:
                        if not valid_box(g.get('bounds')) or not g['pieces'] or not all(isinstance(p,dict) and valid_box(p.get('bounds')) and contains_box(g['bounds'],p['bounds'],.0001) for p in g['pieces']):
                            raise ValueError('Invalid hospital collider: '+asset)
            for d in module.get('doors',[]):
                if not isinstance(d.get('name'),str) or not all(isinstance(d.get(k),list) and len(d[k])==3 and all(finite(v) and abs(v)<=12 for v in d[k]) for k in ('position','min','max')):
                    raise ValueError('Invalid hospital door: '+asset)
            from hospital_damage import validate_module_damage
            validate_module_damage(module,asset,valid_box,contains_box)
        if layout is not None:
            rows=layout.get('modules',[])
            if layout.get('verified') is not True or not isinstance(rows,list) or not 1<=len(rows)<=40:
                raise ValueError('Unverified hospital interior layout')
            shell=result['service'].get('hospital',{}).get('shell')
            if not shell:raise ValueError('Hospital interior requires its measured original shell')
            levels=layout.get('levels',[])
            if not isinstance(levels,list) or not 2<=len(levels)<=8 or not all(finite(v) and shell['floor']-.05<=v<shell['roof']-1.6 for v in levels) or any(not 3<=b-a<=5 for a,b in zip(levels,levels[1:])):
                raise ValueError('Invalid hospital playable storeys')
            ids=set()
            for item in rows:
                ident=item.get('id');asset=item.get('asset');p=item.get('position')
                if not isinstance(ident,str) or not ident or len(ident)>64 or ident in ids or asset not in bank or type(item.get('quarter')) is not int or item['quarter'] not in (0,1,2,3) or not isinstance(p,list) or len(p)!=3 or not all(finite(v) and abs(v)<=60 for v in p):
                    raise ValueError('Invalid hospital module placement')
                if type(item.get('terminal',False)) is not bool or item.get('terminal') and asset!='hospital-stairs':
                    raise ValueError('Invalid terminal hospital stair placement')
                ids.add(ident)
                c,s=((1,0),(0,1),(-1,0),(0,-1))[item['quarter']]
                collision_source=bank[asset]['terminal'] if item.get('terminal') else bank[asset]
                # The original public entrance leaves swing into their own
                # measured canopy aperture.  Only those two open door shapes
                # may leave the enclosed facade; room structure stays inside.
                entrance=shell['entrance'];inside,span=shell['interiorBounds']
                aperture=[[entrance['min'][0]-.05,entrance['min'][1]-.05,inside[2]+span[2]-.35],
                          [entrance['max'][0]-entrance['min'][0]+.10,entrance['max'][1]-entrance['min'][1]+.10,
                           entrance['center'][2]+1.05-(inside[2]+span[2]-.35)]]
                entry_leaves=[g for obj in bank[asset].get('damage',{}).get('objects',[]) if obj.get('kind')=='door' for g in obj['open']]
                for state,group in ((state,g) for state in ('closed','open') for g in collision_source[state]):
                    b,d=group['bounds'];cx,cz=b[0]+d[0]/2,b[2]+d[2]/2
                    extent=[abs(c)*d[0]+abs(s)*d[2],d[1],abs(s)*d[0]+abs(c)*d[2]]
                    center=[p[0]+c*cx+s*cz,p[1]+b[1]+d[1]/2,p[2]-s*cx+c*cz]
                    box=[[center[i]-extent[i]/2 for i in range(3)],extent]
                    public_leaf=(ident=='entry' and asset=='hospital-corridor-doors' and state=='open'
                                 and group in entry_leaves and contains_box(aperture,box,.0001))
                    if not contains_box(shell['interiorBounds'],box,.35) and not public_leaf:
                        raise ValueError('Hospital module leaves the enclosed original building: '+ident)
            stairs=[item for item in rows if item['asset']=='hospital-stairs'];terminal=[item for item in stairs if item.get('terminal')]
            if len(stairs)!=len(levels)-1 or len(terminal)!=1 or terminal[0]['position'][1]!=max(item['position'][1] for item in stairs):
                raise ValueError('Hospital stair shaft lacks a protected terminal landing')
            architecture=layout.get('architecture',[])
            if not valid_box(layout.get('bounds')) or not contains_box(shell['interiorBounds'],layout['bounds'],.35) or not isinstance(architecture,list) or len(architecture)>1000:
                raise ValueError('Hospital interior exceeds the enclosed original building')
            if not all(isinstance(a,dict) and isinstance(a.get('id'),str) and valid_box(a.get('bounds')) and contains_box(shell['interiorBounds'],a['bounds'],.35) and isinstance(a.get('color'),str) for a in architecture):
                raise ValueError('Invalid hospital interior structure')
            if len({a['id'] for a in architecture})!=len(architecture):
                raise ValueError('Duplicate hospital interior damage identity')
            routes=layout.get('routes',{})
            required={'entry','reception'}|{name+'-'+str(level) for name in ('ward','theatre') for level in range(len(levels))}
            if not isinstance(routes,dict) or not required<=set(routes) or any(not isinstance(path,list) or not 1<=len(path)<=4000 or any(not vector(p) for p in path) for path in routes.values()):
                raise ValueError('Invalid verified hospital walking routes')
            if any(abs(routes[name+'-'+str(level)][-1][1]-height)>.15 for level,height in enumerate(levels) for name in ('ward','theatre')):
                raise ValueError('Hospital route does not reach its declared storey')
            result['hospitalInterior']={'modules':bank,'layout':layout}
    if result['service'].get('hospital',{}).get('shell') and 'hospitalInterior' not in result:
        raise ValueError('Measured hospital shell requires its verified interior layout')
    return result

def part_index(x,y,z):
    return x+NX*z+NX*NX*y

def shell_cell(x,y,z):
    return x in (0,NX-1) or z in (0,NX-1) or y in (0,NY-1)

# Non-overlapping six slabs, in the same order as the shader's face selection.
# (normal axis, normal cell, U axis, V axis, U start/end, V start/end)
FACE_SPECS=((1,0,0,2,0,8,0,8),(1,6,0,2,0,8,0,8),
            (0,0,2,1,0,8,1,6),(0,7,2,1,0,8,1,6),
            (2,0,0,1,1,7,1,6),(2,7,0,1,1,7,1,6))
EDGES=(XZ,Y,XZ)

def clip(poly,n,k):
    out=[]
    for i,a in enumerate(poly):
        b=poly[(i+1)%len(poly)]
        da=a[0]*n[0]+a[1]*n[1]-k;db=b[0]*n[0]+b[1]*n[1]-k
        ia=da<=1e-10;ib=db<=1e-10
        if ia:out.append(a)
        if ia!=ib:
            t=da/(da-db);out.append((a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t))
    return out

@lru_cache(maxsize=64)
def face_pattern(width,height,cols,rows):
    """Local Voronoi polygons depend on a facade's size, not its address.

    Reuse the clipping work across identical houses. Always translate into
    fresh world-space lists so damage never changes a neighbour's cells.
    """
    w={'axis':0,'verticalAxis':1,'s':[width,height,0.],'cols':cols,'rows':rows}
    sites=[site(w,c,r) for r in range(rows) for c in range(cols)]
    cells=[]
    for j,p in enumerate(sites):
        poly=[(-width/2,-height/2),(width/2,-height/2),(width/2,height/2),(-width/2,height/2)]
        for k,q in enumerate(sites):
            if k!=j:poly=clip(poly,(q[0]-p[0],q[1]-p[1]),(q[0]**2+q[1]**2-p[0]**2-p[1]**2)/2)
        cells.append((p,tuple(poly)))
    return tuple(cells)


@lru_cache(maxsize=48)
def faces_for(origin,size,native_floor=None):
    result=[]
    # Native entrances use metre-scale collision walls, not 8.5% of the
    # entire facade width. Keep the legacy Voronoi IDs and layout otherwise.
    edges=EDGES
    if native_floor is not None:
        x=list(XZ);z=list(XZ);y=list(Y)
        for axis,values in ((0,x),(2,z)):
            wall=min(.085,.18/size[axis]);values[1]=wall;values[-2]=1-wall
        y[1]=max(.001,min(.19,native_floor/size[1]));edges=(x,y,z)
    for axis,layer,u,v,cs,ce,rs,re in FACE_SPECS:
        a=[0.]*3;b=[0.]*3
        for j,start,end in ((axis,layer,layer+1),(u,cs,ce),(v,rs,re)):
            a[j]=origin[j]+size[j]*edges[j][start];b[j]=origin[j]+size[j]*edges[j][end]
        width=size[u]*(edges[u][ce]-edges[u][cs])
        height=size[v]*(edges[v][re]-edges[v][rs])
        cx,cy=(a[u]+b[u])/2,(a[v]+b[v])/2
        parts=[]
        for j,(p,local) in enumerate(face_pattern(width,height,ce-cs,re-rs)):
            r,c=divmod(j,ce-cs);cell=[0]*3;cell[axis]=layer;cell[u]=cs+c;cell[v]=rs+r
            poly=[(x+cx,y+cy) for x,y in local]
            lo=a[:];hi=b[:]
            for dim,i in ((u,0),(v,1)):
                lo[dim]=min(p[i] for p in poly);hi[dim]=max(p[i] for p in poly)
            parts.append({'index':part_index(*cell),'bounds':[lo,[y-x for x,y in zip(lo,hi)]],
                          'axes':[u,v,axis],'poly':poly,'site':[p[0]+cx,p[1]+cy]})
        result.append(([a,[y-x for x,y in zip(a,b)]],parts))
    return result

def door_definition(row):
    """A centred, street-facing entrance matches the prepared Quaternius models."""
    b,s=row['bounds'];side=row.get('side',1 if b[0]+s[0]/2<-65 else -1)
    front=b[0]+s[0] if side==1 else b[0]
    fit=row.get('fit',{})
    z=b[2]+s[2]/2;half=fit.get('doorWidth',1.06)/2
    floor=b[1]+s[1]*.025
    if fit.get('nativeOnly'):
        entry=fit.get('entrance',{})
        if fit.get('nativeAccess'):floor=b[1]+entry.get('floor',.12)
        usable=bool(entry.get('usable'))
        width=max(0.,min(s[2]*.94,entry.get('width',0.))) if usable else 0.
        # Local +Z faces the street; local X becomes -side * world Z.
        center=z-side*entry.get('x',0.)
        center=max(b[2]+width/2,min(b[2]+s[2]-width/2,center))
        height=min(b[1]+s[1],b[1]+entry.get('height',floor-b[1]))
        min_width=.58 if fit.get('nativeAccess') else .72
        enabled=bool(usable and width>=min_width and entry.get('enabled'))
        usable=bool(usable and width>=min_width and height-floor>=1.60)
        wall=min(s[0]*.085,.18) if fit.get('nativeAccess') else s[0]*.085
        # Keep the facade cut at the street-facing wall but locate the closed
        # leaf and interaction at its actual recessed position in the GLB.
        leaf_front=b[0]+s[0]/2+side*entry.get('z',s[0]/2) if fit.get('nativeAccess') else front
        return {'side':side,'front':front,'z':center,'width':width,'height':height,'floor':floor,
                'usable':usable,'enabled':enabled and usable,'openOnly':usable and not enabled,
                'open':usable and not enabled,
                'bounds':[[leaf_front-wall/2 if fit.get('nativeAccess') else front-wall if side==1 else front,b[1],center-width/2],
                          [wall,max(0.,height-b[1]),width]]}
    height=floor+fit['doorClearHeight'] if 'doorClearHeight' in fit else b[1]+(2.04 if row['kind']=='shop' else 2.40)
    # The visible leaf and server opening have exactly the same top and width.
    return {'side':side,'front':front,'z':z,'width':2*half,'height':height,'floor':floor,
            'bounds':[[front-s[0]*.085 if side==1 else front,b[1],z-half],[s[0]*.085,height-b[1],2*half]],'open':False}

def door_part(row):
    d=row['door'];i=DOOR_INDEX;stage=row.get('damage',{}).get(str(i),0)
    return {'id':row['id']+':'+str(i),'building':row['id'],'kind':'building-part','index':i,
            'stage':stage,'hp':100-25*stage if d.get('enabled',True) else 0,'bounds':d['bounds'],'doorLeaf':True}

def cut_entrance(part,row,face):
    """Remove the same rectangular opening from every front-wall prism.
    Original Voronoi cell IDs and damage stages do not change."""
    d=row.get('door')
    if not d or d.get('usable') is False or face!=(3 if d['side']==1 else 2):return part
    b,s=part['bounds'];z0=d['z']-d['width']/2;z1=d['z']+d['width']/2;h=d['height']
    if b[2]>=z1 or b[2]+s[2]<=z0 or b[1]>=h:return part
    pieces=[]
    for low,high,bottom in ((b[2],min(z0,b[2]+s[2]),b[1]),(max(z1,b[2]),b[2]+s[2],b[1]),(max(z0,b[2]),min(z1,b[2]+s[2]),max(h,b[1]))):
        if high-low<1e-8 or b[1]+s[1]-bottom<1e-8:continue
        if part.get('poly'):
            poly=part['poly']
            for n,k in (((-1,0),-low),((1,0),high),((0,-1),-bottom)):
                if poly:poly=clip(poly,n,k)
            if len(poly)<3:continue
            lo=[b[0],min(p[1] for p in poly),min(p[0] for p in poly)]
            hi=[b[0]+s[0],max(p[1] for p in poly),max(p[0] for p in poly)]
            pieces.append({'bounds':[lo,[y-x for x,y in zip(lo,hi)]],'axes':part['axes'],'poly':poly})
        else:pieces.append({'bounds':[[b[0],bottom,low],[s[0],b[1]+s[1]-bottom,high-low]]})
    return {**part,'pieces':pieces}

# Stable furniture indices live above the legacy wall and door IDs.
# u = distance in from the front door, v = lateral room coordinate.
# Layouts leave a 3.3 m central aisle and a clear area at every entrance.
INTERIOR_LAYOUTS={
    'home':(
        ('sofa',2.6,3.05,.95,.91,2.1),('coffee',4.0,3.0,.62,.46,1.25),
        ('media',5.2,3.1,.46,1.30,1.65),('bed',7.25,-2.65,2.0,.88,1.65),
        ('dresser',8.15,2.8,.65,1.12,1.55),('kitchen',5.5,-3.15,.70,.94,1.85),
        ('dining',7.2,.0,1.65,.82,1.65),('chair',6.0,0.,.52,.96,.52),
        ('chair',8.35,0.,.52,.96,.52),('bookcase',3.2,-3.5,.44,1.86,1.25),
        ('lamp',1.65,3.65,.40,1.82,.40),('lamp',8.15,-3.85,.40,1.82,.40),
        ('plant',1.80,-3.65,.46,.90,.46)),
    'market':(
        ('shelf',3.0,3.15,.76,1.82,1.95),('shelf',5.35,3.15,.76,1.82,1.95),
        ('shelf',3.0,-3.15,.76,1.82,1.95),('shelf',5.35,-3.15,.76,1.82,1.95),
        ('shelf',7.9,-2.8,.78,2.0,2.6),('checkout',7.7,2.75,1.25,1.15,2.45),
        ('produce',6.35,0.,1.30,1.13,1.55),('crate',8.15,.0,.72,.64,.80),
        ('lamp',1.95,3.7,.4,1.82,.4),('lamp',6.5,3.8,.4,1.82,.4),
        ('plant',1.95,-3.7,.46,.9,.46)),
    'cafe':(
        ('cafe-table',2.75,3.1,.83,.78,.83),('chair',1.85,3.1,.52,.96,.52),
        ('chair',3.65,3.1,.52,.96,.52),('cafe-table',2.75,-3.1,.83,.78,.83),
        ('chair',1.85,-3.1,.52,.96,.52),('chair',3.65,-3.1,.52,.96,.52),
        ('cafe-table',5.25,3.1,.83,.78,.83),('chair',4.35,3.1,.52,.96,.52),
        ('chair',6.15,3.1,.52,.96,.52),('cafe-table',5.25,-3.1,.83,.78,.83),
        ('chair',4.35,-3.1,.52,.96,.52),('chair',6.15,-3.1,.52,.96,.52),
        ('cafe-counter',7.85,0.,1.30,1.36,4.30),('bookcase',8.15,-3.3,.50,1.86,1.2),
        ('lamp',1.4,3.8,.40,1.82,.40),('lamp',7.8,3.8,.40,1.82,.40),
        ('plant',1.4,-3.8,.46,.90,.46)),
}

def interior_layout(row):
    d=row['door'];side=d['side'];floor=row['bounds'][0][1]+row['bounds'][1][1]*.025
    theme='home' if row['kind']=='house' else 'market' if row['label']=='MARKT' else 'cafe'
    result=[]
    if row.get('fit',{}).get('nativeOnly'):
        if row['kind']=='house' and row['fit'].get('nativeWalk') and not row['fit'].get('furniture'):
            from house_furnishings import furnish_house
            return furnish_house(row,interior_box)
        b,s=row['bounds'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2
        for item in row['fit'].get('furniture',[]):
            x,y,z=item['center'];w,h,depth=item['size']
            world_x=cx+side*z;world_z=cz-side*x
            prop={**item,'theme':theme,'side':side,'flip':False,'yaw':item['yaw']+side*math.pi/2,
                  'bounds':[[world_x-depth/2,b[1]+y,world_z-w/2],[depth,h,w]]}
            for k in ('staffTarget','registerTarget'):
                if k in item:
                    px,py,pz=item[k];prop[k]=[cx+side*pz,b[1]+py,cz-side*px]
            result.append(prop)
        return result
    for i,(kind,u,v,depth,height,width) in enumerate(INTERIOR_LAYOUTS[theme]):
        x=d['front']-side*u;z=d['z']-side*v
        tables=[q for q in INTERIOR_LAYOUTS[theme] if q[0] in ('dining','cafe-table')]
        nearest=min(tables,key=lambda q:(q[1]-u)**2+(q[2]-v)**2) if kind=='chair' and tables else None
        # Counter controls face the employee side, not the customer aisle.
        flip=kind in ('sofa','checkout','cafe-counter') or bool(nearest and nearest[1]>u)
        result.append({'index':512+i,'type':kind,'theme':theme,'side':side,'flip':flip,
                       'bounds':[[round(x-depth/2,6),round(floor,6),round(z-width/2,6)],[depth,height,width]]})
    return result

def furniture_parts(row):
    for item in row.get('interior',[]):
        i=item['index'];stage=row.get('damage',{}).get(str(i),0)
        yield {**item,'id':row['id']+':'+str(i),'building':row['id'],'kind':'building-part',
               'furniture':True,'stage':stage,'hp':100-25*stage}

def room_layout(row):
    b,s=row['bounds'];side=row['door']['side'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2
    def point(p):return [cx+side*p[2],b[1]+p[1],cz-side*p[0]]
    result=[]
    for room in row.get('fit',{}).get('rooms',[]):
        p=point(room['switch']);n=room['normal'];normal=[side*n[2],0,-side*n[0]]
        size=[.065 if normal[0] else .14,.18,.065 if normal[2] else .14]
        zones=[]
        for x,z,X,Z in room['zones']:
            a=point([x,0,z]);c=point([X,0,Z])
            zones.append([min(a[0],c[0]),min(a[2],c[2]),max(a[0],c[0]),max(a[2],c[2])])
        result.append({'id':row['id']+':light:'+str(room['index']),'building':row['id'],'index':room['index'],
                       'storey':room['storey'],'floor':b[1]+room['floor'],'lamp':point(room['lamp']),
                       'bounds':[[v-w/2 for v,w in zip(p,size)],size],'normal':normal,'radius':room['radius'],'zones':zones})
    return result

def window_layout(row):
    b,s=row['bounds'];side=row['door']['side'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2
    result=[]
    for pane in row.get('fit',{}).get('windows',[]):
        lo,sz=pane['bounds'];x,y,z=(lo[i]+sz[i]/2 for i in range(3))
        center=[cx+side*z,b[1]+y,cz-side*x];size=[sz[2],sz[1],sz[0]]
        face=pane['face']
        wall_face=(3 if side*face>0 else 2) if abs(face)==2 else (5 if -side*face>0 else 4)
        result.append({'index':pane['index'],'node':pane['node'],'face':wall_face,
                       'bounds':[[v-w/2 for v,w in zip(center,size)],size]})
    return result

def window_swing(pane):
    b,s=pane['bounds'];axis=0 if pane['face']<4 else 2;across=2-axis
    sign=1 if pane['face'] in (3,5) else -1
    hinge=[b[i]+s[i]/2 for i in range(3)];hinge[across]=b[across]
    lo=b[:];size=s[:]
    lo[axis]=hinge[axis] if sign>0 else hinge[axis]-s[across]
    lo[across]=hinge[across]-s[axis]/2
    size[axis],size[across]=s[across],s[axis]
    return [lo,size]

def window_parts(row):
    for pane in row.get('windows',[]):
        i=pane['index'];stage=row.get('damage',{}).get(str(i),0)
        opened=bool(row.get('openWindows',{}).get(str(i),False))
        yield {**pane,'bounds':window_swing(pane) if opened else pane['bounds'],'closedBounds':pane['bounds'],'open':opened,'id':row['id']+':'+str(i),'building':row['id'],'kind':'building-part',
               'windowPane':True,'stage':stage,'hp':100-25*stage}

def cut_windows(part,row,face):
    if face<2:return part
    axis=0 if face<4 else 2;u=2-axis;v=1
    pieces=part.get('pieces',[part]);changed=False
    for pane in row.get('windows',[]):
        if pane['face']!=face:continue
        lo,sz=pane['bounds'];a,c=lo[u],lo[v];b,d=a+sz[u],c+sz[v]
        new=[]
        for piece in pieces:
            p,s=piece['bounds'];x0,y0=p[u],p[v];x1,y1=x0+s[u],y0+s[v]
            if x1<=a or x0>=b or y1<=c or y0>=d:new.append(piece);continue
            changed=True
            for l,r,k,t in ((x0,min(a,x1),y0,y1),(max(b,x0),x1,y0,y1),
                            (max(a,x0),min(b,x1),y0,min(c,y1)),(max(a,x0),min(b,x1),max(d,y0),y1)):
                if r-l<1e-8 or t-k<1e-8:continue
                q=p[:];end=[n+w for n,w in zip(p,s)]
                q[u],q[v],end[u],end[v]=l,k,r,t
                out={}
                if piece.get('poly'):
                    poly=piece['poly'];pu,pv,_=piece['axes']
                    if (pu,pv)!=(u,v):raise ValueError('Unexpected window wall axes')
                    for n,edge in (((-1,0),-l),((1,0),r),((0,-1),-k),((0,1),t)):
                        if poly:poly=clip(poly,n,edge)
                    if len(poly)<3:continue
                    q[u],q[v]=min(p[0] for p in poly),min(p[1] for p in poly)
                    end[u],end[v]=max(p[0] for p in poly),max(p[1] for p in poly)
                    out.update(axes=piece['axes'],poly=poly)
                out['bounds']=[q,[edge-n for n,edge in zip(q,end)]]
                new.append(out)
        pieces=new
    return {**part,'pieces':pieces} if changed else part

def cut_building_openings(part,row,face):
    return cut_windows(cut_entrance(part,row,face),row,face)

def physical_faces(row):
    floor=row['door']['floor']-row['bounds'][0][1] if row.get('fit',{}).get('nativeAccess') else None
    return faces_for(*map(tuple,row['bounds']),floor)

def parts_for(row):
    damage=row.get('damage',{})
    for face,(_,parts) in enumerate(physical_faces(row)):
        for p in parts:
            i=p['index'];stage=damage.get(str(i),0)
            yield cut_building_openings({**p,'id':row['id']+':'+str(i),'building':row['id'],'kind':'building-part','stage':stage,'hp':100-25*stage},row,face)
    if row.get('door'):yield door_part(row)
    yield from furniture_parts(row)
    yield from window_parts(row)

def interior_box(row,bounds):
    b,s=row['bounds'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2;side=row['door']['side']
    lo,sz=bounds;x,y,z=(lo[j]+sz[j]/2 for j in range(3))
    center=[cx+side*z,b[1]+y,cz-side*x];size=[sz[2],sz[1],sz[0]]
    return [[v-w/2 for v,w in zip(center,size)],size]

def room_door_poses(row):
    """Precompute the two immutable states of each original partition leaf."""
    if row['kind']!='house':return
    obstacles=row.get('fit',{}).get('nativeObstacles',[])
    by_name={p['node']:p for p in obstacles}
    for i,part in enumerate(obstacles):
        if not part['node'].endswith('_Leaf'):continue
        b,s=part['bounds']
        if part.get('garage'):
            key=row['id']+':native-interior:'+str(i)
            closed=interior_box(row,part['bounds'])
            common={'id':key,'building':row['id'],'kind':'building-solid','nativeInterior':True,
                    'node':part['node'],'hp':100,'garage':True,'label':'Garagentor',
                    'triggers':[closed],'floor':closed[0][1]}
            yield key,({**common,'bounds':closed,'open':False,'doorLeaf':True},
                       {**common,'bounds':interior_box(row,part['openBounds']),'open':True})
            continue
        hinge=part.get('hinge')
        if hinge is None:
            # Existing banks describe the same two kits without hinge origins.
            # Their handles sit at the free end. The stop is 3 mm beyond
            # the leaf edge and the hinge pin is offset by half its thickness.
            lever=by_name.get(part['node'][:-5]+'_Lever')
            if not lever:continue
            axis=0 if s[0]>s[2] else 2
            sign=1 if lever['bounds'][0][axis]>b[axis]+s[axis]/2 else -1
            hinge=[b[j]+s[j]/2 for j in (0,2)]
            hinge[axis//2]-=sign*(s[axis]/2+.003)
            hinge[1-axis//2]+=sign*(.018 if axis==0 else -.018)
        # Both authored kits swing clockwise by 90 degrees about local Y.
        # Rotate before transforming the house into street coordinates.
        x,z=hinge
        opened=[[x+z-b[2]-s[2],b[1],z+b[0]-x],[s[2],s[1],s[0]]]
        key=row['id']+':native-interior:'+str(i)
        common={'id':key,'building':row['id'],'kind':'building-solid','nativeInterior':True,
                'node':part['node'],'hp':100}
        yield key,({**common,'bounds':interior_box(row,part['bounds']),'open':False,'doorLeaf':True},
                   {**common,'bounds':interior_box(row,opened),'open':True})

def native_interior_colliders(row):
    if not row.get('fit',{}).get('nativeObstacles'):return
    if row.get('door',{}).get('side') not in (-1,1):raise ValueError('Missing native interior orientation '+row['id'])
    doors=row.get('roomDoors',{})
    for i,part in enumerate(row.get('fit',{}).get('nativeObstacles',[])):
        key=row['id']+':native-interior:'+str(i)
        if key in doors:
            yield doors[key]
        elif not (doors and part['node'].endswith('_Lever')):
            # The measured leaf already includes its child lever.
            yield {'id':key,'building':row['id'],'kind':'building-solid',
                   'nativeInterior':True,'node':part['node'],'hp':100,'bounds':interior_box(row,part['bounds'])}

def native_walk_colliders(row):
    """Stair treads and real upper slab footprint, in either street orientation."""
    profile=row.get('fit',{}).get('nativeWalk')
    if not profile:return
    b,s=row['bounds'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2;side=row['door']['side']
    def point(x,z):return [cx+side*z,cz-side*x]
    def extent(pieces):
        low=[min(p['bounds'][0][i] for p in pieces) for i in range(3)]
        high=[max(p['bounds'][0][i]+p['bounds'][1][i] for p in pieces) for i in range(3)]
        return [low,[h-l for l,h in zip(low,high)]]
    pieces=[];previous=profile['base']
    for i,(x0,z0,x1,z1,top) in enumerate(profile['steps']):
        a=point(x0,z0);c=point(x1,z1)
        low=[min(a[0],c[0]),b[1]+previous,min(a[1],c[1])]
        size=[abs(a[0]-c[0]),top-previous,abs(a[1]-c[1])]
        piece={'bounds':[low,size]}
        if profile.get('stepPolygons'):
            piece.update(axes=[0,2,1],poly=[point(*p) for p in profile['stepPolygons'][i]])
        pieces.append(piece);previous=top
    common={'kind':'building-solid','hp':100,'building':row['id']}
    yield {**common,'id':row['id']+':native-stairs','bounds':extent(pieces),'pieces':pieces,
           'stairAxis':2 if profile['axis']==0 else 0,'stairBase':b[1]+profile['base'],**({'turningStair':True} if profile.get('stepPolygons') else {})}
    landing=pieces[-1]['bounds']
    pieces=[]
    for tri in profile['triangles']:
        poly=[point(*p) for p in tri];x0=min(p[0] for p in poly);z0=min(p[1] for p in poly)
        x1=max(p[0] for p in poly);z1=max(p[1] for p in poly)
        pieces.append({'bounds':[[x0,b[1]+profile['bottom'],z0],[x1-x0,profile['upper']-profile['bottom'],z1-z0]],
                       'axes':[0,2,1],'poly':poly})
    yield {**common,'id':row['id']+':native-upper-floor','bounds':extent(pieces),'pieces':pieces,'nativeFloor':True,'stairLanding':landing}
    if profile.get('basePatches'):
        pieces=[{'bounds':interior_box(row,[[x0,0,z0],[x1-x0,profile['base'],z1-z0]])}
                for x0,z0,x1,z1 in profile['basePatches']]
        yield {**common,'id':row['id']+':native-ground-floor','bounds':extent(pieces),'pieces':pieces,'nativeFloor':True}


def stair_surface(part,x,z,limit=math.inf):
    top=-math.inf
    for p in part['pieces']:
        b,s=p['bounds'];h=b[1]+s[1]
        if h<=limit+.025 and b[0]-.008<=x<=b[0]+s[0]+.008 and b[2]-.008<=z<=b[2]+s[2]+.008:
            if not p.get('poly') or prism_overlap([x-.005,h-.01,z-.005],[.01,.02,.01],p):top=max(top,h)
    # The upper slab starts 25 mm beyond the final tread. Support the
    # centre of the foot across that seam only, keeping side edges exact.
    if not math.isfinite(top) and 'stairAxis' in part:
        axis=part['stairAxis'];lateral=2-axis
        b,s=part['pieces'][-1]['bounds'];p=(x,0.,z)
        if (b[1]+s[1]<=limit+.025 and b[lateral]-.008<=p[lateral]<=b[lateral]+s[lateral]+.008
                and b[axis]-.025<=p[axis]<=b[axis]+s[axis]+.025):
            return b[1]+s[1]
    return top


def construction_support(part,x,z,limit):
    # Fine, build-measured tile surfaces. Only the actual foot centre can
    # select a new level; the next tread must be within normal step height.
    b,d=part['bounds']
    if not b[0]-.008<=x<=b[0]+d[0]+.008 or not b[2]-.008<=z<=b[2]+d[2]+.008:return -math.inf
    if len(part['pieces'])==1 and part['pieces'][0].get('poly'):
        top=b[1]+d[1]+.01
        surface=top-prism_ray([x,top,z],[0,-1,0],part['pieces'][0],d[1]+.02)
        return surface if surface<=limit+.025 else -math.inf
    return max((q['bounds'][0][1]+q['bounds'][1][1] for q in part['pieces']
                if q['bounds'][0][1]+q['bounds'][1][1]<=limit+.025
                and q['bounds'][0][0]-.008<=x<=q['bounds'][0][0]+q['bounds'][1][0]+.008
                and q['bounds'][0][2]-.008<=z<=q['bounds'][0][2]+q['bounds'][1][2]+.008),default=-math.inf)

def walker_overlap(a,s,part):
    if part.get('constructionTile'):
        # A normal stair riser can overlap the toes before the foot centre
        # reaches its tread. Do not waive collisions with walls or headroom.
        b,d=part['bounds'];foot=a[1]-.015
        if not all(x<y+v-1e-8 and x+u>y+1e-8 for x,u,y,v in zip(a,s,b,d)):return False
        cx,cz=a[0]+s[0]/2,a[2]+s[2]/2
        radius=min(s[0],s[2])/2
        for q in part['pieces']:
            p,t=q['bounds'];top=p[1]+t[1]
            if top<=foot+.301:continue
            # A narrow steel stair can have two treads beneath the front
            # half of the walking body's footprint. Only the marked thin
            # exterior tread may overlap the toes, not its foot centre.
            if (q.get('cabinTread') and t[1]<=.151 and top<=foot+.55 and
                not (p[0]-.008<=cx<=p[0]+t[0]+.008 and p[2]-.008<=cz<=p[2]+t[2]+.008)):
                continue
            if part.get('cabinTile'):
                # A round 50 cm standing body, not the four artificial
                # corners of a box. Keep actual vertical walls solid.
                if a[1]>=top-1e-8 or a[1]+s[1]<=p[1]+1e-8:continue
                dx=max(p[0]-cx,0.,cx-p[0]-t[0]);dz=max(p[2]-cz,0.,cz-p[2]-t[2])
                if dx*dx+dz*dz<radius*radius-1e-8 and (not q.get('poly') or prism_overlap(a,s,q)):return True
            elif prism_overlap(a,s,q):return True
        return False
    if part.get('turningStair'):
        foot=a[1]-.015
        return any(p['bounds'][0][1]+p['bounds'][1][1]>foot+.301 and
                   prism_overlap(a,s,p) for p in part['pieces'])
    if 'stairAxis' not in part:
        if part.get('nativeFloor') and part.get('stairLanding'):
            x,y,z=a[0]+s[0]/2,a[1]-.015,a[2]+s[2]/2
            top=part['bounds'][0][1]+part['bounds'][1][1]
            b,t=part['stairLanding']
            if top-.48<=y<top and b[0]-.32<=x<=b[0]+t[0]+.32 and b[2]-.32<=z<=b[2]+t[2]+.32:
                # The actual body centre must still be in the open stairwell.
                if not prism_overlap([x-.005,a[1],z-.005],[.01,s[1],.01],part):return False
        return prism_overlap(a,s,part)
    # Feet support the body on one tread; its forward overhang must not
    # collide with the next shallow riser before the step can be climbed.
    p=[a[0]+s[0]/2,a[1]-.015,a[2]+s[2]/2]
    axis=part['stairAxis'];lateral=2-axis;b,t=part['bounds']
    if b[lateral]-.008<=p[lateral]<=b[lateral]+t[lateral]+.008:
        top=stair_surface(part,p[0],p[2])
        if math.isfinite(top):
            if p[1]>=top-.025:return False
        else:
            first,sz=part['pieces'][0]['bounds'];end,ez=part['pieces'][-1]['bounds']
            if first[axis]-.26<=p[axis]<=first[axis]+sz[axis]+.26 and p[1]>=part['stairBase']-.025:return False
            if end[axis]-.26<=p[axis]<=end[axis]+ez[axis]+.26 and p[1]>=end[1]+ez[1]-.025:return False
    return prism_overlap(a,s,part)


def native_support(part,x,z,limit):
    if 'stairAxis' in part:return stair_surface(part,x,z,limit)
    if not part.get('nativeFloor'):return -math.inf
    top=part['bounds'][0][1]+part['bounds'][1][1]
    if top>limit+.025:return -math.inf
    # Use the same centre-foot support as the individual treads. A full
    # body-radius support strip would skip a tread during descent.
    return top if prism_overlap([x-.008,top-.01,z-.008],[.016,.02,.016],part) else -math.inf


def colliders_for(row):
    damage=row.get('damage',{})
    if damage.get(str(BURNED_OUT))==REMOVED:return
    for face,(bounds,parts) in enumerate(physical_faces(row)):
        if not any(damage.get(str(p['index']),0)>=REMOVED for p in parts):
            yield cut_building_openings({'id':row['id']+':solid:'+str(face),'kind':'building-solid','hp':100,'bounds':bounds},row,face)
        else:
            for p in parts:
                if damage.get(str(p['index']),0)<REMOVED:
                    yield cut_building_openings({**p,'id':row['id']+':'+str(p['index']),'kind':'building-solid','hp':100},row,face)
    yield from (p for p in furniture_parts(row) if p['hp']>0)
    yield from (p for p in window_parts(row) if p['hp']>0)
    yield from native_walk_colliders(row)
    yield from native_interior_colliders(row)

def prism_overlap(a,s,part):
    """Exact convex polygon/rectangle SAT plus the prism's thickness interval."""
    b,t=part['bounds']
    if not all(x<y+v-1e-8 and x+u>y+1e-8 for x,u,y,v in zip(a,s,b,t)):return False
    if 'pieces' in part:return any(prism_overlap(a,s,p) for p in part['pieces'])
    if not part.get('poly'):return True
    u,v,_=part['axes'];poly=part['poly']
    for i,p in enumerate(poly):
        q=poly[(i+1)%len(poly)];nx=q[1]-p[1];ny=p[0]-q[0]
        if abs(nx)+abs(ny)<1e-10:continue
        # Outward normal of a CCW polygon; the nearest rectangle corner must
        # lie inside its supporting half-plane. Axis-aligned axes checked above.
        nearest=nx*(a[u] if nx>=0 else a[u]+s[u])+ny*(a[v] if ny>=0 else a[v]+s[v])
        if nearest>=nx*p[0]+ny*p[1]-1e-8:return False
    return True

def prism_ray(origin,direction,part,limit):
    """Parametric clipping against the same convex prism as the renderer."""
    if 'pieces' in part:
        if math.isinf(prism_ray(origin,direction,{'bounds':part['bounds']},limit)):return math.inf
        return min((prism_ray(origin,direction,p,limit) for p in part['pieces']),default=math.inf)
    if not part.get('poly'):
        b,s=part['bounds'];lo=0.;hi=limit
        for o,d,x,w in zip(origin,direction,b,s):
            if abs(d)<1e-9:
                if not x<=o<=x+w:return math.inf
            else:
                a=(x-o)/d;z=(x+w-o)/d;lo=max(lo,min(a,z));hi=min(hi,max(a,z))
                if lo>hi:return math.inf
        return lo
    u,v,axis=part['axes'];b,s=part['bounds'];lo=0.;hi=limit
    def plane(value,slope):
        nonlocal lo,hi
        if abs(slope)<1e-10:return value>=-1e-8
        t=-value/slope
        if slope>0:lo=max(lo,t)
        else:hi=min(hi,t)
        return lo<=hi+1e-9
    if not plane(origin[axis]-b[axis],direction[axis]) or not plane(b[axis]+s[axis]-origin[axis],-direction[axis]):return math.inf
    poly=part['poly']
    for i,p in enumerate(poly):
        q=poly[(i+1)%len(poly)];dx=q[0]-p[0];dy=q[1]-p[1]
        if not plane(dx*(origin[v]-p[1])-dy*(origin[u]-p[0]),dx*direction[v]-dy*direction[u]):return math.inf
    return max(0.,lo) if lo<=limit else math.inf

class VillageStructure:
    def __init__(self,path,rows,blocks=()):
        self.path=path;self.rows={r['id']:r for r in rows if r['kind']!='tree'}
        self.parts={};self.by_building={};self.colliders={};self.room_doors={}
        with closing(sqlite3.connect(path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS village_parts (building TEXT NOT NULL, cell INTEGER NOT NULL, stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 4), PRIMARY KEY(building,cell))')
            db.execute('CREATE TABLE IF NOT EXISTS village_lights (building TEXT NOT NULL, room INTEGER NOT NULL, PRIMARY KEY(building,room))')
            db.execute('CREATE TABLE IF NOT EXISTS village_open_windows (building TEXT NOT NULL, pane INTEGER NOT NULL, PRIMARY KEY(building,pane))')
            for row in self.rows.values():
                row['damage']={str(i):s for i,s in db.execute('SELECT cell,stage FROM village_parts WHERE building=?',(row['id'],))}
                row['door']=door_definition(row)
                doors=dict(room_door_poses(row))
                if doors:
                    self.room_doors.update(doors)
                    row['roomDoors']={key:poses[0] for key,poses in doors.items()}
                row['windows']=window_layout(row)
                valid_windows={p['index'] for p in row['windows']}
                row['openWindows']={str(i):True for (i,) in db.execute('SELECT pane FROM village_open_windows WHERE building=?',(row['id'],)) if i in valid_windows}
                row['rooms']=room_layout(row)
                valid={r['index'] for r in row['rooms']}
                row['roomLights']={str(i):True for (i,) in db.execute('SELECT room FROM village_lights WHERE building=?',(row['id'],)) if i in valid}
                # Native model furnishings are part of the original asset.
                # Do not place duplicate procedural furniture/colliders over them.
                row['interior']=interior_layout(row)
                # Preserve any earlier player-built furniture at migration. The
                # skipped default item can be repaired after its space is clear.
                for p in furniture_parts(row):
                    if p['stage']<4 and any(prism_overlap(*box,p) for box in blocks):
                        db.execute('INSERT INTO village_parts VALUES (?,?,4) ON CONFLICT(building,cell) DO UPDATE SET stage=4',(row['id'],p['index']))
                        row['damage'][str(p['index'])]=4
                if row['damage'].get(str(DOOR_INDEX),0)>=REMOVED:row['door']['open']=True
                if row['damage'].get(str(BURNED_OUT))==REMOVED:
                    # A newer model bank can add furniture to a saved plot.
                    self._collapse(row,{str(p['index']):REMOVED for p in parts_for(row)})
                self.refresh(row)

    def _collapse(self,row,damage):
        # Keep the original bounds and part IDs for repair selection, but no
        # usable switches or door poses. Replace nested objects so previously
        # issued snapshots and collision packets remain unchanged.
        for key in row.get('roomDoors',{}):self.room_doors.pop(key,None)
        row.update(damage={**damage,str(BURNED_OUT):REMOVED},hp=0,
                   door={**row['door'],'open':True},rooms=[],roomDoors={},roomLights={},openWindows={})

    def burn_down(self,building_id):
        row=self.rows[building_id]
        if row['damage'].get(str(BURNED_OUT))==REMOVED:return []
        parts=self.by_building[building_id]
        changed=[p['id'] for p in parts if p['stage']<REMOVED]
        damage={str(p['index']):REMOVED for p in parts}
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('INSERT OR REPLACE INTO village_parts VALUES (?,?,?)',
                           ((building_id,i,REMOVED) for i in [BURNED_OUT,*(p['index'] for p in parts)]))
            db.execute('DELETE FROM village_open_windows WHERE building=?',(building_id,))
            db.execute('DELETE FROM village_lights WHERE building=?',(building_id,))
        self._collapse(row,damage)
        self.refresh(row)
        return [self.parts[key] for key in changed]

    def rebuild_colliders(self,building_id):
        """Check the complete restored footprint before applying a rebuild."""
        row=self.rows[building_id]
        restored={**row,'damage':{},'door':door_definition(row),
                  'roomDoors':{key:poses[0] for key,poses in room_door_poses(row)}}
        parts=list(colliders_for(restored))
        door=door_part(restored)
        if door['hp']>0 and not restored['door']['open']:parts.append(door)
        return parts

    def refresh(self,row):
        key=row['id'];parts=list(parts_for(row))
        self.by_building[key]=parts;self.parts.update((p['id'],p) for p in parts)
        self.colliders[key]=list(colliders_for(row))
    def pose_room_door(self,key,opened):
        # Leave older snapshots and the spatial index untouched. The new
        # collider list also invalidates the house's cached walking cells.
        leaf=self.room_doors[key][opened]
        building=leaf['building'];row=self.rows[building]
        row['roomDoors']={**row['roomDoors'],key:leaf}
        self.colliders[building]=[leaf if p['id']==key else p for p in self.colliders[building]]
    def solids(self):
        for rows in self.colliders.values():yield from rows
        for row in self.rows.values():
            part=door_part(row)
            if part['hp']>0 and not row['door']['open']:yield part
    def targets(self,origin,reach):
        for key,row in self.rows.items():
            b,s=row['bounds']
            if sum(max(lo-p,p-lo-w,0)**2 for p,lo,w in zip(origin,b,s))>reach**2:continue
            yield from (p for p in self.by_building[key] if p['hp']>0 and not (p.get('doorLeaf') and row['door']['open']))
    def toggle_window(self,row,pane):
        i=pane['index'];key=row['id'];opened=not row['openWindows'].get(str(i),False)
        with closing(sqlite3.connect(self.path)) as db,db:
            if opened:db.execute('INSERT OR IGNORE INTO village_open_windows VALUES (?,?)',(key,i))
            else:db.execute('DELETE FROM village_open_windows WHERE building=? AND pane=?',(key,i))
        if opened:row['openWindows'][str(i)]=True
        else:row['openWindows'].pop(str(i),None)
        self.refresh(row);return opened

    def toggle_light(self,row,room):
        key=row['id'];i=room['index'];on=not row['roomLights'].get(str(i),False)
        with closing(sqlite3.connect(self.path)) as db,db:
            if on:db.execute('INSERT OR IGNORE INTO village_lights VALUES (?,?)',(key,i))
            else:db.execute('DELETE FROM village_lights WHERE building=? AND room=?',(key,i))
        if on:row['roomLights'][str(i)]=True
        else:row['roomLights'].pop(str(i),None)
        return on

    def damage(self,part,step):
        row=self.rows[part['building']];i=part['index']
        stage=REMOVED if part.get('windowPane') else min(REMOVED,part['stage']+max(1,min(4,int(step))))
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('INSERT INTO village_parts VALUES (?,?,?) ON CONFLICT(building,cell) DO UPDATE SET stage=excluded.stage',(row['id'],i,stage))
        row['damage'][str(i)]=stage
        if i==DOOR_INDEX and stage>=REMOVED:row['door']['open']=True
        self.refresh(row)
        if part.get('windowPane'):return 'Fensterscheibe zerbrochen'
        return 'Gebaeudeteil zerstoert' if stage==REMOVED else 'Gebaeudeteil beschaedigt'
    def damage_many(self,parts,step):
        # One transaction and one collider rebuild per affected building;
        # vehicle contact can break several adjacent Voronoi pieces at once.
        updates={}
        for part in parts:
            live=self.parts.get(part['id'])
            if not live or live['stage']>=REMOVED:continue
            stage=REMOVED if live.get('windowPane') else min(REMOVED,live['stage']+max(1,min(4,int(step))))
            updates[(live['building'],live['index'])]=stage
        if not updates:return []
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('INSERT INTO village_parts VALUES (?,?,?) ON CONFLICT(building,cell) DO UPDATE SET stage=excluded.stage',
                           ((key,i,stage) for (key,i),stage in updates.items()))
        changed=set()
        for (key,i),stage in updates.items():
            row=self.rows[key];row['damage'][str(i)]=stage;changed.add(key)
            if i==DOOR_INDEX and stage>=REMOVED:row['door']['open']=True
        for key in changed:self.refresh(self.rows[key])
        return [self.parts[key+':'+str(i)] for key,i in updates]

    def repair(self,part,whole=False):
        row=self.rows[part['building']]
        with closing(sqlite3.connect(self.path)) as db,db:
            if whole:db.execute('DELETE FROM village_parts WHERE building=?',(row['id'],))
            else:db.execute('DELETE FROM village_parts WHERE building=? AND cell=?',(row['id'],part['index']))
        if whole:
            if row['damage'].get(str(BURNED_OUT))==REMOVED:
                doors=dict(room_door_poses(row))
                self.room_doors.update(doors)
                row.update(hp=100,door=door_definition(row),rooms=room_layout(row),
                           roomDoors={key:poses[0] for key,poses in doors.items()})
            row['damage']={}
        else:row['damage'].pop(str(part['index']),None)
        self.refresh(row)
        return 'Gebaeude wiederaufgebaut' if whole else 'Fensterscheibe repariert' if part.get('windowPane') else 'Gebaeudeteil repariert'
