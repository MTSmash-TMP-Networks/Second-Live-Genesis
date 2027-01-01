import {isOneHandedWeapon} from './weapon_pack.js';
// Local avatar presentation only; no camera, movement or weapon simulation changes.
import * as THREE from 'three';
import {skipZeroNpcLight} from './npc_pbr_lighting.js';
import {skinnedWound,impactStainMaterial,woundAppearance} from './wound_detail.js';
const X=new THREE.Vector3(1,0,0),Y=new THREE.Vector3(0,1,0),Z=new THREE.Vector3(0,0,1);
const keys=['Hips','Spine','Spine1','Spine2','Head','MUpperLip','LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand',
 'LeftUpLeg','LeftLeg','LeftFoot','LeftToeBase','RightUpLeg','RightLeg','RightFoot','RightToeBase',
 ...['Left','Right'].flatMap(side=>['Thumb','Index','Middle','Ring','Pinky'].flatMap(f=>[1,2,3].map(i=>side+'Hand'+f+i)))];
export function roomRig(root){
 const r=root.userData.realistic;if(!r)return null;
 if(r.roomRig)return r.roomRig;
 const bones={};
 r.model.traverse(o=>{
  if(!o.isBone)return;
  const name=o.name.toLowerCase().replace(/[^a-z0-9]/g,'');
  for(const k of keys){const key=k.toLowerCase();if(name===key||name.endsWith('mixamorig'+key)||name.endsWith(key)&&!bones[k])bones[k]=o;}
 });
 return r.roomRig=bones;
}
function remember(root,node){
 const saved=root.userData.roomPoseSaved??=new Map();
 if(!saved.has(node))saved.set(node,{position:node.position.clone(),quaternion:node.quaternion.clone()});
}
export function resetRoomAvatarPose(root){
 clearHumanPose(root);
 const saved=root.userData.roomPoseSaved;if(!saved)return;
 for(const [node,value] of saved){node.position.copy(value.position);node.quaternion.copy(value.quaternion);}
 saved.clear();
}

// Keep this final layer separate from room/weapon IK. A gait worker can
// leave its previous sample on screen for several frames. Always remove
// *only* our offsets before capturing or blending the next sample.
const humanPoses=new WeakMap();
const parentQ=new THREE.Quaternion(),offsetQ=new THREE.Quaternion(),angles=new THREE.Euler();
export function clearHumanPose(root){
 const s=humanPoses.get(root);
 if(!s)return;
 while(s.count){
  const saved=s.bones[--s.count];
  saved.node.quaternion.copy(saved.base);
 }
}
function humanBend(root,s,node,x,y=0,z=0){
 if(!node)return;
 const saved=s.bones[s.count++]??={base:new THREE.Quaternion()};
 saved.node=node;saved.base.copy(node.quaternion);
 // Imported rigs have different local axes. Apply the rotation in avatar
 // space, without updating matrices on the whole skeleton for each joint.
 parentQ.identity();
 for(let p=node.parent;p&&p!==root;p=p.parent)parentQ.premultiply(p.quaternion);
 offsetQ.setFromEuler(angles.set(x,y,z,'YXZ')).multiply(parentQ);
 node.quaternion.premultiply(offsetQ.premultiply(parentQ.invert())).normalize();
}
export function applyHumanPose(root,dt,moving,slot,player=null){
 let s=humanPoses.get(root);
 if(!s){
  const seed=Math.abs(slot||0)*.61803398875%1;
  s={seed,time:seed*11,count:0,bones:[],pace:0,look:0,rain:0,chill:0,wind:0};
  humanPoses.set(root,s);
 }else if(s.count)clearHumanPose(root);
 const u=root.userData,rig=roomRig(root),weather=u.outdoorWeather;
 const elapsed=Math.max(0,Math.min(.25,dt)),ease=1-Math.exp(-elapsed*4);
 const t=s.time+=elapsed;
 s.pace+=((moving?1:0)-s.pace)*ease;
 s.rain+=((weather?.rain||0)-s.rain)*ease;
 const cold=Math.min(1,Math.max(0,(6-(weather?.temperature??18))/10));
 s.chill+=(Math.max(cold,weather?.snow||0)-s.chill)*ease;
 s.wind+=((weather?.wind||0)-s.wind)*ease;
 // Brief glances, each actor on its own rhythm. Never turn around or
 // change the character's authoritative heading to follow the camera.
 const phase=t%(5.1+s.seed*2.7),glance=Math.max(0,Math.min(1,phase*3,(1.8-phase)*3));
 let look=.16*Math.sin(.82*t)*(1-.55*s.pace);
 if(slot<0&&player){
  const dx=player.x-root.position.x,dz=player.z-root.position.z,d2=dx*dx+dz*dz;
  if(d2>.36&&d2<20&&Math.abs(player.y-root.position.y)<1.4){
   const angle=Math.atan2(-dx,-dz)-root.rotation.y;
   const yaw=Math.atan2(Math.sin(angle),Math.cos(angle));
   if(Math.abs(yaw)<1.25)look=Math.max(-.57,Math.min(.57,yaw));
  }
 }
 s.look+=(glance*look-s.look)*(1-Math.exp(-elapsed*7));
 const breath=Math.sin(t*(1.4+s.seed*.55))*(1-.45*s.pace);
 const sway=Math.sin(.94*t)*(1-.72*s.pace);
 const hunch=.105*s.rain+.073*s.chill+.035*s.wind;
 // Spine also parents the thighs on Rocketbox. Bending above that joint
 // preserves stride, foot placement and the root used for collisions.
 humanBend(root,s,rig?.Spine1||rig?.Spine2,.012*breath-hunch,.18*s.look,.017*sway);
 humanBend(root,s,rig?.Head||u.head,-.56*hunch-.022*breath+.023*Math.sin(1.7*t),.82*s.look+.024*sway,.026*Math.sin(.67*t));
 const flex=.15*s.rain+.27*s.chill+.02*breath;
 humanBend(root,s,rig?.LeftForeArm||u.elbows?.[0],flex);
 humanBend(root,s,rig?.RightForeArm||u.elbows?.[1],flex*.87);
}
function point(root,node){return root.worldToLocal(node.getWorldPosition(new THREE.Vector3()));}
function aimBone(root,bone,child,dir,weight=1){
 if(!bone||!child||!bone.parent)return;
 const a=bone.getWorldPosition(new THREE.Vector3()),b=child.getWorldPosition(new THREE.Vector3());
 const from=b.sub(a);if(from.lengthSq()<1e-10)return;
 const target=new THREE.Vector3(...dir).normalize().applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()));
 const delta=new THREE.Quaternion().setFromUnitVectors(from.normalize(),target);
 const world=delta.multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
 const parent=bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
 remember(root,bone);bone.quaternion.slerp(parent.multiply(world),weight).normalize();bone.updateWorldMatrix(true,true);
}
function bend(root,rig,side,upper,lower,end,d1,d2){
 aimBone(root,rig[side+upper],rig[side+lower],d1);
 aimBone(root,rig[side+lower],rig[side+end],d2);
}
// Reversible two-joint solve shared by hands and planted rescue-crew feet.
function limbTo(root,upper,lower,tip,goal,pole){
 if(!upper||!lower||!tip)return;
 const shoulder=point(root,upper),elbow=point(root,lower),wrist=point(root,tip);
 const a=shoulder.distanceTo(elbow),b=elbow.distanceTo(wrist);
 if(a<.03||b<.03)return;
 const delta=new THREE.Vector3(...goal).sub(shoulder),distance=delta.length();
 if(distance<.01)return;
 const axis=delta.normalize(),reach=Math.max(Math.abs(a-b)+.006,Math.min(a+b-.006,distance));
 const along=(a*a+reach*reach-b*b)/(2*reach),bend=Math.sqrt(Math.max(0,a*a-along*along));
 const normal=pole.clone();normal.addScaledVector(axis,-normal.dot(axis));
 if(normal.lengthSq()<1e-8)normal.set(1,0,0).addScaledVector(axis,-axis.x);
 normal.normalize();
 const joint=shoulder.clone().addScaledVector(axis,along).addScaledVector(normal,bend);
 const target=shoulder.clone().addScaledVector(axis,reach);
 aimBone(root,upper,lower,joint.clone().sub(shoulder).toArray());
 aimBone(root,lower,tip,target.sub(point(root,lower)).toArray());
}
function rigSide(root,rig,side,joint='Arm'){
 const other=side==='Left'?'Right':'Left',a=rig?.[side+joint],b=rig?.[other+joint];
 return a&&b?(Math.sign(point(root,a).x-point(root,b).x)||(side==='Left'?-1:1)):(side==='Left'?-1:1);
}
function armToWheel(root,rig,side,goal){
 // Keep the elbow outside the torso even with a rotated imported armature.
 const sign=rigSide(root,rig,side);
 limbTo(root,rig[side+'Arm'],rig[side+'ForeArm'],rig[side+'Hand'],goal,new THREE.Vector3(sign*.45,-1,.12));
}
// The same two-bone contact solve works on the lightweight distance rig.
function cosmeticArmTo(root,side,goal){
 const u=root.userData,rig=roomRig(root);
 if(rig?.[side+'Hand']){armToWheel(root,rig,side,goal.toArray());return point(root,rig[side+'Hand']);}
 const index=side==='Left'?0:1,upper=u.arms?.[index],lower=u.elbows?.[index];
 if(!upper||!lower)return null;
 const shoulder=point(root,upper),elbow=point(root,lower),wrist=root.worldToLocal(lower.localToWorld(new THREE.Vector3(0,-.32,0)));
 const a=shoulder.distanceTo(elbow),b=elbow.distanceTo(wrist),delta=goal.clone().sub(shoulder),length=delta.length();
 if(length<.001||a<.01||b<.01)return wrist;
 const axis=delta.normalize(),reach=Math.max(Math.abs(a-b)+.006,Math.min(a+b-.006,length)),along=(a*a+reach*reach-b*b)/(2*reach);
 const normal=new THREE.Vector3(Math.sign(shoulder.x)*.45,-1,.12);normal.addScaledVector(axis,-normal.dot(axis)).normalize();
 const joint=shoulder.clone().addScaledVector(axis,along).addScaledVector(normal,Math.sqrt(Math.max(0,a*a-along*along)));
 aimBone(root,upper,lower,joint.sub(shoulder).toArray());
 const target=shoulder.clone().addScaledVector(axis,reach),p=point(root,lower),from=lower.localToWorld(new THREE.Vector3(0,-.32,0)).sub(lower.getWorldPosition(new THREE.Vector3())).normalize();
 const to=target.sub(p).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).normalize();
 const q=new THREE.Quaternion().setFromUnitVectors(from,to).multiply(lower.getWorldQuaternion(new THREE.Quaternion()));
 remember(root,lower);lower.quaternion.copy(lower.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)).normalize();lower.updateWorldMatrix(true,true);
 return root.worldToLocal(lower.localToWorld(new THREE.Vector3(0,-.32,0)));
}
// The imported hand may have a palm joint beyond the wrist. Fit the
// visual contact there, and articulate the authored finger chains rather
// than leaving a straight, floating open hand. No finger/arm mesh is added.
function palmLength(root,rig,side){
 const wrist=rig?.[side+'Hand'],middle=rig?.[side+'HandMiddle1'];
 return wrist&&middle?Math.min(.075,point(root,wrist).distanceTo(point(root,middle))*.65):0;
}
function alignKnuckles(root,rig,side,forward,normal){
 const index=rig[side+'HandIndex1'],pinky=rig[side+'HandPinky1'];
 if(!index||!pinky)return;
 const width=point(root,pinky).sub(point(root,index));
 width.addScaledVector(forward,-width.dot(forward)).normalize();
 const target=normal.clone().cross(forward).multiplyScalar(rigSide(root,rig,side)).normalize();
 const roll=Math.atan2(width.clone().cross(target).dot(forward),width.dot(target));
 avatarBoneOffset(root,rig[side+'Hand'],forward,roll);
 return target;
}
function posePropPalm(root,rig,side,contact,forward,normal,clench=0){
 const palm=palmLength(root,rig,side),goal=contact.clone().addScaledVector(forward,-palm);
 const wrist=cosmeticArmTo(root,side,goal);
 if(!wrist)return null;
 const hand=rig?.[side+'Hand'],middle=rig?.[side+'HandMiddle1'];
 if(hand&&middle){
  aimBone(root,hand,middle,forward.toArray());
  const index=rig[side+'HandIndex1'],pinky=rig[side+'HandPinky1'];
  if(clench&&index&&pinky){
   // Roll the knuckles from a vertical guard to a horizontal fist.
   const target=alignKnuckles(root,rig,side,forward,normal);
   const thumb=rig[side+'HandThumb1'],tip=rig[side+'HandThumb3'];
   if(thumb&&tip){
    const goal=point(root,index).addScaledVector(normal,.042).addScaledVector(target,.01);
    aimBone(root,thumb,tip,goal.sub(point(root,thumb)).toArray(),.72);
   }
  }
  for(const finger of ['Index','Middle','Ring','Pinky']){
   const a=rig[side+'Hand'+finger+1],b=rig[side+'Hand'+finger+2],c=rig[side+'Hand'+finger+3];
   if(!a||!b)continue;
   const bend=clench?normal.clone().addScaledVector(forward,.14):
    point(root,b).sub(point(root,a)).normalize().multiplyScalar(.65).addScaledVector(normal,.75);
   aimBone(root,a,b,bend.toArray());
   if(c)aimBone(root,b,c,forward.clone().multiplyScalar(clench?-.94:-.25).addScaledVector(normal,clench?.23:.9).toArray());
  }
  return point(root,hand).lerp(point(root,middle),.65);
 }
 return wrist;
}
// Match the two real handles to measured shoulder sides. The bearers face
// opposite directions and imported rigs need not share bone-name handedness.
// Lower the hips only when the measured arm reach requires it; preserve the
// animated foot positions/sole orientations while bending the original knees.
function fitStretcherReach(root,rig,goals){
 const u=root.userData,r=u.realistic,body=r?.pivot||u.body;
 if(!body)return;
 let drop=0;
 for(const [i,side] of ['Left','Right'].entries()){
  const upper=rig?.[side+'Arm']||u.arms?.[i],lower=rig?.[side+'ForeArm']||u.elbows?.[i];
  if(!upper||!lower)continue;
  const a=point(root,upper),b=point(root,lower),tip=rig?.[side+'Hand'];
  const c=tip?point(root,tip):root.worldToLocal(lower.localToWorld(new THREE.Vector3(0,-.32,0)));
  const reach=a.distanceTo(b)+b.distanceTo(c)-.025,goal=goals[i];
  const horizontal=(goal.x-a.x)**2+(goal.z-a.z)**2;
  if(horizontal<reach*reach)drop=Math.max(drop,a.y-goal.y-Math.sqrt(reach*reach-horizontal));
 }
 if(drop<=.001)return;
 lowerWithPlantedFeet(root,rig,drop);
}
function lowerWithPlantedFeet(root,rig,drop){
 const u=root.userData,r=u.realistic,body=r?.pivot||u.body;
 if(!body)return;
 let legs;
 if(r&&rig)legs=['Left','Right'].map(side=>({upper:rig[side+'UpLeg'],lower:rig[side+'Leg'],foot:rig[side+'Foot']}));
 else{
  if(!u.legs?.length||!u.knees?.length)return;
  u.stretcherFootAnchors??=u.knees.map(knee=>{const foot=new THREE.Object3D();foot.position.set(0,-.435,0);knee.add(foot);return foot;});
  legs=u.legs.map((upper,i)=>({upper,lower:u.knees[i],foot:u.stretcherFootAnchors[i]}));
 }
 if(legs.some(l=>!l.upper||!l.lower||!l.foot))return;
 for(const leg of legs){
  leg.goal=point(root,leg.foot);leg.rotation=leg.foot.getWorldQuaternion(new THREE.Quaternion());
  drop=Math.min(drop,Math.max(0,point(root,leg.upper).y-leg.goal.y-.30));
 }
 remember(root,body);body.position.y-=drop;body.updateWorldMatrix(true,true);
 for(const leg of legs){
  limbTo(root,leg.upper,leg.lower,leg.foot,leg.goal.toArray(),new THREE.Vector3(0,0,-1));
  remember(root,leg.foot);leg.foot.quaternion.copy(leg.foot.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(leg.rotation));
  leg.foot.updateWorldMatrix(true,true);
 }
}
// Blend into the existing fitted sitting pose. Only transient transforms
// are written and resetRoomAvatarPose restores the mixer on the next step.
export function applyCabinPose(root,pose){
 const {seated,reach,passenger}=pose;
 if(seated<=0&&!reach)return;
 if(seated>0){
  applyRoomAvatarPose(root,{kind:'sit',hip:.49,driving:!passenger,wheel:pose.wheel,footwell:pose.footwell});
  for(const [bone,base] of root.userData.roomPoseSaved||[]){
   bone.position.lerp(base.position,1-seated);
   bone.quaternion.slerp(base.quaternion,1-seated);
  }
 }
 const rig=roomRig(root);
 if(rig&&reach){
  const duck=(pose.doorGrip?Math.min(.65,pose.doorContact):reach)*(1-seated*.75);
  aimBone(root,rig.Spine1,rig.Spine2,[-pose.side*.4,1,-.60],duck);
  const contactSide=pose.doorGrip&&root.userData.realisticSource==='player-pack'?-pose.side:pose.side;
  const arm=rigSide(root,rig,'Left')===contactSide?'Left':'Right';
  if(root.userData.realisticSource==='player-pack'&&pose.doorGrip){
   // Track a point on the moving panel, not a fixed gesture in avatar space.
   // Release when the panel leaves arm reach during the transfer into the seat.
   const goal=root.worldToLocal(pose.doorGrip.clone()),shoulder=point(root,rig[arm+'Arm']);
   const elbow=point(root,rig[arm+'ForeArm']),wrist=point(root,rig[arm+'Hand']);
   const limit=shoulder.distanceTo(elbow)+elbow.distanceTo(wrist);
   const weight=pose.doorContact*(1-seated)*THREE.MathUtils.clamp((limit+.10-goal.distanceTo(shoulder))/.12,0,1);
   if(weight>.001){
    const joints=[rig[arm+'Arm'],rig[arm+'ForeArm'],rig[arm+'Hand'],...['Thumb','Index','Middle','Ring','Pinky'].flatMap(f=>[1,2,3].map(i=>rig[arm+'Hand'+f+i]))].filter(Boolean);
    const base=joints.map(b=>b.quaternion.clone());
    const forward=goal.clone().sub(wrist);if(forward.lengthSq()<.001)forward.set(0,0,-1);forward.normalize();
    posePropPalm(root,rig,arm,goal,forward,new THREE.Vector3(0,-1,0),.7);
    for(let i=0;i<joints.length;i++)joints[i].quaternion.slerp(base[i],1-weight);
   }
  }else{
   aimBone(root,rig[arm+'Arm'],rig[arm+'ForeArm'],[pose.side*.65,-.66,-.48],reach);
   aimBone(root,rig[arm+'ForeArm'],rig[arm+'Hand'],[pose.side*.10,.27,-1],reach);
  }
 }
}

