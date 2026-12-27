import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createCharacter,DEFAULT_CHARACTER,CHARACTER_OPTIONS,animateCharacter,disposeCharacter} from '../web/engine/character.js';
import {prepareRealistic,selectVillageNpcOverride} from '../web/engine/realistic_character.js';
import {roomRig,applyRoomAvatarPose,resetRoomAvatarPose} from '../web/engine/avatar_room_pose.js';
import {FreeWorldView,selectDetailedActors} from '../web/engine/free_world.js';

const dir=process.argv[2];if(!dir)throw Error('Missing staged avatar directory');
const manifest=JSON.parse(readFileSync(dir+'/npc-overrides.json'));
const entry=manifest.models.find(m=>m.model===26);
assert.ok(entry&&entry.scope==='village-addon');
globalThis.self=globalThis;globalThis.window=globalThis;
globalThis.createImageBitmap=async()=>({width:1024,height:1024,close(){}});
globalThis.Worker=function(){}; // verify the real worker plan can be prepared
let failAddon=true;
const requests=[];
const nativeFetch=globalThis.fetch;
globalThis.fetch=async url=>{
 if(String(url).startsWith('blob:'))return nativeFetch(url);
 const name=String(url).split('/').pop().split('?')[0];requests.push(name);
 if(name==='npc-overrides.json')return new Response(JSON.stringify(manifest));
 if(name===entry.file&&failAddon){failAddon=false;return new Response(null,{status:503});}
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

// Exercise the real world actor factory, not only the standalone avatar.
const view=Object.create(FreeWorldView.prototype);view.scene=new THREE.Scene();
const first=view.avatar({slot:-100,nickname:'existing',avatar:{...DEFAULT_CHARACTER,model:1}},false);
const second=view.avatar({slot:-108,nickname:'Blonde Confidence',avatar:{...DEFAULT_CHARACTER,model:18,npcAddon:26}},false);
assert.ok(visible(first)&&visible(second),'distance NPCs must be visible before queuing');
const fallbackPose=second.userData.legs[0].rotation.x;
animateCharacter(second,.13,true);assert.notEqual(second.userData.legs[0].rotation.x,fallbackPose);
prepareRealistic(first,first.userData.character,CHARACTER_OPTIONS);
prepareRealistic(second,second.userData.character,CHARACTER_OPTIONS);
assert.ok(visible(first)&&visible(second),'NPCs must remain visible during load');
await ready(first,'fallback');
await ready(second,'fallback');
assert.ok(visible(first)&&visible(second),'failed model must not erase the NPC');
prepareRealistic(second,second.userData.character,CHARACTER_OPTIONS);
await ready(second);
assert.ok(visible(second)>0);assert.equal(second.userData.body.visible,false);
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
  assert.ok(b.min.y>-.11&&b.min.y<.14,name+' floor '+b.min.y);
  assert.ok(s.x<.9&&s.z<.85,name+' deformation '+s.toArray());
 }
}
r.mixer.stopAllAction();r.actions.idle.reset().play();r.mixer.update(0);
applyRoomAvatarPose(second,{kind:'sit',hip:.48,driving:false});assert.ok(bounds().getSize(p).length()<2.4);resetRoomAvatarPose(second);
assert.ok(requests.includes('ryan_smart.glb'));
assert.equal(requests.filter(p=>p===entry.file).length,2);
assert.equal(requests.filter(p=>p==='npc-overrides.json').length,1);
// Built-in NPC must not override a normal actor sharing the fallback model.
const normal=createCharacter({...DEFAULT_CHARACTER,model:18},{villageNpc:true,legacyOnly:true});assert.equal(normal.userData.npcAddon,null);
const player=createCharacter({...DEFAULT_CHARACTER,model:18,npcAddon:26},{legacyOnly:true,visibleDistanceBody:true});assert.equal(player.userData.npcAddon,null);
assert.ok(visible(normal));
const far=Array.from({length:41},(_,i)=>({detail:true,g:{userData:{realisticStatus:'ready'}},target:{slot:-1000-i,position:[200+i,0,200]}}));
const close={detail:false,target:{slot:-108,position:[0,0,1]}};
assert.ok(selectDetailedActors([...far,close],{x:0,z:0},{npcRadius:90,npcHighRadius:19,npcHighCount:2}).includes(close),'distant retained avatars must not starve nearby ones');
for(const root of [first,second,normal,player])disposeCharacter(root);
console.log('NPC distance/loading/failure/retry, original model, skin, two clips, seat and bounded avatar budget passed');
