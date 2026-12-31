"""Static, independently licensed additions on flat country-road parcels.

All interactive furniture, lights, door state and shell damage use the village
systems. The pitch's fixtures use the existing park damage/repair registry.
No per-tick geometry generation or extra AI actors.
"""
import hashlib
import json
import math
import struct
from pathlib import Path

HOUSE_KEYS=('residence-deck','residence-terrace','residence-concept')
# Depth, height, width; canonical source anchors are in prepare_residential_assets.py.
SURVEYS={
    'residence-deck':dict(size=[8.6,6.94,13.2], plot=[-117.,2.], entry=[-1.72,4.27,.92,2.24], generatedDoor=True),
    'residence-terrace':dict(size=[8.9,8.98,9.3], plot=[-113.,17.], entry=[-2.90,3.16,.885,2.13]),
    'residence-concept':dict(size=[17.0,5.62,17.69], plot=[-118.,-20.], entry=[0.,2.1,1.05,2.17], generatedDoor=True),
}
PITCH_CENTER=(-17.4,-52.)
PITCH_SIZE=(51.2,32.0)
def model_bounds(path):
    # Prepared GLBs have canonical positions and no remaining transforms.
    # Their terraces/eaves can extend beyond the interactive shell dimensions.
    with path.open('rb') as f:
        f.seek(12);size,kind=struct.unpack('<II',f.read(8))
        if kind!=0x4e4f534a:raise ValueError('Missing GLB JSON')
        doc=json.loads(f.read(size))
    accessors=[doc['accessors'][p['attributes']['POSITION']] for m in doc['meshes'] for p in m['primitives']]
    return [[min(a['min'][i] for a in accessors) for i in range(3)],[max(a['max'][i] for a in accessors) for i in range(3)]]

def visual_bounds(fit,x,z):
    a,b=fit['modelBounds'];cx=x+fit['size'][0]/2
    return [[cx-b[2],0,z+a[0]],[b[2]-a[2],b[1],b[0]-a[0]]]

def padded(bounds,margin):
    b,s=bounds
    return [[b[0]-margin,0,b[2]-margin],[s[0]+2*margin,20,s[2]+2*margin]]

def path_bounds(path):
    pts=path['points'];half=path['width']/2
    minx=min(p[0] for p in pts)-half;maxx=max(p[0] for p in pts)+half
    minz=min(p[1] for p in pts)-half;maxz=max(p[1] for p in pts)+half
    return [[minx,0,minz],[maxx-minx,20,maxz-minz]]

def path_segments(path):
    return [path_bounds({'points':[a,b],'width':path['width']}) for a,b in zip(path['points'],path['points'][1:]) if a!=b]


def closest_point(point,route):
    best=None
    for a,b in zip(route,route[1:]):
        dx,dz=b[0]-a[0],b[1]-a[1];l=dx*dx+dz*dz
        if not l:continue
        t=max(0.,min(1.,((point[0]-a[0])*dx+(point[1]-a[1])*dz)/l))
        p=(a[0]+dx*t,a[1]+dz*t)
        d=math.hypot(point[0]-p[0],point[1]-p[1])
        if best is None or d<best[0]:best=(d,p)
    return best[1] if best else tuple(route[0])

def roadside_walk(terrain,lo=-50,hi=46):
    if terrain is None:return []
    road=next((r for r in terrain.doc.get('roads',[]) if r.get('id')=='west-country'),None)
    if not road:return []
    points=road['points'];walk=[];offset=road['width']/2+.70+1.10
    for i,p in enumerate(points):
        if not lo<=p[1]<=hi:continue
        a,b=points[max(0,i-1)],points[min(len(points)-1,i+1)]
        dx,dz=b[0]-a[0],b[1]-a[1];length=math.hypot(dx,dz)
        if length<.001:continue
        nx,nz=dz/length,-dx/length
        if nx<0:nx,nz=-nx,-nz
        walk.append([round(p[0]+nx*offset,3),round(p[1]+nz*offset,3)])
    return walk

