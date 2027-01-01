import * as THREE from 'three';
import {DEFAULT_CHARACTER,disposeCharacter} from '../web/engine/character.js';
import {FreeWorldView,WORLD_PERFORMANCE_PROFILES} from '../web/engine/free_world.js';
import {TrafficView} from '../web/engine/free_traffic.js';
import {WorldGpuTimer} from '../web/engine/world_gpu_timer.js';

const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setSize(800,450);
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);
const scene=new THREE.Scene();scene.matrixAutoUpdate=false;scene.background=new THREE.Color(0xb7c5cf);
const hemi=new THREE.HemisphereLight(0xfffaf3,0x8992aa,1.8);
const light=new THREE.DirectionalLight(0xffffff,2.1);light.position.set(-6,12,8);light.castShadow=true;
light.shadow.mapSize.set(1024,1024);light.shadow.autoUpdate=false;
Object.assign(light.shadow.camera,{left:-14,right:14,top:14,bottom:-14,near:.1,far:40});
const ground=new THREE.Mesh(new THREE.PlaneGeometry(80,80).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color:0x626661,roughness:.88}));
ground.receiveShadow=true;scene.add(hemi,light,light.target,ground);
const cam=new THREE.PerspectiveCamera(65,800/450,.1,150);
cam.position.set(0,3.8,11);cam.lookAt(0,1.1,0);cam.updateMatrixWorld(true);
const traffic=Object.create(TrafficView.prototype);
Object.assign(traffic,{cars:new Map(),service:{},medical:{},presentationTime:null});
const view=Object.create(FreeWorldView.prototype);
Object.assign(view,{scene,peers:new Map(),effects:{update(){}},village:{rubble:{step(){}},step(){}},models:{physicsModels:()=>[]},
 traffic,performance:WORLD_PERFORMANCE_PROFILES[2],detailAt:-Infinity,upgradeAt:-Infinity,weather:{state:{rain:1,snow:0,temperature:4,wind:.5},shelter:{height:()=>0}},debrisFrame:0});
const actor=(i,time,weather)=>{
 const baseX=(i%4-1.5)*2.1,baseZ=(Math.floor(i/4)-1.5)*2.0;
 const x=baseX+.35*Math.sin(time*.6+i),z=baseZ+.30*Math.cos(time*.7+i);
 return {slot:-i-1,nickname:'NPC '+i,life:1,avatar:{...DEFAULT_CHARACTER,model:18,npcAddon:26},
  position:[x,0,z],yaw:.5*Math.sin(time*.6+i),stance:'walk',moving:true,velocity:[.21*Math.cos(time*.6+i),0,-.21*Math.sin(time*.7+i)],
  motionTime:time,serverTime:time,activity:i%5===4?'talk':'walk'};
};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const nextFrame=()=>new Promise(r=>requestAnimationFrame(r));
function stats(v){const a=[...v].sort((a,b)=>a-b),key=p=>+a[Math.max(0,Math.ceil(a.length*p)-1)].toFixed(3);
 return {median:key(.5),p95:key(.95),p99:key(.99),max:key(1),over50:a.filter(v=>v>=50).length,n:a.length};}
