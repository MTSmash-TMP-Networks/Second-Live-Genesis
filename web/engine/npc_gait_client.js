import * as THREE from 'three';
import {gaitClock,applyGaitClock} from './npc_gait_math.js';
import {avatarPropGrips,resetRoomAvatarPose,updateRoomAvatarProp} from './avatar_room_pose.js';
import {buildNpcPoseRig,captureNpcPoseRig,applyNpcPoseResult} from './npc_pose_rig.js';

// Inspect the original bind transforms before the mixer actions start.
// A transform-only clip can run on a tiny proxy rig in the worker: the
// complete skinned mesh, textures, materials and scene stay in WebGL.
export function buildNpcGaitPlan(model,idle,walk,run=null){
 try{
  const clips=run?[idle,walk,run]:[idle,walk];
  if(clips.some(c=>!c?.tracks?.length||c.blendMode!==THREE.NormalAnimationBlendMode))return null;
  const channels=[],byName=new Map();
  for(const clip of clips)for(const track of clip.tracks){
   const parsed=THREE.PropertyBinding.parseTrackName(track.name),property=parsed.propertyName;
   if(parsed.objectName!==undefined||parsed.propertyIndex!==undefined||!['position','quaternion','scale'].includes(property))return null;
   if(![THREE.InterpolateLinear,THREE.InterpolateDiscrete,THREE.InterpolateSmooth].includes(track.getInterpolation())||track.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline)return null;
   const node=THREE.PropertyBinding.findNode(model,parsed.nodeName),size=property==='quaternion'?4:3;
   if(!node?.[property]?.toArray||track.getValueSize()!==size)return null;
   if(!byName.has(track.name)){byName.set(track.name,channels.length);channels.push({node,property,size,base:node[property].toArray()});}
  }
  return {channels,byName,clips};
 }catch{return null;}
}
// Structured clone already copies the backing buffers into the worker. Don't
// expand every keyframe to a JS number array on the first visible pose, or
// transfer a buffer still used by the local mixer. A GLB view may cover just
// part of a larger buffer; copy only that range in that case.
function clipBuffer(view){
 return view.buffer instanceof ArrayBuffer&&view.byteLength===view.buffer.byteLength?view:view.slice();
}
function gaitTrack(track,plan){
 const index=plan.byName.get(track.name),name='n'+index+'.'+plan.channels[index].property;
 // Keep custom Three.js serializers intact. Native position, quaternion
 // and scale tracks all use the standard KeyframeTrack representation.
 if(track.constructor.toJSON!==THREE.KeyframeTrack.toJSON)return {...THREE.KeyframeTrack.toJSON(track),name};
 const packet={name,type:track.ValueTypeName,times:clipBuffer(track.times),values:clipBuffer(track.values)};
 const interpolation=track.getInterpolation();
 if(interpolation!==track.DefaultInterpolation)packet.interpolation=interpolation;
 return packet;
}
export function serializeNpcGaitPlan(plan,rig=null){
 const channels=plan.channels.map(({property,size,base})=>({property,size,base}));
 const clips=plan.clips.map(clip=>({uuid:clip.uuid,name:clip.name,duration:clip.duration,blendMode:clip.blendMode,
  tracks:clip.tracks.map(track=>gaitTrack(track,plan))}));
 return {channels,clips,poseRig:rig?.description||null};
}
export class NpcGaitClient{
 constructor(create=()=>new Worker('/engine/npc-gait-worker.bundle.js',{type:'module',name:'Second Live NPC animation'})){
  this.entries=new WeakMap();this.templates=new Map();this.queue=[];this.pending=null;this.sequence=0;this.ready=false;this.error=null;this.lastRegistration=-Infinity;this.started=performance.now();
  try{
   this.worker=create();
   this.worker.onmessage=({data})=>{
    if(data?.type==='ready'){this.ready=true;return;}
    if(data?.type==='error'){this.fail(data.message);return;}
    if(data?.type!=='samples'||data.id!==this.pending?.id)return;
    const pending=this.pending;this.pending=null;this.lastMs=data.ms;this.lastCount=data.samples.length;
    for(const result of data.samples){
     const job=pending.jobs[result.index],e=job?.entry;
     if(!e||e.epoch!==job.epoch)continue;
     e.pending=false;
     if(result.error){e.unsupported=true;this.poseErrors=(this.poseErrors||0)+1;this.lastPoseError=result.error;}
     else e.result=result;
    }
   };
   this.worker.onerror=()=>this.fail('NPC-Animationsworker nicht verfügbar');
   this.worker.onmessageerror=()=>this.fail('NPC-Animationsworker Antwort ungültig');
  }catch(e){this.fail(String(e?.message||e));}
 }
 fail(message){this.close();this.error=String(message||'NPC-Animationsworker Fehler');}
 close(){this.worker?.terminate();this.worker=null;this.ready=false;this.pending=null;this.queue=[];this.entries=new WeakMap();}
 begin(now){
  if(this.worker&&(!this.ready&&now-this.started>4000||this.pending&&now-this.pending.at>750))this.fail('NPC-Animationsworker Zeitüberschreitung');
  this.now=now;
 }
 invalidate(root){
  const r=root.userData.realistic,e=r&&this.entries.get(r);
  if(e){e.epoch++;e.pending=false;e.result=null;e.elapsed=0;e.stateKey=null;}
 }
 sample(root,dt,moving,overlay=null,models=null){
  const r=root.userData.realistic,plan=r?.gaitPlan;
  if(!this.ready||!plan||!this.worker)return false;
  const file=r.look?.model?.file;
  if(!file)return false;
  let rig=null;
  if(overlay){
   if(r.npcPoseRig===undefined)r.npcPoseRig=buildNpcPoseRig(root,plan);
   rig=r.npcPoseRig;
   if(!rig)return false;
  }
  const signature=file+(rig?'|'+rig.signature:'|gait');
  let key=this.templates.get(signature);
  if(!key){
   if(performance.now()-this.lastRegistration<500)return false;
   key='npc-'+(this.templates.size+1);
   try{this.worker.postMessage({type:'register',key,plan:serializeNpcGaitPlan(plan,rig)});}
   catch(e){this.fail(e?.message||e);return false;}
   this.templates.set(signature,key);this.lastRegistration=performance.now();
  }
  let e=this.entries.get(r);
  if(!e){e={epoch:0,pending:false,result:null,elapsed:0,applied:r.time,stateKey:null};this.entries.set(r,e);}
  if(e.unsupported)return false;
  // State edges (hit, weapon change, seat, fall, activity) show their exact
  // synchronous first pose immediately. Old worker replies cannot undo it.
  const source=overlay?.weapon?models?.[overlay.weapon]:null;
  const sprintSpeed=moving?root.userData.villageSprintSpeed||0:0;
  const stateKey=(overlay?overlay.key+'|'+(source?.uuid||''):'gait')+(sprintSpeed?'|run':'');
  if(e.stateKey!==stateKey){
   this.invalidate(root);e.stateKey=stateKey;e.applied=r.time;return false;
  }
  if(r.time!==e.applied){e.epoch++;e.pending=false;e.result=null;e.elapsed=0;e.applied=r.time;}
  if(e.result){
   const result=e.result;e.result=null;
   if(result.pose?.length===plan.channels.reduce((sum,c)=>sum+c.size,0)&&(!overlay||result.overlay)){
    resetRoomAvatarPose(root);
    let offset=0;
    for(const c of plan.channels){c.node[c.property].fromArray(result.pose,offset);offset+=c.size;}
    applyGaitClock(r,result.state);e.applied=r.time;
    if(overlay){
     applyNpcPoseResult(root,rig,result.overlay);
     if(overlay.weapon&&source&&result.overlay.prop)updateRoomAvatarProp(root,models,overlay.weapon,result.overlay.prop);
     else if(root.userData.roomAvatarProps?.size)updateRoomAvatarProp(root,null,null);
     this.complexApplied=(this.complexApplied||0)+Number(result.overlay.changed.length>0);
    }
   }else{e.unsupported=true;return false;}
  }
  // Until a fresh complete pose arrives keep the last rendered pose.
  // Never reset the visible rig to its unposed walk animation while waiting.
  e.elapsed=Math.min(.25,e.elapsed+Math.max(0,dt));
  if(!e.pending&&!this.pending&&this.queue.length<48){
   let poseJob=null;
   if(overlay){
    let grips=null,fit=null;
    if(source){
     const g=avatarPropGrips(source,overlay.weapon);
     if(!g)return false;
     grips={right:g.right.toArray(),left:g.left?.toArray()||null};
     const f=root.userData.roomAvatarProps?.get(overlay.weapon)?.gripFit;
     if(f)fit={relative:f.relative.toArray(),reach:f.reach,yaw:f.yaw,pitch:f.pitch};
    }
    const {key:_stateKey,...params}=overlay;
    poseJob=captureNpcPoseRig(root,rig,{...params,dt:e.elapsed,moving:!!moving,grips,fit});
   }
   e.pending=true;
   this.queue.push({entry:e,epoch:e.epoch,key,state:gaitClock(r),dt:e.elapsed,moving:!!moving,playback:root.userData.villagePlayback||1,sprintSpeed,poseJob});
   e.elapsed=0;
  }
  if(root.userData.nameTag)root.userData.nameTag.position.y=r.height+.17;
  return true;
 }
 flush(now){
  if(!this.worker||this.pending||!this.queue.length)return;
  const jobs=this.queue;this.queue=[];const id=++this.sequence;this.pending={id,jobs,at:now};
  try{
   const payload=jobs.map(({key,state,dt,moving,playback,sprintSpeed,poseJob},index)=>({index,key,state,dt,moving,playback,sprintSpeed,poseJob}));
   this.worker.postMessage({type:'sample',id,jobs:payload},payload.filter(j=>j.poseJob).map(j=>j.poseJob.transforms.buffer));
  }
  catch(e){this.fail(e?.message||e);}
 }
}