def entrance_paths(bounds,visual,fit,walk):
    if len(walk)<2:return []
    b,s=bounds;entry=fit['entrance']
    door=[b[0]+s[0]/2-entry['z'],b[2]+s[2]/2+entry['x']]
    front=[min(door[0]-.12,visual[0][0]-.25),door[1]]
    attach=closest_point(front,walk)
    paths=[{'kind':'entrance','width':1.65,'points':[list(attach),front,door]}]
    if math.hypot(door[0]-front[0],door[1]-front[1])>.35:
        paths.append({'kind':'landing','width':2.05,'points':[[door[0]-.35,door[1]],door]})
    return paths

def residential_paths(houses,terrain):
    for row in houses:row['estateClearance']=[padded(row['visualBounds'],4.0)]
    if not houses or terrain is None:return
    lo=min(r['visualBounds'][0][2] for r in houses)-7
    hi=max(r['visualBounds'][0][2]+r['visualBounds'][1][2] for r in houses)+7
    walk=roadside_walk(terrain,lo,hi)
    if len(walk)<2:return
    houses[0]['estatePaths']=[{'kind':'sidewalk','width':2.0,'points':walk},*houses[0].get('estatePaths',[])]
    for row in houses:
        row['estateClearance'].extend(b for p in row.get('estatePaths',[]) for b in path_segments(p))

