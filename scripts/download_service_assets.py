#!/usr/bin/env python3
"""Download fixed, freely redistributable service GLBs at build time."""
import hashlib
import io
import re
import tempfile
import zipfile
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
    'house-a': (TEVY+'timber-frame-house/v1/lod0.glb', TEVY+'timber-frame-house', 'Tevy'),
    'house-b': (TEVY+'timber-frame-house/v1/lod0.glb', TEVY+'timber-frame-house', 'Tevy'),
    'shop-a': (TEVY+'supermarket-shell/v2/lod0.glb', TEVY+'supermarket-shell', 'Tevy'),
    'shop-b': (TEVY+'noodle-shop/v1/lod0.glb', TEVY+'noodle-shop', 'Tevy'),
    'traffic-light': (TEVY+'traffic-light/v1/lod0.glb', TEVY+'traffic-light', 'Tevy'),
    'street-lamp': (TEVY+'street-lamp/v1/lod1.glb', TEVY+'street-lamp', 'Tevy'),
    'prop-shelf': (TEVY+'grocery-shelf-run/v2/lod1.glb', TEVY+'grocery-shelf-run', 'Tevy'),
    'prop-checkout': (TEVY+'checkout-counter/v2/lod0.glb', TEVY+'checkout-counter', 'Tevy'),
    'prop-chiller': (TEVY+'multideck-dairy-chiller/v1/lod1.glb', TEVY+'multideck-dairy-chiller', 'Tevy'),
    'prop-fridge-row': (TEVY+'glass-door-fridge-row/v1/lod1.glb', TEVY+'glass-door-fridge-row', 'Tevy'),
    'prop-workbench': (TEVY+'tool-chest-bench/v1/lod1.glb', TEVY+'tool-chest-bench', 'Tevy'),
    'prop-wheelchair': (TEVY+'wheelchair/v1/lod1.glb', TEVY+'wheelchair', 'Tevy'),
    # Required original construction assets, one optimized authored LOD each.
    'construction-frame': (TEVY+'concrete-frame-build/v1/lod1.glb', TEVY+'concrete-frame-build', 'Tevy'),
    'construction-excavator': (TEVY+'excavator/v1/lod1.glb', TEVY+'excavator', 'Tevy'),
    'construction-fence': (TEVY+'temporary-mesh-fence-panel/v1/lod1.glb', TEVY+'temporary-mesh-fence-panel', 'Tevy'),
    'construction-cabin': (TEVY+'site-cabins/v1/lod1.glb', TEVY+'site-cabins', 'Tevy'),
    # Hospital interior module bank: pinned originals, measured before use.
    'hospital-ward': (TEVY+'hospital-ward/v2/lod0.glb', TEVY+'hospital-ward', 'Tevy'),
    'hospital-theatre': (TEVY+'operating-theatre/v2/lod0.glb', TEVY+'operating-theatre', 'Tevy'),
    'hospital-reception': (TEVY+'reception-desk/v2/lod1.glb', TEVY+'reception-desk', 'Tevy'),
    'hospital-corridor': (TEVY+'hospital-corridor-straight/v1/lod0.glb', TEVY+'hospital-corridor-straight', 'Tevy'),
    'hospital-corridor-doors': (TEVY+'hospital-corridor-end-doors/v1/lod0.glb', TEVY+'hospital-corridor-end-doors', 'Tevy'),
    'hospital-corridor-tee': (TEVY+'hospital-corridor-tee/v1/lod1.glb', TEVY+'hospital-corridor-tee', 'Tevy'),
    'hospital-stairs': (TEVY+'school-stair-core/v1/lod0.glb', TEVY+'school-stair-core', 'Tevy'),
    # Required original hotel furniture, pinned to immutable asset versions.
    'hotel-radiator': (TEVY+'white-panel-radiator/v1/lod0.glb', TEVY+'white-panel-radiator', 'Tevy'),
    'hotel-tv-stand': (TEVY+'tv-stand/v2/lod0.glb', TEVY+'tv-stand', 'Tevy'),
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

