#!/usr/bin/env python3
"""Offline adaptation of the five supplied player meshes (no external downloads).

Requires NumPy and Pillow. Preserve the supplied mesh topology, texture UVs and
identity. Fit a small named humanoid rig and bake original in-place motion.
The original file remains unchanged. This is not part of the production build.
"""
import copy
import hashlib
import io
import json
import math
from pathlib import Path
import struct
import sys

import numpy as np
from PIL import Image

SOURCE_SHA = '9a100318dba219ed83cd6f3cbf0ceb6fc5535d935c7420b0c899df114b7110f9'
# Per-mesh anatomical landmarks in metres, measured in the original T-pose.
# hipY, kneeY, ankleY, hipX, kneeX, ankleX, shoulderX/Y/Z,
# elbowX/Y/Z, wristX/Y/Z, knuckleX, finger Z centres (thumb to pinky).
FITS = {
 'jason':    (.91,.48,.105,.115,.132,.16, .19,1.425,-.045, .472,1.405,-.061, .718,1.404,-.054, .842, (.012,-.008,-.034,-.061,-.085)),
 'johnson':  (.90,.48,.105,.115,.135,.15, .185,1.435,-.055, .454,1.417,-.053, .701,1.412,-.023, .819, (.067,.042,.011,-.019,-.046)),
 'lucia':    (.92,.47,.105,.105,.123,.14, .16,1.438,-.026, .429,1.412,-.015, .662,1.414,.027, .772, (.097,.081,.055,.028,.010)),
 'franklin': (.90,.48,.105,.115,.127,.153,.187,1.445,-.055, .448,1.423,-.058, .695,1.423,-.042, .812, (.034,.024,-.004,-.027,-.054)),
 'tommy':    (.91,.48,.105,.115,.139,.15, .20,1.416,-.062, .471,1.394,-.076, .715,1.393,-.068, .835, (.013,-.012,-.038,-.064,-.096)),
}
NAMES = ('Thumb','Index','Middle','Ring','Pinky')

def smooth(a,b,x):
    t=max(0.,min(1.,(x-a)/(b-a)))
    return t*t*(3-2*t)

def blend(a,b,t):
    result={k:(1-t)*v for k,v in a.items()}
    for k,v in b.items(): result[k]=result.get(k,0)+t*v
    return result

def unit(v):
    return v/max(1e-12,np.linalg.norm(v))

def quat_axis(axis, angle):
    return np.array([*(unit(np.asarray(axis))*math.sin(angle/2)),math.cos(angle/2)])

def mul(a,b):
    return np.array([*(a[3]*b[:3]+b[3]*a[:3]+np.cross(a[:3],b[:3])),a[3]*b[3]-np.dot(a[:3],b[:3])])

def inv(q):
    return np.array([-q[0],-q[1],-q[2],q[3]])

def rot(q,v):
    return np.asarray(v)+2*np.cross(q[:3],np.cross(q[:3],v)+q[3]*v)

def aim(a,b):
    a,b=unit(a),unit(b);d=np.dot(a,b)
    if d < -.99999:
        return quat_axis(np.cross(a,[1,0,0]) if abs(a[0])<.9 else np.cross(a,[0,1,0]),math.pi)
    return unit(np.array([*np.cross(a,b),1+d]))

IDENTITY=np.array([0.,0.,0.,1.])
X,Y,Z=np.eye(3)

def rig_fit(fit,points):
    hy,ky,ay,hx,kx,ax,sx,sy,sz,ex,ey,ez,wx,wy,wz,knuckles,digits=fit
    bones={}
    def add(name,parent,p):
        bones[name]=(parent,np.asarray(p,dtype=float))
    add('Hips',None,(0,hy,0))
    add('Spine','Hips',(0,hy+.13,0))
    add('Spine1','Spine',(0,1.19,-.015))
    add('Spine2','Spine1',(0,1.34,-.035))
    add('Neck','Spine2',(0,1.51,-.015))
    add('Head','Neck',(0,1.57,.015))
    for side,sign in [('Left',1),('Right',-1)]:
        def limb(name,parent,x,y,z): add(side+name,parent if parent in ('Hips','Spine2') else side+parent,(sign*x,y,z))
        limb('Shoulder','Spine2',sx*.48,sy+.015,sz)
        limb('Arm','Shoulder',sx,sy,sz)
        limb('ForeArm','Arm',ex,ey,ez)
        limb('Hand','ForeArm',wx,wy,wz)
        # Separate finger segments permit the existing prop/hand IK to curl
        # the supplied original fingers. The thumb has a diagonal base.
        end=float(np.max(np.abs(points[:,0])))
        for finger,z in zip(NAMES,digits):
            if finger=='Thumb': start=wx+.035;tip=knuckles+.035
            else:
                start=knuckles-.018
                tip=end-{'Index':.008,'Middle':0,'Ring':.016,'Pinky':.045}[finger]
            for i,t in enumerate((0,.48,.79),1):
                limb('Hand'+finger+str(i),'Hand' if i==1 else 'Hand'+finger+str(i-1),
                     start+(tip-start)*t,wy-.012,z if finger!='Thumb' else wz+(z-wz)*(.42+.58*t))
        limb('UpLeg','Hips',hx,hy-.035,0)
        limb('Leg','UpLeg',kx,ky,.005)
        limb('Foot','Leg',ax,ay,-.035)
        limb('ToeBase','Foot',ax,.035,.09)
    return bones