def load_profiles(asset_root):
    root=Path(asset_root)
    if root.name!='optional-residential':root=root/'residential'
    manifest=root/'manifest.json'
    if not manifest.is_file():return {}
    data=json.loads(manifest.read_text())
    if data.get('format')!='residential-expansion-v1':raise ValueError('Invalid residential manifest')
    records={r['file']:r for r in data['files']}
    result={}
    for key in (*HOUSE_KEYS,'football-field'):
        r=records.get(key+'-png.glb')
        if not r:
            print('Residential asset unavailable:',key,flush=True);continue
        path=root/r['file']
        if not path.is_file() or path.stat().st_size!=r['bytes']:
            print('Residential asset size mismatch:',key,flush=True);continue
        with path.open('rb') as handle:digest=hashlib.file_digest(handle,'sha256').hexdigest()
        if digest!=r['sha256']:
            print('Residential asset identity mismatch:',key,flush=True);continue
        if key=='football-field':
            result[key]={'nativeHash':r['sha256'],'fixtures':r['fixtures']};continue
        survey=SURVEYS[key]
        x,z,width,height=survey['entry']
        # Existing furniture IDs and interaction categories are used verbatim.
        # Furniture is surveyed in canonical model space, not fitted to the
        # whole bounding box (which also includes balconies and terraces).
        if key=='residence-deck':
            placements=[('sofa',2.2,-2.5,2.0,.91,.85),('coffee',1.8,-1.15,1.0,.46,.60),
                        ('media',2.2,.15,1.4,1.2,.43),('bed',-4.1,1.7,1.5,.85,2.0),
                        ('kitchen',3.9,2.6,1.9,.94,.65),('chair',.4,-2.8,.52,.96,.52),
                        ('dining',-.55,-2.8,1.2,.82,1.2)]
            lamp=[1.6,2.47,-1.6];switch=[-1.0,1.3,4.03];zones=[[-5.9,-3.9,5.9,3.9]]
        elif key=='residence-terrace':
            placements=[('sofa',1.25,-2.7,1.75,.91,.82),('coffee',1.25,-1.4,.85,.46,.55),
                        ('media',1.1,.05,1.4,1.2,.4),('bed',-3.1,-2.8,1.4,.85,1.8),
                        ('kitchen',1.15,-3.8,1.6,.94,.45),('dining',1.0,2.1,1.1,.82,1.1),
                        ('chair',2.0,2.1,.52,.96,.52)]
            lamp=[2.6,2.65,-.2];switch=[-2.30,1.3,3.1];zones=[[-4.2,-4.1,4.2,3.9]]
        else:
            placements=[('sofa',-3.5,-2.0,2.0,.91,.82),('coffee',-3.5,-.6,1.1,.46,.60),
                        ('media',-3.5,.8,1.4,1.15,.42),('bed',-1.6,-4.0,1.5,.85,2.0),
                        ('kitchen',5.1,-4.4,1.4,.94,.65),('dining',1.0,1.0,1.2,.82,1.2),
                        ('chair',2.0,1.0,.52,.96,.52)]
            lamp=[-3.0,1.93,-1.5];switch=[.8,1.3,2.02];zones=[[-6,-5.7,6,2.1]]
        furniture=[{'index':512+i,'type':kind,'center':[px,.15,pz],'size':[w,h,d],'yaw':0.}
                   for i,(kind,px,pz,w,h,d) in enumerate(placements)]
        rooms=[{'index':0,'storey':0,'floor':.15,'switch':switch,
                'normal':[0,0,1],'lamp':lamp,'zones':zones,'radius':5.}]
        obstacles=[]
        def wall(name,x0,z0,x1,z1,y=.15,h=2.45):
            obstacles.append({'node':name,'bounds':[[x0,y,z0],[x1-x0,h,z1-z0]]})
        if key=='residence-terrace':
            # Real partitions of the supplied unfurnished interior.
            wall('hall-west-a',-2.16,-4.10,-1.99,-1.69)
            wall('hall-west-b',-2.16,-.58,-1.99,2.74)
            wall('hall-east-a',-.20,-4.1,.09,-1.33)
            wall('hall-east-b',-.20,-.44,.09,3.04)
            wall('bedroom-divider',-4.20,-1.69,-2.16,-1.51)
            obstacles.append({'node':'terrace-hall_Leaf','bounds':[[-.10,.15,-1.33],[.085,2.0,.89]],
                              'hinge':[-.0575,-1.33],'generated':True})
            rooms[0]['zones']=[[.1,-4.1,4.2,3.9]]
            rooms.append({'index':1,'storey':0,'floor':.15,'switch':[-2.25,1.30,-1.58],
                          'normal':[-1,0,0],'lamp':[-3.15,2.66,-3.0],
                          'zones':[[-4.2,-4.1,-2.15,-1.7]],'radius':2.8})
        if key=='residence-concept':
            rooms[0]['zones']=[[-6,-5.7,-.5,2.1]]
            rooms.append({'index':1,'storey':0,'floor':.15,'switch':[.8,1.3,1.94],
                          'normal':[0,0,1],'lamp':[3.3,1.95,-1.7],
                          'zones':[[.5,-5.7,6,2.1]],'radius':4.2})
        if key=='residence-deck':
            # Stair tread measurements from Mesh399..411 in the supplied GLB.
            steps=[[-1.18,round(10.97-i*.224-8.52,3),-.40,round(11.21-i*.224-8.52,3),
                    round(.33+i*.179,3)] for i in range(13)]
            upper=2.66
            steps.append([-1.18,-.42,-.40,-.24,upper])
            # Upper slab surrounds the actual stairwell; leave its aperture open.
            triangles=[]
            for a,b,c,d in [(-6.48,-4.0,-1.18,4.05),(-.40,-4.0,6.45,4.05),
                            (-1.18,-4.0,-.40,-.42),(-1.18,2.70,-.40,4.05)]:
                triangles.extend([[[a,b],[c,b],[c,d]],[[a,b],[c,d],[a,d]]])
            walk={'axis':2,'base':.15,'bottom':2.46,'upper':upper,'steps':steps,'triangles':triangles}
            furniture.extend([{'index':530,'type':'bed','center':[2.2,upper,1.7],'size':[1.5,.85,2.0],'yaw':0.},
                              {'index':531,'type':'dresser','center':[3.7,upper,-1.25],'size':[1.25,1.05,.55],'yaw':0.}])
            rooms.append({'index':1,'storey':1,'floor':upper,'switch':[-.28,upper+1.1,-.50],
                          'normal':[1,0,0],'lamp':[2.3,upper+2.3,1.4],
                          'zones':[[-5.7,-3.8,5.7,3.8]],'radius':4.8})
        else:
            # Measured actual top/underside of each supplied upper slab.
            # The asset preparation cuts only the new stair opening.
            if key=='residence-terrace':
                x0,x1,z0,z1,upper,bottom,n=2.65,3.75,1.20,-3.10,3.18,2.93,17
                patches=[(.20,-4.05,2.65,3.0),(3.75,-4.05,4.35,3.0),(2.65,-4.05,3.75,z1),(2.65,z0,3.75,3.0)]
                bed=(1.35,-3.0);dresser=(1.2,1.95);lamp=(1.7,5.9,-.6)
            else:
                x0,x1,z0,z1,upper,bottom,n=3.0,4.10,-.8,-4.5,2.24,2.10,12
                patches=[(2.45,-5.7,3.0,2.0),(4.1,-5.7,5.8,2.0),(3.0,-5.7,4.10,z1),(3.0,z0,4.1,2.0)]
                bed=(4.95,-3.1);dresser=(4.8,.9);lamp=(4.95,4.00,-1.7)
            steps=[]
            for j in range(n):
                a=z0+(z1-z0)*j/n;c=z0+(z1-z0)*(j+1)/n
                steps.append([x0,round(c,4),x1,round(a,4),round(.15+(upper-.15)*(j+1)/n,4)])
            triangles=[]
            for a,b,c,d in patches:triangles.extend([[[a,b],[c,b],[c,d]],[[a,b],[c,d],[a,d]]])
            walk={'axis':2,'base':.15,'bottom':bottom,'upper':upper,'steps':steps,'triangles':triangles,'generated':True}
            furniture.extend([{'index':530,'type':'bed','center':[bed[0],upper,bed[1]],'size':[1.35,.85,1.8],'yaw':0.},
                              {'index':531,'type':'dresser','center':[dresser[0],upper,dresser[1]],'size':[1.0,1.05,.48],'yaw':0.}])
            rooms.append({'index':len(rooms),'storey':1,'floor':upper,'switch':[x1+.12,upper+1.1,z1-.25],
                          'normal':[1,0,0],'lamp':list(lamp),'zones':patches,'radius':4.})

        result[key]={'size':survey['size'],'nativeOnly':True,'nativeAccess':True,'nativeScale':1.,
                     'nativeHash':r['sha256'],'expansion':True,'modelBounds':model_bounds(path),'generatedDoor':survey.get('generatedDoor',False),
                     'entrance':{'usable':True,'enabled':True,'x':x,'z':z,'floor':.15,'width':width,'height':height},
                     'furniture':furniture,'rooms':rooms,'nativeObstacles':obstacles}
        if walk:result[key]['nativeWalk']=walk
    return result

