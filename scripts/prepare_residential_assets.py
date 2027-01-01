"""Offline preparation of the four supplied CC-BY models (never in a game tick).

Retains source material, textures and normals, discards unreferenced UV sets and
landscape outside the surveyed parcel, and merges vertices/material batches.
Requires numpy and scipy on the asset preparation machine only.
"""
import argparse, hashlib, json, struct
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation

# Bounds in source glTF metres; anchor is the ground-floor reference.
SOURCES = {
    'residence-deck': ('double_storey_gabled_house_with_timber_deck.glb', [8.52,.36,-21.92], -90, 1., [0.9,-999,-29.4,14.4,999,-13.1]),
    'residence-terrace': ('gabled_house_with_timber_terrace.glb', [4.65,.11,-4.45], 0, 1., [-1,-999,-10,11.5,999,1.0]),
    'residence-concept': ('concept_large_double_storey_house.glb', [14.075,5.55,-30.8], 0, 1.25, [-999,-999,-999,999,999,999]),
    'football-field': ('football_field.glb', [1.32,-2.84,-35.99], 0, 1., [-24.3,-999,-51.95,26.85,999,-19.95]),
}
def read_glb(path):
    with path.open('rb') as f:
        magic,version,length=struct.unpack('<4sII',f.read(12))
        if magic!=b'glTF' or version!=2 or length!=path.stat().st_size:raise ValueError(path)
        n,t=struct.unpack('<II',f.read(8)); doc=json.loads(f.read(n))
        n,t=struct.unpack('<II',f.read(8)); data=f.read(n)
    return doc,data

def subtract_entry(vertices,lo,hi):
    triangles=vertices.reshape(-1,3,vertices.shape[1])
    candidate=np.all(triangles[:,:,:3].max(1)>lo,1)&np.all(triangles[:,:,:3].min(1)<hi,1)
    result=[triangles[~candidate].reshape(-1,vertices.shape[1])]
    def split(poly,axis,limit,sign):
        inside=[];outside=[]
        for a,b in zip(poly,poly[1:]+poly[:1]):
            da=(a[axis]-limit)*sign;db=(b[axis]-limit)*sign
            ai=da>=0;bi=db>=0
            (inside if ai else outside).append(a)
            if ai!=bi:
                q=a+(b-a)*da/(da-db);inside.append(q);outside.append(q)
        return inside,outside
    for tri in triangles[candidate]:
        poly=list(tri);pieces=[]
        for axis in range(3):
            for limit,sign in ((lo[axis],1),(hi[axis],-1)):
                if len(poly)<3:break
                poly,outside=split(poly,axis,limit,sign)
                if len(outside)>=3:pieces.extend([outside[0],outside[i],outside[i+1]] for i in range(1,len(outside)-1))
        if pieces:result.append(np.asarray(pieces).reshape(-1,vertices.shape[1]))
    return np.concatenate(result)
