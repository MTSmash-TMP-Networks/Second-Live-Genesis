#!/usr/bin/env python3
"""Install verified local premium vehicles, or fetch the five pinned originals at build time."""
import hashlib
import io
from concurrent.futures import ThreadPoolExecutor
import json
import struct
import sys
import zipfile
from pathlib import Path

PACK = 'Second-Live-Premium-Vehicles.zip'
SOURCE = 'https://vinish.dev/free-3d-models/realistic-cars'
PINS = {
    'boxy-off-roader-lod0.glb': ('e05c64f1b8f131c1a1d88d55c506afc008bbd5378a8523123dc006c5812aba7e', 5009344, 176380),
    'boxy-off-roader-lod1.glb': ('a46f86ab7afd98a2667d85f37f60d1cb10b87c422d90387518297e6715d0c0be', 2627676, 100219),
    'grand-tourer-lod0.glb': ('7998bce260ca45c5f0a5a9eea5ceb06c76c0f61399e1e2394c4dcaca0383c9c4', 3935804, 130382),
    'grand-tourer-lod1.glb': ('8fe939e62eaddcf6eed8da22ba7e058c996ccc6460d53d56daac004b43ed4a63', 2068532, 69943),
    'luxury-suv-lod0.glb': ('40990c9f7c06e5407d8f52186ec2a393322e339acfaf88cd8a50e382daa5f8b8', 4459420, 157159),
    'luxury-suv-lod1.glb': ('0039fdb1251cda733caae2985d6724fda57359f7303f2f3c94285a650a0f2332', 2307748, 86318),
    'mid-engine-supercar-lod0.glb': ('153bb0ff391dbcd816acb2f22cec30e212f65fffd6477ed903a20783cfbc2e3a', 4001228, 129311),
    'mid-engine-supercar-lod1.glb': ('0e1f36869f995a0e3039a7bd09d4c0cff2c413b1800cdd38f347752900e8dd11', 2102728, 70618),
    'muscle-coupe-lod0.glb': ('f3fc9864f2850c3cd62e9655f8529ce2a0641f1b863b9a9c1196dc4a9c9fc890', 4087004, 140620),
    'muscle-coupe-lod1.glb': ('0c1e7c82920f9bee4fda23b9e221d6b6804ba86fa03a0d030f8efefcbc8be573', 2052516, 71314),
}

def require(condition, message):
    if not condition:
        raise ValueError(message)

def inspect_glb(data):
    require(len(data) >= 32 and struct.unpack_from('<4sII', data) == (b'glTF', 2, len(data)), 'Invalid GLB header')
    size, tag = struct.unpack_from('<I4s', data, 12)
    require(tag == b'JSON' and size % 4 == 0 and size + 28 <= len(data), 'Invalid JSON chunk')
    doc = json.loads(data[20:20+size]); n, tag = struct.unpack_from('<I4s', data, 20+size)
    require(tag == b'BIN\0' and n + size + 28 == len(data), 'Invalid embedded BIN')
    require(doc.get('asset', {}).get('version') == '2.0', 'Invalid glTF version')
    extras = doc['asset'].get('extras', {})
    require(extras.get('author') == 'vinish.dev' and extras.get('license') == 'CC BY 4.0', 'Missing source credit')
    require(not doc.get('extensionsRequired'), 'Unexpected required extension')
    require(len(doc['buffers']) == 1 and doc['buffers'][0]['byteLength'] <= n, 'Invalid buffers')
    require(not any('uri' in x for k in ('images', 'buffers') for x in doc.get(k, [])), 'External resources not allowed')
    require(all(im.get('mimeType') in ('image/png', 'image/jpeg') and 'bufferView' in im for im in doc['images']), 'Unsupported image')
    for view in doc['bufferViews']:
        require(view['buffer'] == 0 and 0 <= view.get('byteOffset', 0) <= n and 0 < view['byteLength'] <= n-view.get('byteOffset', 0), 'Invalid buffer view')
    names = {node.get('name', '').lower() for node in doc['nodes']}
    require({'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr', 'steering_wheel'} <= names, 'Missing wheel or steering pivots')
    def count(i, active=()):
        require(i not in active, 'Cyclic scene')
        node = doc['nodes'][i]
        tris = 0
        if 'mesh' in node:
            for primitive in doc['meshes'][node['mesh']]['primitives']:
                require(primitive.get('mode', 4) == 4 and 'indices' in primitive, 'Unsupported primitive')
                tris += doc['accessors'][primitive['indices']]['count']//3
        return tris+sum(count(child, active+(i,)) for child in node.get('children', []))
    triangles = sum(count(i) for i in doc['scenes'][doc.get('scene', 0)]['nodes'])
    require(0 < triangles <= 180000, 'Vehicle exceeds triangle budget')
    return extras['title'], triangles

def original_record(name,raw,url):
    digest,size,expected_tris=PINS[name]
    require(len(raw)==size and hashlib.sha256(raw).hexdigest()==digest,'Original differs from pinned vehicle: '+name)
    title,tris=inspect_glb(raw)
    require(tris==expected_tris,'Triangle count mismatch: '+name)
    return {'file':name,'model':name[:-9],'lod':0,'title':title,'sha256':digest,'bytes':size,
            'triangles':tris,'source':url,'page':SOURCE,'author':'vinish.dev','license':'CC BY 4.0'}

