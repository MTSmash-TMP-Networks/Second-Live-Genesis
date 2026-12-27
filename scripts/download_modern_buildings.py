#!/usr/bin/env python3
"""Download the selected CC0 village models at build time, with source checksums."""
import hashlib
import io
import json
import re
import struct
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from PIL import Image
from download_service_assets import LIMIT, validate

API='https://3d-api.freegameui.net/v1/assets/model/'
PAGE='https://3d.freegameui.net/en/models/'
MODELS={'house-a':'house-suburban-a-kit','house-b':'house-tokyo-box-b-kit',
        'shop-a':'tokyo-convenience-store-kit'}
# Current publisher GLBs include models up to 121.2 MiB before optimization.
RAW_LIMIT=128*1024*1024
Image.MAX_IMAGE_PIXELS=4096*4096

def permitted(url):
    p=urlsplit(url)
    host=p.hostname or ''
    return p.scheme=='https' and (host=='freegameui.net' or host.endswith('.freegameui.net')) and not p.username and not p.password and p.port in (None,443)

class SafeRedirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        if not permitted(newurl):raise ValueError('Unapproved redirect')
        return super().redirect_request(req,fp,code,msg,headers,newurl)

def fetch(url,limit):
    if not permitted(url):raise ValueError('Unapproved host')
    for attempt in range(3):
        try:
            with build_opener(SafeRedirect()).open(Request(url,headers={'User-Agent':'SecondLive/0.15.60 asset-build'}),timeout=60) as res:
                if not permitted(res.geturl()):raise ValueError('Unapproved final host')
                raw=res.read(limit+1)
            if not 0<len(raw)<=limit:raise ValueError('Download budget exceeded')
            return raw
        except OSError:
            if attempt==2:raise
            time.sleep(2*(attempt+1))

def records(value):
    if isinstance(value,dict):
        if 'filename' in value and 'download_url' in value:yield value
        for item in value.values():
            if isinstance(item,(dict,list)):yield from records(item)
    elif isinstance(value,list):
        for item in value:yield from records(item)

def file_record(detail,slug):
    files=[v for v in records(detail) if v.get('filename')==slug+'.glb' and v.get('downloadable') is True]
    if len(files)!=1:raise ValueError('Missing unique downloadable GLB: '+slug)
    row=files[0];size=row.get('size');sha=row.get('sha256');url=row.get('download_url')
    if type(size) is not int or not 32<=size<=RAW_LIMIT:raise ValueError('Invalid source size')
    if not isinstance(sha,str) or not re.fullmatch('[a-fA-F0-9]{64}',sha):raise ValueError('Missing source SHA-256')
    if not isinstance(url,str) or not permitted(url):raise ValueError('Invalid publisher download URL')
    return size,sha.lower(),url

def read_glb(raw):
    if not 32<=len(raw)<=RAW_LIMIT or struct.unpack_from('<4sII',raw)!=(b'glTF',2,len(raw)):raise ValueError('Invalid GLB')
    n,tag=struct.unpack_from('<I4s',raw,12)
    if tag!=b'JSON' or n%4 or 28+n>len(raw):raise ValueError('Invalid JSON chunk')
    doc=json.loads(raw[20:20+n])
    size,tag=struct.unpack_from('<I4s',raw,20+n)
    if tag!=b'BIN\x00' or size%4 or 28+n+size!=len(raw):raise ValueError('Invalid binary chunk')
    buffers=doc.get('buffers',[])
    if len(buffers)!=1 or 'uri' in buffers[0] or not 0<buffers[0].get('byteLength',0)<=size:raise ValueError('Invalid embedded buffer')
    ext=set(doc.get('extensionsUsed',[])+doc.get('extensionsRequired',[]))
    if ext.intersection(('EXT_meshopt_compression','KHR_draco_mesh_compression','KHR_texture_basisu')):raise ValueError('Compressed model needs dedicated converter')
    if not doc.get('meshes') or not doc.get('scenes'):raise ValueError('Empty model')
    return doc,raw[28+n:]

def write_glb(doc,binary):
    js=json.dumps(doc,separators=(',',':'),ensure_ascii=True).encode()
    js+=b' '*(-len(js)%4)
    binary=bytes(binary)+b'\x00'*(-len(binary)%4)
    return struct.pack('<4sII',b'glTF',2,28+len(js)+len(binary))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(binary),b'BIN\x00')+binary

