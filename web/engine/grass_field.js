import * as THREE from 'three';
import {GrassTracks,trackShader} from './grass_tracks.js';
import {grassSampler,grassScales} from './grass_sites.js';
import {snowSurface} from './street_finish.js';
import {startupFetch} from './startup_assets.js';

// One tuft from the installed model, with the original UVs. The same geometry
// and two terrain textures serve every tile, including the park lawns.
export function grassPayload(buffer){
 const data=new DataView(buffer);
 if(buffer.byteLength<256||new TextDecoder().decode(new Uint8Array(buffer,0,8))!=='SLGRASS1')throw Error('Ungültiges Graspaket');
 const soil=data.getUint32(8,true),blades=data.getUint32(12,true);
 if(!soil||!blades||soil+blades+256!==buffer.byteLength)throw Error('Unvollständiges Graspaket');
 const position=[],uv=[],indices=[];
 for(let i=0;i<12;i++){
  const p=16+i*20;
  for(let j=0;j<5;j++){
   const value=data.getFloat32(p+j*4,true);
   if(!Number.isFinite(value)||Math.abs(value)>2)throw Error('Ungültige Graskoordinaten');
   (j<3?position:uv).push(value);
  }
  if(i%4===0)indices.push(i,i+1,i+2,i+1,i,i+3);
 }
 // The three cards in the pack share a single opaque root edge. Fan them
 // out around the same anchor, preserving their width, heights and UV seam.
 // Measure the tip offset from the packed vertices, not from texture U
 // (which wraps part-way across a blade).
 const local=[];
 for(let card=0;card<3;card++){
  const start=card*12,angle=card*2*Math.PI/3,c=Math.cos(angle),s=Math.sin(angle);
  const x=position[start+3]-position[start+9],z=position[start+5]-position[start+11];
  const width=Math.hypot(x,z);
  if(width<.01)throw Error('Ungültige Halmbreite');
  const nx=-z/width,nz=x/width;
  const lean=(position[start+6]-position[start+3])*nx+(position[start+8]-position[start+5])*nz;
  for(let i=0;i<4;i++){
   const k=start+i*3,tip=i%2===0;
   const shift=tip?.40*width-lean:0;
   const px=position[k]+nx*shift,pz=position[k+2]+nz*shift;
   position[k]=c*px-s*pz;position[k+2]=s*px+c*pz;
   local.push(i===1||i===2?1:0,tip?1:0);
  }
 }
 const geometry=new THREE.BufferGeometry();
 geometry.setIndex(indices);geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
 geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 geometry.setAttribute('grassLocal',new THREE.Float32BufferAttribute(local,2));
 // Bent blades share a softly upward-facing normal. This avoids alternating
 // dark and bright planes when a camera walks through a two-sided tuft.
 const up=[];
 for(let i=0;i<12;i++)up.push(0,1,0);
 geometry.setAttribute('normal',new THREE.Float32BufferAttribute(up,3));
 return {geometry,soil:new Blob([new Uint8Array(buffer,256,soil)],{type:'image/jpeg'}),
  blades:new Blob([new Uint8Array(buffer,256+soil,blades)],{type:'image/png'})};
}

async function texture(blob){
 const url=URL.createObjectURL(blob);
 try{
  const map=await new THREE.TextureLoader().loadAsync(url);
  map.flipY=false;map.colorSpace=THREE.SRGBColorSpace;
  map.wrapS=map.wrapT=THREE.RepeatWrapping;map.anisotropy=4;
  return map;
 }finally{URL.revokeObjectURL(url);}
}

export async function loadGrassField(record){
 if(record?.file!=='grass-field.bin'||!/^[a-f0-9]{64}$/.test(record.sha256)||
    !Number.isSafeInteger(record.bytes)||record.bytes<256||record.bytes>9*1024*1024)throw Error('Ungültiger Graseintrag');
 const url='/assets/polyhaven/nature/grass-field.bin?v='+record.sha256.slice(0,12);
 const buffer=await startupFetch(url,async response=>{
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength!==record.bytes)throw Error('Graspaket unvollständig geladen');
  if(globalThis.crypto?.subtle){
   const hash=await crypto.subtle.digest('SHA-256',bytes);
   if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')!==record.sha256)throw Error('Prüfsumme des Graspakets stimmt nicht');
  }
  return bytes;
 },{label:'Graspaket',attempts:3,firstCache:'default',maxBytes:record.bytes});
 const {geometry,soil,blades}=grassPayload(buffer);
 const [ground,map]=await Promise.all([texture(soil),texture(blades)]);
 ground.repeat.set(2.5,2.5);map.wrapT=THREE.ClampToEdgeWrapping;
 return {geometry,ground,map};
}

// Shared linear-space tint for the installed soil, including distant terrain.
export const meadowTint='diffuseColor.rgb*=vec3(.70,1.12,.47);';

