import * as THREE from 'three';

export const AIRCRAFT_SHADOW_SIZE=384;
const SLOT_COUNT=2, SIZE=AIRCRAFT_SHADOW_SIZE;
const slotName=(key,i)=>'slAircraft'+key+i;

// Two tightly cropped light-space regions share ONE depth sampler. No city
// render, receiver meshes, per-building shadow maps or per-frame scene scan.
export function aircraftReceiverUniforms(){
 const u={slAircraftDepth:{value:null}};
 for(let i=0;i<SLOT_COUNT;i++){
  u[slotName('Matrix',i)]={value:new THREE.Matrix4()};
  u[slotName('Bounds',i)]={value:new THREE.Vector4()};
  u[slotName('Params',i)]={value:new THREE.Vector3()};
 }
 return u;
}

export const aircraftReceiverGLSL=`
 uniform sampler2D slAircraftDepth;
 uniform mat4 slAircraftMatrix0,slAircraftMatrix1;
 uniform vec4 slAircraftBounds0,slAircraftBounds1;
 // Strength, filter radius in local UV, and light-space depth bias.
 uniform vec3 slAircraftParams0,slAircraftParams1;
 float slAircraftTap(vec2 uv,float z,float slot){
  float caster=texture2D(slAircraftDepth,vec2((uv.x+slot)*.5,uv.y)).r;
  return step(caster,z)*(1.-step(.99998,caster));
 }
 float slAircraftOne(vec3 world,mat4 matrix,vec4 bounds,vec3 params,float slot){
  // Cheap early out for the vast majority of world pixels. Never sample
  // the other craft's atlas tile or pay PCF outside the small silhouette.
  if(params.x<=.001||any(lessThan(world.xz,bounds.xy))||any(greaterThan(world.xz,bounds.zw)))return 0.;
  vec3 p=(matrix*vec4(world,1.)).xyz*.5+.5;
  float edge=max(params.y,1./384.);
  if(p.z<=0.||any(lessThan(p.xy,vec2(edge)))||any(greaterThan(p.xy,vec2(1.-edge))))return 0.;
  float z=p.z-params.z;
  vec2 o=vec2(params.y,0.);
  float cover=.4*slAircraftTap(p.xy,z,slot);
  cover+=.15*(slAircraftTap(p.xy+o,z,slot)+slAircraftTap(p.xy-o,z,slot)+
               slAircraftTap(p.xy+o.yx,z,slot)+slAircraftTap(p.xy-o.yx,z,slot));
  return cover*params.x;
 }
 float slAircraftOcclusion(vec3 world){
  return max(slAircraftOne(world,slAircraftMatrix0,slAircraftBounds0,slAircraftParams0,0.),
             slAircraftOne(world,slAircraftMatrix1,slAircraftBounds1,slAircraftParams1,1.));
 }
`;

const worldVertex=`
 vec4 slAircraftPosition=vec4(transformed,1.);
 #ifdef USE_BATCHING
  slAircraftPosition=batchingMatrix*slAircraftPosition;
 #endif
 #ifdef USE_INSTANCING
  slAircraftPosition=instanceMatrix*slAircraftPosition;
 #endif
 vSLAircraftWorld=(modelMatrix*slAircraftPosition).xyz;
`;
// The world sun is the first shadow-casting directional light (Three sorts
// shadow-casting lights before the moon). Leave ambient, interior lamps and
// the existing static sun-shadow attenuation alone.
const directChunk=THREE.ShaderChunk.lights_fragment_begin.replace(
 'getDirectionalLightInfo( directionalLight, directLight );',
 `getDirectionalLightInfo( directionalLight, directLight );
  #if UNROLLED_LOOP_INDEX == 0
   if(receiveShadow && directLight.visible) directLight.color *= 1. - slAircraftOcclusion(vSLAircraftWorld);
  #endif`);

export function patchAircraftReceiverShader(shader,uniforms){
 if(shader.fragmentShader.includes('float slAircraftOcclusion('))return;
 if(!shader.vertexShader.includes('#include <worldpos_vertex>')||
    !shader.fragmentShader.includes('#include <lights_fragment_begin>'))return;
 Object.assign(shader.uniforms,uniforms);
 shader.vertexShader='varying vec3 vSLAircraftWorld;\n'+shader.vertexShader.replace(
  '#include <worldpos_vertex>','#include <worldpos_vertex>\n'+worldVertex);
 shader.fragmentShader='varying vec3 vSLAircraftWorld;\n'+aircraftReceiverGLSL+shader.fragmentShader.replace(
  '#include <lights_fragment_begin>',directChunk);
}

