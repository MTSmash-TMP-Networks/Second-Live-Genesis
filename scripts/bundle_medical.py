"""Install a local rescue cot and an optional licensed vehicle locally.

Run after convert_door. Keep the normal service bank and its validated
vehicle profile intact. A failed runtime override can still load Tevy's GLB.
"""
from hashlib import sha256
import json
from pathlib import Path
import struct
import sys

VEHICLE = 'chevrolet_silverado_2500_ambulance.glb'
VEHICLE_HASH = '26280169c1e8133e6da9babc45bd50d2ebbb18299d51a39c49245ceebb1548b2'
COT = 'ambulance_stretcher_-_free_3d_model.glb'
ORIGINAL_COT_HASH = '1ffc6c3bcc86cef34410f9a9e33e91105efcba268f98f6fa5b0d52605d38740d'
COT_HASH = '4f97ce98a4734ee6d1f1ba30d7f859fd30b8ef8820bf443c9c9b2c9119471b19'


def checked(path, expected, limit=4):
    if path.is_symlink() or path.stat().st_size > limit * 1024 * 1024:
        raise ValueError(f'Unexpected file: {path.name}')
    data = path.read_bytes()
    if sha256(data).hexdigest() != expected:
        raise ValueError(f'Unexpected GLB version: {path.name}')
    return data


def fit_silverado(raw):
    """Adapt only the pinned Sketchfab scene, keeping the original mesh buffers."""
    length, = struct.unpack_from('<I', raw, 12)
    model = json.loads(raw[20:20+length])
    nodes = model['nodes']
    pivots = {
        29: 'door_L', 47: 'door_R', 39: 'loading_L', 57: 'loading_R',
        104: 'wheel_RL', 107: 'wheel_FL', 110: 'wheel_RR', 113: 'wheel_FR',
    }

    # Bake the Z-up conversion and service dimensions into the child
    # transforms. The eight pivots then rotate in metre space without shear.
    # This export has authored translations, no animation, and only the
    # wheel assemblies carry a scale or a 180 degree local rotation.
    sx, sy, sz = 2.25/3.044, .735, 4.8/7.562
    base_x, base_y, base_z = nodes[3]['matrix'][12:15]
    for index in list(nodes[4]['children']):
        node = nodes[index]
        a = node['matrix']
        wheel = index in (104, 107, 110, 113)
        x, y, z = a[12:15]
        center = [(base_x+x)*sx, (base_y+z+1.403)*sy, (base_z-y)*sz]
        # Both tyres of each axle must touch the same ground plane.
        if wheel:
            center[1] = .310
        scale_y, scale_z = (.66, .66) if wheel else (sy, sz)
        local = [sx*a[0], 0, 0, 0, 0, 0, -scale_z*a[5], 0,
                 0, scale_y*a[10], 0, 0, 0, 0, 0, 1]
        # Reuse the original group as a pure pivot and put the orientation
        # on its children. GLTFLoader can now rotate it around local Y.
        for child in node['children']:
            nodes[child]['matrix'] = local
        del node['matrix']
        node['translation'] = center
        if index in pivots:
            node['name'] = pivots[index]
    # Keep badges, grille, mirrors and the protective front rack attached
    # to the same crush zone as their supporting bodywork.
    for index in [*range(6, 13), 14, 16, 17, 18, 20, 21, *range(23, 29),
                  *range(30, 39), *range(48, 57), *range(66, 70),
                  *range(97, 104), 93, 120, 124]:
        nodes[index]['name'] = 'Body_' + str(index)
    for index in (0, 2, 3, 4):
        nodes[index].pop('matrix', None)

    # Real roof lens only. The existing per-vehicle flashing controller
    # owns its brightness, including power loss on destruction.
    materials = model['materials']
    materials[36].update(name='Blue beacon', emissiveFactor=[.02, .24, 1.])
    materials[36]['pbrMetallicRoughness'].update(baseColorFactor=[.018, .12, .78, 1.], roughnessFactor=.24)
    for index in (13, 20):
        materials[index]['name'] = 'Cabin glass ' + str(index)
    for index in (3, 5, 6, 7):
        materials[index]['name'] = 'Body paint ' + str(index)
    model['asset']['extras']['modifications'] = 'Second Live: fitted wheel and door pivots, metric scale and blue roof lens.'
    header = json.dumps(model, separators=(',', ':'), allow_nan=False).encode()
    header += b' ' * (-len(header) % 4)
    binary = raw[20+length:]
    return struct.pack('<4sIII4s', b'glTF', 2, 20+len(header)+len(binary), len(header), b'JSON') + header + binary


def fit_cot(raw):
    # The two original scene roots undo each other's axis transforms.
    # Place the existing groups under a single metric transport frame.
    n, = struct.unpack_from('<I', raw, 12)
    model = json.loads(raw[20:20+n])
    nodes = model['nodes']
    children = []
    for index in nodes[2]['children']:
        part = nodes[index]
        if 'restraint' in part['name']:
            continue
        if 'Backrest' in part['name'] or 'back_20' in part['name']:
            part['translation'] = part.pop('matrix')[12:15]
        children.append(index)
    nodes[0] = dict(name='stretcher', children=children,
                    rotation=[0.,-2**-.5,0.,2**-.5], scale=[1.,.598,1.])
    nodes[2].pop('children')
    material = model['materials'][0]
    material.pop('normalTexture',None)
    pbr = material['pbrMetallicRoughness']
    pbr.pop('metallicRoughnessTexture',None)
    pbr.update(roughnessFactor=.54,metallicFactor=.16)
    model['asset']['extras']['modifications'] = 'Flat transport position and frame fitted to the rescue crew.'
    header = json.dumps(model, separators=(',', ':'), allow_nan=False).encode()
    header += b' ' * (-len(header) % 4)
    binary = raw[20+n:]
    return struct.pack('<4sIII4s', b'glTF', 2, 20+len(header)+len(binary), len(header), b'JSON') + header + binary


def bundle(source, output):
    path = output / 'manifest.json'
    manifest = json.loads(path.read_text('utf8'))
    if manifest.get('format') != 'service-models-v1':
        raise ValueError('Run after converting service models')
    items = {}
    if (source / 'stretcher.glb').exists():
        items['stretcher'] = checked(source / 'stretcher.glb', COT_HASH)
    elif (source / COT).exists():
        items['stretcher'] = fit_cot(checked(source / COT, ORIGINAL_COT_HASH, 6))
    else:
        (output / 'stretcher.glb').unlink(missing_ok=True)
    if (source / VEHICLE).exists():
        items['silverado'] = fit_silverado(checked(source / VEHICLE, VEHICLE_HASH))
    else:
        (output / 'silverado.glb').unlink(missing_ok=True)
    records = {}
    for key, data in items.items():
        name = key + '.glb'
        (output / name).write_bytes(data)
        records[key] = dict(file=name, bytes=len(data), sha256=sha256(data).hexdigest())
    manifest['medical'] = records
    path.write_text(json.dumps(manifest, indent=2), 'utf8')
    print('Medical service assets:', ', '.join(records))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: bundle_medical.py SOURCE_DIR SERVICE_MODELS_DIR')
    bundle(Path(sys.argv[1]), Path(sys.argv[2]))
