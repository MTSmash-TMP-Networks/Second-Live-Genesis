"""Pack the optional, locally supplied harbor props for the browser.

Only exact exports are accepted: mesh indices, axes, texture channels and
ground anchors below refer to those two files, not arbitrary GLB uploads.
Requires Pillow in the asset build stage. Never downloads anything.
"""
import hashlib
import io
import json
from pathlib import Path
import struct
import sys

from PIL import Image

CITY = 'city_props_collection_volume_1.glb'
FOREST = 'low_poly_tree_scene_free.glb'
SOURCE = {
    CITY: '59d51e07e0a5e327df687009f89e6140f3433a6e6467d2f49759d947ccdc448a',
    FOREST: '3304a0ba9ab2d3e5b2f8216a4326836577dca80f00b0ee541b65a9459cae2e01',
}
# The city collection is in cm; the tree's scale is fitted to a 6 m street tree.
# The scene uses +Y up, +Z forwards. Tree pivot is the trunk, not leaf bounds.
PARTS = {
    CITY: [
        ('shelter', [(24,512),(25,448)]),
        ('bench', [(10,256)]),
        ('bin', [(4,32)]),
        ('lamp', [(15,256)]),
        ('hydrant', [(16,192)]),
    ],
    FOREST: [('tree', [(2670,256),(2671,512)])],
}


def align(buf, byte=b'\0'):
    return buf + byte * (-len(buf) % 4)


def axes(name, p):
    x,y,z = p
    if name == 'tree':
        return x,-z,y
    if name == 'bench':
        return z,y,-x
    return p


