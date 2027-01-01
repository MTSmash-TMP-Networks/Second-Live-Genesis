"""Compile a local Realistic Grass GLB into a private Second Live rendering asset.

Usage: python3 scripts/bundle_grass.py realistic_grass.glb /private/grass-field.bin
The source and generated bundle contain licensed artwork. Keep both out of git.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct
import tempfile


SOURCE_SHA256 = '214ace7cd11137be216a2fc8d85e798cb6efeff8401c0e1755fc7f770ef7bf2a'
MAGIC = b'SLGRASS1'
HEADER = struct.Struct('<8sII')
VERTEX = struct.Struct('<5f')
CARD = (0, 1, 2, 1, 0, 3, 4, 5, 6, 7, 6, 5)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def tuft(positions, uvs, indices):
    """Keep the original two splayed cards and upright card, without reverse faces."""
    for base in (0, 8, 16):
        require(indices[base * 3 // 2:base * 3 // 2 + 12] == [base + i for i in CARD],
                'Unexpected grass card winding')
        for i, front in enumerate((3, 0, 1, 2)):
            require(positions[base + 4 + i] == positions[base + front] and
                    uvs[base + 4 + i] == uvs[base + front], 'Grass back face differs from front')
    # SketchUp's ground is XY. The third card's bottom edge defines the
    # origin and width. The renderer applies the original heights and widths.
    a, b, c = positions[17:20]
    center = tuple((x + y) / 2 for x, y in zip(a, c))
    width = math.dist(a[:2], c[:2])
    height = b[2] - a[2]
    require(width > 0 and height > 0 and a[:2] == b[:2] and a[2] == c[2],
            'Invalid upright grass card')
    vertices = bytearray()
    for base in (0, 8, 16):
        for i in range(base, base + 4):
            x, y, z = (p - origin for p, origin in zip(positions[i], center))
            u, v = uvs[i]
            # Rotate -90 degrees about X. Remove only whole U repeats so the
            # triangles still interpolate across the original texture seam.
            vertices.extend(VERTEX.pack(x / width, z / height, -y / width, u - 8, v))
    return vertices


def extract(raw):
    require(len(raw) >= 28 and struct.unpack_from('<4sII', raw) == (b'glTF', 2, len(raw)),
            'Invalid GLB header')
    size, tag = struct.unpack_from('<I4s', raw, 12)
    require(tag == b'JSON' and size % 4 == 0 and size + 28 <= len(raw), 'Invalid JSON chunk')
    doc = json.loads(raw[20:20 + size])
    length, tag = struct.unpack_from('<I4s', raw, size + 20)
    limit = doc['buffers'][0]['byteLength']
    require(tag == b'BIN\0' and size + 28 + length == len(raw) and length == ((limit + 3) & ~3)
            and len(doc['buffers']) == 1 and 'uri' not in doc['buffers'][0], 'Invalid binary chunk')
    data = memoryview(raw)[size + 28:]

    def view(index):
        record = doc['bufferViews'][index]
        start = record.get('byteOffset', 0)
        end = start + record['byteLength']
        require(record['buffer'] == 0 and 0 <= start < end <= limit, 'Invalid buffer view')
        return data[start:end]

    def read(index, kind, component, fmt, count):
        acc = doc['accessors'][index]
        require(acc['type'] == kind and acc['componentType'] == component and
                acc['count'] >= count and 'sparse' not in acc, 'Unsupported grass accessor')
        item = struct.Struct(fmt)
        block = view(acc['bufferView'])
        offset = acc.get('byteOffset', 0)
        stride = doc['bufferViews'][acc['bufferView']].get('byteStride', item.size)
        require(stride >= item.size and 0 <= offset and
                offset + (acc['count'] - 1) * stride + item.size <= len(block), 'Truncated accessor')
        return [item.unpack_from(block, offset + i * stride) for i in range(count)]

    materials = doc['materials']
    surfaces = {materials[p['material']]['name']: p for mesh in doc['meshes']
                for p in mesh['primitives'] if p.get('mode', 4) == 4}
    require(set(surfaces) == {'grasss', 'grass_close2'}, 'Unexpected grass surfaces')

    def texture(name, mime):
        mat = materials[surfaces[name]['material']]['pbrMetallicRoughness']
        source = doc['textures'][mat['baseColorTexture']['index']]['source']
        image = doc['images'][source]
        require(image['mimeType'] == mime and 'uri' not in image, 'Invalid embedded ' + mime)
        return view(image['bufferView'])

    blades = surfaces['grass_close2']
    attrs = blades['attributes']
    vertices = tuft(read(attrs['POSITION'], 'VEC3', 5126, '<3f', 24),
                    read(attrs['TEXCOORD_0'], 'VEC2', 5126, '<2f', 24),
                    [i for i, in read(blades['indices'], 'SCALAR', 5125, '<I', 36)])
    jpeg = texture('grasss', 'image/jpeg')
    png = texture('grass_close2', 'image/png')
    return b''.join((HEADER.pack(MAGIC, len(jpeg), len(png)), vertices, jpeg, png))


def compile_grass(raw):
    require(hashlib.sha256(raw).hexdigest() == SOURCE_SHA256, 'Realistic Grass GLB checksum mismatch')
    result = extract(raw)
    require(HEADER.unpack_from(result) == (MAGIC, 300258, 214748) and len(result) == 515262,
            'Unexpected grass bundle layout')
    return result


def self_test():
    # Synthetic GLB with interleaved vertices, reversed image order and no artwork.
    verts = bytearray()
    for lean in (-1, 1, 0):
        card = [(1, 2 + lean, 7, 8.5, 1), (5, 2, 5, 9.25, 0),
                (5, 2 + lean, 7, 9.25, 1), (1, 2, 5, 8.5, 0)]
        for i in (0, 1, 2, 3, 3, 0, 1, 2):
            verts.extend(VERTEX.pack(*card[i]))
    faces = struct.pack('<36I', *(i + b for b in (0, 8, 16) for i in CARD))
    data = verts + faces + b'png-jpeg'
    doc = {
        'buffers': [{'byteLength': len(data)}],
        'bufferViews': [{'buffer': 0, 'byteLength': 480, 'byteStride': 20},
                        {'buffer': 0, 'byteOffset': 480, 'byteLength': 144},
                        {'buffer': 0, 'byteOffset': 624, 'byteLength': 4},
                        {'buffer': 0, 'byteOffset': 628, 'byteLength': 4}],
        'accessors': [{'bufferView': 0, 'componentType': 5126, 'count': 24, 'type': 'VEC3'},
                      {'bufferView': 0, 'componentType': 5126, 'count': 24, 'type': 'VEC2', 'byteOffset': 12},
                      {'bufferView': 1, 'componentType': 5125, 'count': 36, 'type': 'SCALAR'}],
        'images': [{'bufferView': 2, 'mimeType': 'image/png'}, {'bufferView': 3, 'mimeType': 'image/jpeg'}],
        'textures': [{'source': 1}, {'source': 0}],
        'materials': [{'name': name, 'pbrMetallicRoughness': {'baseColorTexture': {'index': i}}}
                      for i, name in enumerate(('grasss', 'grass_close2'))],
        'meshes': [{'primitives': [{'material': i, 'indices': 2, 'attributes': {'POSITION': 0, 'TEXCOORD_0': 1}}
                                   for i in (0, 1)]}],
    }
    meta = json.dumps(doc).encode()
    meta += b' ' * (-len(meta) % 4)
    raw = struct.pack('<4sIII4s', b'glTF', 2, 28 + len(meta) + len(data), len(meta), b'JSON')
    raw += meta + struct.pack('<I4s', len(data), b'BIN\0') + data
    result = extract(raw)
    require(HEADER.unpack_from(result) == (MAGIC, 4, 4) and result[256:] == b'jpegpng-', 'Bad image layout')
    require(VERTEX.unpack_from(result, 16) == (-.5, 1, .25, .5, 1) and
            VERTEX.unpack_from(result, 96) == (-.5, 1, -.25, .5, 1) and
            VERTEX.unpack_from(result, 196) == (.5, 0, 0, 1.25, 0), 'Bad axes, scale, or UVs')
    for fn, invalid in ((compile_grass, raw), (extract, raw[:-1]), (extract, raw[:-12] + bytes(12))):
        try:
            fn(invalid)
        except ValueError:
            continue
        raise ValueError('Accepted malformed or unpinned input')
    print('Grass bundle self-test passed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('source', type=Path, nargs='?')
    parser.add_argument('output', type=Path, nargs='?')
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    if not args.source or not args.output or args.source.resolve() == args.output.resolve():
        parser.error('Supply separate input GLB and output BIN paths')
    try:
        result = compile_grass(args.source.read_bytes())
        temp = tempfile.NamedTemporaryFile(dir=args.output.parent, delete=False)
        try:
            with temp:
                temp.write(result)
            Path(temp.name).replace(args.output)
        finally:
            Path(temp.name).unlink(missing_ok=True)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(f'{args.output}: {len(result)} bytes, SHA256 {hashlib.sha256(result).hexdigest()}')


if __name__ == '__main__':
    main()
