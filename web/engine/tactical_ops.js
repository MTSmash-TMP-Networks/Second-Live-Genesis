import * as THREE from 'three';
import {createCharacter,DEFAULT_CHARACTER,animateCharacter,disposeCharacter} from './character.js';
import {resetRoomAvatarPose,applyRoomAvatarPose,updateRoomAvatarProp,clearRoomAvatarProps,applyVillageNpcReaction} from './avatar_room_pose.js';
import {TacticalMatch,WALLS,FURNITURE,ZONE,WEAPONS,WIDTH,DEPTH,movePlayer} from './tactical_ops_math.js';
import {TacticalOnline} from './tactical_online.js';
export {WEAPONS as TACTICAL_WEAPONS} from './tactical_ops_math.js';
import {createOffice} from './tactical_office_visual.js';
export class TacticalArena{
 constructor(team,renderer){
  this.renderer=renderer;this.match=new TacticalMatch(team);this.scene=new THREE.Scene();this.scene.background=new THREE.Color(0xb6cbd8);this.scene.userData.worldViewFar=120;this.scene.userData.tacticalArena=true;renderer.registerWorldAssetScene?.(this.scene);
  this.office=createOffice(this.scene);this.bots=new Map();this.lastRound=0;this.effects=[];
  for(const a of this.match.actors){if(a.player)continue;const i=Number(a.id.slice(-1));const profile={...DEFAULT_CHARACTER,model:i%2?2:3,top:2,topColor:a.team==='red'?4:2,trousersColor:3};
   // Shared original templates, no distance body or fallback replacement.
   const root=createCharacter(profile,{villageNpc:true,originalOnly:true,arenaStandard:true});root.name='Tactical '+a.id;root.worldActorCull=true;root.position.set(a.x,0,a.z);this.scene.add(root);this.bots.set(a.id,root);
  }
  this.tracerMaterial=new THREE.LineBasicMaterial({color:0xffcb83,transparent:true,opacity:.66});
  for(let i=0;i<20;i++){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(6),3));const line=new THREE.Line(g,this.tracerMaterial);line.frustumCulled=false;line.visible=false;this.scene.add(line);this.effects.push({line,age:0});}
  this.cursor=0;this.poseCamera=new THREE.PerspectiveCamera(65,1.8,.08,100);this.poseFrustum=new THREE.Frustum();this.poseMatrix=new THREE.Matrix4();this.poseSphere=new THREE.Sphere(new THREE.Vector3(),2.5);
 }
 get readyCount(){return [...this.bots.values()].filter(r=>r.userData.realisticStatus==='ready').length;}
 get error(){return [...this.bots.values()].find(r=>r.userData.realisticStatus==='fallback')?.userData.realisticError;}
 get player(){return this.match.player;}
 connect(snapshot,request){this.online=new TacticalOnline(this,snapshot,request);this.syncVisuals(0);}
 select(weapon){if(this.online)this.online.choose(weapon);else this.match.select(weapon);}
 reload(){if(this.online)this.online.requestReload();else this.match.reload();}
 syncVisuals(dt,view=null){
  this.office.syncDamage(this.match.destroyed);
  // Use the real camera aspect and a generous whole-avatar envelope. Skip
  // pose/hand IK only for actors that cannot contribute any visible pixels.
  if(view){const c=this.poseCamera;const el=this.renderer.renderer?.domElement;c.aspect=Math.max(1.8,this.renderer.camera?.aspect||1,el?.clientWidth/Math.max(1,el?.clientHeight)||1);c.updateProjectionMatrix();c.position.set(...view.eye);c.lookAt(...view.target);c.updateMatrixWorld(true);this.poseFrustum.setFromProjectionMatrix(this.poseMatrix.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse));}
  for(const a of this.match.actors){const root=this.bots.get(a.id);if(!root)continue;
   root.position.set(a.x,a.y,a.z);
   this.poseSphere.center.set(a.x,a.y+.9,a.z);
   const visible=(!view||this.poseFrustum.intersectsSphere(this.poseSphere))&&view?.spectating!==a.id;
   root.visible=visible;
   if(!visible){root.userData.arenaPoseAge=Math.min(.25,(root.userData.arenaPoseAge||0)+dt);continue;}
   const poseDt=dt+(root.userData.arenaPoseAge||0);root.userData.arenaPoseAge=0;
   if(a.hp<=0){const t=Math.min(1,Math.max(0,(this.match.time-(a.hitTime??-1))/.52));root.rotation.set(Math.PI/2*(t*t*(3-2*t)),a.yaw,0,'YXZ');root.position.y=a.y+.12*t;continue;}
   root.rotation.set(0,a.yaw,0);
   root.updateMatrixWorld(true);
   resetRoomAvatarPose(root);animateCharacter(root,poseDt,a.moving,a.crouch?'crouch':'walk');applyRoomAvatarPose(root,null,a.weapon);if(Number.isFinite(a.hitTime))applyVillageNpcReaction(root,{age:this.match.time-a.hitTime,zone:'body',moving:a.moving});updateRoomAvatarProp(root,this.renderer.weaponModels,a.weapon);
  }
 }
 update(dt,input,audio){
  if(this.online){this.online.update(dt,input);const reloading=this.player.reload>0;if(reloading&&!this.wasReloading)audio?.play('reload');this.wasReloading=reloading;}else this.match.update(dt,input);
  const sameRound=this.lastRound===this.match.round;this.lastRound=this.match.round;
  this.syncVisuals(dt,this.camera(sameRound?(input.yaw??this.player.yaw):this.player.yaw,sameRound?(input.pitch||0):0));
  if(!sameRound)for(const e of this.effects){e.age=0;e.line.visible=false;}
  for(const e of this.match.events.splice(0)){
   const t=this.effects[this.cursor++%this.effects.length],p=t.line.geometry.attributes.position;
   p.setXYZ(0,...e.origin);p.setXYZ(1,...e.origin.map((v,i)=>v+e.direction[i]*e.distance));p.needsUpdate=true;t.age=.075;t.line.visible=true;
   if(e.actor.player)this.renderer.shot(e.actor.weapon,null);
   audio?.play('shot',e.actor.player?null:e.origin,e.actor.weapon==='m16'?2:0,e.actor.player?1:.6);
   if(e.hit)audio?.play('impact',e.origin.map((v,i)=>v+e.direction[i]*e.distance),null,.35);
  }
  for(const e of this.effects){e.age-=dt;e.line.visible=e.age>0;}
 }
 // Camera follows a live teammate after elimination, not enemies or wall-clipping orbit cams.
 camera(yaw,pitch){
  const p=this.player;const a=p.hp>0?p:this.match.actors.find(x=>x.team===p.team&&x.hp>0)||p;
  const y=a===p&&p.hp>0?yaw:a.yaw,q=a===p&&p.hp>0?pitch:0;
  const eye=[a.x,(a.y||0)+(a.hp<=0?.35:a.crouch?1.05:1.6),a.z];
  return {eye,target:[eye[0]-Math.sin(y)*Math.cos(q),eye[1]-Math.sin(q),eye[2]-Math.cos(y)*Math.cos(q)],spectating:a!==p?a.id:null};
 }
 dispose(){
  this.online?.dispose();
  for(const root of this.bots.values()){clearRoomAvatarProps(root);disposeCharacter(root);}this.bots.clear();
  for(const e of this.effects){e.line.geometry.dispose();e.line.removeFromParent();}this.tracerMaterial.dispose();
  this.office.dispose();
  // Shared renderer rig, flashlight and cached weapon assets are owned by RoomRenderer.
  if(this.renderer.rig?.parent===this.scene)this.renderer.scene.add(this.renderer.rig);
  this.scene.clear();
 }
}
