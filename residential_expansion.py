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
    'residence-concept':dict(size=[17.0,5.62,17.69], plot=[-7.,14.], entry=[0.,2.1,1.05,2.17], generatedDoor=True),
}
LEGACY_CONCEPT_HASH='6ad93b16dab6905cd1b283a2a0036695b7be51496dff4137a34c7f925b263f72'
PITCH_CENTER=(-17.4,-52.)
PITCH_SIZE=(51.2,32.0)
# The authored rear garage is only 1.67 m high and 4.4 m deep.
# Adapt its original geometry to a usable 2.09 m opening / 5.7 m bay,
# without expanding the estate footprint or touching the main house.
GARAGE_FLOOR=2.24
GARAGE_HEIGHT=1.25
GARAGE_DEPTH=1.32
GARAGE_FRONT=-15.37
GARAGE_REAR=-20.25
GARAGE_LIMIT=-30.
def garage_z(z):
    if z>=GARAGE_FRONT or z<=GARAGE_LIMIT:return z
    rear=GARAGE_FRONT+(GARAGE_REAR-GARAGE_FRONT)*GARAGE_DEPTH
    return (GARAGE_FRONT+(z-GARAGE_FRONT)*GARAGE_DEPTH if z>=GARAGE_REAR
            else GARAGE_LIMIT+(z-GARAGE_LIMIT)*(rear-GARAGE_LIMIT)/(GARAGE_REAR-GARAGE_LIMIT))

def garage_grade(g,path):
    # Resample the original surveyed grade on the existing grid once.
    # Visual geometry uses exactly the same piecewise depth mapping.
    ox,oz=g['origin'];nx,nz=g['size'];step=g['step'];h=g['heights'];out=h[:]
    rear=garage_z(GARAGE_REAR)
    for j in range(nz):
        z=oz+j*step
        if not GARAGE_LIMIT<z<GARAGE_FRONT:continue
        old=(GARAGE_FRONT+(z-GARAGE_FRONT)/GARAGE_DEPTH if z>=rear else
             GARAGE_LIMIT+(z-GARAGE_LIMIT)*(GARAGE_REAR-GARAGE_LIMIT)/(rear-GARAGE_LIMIT))
        v=max(0.,min(nz-1.,(old-oz)/step));k=min(nz-2,int(v));t=v-k
        out[j*nx:(j+1)*nx]=[round(h[k*nx+i]*(1-t)+h[(k+1)*nx+i]*t) for i in range(nx)]
    # The source driveway's upper faces have reversed winding in the
    # export; the old raster accidentally sampled the underside of its
    # curved ramp. Rasterise both orientations and retain the highest surface.
    with path.open('rb') as f:
        f.seek(12);size,_=struct.unpack('<II',f.read(8));doc=json.loads(f.read(size))
        size,_=struct.unpack('<II',f.read(8));raw=f.read(size)
    def array(index):
        a=doc['accessors'][index];v=doc['bufferViews'][a['bufferView']]
        fmt={5126:'3f',5125:'I',5123:'H'}[a['componentType']]
        start=v.get('byteOffset',0)+a.get('byteOffset',0);stride=v.get('byteStride',struct.calcsize('<'+fmt))
        return [struct.unpack_from('<'+fmt,raw,start+i*stride) for i in range(a['count'])]
    for node in doc['nodes']:
        if node.get('name')!='shell_39_39':continue
        for primitive in doc['meshes'][node['mesh']]['primitives']:
            if doc['materials'][primitive['material']]['name']!='Stone_Sandstone_Ashlar_Light':continue
            vertices=array(primitive['attributes']['POSITION']);indices=array(primitive['indices'])
            for k in range(0,len(indices),3):
                a,b,c=(vertices[indices[k+q][0]] for q in range(3))
                if min(v[0] for v in (a,b,c))<-14.01 or max(v[0] for v in (a,b,c))>-6.73:continue
                if min(v[2] for v in (a,b,c))<-12.15 or max(v[2] for v in (a,b,c))>17.11:continue
                ux,uy,uz=(b[i]-a[i] for i in range(3));vx,vy,vz=(c[i]-a[i] for i in range(3))
                det=ux*vz-uz*vx
                if abs(det)<1e-8:continue
                for j in range(max(0,math.ceil((min(a[2],b[2],c[2])-oz)/step)),min(nz-1,math.floor((max(a[2],b[2],c[2])-oz)/step))+1):
                    for i in range(max(0,math.ceil((min(a[0],b[0],c[0])-ox)/step)),min(nx-1,math.floor((max(a[0],b[0],c[0])-ox)/step))+1):
                        x,z=ox+i*step-a[0],oz+j*step-a[2]
                        u=(x*vz-z*vx)/det;v=(ux*z-uz*x)/det
                        if u>=-1e-6 and v>=-1e-6 and u+v<=1.000001:
                            out[j*nx+i]=max(out[j*nx+i],round((4.+a[1]+u*uy+v*vy)*100))
    # The source driveway ends above the surrounding map. Extend its
    # terrain skirt westward with a gentle paved approach, rather than
    # making a car climb the authored stone retaining face.
    extra=math.ceil((24.25-(oz+(nz-1)*step))/step)
    if extra>0:out.extend([0]*(extra*nx));nz+=extra
    for j in range(nz):
        z=oz+j*step
        if not 17.0<=z<=24.25:continue
        height=max(0.,1.345*(24.25-z)/(24.25-17.084))
        for i in range(nx):
            x=ox+i*step
            shoulder=max(0.,min(1.,(2.8-abs(x+12.15))/1.15))
            out[j*nx+i]=max(out[j*nx+i],round(height*shoulder*100))
    return {**g,'size':[nx,nz],'heights':out}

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
    if fit.get('estateGrade'):
        g=fit['estateGrade'];ox,oz=g['origin'];nx,nz=fit.get('estatePlotGradeSize',g['size']);d=g['step']
        return [[cx-(oz+(nz-1)*d),0,z+ox],[(nz-1)*d,b[1]+4.,(nx-1)*d]]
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

