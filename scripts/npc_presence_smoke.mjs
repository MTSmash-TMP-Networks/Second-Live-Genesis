import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createCharacter,DEFAULT_CHARACTER,CHARACTER_OPTIONS,animateCharacter,disposeCharacter} from '../web/engine/character.js';
import {prepareRealistic,selectVillageNpcOverride} from '../web/engine/realistic_character.js';
import {syncBeachDrink,applySwimPose,roomRig,applyRoomAvatarPose,resetRoomAvatarPose,applyVillageActivity} from '../web/engine/avatar_room_pose.js';
import {FreeWorldView,selectDetailedActors,WORLD_PERFORMANCE_PROFILES} from '../web/engine/free_world.js';
import {serializeNpcGaitPlan} from '../web/engine/npc_gait_client.js';
import {gaitClock} from '../web/engine/npc_gait_math.js';
import {NpcGaitRuntime} from '../web/engine/npc_gait_worker.js';
import {VillageNpcMotion} from '../web/engine/village_damage.js';

const dir=process.argv[2];if(!dir)throw Error('Missing staged avatar directory');
const manifest=JSON.parse(readFileSync(dir+'/npc-overrides.json'));
const entry=manifest.models.find(m=>m.model===26);
assert.ok(entry&&entry.scope==='village-addon');
globalThis.self=globalThis;globalThis.window=globalThis;
globalThis.createImageBitmap=async()=>({width:1024,height:1024,close(){}});
globalThis.Worker=function(){}; // verify the real worker plan can be prepared
let failAddon=2;
const requests=[];
const nativeFetch=globalThis.fetch;
globalThis.fetch=async url=>{
 if(String(url).startsWith('blob:'))return nativeFetch(url);
 const name=String(url).split('/').pop().split('?')[0];requests.push(name);
 if(name==='npc-overrides.json')return new Response(JSON.stringify(manifest));
 if(name===entry.file&&failAddon>0){failAddon--;return new Response(null,{status:503});}
 if(name===entry.file)return new Response(readFileSync(dir+'/'+name));
 return new Response(null,{status:503});
};
async function ready(root,want='ready'){
 for(let i=0;i<800&&root.userData.realisticStatus==='loading';i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(root.userData.realisticStatus,want,root.userData.realisticError);
}
const entries=new Map([[26,entry],[9,{scope:'village-event'}]]);
assert.equal(selectVillageNpcOverride(entries,18,false,26),entry);
assert.equal(selectVillageNpcOverride(entries,18),null);
assert.equal(selectVillageNpcOverride(entries,9),null);
assert.ok(selectVillageNpcOverride(entries,9,true));
const visible=root=>{let count=0;root.traverseVisible(o=>{if(o.isMesh)count++;});return count;};
function expectOriginalPending(root){
 assert.equal(root.userData.originalOnly,true);
 assert.ok(!root.userData.fallbackMeshes&&!root.userData.body.visible);
 root.traverse(o=>assert.ok(!o.isMesh,'No substitute geometry before the original is ready'));
}

// Exercise the real world actor factory, not only the standalone avatar.
const view=Object.create(FreeWorldView.prototype);view.scene=new THREE.Scene();
for(const [i,model] of [5,16,2,15].entries()){
 const guest=view.avatar({slot:-1402-i,nickname:'Gast',avatar:{...DEFAULT_CHARACTER,model,beachOutfit:i+1}},false);
 expectOriginalPending(guest);
 assert.equal(guest.userData.beachOutfit,i+1);
 applySwimPose(guest,{phase:1.2,stroke:1,depth:1.37});
 const height=guest.userData.head.getWorldPosition(new THREE.Vector3()).y;
 assert.ok(height>1.50&&height<1.65,'Swimming pose anchor at '+height);
 resetRoomAvatarPose(guest);
 const bed={kind:'lie',type:'bed',lounger:1,hip:.76};
 applyRoomAvatarPose(guest,bed);applyVillageActivity(guest,'sipDrink',false,.05,bed,2);
 syncBeachDrink(guest,'sipDrink');
 const cup=guest.userData.beachDrink;
 assert.ok(cup.visible&&cup.position.toArray().every(Number.isFinite));
 syncBeachDrink(guest,null);assert.ok(!cup.visible);
 resetRoomAvatarPose(guest);disposeCharacter(guest);
}
const ordinary=createCharacter({...DEFAULT_CHARACTER,model:5,beachOutfit:1},{legacyOnly:true,visibleDistanceBody:true});
assert.ok(!ordinary.userData.beachOutfit);
disposeCharacter(ordinary);
const first=view.avatar({slot:-100,nickname:'existing',avatar:{...DEFAULT_CHARACTER,model:1}},false);
const second=view.avatar({slot:-108,nickname:'Blonde Confidence',avatar:{...DEFAULT_CHARACTER,model:18,npcAddon:26}},false);
expectOriginalPending(first);expectOriginalPending(second);
prepareRealistic(first,first.userData.character,CHARACTER_OPTIONS);
prepareRealistic(second,second.userData.character,CHARACTER_OPTIONS);
expectOriginalPending(first);expectOriginalPending(second);
await ready(first,'fallback');
await ready(second,'fallback');
expectOriginalPending(first);expectOriginalPending(second);
prepareRealistic(second,second.userData.character,CHARACTER_OPTIONS);
expectOriginalPending(second);
await ready(second);
view.peerVisible({g:second},true);
assert.ok(visible(second)>0);assert.equal(second.userData.body.visible,false);
assert.ok(!second.userData.fallbackMeshes);
assert.ok(second.userData.head&&second.userData.legs.length===2,'pose carriers remain available');
expectOriginalPending(first);
assert.equal(second.userData.realisticSource,'licensed-custom');
const r=second.userData.realistic,mesh=r.parts[0].mesh;
assert.equal(r.look.model.file,entry.file);assert.ok(mesh.isSkinnedMesh);
assert.equal(mesh.geometry.index.count/3,23999);
assert.ok(r.gaitPlan?.channels.length>20);
assert.equal(r.parts.length,1);
assert.ok(mesh.material.map&&mesh.material.normalMap&&mesh.material.roughnessMap);
const rig=roomRig(second);for(const name of ['Hips','Head','LeftArm','RightForeArm','LeftHand','RightHand','LeftFoot','RightLeg'])assert.ok(rig[name],name);
const {skinWeight,skinIndex,position}=mesh.geometry.attributes;
for(let i=0;i<position.count;i++){let sum=0;for(let j=0;j<4;j++){sum+=skinWeight.getComponent(i,j);assert.ok(skinIndex.getComponent(i,j)<mesh.skeleton.bones.length);}assert.ok(Math.abs(sum-1)<.01);}
const p=new THREE.Vector3();
function bounds(){
 second.updateMatrixWorld(true);mesh.skeleton.update();
 const box=new THREE.Box3();
 for(let i=0;i<position.count;i++){mesh.getVertexPosition(i,p);p.applyMatrix4(mesh.matrixWorld);assert.ok(p.toArray().every(Number.isFinite));box.expandByPoint(p);}
 return box;
}
for(const [name,act] of Object.entries(r.actions)){
 for(let phase=0;phase<=1;phase+=.125){
  r.mixer.stopAllAction();act.reset().setEffectiveWeight(1).setEffectiveTimeScale(1).play();r.mixer.setTime(act.getClip().duration*phase);
  const b=bounds(),s=b.getSize(p);
  assert.ok(s.y>1.55&&s.y<1.90,name+' height '+s.y);
  // The airborne phase of a running stride is longer and clears the floor.
  assert.ok(b.min.y>-.11&&b.min.y<(name==='run'?.18:.14),name+' floor '+b.min.y);
  assert.ok(s.x<.9&&s.z<(name==='run'?1.12:.85),name+' deformation '+s.toArray());
 }
}
// Verify actual deformed shoe vertices, not only ankle bone angles.
const soles=[[],[]],shoeV=new THREE.Vector3();
for(let i=0;i<position.count;i++)if(position.getY(i)<.19)soles[position.getX(i)>0?0:1].push(i);
function soleBounds(){
 second.updateMatrixWorld(true);mesh.skeleton.update();
 return soles.map(ids=>{
  const box=new THREE.Box3();
  for(const i of ids){mesh.getVertexPosition(i,shoeV);box.expandByPoint(shoeV.applyMatrix4(mesh.matrixWorld));}
  return {y:box.min.y-second.position.y,z:(box.min.z+box.max.z)/2};
 });
}
const walk=r.actions.walk,stepDuration=walk.getClip().duration;
let contact=0,swing=0,pitchDrift=0,previous=[null,null];
for(let i=0;i<128;i++){
 const phase=i/128;
 r.mixer.stopAllAction();walk.reset().setEffectiveWeight(1).setEffectiveTimeScale(1).play();r.mixer.setTime(stepDuration*phase);
 const feet=soleBounds();
 for(let side=0;side<2;side++){
  const p=(phase+side*.5)%1,foot=feet[side];
  if(p<.625){
   contact=Math.max(contact,Math.abs(foot.y));
   assert.ok(Math.abs(foot.y)<.012,'stance shoe missed floor: '+JSON.stringify({p,foot}));
   if(p>.16&&p<.47&&previous[side]){
    // World facing correction rotates +Z to -Z, so during support
    // the foot moves towards +Z relative to the walking NPC.
    const expected=1.35*stepDuration*(1/128);
    pitchDrift=Math.max(pitchDrift,Math.abs(foot.z-previous[side].z-expected));
   }
  }else if(p>.70&&p<.92){
   swing=Math.max(swing,foot.y);
   assert.ok(foot.y>.015,'swing shoe dragged the ground '+JSON.stringify({p,foot}));
  }
  assert.ok(foot.y>-.012,'shoe penetrates ground');
  previous[side]=foot;
 }
 assert.ok(Math.min(...feet.map(f=>f.y))<.012,'both feet lost ground contact');
}
assert.ok(swing>.065&&swing<.10,'unnatural swing clearance '+swing);
assert.ok(pitchDrift<.003,'stance foot drift per frame '+pitchDrift);
r.mixer.stopAllAction();r.actions.idle.reset().setEffectiveWeight(1).play();r.mixer.update(0);
assert.ok(soleBounds().every(f=>Math.abs(f.y)<.008),'idle feet not planted');
// Each of the shoes must be influenced only by its own leg, never
// by the opposite foot. This catches the original asymmetric scan bug.
for(let side=0;side<2;side++)for(const i of soles[side])for(let j=0;j<4;j++){
 if(skinWeight.getComponent(i,j)<1e-6)continue;
 assert.equal(mesh.skeleton.bones[skinIndex.getComponent(i,j)].name,(side===0?'Left':'Right')+'Foot','cross-weighted shoe vertex');
}
console.log('High heel ground contact, actual skinned vertices:',{contact,swing,pitchDrift,stepDuration});
for(const act of Object.values(r.actions))act.reset().play();
r.walkWeight=0;r.walkRate=1;
let transitionLow=0,transitionHigh=0;
for(let i=0;i<180;i++){
 second.userData.villagePlayback=i<90?1:1.2;
 animateCharacter(second,1/60,i<100);
 const bottom=Math.min(...soleBounds().map(f=>f.y));
 transitionLow=Math.min(transitionLow,bottom);transitionHigh=Math.max(transitionHigh,bottom);
 assert.ok(bottom>-.035&&bottom<.055,'idle/walk transition loses floor '+bottom);
}
console.log('Start and stop transition:',{transitionLow,transitionHigh});
// Run a real skinned NPC through a shot reaction and back to idle. The
// transform-only worker must match the synchronous mixer on every frame.
const runtime=new NpcGaitRuntime();
// Exercise the structured-clone boundary used by postMessage. Every original
// key must survive on both sides, including the locally generated sprint.
const residentPlan=structuredClone(serializeNpcGaitPlan(r.gaitPlan));
assert.equal(residentPlan.clips.length,r.gaitPlan.clips.length);
for(const [i,clip] of r.gaitPlan.clips.entries()){
 const packet=residentPlan.clips[i];
 assert.equal(packet.tracks.length,clip.tracks.length);
 const decoded=THREE.AnimationClip.parse(packet);
 for(const [j,track] of clip.tracks.entries()){
  const parsed=decoded.tracks[j],wire=packet.tracks[j];
  assert.equal(parsed.ValueTypeName,track.ValueTypeName);
  assert.equal(parsed.getInterpolation(),track.getInterpolation());
  for(const key of ['times','values']){
   assert.ok(ArrayBuffer.isView(wire[key]));
   assert.notEqual(wire[key].buffer,track[key].buffer);
   assert.equal(wire[key].byteLength,wire[key].buffer.byteLength);
   assert.deepEqual(parsed[key],track[key]);
  }
 }
}
runtime.register('resident',residentPlan);
for(const lag of [0,.07]){
 const motion=new VillageNpcMotion();
 for(let i=0;i<30;i++){
  const t=i*.05;
  motion.push({motionTime:t,position:[4*t,0,0],yaw:0,velocity:[4,0,0],moving:true},t*1000);
  const pose=motion.frame(t*1000,.05,t-lag);
  if(i>=2)assert.ok(pose.moving,'no sliding at the last confirmed sample');
 }
 for(let i=0;i<10;i++)motion.frame(1500+i*50,.05,1.45);
 assert.ok(!motion.walking,'no running in place if updates stop');
}
let clearance=0,stride=0;
for(let i=0;i<78;i++){
 const moving=i<42,sprintSpeed=moving?3.9:0;
 second.userData.villageSprintSpeed=sprintSpeed;
 const sample=runtime.sample({key:'resident',state:gaitClock(r),dt:1/30,moving,playback:1.2,sprintSpeed});
 animateCharacter(second,1/30,moving,moving?'sprint':'walk');
 const direct=r.gaitPlan.channels.flatMap(c=>c.node[c.property].toArray());
 assert.ok(direct.every((v,n)=>Math.abs(v-sample.pose[n])<2e-5),'worker sprint frame '+i);
 if(i>10&&moving){
  const [left,right]=soleBounds();
  clearance=Math.max(clearance,Math.min(left.y,right.y));
  stride=Math.max(stride,Math.abs(left.z-right.z));
  assert.ok(r.actions.run.getEffectiveWeight()>.99&&r.actions.walk.getEffectiveWeight()<.01);
 }
}
assert.ok(clearance>.065&&stride>.55,'sprint lifts both feet and extends legs');
assert.equal(r.actions.run.getEffectiveWeight(),0);
assert.equal(r.actions.idle.getEffectiveWeight(),1);
r.mixer.stopAllAction();r.actions.idle.reset().play();r.mixer.update(0);
applyRoomAvatarPose(second,{kind:'sit',hip:.48,driving:false});assert.ok(bounds().getSize(p).length()<2.4);resetRoomAvatarPose(second);
// Greeting and rest overlays must leave the underlying idle clip intact.
const height=bone=>bone.getWorldPosition(new THREE.Vector3()).y;
const idleHand=height(rig.RightHand);
applyVillageActivity(second,'wave',false,.1,null,.45);
assert.ok(height(rig.RightHand)>height(rig.RightArm),'raise greeting hand above shoulder');
resetRoomAvatarPose(second);
applyVillageActivity(second,'wave',false,.1,null,.98);
assert.ok(Math.abs(height(rig.RightHand)-idleHand)<.001,'release greeting');
resetRoomAvatarPose(second);
const lounge={kind:'lie',type:'bed',lounger:1};
applyRoomAvatarPose(second,lounge);
const neck=rig.Head.quaternion.clone(),hipY=height(rig.Hips);
applyVillageActivity(second,'rest',false,.18,lounge);
assert.ok(neck.angleTo(rig.Head.quaternion)>.005,'small resting head turn');
assert.ok(Math.abs(height(rig.Hips)-hipY)<.001,'hips stay on cushion');
resetRoomAvatarPose(second);
assert.ok(requests.includes('ryan_smart.glb'));
assert.equal(requests.filter(p=>p===entry.file).length,3);
assert.equal(requests.filter(p=>p==='npc-overrides.json').length,1);
// Other scenes can explicitly use a lightweight body while a model loads.
const legacy=createCharacter({...DEFAULT_CHARACTER,model:18,npcAddon:26},{villageNpc:true,legacyOnly:true});
const lightweightMeshes=legacy.userData.fallbackMeshes.slice(),lightweightMaterials=[...legacy.userData.fallbackMaterials];
let disposedMaterials=0;for(const m of lightweightMaterials)m.addEventListener('dispose',()=>disposedMaterials++);
const fallbackPose=legacy.userData.legs[0].rotation.x;
animateCharacter(legacy,.13,true);assert.notEqual(legacy.userData.legs[0].rotation.x,fallbackPose);
prepareRealistic(legacy,legacy.userData.character,CHARACTER_OPTIONS);
assert.ok(visible(legacy));await ready(legacy);
assert.ok(lightweightMeshes.every(m=>!m.parent),'promoted fallback meshes must release their scene references');
assert.equal(disposedMaterials,lightweightMaterials.length);assert.equal(legacy.userData.fallbackMeshes,null);
disposeCharacter(legacy);
// Built-in NPC must not override a normal actor sharing the fallback model.
const normal=createCharacter({...DEFAULT_CHARACTER,model:18},{villageNpc:true,legacyOnly:true});assert.equal(normal.userData.npcAddon,null);
const player=createCharacter({...DEFAULT_CHARACTER,model:18,npcAddon:26},{legacyOnly:true,visibleDistanceBody:true});assert.equal(player.userData.npcAddon,null);
assert.ok(visible(normal));
const far=Array.from({length:41},(_,i)=>({detail:true,g:{userData:{realisticStatus:'ready'}},target:{slot:-1000-i,position:[45+i*.1,0,0]}}));
const close={detail:false,target:{slot:-108,position:[0,0,1]}};
assert.ok(selectDetailedActors([...far,close],{x:0,z:0},{npcRadius:90,npcHighRadius:19,npcHighCount:2}).includes(close),'distant retained avatars must not starve nearby ones');
// Actual scheduler: a stalled model must not hold back nearby identities;
// the GPU work queue still serializes parsing and preparation.
const promoted=[];
const candidates=[30,6,3,12].map((x,i)=>({detail:i===0,g:{userData:{realisticStatus:i===0?'loading':undefined}},
 target:{slot:-800-i,position:[x,0,0]}}));
const scheduler=Object.create(FreeWorldView.prototype);
scheduler.peers=new Map(candidates.map(a=>[a.target.slot,a]));
scheduler.performance=WORLD_PERFORMANCE_PROFILES[0];scheduler.detailAt=-Infinity;scheduler.upgradeAt=-Infinity;
scheduler.replacePeerDetail=(a,detail)=>{a.detail=detail;a.g.userData.realisticStatus=detail?'loading':undefined;promoted.push(a.target.position[0]);};
scheduler.preparePeerDetails({x:0,z:0},0);assert.deepEqual(promoted,[3],'Start the nearest original immediately');
scheduler.preparePeerDetails({x:0,z:0},450);assert.deepEqual(promoted,[3,6]);
scheduler.preparePeerDetails({x:0,z:0},900);assert.deepEqual(promoted,[3,6,12]);
candidates[1].g.userData.realisticStatus='ready';
Object.assign(candidates[0].g.userData,{realisticStatus:'fallback',realisticRetryAt:2200});
scheduler.preparePeerDetails({x:0,z:0},1800);
assert.deepEqual(promoted,[3,6,12],'Respect the failed download retry timer');
scheduler.preparePeerDetails({x:0,z:0},2250);assert.deepEqual(promoted,[3,6,12,30]);
// A patrol keeps both identities beyond every graphics tier's draw radius.
for(const tier of WORLD_PERFORMANCE_PROFILES){
 const pair=['ready','loading'].map((realisticStatus,i)=>({detail:true,g:{userData:{realisticStatus}},
  target:{slot:-710-10*i,staffRole:'police',position:[0,0,0]}}));
 const selected=x=>selectDetailedActors(pair,{x,z:0},tier);
 assert.deepEqual(selected(128),pair,'both patrol officers retained across all adaptive tiers');
 assert.deepEqual(selected(350),pair);
 for(const a of pair){a.detail=false;a.g.userData.realisticStatus=undefined;}
 assert.deepEqual(selected(350),pair,'A distant patrol also needs its originals');
}
// Fill both former limits and add a nearby NPC and a distant player.
const loaded=Array.from({length:45},(_,i)=>({detail:true,g:{visible:true,userData:{realisticStatus:'ready'}},
 target:{slot:-2000-i,position:[85+i*.1,0,0],...(i<2?{maintenanceRole:'repair'}:i<4?{builderRole:'crew'}:{})}}));
const players=Array.from({length:6},(_,i)=>({detail:true,g:{visible:true,userData:{realisticStatus:'ready'}},
 target:{slot:i,position:[20+i,0,0]}}));
const newcomer={detail:false,g:{visible:true,userData:{}},target:{slot:-3000,position:[1,0,0]}};
const remote={detail:false,g:{visible:false,userData:{}},target:{slot:6,position:[290,0,0]}};
const budget=Object.create(FreeWorldView.prototype);budget.peers=new Map([...loaded,...players,newcomer,remote].map(a=>[a.target.slot,a]));
budget.detailAt=budget.upgradeAt=-Infinity;budget.performance=WORLD_PERFORMANCE_PROFILES[2];
const changes=[];budget.replacePeerDetail=(a,detail)=>{changes.push([a.target.slot,detail]);a.detail=detail;a.g.userData.realisticStatus=detail?'loading':undefined;};
for(const now of [0,450,900,4500,9000]){budget.performance=WORLD_PERFORMANCE_PROFILES[now===0?2:0];budget.preparePeerDetails({x:0,z:0},now);}
const expected=[[newcomer.target.slot,true],[remote.target.slot,true]];
assert.deepEqual(changes,expected,'All players and residents get one original, ordered by proximity');
const departing=loaded[44];departing.g.visible=false;departing.target.position=[180,0,0];
budget.preparePeerDetails({x:0,z:0},9450);budget.preparePeerDetails({x:0,z:0},13950);
assert.ok(departing.detail,'briefly hidden original is retained');
departing.target.position=[110,0,0];departing.g.visible=true;budget.preparePeerDetails({x:0,z:0},14400);
assert.deepEqual(changes,expected,'returning does not replace the original');
departing.g.visible=false;departing.target.position=[180,0,0];budget.preparePeerDetails({x:0,z:0},14850);
budget.preparePeerDetails({x:0,z:0},22950);budget.preparePeerDetails({x:0,z:0},23400);
assert.ok(departing.detail);assert.deepEqual(changes,expected,'No expiry after more than eight seconds offscreen');
for(const root of [first,second,normal,player])disposeCharacter(root);
console.log('Original-only world avatars, retry, skin, walk, worker sprint, seat and crowd retention passed');
