#!/usr/bin/env python3
"""Offline authoring only: Blender 4.3.2 decimation, posed-scan fitted rig and original gait.
Run: python scripts/prepare_blonde_npc.py source.glb bundled-npcs/npc-26.glb
Requires Blender, numpy, Pillow; runtime builds use only the committed GLB.
"""
import copy
import hashlib
import io
import json
import math
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
import numpy as np
from PIL import Image
from prepare_player_avatars import GLB, aim, inv, mul, unit, quat_axis, X, Y, Z, IDENTITY

SOURCE_SHA='e7bb747052bd0ca8409f100329a3e3934bf1f6faaa5390b7eedba32ee033bb33'

# Landmarks measured on the supplied asymmetric standing scan, Y-up, +Z front.
# No T-pose assumption, especially for the elbow, bent knee and high heels.
BONES={
 'Hips':(None,(-.027,1.105,-.015)),
 'Spine':('Hips',(-.045,1.23,-.025)),
 'Spine1':('Spine',(-.067,1.37,-.018)),
 'Spine2':('Spine1',(-.074,1.50,-.006)),
 'Neck':('Spine2',(-.077,1.605,.010)),
 'Head':('Neck',(-.070,1.66,.018)),
}
for side,points in {
 'Left':[(.014,1.54,.008),(.127,1.535,.008),(.208,1.29,-.018),(.249,1.127,.059),(.220,1.035,.112),
         (.072,1.06,.023),(.161,.723,.112),(.244,.202,.048),(.264,.047,.123)],
 'Right':[(-.150,1.55,-.009),(-.232,1.548,-.023),(-.276,1.292,-.043),(-.286,1.127,.049),(-.251,1.026,.108),
          (-.134,1.06,.011),(-.139,.723,.065),(-.103,.208,-.019),(-.056,.045,.066)]
}.items():
    for name,parent,p in zip(('Shoulder','Arm','ForeArm','Hand','HandMiddle1','UpLeg','Leg','Foot','ToeBase'),
        ('Spine2',side+'Shoulder',side+'Arm',side+'ForeArm',side+'Hand','Hips',side+'UpLeg',side+'Leg',side+'Foot'),points):
        BONES[side+name]=(parent,p)
BONES={k:(p,np.asarray(v,dtype=float)) for k,(p,v) in BONES.items()}
def xyz(name):return BONES[name][1]
def smooth(a,b,v):
    t=np.clip((v-a)/(b-a),0,1);return t*t*(3-2*t)
def dist_seg(pos,a,b):
    v=b-a;t=np.clip(((pos-a)@v)/np.dot(v,v),0,1)
    return np.linalg.norm(pos-(a+t[:,None]*v),axis=1)
def weights(pos,rgb):
    names=list(BONES);ix={k:i for i,k in enumerate(names)}
    x,y,z=pos.T;n=len(pos);w=np.zeros((n,len(names)))
    w[:,ix['Hips']]=1
    def blend(weight,target,t):
        return weight*(1-t[:,None])+target*t[:,None]
    def single(k):
        a=np.zeros_like(w);a[:,ix[k]]=1;return a
    for name,center,width in [('Spine',1.23,.10),('Spine1',1.37,.11),('Spine2',1.50,.10),('Neck',1.61,.045),('Head',1.66,.045)]:
        w=blend(w,single(name),smooth(center-width,center+width,y))
    # This scan's long hair stays on upper torso/head, not the arms.
    # Clothing/skin are separated using the authored atlas near touching hands.
    leg=[]
    for side in ('Left','Right'):
        a=single(side+'UpLeg')
        a=blend(a,single(side+'Leg'),1-smooth(.655,.790,y))
        a=blend(a,single(side+'Foot'),1-smooth(.235,.32,y))
        leg.append(a)
    split=smooth(-.065,.017,x)
    w=blend(w,blend(leg[1],leg[0],split),1-smooth(1.015,1.15,y))
    skin=smooth(.03,.16,(rgb[:,0]-rgb[:,2])/np.maximum(rgb[:,0],.1))
    for side in ('Left','Right'):
        shoulder,elbow,wrist,hand=(xyz(side+k) for k in ('Arm','ForeArm','Hand','HandMiddle1'))
        # Outer arm's varying X centreline, anatomical 3D distance and atlas
        # discriminate hand/denim even where the standing scan touches a thigh.
        dd=np.minimum.reduce([dist_seg(pos,shoulder,elbow),dist_seg(pos,elbow,wrist),dist_seg(pos,wrist,hand)])
        sign=1 if side=='Left' else -1
        outer=sign*(x-(-.07))
        threshold=np.interp(y,[.90,1.07,1.18,1.32,1.48,1.59,1.67],[.155,.155,.145,.145,.115,.115,.18]) if side=='Left' else np.interp(y,[.9,1.07,1.18,1.32,1.48,1.59,1.67],[.16,.16,.15,.13,.115,.105,.18])
        a=(1-smooth(.048,.092,dd))*(smooth(threshold-.030,threshold+.025,outer)+(1-smooth(1.16,1.28,y))*(1-smooth(threshold-.030,threshold+.025,outer)))
        a*=smooth(.90,.945,y)*(1-smooth(1.59,1.67,y))
        a*=1-smooth(.045,.15,-z)*smooth(1.32,1.44,y) # long back hair
        a*=skin+(1-skin)*smooth(1.28,1.41,y) # skin on hands, not jeans
        arm=single(side+'Arm')
        arm=blend(arm,single(side+'ForeArm'),1-smooth(1.245,1.355,y))
        arm=blend(arm,single(side+'Hand'),1-smooth(1.087,1.166,y))
        w=blend(w,arm,np.clip(a,0,1))
    # Equal surface positions receive equal weights even at UV seams.
    _,first,reverse=np.unique(np.round(pos,5),axis=0,return_index=True,return_inverse=True)
    w=w[first][reverse]
    ids=np.argsort(-w,axis=1)[:,:4];ws=np.take_along_axis(w,ids,axis=1);ws/=ws.sum(1,keepdims=True)
    return ids.astype(np.uint8),ws.astype('<f4')

