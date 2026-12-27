#!/usr/bin/env python3
"""Stage the pinned, user-supplied low-poly game props without any downloads."""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import sys

ORIGINAL = '5ac48902ed2d76c97c0ed2c4abcd0cc9d6b919cf1f2f5e2c304ef1c0a7aa6e58'
SOURCE = 'https://sketchfab.com/3d-models/weapons-pack-lowpoly-pro-094a428a5dc54bb1a7a06eabae6b7f87'
PINS = {
    'deagle': (355308, 1937, '4ab33129a3a098a58344a76fd461658c813ad8dc22cdbfc62b0642ba226210ea'),
    'mini-uzi': (266760, 2826, 'b27fb05549749dfcccfbdeab2d0ccd8f526d7aa8bf2ab636e58009fbcf67c6e6'),
    'ak47': (334432, 2412, '3581630ef62e569cbcb332ae3ec9a80f9fd3efd1affebbc32c6b3b95576479c1'),
    'g36': (266508, 1977, '0c673a9c78d20b4026cf6def1103f158bb7e5d9a87d54482f93f83f01072eb86'),
    'pistol': (274348, 1416, '5c6c8b52414fdda92de4caa9f306a418c271c61713e3e3a47fec855aa40bbd9e'),
    'rifle': (263992, 2246, '54dbd0f31fba2252a5194d1c393e4ba4d06d801eefdafbf86f31e2e4b422a48f'),
    'm16': (318792, 2285, '3fb208931cc4649e5fe83975edfc7b762786f7c7bccb873b6945e53edca0093f'),
    'shotgun': (282940, 2043, '03a54205fb4f0276ac984b6a342b567bad2379c9dd25781ab4b009ca044690c8'),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(raw, ident, node):
    size, tris, digest = PINS[ident]
    require(len(raw) == size and hashlib.sha256(raw).hexdigest() == digest,
            'Weapon prop checksum mismatch: ' + ident)
    require(struct.unpack_from('<4sII', raw) == (b'glTF', 2, len(raw)), 'Invalid GLB')
    n, tag = struct.unpack_from('<I4s', raw, 12)
    require(tag == b'JSON' and n % 4 == 0 and n <= len(raw)-20, 'Invalid JSON chunk')
    doc = json.loads(raw[20:20+n])
    meta = doc['asset']['extras']
    require(meta['original_sha256'] == ORIGINAL and meta['source'] == SOURCE
            and meta['source_node'] == node and 'CC-BY-4.0' in meta['license'],
            'Missing original asset attribution')
    require(len(doc['meshes']) == 1 and len(doc['nodes']) == 1 and len(doc['images']) == 1,
            'Unexpected model assembly')
    require(not any('uri' in obj for key in ('images', 'buffers') for obj in doc[key]),
            'External GLB resources are not allowed')
    require(doc['images'][0]['mimeType'] in ('image/png','image/jpeg'), 'Unexpected texture format')
    count=sum(doc['accessors'][p['indices']]['count']//3
              for m in doc['meshes'] for p in m['primitives'] if p.get('mode',4)==4)
    require(count==tris, 'Unexpected triangle count')
    return {'id':ident,'file':ident+'.glb','bytes':size,'triangles':tris,'sha256':digest,
            'author':'00amza','license':'CC-BY-4.0','source':SOURCE,'original_sha256':ORIGINAL}


def bundle(source, target, catalog):
    source, target = Path(source), Path(target)
    catalog = Path(catalog)
    extras = json.loads(catalog.read_text('utf8'))
    standard = json.loads(catalog.with_name('weapon_pack_standard.json').read_text('utf8'))
    require(set(standard) == {'pistol','rifle','m16','shotgun'} and not set(standard)&set(extras),
            'Standard weapon visual slots must be distinct from additional combat IDs')
    specs = {**extras, **standard}
    require(set(specs)==set(PINS), 'Weapon catalog/asset mismatch')
    # Validate all eight sources before publishing the local manifest.
    records=[]
    for ident in specs:
        raw = (source/(ident+'.glb')).read_bytes()
        records.append(verify(raw, ident, specs[ident]['node']))
    target.mkdir(parents=True,exist_ok=True)
    (target/'manifest.json').unlink(missing_ok=True)
    for record in records:
        name=record['file']
        shutil.copyfile(source/name,target/(name+'.tmp'))
        (target/(name+'.tmp')).replace(target/name)
    shutil.copyfile(source/'LICENSE.txt',target/'LICENSE.txt')
    manifest={'format':'second-live-weapon-pack-v1','files':records,'ready':len(records)}
    temp=target/'manifest.json.tmp'
    temp.write_text(json.dumps(manifest,indent=2)+'\n','utf8')
    temp.replace(target/'manifest.json')
    print(f'Local weapon pack: {len(records)} verified visual props, '
          f'{sum(r["bytes"] for r in records)} bytes',flush=True)
    return manifest


if __name__ == '__main__':
    bundle(*sys.argv[1:])
