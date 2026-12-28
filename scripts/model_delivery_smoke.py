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
    'world-models': {'house-a','house-b','shop-a','shop-b','traffic-light','street-lamp','prop-shelf','prop-checkout','prop-chiller','prop-fridge-row','prop-workbench','prop-wheelchair','construction-frame','construction-excavator','construction-fence','construction-cabin','hotel-radiator','hotel-tv-stand','hospital-ward','hospital-theatre','hospital-reception','hospital-corridor','hospital-corridor-doors','hospital-corridor-tee','hospital-stairs'},
}
PREMIUM={'boxy-off-roader','grand-tourer','luxury-suv','mid-engine-supercar','muscle-coupe','mustang-fastback'}
MAX=80*1024*1024

def require(condition,message):
    if not condition:raise RuntimeError(message)

def get_json(url):
    with urlopen(url,timeout=20) as r:
        require(r.status==200 and r.headers.get_content_type()=='application/json',url+' is not JSON')
        return json.load(r)

def check(base,revision=None,require_premium=False):
    base=base.rstrip('/')
    health=get_json(base+'/api/health')
    require(health.get('ok') is True,'Game health not OK')
    if revision:require(health.get('revision')==revision,'Wrong running revision')
    # Validate exactly the URL the WebAudio client uses, including its
    # cache-busting query. A valid file inside Docker is not enough.
    audio_url=base+'/assets/vehicle-audio/'
    audio=get_json(audio_url+'manifest.json')
    require(audio.get('format')=='vehicle-audio-v2','Invalid vehicle audio HTTP manifest')
    sounds={a['name']:a for a in audio.get('assets',[])}
    require({'driving','tyre'}<=sounds.keys(),'Missing mandatory real audio')
    for key,record in sounds.items():
        name=record['file'];size=record['bytes']
        require(name==key+'.wav' and 44<=size<=1500000,'Invalid audio record '+key)
        with urlopen(audio_url+name+'?v='+record['sha256'][:16],timeout=30) as resp:
            require(resp.status==200 and resp.headers.get_content_type()=='audio/wav','Wrong audio MIME '+key)
            raw=resp.read(size+1)
        require(len(raw)==size and raw[:4]==b'RIFF' and raw[8:12]==b'WAVE' and hashlib.sha256(raw).hexdigest()==record['sha256'],'Audio HTTP hash '+key)
        print('HTTP vehicle WAV verified:',key,size,flush=True)
    print('All',len(sounds),'recorded vehicle WAVs delivered through HTTP.',flush=True)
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
    print('All 30 city, construction, hotel, hospital, furniture and service GLBs delivered with matching hashes.',flush=True)
    # Catch delivery and cache-policy regressions before launching Chromium.
    profile_url=base+'/assets/polyhaven/hospital-interior-profile.json'
    with urlopen(profile_url,timeout=20) as r:
        require(r.status==200 and r.headers.get_content_type()=='application/json','Hospital layout HTTP MIME')
        require('no-store' in r.headers.get('Cache-Control',''),'Hospital layout must not be stale across updates')
        hospital=json.load(r)
    layout=hospital.get('layout',{})
    require(hospital.get('format')=='second-live-hospital-interior-v1' and layout.get('verified') is True,'Unverified hospital layout delivered')
    world=get_json(base+'/assets/polyhaven/world-models/manifest.json')
    hashes={r['file']:r['sha256'] for r in world['files']}
    modules=hospital.get('modules',{})
    expected={'hospital-ward','hospital-theatre','hospital-reception','hospital-corridor','hospital-corridor-doors','hospital-corridor-tee','hospital-stairs'}
    require(set(modules)==expected,'Incomplete hospital module profile')
    require(all(m.get('nativeHash')==hashes.get(k+'-png.glb') for k,m in modules.items()),'Hospital geometry profile does not match delivered assets')
    require(len(layout.get('levels',[]))==6 and {'entry','ward-0','ward-1','theatre-0','theatre-1','reception'}<=set(layout.get('routes',{})),'Incomplete hospital walking routes')
    print('HTTP hospital layout verified against all seven original GLB hashes.',flush=True)
    vegetation_url=base+'/assets/polyhaven/vegetation/'
    vegetation=get_json(vegetation_url+'manifest.json')
    kinds={'grass','tall','meadow','reeds','cattails','bush','juniper','hedge','daisies','poppies','lily'}
    require(vegetation.get('format')=='vegetation-meshopt-png-v2' and vegetation.get('ready')==len(kinds),'Incomplete vegetation manifest')
    records=[r for r in vegetation.get('files',[]) if r.get('kind')]
    require(len(records)==len(kinds) and {r['kind'] for r in records}==kinds and set(vegetation.get('models',{}))==kinds,'Incomplete vegetation bank')
    for record in records:
        kind=record['kind'];name=kind+'-png.glb';size=record.get('bytes')
        require(record.get('file')==name and record.get('license')=='CC0-1.0' and record.get('lod')==1 and type(size) is int and 28<=size<=MAX,'Invalid plant record: '+kind)
        require(vegetation['models'][kind]=='/assets/polyhaven/vegetation/'+name,'Invalid plant path '+kind)
        with urlopen(vegetation_url+name,timeout=45) as r:
            require(r.status==200 and r.headers.get_content_type()=='model/gltf-binary','Plant MIME: '+name)
            raw=r.read(size+1)
        require(len(raw)==size and struct.unpack_from('<4sII',raw)==(b'glTF',2,size) and hashlib.sha256(raw).hexdigest()==record['sha256'],'Plant HTTP hash: '+name)
        print('HTTP vegetation GLB verified:',kind,record['asset_id'],size,flush=True)
    print('All 11 vegetation GLBs delivered with matching hashes.',flush=True)
    premium=get_json(base+'/assets/polyhaven/premium-vehicles/manifest.json')
    require(premium.get('format')=='second-live-premium-vehicles-v2','Invalid primary vehicle bank')
    from bundle_premium_vehicles import SLOTS,inspect_glb
    from pathlib import Path
    pins=json.loads((Path(__file__).resolve().parents[1]/'optional-vehicles/fleet/manifest.json').read_text())
    PINS={f'{model}-lod{lod}-png.glb':(slug,lod,pins[model]['sha256'][lod])
          for model,slug in SLOTS.items() for lod in (0,1)}
    rows=premium.get('files',[])
    names=[r.get('file') for r in rows]
    require(len(names)==len(set(names))==premium.get('ready')==len(PINS) and set(names)==set(PINS),'Incomplete primary vehicle bank')
    require(set(premium.get('profiles',{}))==PREMIUM,'Missing measured vehicle profiles')
    for row in rows:
        name=row['file'];slug,lod,digest=PINS[name]
        model=name.rsplit('-lod',1)[0];size=row.get('bytes')
        require(row.get('model')==model and row.get('asset_id')==slug and row.get('version')==1
                and row.get('lod')==lod and row.get('source_sha256')==digest and row.get('source','').startswith('https://sketchfab.com/3d-models/')
                and row.get('provider')=='Sketchfab' and row.get('license')==('CC-BY-NC-SA-4.0' if slug.startswith('golf') else 'CC-BY-4.0'),'Primary source identity mismatch: '+name)
        require(type(size) is int and 32<=size<=MAX and len(row.get('source_sha256',''))==64,'Invalid primary source record')
        with urlopen(base+'/assets/polyhaven/premium-vehicles/'+name,timeout=45) as r:
            require(r.status==200 and r.headers.get_content_type()=='model/gltf-binary','Vehicle MIME: '+name)
            raw=r.read(size+1)
        require(len(raw)==size and hashlib.sha256(raw).hexdigest()==row['sha256'],'Vehicle HTTP hash: '+name)
        require(inspect_glb(raw,lod=lod)==row['triangles'],'Vehicle geometry: '+name)
        print('HTTP primary vehicle verified:',name,flush=True)
    missing=set()
    service=get_json(base+'/assets/polyhaven/service-models/manifest.json')
    tow=next((r for r in service['files'] if r['file']=='tow-truck-png.glb'),{})
    preferred_tow=tow.get('provider') in ('vinish','local-licensed') and not tow.get('degraded')
    print('Premium originals:',5-len(missing),'/ 5; recovery source:',tow.get('provider',tow.get('author','unknown')),flush=True)
    if missing or not preferred_tow:
        message='Preferred assets missing: '+', '.join(sorted(missing))+(' / detailed recovery truck' if not preferred_tow else '')
        print(message,flush=True)
        if require_premium:raise RuntimeError(message)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--base',default='http://127.0.0.1:8765')
    parser.add_argument('--revision')
    parser.add_argument('--require-premium',action='store_true')
    args=parser.parse_args()
    for attempt in range(30):
        try:
            get_json(args.base.rstrip('/')+'/api/health')
            break
        except Exception:
            if attempt==29:raise
            time.sleep(2)
    check(args.base,args.revision,args.require_premium)