def nearby_sites(x,z,spacing=4,radius=12):
    yield x,z
    for ring in range(1,radius+1):
        for dx,dz in sorted(((dx,dz) for dx in range(-ring,ring+1) for dz in range(-ring,ring+1) if max(abs(dx),abs(dz))==ring),key=lambda p:(p[0]**2+p[1]**2,abs(p[0]),p)):
            yield x+dx*spacing,z+dz*spacing

def available(terrain,bounds,occupied,margin=.3):
    b,s=bounds
    if terrain is not None and (b[0]<-144 or b[0]+s[0]>144 or b[2]<-142 or b[2]+s[2]>142):return False
    if any(b[0]-margin<c[0]+d[0] and b[0]+s[0]+margin>c[0] and b[2]-margin<c[2]+d[2] and b[2]+s[2]+margin>c[2] for c,d in occupied):return False
    return clear_plot(terrain,bounds)

def east_of_road(terrain,bounds):
    if terrain is None:return True
    b,s=bounds
    road=next((r for r in terrain.doc.get('roads',[]) if r.get('id')=='west-country'),None)
    if not road:return False
    # Keep every parcel on the entrance-facing side of this road so the
    # pedestrian route never requires crossing asphalt or the house itself.
    if b[2]<-50 or b[2]+s[2]>43:return False
    for z in (b[2],b[2]+s[2],*(p[1] for p in road['points'] if b[2]<p[1]<b[2]+s[2])):
        xs=[a[0]+(c[0]-a[0])*(z-a[1])/(c[1]-a[1]) for a,c in zip(road['points'],road['points'][1:]) if min(a[1],c[1])<=z<=max(a[1],c[1]) and a[1]!=c[1]]
        if not xs or b[0]<max(xs)+road['width']/2+2.7:return False
    return True


