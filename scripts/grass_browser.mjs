import * as THREE from 'three';
import {GrassField,grassLawn,loadGrassField,grassPayload} from '../web/engine/grass_field.js';
import {NatureSurface} from '../web/engine/free_nature.js';

const check=(condition,message)=>{if(!condition)throw Error(message);};

// Build a synthetic clump and two tiny textures locally. The private
// installation file and the creator's artwork never enter CI or the repo.
async function fixture(){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=16;
 const ctx=canvas.getContext('2d'),image=type=>new Promise(resolve=>canvas.toBlob(resolve,type));
 ctx.fillStyle='#59482a';ctx.fillRect(0,0,16,16);
 const ground=await image('image/jpeg');
 ctx.clearRect(0,0,16,16);ctx.fillStyle='#50b83b';ctx.fillRect(0,0,16,9);ctx.fillRect(3,9,3,7);
 const blades=await image('image/png'),data=new ArrayBuffer(256),v=new DataView(data);
 new Uint8Array(data).set(new TextEncoder().encode('SLGRASS1'));
 v.setUint32(8,ground.size,true);v.setUint32(12,blades.size,true);
 let at=16;
 for(let i=0;i<3;i++){
  // Model the shared opaque root line and a UV seam inside each quad.
  const lean=(i-1)*.15;
  for(const [x,y] of [[-.5,1],[.5,0],[.5,1],[-.5,0]]){
   for(const f of [x,y,lean*y,x+.8,y*.9]){v.setFloat32(at,f,true);at+=4;}
  }
 }
 return new Blob([data,ground,blades]).arrayBuffer();
}

async function grassRecovery(raw,sha256){
 const original=globalThis.fetch,reads=[];
 const manifest={textures:{},grassField:{file:'grass-field.bin',bytes:raw.byteLength,sha256}};
 const surface=()=>new NatureSurface(new THREE.Scene(),
  new THREE.Mesh(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({map:new THREE.Texture()})),{});
 let directories=0;
 try{
  globalThis.fetch=async(url,{cache}={})=>{
   if(url.includes('/vegetation/'))return Response.json({models:{}});
   if(url.endsWith('/nature/manifest.json')){
    directories++;
    return directories<=3?new Response(null,{status:502}):Response.json({textures:{}});
   }
   check(url.endsWith('grass-field.bin?v='+sha256.slice(0,12)),'Unexpected grass URL');
   reads.push(cache);
   const bytes=raw.slice(0);
   if(reads.length===1)new Uint8Array(bytes)[16]^=1;
   return new Response(bytes);
  };
  const preview=surface();
  const error=await preview.assetReady.then(()=>null,e=>e);
  check(/502/.test(error?.message)&&directories===3,'Failed nature directory must not silently complete');
  await preview.prepareAssets(manifest);
  const field=preview.grassField;
  check(field&&preview.groundMaterial.defines.SL_MEADOW&&reads.join(',')==='default,no-store','Retry corrupt grass with fresh bytes');
  await preview.prepareAssets(manifest);
  check(field===preview.grassField&&reads.length===2&&directories===3,'Reuse installed field after the preview recovers');
  const late=surface();
  await late.assetReady;
  check(!late.grassField,'A valid installation without private grass still works');
  await late.prepareAssets(manifest);
  check(late.grassField&&directories===4&&reads.length===3,'Entry plan must restore grass missing in the preview');
 }finally{globalThis.fetch=original;}
}

