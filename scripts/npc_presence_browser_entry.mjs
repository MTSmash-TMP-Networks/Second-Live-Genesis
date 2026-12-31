import * as THREE from 'three';
import {createCharacter,DEFAULT_CHARACTER,CHARACTER_OPTIONS,animateCharacter} from '../web/engine/character.js';
import {roomRig} from '../web/engine/avatar_room_pose.js';
import {prepareRealistic} from '../web/engine/realistic_character.js';
import {FreeWorldView,WORLD_PERFORMANCE_PROFILES} from '../web/engine/free_world.js';
const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});renderer.setSize(480,480);
renderer.setClearColor(0x697683);document.body.appendChild(renderer.domElement);
const scene=new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xfffaf3,0x8992aa,2.4));
const light=new THREE.DirectionalLight(0xffffff,2.3);light.position.set(-2,4,-3);scene.add(light);
const cam=new THREE.OrthographicCamera(-1.35,1.35,1.35,-1.35,.01,30);cam.position.set(0,1.22,-7);cam.lookAt(0,.96,0);
const addon=createCharacter({...DEFAULT_CHARACTER,model:18,npcAddon:26},{villageNpc:true});scene.add(addon);addon.position.x=-.5;
const existing=createCharacter({...DEFAULT_CHARACTER,model:13},{villageNpc:true});scene.add(existing);existing.position.x=.5;
const meshes=root=>{let num=0;root.traverseVisible(o=>{if(o.isMesh)num++;});return num;};
window.npcStatus=()=>[addon,existing].map(a=>({status:a.userData.realisticStatus,visible:meshes(a),error:a.userData.realisticError,source:a.userData.realisticSource}));
window.initial=window.npcStatus();
window.retryAddon=()=>prepareRealistic(addon,addon.userData.character,CHARACTER_OPTIONS);
window.npcFrame=()=>{
 const r=addon.userData.realistic;if(!r)return null;
 const rig=roomRig(addon),before=rig.LeftLeg.quaternion.clone();
 for(let i=0;i<10;i++)animateCharacter(addon,.05,true);
 const moved=before.angleTo(rig.LeftLeg.quaternion);
 renderer.render(scene,cam);
 return {moved,triangles:renderer.info.render.triangles,drawCalls:renderer.info.render.calls,error:renderer.getContext().getError(),visible:meshes(addon),fallback:meshes(existing)};
};

// Exercise the real decoded skinned avatar through a crowded budget and a
// graphics-tier change, rather than only testing the selection function.
window.npcRetention=()=>{
 const original=addon.userData.realistic;
 const actor={detail:true,g:addon,target:{slot:-108,position:[90,0,0]}};
 const nearby=Array.from({length:44},(_,i)=>({detail:true,g:{visible:true,userData:{realisticStatus:'ready'}},
  target:{slot:-2000-i,position:[i+1,0,0],...(i<2?{maintenanceRole:'repair'}:i<4?{builderRole:'crew'}:{})}}));
 const newcomer={detail:false,g:{visible:true,userData:{}},target:{slot:-3000,position:[0,0,1]}};
 const view=Object.create(FreeWorldView.prototype);view.peers=new Map([...nearby,actor,newcomer].map(a=>[a.target.slot,a]));
 view.detailAt=view.upgradeAt=-Infinity;
 const changes=[];view.replacePeerDetail=(a,detail)=>changes.push([a.target.slot,detail]);
 for(const now of [0,450,900,4500,9000]){view.performance=WORLD_PERFORMANCE_PROFILES[now===0?2:0];view.preparePeerDetails({x:0,z:0},now);}
 renderer.render(scene,cam);
 return {changes,original:original===addon.userData.realistic,status:addon.userData.realisticStatus,visible:meshes(addon),error:renderer.getContext().getError()};
};
