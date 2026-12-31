import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {RoomRenderer} from '../web/engine/renderer.js';
import {EXTRA_WEAPONS,PACK_WEAPONS,isOneHandedWeapon,isAutomaticWeapon,weaponSoundVariant} from '../web/engine/weapon_pack.js';
import {avatarPropGrips,applyRoomAvatarPose,updateRoomAvatarProp,clearRoomAvatarProps} from '../web/engine/avatar_room_pose.js';
import {createCharacter,DEFAULT_CHARACTER} from '../web/engine/character.js';
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:512,height:512,close(){}});
const dir=process.argv[2]||'/tmp/weapon-pack-stage';
function rendererFixture(){
 const r=Object.create(RoomRenderer.prototype);
 r.weaponModels={pistol:r.buildPistol(),m16:r.buildM16()};
 for(const [id,spec] of Object.entries(PACK_WEAPONS))if(!r.weaponModels[id])r.weaponModels[id]=spec.family==='automatic'?r.buildM16():r.buildPistol();
 r.weaponRoot=new THREE.Group();r.weaponRoot.add(...Object.values(r.weaponModels));r.propPaths={};return r;
}
let missing=null,transient=null;const nativeFetch=globalThis.fetch;
let manifestRequests=0;const requests=new Map();
globalThis.fetch=async (url)=>{
 if(String(url).startsWith("blob:"))return nativeFetch(url);
 const name=url.split('/').pop().split('?')[0];requests.set(name,(requests.get(name)||0)+1);if(name==='manifest.json'){manifestRequests++;return new Response('',{status:503});}if(missing==='all'||name===missing)return new Response('',{status:404});if(name===transient){transient=null;return new Response('',{status:503});}
 return new Response(readFileSync(dir+'/'+name));
};
const r=rendererFixture(),fallback={...r.weaponModels};
await r.loadWeaponPack();
const avatar=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true});
for(const [id,spec] of Object.entries(PACK_WEAPONS)){
 const root=r.weaponModels[id];
 assert.notEqual(root,fallback[id],id+' failed to load');
 assert.ok(r.propPaths[id].includes(id+'.glb?v='));
 assert.equal(root.visible,false);
 const bounds=new THREE.Box3().setFromObject(root,true);
 assert.ok(Math.abs(bounds.getSize(new THREE.Vector3()).z-spec.displayLength)<.00001);
 assert.ok(root.userData.front.every(Number.isFinite));
 assert.ok(Math.abs(root.userData.front[2]-bounds.min.z)<1e-6);
 let meshes=0;root.traverse(o=>{if(o.isMesh){meshes++;assert.ok(o.material.map);}});
 assert.equal(meshes,1);
 const grips=avatarPropGrips(root,id);
 assert.ok(grips.right.toArray().every(Number.isFinite));
 assert.equal(grips.left===null,isOneHandedWeapon(id));
 if(grips.left)assert.ok(grips.left.toArray().every(Number.isFinite));
 assert.equal(isAutomaticWeapon(id),['automatic','compact'].includes(spec.family));
 if(EXTRA_WEAPONS[id])assert.equal(weaponSoundVariant(id),spec.sound);
 applyRoomAvatarPose(avatar,null,id,0);
 const holder=updateRoomAvatarProp(avatar,r.weaponModels,id);
 assert.ok(holder?.visible,id+' avatar holder missing');
 assert.equal([...avatar.userData.roomAvatarProps.values()].filter(x=>x.holder.visible).length,1);
 assert.ok(holder.position.toArray().every(Number.isFinite));
 console.log(id,'original loaded, hand fit and switching OK');
}
clearRoomAvatarProps(avatar);
assert.equal(avatar.userData.roomAvatarProps.size,0);
missing='ak47.glb';const partial=rendererFixture(),old=partial.weaponModels.ak47;
await partial.loadWeaponPack();
assert.notEqual(partial.weaponModels.ak47,old);
assert.ok(partial.weaponModels.ak47.userData.originalWeaponUnavailable);
assert.equal(partial.weaponModels.ak47.children.length,0);
assert.equal(updateRoomAvatarProp(avatar,partial.weaponModels,'ak47'),null);
assert.equal(Object.keys(partial.propPaths).length,7);
console.log('Missing optional model does not block the rest of the pack');

