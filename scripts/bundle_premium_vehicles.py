"""Build a pinned local model bank while preserving the original world keys."""
import hashlib
import json
import struct
import sys
from pathlib import Path

SLOTS = {
    'boxy-off-roader': 'silverado', 'grand-tourer': 'malibu',
    'luxury-suv': 'alpina', 'mid-engine-supercar': 'corvette',
    'muscle-coupe': 'golf16', 'mustang-fastback': 'golf92',
}
WHEELS = {'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'}

MAX_OUTPUT = 80 * 1024 * 1024

def require(condition, message):
    if not condition:
        raise ValueError(message)

def inspect_glb(raw, converted=True, lod=0):
    require(32 <= len(raw) <= (MAX_OUTPUT if converted else MAX_OUTPUT)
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
        require(all(im.get('mimeType') in ('image/png','image/jpeg','image/webp') and 'bufferView' in im for im in doc.get('images', [])), 'Unsupported image')
    tris = sum(doc['accessors'][p.get('indices',p.get('attributes',{}).get('POSITION'))]['count']//3
               for mesh in doc['meshes'] for p in mesh['primitives'] if p.get('mode',4)==4)
    require(0 < tris <= 180000, 'Vehicle geometry budget exceeded')
    return tris

MUSTANG_SOURCE = 'https://sketchfab.com/3d-models/2022-shotgun-67-mustang-fastback-weaver-customs-ee5465ab99074eaeb3e1fa9930e93ebe'
MUSTANG_PINS = {
    0: (2243800, 79585, 'e33030394bafc416696611392aca7eebed011332afaa5d15ea7feefd05024947'),
    1: (1713568, 30824, '1c73c5e3c98f18655f8400b2fbac3fd4c84c8a49b686b2deba6c6da8d1d0541b'),
}
MUSTANG_ORIGINAL_SHA = 'c65a950c9026175479a8e20e91be888c88f8daec671da12e4c5cd4820e74cb65'

def local_mustang(target, source):
    records=[]
    for lod,(size,triangles,sha) in MUSTANG_PINS.items():
        name=f'mustang-fastback-lod{lod}.glb'
        raw=(source/name).read_bytes()
        require(len(raw)==size and hashlib.sha256(raw).hexdigest()==sha, 'Mustang source checksum mismatch: '+name)
        require(inspect_glb(raw, converted=True, lod=lod)==triangles, 'Invalid Mustang geometry')
        temp=target/(name+'.tmp')
        temp.write_bytes(raw)
        temp.replace(target/name)
        records.append({'file':name,'model':'mustang-fastback','asset_id':'2022-shotgun-67-mustang-fastback-weaver-customs',
                        'version':1,'lod':lod,'triangles':triangles,'source':MUSTANG_SOURCE,'page':MUSTANG_SOURCE,
                        'provider':'Ddiaz Design','author':'Ddiaz Design','license':'CC-BY-NC-SA-4.0',
                        'original_sha256':MUSTANG_ORIGINAL_SHA,'bytes':size,'sha256':sha})
        print('Local licensed Mustang:',name,triangles,'triangles',size,'bytes',flush=True)
    return records


def bundle(target, local=None):
    target = Path(target)
    target.mkdir(parents=True,exist_ok=True)
    source = Path(local) if local else Path(__file__).resolve().parents[1]/'optional-vehicles/fleet'
    pins = json.loads((source/'manifest.json').read_text('utf8'))
    require(set(pins)==set(SLOTS), 'Incomplete vehicle selection')
    records = []
    for model,slug in SLOTS.items():
        pin = pins[model]
        require(pin['id']==slug and len(pin['sha256'])==2, 'Invalid slot '+model)
        for lod,digest in enumerate(pin['sha256']):
            raw = (source/f'{slug}-lod{lod}.glb').read_bytes()
            require(hashlib.sha256(raw).hexdigest()==digest, 'Checksum mismatch '+slug)
            triangles = inspect_glb(raw, lod=lod)
            require(triangles <= (110000,30000)[lod], 'Over budget '+slug)
            n, = struct.unpack_from('<I',raw,12)
            doc = json.loads(raw[20:20+n])
            info = doc['asset']['extras']
            license_id = 'CC-BY-NC-SA-4.0' if slug.startswith('golf') else 'CC-BY-4.0'
            require(info['license'].split()[0]==license_id and info['lod']==lod
                    and info['author'] and info['source'].startswith('https://sketchfab.com/3d-models/')
                    and doc['scenes'][doc.get('scene',0)]['extras']['fleet']['id']==slug,
                    'Invalid model credit or seat '+slug)
            name = f'{model}-lod{lod}.glb'
            (target/name).write_bytes(raw)
            records.append(dict(file=name,model=model,asset_id=slug,title=info['title'],version=1,
                                lod=lod,triangles=triangles,source=info['source'],page=info['source'],
                                author=info['author'],provider='Sketchfab',license=license_id,
                                original_sha256=info['original_sha256'],sha256=digest,bytes=len(raw)))
        require(records[-1]['triangles']<records[-2]['triangles'], 'LOD1 must be lighter '+slug)
    manifest = dict(format='second-live-traffic-source-v2',provider='Sketchfab',license='per-file',
                    files=records,ready=len(records),errors=[])
    (target/'LICENSE.txt').write_bytes((source/'README.md').read_bytes())
    # Remove stale processed variants from the previous native build cache.
    for stem in SLOTS:
        for lod in (0,1):
            for fmt in ('ktx2','png'):
                (target/f'{stem}-lod{lod}-{fmt}.glb').unlink(missing_ok=True)
    temp = target/'manifest.json.tmp'
    temp.write_text(json.dumps(manifest,indent=2),'utf8')
    temp.replace(target/'manifest.json')
    print(f'Verified {len(records)} local fleet models')

if __name__ == '__main__':
    bundle(sys.argv[1], sys.argv[2] if len(sys.argv)>2 else None)