def house_rows(profiles,terrain=None,occupied=(),saved=None):
    occupied=list(occupied);saved=saved or {};walk=roadside_walk(terrain)
    for i,key in enumerate(HOUSE_KEYS):
        if key not in profiles:continue
        fit=profiles[key];size=fit['size'];ident=f'building-extension-{i}'
        x,z=SURVEYS[key]['plot']
        candidates=nearby_sites(x,z)
        if ident in saved:
            from itertools import chain
            candidates=chain([saved[ident]],candidates)
        for x,z in candidates:
            bounds=[[x,0.,z-size[2]/2],size]
            visual=visual_bounds(fit,x,z)
            if not east_of_road(terrain,visual) or not available(terrain,bounds,occupied) or not available(terrain,visual,occupied,1.5):continue
            paths=entrance_paths(bounds,visual,fit,walk)
            path_boxes=[path_bounds(p) for p in paths]
            # Do not route an entrance across someone else's home, yard,
            # road construction or a saved player structure.
            if any(not available(None,box,occupied,.10) for box in path_boxes):continue
            occupied.extend([visual,*path_boxes])
            yield {'id':ident,'kind':'house','label':['Wohnhaus Holzdeck','Wohnhaus Terrasse','Wohnhaus Modern'][i],'variant':4+i,'modelKey':key,
                   'fit':fit,'side':-1,'bounds':bounds,'visualBounds':visual,'estatePaths':paths,'hp':100}
            break
        else:print('Kein freier Wohnhaus-Bauplatz:',ident,flush=True)

def pitch_row(profiles,center=PITCH_CENTER):
    profile=profiles.get('football-field')
    if not profile:return None
    x,z=center;w,d=PITCH_SIZE
    parts=[]
    for f in profile['fixtures']:
        b,s=f['bounds']
        # Segmented cage geometry, not one solid covering the football pitch.
        # Very broad horizontal parts do not block walking on the playing area.
        if s[1]<.10 or (s[0]>2.5 and s[2]>2.5):continue
        parts.append({'id':'football:'+f['node'],'type':'football-fixture','kind':'park-part','hp':100,
                      'node':f['node'],'bounds':[[x+b[0],max(.04,b[1]),z+b[2]],s]})
    return {'id':'football-field','kind':'park','label':'Fußballplatz','modelKey':'football-field',
            'modelHash':profile['nativeHash'],'position':[x,0,z],
            'bounds':[[x-w/2,0,z-d/2],[w,.04,d]],'paths':[],'colliders':parts}

def clear_plot(terrain,bounds):
    if terrain is None:return True
    b,s=bounds
    # Reject occupied/slope/wet road parcels instead of flattening saved terrain.
    if terrain.max_height(b,s)>.08:return False
    if any(terrain.height(b[0]+s[0]*i/4,b[2]+s[2]*j/4)<-.06 for i in range(5) for j in range(5)):return False
    for road in terrain.doc.get('roads',()):
        radius=road['width']/2+.65
        for a,c in zip(road['points'],road['points'][1:]):
            # Segment AABB conservatively protects road plus its shoulder.
            if (max(a[0],c[0])+radius>b[0] and min(a[0],c[0])-radius<b[0]+s[0] and
                max(a[1],c[1])+radius>b[2] and min(a[1],c[1])-radius<b[2]+s[2]):return False
    return True