missing=null;transient='g36.glb';const retry=rendererFixture();
await retry.loadWeaponPack();
assert.equal(Object.keys(retry.propPaths).length,8);
assert.ok(!retry.weaponModels.g36.userData.originalWeaponUnavailable);
console.log('Transient 503 retries original, unavailable GLB never renders as another weapon');

missing='pistol.glb';const original=rendererFixture();await original.loadWeaponPack();
assert.ok(original.weaponModels.pistol.userData.originalWeaponUnavailable);
assert.equal(original.weaponModels.pistol.children.length,0);
assert.equal(Object.keys(original.propPaths).length,7);
console.log('Standard visual slot never silently falls back to a different gun');

// The former one-shot gate locked all slots permanently after a failed
// manifest or download. A later selection must recover the exact GLB.
missing='all';const offline=rendererFixture();
await offline.loadWeaponPack();
assert.equal(Object.keys(offline.propPaths).length,0);
assert.ok(Object.keys(PACK_WEAPONS).every(id=>offline.weaponPackStates[id]==='failed'));
missing=null;const prior=requests.get('pistol.glb');
const one=offline.ensureWeaponModel('pistol'),two=offline.ensureWeaponModel('pistol');
assert.equal(one,two,'duplicate selections must share the same transfer');
assert.equal(await one,true);
assert.equal(requests.get('pistol.glb'),prior+1);
assert.ok(offline.propPaths.pistol.includes('pistol.glb?v='));
await offline.loadWeaponPack();
assert.equal(Object.keys(offline.propPaths).length,8);
assert.equal(manifestRequests,0,'weapon availability must not depend on a separate manifest request');
console.log('Complete initial failure, repeated selection, deduplicated recovery and full exact pack passed');

// Exercise the actual game selection routine without booting the hotel.
// A pending choice must remain selectable, equip once ready, and never
// override a newer choice or a change of world.
const {runInNewContext}=await import('node:vm');
const source=readFileSync('web/game.js','utf8');
const selector=source.slice(source.indexOf('function chooseWeapon(id){'),source.indexOf('function arsenal()'));
const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,{textContent:'',hidden:true,dataset:{},onclick(){}});return elements.get(id);};
let complete;
const context={$,tacticalArena:null,weaponSelectionIntent:0,freeState:{life:1},weaponCycle:['none','pistol'],weaponIds:['pistol','launcher'],
 weaponNames:{pistol:'M9',launcher:'Panzerfaust'},renderer:{ensureWeaponModel:()=>new Promise(r=>complete=r)},started:true,studioOpen:false,
 held:null,posture:null,lobbyState:null,lobbyTransition:false,freeHeld:null,equipped:null,reloadId:null,reloadLeft:0,
 weaponModelReady:id=>id!=='pistol'||context.ready,isAutomaticWeapon:()=>false,ready:false,
 setScopeZoom(){},releaseTrigger(){},updateFreeUI(){},updateAmmo(){}};
runInNewContext(selector,context);
assert.equal(context.chooseWeapon('pistol'),false);
assert.equal(context.equipped,null);
context.ready=true;complete(true);await Promise.resolve();
assert.equal(context.equipped,'pistol');
context.ready=false;context.chooseWeapon('pistol');context.chooseWeapon('launcher');
context.ready=true;complete(true);await Promise.resolve();
assert.equal(context.equipped,'launcher','late download replaced more recent selection');
context.ready=false;context.chooseWeapon('pistol');context.freeState={life:2};context.ready=true;complete(true);await Promise.resolve();
assert.equal(context.equipped,'launcher','late download crossed world/session boundary');
assert.ok(!source.includes("button.disabled=id!=='none'&&(!weaponModelReady(id)"),'inventory must not disable retry');
console.log('Actual inventory selection retries and respects later choice / new world');

const selected=[];context.tacticalArena={select:id=>selected.push(id)};context.chooseWeapon('pistol');assert.deepEqual(selected,['pistol']);assert.equal(context.equipped,'launcher','Tactical selection changed Free World equipment');