// Two handed reach and pull, blended over the existing entry pose.
export function applyDriverPullPose(root,strength){
 if(!strength)return;
 const rig=roomRig(root);
 if(rig){
  aimBone(root,rig.Spine1,rig.Spine2,[0,1,-.38],strength);
  for(const name of ['Left','Right']){
   const side=rigSide(root,rig,name);
   aimBone(root,rig[name+'Arm'],rig[name+'ForeArm'],[side*.14,-.38,-1],strength);
   aimBone(root,rig[name+'ForeArm'],rig[name+'Hand'],[-side*.08,.05,-1],strength);
  }
 }else for(const node of root.userData.arms||[]){remember(root,node);node.rotation.x-=1.1*strength;}
}

// Positive time follows the physical jump. Negative time counts down the
// landing recovery. The root and therefore the hit capsule never move here.
export function applyJumpPose(root,time,weapon=null){
 if(!time||time<=-.24){root.userData.lastJumpTime=0;return;}
 const u=root.userData,rig=roomRig(root),r=u.realistic;
 if(time>0&&(u.lastJumpTime==null||u.lastJumpTime<=0||time<u.lastJumpTime)){
  // Carry the current leading stride into takeoff instead of swapping knees.
  const run=r?.actions?.run;
  u.jumpRightLead=!!run&&r.current===run&&((run.time/run.getClip().duration+.1)%1)<.5;
 }
 u.lastJumpTime=time;
 const smooth=x=>{x=Math.max(0,Math.min(x,1));return x*x*(3-2*x);};
 const air=time>0?smooth(time/.115)*(1-smooth((time-.66)/.18)):0;
 const tuck=air*Math.sin(Math.PI*Math.min(time/.84,1));
 const land=time<0?smooth((time+.24)/.08)*smooth(-time/.16):0;
 if(!air&&!land)return;
 if(land)lowerWithPlantedFeet(root,rig,.145*land);
 const lean=.12*air+.13*tuck+.30*land;
 // In the native rigs Spine is also the parent of both thighs.
 if(rig)aimBone(root,rig.Spine1,rig.Spine2,[0,1,-lean],air+land);
 else if(u.body&&air){remember(root,u.body);u.body.rotation.x-=lean*.45;}
 for(const [i,side] of ['Left','Right'].entries()){
  // Lead knee and opposite arm move forward. The trailing heel folds
  // toward the hips and the legs extend again before ground contact.
  const trailing=u.jumpRightLead?i===0:i===1;
  const thigh=trailing?-.22*air+.40*tuck:.42*air+.76*tuck;
  const shin=trailing?.47*air+.80*tuck:.20*air+.48*tuck;
  const arm=trailing?.50*air+.55*tuck+.44*land:-.38*air-.20*tuck+.44*land;
  const elbow=trailing?.88*air+.25*tuck+.35*land:.52*air+.35*land;
  if(rig){
   const sign=rigSide(root,rig,side);
   if(air){
    aimBone(root,rig[side+'UpLeg'],rig[side+'Leg'],[sign*.09,-Math.cos(thigh),-Math.sin(thigh)],air);
    aimBone(root,rig[side+'Leg'],rig[side+'Foot'],[0,-Math.cos(shin),Math.sin(shin)],air);
    aimBone(root,rig[side+'Foot'],rig[side+'ToeBase'],[0,-.3-.45*tuck,-1],air);
   }
   if(!weapon){
    aimBone(root,rig[side+'Arm'],rig[side+'ForeArm'],[sign*.28,-Math.cos(arm),-Math.sin(arm)],air+land);
    aimBone(root,rig[side+'ForeArm'],rig[side+'Hand'],[-sign*.12,-Math.cos(arm+elbow),-Math.sin(arm+elbow)],air+land);
   }
  }else{
   const turn=(joint,angle,w)=>{if(joint&&w){remember(root,joint);joint.rotation.x+=(angle-joint.rotation.x)*w;}};
   turn(u.legs?.[i],thigh,air);turn(u.knees?.[i],-shin-thigh,air);
   if(!weapon){turn(u.arms?.[i],arm,air+land);turn(u.elbows?.[i],elbow,air+land);}
  }
 }
}
export function applyStretcherCrewPose(root,handleA,handleB){
 const u=root.userData,rig=roomRig(root),goals=[root.worldToLocal(handleA.clone()),root.worldToLocal(handleB.clone())];
 const left=rig?.LeftArm||u.arms?.[0],right=rig?.RightArm||u.arms?.[1];
 if(!left||!right)return;
 const sign=Math.sign(point(root,left).x-point(root,right).x)||-1;
 if((goals[0].x-goals[1].x)*sign<0)goals.reverse();
 const forwards=[sign,-sign].map(side=>new THREE.Vector3(-side,-.25,0).normalize());
 const wrists=goals.map((goal,i)=>goal.clone().addScaledVector(forwards[i],-palmLength(root,rig,i?'Right':'Left')));
 fitStretcherReach(root,rig,wrists);
 for(const [i,side] of ['Left','Right'].entries())posePropPalm(root,rig,side,goals[i],forwards[i],new THREE.Vector3(0,-1,0));
 root.updateWorldMatrix(true,true);
}
const gripCache=new WeakMap();
export function avatarPropGrips(source,kind){
 let map=gripCache.get(source);if(!map){map=new Map();gripCache.set(source,map);}
 if(map.has(kind))return map.get(kind);
 if(source.userData?.grips){
  const {left,right}=source.userData.grips;
  const grips={right:new THREE.Vector3(...right),left:left?new THREE.Vector3(...left):null};
  map.set(kind,grips);return grips;
 }
 const prop=source.clone(true);prop.visible=true;prop.updateWorldMatrix(true,true);
 const bounds=new THREE.Box3().setFromObject(prop,true),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3()),verts=[];
 if(bounds.isEmpty()||!Number.isFinite(size.length())||size.length()<1e-5)return null;
 prop.traverse(o=>{if(!o.isMesh)return;const a=o.geometry?.attributes.position;if(!a)return;const step=Math.max(1,Math.floor(a.count/1600));for(let i=0;i<a.count;i+=step)verts.push(new THREE.Vector3().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld));});
 const contact=(along,span,under)=>{
  const z=bounds.min.z+size.z*along,band=verts.filter(v=>Math.abs(v.z-z)<=size.z*span);
  if(!band.length)return new THREE.Vector3(center.x,bounds.min.y,z);
  const ys=band.map(v=>v.y).sort((a,b)=>a-b),xs=band.map(v=>v.x).sort((a,b)=>a-b);
  return new THREE.Vector3(under?xs[Math.floor((xs.length-1)*.5)]:xs[Math.floor((xs.length-1)*.78)]+.009,ys[Math.floor((ys.length-1)*(under?.12:.22))]-(under?.012:0),z);
 };
 const grips={right:contact(isOneHandedWeapon(kind)?.76:.69,.12,false),left:isOneHandedWeapon(kind)?null:contact(.38,.11,true)};
 map.set(kind,grips);return grips;
}
function offsetTo(root,body,joint,target){
 if(!joint)return;
 remember(root,body);body.position.add(new THREE.Vector3(...target).sub(point(root,joint)));
 body.updateWorldMatrix(true,true);
}
function tiltForBed(root,body,head,bed){
 remember(root,body);
 body.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(X,Math.PI/2-(bed ? .105 : 0)));
 body.updateWorldMatrix(true,true);
 // The camera anchor is at the head end, not the standing feet.
 offsetTo(root,body,head,bed?[0,.805,-.045]:[0,.86,0]);
}
function tiltForLounger(root,body,head,hip){
 // Align the head and pelvis to the two cushions. Imported rigs differ
 // in torso length and their native idle clip shifts the pelvis.
 const rise=.084;
 let angle=Math.PI/2-.14;
 if(hip){
  const delta=point(root,head).sub(point(root,hip));
  angle=Math.acos(rise/Math.max(.4,Math.hypot(delta.y,delta.z)))-Math.atan2(delta.z,delta.y);
 }
 remember(root,body);
 body.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(X,angle));
 offsetTo(root,body,head,[0,.826,0]);
}
function fitBed(root,rig,lookYaw,lounger){
 // In village beds the pillow is raised above the duvet. Fold the knees
 // just enough for the heels to rest on the covers of a 1.93 m bed.
 if(rig){
  for(const side of ['Left','Right']){
   const sign=rigSide(root,rig,side,'UpLeg');
   if(lounger&&rig.Hips){
    // A longer deck allows one or both legs to extend. Anchor heels
    // independently and alternate the resting hand across sunbeds.
    const bent=sign===lounger-2;
    limbTo(root,rig[side+'UpLeg'],rig[side+'Leg'],rig[side+'Foot'],[sign*.137,.672,bent?-1.31:-1.55],Y);
    aimBone(root,rig[side+'Foot'],rig[side+'ToeBase'],[sign*(bent?.13:.36),1,-.38]);
    if(bent){
     const torsoLength=-point(root,rig.Hips).z;
     const handHeight=THREE.MathUtils.clamp(.87+(torsoLength-.59)*.62,.86,.93);
     limbTo(root,rig[side+'Arm'],rig[side+'ForeArm'],rig[side+'Hand'],[sign*.085,handHeight,-.56],new THREE.Vector3(sign,-1.2,-.38));
     const towardCentre=new THREE.Vector3(-sign,0,-.16).normalize();
     aimBone(root,rig[side+'Hand'],rig[side+'HandMiddle1'],towardCentre.toArray());
     alignKnuckles(root,rig,side,towardCentre,new THREE.Vector3(0,-1,0));
    }else{
     bend(root,rig,side,'Arm','ForeArm','Hand',[sign*.25,-.38,-1],[-sign*.10,-.04,-1]);
     aimBone(root,rig[side+'Hand'],rig[side+'HandMiddle1'],[-sign*.15,0,-1]);
    }
    continue;
   }
   limbTo(root,rig[side+'UpLeg'],rig[side+'Leg'],rig[side+'Foot'],[sign*.115,.688,-1.335],Y);
   aimBone(root,rig[side+'Foot'],rig[side+'ToeBase'],[sign*.13,1,-.28]);
   bend(root,rig,side,'Arm','ForeArm','Hand',[sign*.18,-.045,-1],[-sign*.08,.31,-1]);
  }
  avatarBoneOffset(root,rig.Head,Z,Math.max(-.55,Math.min(.55,lookYaw)));
 }else{
  const u=root.userData;
  for(let i=0;i<2;i++){
   const bent=lounger===1+i*2;
   const flex=lounger?(bent ? .84 : .40):.85+(u.height-.925)*2.12;
   for(const node of [u.legs[i],u.knees[i],u.arms[i],u.elbows[i]])remember(root,node);
   u.legs[i].rotation.x=flex;u.knees[i].rotation.x=.16-2*flex;
   u.arms[i].rotation.x=lounger?-.05:.03;u.elbows[i].rotation.x=lounger?.05:.34;
  }
 }
}
export function applyRoomAvatarPose(root,pose=null,weapon=null,lookYaw=0){
 const u=root.userData,r=u.realistic,rig=roomRig(root);
 // A tilt around the feet would lift the pelvis above a standing hip
 // halfway into a reclining transfer. Blend the actual hip instead.
 const joint=pose?.kind==='lie'&&pose.blend!=null?(r?rig?.Hips:u.legs?.[0]):null;
 const hipStart=joint?point(root,joint):null;
 if(pose?.kind==='sit'){
  const hip=Number.isFinite(pose.hip)?pose.hip:.69;
  const footwell=pose.footwell;
  const furniture=pose.type==='chair'||pose.type==='sofa'||pose.type==='toilet';
  if(r&&rig?.Hips){
   if(furniture||footwell)offsetTo(root,r.pivot,rig.Hips,[0,hip,0]);
   for(const side of ['Left','Right']){
    const sign=rigSide(root,rig,side);
    if(furniture){
     // Keep the seat height fixed and solve each shin to its own sole,
     // including the lower toilet rim and the deeper sofa cushions.
     limbTo(root,rig[side+'UpLeg'],rig[side+'Leg'],rig[side+'Foot'],
      [rigSide(root,rig,side,'UpLeg')*.125,.122,pose.type==='sofa'?-.413:-.36],new THREE.Vector3(0,0,-1));
    }else if(footwell){
     // Low sports seats need the shins pointing into the footwell.
     // Allow 8.4% of rig height from ankle to sole, including the heel.
     limbTo(root,rig[side+'UpLeg'],rig[side+'Leg'],rig[side+'Foot'],
      [rigSide(root,rig,side,'UpLeg')*.15,footwell.floor+.084*(r.height||1.77),-footwell.reach],Y);
    }else bend(root,rig,side,'UpLeg','Leg','Foot',[rigSide(root,rig,side,'UpLeg')*.08,-.26,-1],[0,-1,.1]);
    aimBone(root,rig[side+'Foot'],rig[side+'ToeBase'],[0,-.10,-1]);
    if(pose.driving)bend(root,rig,side,'Arm','ForeArm','Hand',[sign*.16,-.56,-.84],[sign*.10,.27,-1]);
    else if(furniture){
     // Rest palms on the thighs. The knee sits closer to hip height on the toilet.
     const hand=rig[side+'Hand'],rest=hip+(pose.type==='toilet'?.085:.05);
     limbTo(root,rig[side+'Arm'],rig[side+'ForeArm'],hand,[sign*.136,rest,-.212],new THREE.Vector3(sign*.32,0,1));
     aimBone(root,hand,rig[side+'HandMiddle1'],[-sign*.35,-.3,-1]);
     avatarBoneOffset(root,hand,Z,sign*1.04);
    }else bend(root,rig,side,'Arm','ForeArm','Hand',[sign*.18,-1,-.12],[0,-.38,-1]);
   }
   if(!furniture&&!footwell)offsetTo(root,r.pivot,rig.Hips,[0,hip,0]);
   if(pose.driving&&Array.isArray(pose.wheel?.center)){
    const {center,radius,angle=0}=pose.wheel;
    for(const side of ['Left','Right']){
     const sign=rigSide(root,rig,side),x=sign*radius*.90,y=radius*.27;
     const grip=[center[0]+x*Math.cos(angle)-y*Math.sin(angle),center[1]+x*Math.sin(angle)+y*Math.cos(angle),center[2]];
     if(u.realisticSource==='player-pack')posePropPalm(root,rig,side,new THREE.Vector3(...grip),
      new THREE.Vector3(-sign*.22,.28,-1).normalize(),new THREE.Vector3(0,0,1),.7);
     else armToWheel(root,rig,side,grip);
    }
   }
   if(rig.Head&&rig.Head.parent){
    const angle=Math.max(-.65,Math.min(.65,lookYaw));
    const q=new THREE.Quaternion().setFromAxisAngle(Y,angle).multiply(rig.Head.getWorldQuaternion(new THREE.Quaternion()));
    remember(root,rig.Head);rig.Head.quaternion.copy(rig.Head.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));
   }
  }else if(!r){
   remember(root,u.body);u.body.position.y=hip-.925*u.height;
   // The distance body scales in Y. Solve its .425 m thigh above the
   // vertical .435 m shin and .057 m sole using that scale.
   // The distance rig has a rigid shoe. At a 1 radian shin angle the
   // lowest point of its sole lies .32 m below the knee.
   const thigh=footwell?Math.acos(THREE.MathUtils.clamp(((hip-footwell.floor)/u.height-.32)/.425,-1,1)):
    furniture?Math.acos(THREE.MathUtils.clamp((hip/u.height-.492)/.425,-1,1)):1.30;
   for(let i=0;i<2;i++){
    for(const part of [u.legs[i],u.knees[i],u.arms[i],u.elbows[i]])remember(root,part);
    u.legs[i].rotation.x=thigh;u.knees[i].rotation.x=footwell?1-thigh:furniture?-thigh:-1.40;
    u.arms[i].rotation.x=pose.driving?.88:.22;u.elbows[i].rotation.x=pose.driving?.72:1.05;
   }
  }
 }else if(pose?.kind==='lie'){
  const bed=pose.type==='bed';
  const body=r?.pivot||u.body,head=r?rig?.Head:u.head;
  if(head){
   if(pose.lounger)tiltForLounger(root,body,head,rig?.Hips);
   else tiltForBed(root,body,head,bed);
   if(bed)fitBed(root,rig,lookYaw,pose.lounger);
  }
  if(r&&pose.sleeping)for(const m of r.morphMeshes||[])for(const key of ['eyeBlinkLeft','eyeBlinkRight']){
   const i=m.morphTargetDictionary[key];if(i!==undefined)m.morphTargetInfluences[i]=1;
  }
 }else if(weapon){
  // A relaxed cosmetic carry pose; the authored leg animation remains untouched.
  if(r&&rig){
   bend(root,rig,'Right','Arm','ForeArm','Hand',[.16,-1,-.22],[.04,-.38,-1]);
   if(!isOneHandedWeapon(weapon))bend(root,rig,'Left','Arm','ForeArm','Hand',[-.12,-1,-.18],[.30,-.38,-1]);
  }else if(!r){
   remember(root,u.arms[1]);remember(root,u.elbows[1]);u.arms[1].rotation.x=.18;u.elbows[1].rotation.x=.95;
   if(!isOneHandedWeapon(weapon)){remember(root,u.arms[0]);remember(root,u.elbows[0]);u.arms[0].rotation.x=.20;u.elbows[0].rotation.x=.95;}
  }
 }
 // During a short transfer blend against this frame's gait sample. The
 // source rig is restored before the next solve, including on a worker.
 if(pose?.blend!=null){
  if(joint)hipStart.lerp(point(root,joint),pose.blend);
  for(const [bone,base] of u.roomPoseSaved||[]){
   bone.position.lerp(base.position,1-pose.blend);
   bone.quaternion.slerp(base.quaternion,1-pose.blend);
  }
  if(joint)offsetTo(root,r?.pivot||u.body,joint,hipStart.toArray());
 }
 root.updateWorldMatrix(true,true);
}
// Local, reversible game-pose overlay. No new animation assets or blood effects.
// A healthy NPC runs the original locomotion path without any pose modifications.
export function villageReactionPose(age,zone,legs,phase,moving){
 const sides=Array.isArray(legs)?legs:[],left=sides.includes('left-leg'),right=sides.includes('right-leg');
 const hit=Number.isFinite(age)&&age>=0&&age<.55?Math.sin(Math.PI*age/.55):0;
 const legHit=zone==='left-leg'||zone==='right-leg',side=left&&!right?-1:right&&!left?1:0;
 const cycle=Math.sin(phase),weight=side===0?.5:.5+.5*side*cycle;
 const limp=(left||right)&&moving?1:0;
 return {flinch:hit,legHit,left,right,limp,roll:limp*side*(.055+.065*weight)+(zone==='left-leg'?-1:zone==='right-leg'?1:.65)*hit*.12,
  pitch:hit*(legHit?.17:.22)+limp*.045,dip:limp*(.018+.038*weight)+hit*.028,
  leftBend:left?limp*(.12+.16*(.5+.5*cycle)):0,rightBend:right?limp*(.12+.16*(.5-.5*cycle)):0};
}
function avatarBoneOffset(root,node,axis,angle){
 if(!node||!node.parent||Math.abs(angle)<1e-7)return;
 const worldAxis=axis.clone().applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()));
 const delta=new THREE.Quaternion().setFromAxisAngle(worldAxis,angle);
 const world=delta.multiply(node.getWorldQuaternion(new THREE.Quaternion()));
 remember(root,node);node.quaternion.copy(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world)).normalize();
 node.updateWorldMatrix(true,true);
}
// Use the avatar's own shoulder, hip and ankle transforms. Save each changed
// joint once, so a swing can be interrupted without contaminating the gait.
export function applyMeleePose(root,phase,right=true){
 if(!phase?.lift)return;
 const {lift,strike,kick}=phase,u=root.userData,rig=roomRig(root);
 const side=right?'Right':'Left',sign=rigSide(root,rig,side);
 const body=rig?.Spine1||rig?.Spine2||u.body;
 const h=u.height||1;
 avatarBoneOffset(root,body,X,kick?lift*.23:-strike*.14);
 avatarBoneOffset(root,body,Y,kick?-.22*lift:sign*(.43*strike-.1*lift));
 avatarBoneOffset(root,rig?.Head||u.head,Y,kick?.18*lift:-sign*(.31*strike-.08*lift));
 for(const [i,name] of ['Left','Right'].entries()){
  const upper=rig?.[name+'Arm']||u.arms?.[i];if(!upper)continue;
  const hand=rig?.[name+'Hand'],elbow=u.elbows?.[i];
  if(!hand&&!elbow)continue;
  const start=hand?point(root,hand):root.worldToLocal(elbow.localToWorld(new THREE.Vector3(0,-.32,0)));
  const direction=rigSide(root,rig,name),extend=(!kick&&name===side)?strike:0;
  const shoulder=point(root,upper);
  const goal=new THREE.Vector3(direction*(.18-.15*extend)*h,shoulder.y+(.01+.025*extend)*h,(-.23-.45*extend)*h);
  const forward=new THREE.Vector3(0,.82*(1-extend),-1).normalize();
  const roll=extend*1.38,normal=new THREE.Vector3(-direction*Math.cos(roll),-Math.sin(roll),0);
  normal.addScaledVector(forward,-normal.dot(forward)).normalize();
  start.addScaledVector(forward,palmLength(root,rig,name)).lerp(goal,lift);
  posePropPalm(root,rig,name,start,forward,normal,lift);
  if(lift<1&&hand){
   const saved=u.roomPoseSaved;
   // The transform-only NPC worker uses unnamed proxies.
   hand.traverse(joint=>{
    const base=saved.get(joint);
    if(base)joint.quaternion.slerp(base.quaternion,1-lift);
   });
  }
 }
 if(!kick)return;
 if(rig?.RightUpLeg&&rig.RightLeg&&rig.RightFoot){
  const hip=point(root,rig.RightUpLeg),foot=point(root,rig.RightFoot);
  const target=new THREE.Vector3(hip.x*.82,hip.y+(.07-.57*(1-strike))*h,hip.z-(.28+.58*strike)*h);
  foot.lerp(target,lift);
  limbTo(root,rig.RightUpLeg,rig.RightLeg,rig.RightFoot,foot.toArray(),new THREE.Vector3(.13,1,-1));
  aimBone(root,rig.RightFoot,rig.RightToeBase,[.04,.97,-.24],strike);
 }else{
  avatarBoneOffset(root,u.legs?.[1],X,1.44*lift+.23*strike);
  avatarBoneOffset(root,u.knees?.[1],X,-1.56*lift+1.40*strike);
 }
}
export function applyVillageDefeatPose(root,pose){
 const u=root.userData,r=u.realistic;
 if(r){
  const rig=roomRig(root);
  for(const name of ['Left','Right']){
   avatarBoneOffset(root,rig[name+'UpLeg'],X,-pose.kneel*.65);
   avatarBoneOffset(root,rig[name+'Leg'],X,pose.kneel);
   avatarBoneOffset(root,rig[name+'Arm'],X,-pose.reach);
   avatarBoneOffset(root,rig[name+'ForeArm'],X,-pose.reach*.5);
   if(pose.brace){
    const sign=name==='Left'?-1:1;
    avatarBoneOffset(root,rig[name+'Arm'],Z,sign*pose.brace*(sign===pose.side?1.38:.68));
    avatarBoneOffset(root,rig[name+'UpLeg'],Z,sign*pose.brace*.3);
   }
  }
  avatarBoneOffset(root,rig.Spine1||rig.Spine,X,pose.kneel*.22);
 }else{
  for(const node of u.legs||[]){remember(root,node);node.rotation.x-=pose.kneel*.65;}
  for(const node of u.knees||[]){remember(root,node);node.rotation.x+=pose.kneel;}
  for(const node of u.arms||[]){remember(root,node);node.rotation.x-=pose.reach;}
 }
}
export function applyVillageNpcReaction(root,{age=Infinity,zone=null,legs=[],moving=false,remotePlayer=false,wound=null,strength=0}={}){
 if(!root.userData.villageNpc&&!remotePlayer)return;
 if(!(age>=0&&age<.55)&&!legs.length)return;
 const u=root.userData,r=u.realistic,action=r?.actions?.walk;
 const phase=action?2*Math.PI*(action.time/(action.getClip().duration||1)):(u.phase||0);
 const pose=villageReactionPose(age,zone,legs,phase,moving);
 const body=r?.pivot||u.body;
 if(!body)return;
 // Respond along the recorded local hit vector. A quick impulse leads a
 // slower weight transfer, with a small counter-turn during recovery.
 let twist=0,stagger=0;
 if(pose.flinch&&zone==='fire'){
  // Alternate a high step with the gait and raise both forearms while
  // getting clear. Never kick the actor away from an escape route.
  const heat=pose.flinch,step=moving?Math.sin(phase):1;
  pose.roll*=step*.46;pose.pitch*=.46;pose.dip*=.28;
  pose.leftBend+=heat*.49*Math.max(0,-step);
  pose.rightBend+=heat*.49*Math.max(0,step);
  stagger=heat*1.1;
 }else if(pose.flinch&&Array.isArray(wound?.direction)){
  const [dx,,dz]=wound.direction;
  const intensity=wound.kind==='bruise'?(wound.weapon==='kick'?1.15:.76):1+Math.min(1,strength)*1.3;
  stagger=intensity*(1-Math.exp(-age*48))*Math.exp(-age*5.7)*(1-age/.55);
  const side=Math.sign(wound.point?.[0]||dx||1);
  twist=side*(stagger*.42-pose.flinch*.09);
  pose.roll=pose.roll*.43-dx*.29*stagger;
  pose.pitch=pose.pitch*.18+dz*.21*stagger;
  pose.dip+=stagger*(pose.legHit?.062:.026);
  if(strength>0&&wound.kind!=='bruise'){
   // After the initial torso response, bend the loaded knee and catch
   // the weight on the opposite leg before returning to the gait.
   const catchStep=Math.sin(Math.PI*Math.min(1,Math.max(0,(age-.045)/.44)))*(.17+.37*strength);
   pose.leftBend+=catchStep*(side<0?1:.52);
   pose.rightBend+=catchStep*(side>0?1:.52);
   pose.dip+=catchStep*.067;
  }
 }
 // Store the mixer-produced pose and undo the overlay before the next frame.
 remember(root,body);body.quaternion.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.pitch,0,pose.roll,'XYZ')));
 body.position.y-=pose.dip;body.updateWorldMatrix(true,true);
 if(r){
  const rig=roomRig(root);
  // Match the hit side to the rig's actual root-local side (some models rotate
  // their imported armature by 180 degrees).
  const leftName=rig.LeftUpLeg&&rig.RightUpLeg&&point(root,rig.LeftUpLeg).x>point(root,rig.RightUpLeg).x?'Right':'Left';
  const rightName=leftName==='Left'?'Right':'Left';
  for(const [name,bend] of [[leftName,pose.leftBend],[rightName,pose.rightBend]]){
   if(!bend)continue;
   avatarBoneOffset(root,rig[name+'UpLeg'],X,-bend*.5);
   avatarBoneOffset(root,rig[name+'Leg'],X,bend);
  }
  if(pose.flinch){
   avatarBoneOffset(root,rig.Spine1||rig.Spine,Y,twist);
   avatarBoneOffset(root,rig.Head,Y,zone==='head'?twist*1.14:-twist*.42);
   avatarBoneOffset(root,rig.LeftForeArm,X,stagger*.53);
   avatarBoneOffset(root,rig.RightForeArm,X,stagger*.62);
   avatarBoneOffset(root,rig.Spine2||rig.Spine1||rig.Spine,X,pose.flinch*(pose.legHit?.12:.20));
   avatarBoneOffset(root,rig.Head,X,-pose.flinch*.13);
   avatarBoneOffset(root,rig.LeftArm,X,-pose.flinch*.44);
   avatarBoneOffset(root,rig.RightArm,X,-pose.flinch*.34);
  }
 }else{
  for(const [i,bend] of [[0,pose.leftBend],[1,pose.rightBend]]){
   if(!bend)continue;
   remember(root,u.legs[i]);remember(root,u.knees[i]);u.legs[i].rotation.x-=bend*.5;u.knees[i].rotation.x+=bend;
  }
  if(pose.flinch){remember(root,u.head);remember(root,u.arms[0]);remember(root,u.arms[1]);u.head.rotation.x-=pose.flinch*.13;u.arms[0].rotation.x-=pose.flinch*.44;u.arms[1].rotation.x-=pose.flinch*.34;}
 }
 root.updateWorldMatrix(true,true);
}
// Workwear is a small independent, locally generated cloth overlay. The
// existing Rocketbox shirt and trousers provide the rest of the uniform.
const staffApronShape=[[.72,.18,-.12],[.89,.19,-.13],[1.04,.175,-.145],[1.18,.135,-.15],[1.42,.105,-.15],[1.53,.065,-.09]];
function staffCloth(parent,rows,material){
 const pos=[],indices=[],columns=5;
 for(const [y,w,z,c] of rows)for(let i=0;i<columns;i++){
  const u=2*i/(columns-1)-1;pos.push(c+w*u,y,z+.008*u*u);
 }
 for(let j=0;j<rows.length-1;j++)for(let i=0;i<columns-1;i++){
  const a=j*columns+i,b=a+columns;indices.push(a,a+1,b,a+1,b+1,b);
 }
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));geo.setIndex(indices);geo.computeVertexNormals();
 const mesh=new THREE.Mesh(geo,material);mesh.userData.ownedGeometry=true;mesh.castShadow=true;mesh.receiveShadow=true;mesh.raycast=()=>{};parent.add(mesh);return mesh;
}
function staffApron(role,rows,scale){
 const group=new THREE.Group();group.name=role==='maintenance'?'Reparaturkolonne · Warnweste':'Village staff apron '+role;
 const cloth=new THREE.MeshStandardMaterial({color:role==='maintenance'?0xf18126:role==='market'?0x315c47:role==='beach'?0x0b7181:0x633e32,roughness:.96,side:THREE.DoubleSide});
 const pocket=cloth.clone();pocket.color.multiplyScalar(1.13);
 staffCloth(group,rows.slice(role==='maintenance'?1:0,5),cloth);
 for(const side of [-1,1]){
  const a=rows[4],b=rows[5];
  staffCloth(group,[[a[0],.018*scale,a[2]-.004,a[3]+side*a[1]*.82],[b[0],.017*scale,b[2]-.004,b[3]+side*b[1]*.80]],cloth);
 }
 if(role==='maintenance'){
  pocket.color.setHex(0xe4e9e2);pocket.roughness=.38;
  for(const [a,b,t] of [[rows[1],rows[2],.70],[rows[3],rows[4],.48]]){
   const y=a[0]+(b[0]-a[0])*t,w=a[1]+(b[1]-a[1])*t,z=a[2]+(b[2]-a[2])*t-.007*scale,c=a[3]+(b[3]-a[3])*t;
   staffCloth(group,[[y-.018*scale,w,z,c],[y+.018*scale,w,z,c]],pocket);
  }
 }else{
  const a=rows[1],b=rows[2],front=Math.min(a[2],b[2])-.012*scale;
  staffCloth(group,[[a[0],.09*scale,front,a[3]],[b[0]-.025*scale,.09*scale,front,b[3]]],pocket);
 }
 return group;
}
// A nearby staff actor can keep animating during its first garment fit.
// Share immutable geometry and bind data. Capture only the inputs read by
// Three's getVertexPosition for this exact pose, once per shared skeleton.
function staffPoseMesh(mesh,skeletons){
 const copy=Object.create(mesh);
 if(mesh.morphTargetInfluences)copy.morphTargetInfluences=mesh.morphTargetInfluences.slice();
 if(mesh.isSkinnedMesh){
  const rig=mesh.skeleton;
  if(!skeletons.has(rig))skeletons.set(rig,{
   bones:rig.bones.map(b=>({matrixWorld:b.matrixWorld.clone()})),boneInverses:rig.boneInverses
  });
  copy.skeleton=skeletons.get(rig);
  copy.bindMatrix=mesh.bindMatrix.clone();copy.bindMatrixInverse=mesh.bindMatrixInverse.clone();
 }
 return copy;
}
// Measure the same sampled vertices, in the same order, on the frozen pose.
// The first yield occurs after capturing transforms and before any skin scan.
function* fitStaffApron(root,r,role,defer){
 root.updateWorldMatrix(true,true);
 const scale=r.height/1.77,rig=roomRig(root),center=rig?.Hips?point(root,rig.Hips).x:0;
 const anchor=rig?.Spine||rig?.Hips||r.model;
 const toAnchor=anchor.matrixWorld.clone().invert().multiply(root.matrixWorld);
 const rows=staffApronShape.map(([y,w,z])=>[y*scale,w*scale,z*scale,center]);
 const depths=rows.map(()=>Infinity),inverse=root.matrixWorld.clone().invert(),v=new THREE.Vector3();
 const meshes=[],skeletons=new Map();
 for(const p of r.parts||[]){
  const m=p.mesh,attr=m.geometry?.attributes?.position;
  if(!m.visible||!attr||!m.getVertexPosition||!/^(Outfit_|Top_|Trousers|Skin_)/.test(p.label))continue;
  meshes.push({mesh:defer?staffPoseMesh(m,skeletons):m,transform:inverse.clone().multiply(m.matrixWorld),
   count:attr.count,stride:Math.max(1,Math.ceil(attr.count/14000))});
 }
 if(defer&&meshes.length)yield;
 let batch=0;
 for(const {mesh,transform,count,stride} of meshes){
  for(let i=0;i<count;i+=stride){
   mesh.getVertexPosition(i,v).applyMatrix4(transform);
   for(let j=0;j<rows.length;j++){
    const [y,w,,c]=rows[j];
    if(Math.abs(v.y-y)<.085*scale&&Math.abs(v.x-c)<w+.025*scale&&Number.isFinite(v.z))depths[j]=Math.min(depths[j],v.z);
   }
   if(defer&&++batch===128){batch=0;yield;}
  }
 }
 for(let j=0;j<rows.length;j++)if(Number.isFinite(depths[j]))rows[j][2]=depths[j]-.025*scale;
 // Equivalent to anchor.attach at the captured frame, even if the actor
 // has since walked, turned, changed morph weights or entered a vehicle.
 const group=staffApron(role,rows,scale);
 group.applyMatrix4(toAnchor);anchor.add(group);group.updateWorldMatrix(true,true);
 root.userData.staffApronRealistic=group;
}