def local_model(folder,key):
    """Only operator-supplied, explicitly licensed GLBs in fixed slots."""
    if folder is None:return None
    manifest=folder/'manifest.json'
    if not manifest.is_file():return None
    if manifest.is_symlink() or manifest.stat().st_size>64*1024:raise ValueError('Invalid local manifest')
    doc=json.loads(manifest.read_text('utf8'))
    entry=doc.get('models',{}).get(key)
    if entry is None:return None
    if not isinstance(entry,dict) or entry.get('license') not in ('CC0-1.0','CC-BY-4.0','licensed','owned'):
        raise ValueError('Explicit redistribution rights required')
    if not all(isinstance(entry.get(k),str) and 0<len(entry[k])<=512 for k in ('author','source','sha256')):
        raise ValueError('Missing source metadata')
    source=folder/(key+'.glb')
    if source.is_symlink() or not source.is_file() or source.stat().st_size>LIMIT:raise ValueError('Missing local model')
    raw=source.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=entry['sha256']:raise ValueError('Local model SHA-256 mismatch')
    tris=validate(raw)
    provenance={k:entry[k] for k in ('origin_sha256','origin_bytes','asset_id','texture_max') if k in entry}
    return raw,{**{k:entry[k] for k in ('author','source','license')},**provenance,'page':entry['source'],
                'triangles':tris,'provider':'local-licensed'}

RECOVERY_PAGE='https://vinish.dev/free-3d-models/trucks'
# The previous successful downloader tried the catalogue GLBs and then
# these two category paths before the bare filename. CI confirmed that
# the catalogue's old path and the bare filename are HTTP 404. Preserve
# both remaining original candidates until the exact source is verified.
RECOVERY_DIRECT='https://models.vinish.dev/trucks/recovery-truck.glb'
RECOVERY_SECONDARY='https://models.vinish.dev/free-3d-models/trucks/recovery-truck.glb'
RECOVERY_DIRECT_CANDIDATES=(RECOVERY_DIRECT,RECOVERY_SECONDARY)
RECOVERY_RETIRED_PATHS=frozenset(('/recovery-truck.glb','/free-3d-models/recovery-truck.glb'))

def recovery_model():
    # Keep the publisher/asset/license checks. If the direct candidate is
    # unavailable, use published catalogue links and ZIPs, not guessed paths.
    from download_vegetation import fetch,urls,wanted
    picks={'tow-truck':'recovery-truck'}
    def check(raw):
        tris=validate(raw)
        n=struct.unpack_from('<I',raw,12)[0];doc=json.loads(raw[20:20+n])
        credit=json.dumps(doc.get('asset',{})).lower()
        if 'vinish.dev' not in credit or not re.search(r'cc.by.4\.0|creativecommons\.org/licenses/by/4\.0',credit):
            raise ValueError('Recovery truck licence not confirmed')
        if not any(node.get('name','').lower()=='bed' for node in doc.get('nodes',[])):
            raise ValueError('Separate recovery bed missing')
        return tris
    def direct(url):
        raw=fetch(url,LIMIT);tris=check(raw)
        print('Recovery source verified:',url,flush=True)
        return raw,{'author':'vinish.dev','source':url,'page':RECOVERY_PAGE,'license':'CC-BY-4.0','triangles':tris,'provider':'vinish'}
    for url in RECOVERY_DIRECT_CANDIDATES:
        try:
            return direct(url)
        except Exception as exc:
            print('Recovery direct unavailable:',url,str(exc)[:160],flush=True)
    page=fetch(RECOVERY_PAGE,4*1024*1024).decode('utf8','replace')
    links=urls(page,RECOVERY_PAGE,'glb|zip')
    candidates=[u for u in links if u not in RECOVERY_DIRECT_CANDIDATES and urlsplit(u).path not in RECOVERY_RETIRED_PATHS
                and urlsplit(u).path.lower().endswith('.glb') and wanted(urlsplit(u).path,picks)]
    for url in candidates[:8]:
        try:
            return direct(url)
        except Exception as exc:print('Recovery catalogue GLB unavailable:',url,str(exc)[:160],flush=True)
    packs=[u for u in links if urlsplit(u).path.lower().endswith('.zip')]
    packs.sort(key=lambda u:('truck' not in u,not bool(re.search(r'(?:part|[-_])2(?:[._-]|$)',u,re.I)),u))
    for url in packs[:2]:
        try:
            data=fetch(url,24*1024*1024)
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                if len(archive.infolist())>200:continue
                for item in archive.infolist():
                    if item.is_dir() or not item.filename.lower().endswith('.glb') or not wanted(item.filename,picks):continue
                    if not 0<item.file_size<=LIMIT:continue
                    raw=archive.read(item);tris=check(raw)
                    print('Recovery ZIP source verified:',url,flush=True)
                    return raw,{'author':'vinish.dev','source':url,'page':RECOVERY_PAGE,'license':'CC-BY-4.0','triangles':tris,'provider':'vinish'}
        except Exception as exc:print('Recovery ZIP unavailable:',str(exc)[:160],flush=True)
    raise ValueError('Licensed recovery truck not found in catalogue')

