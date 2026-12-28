// Bundle from the repository root with esbuild and the usual Rapier ESM alias.
// Optional first argument is the directory containing the shipped avatar GLBs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createCharacter,DEFAULT_CHARACTER,disposeCharacter} from '../web/engine/character.js';
import {point,resetRoomAvatarPose,roomRig} from '../web/engine/avatar_room_pose.js';
import {stabilizePatrolClip} from '../web/engine/realistic_character.js';
import {builderAction,applyBuilderPose,stowBuilderTool} from '../web/engine/builder_pose.js';
import {FreeWorldView,selectDetailedActors,WORLD_PERFORMANCE_PROFILES} from '../web/engine/free_world.js';

const chopping={slot:-101,builderRole:'builder',activity:'chop'};
assert.equal(builderAction(chopping,false,true,8),'chop');
assert.equal(builderAction(chopping,true,true,8),null);
assert.equal(builderAction({...chopping,activity:'haul'},true,true,8),'haul');
assert.equal(builderAction(chopping,false,false,8),null,'hit reaction takes precedence');
assert.equal(builderAction(chopping,false,true,75),null);
for(const field of [{dead:true},{medicalState:'loading'},{seat:{}},{weapon:'rifle'},{builderRole:null},{activity:'buildWalk'}])
 assert.equal(builderAction({...chopping,...field},false,true,8),null);
const lead={slot:-620,maintenanceRole:'lead',activity:'repair',roadRepair:true};
assert.equal(builderAction(lead,false,true,8),'shovel');
assert.equal(builderAction({...lead,maintenanceRole:'helper'},false,true,8),'pave');
for(const field of [{roadRepair:false},{activity:'evade'},{dead:true},{vehicle:'car-12'},{medicalState:'loading'},{maintenanceRole:null}])
 assert.equal(builderAction({...lead,...field},false,true,8),null);
assert.equal(builderAction(lead,true,true,8),null);
assert.equal(builderAction(lead,false,false,8),null);
assert.equal(builderAction(lead,false,true,46),null);
const rebuildTools={clear:['shovel','shovel'],foundation:['pave','shovel'],frame:['hammer','hammer'],roof:['hammer','hammer']};
for(const [rebuildPhase,tools] of Object.entries(rebuildTools)){
 for(const [i,maintenanceRole] of ['lead','helper'].entries()){
  const worker={maintenanceRole,activity:'repair',rebuildPhase};
  assert.equal(builderAction(worker,false,true,8),tools[i]);
  assert.equal(builderAction(worker,true,true,8),null);
  assert.equal(builderAction(worker,false,false,8),null);
  assert.equal(builderAction({...worker,activity:'evade'},false,true,8),null);
 }
}

const residents=Array.from({length:41},(_,i)=>({target:{slot:-100-i,position:[i,0,0]}}));
const crew=['maintenanceRole','maintenanceRole','builderRole','builderRole'].map((role,i)=>({
 target:{slot:-200-i,position:[44+i,0,0],[role]:true}
}));
for(const profile of WORLD_PERFORMANCE_PROFILES){
 const chosen=selectDetailedActors([...residents,...crew],{x:0,z:0},profile);
 assert.equal(chosen.length,45);
 assert.ok(crew.every(a=>chosen.includes(a)));
}
console.log('Builder tasks, injury priority and separate bounded crew visibility passed');

