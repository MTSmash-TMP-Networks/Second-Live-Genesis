import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {AvatarImagePool,configureAvatarQuality,parseAvatar,releaseAvatarImages} from './avatar_images.js';
import {cloneVillageTemplate,releaseAvatarScene} from './realistic_character.js';
import catalog from './rocketbox_manifest.json';

const bitmap=()=>({width:1,height:1,closes:0,close(){this.closes++;}});
const bytes=new Uint8Array([0,8,255,37]).buffer;
const options={premultiplyAlpha:'none',colorSpaceConversion:'none'};
{
 const decoded=[],pool=new AvatarImagePool(async()=>{const image=bitmap();decoded.push(image);return image;});
 const a=pool.owner(),b=pool.owner();
 const [first,again,otherOwner]=await Promise.all([
  a.acquire(bytes,'image/png',options),a.acquire(bytes.slice(0),'image/png',options),
  b.acquire(bytes,'image/png',{colorSpaceConversion:'none',premultiplyAlpha:'none'})
 ]);
 assert.equal(decoded.length,1);assert.equal(first,again);assert.equal(first,otherOwner);
 assert.equal(pool.entries.keys().next().value,'image/png:[["colorSpaceConversion","none"],["premultiplyAlpha","none"]]:4:1355899585','Original FNV32 key remains stable');
 assert.notEqual(await a.acquire(new Uint8Array([0,8,255,38]).buffer,'image/png',options),first);
 assert.notEqual(await a.acquire(new Uint8Array([0,8,255,37,0]).buffer,'image/png',options),first);
 assert.notEqual(await a.acquire(bytes,'image/webp',options),first);
 assert.notEqual(await a.acquire(bytes,'image/png',{...options,imageOrientation:'flipY'}),first);
 assert.equal(decoded.length,5);
 a.release();a.release();
 assert.equal(first.data.closes,0,'Another parsed avatar still owns these pixels');
 assert.deepEqual(decoded.slice(1).map(i=>i.closes),[1,1,1,1]);
 b.release();b.release();assert.deepEqual(decoded.map(i=>i.closes),[1,1,1,1,1]);assert.equal(pool.entries.size,0);
 await assert.rejects(a.acquire(bytes,'image/png',options),/released/);
}
{
 // Both payloads hash to 3215497948. Exact byte equality must remain the
 // final check, so a hash collision cannot replace an avatar's texture.
 const a=new Uint8Array([139,210,246,50,216,29,95,252]).buffer,b=new Uint8Array([39,26,45,57,115,85,95,215]).buffer;
 const pool=new AvatarImagePool(async()=>bitmap()),owner=pool.owner();
 const first=await owner.acquire(a,'image/png',options),second=await owner.acquire(b,'image/png',options);
 assert.equal(pool.entries.size,1);assert.equal(pool.entries.values().next().value.length,2);
 assert.notEqual(first,second);
 assert.equal(await owner.acquire(a.slice(0),'image/png',options),first);
 assert.equal(await owner.acquire(b.slice(0),'image/png',options),second);
 owner.release();assert.equal(first.data.closes,1);assert.equal(second.data.closes,1);assert.equal(pool.entries.size,0);
}
{
 let finish;const image=bitmap(),pool=new AvatarImagePool(()=>new Promise(resolve=>{finish=resolve;}));
 const owner=pool.owner(),pending=owner.acquire(bytes,'image/png',options);
 const rejected=assert.rejects(pending,/released/);
 await Promise.resolve();owner.release();assert.equal(pool.entries.size,0);
 finish(image);await rejected;owner.release();assert.equal(image.closes,1,'Late decode must close exactly once');
}
{
 let attempts=0;const image=bitmap(),pool=new AvatarImagePool(async()=>{if(!attempts++)throw Error('Decode failed');return image;});
 const a=pool.owner(),b=pool.owner();
 await Promise.all([assert.rejects(a.acquire(bytes,'image/png',options),/Decode failed/),assert.rejects(b.acquire(bytes,'image/png',options),/Decode failed/)]);
 assert.equal(attempts,1);assert.equal(pool.entries.size,0);
 const recovered=await b.acquire(bytes,'image/png',options);assert.equal(recovered.data,image);assert.equal(attempts,2);
 a.release();assert.equal(image.closes,0);b.release();assert.equal(image.closes,1);
}
console.log('Avatar images: concurrent ownership, distinct decode options, failure retry and late release verified');

