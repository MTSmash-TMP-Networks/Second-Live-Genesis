"""Measured original hospital object ownership and maintenance metadata.

Furniture and door assemblies keep their original authored geometry.  Their
server hit shapes, walking collision and repair state belong to the same part;
structural module geometry is kept separate from those removable objects.
"""
import math
import re


def validate_module_damage(module, asset, valid_box, contains_box):
    """Reject unbounded or ambiguous source-node ownership in build profiles."""
    profile=module.get('damage')
    if profile is None:
        return
    if not isinstance(profile,dict) or not isinstance(profile.get('objects'),list) or len(profile['objects'])>48:
        raise ValueError('Invalid hospital damage ownership: '+asset)
    def groups(rows,empty=False):
        if not isinstance(rows,list) or not (0 if empty else 1)<=len(rows)<=144:
            raise ValueError('Invalid hospital damage collider budget: '+asset)
        for g in rows:
            if not isinstance(g,dict) or not valid_box(g.get('bounds')) or not isinstance(g.get('pieces'),list) or not g['pieces'] or len(g['pieces'])>12000:
                raise ValueError('Invalid hospital damage collider: '+asset)
            if any(not isinstance(p,dict) or not valid_box(p.get('bounds')) or not contains_box(g['bounds'],p['bounds'],.0001) for p in g['pieces']):
                raise ValueError('Invalid hospital damage piece: '+asset)
        return sum(len(g['pieces']) for g in rows)
    count=groups(profile.get('static'),empty=True)
    ids=set();names=set();doors=set()
    expected={d['name'] for d in module.get('doors',[])}
    for obj in profile['objects']:
        if not isinstance(obj,dict):
            raise ValueError('Invalid hospital damage object: '+asset)
        ident=obj.get('id');nodes=obj.get('nodes')
        if not isinstance(ident,str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,100}',ident) or ident in ids or obj.get('kind') not in ('furniture','door'):
            raise ValueError('Invalid hospital damage object identity: '+asset)
        if not isinstance(nodes,list) or not 1<=len(nodes)<=64 or any(not isinstance(name,str) or not name or len(name)>160 or name in names for name in nodes) or len(set(nodes))!=len(nodes):
            raise ValueError('Ambiguous hospital original node ownership: '+asset)
        ids.add(ident);names.update(nodes)
        if obj['kind']=='door':doors.add(ident)
        for state in ('closed','open'):
            count+=groups(obj.get(state))
            full=module[state]
            low=[min(g['bounds'][0][i] for g in full) for i in range(3)]
            high=[max(g['bounds'][0][i]+g['bounds'][1][i] for g in full) for i in range(3)]
            envelope=[low,[high[i]-low[i] for i in range(3)]]
            if any(not contains_box(envelope,g['bounds'],.25) for g in obj[state]):
                raise ValueError('Hospital object collision outside measured module: '+asset)
    if doors!=expected or count>30000:
        raise ValueError('Hospital damage ownership does not cover original doors: '+asset)
    for state in ('closed','open'):
        owned=profile['static']+[g for obj in profile['objects'] for g in obj[state]]
        if owned!=module[state]:
            raise ValueError('Hospital damage collision disagrees with verified walking profile: '+asset)


def compound_shape(groups, transform):
    """Keep the measured small pieces rather than filling an object's AABB."""
    pieces=[{**p,'bounds':transform(p['bounds'])} for g in groups for p in g['pieces']]
    if not pieces:
        raise ValueError('Hospital object requires measured collision pieces')
    low=[min(p['bounds'][0][i] for p in pieces) for i in range(3)]
    high=[max(p['bounds'][0][i]+p['bounds'][1][i] for p in pieces) for i in range(3)]
    return {'bounds':[low,[round(high[i]-low[i],5) for i in range(3)]], 'pieces':pieces}


