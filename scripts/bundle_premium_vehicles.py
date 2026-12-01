#!/usr/bin/env python3
"""Required, version-pinned CC0 traffic models. No catalogue scraping or ZIP fallback."""
import hashlib
import json
import struct
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, build_opener
from urllib.parse import urlsplit

from download_service_assets import SafeRedirect, validate, LIMIT

BASE = 'https://tevy.dev/models/'
# Keep the world/save-game asset IDs stable. These are the new primary assets,
# not alternate car skins or procedural proxies. Each LOD is by the same author.
SPECS = {
    'boxy-off-roader': ('pickup-truck', 1, (43964, 11702)),
    'grand-tourer': ('electric-gt', 1, (125676, 34635)),
    'luxury-suv': ('suv', 1, (44605, 10902)),
    'mid-engine-supercar': ('supercar', 2, (159952, 44632)),
    'muscle-coupe': ('muscle-car', 1, (54908, 14135)),
}
PINS = {
    f'{model}-lod{lod}-png.glb': (slug, version, lod, count)
    for model, (slug, version, counts) in SPECS.items()
    for lod, count in enumerate(counts)
}
# Published catalogue counts include reused mesh instances. The GLB validator
# counts unique mesh primitives instead. Pin the observed counts from the
# 0.15.64 build, and cap the two unmeasured LOD1 files by the catalogue.
MEASURED = {
    'boxy-off-roader-lod0-png.glb': 37244,
    'grand-tourer-lod0-png.glb': 110108,
    'grand-tourer-lod1-png.glb': 29407,
    'luxury-suv-lod0-png.glb': 38593,
    'mid-engine-supercar-lod0-png.glb': 159952,
    'mid-engine-supercar-lod1-png.glb': 44632,
    'muscle-coupe-lod0-png.glb': 44644,
    'muscle-coupe-lod1-png.glb': 12555,
}
WHEELS = {'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'}

def valid_triangles(name, actual):
    expected = PINS[name][3]
    return type(actual) is int and 0 < actual <= expected and (name not in MEASURED or actual == MEASURED[name])
MAX_OUTPUT = 80 * 1024 * 1024

def require(condition, message):
    if not condition:
        raise ValueError(message)

def inspect_glb(raw, converted=True, lod=0):
    require(32 <= len(raw) <= (MAX_OUTPUT if converted else LIMIT)
            and struct.unpack_from('<4sII', raw) == (b'glTF', 2, len(raw)), 'Invalid GLB header')
    n, tag = struct.unpack_from('<I4s', raw, 12)
    require(tag == b'JSON' and n % 4 == 0 and n <= len(raw)-20, 'Invalid GLB JSON')
    doc = json.loads(raw[20:20+n])
    require(doc.get('asset', {}).get('version') == '2.0' and doc.get('meshes') and doc.get('scenes'), 'Empty GLB')
    require(not any('uri' in entry for key in ('images', 'buffers') for entry in doc.get(key, [])), 'External resource URI')
    names = {str(node.get('name', '')).lower() for node in doc.get('nodes', [])}
    require(WHEELS <= names, 'Missing animated wheel nodes')
    # Tevy deliberately omits small articulated parts from lower LODs.
    if lod == 0:require('steering_wheel' in names, 'Missing LOD0 steering wheel')
    if converted:
        require('KHR_texture_basisu' not in doc.get('extensionsUsed', []) + doc.get('extensionsRequired', []), 'Unconverted Basis texture')
        require(all(im.get('mimeType') in ('image/png','image/jpeg') and 'bufferView' in im for im in doc.get('images', [])), 'Unsupported image')
    tris = sum(doc['accessors'][p.get('indices',p.get('attributes',{}).get('POSITION'))]['count']//3
               for mesh in doc['meshes'] for p in mesh['primitives'] if p.get('mode',4)==4)
    require(0 < tris <= 180000, 'Vehicle geometry budget exceeded')
    if not converted:
        require(validate(raw) == tris, 'Invalid source geometry')
    return tris

def source_url(slug, version, lod):
    return BASE + f'{slug}/v{version}/lod{lod}.glb'

def fetch(url):
    require(urlsplit(url).hostname == 'tevy.dev' and urlsplit(url).scheme == 'https', 'Unapproved vehicle URL')
    with build_opener(SafeRedirect()).open(Request(url, headers={'User-Agent':'SecondLive/0.15.64 asset-build'}),timeout=30) as res:
        require(urlsplit(res.geturl()).hostname in ('tevy.dev','www.tevy.dev'), 'Unexpected download host')
        raw = res.read(LIMIT+1)
    require(len(raw) <= LIMIT, 'Vehicle exceeds source budget')
    return raw

def download(target, name, pin):
    slug, version, lod, expected = pin
    model = name.rsplit('-lod',1)[0]
    url = source_url(slug, version, lod)
    filename = name.replace('-png.glb','.glb')
    temp = target/(filename+'.tmp')
    for attempt in range(3):
        try:
            raw = fetch(url)
            tris = inspect_glb(raw, converted=False, lod=lod)
            require(valid_triangles(name, tris), f'{model} LOD{lod}: invalid unique mesh triangle count {tris} (catalogue budget {expected})')
            temp.write_bytes(raw)
            temp.replace(target/filename)
            print('Required primary vehicle:',filename, tris, 'triangles',len(raw),'bytes',flush=True)
            return {'file':filename,'model':model,'asset_id':slug,'version':version,'lod':lod,
                    'triangles':tris,'source':url,'page':BASE+slug,'provider':'Tevy','author':'Tevy',
                    'license':'CC0-1.0','bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}
        except Exception as exc:
            temp.unlink(missing_ok=True)
            print('Primary vehicle retry:',name,attempt+1,str(exc)[:240],flush=True)
            if attempt == 2:
                raise RuntimeError('Required primary vehicle unavailable: '+url) from exc
            time.sleep(attempt+1)

def bundle(target):
    target = Path(target)
    target.mkdir(parents=True,exist_ok=True)
    (target/'manifest.json').unlink(missing_ok=True)
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = [pool.submit(download,target,name,pin) for name,pin in PINS.items()]
        records = [job.result() for job in jobs]
    require(len(records)==len(PINS),'Incomplete primary vehicle bank')
    for model in SPECS:
        levels={r['lod']:r['triangles'] for r in records if r['model']==model}
        require(levels[1]<levels[0], 'LOD1 must be lighter than LOD0: '+model)
    manifest = {'format':'second-live-traffic-source-v2','provider':'Tevy','license':'CC0-1.0',
                'files':records,'ready':len(records),'errors':[]}
    (target/'LICENSE.txt').write_text('Primary vehicle models: Tevy (https://tevy.dev/models), CC0 1.0. Orientation, scale, paint, LOD selection and animation adapted for Second Live. Each versioned source URL is in manifest.json.\n','utf8')
    temp=target/'manifest.json.tmp'
    temp.write_text(json.dumps(manifest,indent=2),'utf8')
    temp.replace(target/'manifest.json')
    print(f'Primary vehicles: {len(records)}/{len(PINS)} verified GLB source files.',flush=True)

if __name__ == '__main__':
    bundle(sys.argv[1])
