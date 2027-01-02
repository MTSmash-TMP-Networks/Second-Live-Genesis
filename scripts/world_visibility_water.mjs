import * as THREE from 'three';
import {NatureSurface} from '../web/engine/free_nature.js';
import {WORLD_PERFORMANCE_PROFILES,drivingWorldProfile} from '../web/engine/free_world.js';
import {SwimWater} from '../web/engine/swimming.js';
import {check} from './world_visibility_math.mjs';

// The markers are visible only to the reflection camera. Their pixels
// prove we see the actual bank, including when both lakes share a pass.
export async function waterBrowser(renderer){
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(36,240/135,.025,135);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({map:new THREE.Texture()}));
 const horizon=new THREE.Color(0x99ccff),sun=new THREE.Vector3(0,1,0);
 scene.background=horizon;scene.fog=new THREE.Fog(horizon,80,120);
 const doc={half:50,step:2,heights:new Int16Array(51*51),paths:[],roads:[],
  lakes:[-11,11].map(x=>({x,z:0,rx:9,rz:8,level:.72}))};
 const fetch=globalThis.fetch,descriptor=Object.getOwnPropertyDescriptor(performance,'now');
 let now=1000,passes=0,disposed=0,nature;
 try{
  globalThis.fetch=async()=>Response.json({textures:{},files:[]});
  nature=new NatureSurface(scene,ground,{},null);
  await Promise.all([nature.assetReady,nature.vegetation.assetReady]);
 }finally{globalThis.fetch=fetch;}
 nature.set(doc);
 const [first,second]=nature.lakes,material=first.material,target=first.getRenderTarget();
 check(second.material===material&&target.width===256&&target.height===256,'Shared reflection target');
 target.addEventListener('dispose',()=>disposed++);
 first.camera.layers.enable(1);
 const boxes=doc.lakes.map(({x},i)=>{
  const box=new THREE.Mesh(new THREE.BoxGeometry(9,6,2),new THREE.MeshBasicMaterial({color:i?0x00ff00:0xff0000}));
  box.layers.set(1);box.position.set(x,3.8,-10);scene.add(box);return box;
 });
 scene.onBeforeRender=(renderer,scene,eye)=>{
  if(eye===first.camera)passes++;
 };
 const swim=new SwimWater(scene);
 const gl=renderer.getContext();
 const draw=(profile,z=40,x=0,height=9)=>{
  camera.position.set(x,height,z);camera.lookAt(x,.72,0);
  nature.performance=profile;
  nature.update(5000,1,{rain:0,storm:0},horizon,sun,camera.position);
  renderer.render(scene,camera);
  const bytes=new Uint8Array(240*135*4);
  gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
  check(gl.getError()===gl.NO_ERROR,'Lake WebGL error');
  let red=0,green=0;
  for(let i=0;i<bytes.length;i+=4){
   if(bytes[i]>bytes[i+1]+50)red++;
   if(bytes[i+1]>bytes[i]+50&&bytes[i+1]>bytes[i+2]+50)green++;
  }
  return {bytes,red,green};
 };
 const [performanceMode,balanced,details]=WORLD_PERFORMANCE_PROFILES;
 try{
  Object.defineProperty(performance,'now',{configurable:true,value:()=>now});
  const far=draw(performanceMode);
  check(passes===1&&far.red>40&&far.green>40,'Missing far reflections '+[passes,far.red,far.green]);
  for(const mode of [details,drivingWorldProfile(balanced),performanceMode]){
   now+=40;
   const picture=draw(mode);
   check(passes===1&&first.material===material&&second.material===material&&
    picture.bytes.every((v,i)=>v===far.bytes[i]),'Water changed on profile switch');
  }
  now=1400;draw(performanceMode);
  check(passes===1,'Performance refresh budget');
  now=1800;draw(performanceMode);
  check(passes===2,'Shared plane refreshed twice or stopped updating');
  first.visible=false;
  now=2200;
  check(draw(details,27,11).green>50&&passes===3&&!first.visible,'Second lake lost its reflection when the first lake was culled');
  first.visible=true;
  const person={},point={x:-11,z:2,y:-.18};
  swim.sample(person,doc,point,0,false,.016,5,0);
  swim.draw(doc,5.08,0,0);
  now=2600;draw(balanced,2,-11,.9);
  check(swim.mesh?.count===3&&passes===4,'Swimmer or wake lost at water level');
  now=3100;draw(balanced,2,-11,.68);
  check(passes===4&&material.uniforms.tDiffuse.value===target.texture,'Underwater view invalidated reflection');
  draw(balanced,16,-11,3.5);
  check(passes===5,'Lake did not refresh after surfacing');
  // Exercise a failed offscreen submission before the render target clears.
  const render=renderer.render,projection=material.uniforms.textureMatrix.value.clone();
  const xr=renderer.xr.enabled,shadows=renderer.shadowMap.autoUpdate;
  const retry=render.bind(renderer);
  renderer.render=(s,c)=>{
   if(c===first.camera)throw Error('Simulated reflection interruption');
   return retry(s,c);
  };
  now=3600;
  try{draw(details,32);}finally{renderer.render=render;}
  check(first.visible&&second.visible&&nature.vegetation.root.visible&&scene.matrixWorldAutoUpdate&&
   renderer.getRenderTarget()===null&&renderer.xr.enabled===xr&&renderer.shadowMap.autoUpdate===shadows&&
   projection.equals(material.uniforms.textureMatrix.value),'Reflection interruption leaked state');
  now=4000;
  check(draw(details).red>40&&passes===6,'Reflection never recovered');
  return {passes,red:far.red,green:far.green};
 }finally{
  if(descriptor)Object.defineProperty(performance,'now',descriptor);else delete performance.now;
  swim.dispose();nature.clear();
  for(const box of boxes){box.geometry.dispose();box.material.dispose();}
  ground.geometry.dispose();ground.material.map.dispose();ground.material.dispose();
  check(disposed===1,'Shared lake target must be disposed once');
 }
}
