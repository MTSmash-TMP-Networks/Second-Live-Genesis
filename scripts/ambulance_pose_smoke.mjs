// Bounded pose regressions, with the original ambulance crew GLBs in the
// full build. Image decoding is irrelevant to skeletal contact in this gate.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {roomRig,applyCabinPose,applyJumpPose,resetRoomAvatarPose,applyRoomAvatarPose,applyStretcherCrewPose,applyHumanPose,clearHumanPose} from './avatar_room_pose.js';
import {createCharacter,DEFAULT_CHARACTER,CHARACTER_OPTIONS,disposeCharacter} from './character.js';
import {stabilizePatrolClip,buildSprintClip} from './realistic_character.js';
import {resolveRocketboxLook} from './rocketbox_look.js';
import {cabinPose,showCabinDoor} from './free_world.js';
import {applyVehicleDriverPose} from './free_traffic.js';
import catalog from './rocketbox_manifest.json';

const local=(root,node)=>root.worldToLocal(node.getWorldPosition(new THREE.Vector3()));
const names=['Left','Right'];
function saveBones(root){const saved=[];root.traverse(o=>{if(o.isBone)saved.push([o,o.position.clone(),o.quaternion.clone()]);});return saved;}
function restored(root,saved){resetRoomAvatarPose(root);for(const [bone,p,q] of saved){assert.ok(bone.position.distanceTo(p)<1e-7,bone.name+' position reset');assert.ok(1-Math.abs(bone.quaternion.dot(q))<1e-7,bone.name+' rotation reset');}}
function checkCrew(root,label){
 const rig=roomRig(root),position=root.position.clone(),rotation=root.quaternion.clone();
 let contacts=0,maxError=0;
 for(const yaw of [0,Math.PI,.73])for(const member of [0,1])for(const height of [.65,1.05,1.23]){
  resetRoomAvatarPose(root);
  const q=[3,height,-5],k=member===0?-.54:1.84,handleK=member===0?-.39:1.69;
  root.position.set(q[0]+Math.sin(yaw)*k,0,q[2]+Math.cos(yaw)*k);root.rotation.set(0,yaw+(member===0?Math.PI:0),0);
  root.updateMatrixWorld(true);
  const saved=saveBones(root),feet=names.map(side=>local(root,rig[side+'Foot'])),footQ=names.map(side=>rig[side+'Foot'].getWorldQuaternion(new THREE.Quaternion()));
  const shoulders=names.map(side=>local(root,rig[side+'Arm'])),sideOrder=Math.sign(shoulders[0].x-shoulders[1].x);
  const lengths=names.map(side=>[local(root,rig[side+'Arm']).distanceTo(local(root,rig[side+'ForeArm'])),local(root,rig[side+'ForeArm']).distanceTo(local(root,rig[side+'Hand']))]);
  const handles=[-1,1].map(side=>new THREE.Vector3(q[0]+Math.sin(yaw)*handleK+Math.cos(yaw)*.24*side,q[1]-.08,q[2]+Math.cos(yaw)*handleK-Math.sin(yaw)*.24*side));
  // Deliberately reverse input order for the opposing bearer. Assignment
  // must be made from actual shoulder and target coordinates, not names.
  if(member===0)handles.reverse();
  const expected=handles.map(p=>root.worldToLocal(p.clone())).sort((a,b)=>(b.x-a.x)*sideOrder);
  applyStretcherCrewPose(root,...handles);
  const palms=names.map(side=>{const p=local(root,rig[side+'Hand']),middle=rig[side+'HandMiddle1'];return middle?p.lerp(local(root,middle),.65):p;});
  assert.ok((palms[0].x-palms[1].x)*sideOrder>.2,label+': crossed stretcher hands');
  for(const [i,side] of names.entries()){
   const error=palms[i].distanceTo(expected[i]);maxError=Math.max(maxError,error);
   assert.ok(error<.025,`${label} ${side} ${height} m grip error ${error}`);
   assert.ok(local(root,rig[side+'Foot']).distanceTo(feet[i])<.015,label+': planted foot moved');
   assert.ok(1-Math.abs(rig[side+'Foot'].getWorldQuaternion(new THREE.Quaternion()).dot(footQ[i]))<1e-6,label+': sole tilted');
   const elbow=local(root,rig[side+'ForeArm']),shoulder=local(root,rig[side+'Arm']),wrist=local(root,rig[side+'Hand']);
   assert.ok((elbow.x-(shoulders[0].x+shoulders[1].x)/2)*(i?-sideOrder:sideOrder)>0,label+': inward elbow crossed torso');
   assert.ok(Math.abs(shoulder.distanceTo(elbow)-lengths[i][0])<1e-4&&Math.abs(elbow.distanceTo(wrist)-lengths[i][1])<1e-4,label+': limb stretched');
   contacts++;
  }
  restored(root,saved);
 }
 root.position.copy(position);root.quaternion.copy(rotation);
 return {label,contacts,maxError};
}
function checkSprint(root,label){
 const {model,pivot,mixer,actions}=root.userData.realistic,rig=roomRig(root);
 const clip=buildSprintClip(model);
 assert.ok(clip&&clip.duration<.65,label+' has distinct running cycle');
 const saved=saveBones(root),run=mixer.clipAction(clip);
 actions.idle.stop();run.play();
 const origin=root.position.clone(),stride=[];
 for(let i=0;i<20;i++){
  mixer.setTime(i/20*clip.duration);
  const marker=end=>names.map(side=>local(root,rig[side+end]));
  const feet=marker('Foot'),knees=marker('Leg'),hands=marker('Hand'),toes=marker('ToeBase');
  stride.push({feet,knees,hands,toes});
  assert.ok(root.position.equals(origin)&&pivot.position.length()<1e-6,'No displacement of simulation or model');
 }
 for(const [side,start] of [[0,0],[1,10]]){
  const at=i=>stride[(i+start)%20];
  assert.ok(at(0).feet[side].y<.18&&at(10).feet[side].y>.45,label+' heel recovery');
  assert.ok(at(2).toes[side].y<.08&&at(2).toes[side].y>-.03,label+' planted toe at contact');
  assert.ok(Math.abs(at(2).feet[side].z-at(0).feet[side].z-5.8*clip.duration/10)<.055,label+' ground speed matching');
  assert.ok(at(14).knees[side].z<at(6).knees[side].z-.3,label+' knee drive');
  assert.ok(at(0).hands[side].z>at(10).hands[side].z+.26,label+' arm counter-swing');
 }
 assert.ok(stride.some(frame=>frame.feet.every(foot=>foot.y>.21)),label+' airborne stride');
 const r=root.userData.realistic;
 actions.run=run;r.current=run;
 for(const [phase,lead] of [[.15,'Right'],[.65,'Left']]){
  mixer.setTime(phase*clip.duration);
  applyJumpPose(root,.05);
  resetRoomAvatarPose(root);applyJumpPose(root,.42);
  const trail=lead==='Right'?'Left':'Right';
  assert.ok(local(root,rig[lead+'Leg']).z<local(root,rig[trail+'Leg']).z-.18,label+' jump follows supporting stride');
  resetRoomAvatarPose(root);applyJumpPose(root,0);
 }
 r.current=actions.idle;
 mixer.setTime(0);run.stop();actions.idle.reset().play();mixer.update(0);restored(root,saved);
}
function checkHumanPose(root,label){
 const rig=roomRig(root),saved=saveBones(root),foot=local(root,rig.LeftFoot),head=local(root,rig.Head);
 const position=root.position.clone(),base=rig.Head.quaternion.clone(),elbow=rig.LeftForeArm.quaternion.clone();
 root.userData.outdoorWeather={rain:1,temperature:9,wind:.4};
 // Simulate a delayed worker frame. Reusing the base must not accumulate rotations.
 for(let i=0;i<120;i++)applyHumanPose(root,1/30,true,-101);
 assert.ok(root.position.equals(position)&&local(root,rig.LeftFoot).distanceTo(foot)<1e-6,label+' gait and feet unchanged');
 const tuck=base.angleTo(rig.Head.quaternion);
 assert.ok(tuck>.025&&tuck<.32,label+' bounded rain response');
 if(rig.Spine1)assert.ok(local(root,rig.Head).z<head.z-.025,label+' rain leans forward');
 clearHumanPose(root);
 assert.ok(rig.Head.quaternion.equals(base),label+' exact gait restore');
 root.userData.outdoorWeather={snow:1,temperature:-5};
 for(let i=0;i<60;i++)applyHumanPose(root,1/30,false,1);
 assert.ok(elbow.angleTo(rig.LeftForeArm.quaternion)>.19,label+' arms flex in snow');
 root.userData.outdoorWeather=null;
 for(let i=0;i<60;i++)applyHumanPose(root,1/30,false,1);
 assert.ok(elbow.angleTo(rig.LeftForeArm.quaternion)<.04,label+' relax indoors');
 restored(root,saved);
}
function checkJump(root,label){
 const rig=roomRig(root),saved=saveBones(root),feet=names.map(side=>local(root,rig[side+'Foot']));
 const hips=local(root,rig.Hips),knee=local(root,rig.LeftLeg),hand=local(root,rig.RightHand);
 const position=root.position.clone();
 for(const time of [.08,.42,.76,-.16,0]){
  applyJumpPose(root,time);
  assert.ok(root.position.equals(position),label+' jump must leave physics root alone');
  if(time===.42){
   assert.ok(local(root,rig.LeftLeg).z<knee.z-.16,label+' lead knee');
   assert.ok(local(root,rig.RightFoot).y>feet[1].y+.12,label+' trailing foot');
   assert.ok(local(root,rig.RightHand).z<hand.z-.15,label+' counter swing');
  }else if(time===-.16){
   assert.ok(local(root,rig.Hips).y<hips.y-.10,label+' landing absorption');
   for(const [i,side] of names.entries())assert.ok(local(root,rig[side+'Foot']).distanceTo(feet[i])<.015,label+' planted landing');
  }else if(time===0)assert.ok(local(root,rig.LeftLeg).distanceTo(knee)<1e-6);
  restored(root,saved);
 }
 applyJumpPose(root,.42,'rifle');
 assert.ok(local(root,rig.LeftLeg).z<knee.z-.16,label+' armed jump');
 assert.ok(rig.RightArm.quaternion.angleTo(saved.find(([b])=>b===rig.RightArm)[2])<1e-3,label+' reserve arms for weapon grip');
 applyRoomAvatarPose(root,null,'rifle');
 restored(root,saved);
}
function fixture(reversed){
 const root=new THREE.Group(),pivot=new THREE.Group(),model=new THREE.Group();root.add(pivot);pivot.add(model);
 pivot.rotation.y=reversed?Math.PI:0;
 const bone=(parent,name,p)=>{const b=new THREE.Bone();b.name='mixamorig'+name;b.position.set(...p);parent.add(b);return b;};
 const hips=bone(model,'Hips',[0,.96,0]);bone(hips,'Head',[0,.65,0]);
 for(const [i,side] of names.entries()){
  const sign=i?1:-1,thigh=bone(hips,side+'UpLeg',[sign*.10,-.04,0]),shin=bone(thigh,side+'Leg',[0,-.43,0]),foot=bone(shin,side+'Foot',[0,-.42,0]);bone(foot,side+'ToeBase',[0,-.04,-.15]);
  const arm=bone(hips,side+'Arm',[sign*.20,.48,0]),elbow=bone(arm,side+'ForeArm',[0,-.29,0]),hand=bone(elbow,side+'Hand',[0,-.26,0]);
  for(const finger of ['Index','Middle','Ring','Pinky']){const a=bone(hand,side+'Hand'+finger+'1',[0,-.06,0]),b=bone(a,side+'Hand'+finger+'2',[0,-.025,0]);bone(b,side+'Hand'+finger+'3',[0,-.02,0]);}
 }
 root.userData.realistic={model,pivot,morphMeshes:[]};root.updateMatrixWorld(true);return root;
}
{
 const front=fixture(false),behind=fixture(false),alone=fixture(false);
 const passer={x:-1.6,y:0,z:-2},outOfView={x:-1.6,y:0,z:2};
 let glanced=false,lookedAway=false;
 for(let i=0;i<300;i++){
  applyHumanPose(front,1/30,false,-101,passer);
  applyHumanPose(behind,1/30,false,-101,outOfView);
  applyHumanPose(alone,1/30,false,-101);
  const idle=roomRig(alone).Head.quaternion,angle=roomRig(front).Head.quaternion.angleTo(idle);
  assert.ok(roomRig(behind).Head.quaternion.equals(idle),'No tracking through the back of the head');
  if(angle>.28)glanced=true;
  if(glanced&&angle<.03)lookedAway=true;
 }
 assert.ok(glanced&&lookedAway,'Brief glance towards a passing player');
}
for(const reversed of [false,true]){
 const root=fixture(reversed),rig=roomRig(root);
 checkHumanPose(root,'fixture');
 checkJump(root,"fixture");
 console.log('Stretcher pose:',checkCrew(root,reversed?'reversed bone convention':'native bone convention'));
 for(const angle of [-1.1,0,1.1]){
  applyRoomAvatarPose(root,{kind:'sit',hip:.49,driving:true,wheel:{center:[0,.9,-.35],radius:.18,angle}});
  const shoulders=names.map(side=>local(root,rig[side+'Arm'])),wrists=names.map(side=>local(root,rig[side+'Hand']));
  assert.ok((wrists[0].x-wrists[1].x)*(shoulders[0].x-shoulders[1].x)>0,'Named arm convention crossed steering grips');
  resetRoomAvatarPose(root);
 }
}