// Real GLTFLoader parsing with an instrumented image decoder. This gate checks
// byte identity, sharing and material semantics; Chromium checks actual pixels.
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>bitmap();
globalThis.Image=class{
 set src(value){assert.match(value,/^data:image\/webp;/);this.height=1;queueMicrotask(()=>this.onload?.());}
};
function makeGlb(){
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0AAAAABJRU5ErkJggg==','base64');
 const chunks=[],views=[];let length=0;
 function add(data){const chunk=Buffer.from(data.buffer??data,data.byteOffset??0,data.byteLength??data.length);const index=views.length;views.push({buffer:0,byteOffset:length,byteLength:chunk.length});chunks.push(chunk);length+=chunk.length;const padding=(4-length%4)%4;if(padding){chunks.push(Buffer.alloc(padding));length+=padding;}return index;}
 const position=add(new Float32Array([0,0,0,1,0,0,0,1,0])),uv=add(new Float32Array([0,0,1,0,0,1]));
 const image0=add(png),image1=add(png);
 const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'OriginalAvatar',mesh:0}],
  buffers:[{byteLength:length}],bufferViews:views,
  accessors:[{bufferView:position,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},
   {bufferView:uv,componentType:5126,count:3,type:'VEC2'}],
  meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1,TEXCOORD_1:1},material:0}]}],
  images:[{bufferView:image0,mimeType:'image/png',extras:{original:'first'}},{bufferView:image1,mimeType:'image/png',extras:{original:'second'}}],
  samplers:[{wrapS:33071,wrapT:33648,magFilter:9728,minFilter:9984},{wrapS:10497,wrapT:33071,magFilter:9729,minFilter:9729}],
  textures:[{source:0,sampler:0,name:'Color'},{source:1,sampler:1,name:'Normal'},{source:0,sampler:1,name:'Roughness'}],
  extensionsUsed:['KHR_texture_transform'],
  materials:[{name:'OriginalMaterial',pbrMetallicRoughness:{baseColorFactor:[.6,.7,.8,1],
   baseColorTexture:{index:0,extensions:{KHR_texture_transform:{offset:[.1,.2],rotation:.3,scale:[.5,.75],texCoord:1}}},
   metallicRoughnessTexture:{index:2},roughnessFactor:.8,metallicFactor:.4},normalTexture:{index:1,scale:.7}}]};
 let text=Buffer.from(JSON.stringify(json));text=Buffer.concat([text,Buffer.alloc((4-text.length%4)%4,32)]);
 const bin=Buffer.concat(chunks),header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
 header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+text.length+bin.length,8);
 header.writeUInt32LE(text.length,12);header.writeUInt32LE(0x4e4f534a,16);
 binHeader.writeUInt32LE(bin.length,0);binHeader.writeUInt32LE(0x004e4942,4);
 const glb=Buffer.concat([header,text,binHeader,bin]);return {bytes:glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),png};
}
function materialOf(scene){let material;scene.traverse(o=>{if(o.isMesh)material=o.material;});return material;}
function textureSettings(t){return {name:t.name,flipY:t.flipY,colorSpace:t.colorSpace,wrapS:t.wrapS,wrapT:t.wrapT,
 magFilter:t.magFilter,minFilter:t.minFilter,generateMipmaps:t.generateMipmaps,channel:t.channel,
 offset:t.offset.toArray(),repeat:t.repeat.toArray(),rotation:t.rotation,userData:t.userData};}
function resources(scene){const result={geometry:new Set(),materials:new Set(),textures:new Set(),skeletons:new Set()};
 scene.traverse(o=>{if(o.geometry)result.geometry.add(o.geometry);if(o.skeleton)result.skeletons.add(o.skeleton);
  for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){result.materials.add(m);for(const t of Object.values(m))if(t?.isTexture)result.textures.add(t);}});return result;}
{
 const fixture=makeGlb(),decoded=[];
 const pool=new AvatarImagePool(async(data,mime,opts)=>{
  assert.deepEqual(Buffer.from(data),fixture.png);assert.equal(mime,'image/png');assert.deepEqual(opts,options);
  const image=bitmap();decoded.push(image);return image;
 });
 const [a,b,baseline]=await Promise.all([parseAvatar(fixture.bytes.slice(0),pool),parseAvatar(fixture.bytes.slice(0),pool),new GLTFLoader().parseAsync(fixture.bytes.slice(0),'')]);
 assert.equal(decoded.length,1,'Separate GLBs and separate embedded bufferViews must share exact image bytes');
 const am=materialOf(a.scene),bm=materialOf(b.scene),original=materialOf(baseline.scene);
 for(const key of ['map','normalMap','roughnessMap','metalnessMap']){
  assert.ok(am[key]?.isTexture,key);assert.deepEqual(textureSettings(am[key]),textureSettings(original[key]),key);
  assert.equal(am[key].source,am.map.source);assert.equal(bm[key].source,am.map.source);
  assert.notEqual(am[key],bm[key]);assert.equal(am[key].image.width,1);assert.equal(am[key].image.height,1);
 }
 assert.notEqual(am.map,am.normalMap);assert.equal(am.map.colorSpace,THREE.SRGBColorSpace);assert.equal(am.normalMap.colorSpace,THREE.NoColorSpace);
 assert.deepEqual(am.color.toArray(),original.color.toArray());assert.equal(am.roughness,original.roughness);assert.equal(am.metalness,original.metalness);
 const clone=cloneVillageTemplate(a),cm=materialOf(clone.model);assert.equal(cm,am);
 clone.model.traverse(o=>{if(o.isMesh)o.material=o.material.clone();});const own=materialOf(clone.model);
 own.color.setRGB(1,0,0);assert.notDeepEqual(own.color.toArray(),am.color.toArray());assert.equal(own.map,am.map);
 releaseAvatarScene(clone.model,resources(a.scene));assert.equal(decoded[0].closes,0,'Actor clone must not release its template image owner');
 releaseAvatarScene(a.scene);releaseAvatarImages(a.scene);assert.equal(decoded[0].closes,0,'The second avatar remains live');
 releaseAvatarScene(b.scene);releaseAvatarImages(b.scene);assert.equal(decoded[0].closes,1);assert.equal(pool.entries.size,0);
 const baselineImages=new Set([...resources(baseline.scene).textures].map(t=>t.image));releaseAvatarScene(baseline.scene);for(const image of baselineImages)image.close();
}
console.log('Avatar GLTFLoader: original bytes, independent textures, color space, samplers, UV transforms and template lifetime preserved');