// Use the same metre-scale ground coordinates on the park slabs and terrain.
// Their original geometry still owns paths, surfaces and interaction.
export function grassLawn(material,map){
 if(!material)return;
 material.map=map;material.color.setHex(0xffffff);material.needsUpdate=true;
 const before=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.onBeforeCompile=function(shader,renderer){
  before.call(this,shader,renderer);
  shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
   ${meadowTint}`);
  shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
   #if defined(USE_MAP) && defined(USE_INSTANCING)
    vMapUv=(instanceMatrix*vec4(position,1.)).xz*.5;
   #endif`);
 };
 material.customProgramCacheKey=()=>key+'-grass-lawn-v2';
}

// By 92% of the fade range, smoothstep(.54, 1, distance / reach) exceeds
// .91 and even the tallest tips have sunk below the .09 planting depth.
const visibleFraction=.92;

// Reflect a half-tile window about the player to preload at least 2 m
// of travel in each direction without a complete extra ring of tiles.
function windowOffsets(size){
 const offsets=[],radius=Math.max(3,3*visibleFraction+2/size);
 for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){
  const d=Math.max(0,i-.5,-1-i)**2+Math.max(0,j-.5,-1-j)**2;
  if(d<=radius*radius)offsets.push([i,j,d]);
 }
 return offsets.sort((a,b)=>a[2]-b[2]);
}

// A tile is drawn only once at least one root could be in range. Three.js
// also culls off-screen batches using their terrain-aware bounding sphere.
function inRange(tile,player){
 const {size,reach}=tile.layer;
 const dx=Math.max(0,Math.abs((tile.x+.5)*size-player.x)-size*.5);
 const dz=Math.max(0,Math.abs((tile.z+.5)*size-player.z)-size*.5);
 return dx*dx+dz*dz<(visibleFraction*reach)**2;
}

