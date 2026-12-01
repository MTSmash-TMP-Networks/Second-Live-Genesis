#!/usr/bin/env python3
"""Verify the built game's actual HTTP asset delivery, not merely fixtures."""
import argparse
import hashlib
import json
import struct
import time
from urllib.request import urlopen

BANKS={
    'service-models': {'fuel','workshop','hospital','ambulance','tow-truck'},
    'world-models': {'house-a','house-b','shop-a','shop-b','traffic-light','street-lamp'},
}
MAX=80*1024*1024

def require(condition,message):
    if not condition:raise RuntimeError(message)

def get_json(url):
    with urlopen(url,timeout=20) as r:
        require(r.status==200 and r.headers.get_content_type()=='application/json',url+' is not JSON')
        return json.load(r)

def check(base,revision=None):
    base=base.rstrip('/')
    health=get_json(base+'/api/health')
    require(health.get('ok') is True,'Game health not OK')
    if revision:require(health.get('revision')==revision,'Wrong running revision')
    failures=[]
    for bank,keys in BANKS.items():
        url=base+'/assets/polyhaven/'+bank+'/'
        manifest=get_json(url+'manifest.json')
        require(manifest.get('format')==bank+'-v1','Invalid '+bank+' manifest format')
        records=manifest.get('files',[])
        names=[f.get('file') for f in records]
        require(len(names)==len(set(names)),'Duplicate '+bank+' entries')
        expected={k+'-png.glb' for k in keys}
        require(set(names)<=expected,'Unexpected '+bank+' filename')
        require(manifest.get('ready')==len(records),'Inconsistent '+bank+' ready count')
        for record in records:
            name=record['file'];size=record.get('bytes')
            require(type(size) is int and 28<=size<=MAX,'Invalid asset size '+name)
            with urlopen(url+name,timeout=45) as r:
                require(r.status==200 and r.headers.get_content_type()=='model/gltf-binary','Wrong asset content type '+name)
                header=r.read(12)
                require(len(header)==12 and struct.unpack('<4sII',header)==(b'glTF',2,size),'Invalid GLB header '+name)
                digest=hashlib.sha256(header);remaining=size-12
                while remaining:
                    data=r.read(min(1024*1024,remaining))
                    require(bool(data),'Truncated '+name)
                    digest.update(data);remaining-=len(data)
                require(not r.read(1),'Extra bytes in '+name)
                require(digest.hexdigest()==record.get('sha256'),'Checksum mismatch '+name)
            print('HTTP GLB verified:',bank,name,size,flush=True)
        missing=expected-set(names)
        if missing:
            failures.append(bank+': '+', '.join(sorted(missing)))
            print('Manifest errors:',json.dumps(manifest.get('errors',[]),ensure_ascii=False),flush=True)
    require(not failures,'Missing required city/service model downloads: '+'; '.join(failures))
    print('All 11 city and service GLBs delivered with matching hashes.',flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--base',default='http://127.0.0.1:8765')
    parser.add_argument('--revision')
    args=parser.parse_args()
    for attempt in range(30):
        try:
            get_json(args.base.rstrip('/')+'/api/health')
            break
        except Exception:
            if attempt==29:raise
            time.sleep(2)
    check(args.base,args.revision)