window.prepareCrowd=async count=>{
 for (const a of view.peers.values())disposeCharacter(a.g);
 view.peers.clear();view.npcGait?.close();view.npcGait=null;
 const started=performance.now(),t=started/1000;
 for(let i=0;i<count;i++){
  const p=actor(i,t),g=view.avatar(p,true);
  g.position.fromArray(p.position);g.rotation.y=p.yaw;
  view.peers.set(p.slot,{g,detail:true,target:p,appearance:null,signature:null,poseAt:-Infinity,poseElapsed:0});
 }
 // Use production snapshot processing after the native rigs have decoded.
 for(let i=0;i<1200;i++){
  if([...view.peers.values()].every(a=>a.g.userData.realisticStatus==='ready'))break;
  if([...view.peers.values()].some(a=>a.g.userData.realisticStatus==='fallback'))throw Error('An original failed to load');
  await wait(25);
 }
 const rows=[...view.peers.values()];
 if(rows.some(a=>a.g.userData.realisticStatus!=='ready'))throw Error('Originals did not load');
 // Keep the intended identities on the first snapshot; future snapshots
 // will use exactly the same normal profile, life and appearance.
 const {peerAppearance}=await import('../web/engine/free_world.js');
 for(const a of rows){a.appearance=peerAppearance(a.target);a.signature=JSON.stringify([a.appearance,a.target.life]);}
 view.sync(rows.map(a=>a.target));
 // GPU checks render directly before the first simulation step. Admit
 // the prepared originals as the live visibility pass would do.
 for(const a of rows){
  if(!a.g.userData.realistic||a.g.userData.fallbackMeshes)throw Error('Missing original crowd rig');
  view.peerVisible(a,true);
 }
 const rigs=rows.map(a=>a.g.userData.realistic),buffers=new Set(),clips=new Set(),skeletons=new Set();
 let logicalBytes=0;
 for(const r of rigs){
  for(const action of Object.values(r.actions)){
   const clip=action.getClip();clips.add(clip);
   for(const track of clip.tracks)for(const typed of [track.times,track.values]){buffers.add(typed.buffer);logicalBytes+=typed.byteLength;}
  }
  for(const {mesh} of r.parts)if(mesh.skeleton)skeletons.add(mesh.skeleton);
 }
 return {originals:rigs.map(r=>({file:r.look.model.file,gait:!!r.gaitPlan,uuid:r.model.uuid})),
  preparation:{ms:performance.now()-started,clips:clips.size,logicalBytes,allocatedBytes:[...buffers].reduce((n,b)=>n+b.byteLength,0),skeletons:skeletons.size}};
};
window.measureCrowd=async({frames=90,warm=35,weather='rain',render=true}={})=>{
 view.weather.state={rain:weather==='rain'?1:0,snow:weather==='snow'?1:0,temperature:weather==='rain'?4:-3,wind:.5};
 const rows=[...view.peers.values()],ids=rows.map(a=>a.g.userData.realistic.model.uuid);
 const step=[],draw=[],frame=[],poses=[],pending=[],syncMs=[],rendered=[];
 const gpu=render?new WorldGpuTimer(renderer.getContext()):null;
 let previous=performance.now(),nextPacket=-Infinity,lastShadow=-Infinity;
 for(let i=-warm;i<frames;i++){
  const now=await nextFrame(),dt=Math.max(0,Math.min(.1,(now-previous)/1000));
  const begin=performance.now();
  if(now>=nextPacket){view.sync(rows.map((_,j)=>actor(j,now/1000,weather)));nextPacket=now+50;}
  const synced=performance.now();
  view.step(dt,{x:0,y:1.55,z:5},null,false);
  const posed=performance.now();
  if(render){
   const shadows=now-lastShadow>=1000/view.performance.shadowHz;
   if(shadows){light.shadow.needsUpdate=true;lastShadow=now;}
   if(i>=0)gpu.begin(shadows);
   try{renderer.render(scene,cam);}finally{if(i>=0)gpu.end();}
  }
  const done=performance.now();
  if(i>=0){step.push(posed-synced);syncMs.push(synced-begin);draw.push(done-posed);frame.push(now-previous);poses.push({...view.poseStats});
   pending.push(view.npcGait?.pending?Math.max(0,now-view.npcGait.pending.at):0);rendered.push({calls:renderer.info.render.calls,triangles:renderer.info.render.triangles});}
  previous=now;
 }
 if(gpu){
  // Let queued GPU queries complete asynchronously outside the measured
  // frame window. A timeout is a measurement gap, not a passing fast frame.
  renderer.getContext().flush(); // test only: submit pending commands, never wait synchronously
  const deadline=performance.now()+20000;
  while(gpu.pending.length&&performance.now()<deadline){await wait(30);gpu.poll();}
 }
 const gpuStats=gpu?.snapshot()??null;gpu?.clear();
 const status=[...view.peers.values()].map((a,i)=>({ready:a.g.userData.realisticStatus==='ready',retained:a.g.userData.realistic?.model.uuid===ids[i],visible:a.g.visible}));
 return {count:rows.length,weather,render,gpu:gpuStats,step:stats(step),snapshot:stats(syncMs),draw:stats(draw),frame:stats(frame),pose:stats(poses.map(p=>p.ms)),
  deferred:poses.reduce((n,p)=>n+p.deferred,0),updated:poses.reduce((n,p)=>n+p.updated,0),worker:{ready:view.npcGait?.ready,error:view.npcGait?.error,pending:stats(pending),lastMs:view.npcGait?.lastMs,poseErrors:view.npcGait?.poseErrors??0},
  drawCalls:render?Math.max(...rendered.map(r=>r.calls)):0,triangles:render?Math.max(...rendered.map(r=>r.triangles)):0,status,webgl:renderer.getContext().getError()};
};

