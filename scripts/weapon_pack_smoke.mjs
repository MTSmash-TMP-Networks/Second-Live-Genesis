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
globalThis.fetch=async (url)=>{
 if(String(url).startsWith("blob:"))return nativeFetch(url);
 const name=url.split('/').pop().split('?')[0];if(name===missing)return new Response('',{status:404});if(name===transient){transient=null;return new Response('',{status:503});}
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