// One shared slice per display frame, not one full scan per approaching NPC.
const staffFits=new WeakMap(),staffQueue=[];
function advanceStaffFit(root,r,fit){
 try{return fit.next().done;}
 catch(error){
  // Don't retry a broken optional garment every frame. A replacement rig
  // has a different identity and can start a fresh job.
  staffFits.set(root,{r});console.warn('Second Live staff garment:',error);
  return true;
 }
}
function runStaffFits(){
 const end=performance.now()+1.25;
 do{
  const job=staffQueue[0],{root,r,fit}=job,u=root.userData;
  const done=u.disposed||u.realistic!==r||staffFits.get(root)!==job||advanceStaffFit(root,r,fit);
  if(done){
   staffQueue.shift();
   if(staffFits.get(root)===job)staffFits.delete(root);
  }
 }while(staffQueue.length&&performance.now()<end);
 if(staffQueue.length)requestAnimationFrame(runStaffFits);
}
// Attach a navy vest, reflective piping and the identification patch
// directly to the existing uniform shirt. Its bind coordinates are stable
// through the seated, walking and fallen skeleton poses.
const uniformBadges={};
function fitServiceUniform(root,role){
 const fire=role==='firefighter';
 const u=root.userData,r=u.realistic;
 if(!r||r.look?.model?.customNpc)return null;
 if(u.serviceShirt)return u.serviceShirt;
 const top=r.parts?.find(part=>part.label==='Top_shirt'&&part.mesh.visible);
 if(!top)return null;
 const g=top.mesh.geometry;if(!g.boundingBox)g.computeBoundingBox();
 if(!uniformBadges[role]){
  const canvas=typeof document!=='undefined'&&document.createElement?.('canvas'),c=canvas?.getContext?.('2d');
  if(!c?.fillText)return null;
  canvas.width=256;canvas.height=64;
  c.fillStyle='#101e32';c.fillRect(0,0,256,64);
  c.fillStyle=fire?'#fcff60':'#f9fbff';c.font='900 57px sans-serif';c.textAlign='center';c.fillText(fire?'FEUERWEHR':'POLIZEI',128,53,242);
  uniformBadges[role]=new THREE.CanvasTexture(canvas);uniformBadges[role].colorSpace=THREE.SRGBColorSpace;
 }
 // The second shirt has a lower neckline and a separately modelled
 // inner hem. Cull its reverse faces to keep them below the outer cloth.
 const lined=r.look?.model?.file==='mia_smart.glb';
 const chest=g.boundingBox.max.y-(lined?.224:.174);
 for(const m of top.materials){
  if(lined)m.side=THREE.FrontSide;
  m.onBeforeCompile=shader=>{
   skipZeroNpcLight(shader);
   shader.uniforms.badgeMap={value:uniformBadges[role]};shader.uniforms.chestHeight={value:chest};
   shader.vertexShader='varying vec3 vest; uniform float chestHeight;\n'+shader.vertexShader
    .replace('#include <begin_vertex>','#include <begin_vertex>\nvest=position-vec3(0.,chestHeight,0.);');
   shader.fragmentShader=(fire?'#define FIRE_JACKET 1\n':'')+'varying vec3 vest; uniform sampler2D badgeMap;\n'+shader.fragmentShader
    .replace('#include <map_fragment>',`#include <map_fragment>
     #ifdef FIRE_JACKET
     diffuseColor.rgb=vec3(.015,.021,.034)+.16*diffuseColor.rgb;
     float stripe=min(abs(vest.y+.093),abs(vest.y+.25));
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.88,.97,.019),1.-smoothstep(.028,.031,stripe));
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.90,.92,.78),1.-smoothstep(.011,.013,stripe));
     #else
     float torso=(1.-smoothstep(.162,.183,abs(vest.x)))*step(-.295,vest.y)*step(vest.y,.081);
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.012,.024,.049)+diffuseColor.rgb*.24,torso);
     float band=1.-smoothstep(.007,.010,abs(vest.y+.052));
     diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.60,.71,.75),band*torso);
     #endif
     vec2 st=vec2(vest.x*sign(vest.z),vest.y)/vec2(.208,.052);
     vec3 badge=texture2D(badgeMap,st+.5).rgb;
     if(abs(st.x)<.5&&abs(st.y)<.5)diffuseColor.rgb=badge;`);
  };
  m.customProgramCacheKey=()=>role+'-uniform-v2';m.needsUpdate=true;
 }
 u.serviceShirt=top.mesh;return u.serviceShirt;
}
export function applyVillageStaffUniform(root,role){
 const u=root.userData;if(!u.villageNpc)return null;
 if(role==='police'||role==='firefighter')return fitServiceUniform(root,role);
 if(!['market','cafe','maintenance','beach'].includes(role))return null;
 if(!u.realistic&&!u.originalOnly&&!u.staffApronFallback){
  u.staffApronFallback=staffApron(role,staffApronShape.map(([y,w,z])=>[y,w,z,0]),1);
  u.body.add(u.staffApronFallback);
 }
 const r=u.realistic;if(!r)return u.staffApronFallback||null;
 if(!u.staffApronRealistic&&!u.disposed&&staffFits.get(root)?.r!==r){
  const fit=fitStaffApron(root,r,role,typeof requestAnimationFrame==='function');
  if(!advanceStaffFit(root,r,fit)){
   const job={root,r,fit};staffFits.set(root,job);staffQueue.push(job);
   if(staffQueue.length===1)requestAnimationFrame(runStaffFits);
  }
 }
 return u.staffApronRealistic;
}
const homeActivities=new Set(['sleeping','relaxing','watchingTV','eating','cooking']);
export function homeActivity(activity){return homeActivities.has(activity);}
function mealLift(phase){
 const t=phase%3.6;
 return THREE.MathUtils.smoothstep(t,.45,1.35)*(1-THREE.MathUtils.smoothstep(t,1.72,2.52));
}
function spoonAxis(cooking,lift,side){
 if(cooking)return new THREE.Vector3(.06,-1,-.73).normalize();
 const start=side>0?new THREE.Vector3(-.49,-.40,-.94):new THREE.Vector3(-.16,-.84,-.94);
 return start.lerp(new THREE.Vector3(-.49*side,.25,.78),lift).normalize();
}
// The native and worker rigs share the same wrist goal. The shoulder
// lengths bound the reach for shorter residents at a fixed-height table.
function homeGesture(root,activity,phase,seat){
 const u=root.userData,rig=roomRig(root),head=rig?.Head||u.head;
 const breath=Math.sin(phase*1.35);
 if(activity==='sleeping'){
  avatarBoneOffset(root,rig?.Spine1,X,breath*.009);
  avatarBoneOffset(root,head,Z,.14+.03*Math.sin(phase*.38));
  return;
 }
 if(activity==='watchingTV'||activity==='relaxing'){
  const watching=activity==='watchingTV';
  avatarBoneOffset(root,rig?.Spine1,X,(watching?0:.05)+.012*breath);
  avatarBoneOffset(root,head,Y,(watching?.044:.16)*Math.sin(phase*.72));
  avatarBoneOffset(root,head,X,(watching?-.065:-.11)+.017*breath);
  return;
 }
 const cooking=activity==='cooking',lift=cooking?0:mealLift(phase);
 avatarBoneOffset(root,rig?.Spine1,X,cooking?-.22:seat?-.16+.09*lift:-.51+.44*lift);
 avatarBoneOffset(root,head,X,-.32+.17*lift);
 if(!head)return;
 // At the stove the pan is on the right, the serving plate on
 // the left. At the table each diner uses the plate on their right.
 const side=cooking||seat?1:-1;
 const bowl=cooking?new THREE.Vector3(.255+.043*Math.cos(phase*4),1.074,-.615+.039*Math.sin(phase*4)):
  new THREE.Vector3(seat?.22:-.26,seat?.93:1.,seat?-.61:-.66).lerp(point(root,head).add(new THREE.Vector3(.012*side,-.015,-.123)),lift);
 bowl.y+=.078*Math.sin(Math.PI*lift);
 const grip=bowl.addScaledVector(spoonAxis(cooking,lift,side),-.15);
 posePropPalm(root,rig,side>0?'Right':'Left',grip,new THREE.Vector3(-.18*side,.15,-1).normalize(),new THREE.Vector3(-side,-.24,.14).normalize(),.75);
}
let spoonGeometry;
function makeSpoon(){
 if(!spoonGeometry){
  // Shape the handle and shallow bowl in one tiny, shared mesh.
  const geo=new THREE.SphereGeometry(1,12,24),p=geo.attributes.position;
  for(let i=0;i<p.count;i++){
   const t=(p.getY(i)+1)*.5,bowl=THREE.MathUtils.smoothstep(t,.68,.86);
   const x=p.getX(i),y=p.getZ(i);
   p.setXYZ(i,x*(.006+bowl*.044),-y*.003+.012*bowl*x*x,-.05+t*.232);
  }
  geo.computeVertexNormals();spoonGeometry=geo;
 }
 const m=new THREE.Mesh(spoonGeometry,new THREE.MeshStandardMaterial({color:0xe7eaf0,metalness:.45,roughness:.27}));
 m.name='Dining spoon';m.raycast=()=>{};return m;
}
// Mesh and face morphs belong to the visible actor, never the pose worker.
export function syncHomeDetails(root,activity,seat=null){
 const u=root.userData,r=u.realistic,sleep=activity==='sleeping',eating=activity==='eating',cooking=activity==='cooking';
 const phase=u.villageActivityPhase||0,lift=eating?mealLift(phase):0;
 if(r&&(sleep||eating||u.homeFace)){
  for(const m of r.morphMeshes||[]){
   const d=m.morphTargetDictionary;
   for(const k of ['eyeBlinkLeft','eyeBlinkRight','jawOpen'])if(d?.[k]!=null)
    m.morphTargetInfluences[d[k]]=k==='jawOpen'?lift*.29:Number(sleep);
  }
  u.homeFace=sleep||eating;
 }
 if(u.spoon)u.spoon.visible=false;
 if(!(eating||cooking)||u.originalOnly&&!r)return;
 const side=cooking||seat?1:-1,rig=roomRig(root),wrist=side>0?rig?.RightHand:rig?.LeftHand,elbow=u.elbows?.[side>0?1:0];
 if(!wrist&&!elbow)return;
 const hand=wrist?point(root,wrist):root.worldToLocal(elbow.localToWorld(new THREE.Vector3(0,-.32,0)));
 const knuckle=side>0?rig?.RightHandMiddle1:rig?.LeftHandMiddle1;
 if(wrist&&knuckle)hand.lerp(point(root,knuckle),.65);
 if(!u.spoon){u.spoon=makeSpoon();root.add(u.spoon);}
 u.spoon.visible=true;u.spoon.position.copy(hand);
 u.spoon.quaternion.setFromUnitVectors(Z,spoonAxis(cooking,lift,side));
}
// The same cup-space offsets drive the hand solver and the rendered prop.
// The bartender faces the opposite way and offers the straw to the guest.
const cupGrip=new THREE.Vector3(.097,-.009,.046);
const strawTip=new THREE.Vector3(-.152,.127,.137);
let coconutGeometry;
function makeCoconut(){
 if(!coconutGeometry){
  // One shared, vertex-coloured mesh: fibrous shell, pale cut edge, water,
  // a slice of lime and a bent paper straw. No textures or extra draws.
  const positions=[],colors=[],indices=[],color=new THREE.Color(),point=new THREE.Vector3();
  function lathe(origin,rotation,segments,rings){
   for(const [j,[radius,y,tint,grain=0]] of rings.entries()){
    const n=positions.length/3;
    for(let i=0;i<segments;i++){
     const t=i*Math.PI*2/segments,r=radius*(1+grain*.025*Math.cos(i*13.7));
     point.set(Math.cos(t)*r,y,Math.sin(t)*r).applyQuaternion(rotation).add(origin);
     positions.push(point.x,point.y,point.z);
     color.set(tint).multiplyScalar(1+grain*.27*Math.cos(i*8.2));
     colors.push(color.r,color.g,color.b);
     if(!j)continue;
     const a=n+i,b=n+(i+1)%segments;
     indices.push(a-segments,a,b-segments,b-segments,a,b);
    }
   }
  }
  lathe(new THREE.Vector3(),new THREE.Quaternion(),28,[
   [0,-.077,0x542617],[.036,-.076,0x622b14,1],[.068,-.052,0x803e1d,1],
   [.082,-.012,0x924d22,1],[.080,.025,0xab5e2a,1],[.066,.059,0xb57037,1],
   [.064,.062,0xffdb94],[.059,.063,0xfff4da],[.049,.063,0xfffcf0],
   [.047,.054,0xf2daac],[.046,.052,0x99decd],[0,.052,0xdaf6dc]
  ]);
  lathe(new THREE.Vector3(.024,.075,-.048),new THREE.Quaternion().setFromEuler(new THREE.Euler(1.37,.55,0)),16,[
   [0,-.005,0xe2ef77],[.026,-.005,0xbbd735,1],[.029,-.005,0xfff7ce],[.032,-.004,0x6da428],
   [.032,.004,0x528a1c],[.029,.005,0xfff7ce],[.026,.005,0xc0df46,1],[0,.005,0xf3f59d]
  ]);
  const bend=new THREE.Vector3(-.05,.118,.049);
  for(const [a,b] of [[new THREE.Vector3(0,.049,0),bend],[bend,strawTip]]){
   const axis=b.clone().sub(a),length=axis.length(),rings=[];
   for(let j=0;j<6;j++){
    const tint=j%2?0xffefe3:0xf34246;
    rings.push([.005,length*j/6-.001,tint],[.005,length*(j+1)/6,tint]);
   }
   rings.push([0,length,0x7d2827]);
   lathe(a,new THREE.Quaternion().setFromUnitVectors(Y,axis.normalize()),7,rings);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);geo.computeVertexNormals();coconutGeometry=geo;
 }
 const cup=new THREE.Mesh(coconutGeometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.72}));
 cup.name='Beach coconut';cup.raycast=()=>{};cup.castShadow=true;return cup;
}
// The main thread follows the actual sampled palm, including worker poses,
// interruptions and LOD changes. The worker never constructs render meshes.
export function syncBeachDrink(root,activity){
 const u=root.userData;
 if(u.beachDrink)u.beachDrink.visible=false;
 if(activity!=='serveDrink'&&activity!=='carryDrink'&&activity!=='sipDrink')return;
 const rig=roomRig(root),wrist=rig?.RightHand,elbow=u.elbows?.[1];
 if(!wrist&&!elbow)return;
 const palm=wrist?point(root,wrist):root.worldToLocal(elbow.localToWorld(new THREE.Vector3(0,-.32,0)));
 if(wrist&&rig.RightHandMiddle1)palm.lerp(point(root,rig.RightHandMiddle1),.65);
 if(!u.beachDrink){u.beachDrink=makeCoconut();root.add(u.beachDrink);}
 const cup=u.beachDrink;
 cup.visible=true;cup.position.copy(palm).sub(cupGrip);cup.rotation.y=activity==='serveDrink'?Math.PI:0;
}
function drinkGesture(root,activity,age,seat,moving){
 const u=root.userData,rig=roomRig(root),head=rig?.Head||u.head;
 const shoulder=rig?.RightArm||u.arms?.[1],hand=rig?.RightHand;
 if(!head||!shoulder)return;
 const smooth=THREE.MathUtils.smoothstep;
 if(activity==='orderDrink'){
  // Open the palm toward the bar and nod before reaching for the drink.
  const ask=smooth(age,0,.4)*(1-smooth(age,.96,1.47));
  avatarBoneOffset(root,head,X,-.16*ask*Math.sin(age*5));
  avatarBoneOffset(root,shoulder,X,.24*ask);
  avatarBoneOffset(root,rig?.RightForeArm||u.elbows?.[1],X,1.26*ask);
  avatarBoneOffset(root,hand,Z,-.91*ask);
  return;
 }
 const serving=activity==='serveDrink',taking=activity==='takeDrink';
 const reach=serving?smooth(age,0,.98):taking?smooth(age,.36,1.41):
  activity==='carryDrink'&&!moving&&!seat?1-smooth(age,.03,.64):0;
 const t=age%6,lying=seat?.kind==='lie'?seat.blend??1:0;
 const sip=activity==='sipDrink'?lying*smooth(t,.54,1.56)*(1-smooth(t,2.64,3.72)):0;
 // Sit up a little for each sip. Bend above the joint that parents the
 // thighs, keeping the pelvis and both feet planted on the deck.
 if(rig){
  const support=sip&&rig.LeftHand?point(root,rig.LeftHand):null;
  const lean=reach*(serving ? .73 : .66);
  avatarBoneOffset(root,rig.Spine1,X,-lean-.75*sip);
  avatarBoneOffset(root,rig.LeftArm,X,lean);
  if(support&&rig.LeftArm&&rig.LeftForeArm){
   const upper=rig.LeftArm.quaternion.clone(),lower=rig.LeftForeArm.quaternion.clone();
   limbTo(root,rig.LeftArm,rig.LeftForeArm,rig.LeftHand,support.toArray(),new THREE.Vector3(-.54,-1,.21));
   const relaxed=1-smooth(sip,0,.25);
   rig.LeftArm.quaternion.slerp(upper,relaxed);rig.LeftForeArm.quaternion.slerp(lower,relaxed);
  }
 }else if(u.body&&u.legs&&(sip||reach)){
  // The distance torso has no spine joint. Pivot about the pelvis and
  // counter-rotate the legs so both soles retain their original anchors.
  const hip=point(root,u.legs[0]),lean=.34*sip+.21*reach;
  avatarBoneOffset(root,u.body,X,-lean);
  offsetTo(root,u.body,u.legs[0],hip.toArray());
  for(const limb of [...u.legs,u.arms[0]])avatarBoneOffset(root,limb,X,lean);
 }
 avatarBoneOffset(root,head,X,.30*reach-.60*sip-.06*Math.sin(age*3));
 avatarBoneOffset(root,head,lying?Z:Y,-.09*sip+.043*Math.sin(age*1.35));
 const arm=point(root,shoulder);
 const cup=new THREE.Vector3(.212,arm.y-.285+.012*Math.sin(age*4),arm.z-.337);
 if(lying)cup.lerp(new THREE.Vector3(.187,.976,-.53),lying);
 if(reach){
  cup.lerp(new THREE.Vector3(0,serving?1.175:1.28,-.68),reach);
  cup.y+=.074*Math.sin(Math.PI*reach);
 }
 if(sip){
  // Authored Rocketbox upper lip in head-local space, or the centre of
  // the distance model's lower face. Follow the moving head, not a timer.
  const lips=rig?.MUpperLip?head.worldToLocal(rig.MUpperLip.getWorldPosition(new THREE.Vector3())).addScaledVector(X,-.01).addScaledVector(Y,-.005):
   rig?new THREE.Vector3(.04,.109,0):new THREE.Vector3(0,-.034,-.105);
  const mouth=root.worldToLocal(head.localToWorld(lips));
  cup.lerp(mouth.sub(strawTip),sip);cup.y+=.101*Math.sin(Math.PI*sip);
 }
 const forward=new THREE.Vector3(-.21,.09,-1).normalize();
 const goal=cup.add(cupGrip).addScaledVector(forward,-palmLength(root,rig,'Right'));
 if(taking&&age<.55){
  const wrist=hand?point(root,hand):root.worldToLocal(u.elbows[1].localToWorld(new THREE.Vector3(0,-.32,0)));
  goal.lerp(wrist,1-smooth(age,0,.55));
 }
 cosmeticArmTo(root,'Right',goal);
 if(!hand||!rig.RightHandMiddle1)return;
 // Keep the thumb above the shell and curl fingers around its curved rim.
 const inward=new THREE.Vector3(-1,0,.21).normalize();
 aimBone(root,hand,rig.RightHandMiddle1,forward.toArray());
 alignKnuckles(root,rig,'Right',forward,inward);
 aimBone(root,rig.RightHandThumb1,rig.RightHandThumb3,[-1,.58,.18]);
 for(const finger of ['Index','Middle','Ring','Pinky']){
  const name='RightHand'+finger;
  aimBone(root,rig[name+1],rig[name+2],[-.20,0,-1]);
  aimBone(root,rig[name+2],rig[name+3],[-.72,0,-1]);
 }
}
// A forearm pass has a short dip, a two-handed lift and a relaxed release.
// Age, not the sampled gait clock, locks the platform to the ball at 400 ms.
function volleyGesture(root,hit,age,phase){
 const u=root.userData,rig=roomRig(root),smooth=THREE.MathUtils.smoothstep;
 const rise=smooth(age,.15,.4);
 const dip=hit?smooth(age,0,.15)*(1-rise):0;
 const lift=hit?rise*(1-smooth(age,.4,.8)):0;
 const joined=hit?smooth(age,.04,.28)*(1-smooth(age,.48,.8)):0;
 const shift=Math.sin(phase*2.7)*(1-joined),bounce=Math.sin(phase*4.4)*(1-joined);
 const lean=.32+.32*dip+.56*lift;
 if(rig){
  avatarBoneOffset(root,rig.Spine1,X,-lean);
  avatarBoneOffset(root,rig.Spine2,Z,.055*shift);
 }else if(u.body&&u.legs){
  const hip=point(root,u.legs[0]),tilt=.42*lean;
  avatarBoneOffset(root,u.body,X,-tilt);offsetTo(root,u.body,u.legs[0],hip.toArray());
  for(const leg of u.legs)avatarBoneOffset(root,leg,X,tilt);
 }
 lowerWithPlantedFeet(root,rig,.075+.114*dip+.052*lift+.014*bounce);
 avatarBoneOffset(root,rig?.Head||u.head,X,(rig ? .43 : .27)-.23*dip-.24*lift+.04*bounce);
 avatarBoneOffset(root,rig?.Head||u.head,Y,.08*shift);
 // Two wrists flanking the centreline. The 108 mm radius ball sits on
 // top of the forearms, just behind the joined thumbs.
 for(const side of ['Left','Right']){
  const s=rigSide(root,rig,side);
  const x=s*(.174-.132*joined)+.027*shift;
  const wrist=new THREE.Vector3(x,.912-.136*dip+(rig ? .090 : .096)*lift+.022*bounce,-.328-.056*dip-.246*lift);
  cosmeticArmTo(root,side,wrist);
  if(!rig?.[side+'HandMiddle1'])continue;
  const forward=new THREE.Vector3(-s*(.52-.43*joined),-.12,-1).normalize();
  const inward=new THREE.Vector3(-s,.86-.76*joined,0).normalize();
  const hand=side+'Hand';
  aimBone(root,rig[hand],rig[hand+'Middle1'],forward.toArray());
  alignKnuckles(root,rig,side,forward,inward);
  if(!joined)continue;
  for(const finger of ['Index','Middle','Ring','Pinky']){
   const name=hand+finger;
   aimBone(root,rig[name+1],rig[name+2],[-s,0,-.1],joined);
   aimBone(root,rig[name+2],rig[name+3],[-s*.16,0,1],joined);
  }
  aimBone(root,rig[hand+'Thumb1'],rig[hand+'Thumb3'],[-s*.12,.03,-1],joined);
 }
}
// Subtle idle activity overlays while a village visitor is stopped near a
// fixture. No root translation or locomotion phase reset.
export function applyVillageActivity(root,activity,moving,dt,seat=null,gestureAge=0){
 const u=root.userData;if(!u.villageNpc)return;
 if(activity==='volleyReady'||activity==='volleyHit'){
  u.villageActivityWeight=0;
  u.villageActivityPhase=(u.villageActivityPhase||0)+Math.max(0,Math.min(.25,dt));
  volleyGesture(root,activity==='volleyHit',gestureAge,u.villageActivityPhase);
  root.updateWorldMatrix(true,true);return;
 }
 if(activity==='orderDrink'||activity==='serveDrink'||activity==='takeDrink'||activity==='carryDrink'||activity==='sipDrink'){
  u.villageActivityWeight=0;
  drinkGesture(root,activity,gestureAge,seat,moving);
  root.updateWorldMatrix(true,true);return;
 }
 if(!moving&&seat&&activity==='rest'){
  // The head is already reclined on a lounger. Turn it around the
  // cushion normal, without shifting the pelvis or unplanting the feet.
  const rig=roomRig(root),lying=seat.kind==='lie';
  u.villageActivityWeight=0;
  u.villageActivityPhase=(u.villageActivityPhase||0)+Math.max(0,Math.min(.25,dt));
  const t=u.villageActivityPhase+(seat.lounger||0)*2.1;
  avatarBoneOffset(root,rig?.Spine1,X,Math.sin(t*1.52)*.009);
  avatarBoneOffset(root,rig?.Head||u.head,lying?Z:Y,(lying?.10:.23)*Math.sin(t*.59));
  avatarBoneOffset(root,rig?.Head||u.head,X,Math.sin(t*1.25)*.017);
  return;
 }
 if(!moving&&homeActivity(activity)){
  u.villageActivityWeight=0;
  u.villageActivityPhase=(u.villageActivityPhase||0)+Math.max(0,Math.min(.25,dt));
  homeGesture(root,activity,u.villageActivityPhase,seat);
  root.updateWorldMatrix(true,true);return;
 }
 const staff=activity==='checkout'||activity==='barista';
 const work=activity==='repair';
 const active=!moving&&(['visit','browse','cafe','talk','wave','purchase'].includes(activity)||staff||work);
 const t=1-Math.exp(-Math.max(0,Math.min(.25,dt))*5);
 u.villageActivityWeight=(u.villageActivityWeight||0)+((active?1:0)-(u.villageActivityWeight||0))*t;
 const weight=u.villageActivityWeight;if(weight<.001)return;
 u.villageActivityPhase=(u.villageActivityPhase||0)+Math.max(0,Math.min(.25,dt));
 const phase=u.villageActivityPhase,pitch=(.08+.06*Math.sin(phase*1.65))*weight,yaw=Math.sin(phase*.9)*.18*weight;
 const rig=roomRig(root);
 if(active&&activity==='wave'){
  // One short greeting, with a soft lift and release even if the
  // animation worker skips samples or the actor has just come into view.
  const lift=THREE.MathUtils.smoothstep(gestureAge,0,.24)*(1-THREE.MathUtils.smoothstep(gestureAge,.64,.94));
  const swing=.32*Math.sin((gestureAge-.22)*17);
  if(rig){
   const side=rigSide(root,rig,'Right');
   aimBone(root,rig.RightArm,rig.RightForeArm,[side*.76,-.22,-.63],lift);
   aimBone(root,rig.RightForeArm,rig.RightHand,[side*swing,1,-.15],lift);
   aimBone(root,rig.RightHand,rig.RightHandMiddle1,[side*(swing+.06),1,-.05],lift);
  }else if(u.arms&&u.elbows){
   avatarBoneOffset(root,u.arms[1],X,1.28*lift);
   avatarBoneOffset(root,u.arms[1],Y,-.69*lift);
   avatarBoneOffset(root,u.elbows[1],X,1.85*lift);
   avatarBoneOffset(root,u.elbows[1],Z,swing*lift);
  }
  avatarBoneOffset(root,rig?.Head||u.head,X,-.09*lift);
  return;
 }
 if(rig){
  if(work){
   const hit=(.5+.5*Math.sin(phase*9.5))**2;
   bend(root,rig,'Right','Arm','ForeArm','Hand',[.12,-.34-hit*.25,-.9],[0,-.7+hit*.85,-1]);
   bend(root,rig,'Left','Arm','ForeArm','Hand',[-.18,-.55,-.84],[0,.24,-1]);
   avatarBoneOffset(root,rig.Spine2||rig.Spine1||rig.Spine,X,.12*weight);
  }
  avatarBoneOffset(root,rig.Head,X,pitch);
  avatarBoneOffset(root,rig.Head,Y,yaw);
  if(activity==='browse'||activity==='cafe'||activity==='purchase')avatarBoneOffset(root,rig.RightForeArm,X,-(.13+.07*Math.sin(phase*1.4))*weight);
  if(active&&(activity==='talk'||activity==='purchase')){
   const gesture=(.5+.5*Math.sin(phase*2.7))**2*weight;
   avatarBoneOffset(root,rig.RightArm,X,.24*gesture);
   avatarBoneOffset(root,rig.RightForeArm,X,.88*gesture);
   avatarBoneOffset(root,rig.LeftForeArm,X,.42*(weight-gesture));
   avatarBoneOffset(root,rig.Head,X,-.10*gesture);
  }
  if(staff){
   // Small hand movement towards the register; keep both feet at the station.
   const gesture=(.5+.5*Math.sin(phase*1.6))**3;
   for(const side of ['Left','Right']){
    avatarBoneOffset(root,rig[side+'Arm'],X,(.08+.14*gesture)*weight);
    avatarBoneOffset(root,rig[side+'ForeArm'],X,(.18+.24*gesture)*weight);
   }
  }
 }else if(u.head){
  remember(root,u.head);u.head.rotation.x+=pitch;u.head.rotation.y+=yaw;
  if(active&&(activity==='talk'||activity==='purchase')){
   const gesture=(.5+.5*Math.sin(phase*2.7))**2*weight;
   avatarBoneOffset(root,u.arms[1],X,.24*gesture);
   avatarBoneOffset(root,u.elbows[1],X,.88*gesture);
   avatarBoneOffset(root,u.elbows[0],X,.42*(weight-gesture));
   u.head.rotation.x-=.10*gesture;
  }
  if(work){const hit=.5+.5*Math.sin(phase*9.5);for(let i=0;i<2;i++){remember(root,u.arms[i]);remember(root,u.elbows[i]);u.arms[i].rotation.x+=(.55+.45*(i?hit:0))*weight;u.elbows[i].rotation.x+=(.6+.3*(i?hit:0))*weight;}}
  if(staff){
   const gesture=(.5+.5*Math.sin(phase*1.6))**3;
   for(let i=0;i<2;i++){remember(root,u.arms[i]);remember(root,u.elbows[i]);u.arms[i].rotation.x+=(.08+.14*gesture)*weight;u.elbows[i].rotation.x+=(.18+.24*gesture)*weight;}
  }
 }
 root.updateWorldMatrix(true,true);
}
// Borrow render meshes from existing game assets, never first-person arms or
// camera transforms. Shared geometry/materials belong to the original renderer.
export function clearRoomAvatarProps(root){
 clearAvatarWounds(root);
 const props=root?.userData.roomAvatarProps;if(!props)return;
 for(const e of props.values())e.holder.removeFromParent();props.clear();
}
export function avatarShotPose(event,weapon,now){
 if(!weapon||event?.weapon!==weapon)return null;
 const age=(now-event.at)/1000;
 if(!Number.isFinite(age)||age<0||age>=.36)return null;
 const aim=1-THREE.MathUtils.smoothstep(age,.12,.36);
 const kick=Math.exp(-age*24);
 return {aim,kick,pitch:Math.asin(THREE.MathUtils.clamp(event.vertical||0,-.7,.7))};
}
export function updateRoomAvatarProp(root,models,kind,precomputed=null,shot=null){
 const u=root.userData,props=u.roomAvatarProps??=new Map(),source=models?.[kind];
 for(const e of props.values())e.holder.visible=false;
 if(!source||source.userData.originalWeaponUnavailable)return null;
 const rig=roomRig(root);
 let hand=null;
 if(rig?.RightHand)hand=point(root,rig.RightHand);
 else if(!u.realistic&&u.body.visible&&u.elbows?.[1])hand=root.worldToLocal(u.elbows[1].localToWorld(new THREE.Vector3(0,-.32,0)));
 if(!hand)return null;
 let entry=props.get(kind);
 if(entry?.source!==source){
  entry?.holder.removeFromParent();
  const holder=new THREE.Group(),visual=source.clone(true);visual.visible=true;
  holder.name='Avatar cosmetic prop '+kind;holder.add(visual);
  visual.traverse(o=>{if(o.isMesh){o.raycast=()=>{};o.castShadow=true;o.receiveShadow=true;}});
  holder.updateMatrixWorld(true);
  const grips=avatarPropGrips(source,kind);if(!grips)return null;
  visual.position.sub(grips.right);root.add(holder);
  entry={source,holder,grips};props.set(kind,entry);
 }
 if(precomputed){
  const holder=entry.holder;
  holder.position.fromArray(precomputed.position);holder.quaternion.fromArray(precomputed.quaternion);
  holder.userData.supportError=precomputed.supportError;holder.visible=true;
  const fit=precomputed.fit;
  entry.gripFit=fit?{rig,relative:new THREE.Vector3(...fit.relative),reach:fit.reach,yaw:fit.yaw,pitch:fit.pitch}:null;
  holder.updateWorldMatrix(true,false);return holder;
 }
 return solveAvatarPropPose(root,entry,kind,hand,shot);
}
// The identical palm/finger and two-arm contact solver works on a transform-
// only rig. The caller owns visible meshes and their measured grip points.
export function solveAvatarPropPose(root,entry,kind,hand=null,shot=null){
 const u=root.userData,rig=roomRig(root);
 // Only the five imported player rigs require the new action layer.
 const firing=u.realisticSource==='player-pack'&&shot;
 if(firing)avatarBoneOffset(root,rig?.Spine1,X,-.055*shot.kick);
 hand??=rig?.RightHand?point(root,rig.RightHand):null;
 if(!hand)return null;
 // Align the main grip to the actual right wrist, then solve the
 // supporting hand to a measured point on the *same* original mesh.
 // Keep the gun in front of the chest and within both arm lengths.
 const right=rig?.RightArm?point(root,rig.RightArm):point(root,u.arms[1]);
 const left=rig?.LeftArm?point(root,rig.LeftArm):point(root,u.arms[0]);
 const h=u.height||1,sign=Math.sign(right.x-left.x)||1;
 const goal=new THREE.Vector3(right.x*.48,right.y-.23*h,-.23*h);
 if(isOneHandedWeapon(kind)){goal.x=right.x*.85;goal.y=right.y-.23*h;goal.z=-.42*h;}
 const forwardRight=new THREE.Vector3(0,-.8,-.6).normalize(),normalRight=new THREE.Vector3(-sign,0,0);
 const kick=firing?shot.kick:0,aim=firing?shot.aim:0;
 const shotPitch=firing?shot.pitch*aim+.13*kick:0;
 if(firing){
  goal.y+=h*(.13*aim+.018*kick);goal.z-=h*.055*aim;goal.z+=h*.035*kick;
  forwardRight.lerp(new THREE.Vector3(0,-.42,-.91).normalize(),aim).normalize();
  forwardRight.applyAxisAngle(X,shotPitch);
 }
 let wrist=posePropPalm(root,rig,'Right',goal,forwardRight,normalRight)||hand;
 const holder=entry.holder;holder.position.copy(wrist);holder.rotation.set(-.09+shotPitch,-sign*.12,0);
 if(entry.grips.left){
  const offset=entry.grips.left.clone().sub(entry.grips.right);
  // A small yaw adjustment reduces out-of-reach support contacts without
  // scaling the asset or stretching either arm.
  const leftLower=rig?.LeftForeArm||u.elbows[0],leftWrist=rig?.LeftHand?point(root,rig.LeftHand):root.worldToLocal(leftLower.localToWorld(new THREE.Vector3(0,-.32,0)));
  const maxReach=left.distanceTo(point(root,leftLower))+point(root,leftLower).distanceTo(leftWrist)-.015;
  // Cache the fit for the current skeleton and relative shoulder geometry.
  // Normal locomotion does not rerun the candidate search every frame.
  const relative=left.clone().sub(wrist),fit=entry.gripFit;
  if(!fit||fit.rig!==rig||fit.relative.distanceTo(relative)>.07||Math.abs(fit.reach-maxReach)>.025||Math.abs((fit.shotPitch||0)-shotPitch)>.12){
   let best=Infinity,bestYaw=holder.rotation.y,bestPitch=holder.rotation.x;
   for(const yaw of [-sign*.35,-sign*.20,-sign*.08,0,sign*.15,sign*.30])for(const pitch of [-.25,-.12,0,.14]){
    const contact=offset.clone().applyEuler(new THREE.Euler(pitch+shotPitch,yaw,0)).add(wrist),dist=left.distanceTo(contact);
    const score=Math.max(0,dist-maxReach)*15+Math.abs(yaw)*.12+Math.abs(pitch+.09)*.15;
    if(score<best){best=score;bestYaw=yaw;bestPitch=pitch;}
   }
   entry.gripFit={rig,relative,reach:maxReach,yaw:bestYaw,pitch:bestPitch,shotPitch};
  }
  holder.rotation.set(entry.gripFit.pitch+shotPitch,entry.gripFit.yaw,0);
  const rotatedOffset=offset.applyEuler(holder.rotation);
  // Fit the supporting wrist, not just the palm, within the actual two-bone
  // reach. Translate the main grip toward the supporting shoulder if needed;
  // the rendered model follows that palm without any scaling.
  const forwardLeft=new THREE.Vector3(sign*.45,.2,-.87).normalize().applyEuler(holder.rotation),normalLeft=new THREE.Vector3(0,1,0).applyEuler(holder.rotation);
  let target=rotatedOffset.clone().add(wrist);
  const reach=maxReach+.005,palm=palmLength(root,rig,'Left');
  for(let i=0;i<2;i++){
   const delta=target.clone().addScaledVector(forwardLeft,-palm).sub(left),distance=delta.length();
   if(distance<=reach)break;
   goal.addScaledVector(delta,-Math.min(.22,distance-reach+.012)/distance);
   wrist=posePropPalm(root,rig,'Right',goal,forwardRight,normalRight)||wrist;
   holder.position.copy(wrist);target=rotatedOffset.clone().add(wrist);
  }
  const actual=posePropPalm(root,rig,'Left',target,forwardLeft,normalLeft);
  holder.userData.supportError=actual?actual.distanceTo(target):null;
 }else holder.userData.supportError=null;
 holder.visible=true;holder.updateWorldMatrix(true,true);return holder;
}


