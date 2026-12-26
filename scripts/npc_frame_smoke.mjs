import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone as cloneSkinned} from 'three/addons/utils/SkeletonUtils.js';
import {cloneVillageTemplate,measureAvatarBounds} from './realistic_character.js';
import {FreeWorldView,WORLD_PERFORMANCE_PROFILES} from './free_world.js';
import catalog from './rocketbox_manifest.json';

function fixture(){
 const model=new THREE.Group(),joint=new THREE.Bone(),other=new THREE.Bone();
 joint.name='joint';other.name='other';model.add(joint,other);
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute([-.2,0,0,.2,0,0,0,1.8,0],3));
 geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(Array(3).fill([0,0,0,0]).flat(),4));
 geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(Array(3).fill([1,0,0,0]).flat(),4));
 const skeleton=new THREE.Skeleton([joint]),separate=new THREE.Skeleton([other]);
 for(const [name,rig] of [['body',skeleton],['garment',skeleton],['accessory',separate]]){
  const mesh=new THREE.SkinnedMesh(geometry,new THREE.MeshBasicMaterial());mesh.name=name;model.add(mesh);mesh.bind(rig);
 }
 model.updateMatrixWorld(true);
 return {scene:model,animations:[]};
}
{
 const source=fixture(),a=cloneVillageTemplate(source).model,b=cloneVillageTemplate(source).model;
 const body=a.getObjectByName('body'),garment=a.getObjectByName('garment');
 assert.equal(body.skeleton,garment.skeleton,'one palette for an actor’s shared garment rig');
 assert.notEqual(body.skeleton,a.getObjectByName('accessory').skeleton,'distinct authored rigs remain distinct');
 assert.notEqual(body.skeleton,b.getObjectByName('body').skeleton,'actors never share mutable skeletons');
 assert.notEqual(body.skeleton,source.scene.getObjectByName('body').skeleton,'template remains immutable');
 a.getObjectByName('joint').position.x=.73;a.updateMatrixWorld(true);
 for(const mesh of [body,garment])assert.ok(Math.abs(mesh.getVertexPosition(0,new THREE.Vector3()).x-.53)<1e-6,'both garments follow the cloned bone');
 assert.equal(b.getObjectByName('joint').position.x,0,'other actor keeps its pose');
 assert.equal(source.scene.getObjectByName('joint').position.x,0,'template keeps its pose');
}

{
 const model=fixture().scene;
 model.position.set(3,-2,7);model.rotation.set(.1,.8,-.2);model.scale.setScalar(1.3);model.getObjectByName('joint').rotation.z=.4;
 const points=new Float32Array(4096*3);for(let i=0;i<points.length;i++)points[i]=Math.sin(i*.17)*2;
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(points,3));
 const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial());mesh.position.set(-2,.6,1);model.add(mesh);
 model.updateMatrixWorld(true);
 const expected=new THREE.Box3().setFromObject(model,true);let yields=0;
 const actual=await measureAvatarBounds(model,{maxSliceMs:0,yieldTask:async()=>{yields++;}});
 assert.ok(actual.min.distanceTo(expected.min)<1e-9&&actual.max.distanceTo(expected.max)<1e-9,'sliced posed bounds match exact Three.js bounds');
 assert.ok(yields>20,'large fitting work gives other tasks repeated opportunities');
 let cancelled=false,cancelYields=0;
 assert.equal(await measureAvatarBounds(model,{maxSliceMs:0,cancelled:()=>cancelled,yieldTask:async()=>{cancelYields++;cancelled=true;}}),null);
 assert.equal(cancelYields,1,'disposed actors stop at the next slice without completing the scan');
}