// Real GL uploads, not just JavaScript buffer sizes. The only synchronous
// readbacks are inside this regression, never in the gameplay render loop.
window.verifyNpcGpu=async()=>{
 const {withOffscreenShadowCasters}=await import('../web/engine/world_render_pass.js');
 const {RoomRenderer}=await import('../web/engine/renderer.js');
 const {npcPaletteCounters}=await import('../web/engine/npc_skin_palette.js');
 const skeletons=[...new Set([...view.peers.values()].flatMap(a=>a.g.userData.realistic.parts.map(p=>p.mesh.skeleton).filter(Boolean)))];
 const methods=skeletons.map(s=>s.update),gl=renderer.getContext();
 const target=new THREE.WebGLRenderTarget(800,450),pixels=new Uint8Array(800*450*4);
 renderer.setRenderTarget(target);light.shadow.needsUpdate=true;renderer.render(scene,cam);
 // A texture is allocated by Three on the first draw. Cache the new buffer.
 light.shadow.needsUpdate=true;renderer.render(scene,cam);
 const originalTextureHooks=skeletons.map(s=>s.boneTexture.onUpdate);
 let uploads=0;
 for(const s of skeletons)s.boneTexture.onUpdate=()=>uploads++;
 const timer=new WorldGpuTimer(gl);
 function renderPixels(){
  light.shadow.needsUpdate=true;
  const start=performance.now();timer.begin(true);renderer.render(scene,cam);timer.end();
  const submit=performance.now()-start;
  renderer.readRenderTargetPixels(target,0,0,800,450,pixels);
  const completed=performance.now()-start;
  return {submit,completed,pixels:pixels.slice(),calls:renderer.info.render.calls,triangles:renderer.info.render.triangles};
 }
 try{
  // Compare the identical frozen native pose with and without the optimizer.
  for(const s of skeletons)s.update=THREE.Skeleton.prototype.update;
  uploads=0;const baseline=renderPixels();const nativeUploads=uploads;
  for(let i=0;i<skeletons.length;i++)skeletons[i].update=methods[i];
  uploads=0;const before={...npcPaletteCounters},cached=renderPixels(),cachedUploads=uploads;
  const bytesAvoided=npcPaletteCounters.bytesAvoided-before.bytesAvoided;
  let differences=0;for(let i=0;i<pixels.length;i++)differences+=Number(baseline.pixels[i]!==cached.pixels[i]);
  // Moving an actual NPC must still upload the changed world-space palette.
  const moved=[...view.peers.values()][0].g;
  moved.position.x+=.125;uploads=0;const changed=renderPixels(),changedUploads=uploads;
  for(const s of skeletons)s.update=THREE.Skeleton.prototype.update;
  const changedNative=renderPixels();let movingDifferences=0;
  for(let i=0;i<pixels.length;i++)movingDifferences+=Number(changedNative.pixels[i]!==changed.pixels[i]);
  moved.position.x-=.125;
  // A deliberately uncullable accessory belongs to an actor completely
  // outside the camera, but remains in the exact sunlight shadow map.
  const off=new THREE.Group(),box=new THREE.Mesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshStandardMaterial({color:0x887766}));
  off.worldActorCull=true;off.position.set(11,0,9);box.position.y=1;box.castShadow=true;box.frustumCulled=false;off.add(box);scene.add(off);
  let colorDraws=0,shadowDraws=0;
  box.onBeforeRender=()=>colorDraws++;box.onBeforeShadow=()=>shadowDraws++;
  const full=renderPixels(),fullColor=colorDraws,fullShadow=shadowDraws;
  const shadowA=new Uint8Array(1024*1024*4),shadowB=new Uint8Array(1024*1024*4);
  renderer.readRenderTargetPixels(light.shadow.map,0,0,1024,1024,shadowA);
  const ctx={camera:cam},previousShadowPending=scene.userData.worldShadowPending;scene.userData.worldShadowPending=true;
  const hidden=RoomRenderer.prototype.cullOffscreenWorldActors.call(ctx,scene,true);
  colorDraws=shadowDraws=0;
  let culled;
  try{culled=withOffscreenShadowCasters(renderer,scene,hidden,renderPixels);}
  finally{for(const root of hidden)root.visible=true;scene.userData.worldShadowPending=previousShadowPending;}
  renderer.readRenderTargetPixels(light.shadow.map,0,0,1024,1024,shadowB);
  let shadowDifferences=0,viewDifferences=0;
  for(let i=0;i<shadowA.length;i++)shadowDifferences+=Number(shadowA[i]!==shadowB[i]);
  for(let i=0;i<pixels.length;i++)viewDifferences+=Number(full.pixels[i]!==culled.pixels[i]);
  scene.remove(off);box.geometry.dispose();box.material.dispose();
  for(let i=0;i<12&&timer.pending.length;i++){await nextFrame();timer.poll();}
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  return {count:skeletons.length,nativeUploads,cachedUploads,changedUploads,differences,movingDifferences,
   baseline:{submit:baseline.submit,completed:baseline.completed,calls:baseline.calls,triangles:baseline.triangles},
   cached:{submit:cached.submit,completed:cached.completed,calls:cached.calls,triangles:cached.triangles},
   bytesAvoided,
   visibility:{hidden:hidden.length,fullColor,fullShadow,culledColor:colorDraws,culledShadow:shadowDraws,shadowDifferences,viewDifferences,restored:off.visible,fullCalls:full.calls,culledCalls:culled.calls},
   gpu:timer.snapshot(),renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):'unavailable',error:gl.getError()};
 }finally{
  timer.clear();for(let i=0;i<skeletons.length;i++){skeletons[i].update=methods[i];skeletons[i].boneTexture.onUpdate=originalTextureHooks[i];}
  renderer.setRenderTarget(null);target.dispose();
 }
};