async function checkRig(file,mechanic=null){
 const bytes=readFileSync(join(process.argv[2],file));
 const {scene:model,animations}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
 const mixer=new THREE.AnimationMixer(model);
 mixer.clipAction(stabilizePatrolClip(animations.find(c=>c.name.toLowerCase()==='idle'),model)).play();
 mixer.update(0);model.updateMatrixWorld(true);
 const bounds=new THREE.Box3().setFromObject(model,true),center=bounds.getCenter(new THREE.Vector3());
 const root=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,villageNpc:true,originalOnly:true});
 applyBuilderPose(root,'chop',1);
 assert.equal(root.getObjectByName('builder-helmet'),undefined,'never show floating equipment on an unloaded actor');
 const pivot=new THREE.Group(),offset=new THREE.Group();
 offset.position.set(-center.x,-bounds.min.y,-center.z);offset.add(model);
 pivot.rotation.y=Math.PI;pivot.scale.setScalar(1.77/(bounds.max.y-bounds.min.y));pivot.add(offset);
 root.add(pivot);root.position.set(6,.25,-7);root.rotation.y=-1.52;
 root.userData.realistic={model,pivot,mixer,height:1.77};
 const rig=roomRig(root),feet=[rig.LeftFoot,rig.RightFoot].map(foot=>point(root,foot));
 const base=Object.values(rig).map(node=>[node,node.position.clone(),node.quaternion.clone()]);
 const actions=mechanic?['shovel','pave','hammer']:['chop','hammer','plant','pave','haul'];
 for(const activity of actions){
  const grips=activity==='chop'?[[0,-.085],[0,.089]]:activity==='pave'?[[-.173,0],[.173,0]]:
   activity==='haul'?[[-.237,-.064],[.237,-.064]]:activity==='shovel'?[[0,-.307],[0,0]]:[null,[0,0]];
  let low=Infinity,high=-Infinity;
  for(let i=0;i<36;i++){
   applyBuilderPose(root,activity,i/19,!!mechanic);
   const tool=root.getObjectByName('builder-'+activity);
   assert.ok(tool.visible);
   const y=new THREE.Box3().setFromObject(tool,true).min.y-root.position.y;
   low=Math.min(low,y);high=Math.max(high,y);
   for(const [j,side] of ['Left','Right'].entries()){
    assert.ok(point(root,rig[side+'Foot']).distanceTo(feet[j])<.009,'foot anchor');
    if(!grips[j])continue;
    const hand=point(root,rig[side+'Hand']).lerp(point(root,rig[side+'HandMiddle1']),.65);
    const grip=root.worldToLocal(tool.localToWorld(new THREE.Vector3(...grips[j],0)));
    assert.ok(hand.distanceTo(grip)<.022,activity+' '+side+' grip error '+hand.distanceTo(grip));
   }
   resetRoomAvatarPose(root);
   for(const [node,p,q] of base){assert.ok(node.position.equals(p));assert.ok(node.quaternion.equals(q));}
  }
  if(['plant','pave','shovel'].includes(activity))assert.ok(Math.abs(low)<.015,activity+' reaches the soil '+low);
  if(activity!=='haul')assert.ok(high-low>.09,activity+' stroke');
 }
 const props=[];root.traverse(o=>{if(o.name.startsWith('builder-'))props.push(o);});
 assert.equal(props.length,actions.length+1,'one helmet and one mesh per cached tool');
 assert.equal(props.filter(p=>p.visible).length,2);
 stowBuilderTool(root);
 assert.deepEqual(props.filter(p=>p.visible).map(p=>p.name),mechanic?[]:['builder-helmet']);
 if(mechanic){
  applyBuilderPose(root,actions[0],0,true);
  assert.equal(props.filter(p=>p.visible).length,2,'resume after an interruption');
  const scene=new THREE.Scene(),actor={g:root};
  scene.add(root);
  FreeWorldView.prototype.peerVisible.call({scene},actor,false);
  assert.ok(props.every(p=>!p.visible),'culling stows the entire road kit');
  FreeWorldView.prototype.peerVisible.call({scene},actor,true);
  resetRoomAvatarPose(root);
  applyBuilderPose(root,actions[0],.7,true);
  assert.equal(props.filter(p=>p.visible).length,2,'re-entering view reuses the kit');
  applyBuilderPose(root,null,0,true);
  assert.ok(props.every(p=>!p.visible),'no road tools after returning to the cab');
 }
 let released=0;
 for(const p of props)p.geometry.addEventListener('dispose',()=>released++);
 disposeCharacter(root);
 assert.equal(released,props.length,'helmet and all tools released with the actor');
 console.log(file,'grip, stance, stroke, restoration and cleanup passed');
}

if(process.argv[2]){
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
 for(const file of ['leo_smart.glb','emma_casual.glb'])await checkRig(file);
 await checkRig('noah_smart.glb',lead);
 await checkRig('luca_smart.glb',{...lead,slot:-621,maintenanceRole:'helper'});
}