// A small curved fallback follows the nearest joint while a rig streams in.
const woundGeometry=new THREE.PlaneGeometry(1,1,8,1);
for(let i=0;i<woundGeometry.attributes.position.count;i++){
 const a=woundGeometry.attributes.position;
 a.setZ(i,-(a.getX(i)**2)*.52);
}
function removeWound(mark){
 mark.removeFromParent();
 if(mark.userData.ownedGeometry)mark.geometry.dispose();
}
function tagWound(mark,w){
 mark.userData.wound=w;
 mark.name='Avatar impact stain '+w.id;mark.raycast=()=>{};mark.renderOrder=5;
}
export function clearAvatarWounds(root){
 const marks=root?.userData.avatarWounds;
 if(marks)for(const m of marks.values())removeWound(m);
 if(root?.userData){root.userData.avatarWounds=null;root.userData.avatarWoundRig=null;root.userData.wicking=null;}
}
function sameWound(mark,w){
 const old=mark?.userData.wound;
 return old&&(old===w||old.kind===w.kind&&old.zone===w.zone&&old.weapon===w.weapon&&
  old.point.every((v,i)=>v===w.point?.[i])&&old.direction.every((v,i)=>v===w.direction?.[i]));
}
// The latest wet fabric patch spreads along the weave in the first
// half-second. Only its own small UV buffer changes, never the garment.
function wickFabric(u,age){
 const {uv,base}=u.wicking;
 const remaining=Math.max(0,1-age/.58)**2;
 if(!remaining){uv.array.set(base);u.wicking=null;}
 else for(let i=0;i<base.length;i+=2){
  uv.array[i]=.5+(base[i]-.5)*(1+.29*remaining);
  uv.array[i+1]=.5+(base[i+1]-.5)*(1+.68*remaining);
 }
 uv.needsUpdate=true;
}
export function syncAvatarWounds(root,wounds=[],age=Infinity){
 const u=root.userData;
 if(u.wicking)wickFabric(u,u.wicking.id===wounds?.at?.(-1)?.id?age:Infinity);
 if(!wounds?.length&&!u.avatarWounds?.size)return;
 const rig=roomRig(root);
 if(u.avatarWoundRig===rig&&Array.isArray(wounds)&&u.avatarWounds?.size===wounds.length&&
  wounds.every(w=>w&&sameWound(u.avatarWounds.get(w.id),w)))return;
 const valid=Array.isArray(wounds)?wounds.slice(-6).filter(w=>Number.isSafeInteger(w?.id)&&Array.isArray(w.point)&&w.point.length===3&&w.point.every(Number.isFinite)&&Array.isArray(w.direction)&&w.direction.length===3&&w.direction.every(Number.isFinite)):[];
 if(u.avatarWoundRig!==rig)clearAvatarWounds(root);
 const marks=u.avatarWounds??=new Map(),ids=new Set(valid.map(w=>w.id));
 for(const [id,m] of marks)if(!ids.has(id)){removeWound(m);marks.delete(id);}
 u.avatarWoundRig=rig;
 if(!valid.length)return;
 root.updateWorldMatrix(true,true);
 for(const w of valid){
  const previous=marks.get(w.id);
  if(sameWound(previous,w))continue;
  if(previous){removeWound(previous);marks.delete(w.id);}
  const left=w.zone==='left-leg',leg=left||w.zone==='right-leg';
  // The host uses root-local game coordinates; choose the leg whose
  // actual authored joint is closest to the reported hit.
  let parent;
  if(rig){
   if(w.zone==='head')parent=rig.Head;
   else if(leg){const joints=[rig.LeftUpLeg,rig.RightUpLeg,rig.LeftLeg,rig.RightLeg].filter(Boolean);joints.sort((a,b)=>point(root,a).distanceToSquared(new THREE.Vector3(...w.point))-point(root,b).distanceToSquared(new THREE.Vector3(...w.point)));parent=joints[0];}
   else parent=rig.Spine1||rig.Spine||rig.Hips;
  }else parent=w.zone==='head'?u.head:leg?u.legs?.[left?0:1]:u.body;
  if(!parent)continue;
  const rayDirection=new THREE.Vector3(...w.direction).normalize();if(rayDirection.lengthSq()<.5)rayDirection.set(0,0,-1);
  const local=new THREE.Vector3(...w.point),normal=rayDirection.clone().negate();
  let worldPoint=null,worldNormal=null;
  const skinned=skinnedWound(root,w,rayDirection);
  if(skinned){
   tagWound(skinned,w);marks.set(w.id,skinned);
   if(w.kind==='shot'&&w.zone!=='head'&&w===valid.at(-1)&&age>=0&&age<.58){
    const uv=skinned.geometry.attributes.uv;
    u.wicking={uv,base:uv.array.slice(),id:w.id};wickFabric(u,age);
   }
   continue;
  }
  {
   const center=point(root,parent),h=u.height||1;
   if(w.zone==='head'){local.copy(center);local.y+=.035*h;}
   else if(leg){local.x=center.x;local.y=Math.max(.12,Math.min(.83,local.y));}
   else {local.x=Math.max(-.14,Math.min(.14,local.x));local.y=Math.max(.85*h,Math.min(1.48*h,local.y));}
   if(Math.abs(normal.y)>.8){normal.y=0;normal.z=1;}
   normal.normalize();local.z=center.z;local.addScaledVector(normal,(w.zone==='head'?.112:leg?.10:.135)*h);
   worldPoint=root.localToWorld(local);worldNormal=normal.transformDirection(root.matrixWorld);
  }
  const {kind,size,variant}=woundAppearance(w),mesh=new THREE.Mesh(woundGeometry,impactStainMaterial(kind,variant));tagWound(mesh,w);
  mesh.scale.setScalar(size);
  root.add(mesh);mesh.position.copy(root.worldToLocal(worldPoint.clone().addScaledVector(worldNormal,.007)));
  const localNormal=worldNormal.clone().applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()).invert());
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),localNormal.normalize());mesh.updateWorldMatrix(true,true);parent.attach(mesh);
  marks.set(w.id,mesh);
 }
}

