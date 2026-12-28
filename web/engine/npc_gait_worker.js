import * as THREE from 'three';
import {advanceVillageGait,gaitClock,applyGaitClock} from './npc_gait_math.js';
import {createNpcPoseProxy,solveNpcPoseProxy} from './npc_pose_rig.js';
export class NpcGaitRuntime{
 constructor(){this.templates=new Map();}
 register(key,plan){
  const model=new THREE.Group(),nodes=plan.channels.map((c,i)=>{
   const node=new THREE.Object3D();node.name='n'+i;node[c.property].fromArray(c.base);model.add(node);return node;
  });
  const clips=plan.clips.map(c=>THREE.AnimationClip.parse(c)),mixer=new THREE.AnimationMixer(model);
  const actions={idle:mixer.clipAction(clips[0]).play(),walk:mixer.clipAction(clips[1]).play()};
  if(clips[2])actions.run=mixer.clipAction(clips[2]).play();
  const rig={mixer,actions,time:0,walkWeight:0,walkRate:1};
  this.templates.set(key,{nodes,channels:plan.channels,rig,proxy:plan.poseRig?createNpcPoseProxy(plan.poseRig):null,walkDuration:clips[1].duration,values:plan.channels.reduce((n,c)=>n+c.size,0)});
 }
 sample(job){
  const t=this.templates.get(job.key);if(!t)throw Error('Missing NPC gait template');
  const r=t.rig;
  // Stateless clocks allow the same original clips to serve all
  // residents of a model without sharing their mutable bone poses.
  r.actions.idle.reset().play();r.actions.walk.reset().play();
  r.actions.run?.reset().play();
  applyGaitClock(r,job.state);
  advanceVillageGait(r,job.dt,job.moving,job.playback,job.sprintSpeed);
  const pose=new Float32Array(t.values);let offset=0;
  for(let i=0;i<t.channels.length;i++){const c=t.channels[i];t.nodes[i][c.property].toArray(pose,offset);offset+=c.size;}
  const state=gaitClock(r);
  let overlay=null;
  if(job.poseJob){
   if(!t.proxy)throw Error('Missing NPC pose hierarchy');
   overlay=solveNpcPoseProxy(t.proxy,job.poseJob,t.channels,pose,state,t.walkDuration);
  }
  return {index:job.index,pose,state,overlay};
 }
}
if(typeof self!=='undefined'&&typeof self.postMessage==='function'&&typeof window==='undefined'){
 const runtime=new NpcGaitRuntime();
 self.onmessage=({data})=>{
  try{
   if(data.type==='register'){runtime.register(data.key,data.plan);return;}
   if(data.type==='sample'){
    const start=performance.now(),samples=data.jobs.map(job=>{
     try{return runtime.sample(job);}catch(e){return {index:job.index,error:String(e?.message||e)};}
    });
    const transfer=[];
    for(const s of samples){if(s.pose)transfer.push(s.pose.buffer);if(s.overlay?.values)transfer.push(s.overlay.values.buffer);}
    self.postMessage({type:'samples',id:data.id,samples,ms:performance.now()-start},transfer);
   }
  }catch(e){self.postMessage({type:'error',message:String(e?.message||e)});}
 };
 self.postMessage({type:'ready'});
}