def skin_weights(points,fit,bones):
    hy,ky,ay,hx,kx,ax,sx,sy,sz,ex,ey,ez,wx,wy,wz,knuckles,digits=fit
    ids={k:i for i,k in enumerate(bones)}
    joints=np.zeros((len(points),4),np.uint8);weights=np.zeros((len(points),4),np.float32)
    for i,(px,y,z) in enumerate(points):
        x=abs(px);side='Left' if px>=0 else 'Right'
        # Torso, neck and head use a continuous chain (same weights on UV seams).
        body={'Hips':1.}
        for name,center,width in [('Spine',hy+.13,.13),('Spine1',1.19,.12),('Spine2',1.34,.10),('Neck',1.51,.045),('Head',1.57,.045)]:
            body=blend(body,{name:1.},smooth(center-width,center+width,y))
        # The two lower legs are independent; only blend across the pelvis
        # above the inner thigh, not across the separation between the legs.
        leg={}
        for s in ('Left','Right'):
            w={s+'UpLeg':1.}
            w=blend(w,{s+'Leg':1.},1-smooth(ky-.075,ky+.075,y))
            w=blend(w,{s+'Foot':1.},1-smooth(ay-.055,ay+.055,y))
            w=blend(w,{s+'ToeBase':1.},(1-smooth(.045,.13,y))*smooth(.035,.135,z))
            if s=='Left': leg=w
            else:
                centerWidth=.012+.052*smooth(hy-.18,hy+.04,y)
                leg=blend(w,leg,smooth(-centerWidth,centerWidth,px))
        body=blend(body,leg,1-smooth(hy-.14,hy+.09,y))
        arm={side+'Arm':1.}
        arm=blend(arm,{side+'ForeArm':1.},smooth(ex-.065,ex+.065,x))
        arm=blend(arm,{side+'Hand':1.},smooth(wx-.045,wx+.045,x))
        if x>wx+.024:
            # Select the actual digit from the measured hand plane. Blend
            # through the knuckles instead of stretching palm vertices.
            thumb=(z>digits[1]+(digits[0]-digits[1])*.55 and x<knuckles+.047)
            finger='Thumb' if thumb else min(NAMES[1:],key=lambda n:abs(z-digits[NAMES.index(n)]))
            prefix=side+'Hand'+finger
            a,b,c=(abs(bones[prefix+str(j)][1][0]) for j in (1,2,3))
            fingerWeight={prefix+'1':1.}
            fingerWeight=blend(fingerWeight,{prefix+'2':1.},smooth(b-.018,b+.018,x))
            fingerWeight=blend(fingerWeight,{prefix+'3':1.},smooth(c-.014,c+.014,x))
            arm=blend(arm,fingerWeight,smooth(a-.020,a+.022,x))
        influence=smooth(sx-.055,sx+.085,x)*smooth(sy-.18,sy-.085,y)*(1-smooth(sy+.09,sy+.15,y))
        result=blend(body,arm,influence)
        best=sorted(result.items(),key=lambda kv:kv[1],reverse=True)[:4]
        total=sum(v for _,v in best)
        for j,(k,v) in enumerate(best):
            joints[i,j]=ids[k];weights[i,j]=v/total
    return joints,weights

