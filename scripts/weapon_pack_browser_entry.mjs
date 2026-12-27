import * as THREE from 'three';
import {RoomRenderer} from '../web/engine/renderer.js';
import {PACK_WEAPONS} from '../web/engine/weapon_pack.js';
import {buildCombatProp} from '../web/engine/combat_visual.js';
import {ShotEffects} from '../web/engine/shotfx.js';
import {createCharacter,DEFAULT_CHARACTER} from '../web/engine/character.js';
import {updateRoomAvatarProp,applyRoomAvatarPose} from '../web/engine/avatar_room_pose.js';

// Real browser GLB parsing, image decoding and WebGL, without requiring an
// account or spawning into the production world.
const r=Object.create(RoomRenderer.prototype);
r.renderer=new THREE.WebGLRenderer({antialias:false});r.renderer.setSize(300,200);
document.body.appendChild(r.renderer.domElement);
r.scene=new THREE.Scene();r.scene.add(new THREE.HemisphereLight(0xffffff,0x8992aa,2));
r.camera=new THREE.PerspectiveCamera(60,1.5,.01,100);r.camera.position.set(0,1.6,2.4);r.camera.lookAt(0,1.2,0);
r.scene.add(r.camera);r.weaponRoot=new THREE.Group();r.camera.add(r.weaponRoot);r.weaponRoot.position.set(.2,-.25,-.6);
r.weaponModels={pistol:r.buildPistol(),rifle:r.buildRifle(),m16:r.buildM16(),shotgun:buildCombatProp('shotgun'),launcher:buildCombatProp('launcher')};
r.weaponRoot.add(...Object.values(r.weaponModels));r.propPaths={};r.realismStatus={};r.viewHands={};r.handModels={};r.previewPaths={};
r.xrMode={active:false,equip(){}};r.effects=new ShotEffects(r.scene);
const avatar=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,visibleDistanceBody:true});r.scene.add(avatar);
avatar.userData.body.visible=true;
const events=[];r.onWeaponAssetChanged=(id,state)=>events.push([id,state]);
window.loadPack=()=>r.loadWeaponPack();
window.loadOne=id=>r.ensureWeaponModel(id);
window.weaponStatus=()=>({paths:r.propPaths,states:r.weaponPackStates,events});
window.renderAll=()=>{
 const rows=[];
 for(const id of [...Object.keys(PACK_WEAPONS),'launcher']){
  r.equip(id,true);
  const model=r.weaponModels[id];let textured=0;
  model.traverse(o=>{if(o.isMesh&&o.material?.map?.image)textured++;});
  applyRoomAvatarPose(avatar,null,id,0);
  const holder=updateRoomAvatarProp(avatar,r.weaponModels,id);
  r.shot(id,{origin:[0,1.58,0],direction:[0,0,-1],distance:6,impact:false},r.effects);
  r.renderer.render(r.scene,r.camera);
  rows.push({id,visible:model.visible,holder:!!holder?.visible,textured,preview:!!r.previewPaths[id],glError:r.renderer.getContext().getError()});
 }
 return rows;
};