def put_model(root,key,raw,metadata):
    name=key+'.glb';temp=root/(name+'.tmp');temp.write_bytes(raw);temp.replace(root/name)
    print('Service asset:',name,metadata['triangles'],'triangles',metadata.get('provider','pinned'),flush=True)
    return {**metadata,'file':name,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}

def item(root,key,spec,local=None):
    url,page,author=spec
    name=key+'.glb';dest=root/name;tmp=root/(name+'.tmp')
    last_error=''
    try:
        override=local_model(local,key)
        if override is not None:return put_model(root,key,*override),None
    except Exception as exc:
        # A supplied licensed override is a deliberate operator choice.
        # Fail explicitly instead of silently publishing another model.
        raise RuntimeError('Local model rejected: '+key+': '+str(exc)[:200]) from exc
    preferred_error=None
    if key=='tow-truck':
        try:return put_model(root,key,*recovery_model()),None
        except Exception as exc:
            preferred_error=str(exc)[:200]
            print('Detailed recovery truck unavailable:',preferred_error,flush=True)
    for attempt in range(3):
        try:
            if not allowed(url):raise ValueError('Unexpected URL')
            with build_opener(SafeRedirect()).open(Request(url,headers={'User-Agent':'SecondLive/0.15.49 asset-build','Referer':page}),timeout=20) as res:
                if not allowed(res.geturl()):raise ValueError('Unexpected download host')
                raw=res.read(LIMIT+1)
            tris=validate(raw)
            tmp.write_bytes(raw);tmp.replace(dest)
            print('Service asset:',name,tris,'triangles',flush=True)
            record={'file':name,'source':url,'page':page,'author':author,'provider':author,'license':'CC0-1.0',
                    'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'triangles':tris}
            if preferred_error:
                record.update(degraded=True,preferredError=preferred_error)
            return record,None
        except Exception as exc:
            last_error=str(exc)[:240]
            tmp.unlink(missing_ok=True)
            print('Service asset retry:',key,attempt+1,last_error,flush=True)
            if attempt<2:time.sleep(attempt+1)
    dest.unlink(missing_ok=True)
    return None,{'model':key,'stage':'download','error':last_error}

def main(folder,assets=ASSETS,kind='service',local=None):
    root=Path(folder);root.mkdir(parents=True,exist_ok=True)
    records=[];errors=[]
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs=[pool.submit(item,root,key,spec,local) for key,spec in assets.items()]
        for job in jobs:
            record,error=job.result()
            if record:records.append(record)
            if error:errors.append(error)
    manifest={'format':kind+'-source-v1','files':records,'errors':errors,'expected':list(assets)}
    temp=root/'manifest.json.tmp';temp.write_text(json.dumps(manifest,indent=2),'utf8');temp.replace(root/'manifest.json')
    print(f'{kind} downloads: {len(records)}/{len(assets)}',flush=True)

def self_test():
    with tempfile.TemporaryDirectory() as d:
        folder=Path(d)
        doc={'asset':{'version':'2.0','copyright':'vinish.dev CC-BY-4.0'},'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0,'name':'bed'}],
             'meshes':[{'primitives':[{'attributes':{'POSITION':0}}]}],
             'buffers':[{'byteLength':36}],'bufferViews':[{'buffer':0,'byteLength':36}],
             'accessors':[{'bufferView':0,'componentType':5126,'count':3,'type':'VEC3'}]}
        data=json.dumps(doc).encode();data+=b' '*((-len(data))%4)
        raw=struct.pack('<4sII',b'glTF',2,28+len(data)+36)+struct.pack('<I4s',len(data),b'JSON')+data+struct.pack('<I4s',36,b'BIN\x00')+b'\x00'*36
        (folder/'tow-truck.glb').write_bytes(raw)
        entry={'source':'https://example.com/model','author':'fixture','license':'CC0-1.0','sha256':hashlib.sha256(raw).hexdigest()}
        manifest=folder/'manifest.json'
        manifest.write_text(json.dumps({'models':{'tow-truck':entry}}),'utf8')
        assert local_model(folder,'tow-truck')[0]==raw
        assert local_model(folder,'house-a') is None
        entry['sha256']='bad';manifest.write_text(json.dumps({'models':{'tow-truck':entry}}),'utf8')
        try:local_model(folder,'tow-truck')
        except ValueError:pass
        else:raise AssertionError('Invalid local model accepted')
        # A successful direct download must not fetch the catalogue or
        # the retired paths. The actual GLB still passes license/bed checks.
        from unittest.mock import patch
        from urllib.error import HTTPError
        with patch('download_vegetation.fetch',return_value=raw) as download:
            data,record=recovery_model()
            assert data==raw and record['source']==RECOVERY_DIRECT and record['provider']=='vinish'
            download.assert_called_once_with(RECOVERY_DIRECT,LIMIT)
        # The alternate path from the previous successful sequence must
        # remain usable without falling through to a lower-quality model.
        def alternate_fetch(url,limit):
            if url==RECOVERY_DIRECT:raise HTTPError(url,404,'Not Found',None,None)
            assert url==RECOVERY_SECONDARY
            return raw
        with patch('download_vegetation.fetch',side_effect=alternate_fetch) as download:
            data,record=recovery_model()
            assert data==raw and record['source']==RECOVERY_SECONDARY
            assert [c.args[0] for c in download.call_args_list]==list(RECOVERY_DIRECT_CANDIDATES)
        # When both direct sources fail, retain the publisher's ZIP route
        # without touching any confirmed obsolete path.
        archive=io.BytesIO()
        with zipfile.ZipFile(archive,'w') as z:z.writestr('recovery-truck.glb',raw)
        zip_url='https://models.vinish.dev/trucks.zip'
        page=('<a href="'+zip_url+'">pack</a>' + ''.join('<a href="https://models.vinish.dev'+p+'">old</a>' for p in sorted(RECOVERY_RETIRED_PATHS))).encode()
        calls=[]
        def fixture_fetch(url,limit):
            calls.append(url)
            if url in RECOVERY_DIRECT_CANDIDATES:raise HTTPError(url,404,'Not Found',None,None)
            if url==RECOVERY_PAGE:return page
            if url==zip_url:return archive.getvalue()
            raise AssertionError('Unexpected recovery download: '+url)
        with patch('download_vegetation.fetch',side_effect=fixture_fetch):
            data,record=recovery_model()
            assert data==raw and record['source']==zip_url
        assert calls==[*RECOVERY_DIRECT_CANDIDATES,RECOVERY_PAGE,zip_url],calls
    print('Licensed local model bank and recovery URL regression checks passed',flush=True)

if __name__=='__main__':
    if sys.argv[1]=='--self-test':self_test()
    else:
        local=Path(sys.argv[3]) if len(sys.argv)>3 else None
        main(sys.argv[1],local=local)
        if len(sys.argv)>2:main(sys.argv[2],WORLD_ASSETS,'world',local)