def install_estate_grade(houses,terrain,profiles):
    if terrain is None:return
    terrain.doc.pop('estateGrade',None)
    for row in houses:
        g=profiles.get(row['modelKey'],{}).get('estateGrade')
        if not g:continue
        b,s=row['bounds'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2
        terrain.doc['estateGrade']={**g,'center':[cx,cz]}
        terrain._visual_packet=None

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
        # A native installation may still have the previous verified asset
        # during an upgrade. Never apply the raised estate to the old model
        # or use an unrecognised full estate with missing terrain metadata.
        if key=='residence-concept' and not (r.get('estateGrade') and r.get('features')):
            if digest!=LEGACY_CONCEPT_HASH:
                print('Residential villa terrain metadata missing:',key,flush=True);continue
            print('Residential villa upgrade pending: previous verified asset installed',flush=True)
        survey=SURVEYS[key]
        x,z,width,height=survey['entry']
        # Existing furniture IDs and interaction categories are used verbatim.
        # Furniture is surveyed in canonical model space, not fitted to the
        # whole bounding box (which also includes balconies and terraces).
        if key=='residence-deck':
            placements=[('sofa',2.2,-2.5,2.0,.91,.85),('coffee',1.8,-1.15,1.0,.46,.60),
                        ('media',2.2,.15,1.4,1.2,.43),('bed',4.65,2.9,1.5,.85,2.0),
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
                        ('media',-3.5,.8,1.4,1.15,.42),('bed',-5.0,-4.6,1.5,.85,1.5),
                        ('kitchen',5.1,-4.4,1.4,.94,.65),('dining',4.3,1.5,1.2,.82,1.2),
                        ('chair',5.3,1.5,.52,.96,.52)]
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
                              'hinge':[-.0575,-.44],'generated':True})
            rooms[0]['zones']=[[.1,-4.1,4.2,3.9]]
            rooms.append({'index':1,'storey':0,'floor':.15,'switch':[-2.25,1.30,-1.58],
                          'normal':[-1,0,0],'lamp':[-3.15,2.66,-3.0],
                          'zones':[[-4.2,-4.1,-2.15,-1.7]],'radius':2.8})
        if key=='residence-concept':
            if r.get('estateGrade') and r.get('features'):
                rear=garage_z(-19.74);header=GARAGE_FLOOR+(3.909-GARAGE_FLOOR)*GARAGE_HEIGHT
                wall('garage-west',-6.76,rear,-6.61,-13.93,GARAGE_FLOOR,2.45)
                wall('garage-east',6.60,rear,6.76,-13.93,GARAGE_FLOOR,2.45)
                wall('garage-back',-6.76,rear,6.76,garage_z(-19.59),GARAGE_FLOOR,2.45)
                # The two original leaves are independent; only the real
                # jambs and lintel stay solid when each gate is raised.
                for name,x0,x1 in [('left',-6.76,-3.741),('middle',-.347,.342),('right',3.736,6.76)]:
                    wall('garage-jamb-'+name,x0,-15.337,x1,-15.177,GARAGE_FLOOR,header-GARAGE_FLOOR)
                wall('garage-lintel',-6.76,-15.337,6.76,-15.177,header,.35)
                for name,x0,x1 in [('west',-3.741,-.347),('east',.342,3.736)]:
                    obstacles.append({'node':'garage-'+name+'_Leaf','garage':True,
                        'bounds':[[x0,GARAGE_FLOOR,-15.373],[x1-x0,header-GARAGE_FLOOR,.037]],
                        'openBounds':[[x0,header-.036,-15.337-(header-GARAGE_FLOOR)],[x1-x0,.037,header-GARAGE_FLOOR]],
                        'hingeHeight':header,'hingeZ':-15.337})
            else:
                # The old cropped asset contains no operable garage.
                wall('garage-door-wall',-6.76,-15.36,6.76,-15.27,2.24,1.68)
            wall('courtyard-retaining-west',-6.84,-15.19,-6.67,-7.11,.15,2.09)
            wall('courtyard-retaining-east',6.59,-15.19,6.84,-7.11,.15,2.09)
            rooms[0]['zones']=[[-6,-5.7,-.5,2.1]]
            rooms.append({'index':1,'storey':0,'floor':.15,'switch':[.8,1.3,1.94],
                          'normal':[0,0,1],'lamp':[3.3,1.95,-1.7],
                          'zones':[[.5,-5.7,6,2.1]],'radius':4.2})
        # Surveyed floor polygons, not the rectangular damage envelope.
        # Coordinates are metres on the original GLB. The same patches are
        # used for physical support and the visible finished slab.
        def rect(x0,z0,x1,z1):
            return [[x0,z0],[x1,z0],[x1,z1],[x0,z1]]
        def rectangles_to_triangles(patches):
            return [tri for a,b,c,d in patches for tri in ([[a,b],[c,b],[c,d]],[[a,b],[c,d],[a,d]])]
        cuts=[];rails=[]
        if key=='residence-deck':
            upper=2.66
            # The original has the treads and upstairs walls, but almost
            # no slab. Avoid flooring the open terrace or the stair shaft.
            patches=[(-6.48,-3.83,-1.18,4.05),(-.40,-1.77,6.20,4.05),
                     (-1.18,-3.83,-.40,-.42),(-1.18,2.70,-.40,4.05),
                     (-.40,-3.83,-.15,-1.77)]
            base=[(-6.48,-3.83,-.15,4.05),(-.15,-1.77,6.20,4.05)]
            steps=[[-1.18,round(10.97-i*.224-8.52,3),-.40,round(11.21-i*.224-8.52,3),
                    round(.326+i*.1797,3)] for i in range(13)]
            steps.append([-1.18,-.42,-.40,-.24,upper])
            walk={'axis':2,'base':.15,'bottom':2.48,'upper':upper,'steps':steps}
            room_bed=(-4.4,1.7);dresser=(-5.6,-2.4);lamp=(-4.0,4.05,1.1)
            # Original landing spans x=-3.5..-.4; open access into both
            # wings without closing the existing stairwell.
            approach=[[-1.72,4.07],[-1.72,3.38],[-.79,3.15],[-.79,2.84]]
            route=[[-.79,2.84],*[[ (a+c)/2,(b+d)/2] for a,b,c,d,h in steps],[-.79,-.67],[-2.2,-.67],[-3.4,.15]]
        elif key=='residence-terrace':
            upper=3.18
            # Use the actual U-shaped original stair. Measured polygons
            # describe the six winders rather than their overlapping AABBs.
            polys=[rect(-1.05,-1.61-j*.27,-.15,-1.34-j*.27) for j in range(6)]
            polys += [[[-1.05,-2.96],[-.15,-3.48],[-.15,-2.96]],
                      [[-1.05,-2.96],[-.53,-3.86],[-.15,-3.86],[-.15,-3.48]],
                      [[-1.05,-3.86],[-.53,-3.86],[-1.05,-2.96]],
                      [[-1.57,-3.86],[-1.05,-3.86],[-1.05,-2.96]],
                      [[-1.95,-3.48],[-1.95,-3.86],[-1.57,-3.86],[-1.05,-2.96]],
                      [[-1.95,-3.48],[-1.05,-2.96],[-1.95,-2.96]]]
            polys += [rect(-1.95,-2.96+j*.27,-1.05,-2.69+j*.27) for j in range(6)]
            heights=[.214,.389,.563,.738,.912,1.087,1.261,1.436,1.610,1.784,1.959,2.133,2.308,2.482,2.657,2.831,3.006,3.18]
            steps=[[min(p[0] for p in poly),min(p[1] for p in poly),max(p[0] for p in poly),max(p[1] for p in poly),h] for poly,h in zip(polys,heights)]
            # The last tread is the original landing; fill the erroneous
            # straight-stair cut and keep only the actual U-stair opening.
            patches=[(-4.20,-4.05,-2.10,2.85),(.15,-4.05,4.22,4.03),
                     (-2.10,-4.05,.15,-3.90),(-2.10,-1.34,.15,2.85)]
            base=[(-4.20,-4.05,-.15,2.85),(-.15,-4.05,4.22,4.03)]
            walk={'axis':2,'base':.15,'bottom':2.93,'upper':upper,'steps':steps,'stepPolygons':polys}
            approach=[[-2.90,2.96],[-2.90,1.70],[-.95,1.70],[-.95,.7],[-.6,.7],[-.6,-1.1]]
            route=[[-.60,-1.10],*[[sum(p[0] for p in poly)/len(poly),sum(p[1] for p in poly)/len(poly)] for poly in polys],[-1.5,-1.15],[-1.5,-.65]]
            # The supplied front leaf opens into a closed room. Open the
            # surveyed partition into the central hallway, with a real jamb.
            cuts=[{'min':[-2.25,.04,1.05],'max':[-1.91,2.20,2.06]},
                  {'min':[-1.47,.04,1.19],'max':[-.39,2.20,1.46]}]
            wall('hall-transverse-west',-1.99,1.25,-1.47,1.40)
            wall('hall-transverse-east',-.39,1.25,-.20,1.40)
            obstacles=[o for o in obstacles if o['node']!='hall-west-b']
            wall('hall-west-lower',-2.16,-.58,-1.99,1.05)
            wall('hall-west-upper',-2.16,2.06,-1.99,2.74)
            # The imported floor plan has three separate rooms on the west
            # wing. Provide correctly sized doorways between them, plus the
            # four rooms opening from the upper stair landing.
            def cross_door(name,z,x0,x1,y,whole_x0,whole_x1,opens_front):
                thickness=.14
                cuts.append({'min':[x0,y-.045,z-.14],'max':[x1,y+2.12,z+.14]})
                if whole_x0<x0:wall(name+'-left',whole_x0,z-thickness/2,x0,z+thickness/2,y,2.45)
                if x1<whole_x1:wall(name+'-right',x1,z-thickness/2,whole_x1,z+thickness/2,y,2.45)
                obstacles.append({'node':name+'_Leaf','bounds':[[x0,y,z-.033],[x1-x0,2.04,.066]],
                                  'hinge':[x0 if opens_front else x1,z],'generated':True})
            obstacles=[o for o in obstacles if o['node']!='bedroom-divider']
            cross_door('terrace-front-room',.12,-3.38,-2.36,.15,-4.20,-2.16,True)
            cross_door('terrace-rear-room',-1.42,-3.38,-2.36,.15,-4.20,-2.16,True)
            # Upper layout: north-west/ south-west rooms and the right wing
            # are linked from the actual existing landing, not through walls.
            cross_door('terrace-upper-front-west',.02,-1.80,-.80,upper,-4.20,-.20,True)
            cross_door('terrace-upper-rear-west',-1.42,-3.91,-2.91,upper,-4.20,-2.0,False)
            cuts.append({'min':[-3.61,upper-.02,-1.17],'max':[-3.20,upper+2.10,-.27]})
            cross_door('terrace-upper-front-east',.02,.37,1.37,upper,.10,1.55,True)
            cross_door('terrace-upper-rear-east',-1.42,.37,1.37,upper,.10,1.55,False)
            wall('terrace-upper-front-divider',-.20,.10,.10,2.85,upper,2.45)
            wall('terrace-upper-rear-divider',-.20,-4.05,.10,-1.52,upper,2.45)
            wall('terrace-upper-right-divider',1.55,-.81,4.22,-.64,upper,2.45)
            room_bed=(2.0,1.90);dresser=(3.6,2.9);lamp=(2.0,5.75,1.70)
        else:
            upper=2.24
            # Central void is *inside* the building. A new staircase uses
            # this opening, not a flight outside the rear facade.
            x0,x1,z0,z1=-2.46,-1.06,-5.58,-1.64
            n=13
            steps=[]
            for j in range(n):
                a=z0+(z1-z0)*j/n;c=z0+(z1-z0)*(j+1)/n
                steps.append([x0,round(a,4),x1,round(c,4),round(.15+(upper-.15)*(j+1)/n,4)])
            # Complete the missing central rear floor, leave the shaft
            # open, retain both wings and their real balcony entrances.
            patches=[(-6.48,-6.84,-2.46,4.13),(-1.06,-5.55,2.60,2.0),
                     (2.60,-6.84,6.48,4.13),(-2.46,-1.64,-1.06,2.0),
                     (-2.46,-5.70,-1.06,-5.58),(-8.40,-1.54,-6.48,.75),(6.48,-1.54,8.40,.75)]
            base=[(-6.48,-5.58,6.48,2.0),(-6.48,2.0,-2.73,4.13),
                  (2.73,2.0,6.48,4.13),(-8.40,-1.54,-6.48,.75),(6.48,-1.54,8.40,.75)]
            # Remove the orphan outside staircase; the intact back wing
            # now has a proper access from the central upper corridor.
            cuts=[{'min':[6.69,-1.68,-8.19],'max':[8.30,2.23,-4.49]},
                  {'min':[-2.47,2.085,-5.58],'max':[-1.05,2.27,-1.64]}]
            walk={'axis':2,'base':.15,'bottom':2.10,'upper':upper,'steps':steps,'generated':True}
            approach=[[0.,1.95],[0.,.5],[0.,-5.42],[-.79,-5.42]]
            route=[[-.79,-5.42],* [[(a+c)/2,(b+d)/2] for a,b,c,d,h in steps],[-1.76,-1.42],[-.55,-1.15],[.4,-1.15]]
            room_bed=(4.8,2.9);dresser=(5.8,1.7);lamp=(4.8,4.08,2.85)
            # Guard both long edges without obstructing the upper landing.
            for rail_x in (x0-.045,x1+.045):
                rails.append([rail_x,z0+.05,rail_x,z1-.05])
                wall('stair-rail-'+str(rail_x),rail_x-.035,z0+.05,rail_x+.035,z1-.05,upper,.95)
        walk['triangles']=rectangles_to_triangles(patches)
        walk['patches']=patches
        walk['route']=route
        walk['approach']=approach
        walk['rails']=rails
        walk['basePatches']=base
        # Only the actual supported floor receives new furniture/light.
        # Avoid positioning beds in the stairwell or outside a rear wall.
        furniture.extend([{'index':530,'type':'bed','center':[room_bed[0],upper,room_bed[1]],'size':[1.35,.85,1.8],'yaw':0.},
                          {'index':531,'type':'dresser','center':[dresser[0],upper,dresser[1]],'size':[1.0,1.05,.48],'yaw':0.}])
        rooms.append({'index':len(rooms),'storey':1,'floor':upper,'switch':[room_bed[0]-.85,upper+1.1,room_bed[1]-.7],
                      'normal':[1,0,0],'lamp':list(lamp),'zones':patches,'radius':4.})
        result[key]={'size':survey['size'],'nativeOnly':True,'nativeAccess':True,'nativeScale':1.,
                     'nativeHash':r['sha256'],'expansion':True,'modelBounds':model_bounds(path),'generatedDoor':survey.get('generatedDoor',False),
                     'entrance':{'usable':True,'enabled':True,'x':x,'z':z,'floor':.15,'width':width,'height':height},
                     'furniture':furniture,'rooms':rooms,'nativeObstacles':obstacles,'architectureCuts':cuts}
        if key=='residence-terrace':
            result[key]['roomAccessRoutes']=[
                {'floor':.15,'points':[[-2.90,2.96],[-2.9,.45],[-2.9,-.35],[-2.9,-1.0],[-2.9,-1.58]]},
                {'floor':upper,'points':[[-1.5,-.65],[-1.3,-.25],[-1.3,1.36],[-2.6,1.36]]},
                {'floor':upper,'points':[[-1.5,-.65],[-3.4,-.65],[-3.4,-1.8]]},
                {'floor':upper,'points':[[-1.5,-.65],[.87,-.35],[.87,.6],[2.5,.65]]},
                {'floor':upper,'points':[[-1.5,-.65],[.87,-.90],[.87,-2.75],[2.0,-2.75]]}]
        if key=='residence-concept' and r.get('estateGrade') and r.get('features'):
            result[key]['estateGrade']=garage_grade(r['estateGrade'],path)
            result[key]['estatePlotGradeSize']=r['estateGrade']['size']
            result[key]['garageAdaptation']={'floor':GARAGE_FLOOR,'heightScale':GARAGE_HEIGHT,'depthScale':GARAGE_DEPTH,
                'front':GARAGE_FRONT,'rear':GARAGE_REAR,'limit':GARAGE_LIMIT}
            result[key]['modelBounds'][1][1]=max(result[key]['modelBounds'][1][1],GARAGE_FLOOR+(r['features']['Mesh223'][1][1]-GARAGE_FLOOR)*GARAGE_HEIGHT)
            result[key]['estateFeatures']=r['features']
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
        x,z=(-118.,-20.) if key=='residence-concept' and not fit.get('estateGrade') else SURVEYS[key]['plot']
        candidates=nearby_sites(x,z)
        if ident in saved:
            from itertools import chain
            candidates=chain([saved[ident]],candidates)
        for x,z in candidates:
            bounds=[[x,4. if fit.get('estateGrade') else 0.,z-size[2]/2],size]
            visual=visual_bounds(fit,x,z)
            if not east_of_road(terrain,visual) or not available(terrain,bounds,occupied) or not available(terrain,visual,occupied,1.5):continue
            paths=entrance_paths(bounds,visual,fit,walk)
            if fit.get('estateGrade') and terrain is not None:
                cx=x+size[0]/2
                drive=[cx-17.084,z-12.15]
                # Find a usable road-side connection rather than crossing
                # another house or forcing the estate to an old tiny parcel.
                routes=[]
                # Approach the original uphill drive from its open west
                # end, with a curved turn outside the villa's front lawn.
                for offset in ((11.,9.,8.) if fit.get('garageAdaptation') else (0.,)):
                    if offset:
                        turn=[drive[0]-offset,drive[1]+7.]
                        tail=[turn,[turn[0]+1.,drive[1]+3.],
                              [turn[0]+3.5,drive[1]+.8],[turn[0]+6.,drive[1]],drive]
                    else:turn=drive;tail=[drive]
                    for road in terrain.doc.get('roads',()):
                        target=list(closest_point(turn,road['points']))
                        if offset and target[1]<turn[1]+3.:continue
                        dist=math.dist(turn,target)
                        if dist<.1:continue
                        edge=[target[i]+(turn[i]-target[i])*(road['width']/2-.15)/dist for i in range(2)]
                        path={'kind':'driveway','width':3.3,'points':[edge,*tail]}
                        if all(available(None,box,occupied,.1) for box in path_segments(path)):routes.append((dist+11.-offset,path))
                if not routes:continue
                paths=[min(routes,key=lambda q:q[0])[1]]
                # Short pedestrian spur along the original front lawn.
                paths.append({'kind':'entrance','width':1.65,'points':[drive,[cx-11.,z-12.15],[cx-10.,z]]})
            path_boxes=[box for p in paths for box in (path_segments(p) if fit.get('garageAdaptation') else [path_bounds(p)])]
            # Do not route an entrance across someone else's home, yard,
            # road construction or a saved player structure.
            if any(not available(None,box,occupied,.10) for box in path_boxes):continue
            occupied.extend([visual,*path_boxes])
            yield {'id':ident,'kind':'house','label':['Wohnhaus Holzdeck','Wohnhaus Terrasse','Wohnhaus Modern'][i],'variant':4+i,'modelKey':key,
                   'fit':{k:v for k,v in fit.items() if k!='estateGrade'},'side':-1,'bounds':bounds,'visualBounds':visual,'estatePaths':paths,'hp':100}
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
            'modelHash':profile['nativeHash'],'position':[x,0,z],'hp':100,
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
