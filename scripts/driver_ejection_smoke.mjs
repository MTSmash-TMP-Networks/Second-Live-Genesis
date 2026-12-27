import assert from 'node:assert/strict';
import * as THREE from 'three';
import {driverEjectionPose,eventAge,takeoverTimeline} from '../web/engine/driver_ejection.js';
import {FreeWorldView,cabinPose} from '../web/engine/free_world.js';
import {createCharacter,disposeCharacter,animateCharacter} from '../web/engine/character.js';
import {applyCabinPose,applyDriverPullPose,applyVillageDefeatPose,resetRoomAvatarPose} from '../web/engine/avatar_room_pose.js';
import {showCabinDoor,closeCabinDoor,releaseCabinDoor} from '../web/engine/cabin_doors.js';

const root=new THREE.Group(),modelRoot=new THREE.Group(),hinge=new THREE.Group();
hinge.name='door_L';modelRoot.add(hinge);root.add(modelRoot);
const seat={position:[-.46,.22,.12],scale:.75};
const origin=[13,.085,-11];
const car={root,model:{root:modelRoot,driver:seat},row:{id:'car-1',width:1.9,length:4.7},driver:new THREE.Group(),receivedAt:1000};
const vector=(x,y,z)=>new THREE.Vector3(x,y,z);
const near=(a,b)=>a.distanceTo(b)<.001;
for(const yaw of [0,.72,Math.PI,-1.7]){
 root.position.fromArray(origin);root.rotation.y=yaw;root.updateMatrixWorld(true);
 const landing=vector(-1.67,-.085,.65).applyMatrix4(root.matrixWorld).toArray();
 const outside=vector(-2.2,-.085,.1).applyMatrix4(root.matrixWorld).toArray();
 const event={origin,yaw,landing,width:1.9,side:-1,duration:3.25};
 const t={entering:true,passenger:false,side:-1,takeover:{landing,duration:2.25},outside:{x:outside[0],y:outside[1],z:outside[2],yaw:yaw-Math.PI/2}};
 const first=driverEjectionPose(event,0,seat);
 assert.ok(near(vector(...first.position),vector(...seat.position).applyMatrix4(root.matrixWorld)));
 assert.equal(first.scale,.75);assert.equal(first.seated,1);
 let prev=first;
 for(let i=1;i<=325;i++){
  const age=i/100,p=driverEjectionPose(event,age,seat);
  assert.ok(p.position.every(Number.isFinite));
  assert.ok(vector(...p.position).distanceTo(vector(...prev.position))<.12,'continuous trajectory');
  prev=p;
  if(age<2.25){
   t.t=age/2.25;
   const player=cabinPose(car,t,t.outside);
   assert.ok(player.point.toArray().every(Number.isFinite));
   assert.equal(player.side,-1);
   const timeline=takeoverTimeline(age);
   showCabinDoor(car,t,{side:-1,reach:timeline.door});
   if(age===.60){
    assert.ok(player.pull>.9&&player.seated<.1,'pull from outside');
    assert.ok(Math.abs(hinge.rotation.y)>1.25,'door fully open');
   }
   if(age===1.35)assert.ok(p.pitch<-1.4&&p.seated===0,'driver falls sideways out of the seat');
   closeCabinDoor(t);assert.ok(Math.abs(hinge.rotation.y)<.001);
  }
 }
 assert.ok(near(vector(...prev.position),vector(...landing)));
 assert.ok(Math.abs(prev.pitch)<.0001);assert.equal(prev.scale,1);
 assert.ok(Math.abs(prev.yaw-(yaw+Math.PI/2))<.001);
 t.t=1;assert.ok(near(cabinPose(car,t,t.outside).point,vector(...seat.position).applyMatrix4(root.matrixWorld)));
 releaseCabinDoor(t);
}
assert.ok(Math.abs(eventAge({age:.2},1000,1400)-.6)<1e-9);
// Verify actual articulated placeholder rig stays finite in all stages.
const avatar=createCharacter({},{lowDetail:true,villageNpc:true});
for(let i=0;i<=65;i++){
 const age=i*.05,p=driverEjectionPose({origin,yaw:0,landing:[11.33,0,-10.35],width:1.9,side:-1},age,seat);
 resetRoomAvatarPose(avatar);animateCharacter(avatar,.05,false,'walk');
 applyCabinPose(avatar,p);if(p.seated<.1)applyVillageDefeatPose(avatar,{...p,reach:p.fallReach});
 applyDriverPullPose(avatar,takeoverTimeline(age).pull);
 avatar.updateMatrixWorld(true);
 avatar.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite)));
}
disposeCharacter(avatar);
// Remote peer uses server age and the same duration, not a local restart.
const old={id:'car-1',spawnSeq:1,driverSlot:null,position:[0,0,0],hp:100};
const next={...old,driverSlot:7,takeover:{age:.4,duration:2.25,side:-1,outside:[-2,0,0],landing:[-2,0,.7]}};
const peers=new Map([[7,{target:{position:[-2,0,0],yaw:0}}]]);
const context={peers};
FreeWorldView.prototype.syncCabins.call(context,new Map([[old.id,old]]),[next],1,{x:1,z:0},1200);
assert.equal(context.remoteCabins.get(7).start,800);
assert.equal(context.remoteCabins.get(7).duration,2250);
assert.ok(!peers.has(7));
console.log('Driver ejection: four orientations, continuous seated-to-ground trajectory, door restoration, avatar pose and remote timing verified.');