export async function grassBrowser(renderer){
 const raw=await fixture(),bad=raw.slice(0);new DataView(bad).setFloat32(16,NaN,true);
 let invalid=false;try{grassPayload(bad);}catch{invalid=true;}
 check(invalid,'invalid grass geometry');
 const hash=await crypto.subtle.digest('SHA-256',raw);
 const sha256=[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
 await grassRecovery(raw,sha256);
 const original=globalThis.fetch;let pack,requests=0;
 try{
  globalThis.fetch=async url=>{
   check(url==='/assets/polyhaven/nature/grass-field.bin?v='+sha256.slice(0,12),'grass version mismatch');
   requests++;return new Response(raw);
  };
  pack=await loadGrassField({file:'grass-field.bin',bytes:raw.byteLength,sha256});
 }finally{globalThis.fetch=original;}
 check(requests===1&&pack.geometry.index.count===18&&!pack.map.flipY,'one original tuft, single texture decode');
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(60,240/135,.02,60);
 camera.position.set(1,1,1);camera.lookAt(1,0,-1);
 scene.add(new THREE.HemisphereLight(0xffffff,0x69716a,2));
 const lawn=new THREE.MeshStandardMaterial();grassLawn(lawn,pack.ground);
 const floor=new THREE.InstancedMesh(new THREE.BoxGeometry(),lawn,1);
 floor.setMatrixAt(0,new THREE.Matrix4().makeScale(65,.1,65).setPosition(0,-.05,0));
 scene.add(floor);
 const wind={plantTime:{value:0},plantWind:{value:1}},snow={value:0};
 const field=new GrassField(scene,pack,wind,snow),player={x:1,z:1};
 const doc={half:160,step:2,heights:new Array(161**2).fill(0)};
 field.reset(doc,()=>false);
 await field.prepare(player);
 const gl=renderer.getContext(),pixels=new Uint8Array(240*135*4);
 const read=()=>{
  renderer.render(scene,camera);gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  check(gl.getError()===gl.NO_ERROR,'Grass rendering generated WebGL errors');
 };
 read();
 const greenPixels=()=>{
  let n=0;
  for(let i=0;i<pixels.length;i+=4)if(pixels[i+1]>pixels[i]*1.3)n++;
  return n;
 };
 const green=greenPixels(),{calls,triangles}=renderer.info.render;
 check(green>120&&triangles>100&&triangles<140000&&calls<=70,'Visible original grass and bounded draw count');
 // Isolate actual blade pixels. Keep the player fixed as a probe camera
 // inspects patches from above, including the new range past 48 m.
 floor.visible=false;
 const probe=distance=>{
  camera.position.set(1,4,1-distance);camera.lookAt(1,0,.98-distance);
  read();return greenPixels();
 };
 const near=probe(0),distant=probe(34),outerGrass=probe(72);
 check(near>240*135*.65&&distant>600&&distant<near&&outerGrass>120&&outerGrass<distant&&probe(104)===0,
  'Unexpected grass coverage at 0 / 34 / 72 m: '+near+' / '+distant+' / '+outerGrass);
 floor.visible=true;
 camera.position.set(1,1,1);camera.lookAt(1,0,-1);
 const close=field.layers[0],far=field.layers.at(-1),slots=field.root.children.length;
 check(slots<=207&&far.reach===96,'Residency must be bounded');
 const resident=close.tiles.get(0).mesh,version=resident.instanceMatrix.version;
 const outer=far.tiles.get(-2).mesh,outerVersion=outer.instanceMatrix.version;
 // Cross two page boundaries. Compare the rendered lane pixels with the
 // same stationary view and wind, so this also exercises GPU uploads.
 camera.position.set(0,3,0);camera.lookAt(0,0,-.001);
 field.tracks.update(100);read();
 const clean=pixels.slice(),cleanCalls=renderer.info.render.calls;
 for(const x of [-.74,.74])field.tracks.stamp([x,-1.65],[x,1.65],.22,.85);
 field.tracks.update(100);read();
 const change=(x,r)=>{
  let delta=0;
  for(let y=15;y<120;y++)for(let u=x-r;u<=x+r;u++){
   const k=4*(y*240+u)+1;
   delta+=clean[k]-pixels[k];
  }
  return delta/(105*(2*r+1));
 };
 const left=change(90,6),right=change(150,6),centre=change(120,3);
 check(left>8&&right>8&&Math.abs(centre)<2,'Two distinct wheel tracks: '+[left,centre,right]);
 check(renderer.info.render.calls===cleanCalls&&resident.instanceMatrix.version===version,'Tracks rebuilt or redrew grass');
 field.tracks.update(147);read();
 check(pixels.every((v,i)=>Math.abs(v-clean[i])<=1),'Grass did not recover while stationary');
 camera.position.set(1,1,1);camera.lookAt(1,0,-1);
 for(let i=0;i<25;i++){
  field.update({x:i/8,z:1});wind.plantTime.value+=.17;
  check(resident.instanceMatrix.version===version,'Wind and motion reuploaded a tile');
 }
 snow.value=1;read();
 for(const x of [6,14,-9,1]){
  await field.prepare({x,z:1});
  check(field.root.children.length===slots&&field.root.children.every(m=>m.geometry===pack.geometry),'Tile pool or original geometry changed');
 }
 check(far.tiles.get(-2).mesh===outer&&outer.instanceMatrix.version===outerVersion,'Rebuilt a resident distant plant');
 // Exercise all mirrored half-tile windows, including travel through zero.
 for(const x of [18,37,-35,-16.2,1]){
  await field.prepare({x,z:2-x});
  check(field.root.children.length===slots,'Travelling grew the grass buffer pool');
  for(const layer of field.layers){
   const {size,reach}=layer;
   for(const tile of layer.tiles.values()){
    const dx=Math.max(0,Math.abs((tile.x+.5)*size-x)-size*.5);
    const dz=Math.max(0,Math.abs((tile.z+.5)*size-(2-x))-size*.5);
    const distance=Math.hypot(dx,dz);
    if(distance<.9*reach)check(tile.mesh.visible,'Visible grass was prematurely culled');
    if(distance>reach)check(!tile.mesh.visible,'Grass outside the fade range submitted for drawing');
   }
  }
 }
 const kept=close.tiles.get(-4096).mesh,keptVersion=kept.instanceMatrix.version;
 const changed=field.layers.map(layer=>layer.tiles.get(0));
 const index=80*161+80;doc.heights[index]=20;field.invalidate([index],doc);
 await field.prepare(player);
 check(kept.instanceMatrix.version===keptVersion&&close.tiles.get(0).mesh.instanceMatrix.array[13]>.1,'Only edited ground should move');
 check(field.layers.every((layer,i)=>layer.tiles.get(0)!==changed[i]),'Terrain edits missed a distance');
 field.clear();
 check(!field.root.children.length&&field.layers.every(layer=>!layer.tiles.size),'Stale grass after leaving world');
 floor.dispose();floor.geometry.dispose();lawn.dispose();pack.map.dispose();pack.ground.dispose();pack.geometry.dispose();for(const layer of field.layers)layer.material.dispose();
 return {green,near,distant,outerGrass,triangles,calls,slots};
}
