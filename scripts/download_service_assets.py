#!/usr/bin/env python3
"""Download fixed, freely redistributable service GLBs at build time."""
import hashlib
import json
import struct
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen, HTTPRedirectHandler, build_opener
from urllib.parse import urlsplit

TEVY = 'https://tevy.dev/models/'
ASSETS = {
    'fuel': (TEVY+'fuel-station/v2/lod0.glb', TEVY+'fuel-station', 'Tevy'),
    'workshop': (TEVY+'workshop-building/v2/lod0.glb', TEVY+'workshop-building', 'Tevy'),
    'hospital': (TEVY+'hospital-building/v2/lod1.glb', TEVY+'hospital-building', 'Tevy'),
    'ambulance': (TEVY+'ambulance/v1/lod0.glb', TEVY+'ambulance', 'Tevy'),
    'tow-truck': ('https://cdn.3dassets.dev/assets/13967/v1/model.glb',
                  'https://3dassets.dev/assets/long-haul-trucking-and-truck-stop-flatbed-recovery-69db164c', '3D Assets'),
}
# All four city shells are separately versioned and keep their original UVs.
WORLD_ASSETS = {
    'house-a': (TEVY+'village-house/v2/lod0.glb', TEVY+'village-house', 'Tevy'),
    'house-b': (TEVY+'red-cottage/v2/lod0.glb', TEVY+'red-cottage', 'Tevy'),
    'shop-a': (TEVY+'supermarket-shell/v2/lod0.glb', TEVY+'supermarket-shell', 'Tevy'),
    'shop-b': (TEVY+'village-shop/v2/lod0.glb', TEVY+'village-shop', 'Tevy'),
    'traffic-light': (TEVY+'traffic-light/v1/lod0.glb', TEVY+'traffic-light', 'Tevy'),
    'street-lamp': (TEVY+'street-lamp/v1/lod1.glb', TEVY+'street-lamp', 'Tevy'),
}
LIMIT = 12*1024*1024
HOSTS = {'tevy.dev','www.tevy.dev','cdn.3dassets.dev'}

def allowed(url):
    p=urlsplit(url)
    return p.scheme=='https' and p.hostname in HOSTS and not p.username and not p.password and p.port in (None,443)

class SafeRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not allowed(newurl):raise ValueError('Unapproved redirect')
        return super().redirect_request(req,fp,code,msg,headers,newurl)

def validate(raw):
    if not 32<=len(raw)<=LIMIT or struct.unpack_from('<4sII',raw)!=(b'glTF',2,len(raw)):
        raise ValueError('Expected bounded GLB 2.0')
    n,tag=struct.unpack_from('<I4s',raw,12)
    if tag!=b'JSON' or n%4 or n>len(raw)-20:raise ValueError('Invalid GLB JSON')
    doc=json.loads(raw[20:20+n])
    if doc.get('asset',{}).get('version')!='2.0' or not doc.get('scenes') or not doc.get('meshes'):
        raise ValueError('Empty or invalid GLB')
    if any('uri' in entry for key in ('images','buffers') for entry in doc.get(key,[])):
        raise ValueError('External resource not allowed')
    if 'KHR_draco_mesh_compression' in doc.get('extensionsUsed',[])+doc.get('extensionsRequired',[]):
        raise ValueError('Draco unsupported')
    offset=20+n;binary=0
    while offset<len(raw):
        if offset+8>len(raw):raise ValueError('Truncated chunk')
        size,kind=struct.unpack_from('<I4s',raw,offset);offset+=8
        if size%4 or offset+size>len(raw):raise ValueError('Invalid chunk')
        if kind==b'BIN\x00':binary+=size
        offset+=size
    if not doc.get('buffers') or not 0<doc['buffers'][0].get('byteLength',0)<=binary:
        raise ValueError('Missing embedded buffer')
    for b in doc['buffers'][1:]:
        if not b.get('extensions',{}).get('EXT_meshopt_compression',{}).get('fallback'):
            raise ValueError('Additional buffer unsupported')
    for view in doc.get('bufferViews',[]):
        e=view.get('extensions',{}).get('EXT_meshopt_compression')
        if e and (e.get('buffer')!=0 or not 0<=e.get('byteOffset',0)<=binary or
                  not 0<e.get('byteLength',0)<=binary-e.get('byteOffset',0) or
                  not 0<e.get('count',0)*e.get('byteStride',0)<=48*1024*1024):
            raise ValueError('Meshopt budget exceeded')
    triangles=0
    for m in doc['meshes']:
        for p in m.get('primitives',[]):
            if p.get('mode',4)!=4:continue
            i=p.get('indices',p.get('attributes',{}).get('POSITION'))
            if i is not None:triangles+=doc['accessors'][i]['count']//3
    if not 1<=triangles<=180000:raise ValueError('Geometry budget exceeded')
    return triangles

def item(root,key,spec):
    url,page,author=spec
    name=key+'.glb';dest=root/name;tmp=root/(name+'.tmp')
    last_error=''
    for attempt in range(3):
        try:
            if not allowed(url):raise ValueError('Unexpected URL')
            with build_opener(SafeRedirect()).open(Request(url,headers={'User-Agent':'SecondLive/0.15.47 asset-build','Referer':page}),timeout=20) as res:
                if not allowed(res.geturl()):raise ValueError('Unexpected download host')
                raw=res.read(LIMIT+1)
            tris=validate(raw)
            tmp.write_bytes(raw);tmp.replace(dest)
            print('Service asset:',name,tris,'triangles',flush=True)
            return {'file':name,'source':url,'page':page,'author':author,'license':'CC0-1.0',
                    'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'triangles':tris},None
        except Exception as exc:
            last_error=str(exc)[:240]
            tmp.unlink(missing_ok=True)
            print('Service asset retry:',key,attempt+1,last_error,flush=True)
            if attempt<2:time.sleep(attempt+1)
    dest.unlink(missing_ok=True)
    return None,{'model':key,'stage':'download','error':last_error}

def main(folder,assets=ASSETS,kind='service'):
    root=Path(folder);root.mkdir(parents=True,exist_ok=True)
    records=[];errors=[]
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs=[pool.submit(item,root,key,spec) for key,spec in assets.items()]
        for job in jobs:
            record,error=job.result()
            if record:records.append(record)
            if error:errors.append(error)
    manifest={'format':kind+'-source-v1','files':records,'errors':errors,'expected':list(assets)}
    temp=root/'manifest.json.tmp';temp.write_text(json.dumps(manifest,indent=2),'utf8');temp.replace(root/'manifest.json')
    print(f'{kind} downloads: {len(records)}/{len(assets)}',flush=True)

if __name__=='__main__':
    main(sys.argv[1])
    if len(sys.argv)>2:main(sys.argv[2],WORLD_ASSETS,'world')