// A blast moves the foot anchor once. A duplicate snapshot must not
// replay the impulse. Check both player-body transfer and NPC fall axes.
{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'performance');let clock=1200;
 Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>clock}});
 try{
  const view=Object.create(FreeWorldView.prototype),floorContacts=new Set();
  Object.assign(view,{scene:new THREE.Scene(),peers:new Map(),effects:{update(){}},village:{rubble:{step(){}},step(){}},
   models:{physicsModels:()=>[]},traffic:{pedestrianBlocked:()=>false,presentationTime:null},performance:WORLD_PERFORMANCE_PROFILES[1],
   preparePeerDetails(){},peerShadow(){},avatar(){const g=new THREE.Group();g.userData.originalOnly=true;return g;},bloodPools:{step(){},observe(p){floorContacts.add(p.slot);}}});
  const step=()=>view.step(.016,{x:0,y:0,z:0},null,false);
  const person={slot:3,life:5,yaw:.7,position:[0,0,0],stance:'walk'};
  view.sync([person]);const previous=view.peers.get(3);
  const bodies=[[1,0,0],[0,0,-1],[0,0,1],[-.8,0,.6]].map((d,i)=>({
   ...person,slot:i===0?10003:-i,yaw:.7+i,dead:true,deadAge:0,fatalHit:true,hitZone:'torso',
   hitWeapon:'launcher',hitAge:0,hitSeq:1,hitStrength:1,hitDirection:d,
   hitDisplacement:d.map(x=>2*x),position:d.map(x=>2*x)
  }));
  view.sync(bodies);assert.equal(view.peers.get(10003),previous);
  view.syncRemotePlayers([]);assert.equal(view.peers.size,4);
  step();assert.ok(previous.g.position.length()<1e-6);
  clock+=100;step();assert.ok(previous.g.position.x>0&&previous.g.position.x<2);
  assert.equal(floorContacts.size,0);
  const push=previous.push;view.sync(bodies);assert.equal(previous.push,push);
  clock+=950;step();
  for(const p of bodies){
   const a=view.peers.get(p.slot),axis=new THREE.Vector3(0,1,0).applyQuaternion(a.g.quaternion);
   const shoulders=new THREE.Vector3(1,0,0).applyQuaternion(a.g.quaternion);
   assert.ok(Math.abs(shoulders.y)<1e-6,'both shoulders settle at the same height');
   assert.ok(Math.abs(axis.y)<.08,'body settles on the ground');
   axis.y=0;
   assert.ok(axis.normalize().distanceTo(new THREE.Vector3(...p.hitDirection))<1e-6,'fall axis follows world hit direction at any yaw');
   assert.equal(a.push,null);assert.ok(floorContacts.has(p.slot));
   assert.equal(a.g.position.x,p.position[0]);assert.equal(a.g.position.z,p.position[2]);
  }
  view.sync(bodies);step();assert.equal(previous.g.position.x,2);
  const alive={...person,life:6,hitSeq:2,hitAge:0,hitWeapon:'m16',hitDisplacement:[.24,0,0],
   position:[.24,0,0],hitStrength:.37,hitDirection:[1,0,0]};
  view.sync([alive]);step();const next=view.peers.get(3);
  assert.notEqual(next,previous);assert.ok(next.g.position.x<.01);
  view.sync([{...alive,position:[0,0,0],hitSeq:1}]);assert.equal(next.target,alive);
  clock+=300;step();assert.equal(next.g.position.x,.24);
 }finally{Object.defineProperty(globalThis,'performance',descriptor);}
}
console.log('Directional collapse, stagger, player respawn and duplicate impact checks passed');