def prepare(key,source,out):
    filename,anchor,angle,scale,clip=SOURCES[key]
    doc,raw=read_glb(source/filename)
    outdoc={k:doc[k] for k in ('asset','materials','textures','samplers','extensionsUsed','extensionsRequired') if k in doc}
    outdoc.update(scenes=[{'nodes':[]}],scene=0,nodes=[],meshes=[],accessors=[],bufferViews=[],buffers=[],images=[])
    blob=bytearray()
    def view(data,target=None):
        blob.extend(b'\0'*(-len(blob)%4)); row={'buffer':0,'byteOffset':len(blob),'byteLength':len(data)}
        if target:row['target']=target
        blob.extend(data);outdoc['bufferViews'].append(row)
        return len(outdoc['bufferViews'])-1
    def source_array(i):
        a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']]
        dt=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[a['componentType']])
        k={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]
        return np.ndarray((a['count'],k),dt,buffer=raw,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',k*dt.itemsize),dt.itemsize))
    def accessor(a,kind,target):
        a=np.ascontiguousarray(a);row={'bufferView':view(a.tobytes(),target),'componentType':5126 if a.dtype.kind=='f' else 5125 if a.dtype.itemsize==4 else 5123,'count':len(a),'type':kind}
        if kind=='VEC3':row.update(min=a.min(0).tolist(),max=a.max(0).tolist())
        outdoc['accessors'].append(row);return len(outdoc['accessors'])-1
    for im in doc.get('images',[]):
        v=doc['bufferViews'][im['bufferView']]; start=v.get('byteOffset',0)
        outdoc['images'].append({**im,'bufferView':view(raw[start:start+v['byteLength']])})
    def texcoords(value,result):
        if isinstance(value,dict):
            if 'index' in value and isinstance(value['index'],int):result.add(value.get('texCoord',0)); result.add(value.get('extensions',{}).get('KHR_texture_transform',{}).get('texCoord',0))
            for v in value.values():texcoords(v,result)
        elif isinstance(value,list):
            for v in value:texcoords(v,result)
    rot=Rotation.from_euler('y',angle,degrees=True).as_matrix()
    batches={}; ground=[]; features={}
    # Preserve the individual sports fixtures; spatial segments of the cage
    # are individually destructible. The pitch/floor itself stays walkable.
    def walk(i,parent):
        n=doc['nodes'][i];m=np.eye(4)
        if 'matrix' in n:m=np.array(n['matrix']).reshape(4,4).T
        else:
            m[:3,:3]=Rotation.from_quat(n.get('rotation',[0,0,0,1])).as_matrix()@np.diag(n.get('scale',[1,1,1]));m[:3,3]=n.get('translation',[0,0,0])
        mat=parent@m
        if 'mesh' in n:
            for pr in doc['meshes'][n['mesh']]['primitives']:
                if pr.get('mode',4)!=4:continue
                attrs=pr['attributes'];mi=pr.get('material',0)
                pos=source_array(attrs['POSITION'])@mat[:3,:3].T+mat[:3,3]
                ids=source_array(pr['indices']).reshape(-1,3) if 'indices' in pr else np.arange(len(pos)).reshape(-1,3)
                centers=pos[ids].mean(1)
                # Keep only the actual house or pitch, rather than a second
                # surrounding landscape or incompatible embedded road network.
                ok=np.all(pos[ids]>=clip[:3],axis=(1,2))&np.all(pos[ids]<=clip[3:],axis=(1,2))
                if key=='residence-concept' and n.get('name','').startswith('Mesh682_'):continue
                if key=='residence-terrace' and n.get('name') in ('Object_27','Object_35','Object_37','Object_39'):continue
                if key=='football-field' and n.get('name') not in ('Object_9','Object_14','Object_15','Object_16'):continue
                if not np.any(ok):continue
                # Free up the actual terrace entrance leaf and keep its
                # authored shape/material as an independently moving mesh.
                labels=np.full(len(ids),'shell',dtype='<U32')
                if key=='residence-terrace' and n.get('name')=='Object_9':
                    labels[centers[:,0]<2.5]='front_door'
                if key=='football-field':
                    elevated=centers[:,1]>-2.70
                    labels[:]='pitch'
                    for j in np.nonzero(elevated)[0]:
                        x,y,z=centers[j]
                        labels[j]=f'fixture_{int((x+25)//6)}_{int((z+52)//6)}'
                ids=ids[ok];labels=labels[ok]
                used=set();texcoords(doc['materials'][mi],used)
                attributes=['POSITION','NORMAL']+[f'TEXCOORD_{j}' for j in sorted(used) if f'TEXCOORD_{j}' in attrs]
                norm=source_array(attrs['NORMAL'])@np.linalg.inv(mat[:3,:3])@rot.T
                norm/=np.maximum(np.linalg.norm(norm,axis=1)[:,None],1e-10)
                coords=(pos-anchor)@rot.T*scale; coords[:,1]+=.15 if key!='football-field' else .04
                if key=='residence-concept':
                    node=n.get('name','')
                    group=node.split('_')[0]
                    if group in ('Mesh1','Mesh675','Mesh678','Mesh680','Mesh681','Mesh220','Mesh221','Mesh228','Mesh4'):
                        # Exact source surface triangles, projected onto the
                        # exterior parcel; exclude vertical faces/undersides.
                        tris=coords[ids]
                        normal=np.cross(tris[:,1]-tris[:,0],tris[:,2]-tris[:,0])
                        valid=(normal[:,1]>.00001)&(normal[:,1]>np.hypot(normal[:,0],normal[:,2])*.35)
                        if group=='Mesh4':valid&=(tris[:,:,1].max(1)<=.16)&(tris[:,:,2].min(1)>2.0)
                        ground.extend(tris[valid].tolist())
                    # The villa's two front stairways are authored in
                    # architectural meshes, not in the grass/drive nodes.
                    front=coords[ids]
                    valid=(front[:,:,1].max(1)<=.25)&(front[:,:,2].min(1)>2.)&(front[:,:,2].max(1)<12.5)
                    front=front[valid]
                    if len(front):
                        nrm=np.cross(front[:,1]-front[:,0],front[:,2]-front[:,0])
                        ground.extend(front[nrm[:,1]>.00001].tolist())
                    if group in ('Mesh223','Mesh224','Mesh680','Mesh221','Mesh228','Mesh230'):
                        features.setdefault(group,[]).append(coords[ids].reshape(-1,3))
                data=np.column_stack([coords,norm,*[source_array(attrs[a]) for a in attributes[2:]]]).astype('<f4')
                if len(ids)>1800 and key!='football-field':
                    # Tiny ornamental facets can share a vertex in a 15 mm
                    # spatial cell without affecting the building silhouette.
                    # Keep normal edges and referenced UV seams in separate cells.
                    q=data.copy();q[:,:3]=np.round(q[:,:3]/.015);q[:,3:6]=np.round(q[:,3:6]*4);q[:,6:]=np.round(q[:,6:]*16)
                    _,first,remap=np.unique(q,axis=0,return_index=True,return_inverse=True)
                    data=data[first];ids=remap[ids]
                    keep=(ids[:,0]!=ids[:,1])&(ids[:,0]!=ids[:,2])&(ids[:,1]!=ids[:,2])
                    ids=ids[keep];labels=labels[keep]
                if np.linalg.det(mat[:3,:3])<0:ids=ids[:,[0,2,1]]
                for label in np.unique(labels):
                    batches.setdefault((label,mi,tuple(attributes)),[]).append(data[ids[labels==label].reshape(-1)])
        for j in n.get('children',[]):walk(j,mat)
    for i in doc['scenes'][doc.get('scene',0)]['nodes']:walk(i,np.eye(4))
    fixture_bounds={};count=0
    for (name,mi,attrs),arrs in sorted(batches.items()):
        a=np.concatenate(arrs)
        if key=='residence-concept':
            # The central recessed original entry is behind a closed terrace
            # railing/glazing run. Cut a 1.05 m clear corridor, down to
            # the threshold and only across the selected aperture.
            a=subtract_entry(a,[-.54,.18,1.82],[.54,2.14,8.35])
        # Exact stairwell apertures for the newly surveyed upper slab.
        if key=='residence-terrace':
            a=subtract_entry(a,[2.65,2.89,-3.10],[3.75,3.23,1.20])
        if key=='residence-concept':
            a=subtract_entry(a,[3.0,2.06,-4.50],[4.10,2.28,-.80])
        if not len(a):continue
        # Exact-scale weld, retaining seams in UV and normals. No texture
        # resolution reduction. Only sub-millimetre numeric noise is rounded.
        quant=a.copy();quant[:,:3]=np.round(quant[:,:3],4);quant[:,3:]=np.round(quant[:,3:],5)
        _,first,inverse=np.unique(quant,axis=0,return_index=True,return_inverse=True)
        a=a[first];idx=inverse.reshape(-1,3)
        idx=idx[(idx[:,0]!=idx[:,1])&(idx[:,0]!=idx[:,2])&(idx[:,1]!=idx[:,2])]
        _,unique=np.unique(np.sort(idx,axis=1),axis=0,return_index=True);idx=idx[np.sort(unique)]
        if not len(idx):continue
        mapping={};offset=0
        for attribute in attrs:
            size=3 if attribute in ('POSITION','NORMAL') else 2
            mapping[attribute]=accessor(a[:,offset:offset+size],f'VEC{size}',34962);offset+=size
        ai=accessor(idx.reshape(-1).astype('<u2' if len(a)<=65535 else '<u4'),'SCALAR',34963)
        mesh=len(outdoc['meshes']);outdoc['meshes'].append({'primitives':[{'attributes':mapping,'indices':ai,'material':mi}]})
        j=len(outdoc['nodes']);outdoc['nodes'].append({'name':name if name!='shell' else f'shell_{mi}_{j}','mesh':mesh});outdoc['scenes'][0]['nodes'].append(j)
        if name.startswith('fixture_'):
            b=a[:,:3].min(0);e=a[:,:3].max(0)
            if name in fixture_bounds:b=np.minimum(b,fixture_bounds[name][0]);e=np.maximum(e,fixture_bounds[name][1])
            fixture_bounds[name]=[b,e]
        count+=len(idx)
    outdoc['buffers']=[{'byteLength':len(blob)}]
    js=json.dumps(outdoc,separators=(',',':')).encode();js+=b' '*(-len(js)%4);blob.extend(b'\0'*(-len(blob)%4))
    target=out/(key+'-png.glb')
    with target.open('wb') as f:
        f.write(struct.pack('<4sIIII',b'glTF',2,28+len(js)+len(blob),len(js),0x4e4f534a));f.write(js);f.write(struct.pack('<II',len(blob),0x004e4942));f.write(blob)
    print(key,'triangles',count,'bytes',target.stat().st_size,flush=True)
    extra={}
    if key=='residence-concept':
        from scipy.ndimage import distance_transform_edt
        # A quarter-metre surface cache is built offline, not during rendering
        # or world ticks. The surrounding skirt blends the surveyed yard to
        # the game terrain. Preserve authored architectural heights.
        step=.25; x0,z0=-25.,-30.; nx,nz=149,201
        grade=np.full((nz,nx),np.nan)
        for tri in np.asarray(ground):
            a,c,d=tri; u=c-a;v=d-a;det=u[0]*v[2]-u[2]*v[0]
            if abs(det)<1e-10:continue
            for j in range(max(0,int(np.ceil((tri[:,2].min()-z0)/step))),min(nz-1,int(np.floor((tri[:,2].max()-z0)/step)))+1):
                for i in range(max(0,int(np.ceil((tri[:,0].min()-x0)/step))),min(nx-1,int(np.floor((tri[:,0].max()-x0)/step)))+1):
                    xx=x0+i*step-a[0];zz=z0+j*step-a[2]
                    f=(xx*v[2]-zz*v[0])/det;g=(u[0]*zz-u[2]*xx)/det
                    if f>=-1e-7 and g>=-1e-7 and f+g<=1.0000001:
                        h=a[1]+f*u[1]+g*v[1]+4.
                        grade[j,i]=max(grade[j,i],h) if np.isfinite(grade[j,i]) else h
        assert np.isfinite(grade).sum()>5000
        dist,idx=distance_transform_edt(~np.isfinite(grade),return_indices=True)
        filled=grade[tuple(idx)]
        # Keep the lower storey free of terrain; upper courtyard and garage
        # are at their authored elevations. The interior slabs are separate.
        zz,xx=np.meshgrid(z0+np.arange(nz)*step,x0+np.arange(nx)*step,indexing='ij')
        inside=(abs(xx)<8.6)&(zz>-7.1)&(zz<4.2)
        filled[inside]=np.minimum(filled[inside],3.98)
        # Grade naturally toward the front/rear/sides, never onto the road.
        fade=np.clip(1-dist*step/3.,0,1)
        filled=np.maximum(0,filled)*fade
        # Base heights under the main structure and garage, where source
        # landscaping intentionally has openings.
        filled[inside]=3.98
        # Both authored side stairways rise ~1.8 m from the front path.
        # The raster grades the sub-tread surface; the GLB retains the
        # original treads, railings and all material details.
        stair=(np.abs(np.abs(xx)-2.5)<=.45)&(zz>=5.2)&(zz<=8.4)
        filled[stair]=np.clip(4.12-(zz[stair]-5.2)*.64,2.31,4.12)
        extra={'estateGrade':{'origin':[x0,z0],'step':step,'size':[nx,nz],
               'heights':np.rint(filled*100).astype(int).reshape(-1).tolist()},
               'features':{name:[np.concatenate(rows).min(0).round(3).tolist(),np.concatenate(rows).max(0).round(3).tolist()] for name,rows in features.items()}}
    return {**extra,'file':target.name,'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),'bytes':target.stat().st_size,'provider':'local-licensed','fixtures':[{ 'node':k,'bounds':[b.round(4).tolist(),np.maximum(.05,e-b).round(4).tolist()]} for k,(b,e) in sorted(fixture_bounds.items())]}
def main():
    parser=argparse.ArgumentParser();parser.add_argument('source',type=Path);parser.add_argument('output',type=Path);args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    records=[prepare(k,args.source,args.output) for k in SOURCES]
    (args.output/'manifest.json').write_text(json.dumps({'format':'residential-expansion-v1','files':records},indent=2)+'\n')
if __name__=='__main__':main()