def resize_textures(raw,side):
    doc,binary=read_glb(raw);views=doc.get('bufferViews',[]);images=doc.get('images',[])
    if len(views)>16000 or len(images)>96:raise ValueError('Too many GLB resources')
    used={a.get('bufferView') for a in doc.get('accessors',[])}
    for a in doc.get('accessors',[]):
        for key in ('indices','values'):
            if key in a.get('sparse',{}):used.add(a['sparse'][key].get('bufferView'))
    def view_bytes(v):
        start,length=v.get('byteOffset',0),v['byteLength']
        if v.get('buffer')!=0 or start<0 or length<=0 or start+length>len(binary) or v.get('extensions'):raise ValueError('Invalid buffer view')
        return binary[start:start+length]
    replace={}
    for im in images:
        i=im.get('bufferView')
        if 'uri' in im or type(i) is not int or not 0<=i<len(views) or i in used or im.get('mimeType') not in ('image/png','image/jpeg','image/webp'):raise ValueError('Unsupported image resource')
        if i not in replace:
            with Image.open(io.BytesIO(view_bytes(views[i]))) as image:
                if image.width*image.height>Image.MAX_IMAGE_PIXELS or max(image.size)>8192:raise ValueError('Texture pixel budget exceeded')
                img=image.convert('RGBA' if 'A' in image.getbands() or 'transparency' in image.info else 'RGB')
                img.thumbnail((side,side),Image.Resampling.LANCZOS)
                out=io.BytesIO();img.save(out,format='PNG',compress_level=6);replace[i]=out.getvalue()
        im['mimeType']='image/png'
    packed=bytearray()
    for i,v in enumerate(views):
        data=replace[i] if i in replace else view_bytes(v)
        packed.extend(b'\x00'*(-len(packed)%4));v.update(byteOffset=len(packed),byteLength=len(data));packed.extend(data)
    packed.extend(b'\x00'*(-len(packed)%4));doc['buffers'][0]['byteLength']=len(packed)
    return write_glb(doc,packed)

def acquire(slug):
    detail=json.loads(fetch(API+slug,2*1024*1024))
    size,digest,url=file_record(detail,slug)
    raw=fetch(url,size)
    if len(raw)!=size or hashlib.sha256(raw).hexdigest()!=digest:raise ValueError('Publisher checksum mismatch')
    # Select the largest texture tier that fits the existing service model
    # budget. Preserve every mesh, node and material, including door geometry.
    for side in (1024,768,512,384,256):
        cooked=resize_textures(raw,side)
        if len(cooked)>LIMIT:
            print('Modern building texture tier over budget:',slug,side,'px;',
                  len(cooked),'bytes >',LIMIT,flush=True)
            continue
        tris=validate(cooked)
        print('Modern building:',slug,size,'->',len(cooked),'bytes;',tris,'triangles; texture max',side,flush=True)
        return cooked,{'author':'Free Game 3D Assets','source':PAGE+slug,'license':'CC0-1.0',
                       'sha256':hashlib.sha256(cooked).hexdigest(),'origin_sha256':digest,
                       'origin_bytes':size,'asset_id':slug,'texture_max':side}
    raise ValueError('Optimized building exceeds budget: '+slug)

def install(folder):
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    path=folder/'manifest.json'
    if path.is_symlink() or path.exists() and path.stat().st_size>64*1024:raise ValueError('Invalid manifest')
    manifest=json.loads(path.read_text('utf8')) if path.exists() else {'models':{}}
    entries=manifest.setdefault('models',{})
    if not isinstance(entries,dict):raise ValueError('Invalid model records')
    for key,slug in MODELS.items():
        dest=folder/(key+'.glb')
        if key in entries:
            print('Preserve explicit operator override:',key,flush=True);continue
        if dest.exists() or dest.is_symlink():raise ValueError('Unregistered model would be overwritten: '+key)
        raw,meta=acquire(slug)
        tmp=dest.with_suffix('.tmp')
        if tmp.exists() or tmp.is_symlink():raise ValueError('Unsafe temporary path')
        tmp.write_bytes(raw);tmp.replace(dest);entries[key]=meta
    tmp=path.with_suffix('.tmp')
    if tmp.exists() or tmp.is_symlink():raise ValueError('Unsafe temporary manifest')
    tmp.write_text(json.dumps(manifest,indent=2),'utf8');tmp.replace(path)

