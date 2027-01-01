import * as THREE from 'three';
import {DEFAULT_CHARACTER,CHARACTER_OPTIONS,animateCharacter} from '../web/engine/character.js';
import {roomRig} from '../web/engine/avatar_room_pose.js';
import {prepareRealistic} from '../web/engine/realistic_character.js';
import {FreeWorldView,peerAppearance,WORLD_PERFORMANCE_PROFILES} from '../web/engine/free_world.js';
const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});renderer.setSize(480,480);
renderer.setClearColor(0x697683);document.body.appendChild(renderer.domElement);
const scene=new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xfffaf3,0x8992aa,2.4));
const light=new THREE.DirectionalLight(0xffffff,2.3);light.position.set(-2,4,-3);scene.add(light);
const cam=new THREE.OrthographicCamera(-1.35,1.35,1.35,-1.35,.01,30);cam.position.set(0,1.22,-7);cam.lookAt(0,.96,0);
const world=Object.create(FreeWorldView.prototype);world.scene=scene;
const makeAvatar=(slot,model,extra={})=>world.avatar({slot,nickname:'Actor '+slot,avatar:{...DEFAULT_CHARACTER,model,...extra}});
const addon=makeAvatar(-108,18,{npcAddon:26});addon.position.x=-.5;
const existing=makeAvatar(-109,13);existing.position.x=.5;
const meshes=root=>{let num=0;root.traverseVisible(o=>{if(o.isMesh)num++;});return num;};
function status(a){
 // This fixture has no frame loop. Admit the decoded rig to the scene
 // through the same visibility method as a nearby world peer.
 const u=a.userData;
 if(u.realistic)world.peerVisible({g:a},true);
 return {status:u.realisticStatus,visible:meshes(a),error:u.realisticError,source:u.realisticSource,
  originalOnly:u.originalOnly,noSubstitute:!u.fallbackMeshes&&!u.body.visible};
}
window.npcStatus=()=>[addon,existing].map(status);
window.initial=window.npcStatus();
window.startPlayer=()=>{
 const player=makeAvatar(1,13,{npcAddon:26});
 window.playerStatus=()=>({...status(player),npc:player.userData.villageNpc,addon:player.userData.npcAddon});
 return window.playerStatus();
};
window.npcMore=()=>{
 const extras=[14,15].map(model=>makeAvatar(-100-model,model));
 window.extraNpcStatus=()=>extras.map(status);
};
window.retryAddon=()=>prepareRealistic(addon,addon.userData.character,CHARACTER_OPTIONS);
window.npcFrame=()=>{
 const r=addon.userData.realistic;if(!r)return null;
 const rig=roomRig(addon),before=rig.LeftLeg.quaternion.clone();
 for(let i=0;i<10;i++)animateCharacter(addon,.05,true);
 const moved=before.angleTo(rig.LeftLeg.quaternion);
 renderer.render(scene,cam);
 return {moved,triangles:renderer.info.render.triangles,drawCalls:renderer.info.render.calls,error:renderer.getContext().getError(),visible:meshes(addon),other:meshes(existing)};
};

// Exercise the real decoded skinned avatar through a crowded budget and a
// graphics-tier change, rather than only testing the selection function.
window.npcRetention=()=>{
 const original=addon.userData.realistic;
 const actor={detail:true,g:addon,target:{slot:-108,position:[90,0,0]}};
 const nearby=Array.from({length:44},(_,i)=>({detail:true,g:{visible:true,userData:{realisticStatus:'ready'}},
  target:{slot:-2000-i,position:[i+1,0,0],...(i<2?{maintenanceRole:'repair'}:i<4?{builderRole:'crew'}:{})}}));
 const newcomer={detail:false,g:{visible:true,userData:{}},target:{slot:-3000,position:[0,0,1]}};
 const view=Object.create(FreeWorldView.prototype);view.scene=scene;view.peers=new Map([...nearby,actor,newcomer].map(a=>[a.target.slot,a]));
 view.detailAt=view.upgradeAt=-Infinity;
 const changes=[];view.replacePeerDetail=(a,detail)=>{
  changes.push([a.target.slot,detail]);a.detail=detail;
  if(a===newcomer)a.g.userData.realisticStatus='loading';
 };
 for(const now of [0,450,900,4500,9000]){view.performance=WORLD_PERFORMANCE_PROFILES[now===0?2:0];view.preparePeerDetails({x:0,z:0},now);}
 actor.target.position=[350,0,0];view.peerVisible(actor,false);
 for(const now of [9450,18000,30000])view.preparePeerDetails({x:0,z:0},now);
 const culled=!addon.parent&&!addon.visible&&addon.userData.realistic===original;
 actor.target.position=[2,0,0];view.peerVisible(actor,true);view.preparePeerDetails({x:0,z:0},31000);
 renderer.render(scene,cam);
 return {changes,culled,original:original===addon.userData.realistic,status:addon.userData.realisticStatus,visible:meshes(addon),error:renderer.getContext().getError()};
};

// A full snapshot can report a new life or clothing while an original is
// already decoded. The old ready rig stays on screen until the new one is
// independently ready, and no second procedural body gets allocated.
window.npcTransition=async()=>{
 const view=Object.create(FreeWorldView.prototype);view.scene=scene;view.peers=new Map();
 view.detailAt=view.upgradeAt=-Infinity;view.performance=WORLD_PERFORMANCE_PROFILES[2];
 const p={slot:-108,nickname:'Blonde Confidence',avatar:{...DEFAULT_CHARACTER,model:18,npcAddon:26},life:1,position:[-.5,0,0],yaw:0,stance:'walk'};
 const appearance=peerAppearance(p),original=addon.userData.realistic;
 view.peers.set(p.slot,{g:addon,detail:true,appearance,signature:JSON.stringify([appearance,p.life]),target:p,poseAt:0,poseElapsed:0});
 view.sync([{...p,life:2}]);let a=view.peers.get(p.slot);
 const respawn=a.g===addon&&a.g.userData.realistic===original&&!a.pendingProfile;
 const changed={...p,life:2,avatar:{...p.avatar,topColor:(p.avatar.topColor+1)%5}};
 view.sync([changed]);
 const stillOriginal=a.g===addon&&a.g.userData.realistic===original;
 view.preparePeerDetails({x:0,z:0},performance.now());
 const pending=a.pendingAvatar;
 const noFallback=!!pending&&pending.userData.originalOnly&&!pending.userData.fallbackMeshes&&!pending.parent&&!pending.visible;
 for(let i=0;i<1000&&pending?.userData.realisticStatus==='loading';i++)await new Promise(r=>setTimeout(r,10));
 view.sync([changed]); // repeating a snapshot must not reallocate the staging rig
 const samePending=a.pendingAvatar===pending&&a.g===addon;
 view.detailAt=view.upgradeAt=-Infinity;view.preparePeerDetails({x:0,z:0},performance.now());
 renderer.render(scene,cam);
 return {respawn,stillOriginal,noFallback,samePending,swapped:a.g===pending,status:a.g.userData.realisticStatus,
  oldDisposed:addon.userData.disposed,visible:meshes(a.g),error:renderer.getContext().getError()};
};