def pose(kind,phase):
    moving=kind=='walk';t=xyz('Hips').copy();q={n:IDENTITY.copy() for n in BONES}
    wave=2*math.pi*phase
    q['Spine1']=quat_axis(X,.018 if moving else .008*math.sin(wave))
    q['Spine2']=quat_axis(Y, (.036 if moving else .014)*math.sin(wave))
    q['Head']=quat_axis(Y,-.018*math.sin(wave))
    if moving:t[1]-=.028-.009*math.cos(2*wave)
    for side,offset in [('Left',0),('Right',.5)]:
        p=(phase+offset)%1
        q[side+'Arm']=quat_axis(X,(-.15*math.cos(p*2*math.pi) if moving else .015*math.sin(wave)))
        q[side+'ForeArm']=quat_axis(X,.04+.035*math.cos(p*2*math.pi) if moving else 0)
        if not moving:continue
        hip=xyz(side+'UpLeg')+t-xyz('Hips')
        rk=xyz(side+'Leg')-xyz(side+'UpLeg')
        rf=xyz(side+'Foot')-xyz(side+'Leg');a,b=np.linalg.norm(rk),np.linalg.norm(rf)
        goal=xyz(side+'Foot').copy();support=.60
        # Preserve high-heel orientation and alternate grounded support and
        # swing. Small lateral correction brings the posed scan toward gait.
        goal[0]=hip[0]+(goal[0]-hip[0])*.68
        if p<support:goal[2]+=.235*(1-2*p/support)
        else:
            u=(p-support)/(1-support);goal[2]+=.235*(-1+2*float(smooth(0,1,u)));goal[1]+=.095*math.sin(math.pi*u)
        dv=goal-hip;length=np.linalg.norm(dv);axis=unit(dv)
        reach=np.clip(length,abs(a-b)+.003,a+b-.002);along=(a*a+reach*reach-b*b)/(2*reach)
        pole=unit(Z-axis*np.dot(axis,Z));knee=hip+axis*along+pole*math.sqrt(max(0,a*a-along*along))
        ankle=hip+axis*reach
        qa=aim(rk,knee-hip);qb=aim(rf,ankle-knee)
        q[side+'UpLeg']=qa;q[side+'Leg']=mul(inv(qa),qb);q[side+'Foot']=inv(qb)
    return t,q

