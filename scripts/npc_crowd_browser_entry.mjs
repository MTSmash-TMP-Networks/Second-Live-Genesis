import * as THREE from 'three';
import {DEFAULT_CHARACTER,disposeCharacter} from '../web/engine/character.js';
import {FreeWorldView,WORLD_PERFORMANCE_PROFILES} from '../web/engine/free_world.js';
import {TrafficView} from '../web/engine/free_traffic.js';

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
 let previous=performance.now(),nextPacket=-Infinity,lastShadow=-Infinity;
 for(let i=-warm;i<frames;i++){
  const now=await nextFrame(),dt=Math.max(0,Math.min(.1,(now-previous)/1000));
  const begin=performance.now();
  if(now>=nextPacket){view.sync(rows.map((_,j)=>actor(j,now/1000,weather)));nextPacket=now+50;}
  const synced=performance.now();
  view.step(dt,{x:0,y:1.55,z:5},null,false);
  const posed=performance.now();
  if(render){
   if(now-lastShadow>=1000/view.performance.shadowHz){light.shadow.needsUpdate=true;lastShadow=now;}
   renderer.render(scene,cam);
  }
  const done=performance.now();
  if(i>=0){step.push(posed-synced);syncMs.push(synced-begin);draw.push(done-posed);frame.push(now-previous);poses.push({...view.poseStats});
   pending.push(view.npcGait?.pending?Math.max(0,now-view.npcGait.pending.at):0);rendered.push({calls:renderer.info.render.calls,triangles:renderer.info.render.triangles});}
  previous=now;
 }
 const status=[...view.peers.values()].map((a,i)=>({ready:a.g.userData.realisticStatus==='ready',retained:a.g.userData.realistic?.model.uuid===ids[i],visible:a.g.visible}));
 return {count:rows.length,weather,render,step:stats(step),snapshot:stats(syncMs),draw:stats(draw),frame:stats(frame),pose:stats(poses.map(p=>p.ms)),
  deferred:poses.reduce((n,p)=>n+p.deferred,0),updated:poses.reduce((n,p)=>n+p.updated,0),worker:{ready:view.npcGait?.ready,error:view.npcGait?.error,pending:stats(pending),lastMs:view.npcGait?.lastMs,poseErrors:view.npcGait?.poseErrors??0},
  drawCalls:render?Math.max(...rendered.map(r=>r.calls)):0,triangles:render?Math.max(...rendered.map(r=>r.triangles)):0,status,webgl:renderer.getContext().getError()};
};
window.initialized=true;