function supported(m){return m&&(m.isMeshStandardMaterial||m.isMeshLambertMaterial||m.isMeshPhongMaterial);}
export class AircraftReceivers{
 constructor(){
  this.uniforms=aircraftReceiverUniforms();this.patched=new WeakSet();this.watched=new WeakSet();this.pending=new Set();this.flushQueued=false;
  this.target=new THREE.WebGLRenderTarget(SIZE*SLOT_COUNT,SIZE,{depthBuffer:true,stencilBuffer:false,
   minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,generateMipmaps:false});
  this.target.depthTexture=new THREE.DepthTexture(SIZE*SLOT_COUNT,SIZE,THREE.UnsignedShortType);
  this.target.depthTexture.minFilter=this.target.depthTexture.magFilter=THREE.NearestFilter;
 }
 material(m){
  if(!supported(m)||this.patched.has(m))return;
  this.patched.add(m);
  const uniforms=this.uniforms,before=m.onBeforeCompile,key=m.customProgramCacheKey();
  // Compose existing snow/GLB damage/material hooks, never replace them.
  m.onBeforeCompile=function(shader,renderer){before.call(this,shader,renderer);patchAircraftReceiverShader(shader,uniforms);};
  m.customProgramCacheKey=()=>key+'|sl-aircraft-depth-atlas-v2';
  m.needsUpdate=true;
 }
 watch(root){
  if(!root||this.watched.has(root))return;
  this.watched.add(root);
  if(root.isMesh){
   const patch=()=>{if(root.receiveShadow)for(const m of Array.isArray(root.material)?root.material:[root.material])this.material(m);};
   patch();
   // At attachment time a native GLB may still be receiving its damage
   // materials synchronously. Coalesce a single follow-up before warm-up.
   this.pending.add(root);
   if(!this.flushQueued){this.flushQueued=true;queueMicrotask(()=>{this.flushQueued=false;
    for(const o of this.pending)if(o.receiveShadow)for(const m of Array.isArray(o.material)?o.material:[o.material])this.material(m);
    this.pending.clear();
   });}
   // Native building damage can replace materials after a mesh is attached.
   // Detect only the material actually drawn, without scanning scene children.
   const before=root.onBeforeRender,owner=this;
   root.onBeforeRender=function(renderer,scene,camera,geometry,material,group){
    before.call(this,renderer,scene,camera,geometry,material,group);
    if(this.receiveShadow)owner.material(material);
   };
  }
  root.addEventListener('childadded',event=>this.watch(event.child));
  for(const child of root.children)this.watch(child);
 }
 disable(slot){this.uniforms[slotName('Params',slot)].value.x=0;}
 disableAll(){for(let i=0;i<SLOT_COUNT;i++)this.disable(i);}
 set(slot,matrix,bounds,strength,filter,bias){
  this.uniforms[slotName('Matrix',slot)].value.copy(matrix);
  this.uniforms[slotName('Bounds',slot)].value.fromArray(bounds);
  this.uniforms[slotName('Params',slot)].value.set(strength,filter,bias);
 }
 render(slot,renderer,scene,camera){
  const target=this.target,previous=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel(),
   shadow=renderer.shadowMap.enabled,auto=renderer.autoClear,xr=renderer.xr.enabled;
  try{
   renderer.shadowMap.enabled=false;renderer.xr.enabled=false;renderer.autoClear=true;
   target.viewport.set(slot*SIZE,0,SIZE,SIZE);target.scissor.copy(target.viewport);target.scissorTest=true;
   renderer.setRenderTarget(target);renderer.render(scene,camera);
   this.uniforms.slAircraftDepth.value=target.depthTexture;
  }finally{
   renderer.setRenderTarget(previous,face,mip);renderer.shadowMap.enabled=shadow;
   renderer.xr.enabled=xr;renderer.autoClear=auto;
  }
 }
 dispose(){this.disableAll();this.uniforms.slAircraftDepth.value=null;this.target.dispose();}
}