for(const passenger of [false,true])for(const entering of [false,true]){
 const root=new THREE.Group(),model=new THREE.Group(),hinge=new THREE.Group();
 const side=passenger?1:-1;hinge.name=passenger?'door_R':'door_L';model.add(hinge);root.add(model);
 const seat={position:[-.44,.22,.1],scale:.85};
 const car={root,driver:new THREE.Group(),passenger:new THREE.Group(),row:{width:1.9},model:{root:model,driver:seat}};
 root.rotation.y=Math.PI/2;root.position.set(1,0,2);
 const outside={x:1,y:0,z:2-side*2,yaw:-Math.PI+.01};
 const transfer={outside,entering,passenger};
 let prior;
 for(let i=0;i<=60;i++){
  transfer.t=i/60;
  const pose=cabinPose(car,transfer,outside),phase=entering?transfer.t:1-transfer.t;
  showCabinDoor(car,transfer,pose);
  if(phase===0)assert.ok(pose.point.distanceTo(new THREE.Vector3(1,0,2-side*2))<.001);
  if(phase===1)assert.ok(pose.point.distanceTo(new THREE.Vector3(1.1,.22,2-side*.44))<.001);
  if(phase===.5)assert.ok(hinge.rotation.y*side>.9);
  if(phase===0||phase===1)assert.ok(Math.abs(hinge.rotation.y)<.001);
  if(prior)assert.ok(prior.distanceTo(pose.point)<.12,'No handover teleport');
  prior=pose.point;
 }
 assert.equal((passenger?car.passenger:car.driver).visible,!entering,'No duplicate occupants');
 assert.equal((passenger?car.driver:car.passenger).visible,true);
}