def split_structure_cells(parts, size=1.):
    """Keep a shot local without changing the union of measured surfaces.

    Asset collision banks group large rooms/columns to make loading cheap.
    Those broad groups are not a useful unit of destruction. Clip their
    original pieces into stable metre cells; furniture and doors retain
    their authored object ownership. Older column, storey and room saves
    remain fallbacks until an individual cell is saved.
    """
    result=[]
    for part in parts:
        structural=(part.get('nativeShell') or part.get('hospitalStructure') or
                    part['id'].startswith('hospital-interior:'))
        if (not structural or not part.get('solid') or part.get('asset') or
                part.get('furniture') or part.get('doorLeaf') or part.get('damageCell')):
            result.append(part);continue
        origin,extent=part['bounds']
        if max(extent)<=size+.00001:
            result.append(part);continue
        cells={}
        for piece in part.get('pieces') or [{'bounds':part['bounds']}]:
            b,s=piece['bounds']
            lo=[max(0,math.floor((b[i]-origin[i]+.000001)/size)) for i in range(3)]
            hi=[max(lo[i],math.floor((b[i]+s[i]-origin[i]-.000001)/size)) for i in range(3)]
            for x in range(lo[0],hi[0]+1):
                for y in range(lo[1],hi[1]+1):
                    for z in range(lo[2],hi[2]+1):
                        index=(x,y,z)
                        low=[max(b[i],origin[i]+index[i]*size) for i in range(3)]
                        high=[min(b[i]+s[i],origin[i]+(index[i]+1)*size) for i in range(3)]
                        if any(high[i]-low[i]<=.000001 for i in range(3)):continue
                        cells.setdefault(index,[]).append({**piece,'bounds':[
                            [round(v,5) for v in low],[round(high[i]-low[i],5) for i in range(3)]]})
        legacy=list(dict.fromkeys([part['id'],*part.get('legacyDamageIds',()),
                                  *([part['legacyDamageId']] if part.get('legacyDamageId') else [])]))
        for index,pieces in sorted(cells.items()):
            low=[min(p['bounds'][0][i] for p in pieces) for i in range(3)]
            high=[max(p['bounds'][0][i]+p['bounds'][1][i] for p in pieces) for i in range(3)]
            result.append({**part,'id':part['id']+':cell-'+'-'.join(map(str,index)),
                           'damageCell':True,'legacyDamageIds':legacy,'legacyDamageId':part['id'],
                           'bounds':[low,[round(high[i]-low[i],5) for i in range(3)]],'pieces':pieces})
    return result


def partition_facade(parts):
    """Give adjoining flat hospital walls the same shot prisms as village houses.

    Retain the saved cell IDs. Only repartition coplanar rectangles completely
    covered by measured solids. Corners, thin trim, stairs and openings keep
    their precise piece geometry. The client receives these same polygons.
    """
    from village_structure import clip
    from wall_damage import site

    planes={}
    for part in parts:
        if not part.get('nativeShell') or not part.get('damageCell'):continue
        b,d=part['bounds']
        axis=0 if d[0]<d[2] else 2
        u=2-axis
        if d[axis]>.45 or min(d[u],d[1])<.35:continue
        pieces=part['pieces']
        # The native voxelizer emits a disjoint cover. Never bridge a gap.
        if any(q.get('poly') for q in pieces) or abs(sum(math.prod(q['bounds'][1]) for q in pieces)-math.prod(d))>1.e-7:continue
        key=(part['legacyDamageId'],axis,b[axis],d[axis])
        planes.setdefault(key,{})[(b[u],b[1])]=part

    for (_,axis,_,_),tiles in planes.items():
        u=2-axis
        # Find rectangular patches without crossing a storey or a window.
        for x,y in sorted(tiles,key=lambda point:point[::-1]):
            if (x,y) not in tiles:continue
            columns=[]
            right=x
            height=tiles[x,y]['bounds'][1][1]
            while (right,y) in tiles:
                d=tiles[right,y]['bounds'][1]
                if d[1]!=height:break
                columns.append((right,d[u]))
                right=round(right+d[u],5)
            top=y
            rows=[]
            while (x,top) in tiles:
                h=tiles[x,top]['bounds'][1][1]
                if not all((a,top) in tiles and tiles[a,top]['bounds'][1][u]==w and
                           tiles[a,top]['bounds'][1][1]==h for a,w in columns):break
                rows.append((top,h))
                top=round(top+h,5)
            patch=[]
            nx,ny=len(columns),len(rows)
            wall={'axis':0,'s':[nx,ny,1],'cols':nx,'rows':ny}
            for j,(b,h) in enumerate(rows):
                for i,(a,w) in enumerate(columns):
                    part=tiles.pop((a,b))
                    # Use the same deterministic jitter as village walls,
                    # scaled to the local width of partial edge tiles.
                    sx,sy=site(wall,i,j)
                    patch.append((part,(a+(sx-i+nx/2)*w,b+(sy-j+ny/2)*h)))
            if len(patch)<2:continue
            for part,(px,py) in patch:
                poly=[(x,y),(right,y),(right,top),(x,top)]
                for _,(qx,qy) in patch:
                    if (px,py)!=(qx,qy):
                        poly=clip(poly,(qx-px,qy-py),(qx*qx+qy*qy-px*px-py*py)/2)
                poly=[[round(a,6),round(b,6)] for a,b in poly]
                low,size=(v[:] for v in part['bounds'])
                for idx,dim in enumerate((u,1)):
                    low[dim]=min(p[idx] for p in poly)
                    size[dim]=max(p[idx] for p in poly)-low[dim]
                part['bounds']=[low,size]
                part['pieces']=[{'bounds':part['bounds'],'axes':[u,1,axis],'poly':poly}]