def download_originals(target):
    from download_vegetation import fetch, urls, wanted, catalogue_model_urls
    wanted_models={name[:-9]:name[:-9] for name in PINS if name.endswith('-lod0.glb')}
    found={};failures={}
    def accept(model,raw,url):
        name=model+'-lod0.glb'
        row=original_record(name,raw,url)
        tmp=target/(name+'.tmp');tmp.write_bytes(raw);tmp.replace(target/name)
        found[model]=row
        print('Pinned premium original:',name,row['triangles'],'triangles',flush=True)
    try:
        page=fetch(SOURCE,4*1024*1024).decode('utf8','replace')
    except Exception as exc:
        page='';print('Premium catalogue unavailable:',str(exc)[:180],flush=True)
    # First try the official archive links. Never extract untrusted paths.
    packs=[u for u in urls(page,SOURCE,'zip') if 'realistic' in u.lower() or 'cars' in u.lower()]
    for url in packs[:4]:
        if len(found)==len(wanted_models):break
        try:
            with zipfile.ZipFile(io.BytesIO(fetch(url,32*1024*1024))) as z:
                require(len(z.infolist())<=200,'Unexpected archive entry count')
                for item in z.infolist():
                    model=wanted(item.filename,wanted_models)
                    if model is None or model in found or item.is_dir() or not item.filename.lower().endswith('.glb'):continue
                    if item.file_size!=PINS[model+'-lod0.glb'][1]:continue
                    try:accept(model,z.read(item),url)
                    except (ValueError,KeyError,TypeError) as exc:failures[model]=str(exc)[:180]
        except Exception as exc:print('Premium archive unavailable:',url,str(exc)[:180],flush=True)
    def one(model):
        for url in catalogue_model_urls(page,SOURCE,model):
            try:
                raw=fetch(url,6*1024*1024)
                row=original_record(model+'-lod0.glb',raw,url)
                return model,raw,row,None
            except Exception as exc:failures[model]=str(exc)[:180]
        return model,None,None,failures.get(model,'No verified original found')
    with ThreadPoolExecutor(max_workers=4) as pool:
        for model,raw,row,error in pool.map(one,[k for k in wanted_models if k not in found]):
            if row:
                accept(model,raw,row['source'])
            else:
                print('PREMIUM MODEL MISSING:',model,error,flush=True)
    records=[found[k] for k in sorted(found)]
    errors=[{'model':k,'stage':'download','error':failures.get(k,'No verified original found')}
            for k in sorted(wanted_models) if k not in found]
    return records,errors

def bundle(source, target):
    source, target = Path(source), Path(target)
    target.mkdir(parents=True, exist_ok=True)
    # Never publish an incomplete or stale manifest after a failed verification.
    manifest_path = target/'manifest.json'
    manifest = {'format': 'second-live-premium-vehicles-v1', 'provider': 'vinish.dev', 'license': 'CC BY 4.0', 'files': [], 'ready': 0}
    archive = source/PACK
    if not archive.is_file():
        print('Premium vehicles: no local pack; fetching exact pinned originals from the publisher.', flush=True)
        records,errors=download_originals(target)
        manifest.update(files=records,ready=len(records),errors=errors,expectedOriginals=5,mode='publisher')
        (target/'LICENSE.txt').write_text('Original models by vinish.dev (https://vinish.dev/free-3d-models/realistic-cars), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). In-game orientation, scale, paint and animation adapted for Second Live.\n','utf8')
        tmp=target/'manifest.json.tmp';tmp.write_text(json.dumps(manifest,indent=2),'utf8');tmp.replace(manifest_path)
        print(f'Premium vehicles: {len(records)}/5 exact originals; {len(errors)} missing. Optimized LOD1 is supplied by the offline pack.',flush=True)
        return manifest
    records = []
    with zipfile.ZipFile(archive) as z:
        infos = z.infolist(); allowed = set(PINS)|{'manifest.json', 'LICENSE.txt'}
        require(len(infos) == len(allowed) and {i.filename for i in infos} == allowed, 'Unexpected or duplicate archive entries')
        # Check every pinned byte sequence before writing anything to the target.
        license_text = z.getinfo('LICENSE.txt'); require(0 < license_text.file_size <= 16384, 'Invalid license file')
        manifest_info = z.getinfo('manifest.json'); require(0 < manifest_info.file_size <= 32768, 'Invalid archive manifest')
        credit = z.read(license_text).decode('utf8'); require('vinish.dev' in credit and 'CC BY 4.0' in credit, 'Missing credit')
        for name, (digest, size, expected_tris) in PINS.items():
            info = z.getinfo(name); require(info.file_size == size and not info.is_dir(), 'Wrong size: '+name)
            raw = z.read(info); require(hashlib.sha256(raw).hexdigest() == digest, 'Checksum mismatch: '+name)
            title, tris = inspect_glb(raw); require(tris == expected_tris, 'Triangle count mismatch: '+name)
            model, lod = name[:-4].rsplit('-lod', 1)
            records.append({'file': name, 'model': model, 'lod': int(lod), 'title': title, 'sha256': digest, 'bytes': size, 'triangles': tris, 'source': SOURCE, 'author': 'vinish.dev', 'license': 'CC BY 4.0'})
        for record in records:
            name = record['file']; tmp = target/(name+'.tmp'); tmp.write_bytes(z.read(name)); tmp.replace(target/name)
        (target/'LICENSE.txt').write_text(credit, 'utf8')
    manifest.update(files=records,ready=len(records),errors=[],expectedOriginals=5,mode='local-pack')
    tmp = target/'manifest.json.tmp'; tmp.write_text(json.dumps(manifest, indent=2), 'utf8'); tmp.replace(manifest_path)
    print(f'Premium vehicles: {len(records)}/10 local assets verified and installed.', flush=True)
    return manifest

if __name__ == '__main__':
    bundle(sys.argv[1], sys.argv[2])