if(process.argv[2]){
 const bank=process.argv[2],models=[2,3,4,5,13,14,18].map(i=>catalog.models[i-1]);
 const expected=new Set(),decoded=new Map(),scenes=[];let imageCount=0;
 const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
 const pool=new AvatarImagePool(async(data,mime,opts)=>{
  assert.match(mime,/^image\/(?:png|jpeg|webp)$/);assert.deepEqual(opts,options);
  const key=hash(data);assert.ok(expected.has(key),'Decoder receives the exact original payload');assert.ok(!decoded.has(key),'Duplicate image decode');
  const image=bitmap();decoded.set(key,image);return image;
 });
 const assets=models.map(model=>{
  const bytes=readFileSync(join(bank,model.file));assert.equal(bytes.length,model.size);
  assert.equal(createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex'),model.sha,'Pinned avatar integrity');
  const jsonLength=bytes.readUInt32LE(12),json=JSON.parse(bytes.subarray(20,20+jsonLength).toString('utf8'));
  const binStart=28+jsonLength;
  for(const image of json.images){const view=json.bufferViews[image.bufferView];assert.ok(view,'Original images are embedded');
   const offset=binStart+(view.byteOffset??0);expected.add(hash(bytes.subarray(offset,offset+view.byteLength)));imageCount++;}
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 });
 assert.equal(imageCount,148);assert.equal(expected.size,83);
 for(const asset of assets)scenes.push((await parseAvatar(asset,pool)).scene);
 assert.equal(decoded.size,expected.size);
 const sources=new Set(scenes.flatMap(scene=>[...resources(scene).textures].map(t=>t.source)));
 assert.equal(sources.size,83);for(const image of decoded.values())assert.equal(image.closes,0);
 for(const scene of scenes)releaseAvatarScene(scene);
 assert.equal(pool.entries.size,0);for(const image of decoded.values())assert.equal(image.closes,1);
 console.log('Original hospital avatars: 7 identities / 148 embedded images / 83 exact shared sources; every owner released');
 const widths=[],profiles=new AvatarImagePool(async(data,mime,opts)=>{
  assert.ok(expected.has(hash(data)));assert.equal(mime,'image/webp');
  widths.push(opts.resizeWidth);assert.equal(opts.resizeHeight,undefined);
  return bitmap();
 });
 const decode=async options=>(await parseAvatar(assets[0].slice(0),profiles,options)).scene;
 configureAvatarQuality('2k');
 const player=await decode(),count=widths.length;
 assert.ok(count>0&&widths.every(w=>w===undefined),'Desktop player retains native texture sizes');
 const resident=await decode({compact:true});
 assert.equal(widths.length,2*count);
 assert.ok(widths.slice(count).every(w=>w===1024),'Resident NPCs use the 1K decode path');
 configureAvatarQuality('1k');
 const compactPlayer=await decode(),external=await decode({compact:false});
 assert.equal(widths.length,2*count,'Identical texture sizes share the same sources');
 const sourcesOf=scene=>new Set([...resources(scene).textures].map(t=>t.source));
 assert.ok([...sourcesOf(player)].every(s=>!sourcesOf(resident).has(s)));
 assert.deepEqual(sourcesOf(compactPlayer),sourcesOf(resident));
 assert.deepEqual(sourcesOf(external),sourcesOf(player));
 for(const scene of [player,resident,compactPlayer,external])releaseAvatarScene(scene);
 configureAvatarQuality('2k');assert.equal(profiles.entries.size,0);
 console.log('Real avatar sources verified for 1K, 2K, shared resident NPCs and native custom uploads');
}
