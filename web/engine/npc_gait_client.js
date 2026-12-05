import * as THREE from 'three';
import {gaitClock,applyGaitClock} from './npc_gait_math.js';

// Inspect the original bind transforms before either mixer action starts.
// A transform-only clip can run on a tiny proxy rig in the worker: the
// complete skinned mesh, textures, materials and scene stay in WebGL.
export function buildNpcGaitPlan(model,idle,walk){
 try{
  if(!idle?.tracks?.length||!walk?.tracks?.length||idle.blendMode!==THREE.NormalAnimationBlendMode||walk.blendMode!==THREE.NormalAnimationBlendMode)return null;
  const channels=[],byName=new Map();
  for(const clip of [idle,walk])for(const track of clip.tracks){
   const parsed=THREE.PropertyBinding.parseTrackName(track.name),property=parsed.propertyName;
   if(parsed.objectName!==undefined||parsed.propertyIndex!==undefined||!['position','quaternion','scale'].includes(property))return null;
   if(![THREE.InterpolateLinear,THREE.InterpolateDiscrete,THREE.InterpolateSmooth].includes(track.getInterpolation())||track.createInterpolant?.isInterpolantFactoryMethodGLTFCubicSpline)return null;
   const node=THREE.PropertyBinding.findNode(model,parsed.nodeName),size=property==='quaternion'?4:3;
   if(!node?.[property]?.toArray||track.getValueSize()!==size)return null;
   if(!byName.has(track.name)){byName.set(track.name,channels.length);channels.push({node,property,size,base:node[property].toArray()});}
  }
  return {channels,byName,clips:[idle,walk]};
 }catch{return null;}
}
export function serializeNpcGaitPlan(plan){
 const channels=plan.channels.map(({property,size,base})=>({property,size,base}));
 const clips=plan.clips.map(clip=>({uuid:clip.uuid,name:clip.name,duration:clip.duration,blendMode:clip.blendMode,tracks:clip.tracks.map(track=>({
  ...THREE.KeyframeTrack.toJSON(track),name:'n'+plan.byName.get(track.name)+'.'+plan.channels[plan.byName.get(track.name)].property
 }))}));
 return {channels,clips};
}
export class NpcGaitClient{
 constructor(create=()=>new Worker('/engine/npc-gait-worker.bundle.js',{type:'module',name:'Second Live NPC animation'})){
  this.entries=new WeakMap();this.templates=new Set();this.queue=[];this.pending=null;this.sequence=0;this.ready=false;this.error=null;this.lastRegistration=-Infinity;this.started=performance.now();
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
     e.pending=false;e.result=result;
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
  if(e&&(e.pending||e.result||e.elapsed)){e.epoch++;e.pending=false;e.result=null;e.elapsed=0;}
 }
 sample(root,dt,moving){
  const r=root.userData.realistic,plan=r?.gaitPlan;
  if(!this.ready||!plan||!this.worker)return false;
  const key=r.look?.model?.file;
  if(!key)return false;
  if(!this.templates.has(key)){
   // At most one new clip serialization/upload per half second.
   if(performance.now()-this.lastRegistration<500)return false;
   try{this.worker.postMessage({type:'register',key,plan:serializeNpcGaitPlan(plan)});}
   catch(e){this.fail(e?.message||e);return false;}
   this.templates.add(key);this.lastRegistration=performance.now();
  }
  let e=this.entries.get(r);
  if(!e){e={epoch:0,pending:false,result:null,elapsed:0,applied:r.time};this.entries.set(r,e);}
  // A hit/seat/other main-thread animation may have advanced this rig.
  if(r.time!==e.applied){e.epoch++;e.pending=false;e.result=null;e.elapsed=0;e.applied=r.time;}
  if(e.result){
   const result=e.result;e.result=null;
   if(result.pose?.length===plan.channels.reduce((sum,c)=>sum+c.size,0)){
    let offset=0;
    for(const c of plan.channels){c.node[c.property].fromArray(result.pose,offset);offset+=c.size;}
    applyGaitClock(r,result.state);e.applied=r.time;
   }
  }
  e.elapsed=Math.min(.25,e.elapsed+Math.max(0,dt));
  if(!e.pending&&!this.pending&&this.queue.length<48){
   e.pending=true;
   this.queue.push({entry:e,epoch:e.epoch,key,state:gaitClock(r),dt:e.elapsed,moving:!!moving,playback:root.userData.villagePlayback||1});
   e.elapsed=0;
  }
  if(root.userData.nameTag)root.userData.nameTag.position.y=r.height+.17;
  return true;
 }
 flush(now){
  if(!this.worker||this.pending||!this.queue.length)return;
  const jobs=this.queue;this.queue=[];const id=++this.sequence;this.pending={id,jobs,at:now};
  try{this.worker.postMessage({type:'sample',id,jobs:jobs.map(({key,state,dt,moving,playback},index)=>({index,key,state,dt,moving,playback}))});}
  catch(e){this.fail(e?.message||e);}
 }
}