if(process.argv[2]){
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
 for(const id of ['noah','mia','emma']){
  const entry=catalog.models.find(m=>m.id===id),bytes=readFileSync(join(process.argv[2],entry.file));
  const sha=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  assert.equal(sha,entry.sha,'Pinned original '+entry.file);assert.equal(bytes.length,entry.size);
  const gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  const a={...DEFAULT_CHARACTER,model:catalog.models.indexOf(entry)+1},look=resolveRocketboxLook(a,CHARACTER_OPTIONS);
  const model=gltf.scene,mixer=new THREE.AnimationMixer(model),actions={};
  for(const name of ['idle','walk'])actions[name]=mixer.clipAction(stabilizePatrolClip(gltf.animations.find(c=>c.name.toLowerCase()===name),model));
  actions.idle.play();mixer.update(0);model.updateMatrixWorld(true);
  const bounds=new THREE.Box3().setFromObject(model,true),center=bounds.getCenter(new THREE.Vector3()),nativeHeight=bounds.max.y-bounds.min.y;
  const root=createCharacter(a,{legacyOnly:true,lowDetail:true,villageNpc:true}),pivot=new THREE.Group(),offset=new THREE.Group();
  offset.position.set(-center.x,-bounds.min.y,-center.z);offset.add(model);pivot.rotation.y=Math.PI;pivot.scale.setScalar(look.height/nativeHeight);pivot.add(offset);root.add(pivot);
  root.userData.realistic={model,pivot,mixer,actions,current:actions.idle,parts:[],morphMeshes:[],look,height:look.height,nativeHeight,time:0};root.userData.body.visible=false;
  actions.walk.setEffectiveWeight(0).setEffectiveTimeScale(0).play();root.updateMatrixWorld(true);
  checkHumanPose(root,id);
  checkSprint(root,id);
  const saved=saveBones(root),pelvis=roomRig(root).Hips;
  for(const seated of [.25,.5,.75,1]){
   const y=local(root,pelvis).y;
   applyCabinPose(root,{seated,side:-1,reach:Math.sin(Math.PI*seated),passenger:false});
   assert.ok(Math.abs(local(root,pelvis).y-(y*(1-seated)+.49*seated))<.005,id+' cabin hip blend');
   restored(root,saved);
  }
  checkJump(root,id);
  console.log('Original ambulance crew:',checkCrew(root,id));
  const rig=roomRig(root),seat={position:[-.43,.2782,0],hip:[-.43,.68,0],scale:.82,wheel:[-.43,1.05,-.36],wheelRadius:.18};
  for(const steer of [-.5,0,.5]){
   applyVehicleDriverPose(root,seat,steer);
   const shoulder=names.map(side=>local(root,rig[side+'Arm'])),hands=names.map(side=>local(root,rig[side+'Hand']));
   assert.ok((hands[0].x-hands[1].x)*(shoulder[0].x-shoulder[1].x)>0,id+': crossed driver arms');
   for(const p of hands){const world=root.localToWorld(p.clone());assert.ok(Math.abs(world.distanceTo(new THREE.Vector3(...seat.wheel))-seat.wheelRadius*Math.hypot(.9,.27))<.035,id+': steering rim contact');}
  }
  disposeCharacter(root);
 }
}else console.log('Original crew GLBs run in the full avatar build stage.');
