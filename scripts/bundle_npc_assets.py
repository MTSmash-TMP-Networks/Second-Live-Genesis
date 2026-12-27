"""Install optional, licensed humanoid GLBs without changing player avatars."""
import hashlib
import json
import re
import struct
import sys
from pathlib import Path

MAX=16*1024*1024
BONES=('hips','spine','head','leftarm','leftforearm','lefthand','rightarm','rightforearm','righthand',
       'leftupleg','leftleg','leftfoot','rightupleg','rightleg','rightfoot')

def validate(data):
    if not 32<=len(data)<=MAX or struct.unpack_from('<4sII',data)!=(b'glTF',2,len(data)):
        raise ValueError('Expected GLB 2.0')
    n,tag=struct.unpack_from('<I4s',data,12)
    if tag!=b'JSON' or n%4 or 20+n>len(data):raise ValueError('Invalid GLB JSON')
    doc=json.loads(data[20:20+n])
    if not all(doc.get(k) for k in ('skins','nodes','meshes','scenes','animations','buffers')):
        raise ValueError('Missing rig or animation')
    if any('uri' in v for k in ('buffers','images') for v in doc.get(k,[])):
        raise ValueError('External resource')
    if any(x in doc.get('extensionsUsed',[])+doc.get('extensionsRequired',[]) for x in
           ('KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu')):
        raise ValueError('Export uncompressed PNG/JPEG/WebP GLB')
    if any(i.get('mimeType') not in ('image/png','image/jpeg','image/webp') for i in doc.get('images',[])):
        raise ValueError('Unsupported image type')
    clips={re.sub(r'[^a-z0-9]','',a.get('name','').lower()) for a in doc['animations']}
    if not {'idle','walk'}<=clips:raise ValueError('Native Idle and Walk clips required')
    joints={j for skin in doc['skins'] for j in skin.get('joints',[])}
    names={re.sub(r'[^a-z0-9]','',doc['nodes'][j].get('name','').lower()) for j in joints}
    if not all(any(n==b or n.endswith('mixamorig'+b) for n in names) for b in BONES):
        raise ValueError('Incompatible humanoid bone names')
    triangles=0
    for m in doc['meshes']:
        for p in m.get('primitives',[]):
            i=p.get('indices',p.get('attributes',{}).get('POSITION'))
            if i is not None:triangles+=doc['accessors'][i]['count']//3
    if not 1<=triangles<=80000:raise ValueError('NPC geometry budget exceeded')
    offset=20+n;binary=0
    while offset<len(data):
        if offset+8>len(data):raise ValueError('Truncated chunk')
        size,kind=struct.unpack_from('<I4s',data,offset);offset+=8
        if size%4 or offset+size>len(data):raise ValueError('Invalid chunk')
        if kind==b'BIN\x00':binary+=size
        offset+=size
    if len(doc['buffers'])!=1 or not 0<doc['buffers'][0].get('byteLength',0)<=binary:
        raise ValueError('Invalid embedded buffer')
    return triangles

def main(folder,dest,bundled=None):
    out=Path(dest);out.mkdir(parents=True,exist_ok=True)
    records=[];seen=set()
    roots=[(Path(folder),False)]
    if bundled is not None:roots.append((Path(bundled),True))
    for root,required in roots:
        try:
            manifest=json.loads((root/'manifest.json').read_text('utf8')) if required or (root/'manifest.json').is_file() else {}
            if not isinstance(manifest,dict) or not isinstance(manifest.get('models',[]),list):
                raise ValueError('Invalid NPC manifest')
            entries=manifest.get('models',[])
            if required and len(entries)!=1:raise ValueError('Missing bundled NPC')
        except (ValueError,OSError) as exc:
            if required:raise
            print('Optional NPC manifest ignored:',exc,flush=True);continue
        for e in entries[:20]:
            try:
                if not isinstance(e,dict):raise ValueError('Invalid manifest entry')
                number=e.get('model');name=e.get('file')
                if type(number) is not int or (number!=26 if required else not 1<=number<=20) or number in seen:
                    raise ValueError('Invalid NPC slot')
                if name!=f'npc-{number:02d}.glb':raise ValueError('Unexpected GLB filename')
                if e.get('license') not in ('CC0-1.0','CC-BY-4.0','owned','licensed') or not e.get('source') or not e.get('author'):
                    raise ValueError('Explicit licence, source and author required')
                if e['license']=='licensed' and (not isinstance(e.get('permission'),str) or not e['permission'].strip()):
                    raise ValueError('Explicit operator permission record required')
                scope=e.get('scope','village')
                if required:
                    if scope!='village-addon':raise ValueError('Invalid bundled NPC scope')
                elif scope not in ('village','village-event') or scope=='village-event' and number!=9:
                    raise ValueError('Invalid NPC override scope')
                path=root/name
                if path.is_symlink() or not path.is_file() or path.stat().st_size>MAX:raise ValueError('Missing or oversized GLB')
                data=path.read_bytes();tris=validate(data);digest=hashlib.sha256(data).hexdigest()
                if e.get('sha256')!=digest:raise ValueError('SHA-256 mismatch')
                if required and (tris>30000 or len(data)>4*1024*1024):raise ValueError('Bundled NPC budget exceeded')
                file=f'npc-{number:02d}-{digest[:12]}.glb'
                (out/file).write_bytes(data);seen.add(number)
                records.append({**{k:e[k] for k in ('model','license','source','author')},'scope':scope,'file':file,
                                'size':len(data),'sha256':digest,'triangles':tris,
                                **{k:e[k] for k in ('title','adaptation','license_url') if k in e}})
                print('NPC model ready:',file,flush=True)
            except Exception as exc:
                if required:raise
                print('Optional NPC ignored:',exc,flush=True)
    if bundled is not None:
        (out/'npc-addons-LICENSE.txt').write_text((Path(bundled)/'LICENSE.txt').read_text('utf8'),'utf8')
    (out/'npc-overrides.json').write_text(json.dumps({'format':'npc-overrides-v1','models':records},indent=2),'utf8')
    print(f'Optional NPC models: {len(records)}; Rocketbox remains the default.',flush=True)

if __name__=='__main__':main(*sys.argv[1:])

