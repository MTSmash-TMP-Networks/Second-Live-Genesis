// Exercise shipped binary GLBs using the real production avatar loader and
// Three.js skinning, animation mixer, seated/swim/jump and prop pose solver.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createCharacter,DEFAULT_CHARACTER,animateCharacter,disposeCharacter} from '../web/engine/character.js';
import {PLAYER_AVATAR_CATALOG,resolveRocketboxLook} from '../web/engine/rocketbox_look.js';
import options from '../web/engine/character_options.json';
import {roomRig,applyRoomAvatarPose,applyCabinPose,applyJumpPose,applySwimPose,resetRoomAvatarPose,solveAvatarPropPose} from '../web/engine/avatar_room_pose.js';
import {updateRealistic} from '../web/engine/realistic_character.js';

globalThis.self=globalThis;
globalThis.window=globalThis;
globalThis.createImageBitmap=async()=>({width:1024,height:1024,close(){}});
const dir=process.argv[2];if(!dir)throw Error('Missing staged avatar directory');
const requests=[];
const nativeFetch=globalThis.fetch;
globalThis.fetch=async url=>{
 if(String(url).startsWith('blob:'))return nativeFetch(url);
 const name=String(url).split('/').pop().split('?')[0];requests.push(name);
 return new Response(readFileSync(dir+'/'+name));
};
async function ready(root){
 for(let i=0;i<500&&root.userData.realisticStatus==='loading';i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(root.userData.realisticStatus,'ready',root.userData.realisticError);
}
const p=new THREE.Vector3(),v=new THREE.Vector3();
function bounds(root,mesh){
 root.updateMatrixWorld(true);
 mesh.skeleton.update();
 const box=new THREE.Box3();
 for(let i=0;i<mesh.geometry.attributes.position.count;i++){
  mesh.getVertexPosition(i,p);p.applyMatrix4(mesh.matrixWorld);
  assert.ok(p.toArray().every(Number.isFinite),'non-finite skinned vertex');
  box.expandByPoint(p);
 }
 return box;
}
function poseCheck(root,mesh,label,vertical=true){
 const box=bounds(root,mesh),extent=box.getSize(v);
 assert.ok(extent.length()>1.1&&extent.length()<2.8,label+' invalid skin bounds '+extent.toArray());
 if(vertical)assert.ok(box.min.y>-.14&&box.min.y<.35,label+' feet clipped or floating '+box.min.y);
 return box;
}
for(const entry of PLAYER_AVATAR_CATALOG.models){
 const profile={...DEFAULT_CHARACTER,model:entry.index};
 const root=createCharacter(profile,{studio:true});await ready(root);
 assert.equal(root.userData.realisticSource,'player-pack');
 assert.deepEqual(root.userData.realisticProgress,{loaded:entry.size,total:entry.size,attempt:1});
 const r=root.userData.realistic,rig=roomRig(root);
 assert.equal(r.look.model.id,entry.id);
 assert.equal(r.parts.length,1);
 const mesh=r.parts[0].mesh;
 assert.ok(mesh.isSkinnedMesh&&mesh.material.map);
 assert.equal(mesh.skeleton.bones.length,52);
 assert.equal(mesh.geometry.index.count/3,entry.triangles);
 // Check actual normalized decoded weights and valid joint IDs.
 const {skinIndex,skinWeight,position}=mesh.geometry.attributes;
 for(let i=0;i<position.count;i++){
  let sum=0;
  for(let j=0;j<4;j++){const w=skinWeight.getComponent(i,j);sum+=w;assert.ok(w>=0&&skinIndex.getComponent(i,j)<52);}
  assert.ok(Math.abs(sum-1)<.01,'invalid skin weight');
 }
 for(const side of ['Left','Right'])for(const name of ['Arm','ForeArm','Hand','HandMiddle1','UpLeg','Leg','Foot','ToeBase']){
  assert.ok(rig[side+name],entry.id+' missing '+side+name);
 }
 assert.ok(rig.Hips&&rig.Head&&rig.Spine1&&rig.Spine2);
 for(const [name,action] of Object.entries(r.actions)){
  for(const phase of [0,.16,.37,.61,.85,1]){
   r.mixer.stopAllAction();action.reset().play();r.mixer.setTime(action.getClip().duration*phase);
   const b=poseCheck(root,mesh,entry.id+' '+name);
   if(name==='idle')assert.ok(Math.abs(b.max.y-1.77)<.04);
  }
  assert.ok(action.getClip().tracks.length>20);
 }
 r.mixer.stopAllAction();r.actions.idle.reset().play();r.mixer.setTime(.4);r.current=r.actions.idle;
 root.updateMatrixWorld(true);
 const idle=bounds(root,mesh),before=rig.Hips.getWorldPosition(new THREE.Vector3());
 applyRoomAvatarPose(root,{kind:'sit',hip:.53,driving:true,wheel:{center:[0,.90,-.35],radius:.19,angle:.2}});
 poseCheck(root,mesh,entry.id+' seated',false);
 assert.ok(Math.abs(rig.Hips.getWorldPosition(p).y-.53)<.025,'driver pelvis not positioned');
 resetRoomAvatarPose(root);root.updateMatrixWorld(true);assert.ok(before.distanceTo(rig.Hips.getWorldPosition(p))<.001);
 applyCabinPose(root,{seated:.75,reach:.5,passenger:false,side:-1});
 poseCheck(root,mesh,entry.id+' entering car',false);resetRoomAvatarPose(root);
 applyJumpPose(root,.35,null);poseCheck(root,mesh,entry.id+' jump',false);resetRoomAvatarPose(root);
 // Exercise existing weapon grip solver with two distinct prop contact points.
 const holder=new THREE.Group();root.add(holder);
 applyRoomAvatarPose(root,null,'m16');root.updateMatrixWorld(true);
 const grips={right:new THREE.Vector3(.0,-.015,.10),left:new THREE.Vector3(0,.01,-.30)};
 const solved=solveAvatarPropPose(root,{holder,grips},'m16');
 assert.ok(solved,entry.id+' prop fit failed');assert.ok(holder.position.toArray().every(Number.isFinite));
 poseCheck(root,mesh,entry.id+' weapon',false);resetRoomAvatarPose(root);holder.removeFromParent();
 applySwimPose(root,{phase:1.2,stroke:1,depth:1.4});poseCheck(root,mesh,entry.id+' swim',false);resetRoomAvatarPose(root);
 assert.ok(updateRealistic(root,{...profile,height:2,top:0,topColor:1},options));
 assert.equal(r.look.top,'original');assert.equal(r.look.tint,null);assert.equal(r.height,1.9);
 const large=bounds(root,mesh);assert.ok(large.max.y>idle.max.y+.09);
 animateCharacter(root,.05,true,'sprint');
 disposeCharacter(root);
 console.log(entry.id,entry.label,'real mesh, five clips, seated/entry/jump/prop/swim, height and disposal passed');
}
assert.deepEqual(requests,PLAYER_AVATAR_CATALOG.models.map(m=>m.file));
console.log('No unrelated model requests; one separate binary per selection');
