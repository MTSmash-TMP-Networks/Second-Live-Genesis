// Bundle in Node with the same esbuild options as parachute_smoke.mjs.
// An optional avatar directory exercises the two full in-game rigs too.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createCharacter,DEFAULT_CHARACTER,disposeCharacter} from '../web/engine/character.js';
import {applySwimPose,point,roomRig,resetRoomAvatarPose} from '../web/engine/avatar_room_pose.js';
import {stabilizePatrolClip} from '../web/engine/realistic_character.js';
import {FreeWorldView,FREE_LAYOUT,freeGround,freeBlocked} from '../web/engine/free_world.js';
import {terrainWater} from '../web/engine/free_terrain.js';
import {soundWave} from '../web/audio.js';
import {SwimWater} from '../web/engine/swimming.js';

const noop=()=>{},scene=new THREE.Scene();
const terrain={half:150,step:2,heights:new Array(151*151).fill(0),lakes:[],
 frontier:{shore:[[-150,136],[150,136]],level:.12,east:270}};
for(let i=0;i<terrain.heights.length;i++)terrain.heights[i]=Math.max(-500,12-(i%151*2-286)*43);
const player={x:134,y:.98,z:0,yaw:-Math.PI/2,stance:'walk',vy:0,jumpTime:0,eyeHeight:1.65};
const profile={avatar:DEFAULT_CHARACTER,slot:1},freeState={terrain},obstacles=[];
obstacles.terrain=terrain;
const game=readFileSync('web/game.js','utf8');
function slice(start,end){
 const a=game.indexOf(start),b=game.indexOf(end,a+start.length);
 assert.ok(a>=0&&b>a,start);return game.slice(a,b);
}
// The actual game loop, including controls, movement trail and eye height.
const frame=new Function('player','freeState','FREE_LAYOUT','freeGround','terrainWater','obstacles','freeBlocked',`
 const keys=new Set(['KeyW']),freeObstacles=()=>obstacles,freeWalkBlocked=(s,...args)=>freeBlocked(obstacles,...args);
 const policy={mode:'play'},vr=false,canPlay=()=>true,freeView={weather:{footing:()=>1}};
 const stepReload=()=>{},stepTrigger=()=>{},touchMove=[0,0],posture=null,lobbyTransition=false,scopeZoom=false,held=null;
 const recordWalkPoint=()=>{},releaseTrigger=()=>{},setScopeZoom=()=>{},updateFreeUI=()=>{},reloadId=null,freeHeld=null;
 let touchCrouch=false,touchSprint=false,equipped='pistol';
 const chooseWeapon=()=>{equipped=null;};
 ${slice('function movementStance(','function clearControls(')}
 ${slice('function freeWalkingGround(','function groundAt(')}
 ${slice('function groundAt(','function coll(')}
 return (dt,now,sprint,block)=>{
   touchSprint=sprint;touchCrouch=block;
   if(block)keys.add('Space');else keys.delete('Space');
   ${slice('  const depth=swimDepth(freeState);','  if(debris.length>80)')}
   return equipped;
 };`)(player,freeState,FREE_LAYOUT,freeGround,terrainWater,obstacles,freeBlocked);
for(let t=0;t<240;t++)frame(1/60,t*1000/60,false,false);
assert.ok(freeState.swimming);
const start=player.x;
for(let t=0;t<60;t++){
 assert.equal(frame(1/60,t*1000/60,true,true),null);
 assert.equal(player.vy,0);assert.equal(player.jumpTime,0);
 assert.ok(player.y+player.eyeHeight>.12+.17&&player.y+player.eyeHeight<.12+.32);
}
assert.ok(Math.abs((player.x-start)-2.45)<.001,'sprint swimming rate');
player.yaw=Math.PI/2;
for(let t=0;t<290;t++)frame(1/60,t*1000/60,true,false);
assert.ok(!freeState.swimming&&player.x<136);
console.log('Shore entry, swimming pace, jump and crouch suppression, first person camera and exit passed');

