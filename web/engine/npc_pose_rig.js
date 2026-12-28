// Transform-only avatar rig. Geometry, skin palettes, textures and meshes
// remain in the renderer; the worker uses the same authored skeleton paths
// and exact reversible overlay/hand-contact functions as the main thread.
import * as THREE from 'three';
import {roomRig,resetRoomAvatarPose,applyRoomAvatarPose,applyMeleePose,applyVillageNpcReaction,applyVillageActivity,applyVillageDefeatPose,solveAvatarPropPose,applySwimPose} from './avatar_room_pose.js';

export function buildNpcPoseRig(root,plan){
 const r=root.userData.realistic,bones=roomRig(root);
 if(!r?.pivot||!bones?.Hips||!bones?.Head||!bones?.LeftArm||!bones?.RightArm||!bones?.LeftForeArm||!bones?.RightForeArm||!bones?.LeftHand||!bones?.RightHand)return null;
 const nodes=[root],indices=new Map([[root,0]]),parents=[-1];
 function add(node){
  if(indices.has(node))return indices.get(node);
  if(!node?.parent||!node.matrixAutoUpdate)throw Error('Unsupported rig transform');
  const parent=add(node.parent),i=nodes.length;
  if(i>=256)throw Error('NPC rig exceeds proxy budget');
  nodes.push(node);indices.set(node,i);parents.push(parent);return i;
 }
 try{
  const pivot=add(r.pivot),rig={};
  for(const name of Object.keys(bones).sort())if(bones[name])rig[name]=add(bones[name]);
  const channels=plan.channels.map(c=>add(c.node));
  const description={parents,pivot,rig,channels};
  return {nodes,description,signature:JSON.stringify(description)};
 }catch{return null;}
}

export function captureNpcPoseRig(root,rig,overlay){
 const saved=root.userData.roomPoseSaved;
 const transforms=new Float64Array(rig.nodes.length*10);
 for(let i=0;i<rig.nodes.length;i++){
  const n=rig.nodes[i],old=saved?.get(n),offset=i*10;
  (old?.position||n.position).toArray(transforms,offset);
  (old?.quaternion||n.quaternion).toArray(transforms,offset+3);
  n.scale.toArray(transforms,offset+7);
 }
 // Preserve the actual ancestor frame, including a scaled/rotated parent.
 root.parent?.updateWorldMatrix(true,false);
 return {transforms,parent:root.parent?.matrixWorld.toArray()||new THREE.Matrix4().toArray(),
  height:root.userData.height||1,activityWeight:root.userData.villageActivityWeight||0,
  activityPhase:root.userData.villageActivityPhase||0,overlay};
}

export function createNpcPoseProxy(description){
 const nodes=description.parents.map(()=>new THREE.Object3D()),root=nodes[0];
 const parent=new THREE.Object3D();parent.matrixAutoUpdate=false;parent.add(root);
 for(let i=1;i<nodes.length;i++)nodes[description.parents[i]].add(nodes[i]);
 const rig=Object.fromEntries(Object.entries(description.rig).map(([name,i])=>[name,nodes[i]]));
 const action={time:0,getClip:()=>({duration:action.duration||1})};
 root.userData={villageNpc:true,realistic:{pivot:nodes[description.pivot],roomRig:rig,actions:{walk:action},morphMeshes:[]}};
 return {root,parent,nodes,rig,action,description};
}

export function solveNpcPoseProxy(proxy,job,channels,pose,state,walkDuration){
 const {root,parent,nodes,rig,action,description}=proxy,source=job.transforms;
 resetRoomAvatarPose(root);
 parent.matrix.fromArray(job.parent);parent.matrixWorldNeedsUpdate=true;
 for(let i=0;i<nodes.length;i++){
  const offset=i*10,n=nodes[i];
  n.position.fromArray(source,offset);n.quaternion.fromArray(source,offset+3);n.scale.fromArray(source,offset+7);
 }
 let offset=0;
 for(let i=0;i<channels.length;i++){
  const c=channels[i];nodes[description.channels[i]][c.property].fromArray(pose,offset);offset+=c.size;
 }
 root.userData.height=job.height;
 root.userData.villageActivityWeight=job.activityWeight;
 root.userData.villageActivityPhase=job.activityPhase;
 action.time=state.walkTime;action.duration=walkDuration;
 root.updateWorldMatrix(true,true);
 const overlay=job.overlay;let prop=null;
 if(overlay.defeat)applyVillageDefeatPose(root,overlay.defeat);
 else if(overlay.swim)applySwimPose(root,overlay.swim);
 else{
  if(overlay.swing)applyMeleePose(root,overlay.swing,overlay.rightPunch);
  if(overlay.seat||overlay.weapon)applyRoomAvatarPose(root,overlay.seat,overlay.seat?null:overlay.weapon,overlay.lookYaw||0);
  applyVillageNpcReaction(root,overlay.reaction||{});
  if(overlay.doActivity)applyVillageActivity(root,overlay.activity,overlay.moving,overlay.dt,overlay.seat,overlay.gestureAge);
  if(overlay.weapon&&overlay.grips){
   const holder=new THREE.Object3D();root.add(holder);
   const fit=overlay.fit,entry={holder,grips:{right:new THREE.Vector3(...overlay.grips.right),left:overlay.grips.left?new THREE.Vector3(...overlay.grips.left):null},
    gripFit:fit?{rig,relative:new THREE.Vector3(...fit.relative),reach:fit.reach,yaw:fit.yaw,pitch:fit.pitch}:null};
   const solved=solveAvatarPropPose(root,entry,overlay.weapon);
   if(solved){
    const f=entry.gripFit;
    prop={position:holder.position.toArray(),quaternion:holder.quaternion.toArray(),supportError:holder.userData.supportError,
     fit:f?{relative:f.relative.toArray(),reach:f.reach,yaw:f.yaw,pitch:f.pitch}:null};
   }
   holder.removeFromParent();
  }
 }
 const saved=root.userData.roomPoseSaved,changed=[];
 // Return only nodes actually changed by the existing reversible solver.
 for(let i=0;i<nodes.length;i++)if(saved?.has(nodes[i]))changed.push(i);
 const values=new Float64Array(changed.length*7);
 for(let j=0;j<changed.length;j++){
  const n=nodes[changed[j]];n.position.toArray(values,j*7);n.quaternion.toArray(values,j*7+3);
 }
 return {changed,values,prop,activityWeight:root.userData.villageActivityWeight||0,activityPhase:root.userData.villageActivityPhase||0};
}

export function applyNpcPoseResult(root,rig,result){
 if(!result)return;
 const saved=root.userData.roomPoseSaved??=new Map();
 for(let j=0;j<result.changed.length;j++){
  const n=rig.nodes[result.changed[j]];if(!n)continue;
  if(!saved.has(n))saved.set(n,{position:n.position.clone(),quaternion:n.quaternion.clone()});
  n.position.fromArray(result.values,j*7);n.quaternion.fromArray(result.values,j*7+3);
 }
 root.userData.villageActivityWeight=result.activityWeight;
 root.userData.villageActivityPhase=result.activityPhase;
}
