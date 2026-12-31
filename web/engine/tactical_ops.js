import * as THREE from 'three';
import {createCharacter,DEFAULT_CHARACTER,animateCharacter,disposeCharacter} from './character.js';
import {resetRoomAvatarPose,applyRoomAvatarPose,updateRoomAvatarProp,clearRoomAvatarProps,applyVillageNpcReaction} from './avatar_room_pose.js';
import {TacticalMatch,WALLS,FURNITURE,ZONE,WEAPONS,WIDTH,DEPTH,movePlayer} from './tactical_ops_math.js';
import {TacticalOnline} from './tactical_online.js';
export {WEAPONS as TACTICAL_WEAPONS} from './tactical_ops_math.js';
const mat=(color,roughness=.8,metalness=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness});
function carpetTexture(){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=256;const c=canvas.getContext('2d');c.fillStyle='#777b7b';c.fillRect(0,0,256,256);
 let seed=185;for(let i=0;i<22000;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const x=seed&255,y=(seed>>>8)&255,v=85+(seed>>>16)%66;c.fillStyle='rgb('+v+','+(v+3)+','+(v+4)+')';c.fillRect(x,y,1,2);}
 c.strokeStyle='#50565a';c.lineWidth=1;c.strokeRect(0,0,256,256);
 const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(WIDTH,DEPTH);t.anisotropy=4;return t;
}
// Material-batched room construction. A repeated fixture adds no per-piece draw calls.
function contactTexture(){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=64;const c=canvas.getContext('2d');
 const g=c.createRadialGradient(32,32,8,32,32,32);g.addColorStop(0,'rgba(22,25,26,.42)');g.addColorStop(.55,'rgba(22,25,26,.2)');g.addColorStop(1,'rgba(22,25,26,0)');c.fillStyle=g;c.fillRect(0,0,64,64);return new THREE.CanvasTexture(canvas);
}
function createOffice(scene){
 const materials={wall:mat(0xe4e0d6),base:mat(0x51585e),wood:mat(0xa58b68,.6),metal:mat(0x434d52,.45,.48),dark:mat(0x272d32),desk:mat(0xceb797,.58),ceiling:mat(0xd8d9d4),grid:mat(0x969c9e),screen:mat(0x172b37,.28),light:new THREE.MeshBasicMaterial({color:0xfff6df}),paper:mat(0xe9e9dc),plant:mat(0x456b48),glass:mat(0x6a8993,.23,.15),accent:mat(0x355d64),floor:mat(0x9ca1a1),concrete:mat(0x8c9798,.88),tile:mat(0xbfc2be,.48),paint:mat(0xa79d6d,.78)};
 materials.floor.map=carpetTexture();
 const batches=new Map(),geometry=new THREE.BoxGeometry(1,1,1),dummy=new THREE.Object3D();
 const box=(key,x,y,z,w,h,d,ry=0)=>{if(!batches.has(key))batches.set(key,[]);batches.get(key).push([x,y,z,w,h,d,ry]);};
 // The continuous walkable concrete slab and suspended acoustical ceiling.
 box('floor',0,-.07,0,WIDTH,.14,DEPTH);box('ceiling',0,3.30,0,WIDTH,.10,DEPTH);
 // Different finishes for offices, reception and loading corridor.
 box('tile',0,-.018,0,24,.04,13);
 for(let x=-10;x<=10;x+=2)box('grid',x,.003,0,.012,.003,13);
 for(let z=-6;z<=6;z+=2)box('grid',0,.003,z,24,.003,.012);
 for(const sign of [-1,1]){
  box('concrete',sign*30,-.024,0,10.8,.05,23);
  for(const z of [-10.8,10.8])box('paint',sign*30,.003,z,10.5,.004,.08);
 }

 for(let x=-WIDTH/2;x<=WIDTH/2;x+=1.5)box('grid',x,3.235,0,.022,.035,DEPTH);
 for(let z=-DEPTH/2;z<=DEPTH/2;z+=1.5)box('grid',0,3.235,z,WIDTH,.035,.022);
 for(let x=-WIDTH/2+3;x<WIDTH/2;x+=6)for(let z=-DEPTH/2+3;z<DEPTH/2;z+=6){box('metal',x,3.17,z,1.3,.09,.55);box('light',x,3.115,z,1.20,.025,.46);}
 for(const b of WALLS){
  box('wall',b.x,b.y,b.z,b.w,b.h,b.d);
  box('base',b.x,.056,b.z,b.w+.035,.112,b.d+.035);
  box('grid',b.x,3.11,b.z,b.w+.035,.06,b.d+.035);
  if(b.w>b.d&&b.w>3&&Math.abs(b.z)<11){for(let x=b.x-b.w/2+.8;x<b.x+b.w/2-.6;x+=2.6){box('accent',x,2.1,b.z,b.w>7?1.15:.7,.46,b.d+.06);box('wall',x,2.1,b.z,.84,.025,b.d+.08);}}
 }
 for(const b of FURNITURE){
  if(b.kind==='desk'){
   // Solid lower cabinetry and desktop with computer, keyboard, paperwork.
   box('wood',b.x,.32,b.z,b.w-.05,.64,b.d-.05);box('desk',b.x,b.h-.045,b.z,b.w,.09,b.d);
   for(const dx of [-b.w*.27,b.w*.27]){box('metal',b.x+dx,b.h+.03,b.z,.20,.06,.22);box('metal',b.x+dx,b.h+.21,b.z,.07,.35,.08);box('dark',b.x+dx,b.h+.36,b.z,.53,.34,.06);box('screen',b.x+dx,b.h+.36,b.z+.035,.48,.29,.012);box('dark',b.x+dx,b.h+.015,b.z+.32,.37,.025,.13);}
   box('paper',b.x,b.h+.018,b.z-.30,.25,.034,.32);
  }else if(b.kind==='cabinet'){
   box('metal',b.x,b.y,b.z,b.w,b.h,b.d);
   const length=b.d>b.w?b.d:b.w;
   for(let i=1;i<=3;i++){const y=i*b.h/4;box('base',b.x,y,b.z,b.w+.01,.015,b.d+.01);box('dark',b.x+(b.d>b.w?b.w/2+.02:0),y+.08,b.z+(b.w>=b.d?b.d/2+.025:0),b.d>b.w?.035:length*.25,.032,b.d>b.w?length*.25:.035);}
  }else if(b.kind==='server'){
   box('dark',b.x,b.y,b.z,b.w,b.h,b.d);for(let y=.12;y<b.h;y+=.13){box('metal',b.x,y,b.z+.405,b.w-.12,.088,.015);box('light',b.x+.65,y,b.z+.42,.035,.025,.013);}
  }else if(b.kind==='crate'){box('wood',b.x,b.y,b.z,b.w,b.h,b.d);for(const dx of [-b.w*.36,b.w*.36])box('metal',b.x+dx,b.y,b.z,.055,b.h+.025,b.d+.025);box('metal',b.x,b.h-.08,b.z,b.w+.02,.055,b.d+.02);}else{box('wood',b.x,b.y,b.z,b.w,b.h,b.d);box('desk',b.x,b.h-.04,b.z,b.w+.04,.08,b.d+.035);box('dark',b.x,b.h-.25,b.z,b.w+.02,.08,b.d+.02);}
 }
 // Floor markings make the neutral console area intelligible without HUD clutter.
 const ring=new THREE.Mesh(new THREE.RingGeometry(ZONE.r-.045,ZONE.r,64),new THREE.MeshBasicMaterial({color:0xd9a74b,side:THREE.DoubleSide}));ring.rotation.x=-Math.PI/2;ring.position.set(ZONE.x,.014,ZONE.z);scene.add(ring);
 for(const [key,rows] of batches){const m=new THREE.InstancedMesh(geometry,materials[key],rows.length);m.name='Tactical office: '+key;rows.forEach(([x,y,z,w,h,d,ry],i)=>{dummy.position.set(x,y,z);dummy.scale.set(w,h,d);dummy.rotation.set(0,ry,0);dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);});m.computeBoundingSphere();scene.add(m);}
 // Baked contact shading from the furniture footprint and one pooled
 // actor shadow batch, independent of GPU shadow-map resolution.
 const shadowGeo=new THREE.PlaneGeometry(1,1),shadowMat=new THREE.MeshBasicMaterial({map:contactTexture(),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
 const shadows=new THREE.InstancedMesh(shadowGeo,shadowMat,FURNITURE.length);FURNITURE.forEach((b,i)=>{dummy.position.set(b.x,.003,b.z);dummy.rotation.set(-Math.PI/2,0,0);dummy.scale.set(b.w+.9,b.d+.9,1);dummy.updateMatrix();shadows.setMatrixAt(i,dummy.matrix);});shadows.computeBoundingSphere();scene.add(shadows);
 // Broad fill and two directional sources: no dozens of dynamic shadow lights.
 scene.add(new THREE.HemisphereLight(0xfff5e4,0x899aa4,1.45));const l=new THREE.DirectionalLight(0xfff3dc,1.15);l.position.set(-5,8,4);scene.add(l);const fill=new THREE.DirectionalLight(0xd7e9ff,.6);fill.position.set(6,5,-4);scene.add(fill);
 return ()=>{geometry.dispose();ring.geometry.dispose();ring.material.dispose();shadowGeo.dispose();shadowMat.map.dispose();shadowMat.dispose();for(const m of Object.values(materials)){m.map?.dispose();m.dispose();}};
}
export class TacticalArena{
 constructor(team,renderer){
  this.renderer=renderer;this.match=new TacticalMatch(team);this.scene=new THREE.Scene();this.scene.background=new THREE.Color(0x252c30);this.scene.userData.worldViewFar=100;this.scene.userData.tacticalArena=true;renderer.registerWorldAssetScene?.(this.scene);
  this.disposeOffice=createOffice(this.scene);this.bots=new Map();this.lastRound=0;this.effects=[];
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
   if(a.hp<=0){const t=Math.min(1,Math.max(0,(this.match.time-(a.hitTime??-1))/.52));root.rotation.set(Math.PI/2*(t*t*(3-2*t)),a.yaw,0,'YXZ');root.position.y=.12*t;continue;}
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
  this.disposeOffice();
  // Shared renderer rig, flashlight and cached weapon assets are owned by RoomRenderer.
  if(this.renderer.rig?.parent===this.scene)this.renderer.scene.add(this.renderer.rig);
  this.scene.clear();
 }
}