// Builder tools share the same reversible hand and planted-foot IK as stretchers.
export {point, avatarBoneOffset, lowerWithPlantedFeet, posePropPalm};

// Work in avatar space for both imported rigs and the low-detail body.
// Lift the head to the waterline after tilting the torso. The animation never
// moves the collision root or rotates the player's camera/name tag.
export function applySwimPose(root,{phase,stroke,depth,turn=0}){
 const u=root.userData,rig=roomRig(root);
 const body=rig?u.realistic.pivot:u.body,head=rig?rig.Head:u.head;
 if(!head||!body)return;
 const pull=Math.sin(phase),reach=.5+.5*Math.cos(phase);
 const glide=stroke*(.87+.13*reach);
 const lean=.22+1.09*glide;
 const water=Math.max(1.16,Math.min(1.5,depth));
 const neck=water+(rig ? .105 : .205)+.042*pull;
 avatarBoneOffset(root,body,X,-lean);
 avatarBoneOffset(root,rig?.Spine1,X,glide*.21);
 avatarBoneOffset(root,head,X,lean-(rig?.Spine1 ? .44 : .21)*glide);
 offsetTo(root,body,head,[0,neck,-.16*glide]);
 for(const [i,side] of ['Left','Right'].entries()){
  const sign=rigSide(root,rig,side);
  // Sculling at rest, then reach, broad outsweep, catch and recovery.
  const span=THREE.MathUtils.lerp(.47+.15*pull,.11+.56*Math.max(0,pull)+.07*(1-reach),stroke);
  const ahead=THREE.MathUtils.lerp(.25+.16*Math.cos(phase),.15+.61*reach,stroke);
  const hand=new THREE.Vector3(sign*span,water-.072+.095*(reach+Math.max(0,pull)-.7),-ahead);
  cosmeticArmTo(root,side,hand);
  if(rig)aimBone(root,rig[side+'Hand'],rig[side+'HandMiddle1'],[sign*.24,-.2,-1]);
  // Fold the knees as the hands return, then drive the legs out and back.
  const fold=THREE.MathUtils.lerp(.5+sign*pull*.38,.5-.5*Math.cos(phase-.54),stroke);
  const thigh=rig?.[side+'UpLeg']||u.legs?.[i],shin=rig?.[side+'Leg']||u.knees?.[i];
  avatarBoneOffset(root,thigh,X,.19+.63*fold);
  avatarBoneOffset(root,thigh,Z,sign*(.09+.35*fold));
  avatarBoneOffset(root,shin,X,-.28-1.11*fold);
  avatarBoneOffset(root,rig?.[side+'Foot'],X,-.94+.95*fold);
 }
 if(turn){
  avatarBoneOffset(root,body,Y,turn);
  offsetTo(root,body,head,[-Math.sin(turn)*.16*glide,neck,-Math.cos(turn)*.16*glide]);
 }
}
