#!/usr/bin/env python3
"""Verify and stage the five local player GLBs on Debian and Docker."""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import sys

SOURCE_SHA = '9a100318dba219ed83cd6f3cbf0ceb6fc5535d935c7420b0c899df114b7110f9'
IDENTITIES = ('jason','johnson','lucia','franklin','tommy')
CLIPS = {'idle','walk','run','crouch','crouchwalk'}
REQUIRED = {'Hips','Spine','Spine1','Spine2','Head'} | {
    side+part for side in ('Left','Right') for part in
    ('Arm','ForeArm','Hand','UpLeg','Leg','Foot','ToeBase','HandMiddle1','HandThumb1')
}
def require(ok,message):
    if not ok: raise ValueError(message)

def verify(raw,entry):
    ident=entry['id']
    require(len(raw)==entry['size'] and len(raw)<1024*1024 and
            hashlib.sha256(raw).hexdigest()==entry['sha256'],'Avatar pin mismatch: '+ident)
    require(struct.unpack_from('<4sII',raw)==(b'glTF',2,len(raw)),'Invalid GLB: '+ident)
    n,tag=struct.unpack_from('<I4s',raw,12)
    require(tag==b'JSON' and n%4==0 and n<=len(raw)-20,'Invalid GLB JSON chunk')
    d=json.loads(raw[20:20+n])
    meta=d['asset']['extras']
    require(entry['label']==meta['source_mesh'].split('_')[0].capitalize(),'Avatar label does not match source mesh: '+ident)
    require(meta['original_sha256']==SOURCE_SHA and 'CC-BY-4.0' in meta['license'] and
            meta['source_mesh'].split('_')[0].lower()==ident,'Source attribution mismatch')
    require(len(d['skins'])==len(d['meshes'])==len(d['images'])==1,'Unexpected avatar assembly')
    require(not any('uri' in obj for key in ('images','buffers') for obj in d[key]),'External resource')
    require('EXT_meshopt_compression' in d['extensionsRequired'],'Missing mesh compression')
    require(REQUIRED.issubset({d['nodes'][j]['name'] for j in d['skins'][0]['joints']}),'Avatar rig mismatch')
    require(len(d['skins'][0]['joints'])==52,'Avatar joint count')
    require({a['name'] for a in d['animations']}==CLIPS,'Avatar clips missing')
    prim=d['meshes'][0]['primitives'][0];attrs=prim['attributes']
    require({'POSITION','NORMAL','TEXCOORD_0','JOINTS_0','WEIGHTS_0'}<=set(attrs),'Invalid skin attributes')
    ntri=d['accessors'][prim['indices']]['count']//3
    require(ntri==entry['triangles'] and ntri<=17000,'Avatar triangle budget')
    return d

def bundle(source,target,catalog):
    source,target=Path(source),Path(target)
    manifest=json.loads(Path(catalog).read_text('utf8'));models=manifest['models']
    require(manifest['format']=='second-live-player-avatars-v1' and
            tuple(m['id'] for m in models)==IDENTITIES and
            [m['index'] for m in models]==list(range(21,26)),'Avatar catalog order')
    for entry in models:
        require(entry['file']=='player-'+entry['id']+'.glb' and entry['customPlayer'] is True,'Avatar catalog path')
        verify((source/entry['file']).read_bytes(),entry)
    licence=(source/'LICENSE.txt').read_bytes()
    require(SOURCE_SHA.encode() in licence and b'CC BY 4.0' in licence,'Avatar license missing')
    target.mkdir(parents=True,exist_ok=True)
    for name in [m['file'] for m in models]:
        tmp=target/(name+'.tmp');shutil.copyfile(source/name,tmp);tmp.replace(target/name)
    tmp=target/'player-avatars-LICENSE.txt.tmp';tmp.write_bytes(licence);tmp.replace(target/'player-avatars-LICENSE.txt')
    print(f'Player avatars: {len(models)} verified local models, {sum(m["size"] for m in models)} bytes',flush=True)
    return models

if __name__=='__main__':
    bundle(*sys.argv[1:])
