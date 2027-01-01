import * as THREE from 'three';
import {grassSampler} from './grass_sites.js';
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
 const geometry=new THREE.BufferGeometry();
 geometry.setIndex(indices);geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
 geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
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
 const buffer=await startupFetch(url,r=>r.arrayBuffer(),{firstCache:'default',maxBytes:record.bytes});
 if(buffer.byteLength!==record.bytes)throw Error('Graspaket unvollständig geladen');
 if(globalThis.crypto?.subtle){
  const hash=await crypto.subtle.digest('SHA-256',buffer);
  if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')!==record.sha256)throw Error('Prüfsumme des Graspakets stimmt nicht');
 }
 const {geometry,soil,blades}=grassPayload(buffer);
 const [ground,map]=await Promise.all([texture(soil),texture(blades)]);
 ground.repeat.set(2.5,2.5);
 return {geometry,ground,map};
}

// Use the same metre-scale ground coordinates on the park slabs and terrain.
// Their original geometry still owns paths, surfaces and interaction.
export function grassLawn(material,map){
 if(!material)return;
 material.map=map;material.color.setHex(0xffffff);material.needsUpdate=true;
 const before=material.onBeforeCompile,key=material.customProgramCacheKey();
 material.onBeforeCompile=function(shader,renderer){
  before.call(this,shader,renderer);
  shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
   #if defined(USE_MAP) && defined(USE_INSTANCING)
    vMapUv=(instanceMatrix*vec4(position,1.)).xz*.5;
   #endif`);
 };
 material.customProgramCacheKey=()=>key+'-grass-lawn';
}

const offsets=[];
for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){
 const d=Math.max(0,Math.abs(i)-1)**2+Math.max(0,Math.abs(j)-1)**2;
 if(d<16)offsets.push([i,j,i*i+j*j]);
}
offsets.sort((a,b)=>a[2]-b[2]);

export class GrassField{
 constructor(parent,{geometry,map},wind,snow){
  this.root=new THREE.Group();this.root.name='Meadow grass';parent.add(this.root);
  this.geometry=geometry;this.tiles=new Map();this.pool=[];this.pending=[];
  this.eye=new THREE.Vector2();
  const material=this.material=new THREE.MeshStandardMaterial({map,roughness:.96,alphaTest:.43,side:THREE.DoubleSide});
  material.onBeforeCompile=shader=>{
   Object.assign(shader.uniforms,wind,{grassEye:{value:this.eye},grassSnow:snow});
   shader.vertexShader='uniform vec2 grassEye; uniform float plantTime, plantWind, grassSnow;\n'+shader.vertexShader;
   shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
    vec2 rootXZ=instanceMatrix[3].xz;
    float growth=(1.-smoothstep(10.,15.,distance(rootXZ,grassEye)))*(1.-.84*grassSnow);
    float wave=sin(dot(rootXZ,vec2(.73,.41))+plantTime*1.9)+.34*sin(rootXZ.y*2.-plantTime*3.);
    transformed.x+=wave*min(plantWind,2.)*.046*position.y*position.y;
    transformed*=growth;
    #include <project_vertex>`);
   shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
    if(!gl_FrontFacing)normal=-normal;`);
  };
  material.customProgramCacheKey=()=> 'free-grass-v1';
  snowSurface(material,snow,'leaf');
 }
 reset(doc,blocked,parks){
  for(const tile of this.tiles.values())this.recycle(tile);
  this.tiles.clear();this.pending=[];this.cell=null;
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
   const key=Math.floor(x/4)*4096+Math.floor(z/4);
   const tile=this.tiles.get(key);
   if(!tile)continue;
   this.recycle(tile);this.tiles.delete(key);this.cell=null;
  }
 }
 allocate(){
  const mesh=new THREE.InstancedMesh(this.geometry,this.material,400);
  mesh.name='Realistic grass';mesh.userData.noImpact=true;mesh.receiveShadow=true;
  // The actual ground is the hit target for shots and placement.
  mesh.raycast=()=>{};
  mesh.matrixAutoUpdate=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(400*3),3).setUsage(THREE.DynamicDrawUsage);
  mesh.boundingSphere=new THREE.Sphere();mesh.visible=false;
  this.root.add(mesh);return mesh;
 }
 // Only replace tiles that left the window. Motion within it changes two
 // uniforms, not a single instance buffer. Populate the closest tiles first.
 update(player,budget=1.2){
  if(!this.sample||!player)return;
  this.eye.set(player.x,player.z);
  const x=Math.floor(player.x/4),z=Math.floor(player.z/4),key=x*4096+z;
  if(this.cell!==key){
   this.cell=key;this.pending=[];
   for(const [dx,dz] of offsets){
    const id=(x+dx)*4096+z+dz;
    let tile=this.tiles.get(id);
    if(!tile){tile={x:x+dx,z:z+dz};this.tiles.set(id,tile);}
    tile.cell=key;
    if(!tile.ready)this.pending.push(tile);
   }
   for(const [id,tile] of this.tiles)if(tile.cell!==key){this.recycle(tile);this.tiles.delete(id);}
  }
  if(!this.pending.length)return;
  const start=performance.now();
  do{
   const tile=this.pending.shift(),mesh=this.pool.pop()||this.allocate();
   const matrix=mesh.instanceMatrix.array;
   mesh.count=this.sample(tile.x,tile.z,matrix,mesh.instanceColor.array);
   tile.ready=true;
   if(mesh.count){
    let lo=Infinity,hi=-Infinity;
    for(let i=0;i<mesh.count;i++){const y=matrix[i*16+13];lo=Math.min(lo,y);hi=Math.max(hi,y);}
    mesh.boundingSphere.center.set(tile.x*4+2,(hi+lo)/2,tile.z*4+2);
    mesh.boundingSphere.radius=Math.hypot(3.25,(hi-lo)/2+.5);
    mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
    mesh.visible=true;tile.mesh=mesh;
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
  this.reset(null);
  for(const mesh of this.pool){mesh.removeFromParent();mesh.dispose();}
  this.pool=[];
 }
}