def poses(bones,kind,phase):
    # All clips use the same local T-pose bone axes; no animation source is
    # copied from another game. Walking runs in place; world translation is
    # owned by the existing game server.
    moving=kind in ('walk','run','crouchwalk')
    crouch=kind in ('crouch','crouchwalk')
    run=kind=='run'
    q={name:IDENTITY.copy() for name in bones}
    t=bones['Hips'][1].copy()
    if crouch: t[1]-=.30
    elif moving: t[1]-=(.085 if run else .045)
    if moving: t[1]+=(.018 if run else .012)*math.cos(4*math.pi*phase)
    q['Spine1']=quat_axis(X,.17 if crouch else .10 if run else .025)
    q['Spine2']=quat_axis(Y,(.045 if moving else .009)*math.sin(2*math.pi*phase))
    q['Head']=quat_axis(X,-.09 if crouch else -.055 if run else 0)
    for side,sign,offset in [('Left',1,0),('Right',-1,.5)]:
        p=(phase+offset)%1
        # Upper arm lowered from T-pose, then swing in the sagittal plane.
        swing=(.63 if run else .30)*math.cos(2*math.pi*p) if moving else .025*math.sin(phase*2*math.pi)
        down=quat_axis(Z,-sign*(1.34 if crouch else 1.43))
        q[side+'Arm']=mul(quat_axis(X,swing-.13 if crouch else swing),down)
        # Elbow local axes are the original T-pose axes, not a bent bind pose.
        q[side+'ForeArm']=quat_axis(Y,-sign*(.88 if run else .42 if crouch else .18+.12*(1+math.cos(2*math.pi*p)) if moving else .10))
        for finger in NAMES:
            for j in (1,2,3):
                q[side+'Hand'+finger+str(j)]=quat_axis(Z,-sign*(.12 if finger=='Thumb' else .23 if run else .11))
        if not moving and not crouch: continue
        hip=bones[side+'UpLeg'][1]+t-bones['Hips'][1]
        restK=bones[side+'Leg'][1]-bones[side+'UpLeg'][1]
        restF=bones[side+'Foot'][1]-bones[side+'Leg'][1]
        a,b=np.linalg.norm(restK),np.linalg.norm(restF)
        goal=bones[side+'Foot'][1].copy()
        if moving:
            support=.58 if not run else .48
            stride=.40 if run else .25 if not crouch else .16
            lift=.22 if run else .12 if not crouch else .075
            if p<support: goal[2]+=stride*(1-2*p/support)
            else:
                u=(p-support)/(1-support)
                goal[2]+=stride*(-1+2*smooth(0,1,u));goal[1]+=lift*math.sin(math.pi*u)
        if crouch: goal[2]+=.085
        delta=goal-hip;length=float(np.linalg.norm(delta));axis=unit(delta)
        reach=np.clip(length,abs(a-b)+.004,a+b-.004)
        along=(a*a+reach*reach-b*b)/(2*reach)
        pole=unit(Z-axis*np.dot(axis,Z))
        knee=hip+axis*along+pole*math.sqrt(max(0,a*a-along*along))
        ankle=hip+axis*reach
        qa=aim(restK,knee-hip);qb=aim(restF,ankle-knee)
        q[side+'UpLeg']=qa;q[side+'Leg']=mul(inv(qa),qb)
        q[side+'Foot']=inv(qb)
    return t,q

class GLB:
    def __init__(self,source_asset):
        self.binary=bytearray()
        self.d={'asset':copy.deepcopy(source_asset),'scene':0,'scenes':[],'nodes':[],
                'meshes':[],'skins':[],'materials':[],'textures':[],'images':[],
                'samplers':[],'animations':[],'accessors':[],'bufferViews':[],'buffers':[]}
        self.d['asset']['generator']='Second Live player avatar preparation v1'
    def view(self,data,target=None):
        self.binary.extend(b'\0'*(-len(self.binary)%4))
        v={'buffer':0,'byteOffset':len(self.binary),'byteLength':len(data)}
        if target:v['target']=target
        self.binary.extend(data);self.d['bufferViews'].append(v);return len(self.d['bufferViews'])-1
    def acc(self,arr,kind,component=5126,target=None,minmax=False,normalized=False):
        arr=np.ascontiguousarray(arr)
        v={'bufferView':self.view(arr.tobytes(),target),'componentType':component,'count':len(arr),'type':kind}
        if normalized:v['normalized']=True
        if minmax:v.update(min=arr.min(axis=0).reshape(-1).tolist(),max=arr.max(axis=0).reshape(-1).tolist())
        self.d['accessors'].append(v);return len(self.d['accessors'])-1
    def write(self,p):
        self.binary.extend(b'\0'*(-len(self.binary)%4));self.d['buffers']=[{'byteLength':len(self.binary)}]
        payload=json.dumps(self.d,separators=(',',':'),ensure_ascii=True).encode();payload+=b' '*(-len(payload)%4)
        head=struct.pack('<4sII',b'glTF',2,28+len(payload)+len(self.binary))
        p.write_bytes(head+struct.pack('<I4s',len(payload),b'JSON')+payload+struct.pack('<I4s',len(self.binary),b'BIN\0')+self.binary)