// Exercise the real world step with deterministic expensive mixers. This
// verifies the budget’s behavior, not a string or copy of its implementation.
{
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'performance');let clock=1000;
 Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>clock}});
 try{
  const view=Object.create(FreeWorldView.prototype);
  Object.assign(view,{scene:new THREE.Scene(),peers:new Map(),effects:{update(){}},village:{rubble:{step(){}},step(){}},models:{physicsModels:()=>[]},traffic:{pedestrianBlocked:()=>false,presentationTime:null},performance:WORLD_PERFORMANCE_PROFILES[1],preparePeerDetails(){},peerShadow(){}});
  const actor=(slot,dead=false)=>{
   const g=new THREE.Group(),model=new THREE.Group(),pivot=new THREE.Group();g.add(pivot);pivot.add(model);
   const action={time:0,setEffectiveWeight(){return this;},setEffectiveTimeScale(){return this;},getClip:()=>({duration:1})};
   let updates=0;
   g.userData={villageNpc:slot<0,originalOnly:true,realisticStatus:'ready',realistic:{model,pivot,height:1.8,time:0,actions:{idle:action,walk:action},current:action,morphMeshes:[],mixer:{update(){updates++;clock+=3;}}}};
   const target={slot,position:[Math.abs(slot)+1,0,0],yaw:0,dead,stance:'walk'};
   const a={g,target,poseAt:-Infinity,poseElapsed:0,deadSince:1000,updates:()=>updates};
   a.motion={frame:()=>({position:target.position,yaw:0,moving:true,delta:1/60,playback:1})};
   a.playerMotion={frame:()=>({position:target.position,yaw:0,moving:true})};
   view.peers.set(slot,a);view.scene.add(g);return a;
  };
  const player=actor(0),npcs=[];for(let i=1;i<=12;i++)npcs.push(actor(-i,i%2===0));
  view.step(1/60,{x:0,y:0,z:0},null,false);
  assert.equal(player.updates(),1,'player animation is independent of the NPC limit');
  assert.equal(view.poseStats.budget,2.5,'balanced world uses the bounded 2.5ms NPC presentation budget');
  assert.equal(view.poseStats.updated,1,'one 3ms pose exhausts the 2.5ms NPC presentation budget');
  assert.equal(view.poseStats.deferred,11,'dead and living NPCs use the same limit');
  for(const a of npcs)assert.ok(a.g.position.x>0,'every actor position advances even when its skeleton is deferred');
  // One deliberately expensive 3ms pose fits per frame. Run enough frames
  // for the oldest-first scheduler to visit all twelve living/dead NPCs.
  for(let frame=1;frame<14;frame++){clock=1000+frame*40;view.step(1/60,{x:0,y:0,z:0},null,false);}
  for(const a of npcs)assert.ok(a.updates()>0,'oldest-first scheduling does not starve a living or dying NPC');
  player.target.dead=true;player.deadSince=clock;view.step(1/60,{x:0,y:0,z:0},null,false);
  const updates=player.updates();clock+=5;view.step(1/60,{x:0,y:0,z:0},null,false);
  assert.equal(player.updates(),updates+1,'player collapse is not limited by the NPC cadence');
 }finally{Object.defineProperty(globalThis,'performance',descriptor);}
}
console.log('NPC frame work: shared palettes, independent actors, exact sliced bounds, cancellation and living/dead pose fairness passed');

// Optional pinned original asset: run in the full avatar stage, never
// require network or large GLBs for the lightweight renderer gate.
if(process.argv[2]){
 const bytes=readFileSync(process.argv[2]),entry=catalog.models.find(m=>m.file===process.argv[2].split('/').at(-1));
 assert.ok(entry,'known original avatar');assert.equal(bytes.length,entry.size);
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),entry.sha);
 globalThis.self=globalThis;globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
 const gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
 const palettes=root=>{const set=new Set();root.traverse(o=>{if(o.isSkinnedMesh)set.add(o.skeleton);});return set;};
 const original=palettes(gltf.scene),before=palettes(cloneSkinned(gltf.scene)),after=palettes(cloneVillageTemplate(gltf).model);
 assert.equal(after.size,original.size,'original sharing survives cloning');assert.ok(after.size<before.size);
 const mixer=new THREE.AnimationMixer(gltf.scene);mixer.clipAction(gltf.animations.find(c=>c.name.toLowerCase()==='idle')).play();mixer.update(0);gltf.scene.updateMatrixWorld(true);
 const start=performance.now(),expected=new THREE.Box3().setFromObject(gltf.scene,true),synchronousMs=performance.now()-start;
 const slices=[];let sliceStart=performance.now();
 const actual=await measureAvatarBounds(gltf.scene,{yieldTask:async()=>{slices.push(performance.now()-sliceStart);await new Promise(r=>setTimeout(r,0));sliceStart=performance.now();}});
 slices.push(performance.now()-sliceStart);
 assert.ok(actual.min.distanceTo(expected.min)<1e-8&&actual.max.distanceTo(expected.max)<1e-8);
 console.log('Original NPC preparation:',JSON.stringify({file:entry.file,skeletonsBefore:before.size,skeletonsAfter:after.size,synchronousBoundsMs:synchronousMs,sliceMs:slices}));
}