def split_shell_storeys(station, profile):
    """Give each measured exterior storey its own HP without changing solids.

    Older verified shell banks grouped an entire tall column into one part.
    Split those exact pieces at the measured floor heights at runtime, so an
    installed bank needs no asset download or geometry rebuild. Keep the old
    identity only as a persistence fallback until a new cell is first saved.
    """
    if not station or not profile:
        return
    levels=profile['layout'].get('levels',())
    if len(levels)<2:
        return
    heights=[round(station['origin'][1]+height,5) for height in levels]
    parts=[]
    for part in station['parts']:
        if not part.get('nativeShell') or 'repairStorey' in part:
            parts.append(part);continue
        for storey,floor in enumerate(heights):
            bottom=heights[storey] if storey else -math.inf
            top=heights[storey+1] if storey+1<len(heights) else math.inf
            pieces=[]
            for piece in part.get('pieces',()):
                b,s=piece['bounds'];low=max(bottom,b[1]);high=min(top,b[1]+s[1])
                if high-low<=.000001:
                    continue
                pieces.append({**piece,'bounds':[[b[0],round(low,5),b[2]],
                              [s[0],round(high-low,5),s[2]]]})
            if not pieces:
                continue
            low=[min(p['bounds'][0][i] for p in pieces) for i in range(3)]
            high=[max(p['bounds'][0][i]+p['bounds'][1][i] for p in pieces) for i in range(3)]
            bounds=[low,[round(high[i]-low[i],5) for i in range(3)]]
            parts.append({**part,'id':part['id']+':storey-'+str(storey),
                          'legacyDamageId':part['id'],'repairStorey':storey,
                          'floorHeight':floor,'bounds':bounds,'pieces':pieces,
                          'repairSurface':bounds[1][1]<=.31})
    station['parts']=parts


def module_objects(module, row, transform):
    """Return live damage rows plus private closed/open shape variants.

    An older measured bank without object ownership remains usable, retaining
    its complete original static collision until the bank is rebuilt.
    """
    profile=module.get('damage')
    if not profile:
        return [],{}
    parts=[];shapes={}
    for obj in profile['objects']:
        ident=row['id']+':'+obj['id']
        variants={state:compound_shape(obj[state],transform) for state in ('closed','open')}
        part={'id':ident,'kind':'hospital-interior','object':obj['id'],'nodes':obj['nodes'][:],
              'hospitalModule':row['id'],'hospitalDamage':True,'building':'hospital',
              'hp':100,'stage':0,'solid':True,'constructionTile':True,'cabinTile':True,
              'furniture':obj['kind']=='furniture','doorLeaf':obj['kind']=='door',
              **variants['closed']}
        parts.append(part);shapes[ident]=variants
    return parts,shapes


def repair_metadata(part, station, profile, preferred=None):
    """Bind repairs to a measured route on the object's actual storey.

    This metadata is only an approach suggestion.  The worker must still
    perform ordinary collision-checked walking and its final local approach.
    """
    if not station or not profile:
        return
    layout=profile['layout'];origin=station['origin'];levels=layout['levels']
    if not levels:
        return
    b,s=part['bounds'];routes=layout['routes']
    # Furniture and slabs are approached from their base.  A tall facade tile
    # may span several storeys, so use its centre to select a nearby storey.
    reference=b[1]+(s[1]/2 if part.get('nativeShell') else 0.)-origin[1]
    # A ceiling-mounted theatre lamp belongs to the room below it, even
    # when its mesh is geometrically closer to the next storey's floor.
    if preferred in routes and routes[preferred]:reference=routes[preferred][-1][1]
    floor=part.get('repairStorey')
    if floor is None:
        floor=min(range(len(levels)),key=lambda i:abs(levels[i]-reference))
    # The entrance canopy extends beyond the first-floor walking surface.
    # Use the forecourt if even the nearest edge is beyond repair reach.
    # Keep the original damage cell, storey and collision geometry intact.
    if floor==1 and part.get('nativeShell') and layout.get('bounds'):
        start,size=layout['bounds']
        if b[2]>origin[2]+start[2]+size[2]+1.45:
            part.update(repairFloor=0,floorHeight=round(origin[1]+levels[0],5))
            part.pop('repairRoute',None)
            return
    eligible=[key for key,path in routes.items()
        if path and abs(path[-1][1]-levels[floor])<.25]
    if not eligible:
        return
    def distance(key):
        return min(math.hypot(max(b[0]-origin[0]-p[0],0.,p[0]-b[0]+origin[0]-s[0]),
                              max(b[2]-origin[2]-p[2],0.,p[2]-b[2]+origin[2]-s[2]))
                   for p in routes[key] if abs(p[1]-levels[floor])<.25)
    route=preferred if preferred in eligible else min(eligible,key=distance)
    part.update(repairFloor=floor,floorHeight=round(origin[1]+levels[floor],5),repairRoute=route)


def measured_repair_route(part, station, profile):
    if not station or not profile:
        return []
    path=profile['layout']['routes'].get(part.get('repairRoute'),[])
    return [[round(v+station['origin'][i],5) for i,v in enumerate(p)] for p in path]