def pack(path, target):
    data = path.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    if sha != SOURCE[path.name]:
        raise ValueError(f'{path.name}: unsupported model revision')
    size, = struct.unpack_from('<I',data,12)
    model = json.loads(data[20:20+size])
    binary = memoryview(data)[28+size:]
    scene = dict(nodes=[])
    credits = dict(model['asset']['extras'],sourceSha256=sha,
                   changes='Selected meshes, grounded pivots, resized textures and simplified PBR materials')
    doc = dict(asset=dict(version='2.0',extras=credits),scene=0,scenes=[scene],nodes=[],
               meshes=[],materials=[],textures=[],images=[],bufferViews=[],accessors=[])
    blob = bytearray()

    def source_view(index):
        v=model['bufferViews'][index]
        start=v.get('byteOffset',0)
        return binary[start:start+v['byteLength']]

    def read(index):
        a=model['accessors'][index]
        components={'VEC3':3,'VEC2':2,'SCALAR':1}[a['type']]
        fmt=struct.Struct('<'+str(components)+{5123:'H',5125:'I',5126:'f'}[a['componentType']])
        offset=a.get('byteOffset',0)
        return list(fmt.iter_unpack(source_view(a['bufferView'])[offset:offset+fmt.size*a['count']]))

    def view(payload):
        index=len(doc['bufferViews'])
        doc['bufferViews'].append(dict(buffer=0,byteOffset=len(blob),byteLength=len(payload)))
        blob.extend(align(payload))
        return index

    def accessor(rows,kind,position=False):
        fmt=struct.Struct({'VEC3':'<3f','VEC2':'<2f','SCALAR':'<H'}[kind])
        buf=b''.join(fmt.pack(*v) for v in rows)
        a=dict(bufferView=view(buf),count=len(rows),componentType=5123 if kind=='SCALAR' else 5126,type=kind)
        if position:
            values=list(fmt.iter_unpack(buf))
            a.update(min=list(map(min,zip(*values))),max=list(map(max,zip(*values))))
        doc['accessors'].append(a)
        return len(doc['accessors'])-1

    def source_texture(info):
        src=model['textures'][info['index']]['source']
        return Image.open(io.BytesIO(source_view(model['images'][src]['bufferView'])))

    def texture(info,limit):
        img=source_texture(info)
        alpha='A' in img.getbands()
        img=img.convert('RGBA' if alpha else 'RGB')
        img.thumbnail((limit,limit),Image.Resampling.LANCZOS)
        encoded=io.BytesIO()
        img.save(encoded,format='PNG' if alpha else 'JPEG',quality=86,optimize=True)
        index=len(doc['images'])
        doc['images'].append(dict(bufferView=view(encoded.getvalue()),mimeType='image/png' if alpha else 'image/jpeg'))
        doc['textures'].append(dict(source=index))
        return dict(index=index)

    def material(index,limit):
        src=model['materials'][index]
        color=texture(src['pbrMetallicRoughness']['baseColorTexture'],limit)
        pbr=dict(baseColorTexture=color,metallicFactor=0,roughnessFactor=.72)
        m=dict(name=src['name'],pbrMetallicRoughness=pbr,doubleSided=True)
        if 'alphaMode' in src:
            m['alphaMode']=src['alphaMode']
        if src['name']=='Light_shader':
            m.update(emissiveFactor=[.65,.55,.42],emissiveTexture=texture(src['emissiveTexture'],128))
        doc['materials'].append(m)
        return len(doc['materials'])-1

    def layers(index,mat,indices,uvs):
        # The shelter exports the same alpha material for glass and frame.
        # Let the frame write depth first, otherwise the built-in bench
        # can disappear behind glass when viewed from the open side.
        src=model['materials'][index]
        if src['name']!='Structure_shader':
            return [(mat,indices)]
        alpha=source_texture(src['pbrMetallicRoughness']['baseColorTexture']).getchannel('A')
        panels,solid=[],[]
        for start in range(0,len(indices),3):
            tri=indices[start:start+3]
            uv=[uvs[i] for i, in tri]
            x,y=[int(sum(axis)*n/3) for axis,n in zip(zip(*uv),alpha.size)]
            (panels if alpha.getpixel((x,y))<200 else solid).extend(tri)
        opaque=dict(doc['materials'][mat],name='Shelter frame',alphaMode='OPAQUE')
        doc['materials'].append(opaque)
        return [(len(doc['materials'])-1,solid),(mat,panels)]

    for name,parts in PARTS[path.name]:
        meshes=[]
        for i,limit in parts:
            p=model['meshes'][i]['primitives'][0]
            attr=p['attributes']
            points=[axes(name,xyz) for xyz in read(attr['POSITION'])]
            meshes.append((p,limit,points))
        extent=list(zip(*(pt for _,_,pts in meshes for pt in pts)))
        size=[max(c)-min(c) for c in extent]
        center=[(max(c)+min(c))/2 for c in extent]
        center[1]=min(extent[1])
        factor=.01
        if name=='tree':
            center[0]=center[2]=0
            factor=6/size[1]
        primitives=[]
        for p,limit,points in meshes:
            attrs=p['attributes']
            uvs=read(attrs['TEXCOORD_0'])
            normals=read(attrs['NORMAL'])
            # Weld only identical position/normal/UV triples. Preserve hard
            # edges and UV seams; no tangent buffer is needed without normal maps.
            vertices={}
            indices=[]
            for (i,) in read(p['indices']):
                v=tuple((a-b)*factor for a,b in zip(points[i],center))
                key=(v,axes(name,normals[i]),uvs[i])
                indices.append((vertices.setdefault(key,len(vertices)),))
            pos,norm,uv=zip(*vertices)
            attributes=dict(POSITION=accessor(pos,'VEC3',True),NORMAL=accessor(norm,'VEC3'),
                            TEXCOORD_0=accessor(uv,'VEC2'))
            mat=material(p['material'],limit)
            for layer,triangles in layers(p['material'],mat,indices,uv):
                primitives.append(dict(attributes=attributes,indices=accessor(triangles,'SCALAR'),
                                       material=layer))
        scene['nodes'].append(len(doc['nodes']))
        doc['nodes'].append(dict(name=name,mesh=len(doc['meshes'])))
        doc['meshes'].append(dict(name=name,primitives=primitives))
    doc['buffers']=[dict(byteLength=len(blob))]
    header=align(json.dumps(doc,separators=(',',':'),allow_nan=False).encode(),b' ')
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_bytes(struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(blob),len(header),b'JSON')
                       +header+struct.pack('<I4s',len(blob),b'BIN\0')+blob)


def main(source,output):
    for src,name in ((CITY,'props.glb'),(FOREST,'tree.glb')):
        path=source/src
        if path.is_file():
            pack(path,output/name)
            print('Bundled',name)


if __name__=='__main__':
    if len(sys.argv)!=3:
        raise SystemExit('Usage: bundle_harbor_props.py SOURCE_DIR OUTPUT_DIR')
    main(Path(sys.argv[1]),Path(sys.argv[2]))