// Preserve the complete PBR response while skipping only zero RGB light.
// Use the game's pooled-light pattern (active, switched-off and finite
// distance lights) with the actual resident models and textures.
window.verifyNpcLighting=async()=>{
 const materials=[...new Set([...view.peers.values()].flatMap(a=>a.g.userData.realistic.parts.flatMap(p=>p.materials)))].filter(m=>m.isMeshStandardMaterial);
 const hooks=materials.map(m=>m.onBeforeCompile),lights=[];
 for(let i=0;i<6;i++){
  const l=new THREE.PointLight(i%2?0xaacbfe:0xffe6c2,i===0?18:0,8.5,2);
  l.position.set(i===0?0:15+i*3,3,i===0?2:-8);scene.add(l);lights.push(l);
 }
 for(let i=0;i<4;i++){
  const l=new THREE.SpotLight(0xffead1,i===0?35:0,58,.345,.62,1.55);
  l.position.set(i===0?4:20+i*3,4,8);l.target.position.set(0,0,-2);scene.add(l,l.target);lights.push(l);
 }
 const target=new THREE.WebGLRenderTarget(800,450),pixels=new Uint8Array(800*450*4),results=[];
 const gl=renderer.getContext();renderer.setRenderTarget(target);
 const timer=new WorldGpuTimer(gl);
 function variant(optimized){
  materials.forEach((m,i)=>{m.onBeforeCompile=optimized?hooks[i]:THREE.Material.prototype.onBeforeCompile;m.needsUpdate=true;});
 }
 async function image(optimized){
  variant(optimized);renderer.compile(scene,cam);
  // Warm the exact shader before the measured image; both variants use
  // identical resolution, shadow map, materials and light uniforms.
  renderer.render(scene,cam);renderer.readRenderTargetPixels(target,0,0,800,450,pixels);
  timer.reset();light.shadow.needsUpdate=true;
  const start=performance.now();timer.begin(true);renderer.render(scene,cam);timer.end();
  const submit=performance.now()-start;
  renderer.readRenderTargetPixels(target,0,0,800,450,pixels);
  for(let i=0;i<10&&timer.pending.length;i++){await wait(20);timer.poll();}
  return {pixels:pixels.slice(),submit,gpu:timer.snapshot()};
 }
 try{
  for(const phase of ['pooled','mixed']){
   if(phase==='mixed'){lights[1].intensity=12;lights[1].position.set(-3,2,1);lights[2].intensity=30;lights[7].intensity=22;lights[7].position.set(-5,3,6);}
   const a=await image(false),b=await image(true);
   let different=0;for(let i=0;i<pixels.length;i++)different+=Number(a.pixels[i]!==b.pixels[i]);
   results.push({phase,different,beforeGpu:a.gpu.lastMs,afterGpu:b.gpu.lastMs,beforeSubmit:a.submit,afterSubmit:b.submit});
  }
  return {materials:materials.length,lights:lights.length,results,error:gl.getError()};
 }finally{
  timer.clear();variant(true);
  for(const l of lights){scene.remove(l);if(l.target)scene.remove(l.target);l.dispose?.();}
  renderer.setRenderTarget(null);target.dispose();
 }
};
window.initialized=true;