def prepare(source,output):
    raw=Path(source).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=SOURCE_SHA:raise ValueError('Unexpected original source')
    n=struct.unpack_from('<I',raw,12)[0];doc=json.loads(raw[20:20+n]);data=raw[28+n:]
    def view(i):
        v=doc['bufferViews'][i];return data[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']]
    def accessor(i):
        a=doc['accessors'][i];v=doc['bufferViews'][a['bufferView']]
        cols={'SCALAR':1,'VEC2':2,'VEC3':3}[a['type']]
        dtype=np.dtype({5126:'<f4',5125:'<u4',5123:'<u2'}[a['componentType']])
        return np.ndarray((a['count'],cols),dtype,buffer=data,offset=v.get('byteOffset',0)+a.get('byteOffset',0),
                          strides=(v.get('byteStride',cols*dtype.itemsize),dtype.itemsize)).copy()
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    for mesh in doc['meshes']:
        ident=mesh['name'].split('_')[0].lower();fit=FITS[ident];p=mesh['primitives'][0];attrs=p['attributes']
        pos=accessor(attrs['POSITION'])*.01
        bones=rig_fit(fit,pos);joints,weights=skin_weights(pos,fit,bones)
        g=GLB(doc['asset']);d=g.d;names=list(bones);ids={k:i for i,k in enumerate(names)}
        d['asset']['extras'].update(source_mesh=mesh['name'],original_sha256=SOURCE_SHA,
             adaptation='Second Live: original mesh isolated, scaled, rigged, weighted and animated; texture compressed.')
        for name,(parent,xyz) in bones.items():
            translation=xyz-(bones[parent][1] if parent else 0)
            node={'name':name,'translation':translation.tolist()}
            children=[ids[k] for k,(p,_) in bones.items() if p==name]
            if children:node['children']=children
            d['nodes'].append(node)
        d['nodes'].append({'name':ident,'mesh':0,'skin':0})
        d['scenes']=[{'name':ident,'nodes':[0,len(names)]}]
        ibm=[]
        for _,xyz in bones.values():
            m=np.eye(4,dtype='<f4');m[:3,3]=-xyz;ibm.append(m.T.reshape(16))
        d['skins']=[{'name':'Humanoid','joints':list(range(len(names))),'skeleton':0,
                     'inverseBindMatrices':g.acc(np.asarray(ibm,dtype='<f4'),'MAT4')}]
        attributes={
          'POSITION':g.acc(pos.astype('<f4'),'VEC3',target=34962,minmax=True),
          'NORMAL':g.acc(accessor(attrs['NORMAL']).astype('<f4'),'VEC3',target=34962),
          'TEXCOORD_0':g.acc(accessor(attrs['TEXCOORD_0']).astype('<f4'),'VEC2',target=34962),
          'JOINTS_0':g.acc(joints,'VEC4',5121,34962),
          'WEIGHTS_0':g.acc(weights,'VEC4',5126,34962)}
        indices=accessor(p['indices']).reshape(-1).astype('<u2')
        d['meshes']=[{'name':ident,'primitives':[{'attributes':attributes,'indices':g.acc(indices,'SCALAR',5123,34963),'material':0,'mode':4}]}]
        mat=copy.deepcopy(doc['materials'][p['material']]);tex=doc['textures'][mat['pbrMetallicRoughness']['baseColorTexture']['index']]
        im=Image.open(io.BytesIO(view(doc['images'][tex['source']]['bufferView']))).convert('RGB')
        im.thumbnail((1024,1024),Image.Resampling.LANCZOS)
        image=io.BytesIO();im.save(image,'JPEG',quality=90,subsampling=0,optimize=True)
        mat['pbrMetallicRoughness']['baseColorTexture']['index']=0
        d['materials']=[mat];d['textures']=[{'sampler':0,'source':0}];d['samplers']=[doc['samplers'][tex['sampler']]]
        d['images']=[{'bufferView':g.view(image.getvalue()),'mimeType':'image/jpeg'}]
        for kind,duration in [('idle',3.2),('walk',1.12),('run',.69),('crouch',2.4),('crouchwalk',1.35)]:
            frames=25
            times=np.linspace(0,duration,frames,dtype='<f4');timing=g.acc(times,'SCALAR',minmax=True)
            samples=[poses(bones,kind,i/(frames-1)) for i in range(frames)]
            # Force exact closing frame, avoiding tiny discontinuities.
            samples[-1]=samples[0]
            clip={'name':kind,'channels':[],'samplers':[]}
            def channel(node,key,arr,typ):
                i=len(clip['samplers'])
                clip['samplers'].append({'input':timing,'output':g.acc(np.asarray(arr,dtype='<f4'),typ),'interpolation':'LINEAR'})
                clip['channels'].append({'sampler':i,'target':{'node':node,'path':key}})
            channel(0,'translation',[t for t,q in samples],'VEC3')
            for name in names:
                channel(ids[name],'rotation',[q[name] for t,q in samples],'VEC4')
            d['animations'].append(clip)
        path=output/(ident+'.glb');g.write(path)
        print(ident,len(pos),len(indices)//3,len(names),path.stat().st_size,flush=True)

if __name__=='__main__':
    prepare(*sys.argv[1:])
