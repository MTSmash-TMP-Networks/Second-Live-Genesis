// Bundle with esbuild in ESM mode, using the same Rapier alias as builder_pose_smoke.
// Pass the shipped avatar directory to exercise both full skeletal rigs as well.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createCharacter,DEFAULT_CHARACTER,disposeCharacter} from '../web/engine/character.js';
import {point,resetRoomAvatarPose,roomRig} from '../web/engine/avatar_room_pose.js';
import {stabilizePatrolClip} from '../web/engine/realistic_character.js';
import {FreeWorldView} from '../web/engine/free_world.js';
import {applyParachute,clearParachute} from '../web/engine/parachute.js';

const avatar=()=>createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,visibleDistanceBody:true});
const root=avatar(),chute=o=>o.getObjectByName('Parachute');
applyParachute(root,{age:0},100);
const kit=chute(root),wing=kit.getObjectByName('Ram-air canopy'),lines=kit.getObjectByName('Parachute suspension');
assert.equal(kit.children.length,3,'bounded draw count');
assert.ok(wing.scale.x<.2);
const attr=lines.geometry.getAttribute('position');
assert.equal(attr.count,84);
for(const [age,turn] of [[.24,0],[.4,0],[.8,-1],[1.2,1]]){
 resetRoomAvatarPose(root);applyParachute(root,{age,turn},1000*age);
 assert.equal(chute(root),kit);assert.equal(attr,lines.geometry.getAttribute('position'));
 assert.ok(attr.array.every(Number.isFinite));
 if(age<.64){assert.ok(wing.scale.x>.2&&wing.scale.x<1);continue;}
 assert.equal(wing.scale.x,1);
 assert.ok(wing.rotation.z*turn<-.10);
 const bounds=new THREE.Box3().setFromObject(wing,true),size=bounds.getSize(new THREE.Vector3());
 assert.ok(size.x>6&&size.z>2.3&&bounds.min.y>3&&bounds.max.y<6);
 // Every upper line terminates at the matching fabric vertex, including in turns.
 const ends=wing.geometry.getAttribute('position'),pts=[];
 for(let i=0;i<ends.count;i++)pts.push(new THREE.Vector3().fromBufferAttribute(ends,i).applyMatrix4(wing.matrix));
 let i=0;
 for(let j=0;j<12;j++){
  const fork=new THREE.Vector3().fromBufferAttribute(attr,i+1);i+=2;
  for(let k=0;k<(j%2?3:2);k++){
   assert.ok(new THREE.Vector3().fromBufferAttribute(attr,i++).equals(fork));
   const end=new THREE.Vector3().fromBufferAttribute(attr,i++);
   assert.ok(pts.some(v=>v.distanceTo(end)<.00001),'line terminates on canopy');
  }
 }
}
let freed=0;
for(const m of kit.children)for(const resource of [m.geometry,m.material])resource.addEventListener('dispose',()=>freed++);
clearParachute(root);clearParachute(root);assert.equal(freed,6);assert.ok(!chute(root));
resetRoomAvatarPose(root);applyParachute(root,{age:.9},5000);
for(const m of chute(root).children)m.geometry.addEventListener('dispose',()=>freed++);
disposeCharacter(root);assert.equal(freed,9,'disconnect while airborne');
console.log('Canopy geometry, opening, turning, suspension and disposal passed');

// Exercise the actual view transitions for the local player and another human.
const noop=()=>{},scene=new THREE.Scene(),view=Object.assign(Object.create(FreeWorldView.prototype),{
 scene,effects:{update:noop},village:{rubble:{step:noop},step:noop},models:{physicsModels:()=>[]},
 peers:new Map(),preparePeerDetails:noop,performance:{nearPose:.016,shadowActorRadius:60},
 traffic:{pedestrianBlocked:()=>false},avatar:()=>{const g=avatar();scene.add(g);return g;},
 footprints:{mesh:{material:{color:new THREE.Color()}},active:false,begin(){return this.active=true;},walk(){throw Error('midair footprints');},end:noop},
 weather:{state:{},footing:()=>1,shelter:{height:()=>0}}
});
const player={x:0,y:30,z:0,yaw:.33,stance:'walk'},profile={avatar:DEFAULT_CHARACTER,slot:1};
const peer={...profile,slot:2,nickname:'Peer',life:1,position:[1,30,1],stance:'walk',yaw:0,velocity:[0,-4,0]};
const deploy={age:.83,turn:0};
view.sync([{...peer,parachute:deploy}]);
view.step(.05,player,profile,true,null,null,null,[],null,false,deploy);
const remote=view.peers.get(2).g;
assert.ok(chute(remote)&&chute(view.local));
assert.ok(view.local.position.equals(new THREE.Vector3(0,30,0)));
view.sync([{...peer,parachute:null}]);
assert.ok(!chute(remote));
view.footprints=null;
view.step(.05,player,profile,false);
assert.ok(!chute(view.local));
view.sync([]);disposeCharacter(view.local);
console.log('Local and remote deployment, no snow tracks and landing cleanup passed');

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
 for(const turn of [-1,0,1]){
  applyParachute(actor,{age:1.04,turn});
  const harness=chute(actor).getObjectByName('Parachute harness');
  for(const [j,side] of ['Left','Right'].entries()){
   const hand=point(actor,rig[side+'Hand']).lerp(point(actor,rig[side+'HandMiddle1']),.65);
   const grip=actor.worldToLocal(harness.localToWorld(new THREE.Vector3((j?1:-1)*.302,1.655,-.207)));
   assert.ok(hand.distanceTo(grip)<.024,side+' grip error '+hand.distanceTo(grip));
   assert.ok(point(actor,rig[side+'Leg']).z<-.15,'knees forward');
  }
  resetRoomAvatarPose(actor);
  for(const [node,p,q] of base){assert.ok(node.position.equals(p));assert.ok(node.quaternion.equals(q));}
 }
 clearParachute(actor);disposeCharacter(actor);
 console.log(file,'grip, suspended pose and restoration passed');
}
if(process.argv[2]){
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
 await rigTest('leo_smart.glb',1.90);
 await rigTest('emma_casual.glb',1.65);
}