def rig(source,reduced,out):
    orig=Path(source).read_bytes()
    if hashlib.sha256(orig).hexdigest()!=SOURCE_SHA:raise ValueError('Wrong source model')
    size=struct.unpack_from('<I',orig,12)[0];asset=json.loads(orig[20:20+size])['asset']
    raw=Path(reduced).read_bytes();size=struct.unpack_from('<I',raw,12)[0];doc=json.loads(raw[20:20+size]);data=raw[28+size:]
    def view(i):
        v=doc['bufferViews'][i];return data[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]
    def acc(i):
        a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']];cols={'SCALAR':1,'VEC2':2,'VEC3':3}[a['type']]
        dtype=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2'}[a['componentType']])
        return np.ndarray((a['count'],cols),dtype,buffer=data,offset=v.get('byteOffset',0)+a.get('byteOffset',0),strides=(v.get('byteStride',cols*dtype.itemsize),dtype.itemsize)).copy()
    p=doc['meshes'][0]['primitives'][0];attrs=p['attributes']
    pos=acc(attrs['POSITION']);pos[:,1]-=pos[:,1].min();uv=acc(attrs['TEXCOORD_0'])
    mat=copy.deepcopy(doc['materials'][0]);tex=doc['textures'][mat['pbrMetallicRoughness']['baseColorTexture']['index']]
    im=np.array(Image.open(io.BytesIO(view(doc['images'][tex['source']]['bufferView']))).convert('RGB'))
    ix=(uv[:,0]%1*(im.shape[1]-1)).astype(int);iy=(uv[:,1]%1*(im.shape[0]-1)).astype(int)
    joints,ws=weights(pos,im[iy,ix]/255.)
    g=GLB(asset);d=g.d;d['asset']['generator']='Second Live posed scan NPC adaptation v1';d['asset']['extras'].update(original_sha256=SOURCE_SHA,adaptation='Decimated geometry; original mapped textures resized; fitted skeletal rig plus original idle/walk clips.')
    names=list(BONES);ids={k:i for i,k in enumerate(names)}
    for name,(parent,pnt) in BONES.items():
        node={'name':name,'translation':(pnt-(xyz(parent) if parent else 0)).tolist()}
        children=[ids[k] for k,(p,_) in BONES.items() if p==name]
        if children:node['children']=children
        d['nodes'].append(node)
    d['nodes'].append({'name':'BlondeConfidence','mesh':0,'skin':0})
    d['scenes']=[{'name':'Blonde Confidence','nodes':[0,len(names)]}]
    ibm=[]
    for _,pt in BONES.values():
        m=np.eye(4,dtype='<f4');m[:3,3]=-pt;ibm.append(m.T.reshape(16))
    d['skins']=[{'name':'Humanoid','joints':list(range(len(names))),'skeleton':0,'inverseBindMatrices':g.acc(np.asarray(ibm,dtype='<f4'),'MAT4')}]
    a={'POSITION':g.acc(pos.astype('<f4'),'VEC3',target=34962,minmax=True),
       'NORMAL':g.acc(acc(attrs['NORMAL']).astype('<f4'),'VEC3',target=34962),
       'JOINTS_0':g.acc(joints,'VEC4',5121,34962),'WEIGHTS_0':g.acc(ws,'VEC4',5126,34962)}
    for k in ('TEXCOORD_0','TEXCOORD_1','TEXCOORD_2'):
        a[k]=g.acc(acc(attrs[k]).astype('<f4'),'VEC2',target=34962)
    inds=acc(doc['meshes'][0]['primitives'][0]['indices']).reshape(-1).astype('<u2')
    if len(pos)>65535 or len(inds)//3>30000:raise ValueError('Geometry budget')
    d['meshes']=[{'name':'BlondeConfidence','primitives':[{'attributes':a,'indices':g.acc(inds,'SCALAR',5123,34963),'material':0,'mode':4}]}]
    d['materials']=[mat];d['samplers']=copy.deepcopy(doc.get('samplers',[]));d['textures']=copy.deepcopy(doc['textures'])
    for img in doc['images']:
        im=Image.open(io.BytesIO(view(img['bufferView']))).convert('RGB')
        im.thumbnail((1024,1024),Image.Resampling.LANCZOS)
        buf=io.BytesIO();im.save(buf,'JPEG',quality=91,subsampling=0,optimize=True)
        d['images'].append({'bufferView':g.view(buf.getvalue()),'mimeType':'image/jpeg'})
    for kind,duration in [('idle',3.2),('walk',.96)]:
        frames=33;times=np.linspace(0,duration,frames,dtype='<f4');timing=g.acc(times,'SCALAR',minmax=True)
        samples=[pose(kind,i/(frames-1)) for i in range(frames)];samples[-1]=samples[0]
        clip={'name':kind,'channels':[],'samplers':[]}
        def channel(node,key,arr,typ):
            i=len(clip['samplers']);clip['samplers'].append({'input':timing,'output':g.acc(np.asarray(arr,dtype='<f4'),typ),'interpolation':'LINEAR'})
            clip['channels'].append({'sampler':i,'target':{'node':node,'path':key}})
        channel(0,'translation',[t for t,q in samples],'VEC3')
        for name in names:channel(ids[name],'rotation',[q[name] for t,q in samples],'VEC4')
        d['animations'].append(clip)
    g.write(Path(out));print(len(pos),'vertices',len(inds)//3,'triangles',len(names),'bones',Path(out).stat().st_size,'bytes')

if __name__=='__main__':
    source,out=map(lambda p:str(Path(p).resolve()),sys.argv[1:])
    if hashlib.sha256(Path(source).read_bytes()).hexdigest()!=SOURCE_SHA:raise SystemExit('Wrong source')
    with tempfile.TemporaryDirectory() as temp:
        reduced=str(Path(temp)/'reduced.glb')
        subprocess.run(['blender','-b','-t','4','--python',str(Path(__file__).with_name('decimate_blonde_npc.py')),'--',source,reduced],check=True)
        rig(source,reduced,out)
