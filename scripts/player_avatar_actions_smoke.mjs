// Test the actual five packaged characters, actual Mustang geometry and all
// eight supplied weapon meshes, through production entry/seat/prop functions.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {createCharacter,DEFAULT_CHARACTER,animateCharacter,disposeCharacter} from '../web/engine/character.js';
import {PLAYER_AVATAR_CATALOG} from '../web/engine/rocketbox_look.js';
import {applyVillageActivity,syncBeachDrink,applySwimPose,roomRig,resetRoomAvatarPose,applyRoomAvatarPose,applyCabinPose,updateRoomAvatarProp,avatarShotPose} from '../web/engine/avatar_room_pose.js';
import {buildNpcPoseRig,captureNpcPoseRig,createNpcPoseProxy,solveNpcPoseProxy,applyNpcPoseResult} from '../web/engine/npc_pose_rig.js';
import {FreeWorldView,cabinPose,showCabinDoor} from '../web/engine/free_world.js';
import {releaseCabinDoor} from '../web/engine/cabin_doors.js';
import {measureVehicleProfile,normalizeVehicleTemplate,createImportedVehicle,prepareVehicleBatches,applyVehicleDriverPose,taxiPassengerSeat,seatedDriverTop} from '../web/engine/free_traffic.js';
import {RoomRenderer} from '../web/engine/renderer.js';
import {EXTRA_WEAPONS,isOneHandedWeapon} from '../web/engine/weapon_pack.js';
import {buildCombatProp} from '../web/engine/combat_visual.js';
globalThis.self=globalThis;
globalThis.window=globalThis;
globalThis.createImageBitmap=async()=>({width:1024,height:1024,close(){}});
globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
const [avatars,weapons]=process.argv.slice(2);
assert.ok(avatars&&weapons);
const fetch0=globalThis.fetch;
globalThis.fetch=async url=>{
 if(String(url).startsWith('blob:'))return fetch0(url);
 const name=String(url).split('/').pop().split('?')[0];
 const path=[avatars,weapons].map(d=>d+'/'+name).find(existsSync);
 assert.ok(path,'unexpected asset '+name);
 return new Response(readFileSync(path));
};
const renderer=Object.create(RoomRenderer.prototype);
renderer.weaponModels={pistol:renderer.buildPistol(),rifle:renderer.buildRifle(),m16:renderer.buildM16(),shotgun:buildCombatProp('shotgun'),launcher:buildCombatProp('launcher')};
for(const [kind,spec] of Object.entries(EXTRA_WEAPONS))renderer.weaponModels[kind]=spec.family==='automatic'?renderer.buildM16():renderer.buildPistol();
renderer.weaponRoot=new THREE.Group();renderer.weaponRoot.add(...Object.values(renderer.weaponModels));renderer.propPaths={};
await renderer.loadWeaponPack();assert.equal(Object.keys(renderer.propPaths).length,8);
const raw=readFileSync('optional-vehicles/mustang/mustang-fastback-lod0.glb');
const glb=(await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'')).scene;
const row={id:'test-car',assetModel:'mustang-fastback',kind:'sedan',color:'#25272c',length:4.7,width:1.9};
const model=createImportedVehicle(normalizeVehicleTemplate(glb,'mustang-fastback',measureVehicleProfile(glb)),row,0);
await prepareVehicleBatches(model,row,()=>true,async()=>{});
const car={model,row,root:new THREE.Group()};
car.root.add(model.root);car.root.position.set(13,0,-7);car.root.rotation.y=.72;car.root.updateMatrixWorld(true);
const point=b=>b.getWorldPosition(new THREE.Vector3());
const palm=(rig,side)=>point(rig[side+'Hand']).lerp(point(rig[side+'HandMiddle1']),.65);
const base=root=>{resetRoomAvatarPose(root);animateCharacter(root,.016,false,'walk');root.updateMatrixWorld(true);};
const finite=(root,mesh)=>{
 root.updateMatrixWorld(true);mesh.skeleton.update();
 const box=new THREE.Box3();
 for(let i=0;i<mesh.geometry.attributes.position.count;i++){
  const p=mesh.getVertexPosition(i,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
  assert.ok(p.toArray().every(Number.isFinite));box.expandByPoint(p);
 }
 assert.ok(box.getSize(new THREE.Vector3()).length()<3,'exploding skin');
 return box;
};
function checkLeisure(root,rig){
 // One authored skeleton, run directly and through the exact NPC worker
 // solver at the intermediate handoff and all three final poses.
 const npc=buildNpcPoseRig(root,{channels:[]}),proxy=createNpcPoseProxy(npc.description);
 root.position.set(132,.55,45);root.rotation.y=-Math.PI/2;
 const joints=['Head','Hips','RightLeg','LeftLeg','RightFoot','LeftFoot','LeftHand','RightHand'];
 const sample=()=>joints.map(k=>root.worldToLocal(point(rig[k])));
 const variants=new Set();
 for(const lounger of [1,2,3])for(const blend of [0,.5,1]){
  base(root);
  const seat={type:'bed',kind:'lie',hip:.76,lounger,blend};
  const before=sample(),job=captureNpcPoseRig(root,npc,{seat});
  applyRoomAvatarPose(root,seat);
  const expected=sample(),[head,hip,right,left,footR,footL]=expected;
  assert.ok(Math.abs(hip.y-THREE.MathUtils.lerp(before[1].y,.742,blend))<.001,'hip lifts during transfer');
  if(blend===1){
   assert.ok(Math.abs(head.z)<.001&&head.y>.80&&head.y<.86,'missed inclined head cushion');
   for(const foot of [footR,footL])assert.ok(foot.z<-1.22&&foot.z>-1.67&&foot.y>.63&&foot.y<.73,'heels off the deck');
   variants.add(Math.round((right.y-left.y)*10));
  }
  resetRoomAvatarPose(root);
  const result=solveNpcPoseProxy(proxy,job,[],[],{walkTime:0},1);
  applyNpcPoseResult(root,npc,result);
  sample().forEach((p,i)=>assert.ok(p.distanceTo(expected[i])<1e-5,'worker pose differs at '+joints[i]));
  resetRoomAvatarPose(root);
  sample().forEach((p,i)=>assert.ok(p.distanceTo(before[i])<1e-5,'pose persisted at '+joints[i]));
 }
 assert.equal(variants.size,3,'repeated lounger poses');
 for(const phase of [0,1.4,3.8,5.6]){
  base(root);
  const swim={phase,stroke:1,depth:1.37,turn:.24},job=captureNpcPoseRig(root,npc,{swim});
  applySwimPose(root,swim);
  const expected=sample(),[head,hip]=expected;
  assert.ok(head.y>1.42&&head.y<1.53&&hip.z-head.z>.40,'Swimmer lost the waterline or forward lean');
  resetRoomAvatarPose(root);
  applyNpcPoseResult(root,npc,solveNpcPoseProxy(proxy,job,[],[],{walkTime:0},1));
  sample().forEach((p,i)=>assert.ok(p.distanceTo(expected[i])<1e-5,'worker swim differs at '+joints[i]));
  resetRoomAvatarPose(root);
 }
 // Carry the same drink during the walking and reclining transitions.
 const previousNpc=root.userData.villageNpc;root.userData.villageNpc=true;
 let cup=null;
 for(const [activity,gestureAge,blend] of [['orderDrink',.72],['takeDrink',1.45],['serveDrink',1.45],
  ['carryDrink',0],['carryDrink',4],['carryDrink',12,.5],['sipDrink',2,1],['sipDrink',4,1]]){
  base(root);
  const seat=blend?{type:'bed',kind:'lie',hip:.76,lounger:1,blend}:null;
  const moving=activity==='carryDrink'&&!blend;
  const job=captureNpcPoseRig(root,npc,{doActivity:true,dt:.05,moving,activity,seat,gestureAge});
  if(seat)applyRoomAvatarPose(root,seat);
  applyVillageActivity(root,activity,moving,.05,seat,gestureAge);
  syncBeachDrink(root,activity);
  const expected=sample(),prop=root.userData.beachDrink;
  if(activity==='orderDrink'||activity==='takeDrink')assert.ok(!prop?.visible);
  else{
   assert.ok(prop?.visible&&prop.position.distanceTo(expected[7])<.24,'drink lost hand contact');
   if(cup)assert.equal(prop,cup);else cup=prop;
   if(blend===1)assert.ok(Math.abs(expected[1].y-.742)<.001,'drinking lifted hips');
  }
  resetRoomAvatarPose(root);
  applyNpcPoseResult(root,npc,solveNpcPoseProxy(proxy,job,[],[],{walkTime:0},1));
  sample().forEach((p,i)=>assert.ok(p.distanceTo(expected[i])<1e-5,'worker '+activity+' differs at '+joints[i]));
  resetRoomAvatarPose(root);
 }
 syncBeachDrink(root,null);assert.ok(!cup.visible);
 for(const gestureAge of [0,.15,.4,.7]){
  base(root);
  const activity='volleyHit',job=captureNpcPoseRig(root,npc,{doActivity:true,dt:.05,moving:false,activity,gestureAge});
  applyVillageActivity(root,activity,false,.05,null,gestureAge);
  const expected=sample();
  if(gestureAge===.4)for(const p of expected.slice(6))assert.ok(p.distanceTo(new THREE.Vector3(0,1.14,-.56))<.24,'missed reception');
  resetRoomAvatarPose(root);
  applyNpcPoseResult(root,npc,solveNpcPoseProxy(proxy,job,[],[],{walkTime:0},1));
  sample().forEach((p,i)=>assert.ok(p.distanceTo(expected[i])<1e-5,'worker volley differs at '+joints[i]));
  resetRoomAvatarPose(root);
 }
 root.userData.villageNpc=previousNpc;
 applyRoomAvatarPose(root,{kind:'sit',type:'sofa',hip:.66});
 assert.ok(Math.abs(sample()[1].y-.66)<.001,'park bench height');
 resetRoomAvatarPose(root);
 applyRoomAvatarPose(root,{kind:'lie',type:'bed',hip:.76});
 assert.ok(Math.abs(sample()[0].y-.805)<.001,'village pillow moved');
 resetRoomAvatarPose(root);
 root.position.set(0,0,0);root.rotation.y=0;
}
for(const entry of PLAYER_AVATAR_CATALOG.models){
 const profile={...DEFAULT_CHARACTER,model:entry.index};
 const root=createCharacter(profile,{studio:true});
 for(let i=0;i<500&&root.userData.realisticStatus==='loading';i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(root.userData.realisticStatus,'ready',root.userData.realisticError);
 const rig=roomRig(root),mesh=root.userData.realistic.parts[0].mesh;
 checkLeisure(root,rig);
 // First solve the actual in-car pose (both directions and steering turns).
 car.root.add(root);
 for(const side of [-1,1]){
  const seat=side<0?model.driver:taxiPassengerSeat(model.driver);
  const slot=side<0?'driver':'passenger';car[slot]=root;
  for(const steer of [-.35,0,.35]){
   assert.ok(applyVehicleDriverPose(root,seat,steer));
   const fit=root.userData.vehicleSeatFit;
   assert.ok(fit.scale>.4&&fit.scale<=1);
   // Actual shoe vertices, including skin weights. The Mustang floor
   // sits at .30–.31 m in this level test car, well above the road.
   const soles=finite(root,mesh).min.y;
   assert.ok(soles>.30&&soles<.36,entry.id+' '+slot+' outside footwell: '+soles);
   if(Number.isFinite(seat.roof))assert.ok(root.position.y+seatedDriverTop(root)*root.scale.y<=seat.roof+.02,'roof clipping');
   if(side<0&&seat.wheel){
    const center=car.root.localToWorld(new THREE.Vector3(...seat.wheel));
    for(const p of [palm(rig,'Left'),palm(rig,'Right')])assert.ok(Math.abs(p.distanceTo(center)-seat.wheelRadius)<.035,'hand misses steering rim');
   }
  }
  const fitted=root.userData.vehicleSeatFit;
  // Separate figure takes over during the door transfer in world space.
  root.removeFromParent();car[slot]={userData:{vehicleSeatFit:fitted},visible:true};
  const outside=new THREE.Vector3(side*1.95,0,.10).applyMatrix4(car.root.matrixWorld);
  for(const entering of [true,false]){
   const transfer={entering,passenger:side>0,outside:{x:outside.x,y:outside.y,z:outside.z,yaw:car.root.rotation.y}};
   let nearest=Infinity;
   for(const t of [0,.12,.24,.36,.48,.60,.72,.84,.96,1]){
    transfer.t=t;const pose=cabinPose(car,transfer,transfer.outside,profile);assert.ok(pose);
    root.position.copy(pose.point);root.rotation.set(0,pose.yaw,0);root.scale.setScalar(pose.scale);
    resetRoomAvatarPose(root);animateCharacter(root,.016,pose.reach>0&&pose.seated<.12,'walk');applyCabinPose(root,pose);showCabinDoor(car,transfer,pose);
    const soles=finite(root,mesh).min.y;
    if(entering?t===1:t===0)assert.ok(soles>.30&&soles<.36,entry.id+' '+slot+' handoff outside footwell: '+soles);
    if(pose.doorContact>.8&&pose.seated<.4&&pose.doorGrip)nearest=Math.min(nearest,...['Left','Right'].map(s=>palm(rig,s).distanceTo(pose.doorGrip)));
    if(entering&&t===1){
     const expected=new THREE.Vector3(...fitted.position).applyMatrix4(car.root.matrixWorld);
     assert.ok(root.position.distanceTo(expected)<.001,'seat handoff position changes');
     assert.ok(Math.abs(root.scale.x-fitted.scale)<.001,'seat handoff scale changes');
    }
   }
   assert.ok(nearest<.065,entry.id+' '+slot+' latch missed: '+nearest);
   releaseCabinDoor(transfer);
  }
  delete car[slot];car.root.add(root);
 }
 root.removeFromParent();root.position.set(0,0,0);root.rotation.set(0,0,0);root.scale.setScalar(1);
 // Identical firing event used by the local and replicated avatars, with no
 // shoot effects or weapon damage logic involved in the pose.
 const ctx={peers:new Map([[7,{g:root}]])};
 for(const kind of Object.keys(renderer.weaponModels)){
  FreeWorldView.prototype.fireAvatar.call(ctx,kind,[0,.12,-1]);
  assert.equal(ctx.localShot.weapon,kind);
  FreeWorldView.prototype.fireAvatar.call(ctx,kind,[0,.12,-1],7);
  const event=ctx.peers.get(7).shotPose;assert.equal(event.weapon,kind);
  resetRoomAvatarPose(root);const r=root.userData.realistic;r.mixer.stopAllAction();r.actions.idle.reset().play();r.current=r.actions.idle;
  let carry=null,shot=null;
  for(const age of [-1,0,40,130,220,350,400]){
   base(root);applyRoomAvatarPose(root,null,kind);
   const firing=avatarShotPose(event,kind,event.at+age);
   const prop=updateRoomAvatarProp(root,renderer.weaponModels,kind,null,firing);
   assert.ok(prop?.visible);finite(root,mesh);
   assert.equal(prop.userData.supportError===null,isOneHandedWeapon(kind),'wrong support hand configuration');
   assert.ok(palm(rig,'Right').distanceTo(prop.getWorldPosition(new THREE.Vector3()))<.025,'primary grip detached');
   if(age===-1)carry=prop.position.clone();
   if(age===0)shot=prop.position.clone();
   if(age===400)assert.ok(prop.position.distanceTo(carry)<.04,'pose failed to return to carry');
   if(prop.userData.supportError!==null)assert.ok(prop.userData.supportError<.035,kind+' support hand detached');
  }
  assert.ok(shot.distanceTo(carry)>.025,'no visible body firing pose');
  assert.equal(avatarShotPose(event,'other',event.at),null);
  for(const [stance,vertical] of [['crouch',-.65],['sprint',.65]]){
   resetRoomAvatarPose(root);animateCharacter(root,.12,true,stance);
   applyRoomAvatarPose(root,null,kind);
   const pose=avatarShotPose({...event,vertical},kind,event.at+40);
   const prop=updateRoomAvatarProp(root,renderer.weaponModels,kind,null,pose);
   finite(root,mesh);
   assert.ok(palm(rig,'Right').distanceTo(prop.getWorldPosition(new THREE.Vector3()))<.025);
   if(prop.userData.supportError!==null)assert.ok(prop.userData.supportError<.07,kind+' moving support hand detached');
  }
 }
 disposeCharacter(root);
 console.log(entry.label,'loungers, drink handover and worker pose parity, actual entry/exit, Mustang footwell and roof fit, all nine weapon poses');
}