// Real WebGL image comparison of the preloaded, hidden-building optimization.
// An offscreen branch remains allocated, its original meshes and shadows
// return exactly when shown, and visible scene content is never simplified.
window.verifyHiddenWorldMatrices=async()=>{
 const {withHiddenWorldMatrices}=await import('../web/engine/world_render_pass.js');
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,.1,100),bank=new THREE.Group(),hidden=new THREE.Group();
 scene.background=new THREE.Color(0x617890);camera.position.set(6,5,8);camera.lookAt(0,0,0);
 const box=new THREE.BoxGeometry(1,1,1),mat=new THREE.MeshStandardMaterial({color:0xc46b33}),ground=new THREE.PlaneGeometry(20,20);
 const visible=new THREE.Mesh(box,mat),later=new THREE.Mesh(box,mat),floor=new THREE.Mesh(ground,mat);
 visible.position.set(-1,.5,0);later.position.set(1,.5,0);visible.castShadow=later.castShadow=true;floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;
 bank.add(visible,hidden);hidden.add(later);hidden.visible=false;scene.add(bank,floor,new THREE.AmbientLight(0xffffff,.5));
 let visits=0;
 for(let i=0;i<2000;i++){
  const node=new THREE.Object3D();hidden.add(node);
  const update=node.updateMatrixWorld;node.updateMatrixWorld=function(force){visits++;return update.call(this,force);};
 }
 const sun=new THREE.DirectionalLight(0xffffff,2);sun.position.set(4,8,2);sun.castShadow=true;sun.shadow.mapSize.set(128,128);scene.add(sun,sun.target);
 const target=new THREE.WebGLRenderTarget(128,128),previous=renderer.getRenderTarget(),pixels=new Uint8Array(128*128*4);
 const grab=optimized=>{
  sun.shadow.needsUpdate=true;
  const render=()=>renderer.render(scene,camera);
  if(optimized)withHiddenWorldMatrices([bank],render);else render();
  renderer.readRenderTargetPixels(target,0,0,128,128,pixels);return pixels.slice();
 };
 const diff=(a,b)=>a.reduce((n,value,i)=>n+Number(value!==b[i]),0);
 try{
  renderer.setRenderTarget(target);grab(false);visits=0;
  const before=grab(false),nativeVisits=visits;visits=0;
  const after=grab(true),optimizedVisits=visits;
  // World and door/mesh transformations may change while outside the range.
  bank.position.x=.2;later.position.y=1.1;grab(true);
  hidden.visible=true;const revealed=grab(true),reference=grab(false);
  return {nativeVisits,optimizedVisits,hiddenDifferences:diff(before,after),revealedDifferences:diff(revealed,reference),webgl:renderer.getContext().getError()};
 }finally{renderer.setRenderTarget(previous);box.dispose();ground.dispose();mat.dispose();sun.shadow.map?.dispose();target.dispose();}
};