function grassMaterial(map,wind,snow,eye,reach,tracks){
 const material=new THREE.MeshStandardMaterial({map,roughness:.96,alphaTest:.32,side:THREE.DoubleSide});
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,wind,tracks.uniforms,{grassEye:{value:eye},grassSnow:snow,grassReach:{value:reach}});
  shader.vertexShader=`${trackShader}
   uniform vec2 grassEye;
   uniform float plantTime, plantWind, grassSnow, grassReach;
   attribute vec2 grassLocal;
   varying vec2 vGrassLocal;
   `+shader.vertexShader.replace('#include <project_vertex>',`
   vGrassLocal=grassLocal;
   vec2 rootXZ=instanceMatrix[3].xz;
   float metres=distance(rootXZ,grassEye);
   // Match the ground albedo progressively, before grass becomes subpixel.
   vColor*=1.-.26*smoothstep(10.,35.,metres);
   float growth=(1.-smoothstep(.54,1.,metres/grassReach))*(1.-.84*grassSnow);
   if(rutTime<rutUntil && metres<64.){
    // Wide crossed cards can span both a groove and undisturbed grass.
    // Probe each end as well as the root, keeping the planted edge fixed.
    vec2 sampleXZ=rootXZ+.72*mat2(instanceMatrix[0].xz,instanceMatrix[2].xz)*position.xz;
    float pressure=mix(grassPressure(rootXZ),grassPressure(sampleXZ),.62)*(1.-smoothstep(42.,64.,metres));
    growth*=1.-.76*pressure;
    vColor*=mix(vec3(1.),vec3(.46,.39,.33),pressure);
   }
   float wave=sin(dot(rootXZ,vec2(.73,.41))+plantTime*1.9)+.34*sin(rootXZ.y*2.-plantTime*3.);
   transformed.x+=wave*min(plantWind,2.)*.046*position.y*position.y*growth;
   // Bury straight lower edges. Lower the tips without narrowing each tuft.
   transformed.y=position.y*growth-.09;
   if(growth<=.09)transformed=vec3(0.);
   #include <project_vertex>`);
  shader.fragmentShader='varying vec2 vGrassLocal;\n'+shader.fragmentShader
   .replace('#include <map_fragment>',`#include <map_fragment>
    float edge=min(vGrassLocal.x,1.-vGrassLocal.x);
    diffuseColor.a*=smoothstep(0.,.16,edge);
    diffuseColor.rgb*=mix(1.13,1.38,vGrassLocal.y);`)
   .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
    if(!gl_FrontFacing)normal=-normal;`);
 };
 material.customProgramCacheKey=()=> 'free-grass-v4';
 snowSurface(material,snow,'leaf');
 return material;
}

export class GrassField{
 constructor(parent,{geometry,map},wind,snow){
  this.root=new THREE.Group();this.root.name='Meadow grass';parent.add(this.root);
  this.geometry=geometry;this.pool=[];this.pending=[];
  this.eye=new THREE.Vector2();this.tracks=new GrassTracks();
  this.layers=grassScales.map(scale=>({
   scale,size:4*scale,reach:12*scale,tiles:new Map(),cell:null,offsets:windowOffsets(4*scale),
   material:grassMaterial(map,wind,snow,this.eye,12*scale,this.tracks)
  }));
 }
 reset(doc,blocked,parks){
  for(const layer of this.layers){
   for(const tile of layer.tiles.values())this.recycle(tile);
   layer.tiles.clear();layer.cell=null;
  }
  this.pending=[];
  this.tracks.blocked=doc?blocked:null;
  this.sample=doc?grassSampler(doc,blocked,parks):null;
 }
 recycle(tile){
  if(tile.mesh){tile.mesh.visible=false;this.pool.push(tile.mesh);}
 }
 // Terrain edits identify the lower grid index of each affected quad.
 // Only resident tiles touching those quads need new root transforms.
 invalidate(changed,doc){
  if(!this.sample)return;
  const stride=2*doc.half/doc.step+1;
  for(const index of changed){
   if(index<0)continue;
   const x=(index%stride)*doc.step-doc.half,z=Math.floor(index/stride)*doc.step-doc.half;
   for(const layer of this.layers){
    const key=Math.floor(x/layer.size)*4096+Math.floor(z/layer.size);
    const tile=layer.tiles.get(key);
    if(!tile)continue;
    this.recycle(tile);layer.tiles.delete(key);layer.cell=null;
   }
  }
 }
 allocate(material){
  const mesh=new THREE.InstancedMesh(this.geometry,material,400);
  mesh.name='Realistic grass';mesh.userData.noImpact=true;mesh.receiveShadow=true;
  // The actual ground is the hit target for shots and placement.
  mesh.raycast=()=>{};
  mesh.matrixAutoUpdate=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(400*3),3).setUsage(THREE.DynamicDrawUsage);
  mesh.boundingSphere=new THREE.Sphere();mesh.visible=false;
  this.root.add(mesh);return mesh;
 }
 // Only replace tiles that left a window. Inside a half tile the range
 // check can toggle visibility, but no residency changes are necessary.
 update(player,budget=1.2){
  if(!this.sample||!player)return;
  this.tracks.update(performance.now()*.001);
  const moved=this.eye.x!==player.x||this.eye.y!==player.z;
  this.eye.set(player.x,player.z);
  for(const layer of this.layers){
   const {size,tiles}=layer,hx=Math.floor(player.x*2/size),hz=Math.floor(player.z*2/size),key=hx*4096+hz;
   if(moved)for(const tile of tiles.values())if(tile.mesh)tile.mesh.visible=inRange(tile,player);
   if(layer.cell===key)continue;
   layer.cell=key;
   if(this.pending.length)this.pending=this.pending.filter(tile=>tile.layer!==layer);
   const x=hx>>1,z=hz>>1;
   for(const [i,j] of layer.offsets){
    const dx=(hx&1)?-i:i,dz=(hz&1)?-j:j;
    const id=(x+dx)*4096+z+dz;
    let tile=tiles.get(id);
    if(!tile){tile={id,x:x+dx,z:z+dz,layer};tiles.set(id,tile);}
    tile.cell=key;
    if(!tile.ready)this.pending.push(tile);
   }
   for(const tile of tiles.values())if(tile.cell!==key){this.recycle(tile);tiles.delete(tile.id);}
  }
  if(!this.pending.length)return;
  const start=performance.now();
  do{
   const tile=this.pending.shift(),{material,size,scale}=tile.layer;
   const mesh=this.pool.pop()||this.allocate(material),matrix=mesh.instanceMatrix.array;
   mesh.material=material;
   mesh.count=this.sample(tile.x,tile.z,matrix,mesh.instanceColor.array,scale);
   tile.ready=true;
   if(mesh.count){
    let lo=Infinity,hi=-Infinity;
    for(let i=0;i<mesh.count;i++){const y=matrix[i*16+13];lo=Math.min(lo,y);hi=Math.max(hi,y);}
    mesh.boundingSphere.center.set((tile.x+.5)*size,(hi+lo)/2,(tile.z+.5)*size);
    mesh.boundingSphere.radius=Math.hypot(size*Math.SQRT1_2+.38,(hi-lo)/2+.5);
    mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
    mesh.visible=inRange(tile,player);tile.mesh=mesh;
   }else this.pool.push(mesh);
  }while(this.pending.length&&performance.now()-start<budget);
 }
 async prepare(player,signal){
  do{
   if(signal?.aborted)throw new DOMException('Laden abgebrochen','AbortError');
   this.update(player,4);
   if(this.pending.length)await new Promise(resolve=>setTimeout(resolve,0));
  }while(this.pending.length);
 }
 clear(){
  this.reset(null);this.tracks.clear();
  for(const mesh of this.pool){mesh.removeFromParent();mesh.dispose();}
  this.pool=[];
 }
}