const view=Object.assign(Object.create(FreeWorldView.prototype),{
 scene,terrain,effects:{update:noop},village:{rubble:{step:noop},step:noop},models:{physicsModels:()=>[]},
 peers:new Map(),preparePeerDetails:noop,performance:{nearPose:.016,shadowActorRadius:60},
 traffic:{pedestrianBlocked:()=>false},avatar:()=>{const g=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,lowDetail:true});scene.add(g);return g;},
 footprints:{mesh:{material:{color:new THREE.Color()}},active:false,begin(){return this.active=true;},walk(){throw Error('swimming footprints');},end:noop},
 weather:{state:{storm:.6},footing:()=>1,shelter:{height:()=>0}}
});
Object.assign(player,{x:168,y:-1.25,z:0});
view.sync([{...profile,slot:2,nickname:'Peer',life:1,position:[166,-1.25,1],swimming:true,stance:'walk',yaw:0}]);
const step=third=>view.step(.05,player,profile,third,null,null,null,[],null,false,null,true);
step(true);
assert.ok(view.swimSound>0);
const wake=view.swimWater,mesh=wake.mesh;
assert.equal(mesh.count,6);
// A storm trough can fall below zero. Verify that only dry land
// interrupts a ripple, regardless of the current time or wave phase.
const trial=new SwimWater(scene);
let trough=false;
for(let i=0;i<200;i++){
 const time=i*2;
 trial.add(168,0,time,1);
 trial.add(124,0,time,1);
 trial.draw(terrain,time+.05,1,0);
 assert.equal(trial.mesh.count,1);
 if(trial.mesh.instanceMatrix.array[13]<.018)trough=true;
 trial.draw(terrain,time+2,1,0);
}
assert.ok(trough);
trial.dispose();
assert.ok(view.peers.get(2).g.userData.body.rotation.x<-.2);
for(let i=0;i<90;i++){player.x+=.1;step(true);}
assert.ok(view.local.userData.body.rotation.x<-1.1);
assert.ok(Math.abs(wake.people.get(view).turn+Math.PI)<.02,'face the stroke when backing away');
assert.ok(mesh.count<=36&&mesh.instanceMatrix.array.every(Number.isFinite));
step(false);assert.ok(!view.local.visible);
wake.draw(terrain,performance.now()/1000+3,0,0);assert.ok(!mesh.visible);
wake.dispose();assert.equal(mesh.parent,null);
for(let i=0;i<4;i++){
 const wave=soundWave('swim',48000,i);
 assert.equal(wave[0],0);
 assert.ok(wave.every(Number.isFinite)&&wave.some(v=>Math.abs(v)>.12));
}
console.log('Local and remote strokes, invisible first-person body, bounded wake, audio and cleanup passed');
async function rigTest(file,height){
 const bytes=readFileSync(join(process.argv[2],file));
 const {scene:model,animations}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
 const mixer=new THREE.AnimationMixer(model);
 mixer.clipAction(stabilizePatrolClip(animations.find(c=>c.name.toLowerCase()==='idle'),model)).play();
 mixer.update(0);model.updateMatrixWorld(true);
 const bounds=new THREE.Box3().setFromObject(model,true),center=bounds.getCenter(new THREE.Vector3());
 const actor=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,originalOnly:true});
 const pivot=new THREE.Group(),offset=new THREE.Group();
 offset.position.set(-center.x,-bounds.min.y,-center.z);offset.add(model);
 pivot.rotation.y=Math.PI;pivot.scale.setScalar(height/(bounds.max.y-bounds.min.y));pivot.add(offset);
 actor.add(pivot);actor.position.set(6,37,-7);actor.rotation.y=1.19;
 actor.userData.realistic={model,pivot,mixer,height};
 const rig=roomRig(actor),base=Object.values(rig).map(node=>[node,node.position.clone(),node.quaternion.clone()]);
 for(let i=0;i<24;i++){
  const depth=1.37;
  applySwimPose(actor,{phase:Math.PI*i/12,stroke:1,depth});
  const head=point(actor,rig.Head);
  assert.ok(head.y>depth+.055&&head.y<depth+.16,'head clears the surface');
  for(const side of ['Left','Right']){
   const hand=point(actor,rig[side+'Hand']),foot=point(actor,rig[side+'Foot']);
   assert.ok(foot.z>.43&&foot.y<depth+.16,'trailing feet '+foot.toArray());
   if(i===0)assert.ok(hand.z<-.265*height,'reach ahead '+hand.toArray());
   if(i===6)assert.ok(Math.abs(hand.x)>.26*height,'outsweep '+hand.toArray());
  }
  resetRoomAvatarPose(actor);
  for(const [node,p,q] of base){assert.ok(node.position.equals(p));assert.ok(node.quaternion.equals(q));}
 }
 disposeCharacter(actor);
 console.log(file,'stroke geometry and pose restoration passed');
}
if(process.argv[2]){
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
 await rigTest('leo_smart.glb',1.90);
 await rigTest('emma_casual.glb',1.65);
}