def self_test():
    from unittest.mock import patch
    pixels=io.BytesIO();Image.new('RGBA',(128,64),(10,20,30,128)).save(pixels,format='PNG')
    geom=struct.pack('<9f',0.,0.,0.,1.,0.,0.,0.,1.,0.);png=pixels.getvalue()
    doc={'asset':{'version':'2.0'},'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0,'name':'OriginalDoor'}],
         'meshes':[{'primitives':[{'attributes':{'POSITION':0},'material':0}]}],
         'accessors':[{'bufferView':0,'componentType':5126,'count':3,'type':'VEC3'}],
         'bufferViews':[{'buffer':0,'byteOffset':0,'byteLength':len(geom)},
                        {'buffer':0,'byteOffset':len(geom),'byteLength':len(png)}],
         'buffers':[{'byteLength':len(geom)+len(png)}],'images':[{'bufferView':1,'mimeType':'image/png'}],
         'textures':[{'source':0}],'materials':[{'pbrMetallicRoughness':{'baseColorTexture':{'index':0}}}]}
    raw=write_glb(doc,geom+png);cooked=resize_textures(raw,32);actual,binary=read_glb(cooked)
    assert binary[:len(geom)]==geom and actual['nodes']==doc['nodes'] and actual['materials']==doc['materials']
    v=actual['bufferViews'][1]
    with Image.open(io.BytesIO(binary[v['byteOffset']:v['byteOffset']+v['byteLength']])) as im:
        assert im.size==(32,16) and im.getpixel((0,0))[3]==128
    assert validate(cooked)==1
    assert not permitted('https://freegameui.net.example.org/model.glb')
    # Publisher metadata observed during a fresh Debian 13 install.
    # Only the incoming GLB limit increases; cooked models still use LIMIT.
    reported_sizes={'house-a':107884844,'house-b':74992716,'shop-a':127085632}
    for key,reported_size in reported_sizes.items():
        slug=MODELS[key]
        row={'filename':slug+'.glb','downloadable':True,'size':reported_size,
             'sha256':'a'*64,'download_url':API+'fixture'}
        detail={'data':{'files':[row]}}
        assert file_record(detail,slug)==(reported_size,'a'*64,API+'fixture')
        for invalid_size in (RAW_LIMIT+1,31,str(reported_size),True):
            row['size']=invalid_size
            try:file_record(detail,slug)
            except ValueError:pass
            else:raise AssertionError('Invalid source size accepted: '+repr(invalid_size))
        row['size']=RAW_LIMIT
        assert file_record(detail,slug)[0]==RAW_LIMIT
    slug=MODELS['house-a'];row={'filename':slug+'.glb','downloadable':True,'size':len(raw),
        'sha256':hashlib.sha256(raw).hexdigest(),'download_url':API+'fixture'}
    detail=json.dumps({'data':{'files':[row]}}).encode()
    with patch(__name__+'.fetch',side_effect=[detail,raw]):
        data,info=acquire(slug);assert info['origin_sha256']==row['sha256'] and validate(data)==1
    with patch(__name__+'.fetch',side_effect=[detail,raw[:-1]]):
        try:acquire(slug)
        except ValueError:pass
        else:raise AssertionError('Bad source checksum accepted')
    # Real noisy textures force the measured 384/256px fallback paths,
    # without weakening geometry, alpha, checksum or the runtime byte cap.
    from random import Random
    pixels=io.BytesIO()
    Image.frombytes('RGBA',(512,512),Random(42).randbytes(512*512*4)).save(pixels,format='PNG')
    noisy_png=pixels.getvalue()
    noisy_doc=json.loads(json.dumps(doc))
    noisy_doc['bufferViews'][1]['byteLength']=len(noisy_png)
    noisy_doc['buffers'][0]['byteLength']=len(geom)+len(noisy_png)
    noisy=write_glb(noisy_doc,geom+noisy_png)
    sizes={side:len(resize_textures(noisy,side)) for side in (512,384,256)}
    assert sizes[512]>sizes[384]>sizes[256]
    row.update(size=len(noisy),sha256=hashlib.sha256(noisy).hexdigest())
    detail=json.dumps({'data':{'files':[row]}}).encode()
    for side in (384,256):
        with patch(__name__+'.LIMIT',sizes[side]),patch(__name__+'.fetch',side_effect=[detail,noisy]):
            selected,info=acquire(slug)
        assert info['texture_max']==side and len(selected)==sizes[side]
        assert info['origin_sha256']==row['sha256'] and validate(selected)==1
        selected_doc,selected_bin=read_glb(selected)
        assert selected_bin[:len(geom)]==geom and selected_doc['nodes']==doc['nodes']
        assert selected_doc['meshes']==doc['meshes'] and selected_doc['materials']==doc['materials']
        view=selected_doc['bufferViews'][1]
        with Image.open(io.BytesIO(selected_bin[view['byteOffset']:view['byteOffset']+view['byteLength']])) as im:
            assert im.size==(side,side) and 'A' in im.getbands()
    with patch(__name__+'.LIMIT',sizes[256]-1),patch(__name__+'.fetch',side_effect=[detail,noisy]):
        try:acquire(slug)
        except ValueError as exc:assert 'exceeds budget' in str(exc)
        else:raise AssertionError('Oversized optimized building accepted')
    print('Modern building repack, geometry, alpha and checksum self-test passed',flush=True)

if __name__=='__main__':
    if len(sys.argv)!=2:raise SystemExit('Usage: download_modern_buildings.py --self-test|OUTPUT')
    if sys.argv[1]=='--self-test':self_test()
    else:install(sys.argv[1])
