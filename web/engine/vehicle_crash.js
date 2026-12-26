import * as THREE from 'three';
import {terrainHeight} from './world_collision_math.js';

// Server contact in the normalized vehicle footprint. In the fitted body
// frame the front is -Z. Cache the kernel once per hit, not once per vertex.
export function contactKernel(crash){
 if(!crash||!Number.isFinite(crash.x)||!Number.isFinite(crash.z)||!(crash.power>0))return null;
 const x=THREE.MathUtils.clamp(crash.x,-1,1),z=THREE.MathUtils.clamp(crash.z,-1,1);
 const side=Math.abs(x)>Math.abs(z),strength=Math.min(1,crash.power);
 return {x:x*.975,z:z*2.4,side,sign:Math.sign(side?x:z),strength};
}

// Compatibility for older servers. Current snapshots already contain
// the same roll and vertical position used by gameplay collisions.
export function poseBlastWreck(model,row,age,width,height){
 const root=model.root;
 if(row.wreckPhysics||row.condition!=='exploded'||row.towed||row.serviceState==='repairing'||model.excavator||!Number.isFinite(age)){
  if(model.blastPose){root.position.copy(model.blastPose.origin);root.rotation.z=model.blastPose.roll;model.blastPose=null;}
  return;
 }
 const base=model.blastPose??={origin:root.position.clone(),roll:root.rotation.z};
 const flight=1.16,t=THREE.MathUtils.clamp(age/flight,0,1);
 const sign=row.crash?.x>0?-1:1;
 const bounce=Math.max(0,age-flight);
 const theta=sign*(Math.PI*t+Math.sin(t*Math.PI)*.11+Math.sin(17*bounce)*.105*Math.exp(-6*bounce));
 const s=Math.sin(theta),c=Math.cos(theta);
 const lift=4.905*flight*flight*t*(1-t)+Math.max(0,4.905*bounce*(.31-bounce));
 const contact=height*.5*Math.abs(c)+width*.45*Math.abs(s);
 root.rotation.z=base.roll+theta;
 root.position.set(base.origin.x+height*.5*s,base.origin.y+contact-height*.5*c+lift,base.origin.z);
}

// Identify only authored, independent meshes. Never remove a monolithic car,
// an entire body atlas or a rig. Other models still receive localized dents.
export function loosePanel(mesh,extent,center,d,p){
 if(!mesh.visible||mesh.children.length||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.geometry.attributes.position.count>24000)return null;
 const name=mesh.name;
 if(!/bumper|fender|bonnet|hood|door|mirror|spoiler|trunk|boot_(skin|body)|tailgate_panel/i.test(name)||
    /^door_[LR]$|interior|glass|window|hinge|handle|trim|seat|cockpit|wheel/i.test(name)||
    d.z>extent.z*.48||d.y>extent.y*.81||d.length()<.10)return null;
 const x=p.x-center.x,z=p.z-center.z;
 const side=Math.abs(x)/extent.x>Math.abs(z)/extent.z;
 const zone=side?(x<0?2:3):(z<0?0:1);
 return {mesh,zone,point:p,size:d,threshold:/mirror/i.test(name)?58:/bumper|spoiler/i.test(name)?78:96,detached:false,pending:false};
}

const MAX_SHARDS=72,MAX_PANELS=6;
const random=n=>{const x=Math.sin(n*17.134)*439.781;return x-Math.floor(x);};

// Closed-form flight, one damped bounce and a short slide. No physics
// bodies, scene queries or per-piece time stepping on the simulation thread.
function trajectory(o,x,y,z,floor,vx,vy,vz,spin,now,terrain,pad){
 o.x=x;o.y=y;o.z=z;o.floor=floor;o.vx=vx;o.vy=vy;o.vz=vz;o.spin=spin;o.at=now;
 o.land=(vy+Math.sqrt(vy*vy+19.62*Math.max(0,y-floor)))/9.81;
 // Refine the time of ground contact at emission, not for each shard
 // every frame. Sample the end of the short slide separately on slopes.
 if(terrain){
  for(let n=0;n<3;n++){
   o.floor=terrainHeight(terrain,x+vx*o.land,z+vz*o.land)+pad;
   o.land=(vy+Math.sqrt(vy*vy+19.62*Math.max(0,y-o.floor)))/9.81;
  }
  o.slide=terrainHeight(terrain,x+vx*(o.land+.2),z+vz*(o.land+.2))+pad-o.floor;
 }else o.slide=0;
 o.rebound=(9.81*o.land-vy)*.24;
 return o;
}
function sample(o,t,target){
 const after=Math.max(0,t-o.land),air=Math.min(t,o.land);
 const slide=1-Math.exp(-3.2*after);
 const h=after?o.floor+o.slide*slide+Math.max(0,after*(o.rebound-4.905*after)):o.y+air*(o.vy-4.905*air);
 const drift=air+.20*slide;
 target.set(o.x+o.vx*drift,h,o.z+o.vz*drift);
 return drift*o.spin;
}

export class VehicleDebris{
 constructor(root){
  this.root=root;this.panels=[];this.slots=Array.from({length:MAX_SHARDS},()=>({at:-Infinity}));this.cursor=0;
  this.pivot=new THREE.Object3D();this.tint=new THREE.Color();
  // One two-sided batch of irregular glass slivers and folded metal shards.
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute([-.52,0,-.31,.45,.03,-.21,.12,.08,.51,-.42,-.07,.08],3));
  g.setIndex([0,2,1,0,3,2]);
  const m=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
  const mesh=this.mesh=new THREE.InstancedMesh(g,m,MAX_SHARDS);
  mesh.name='Crash glass and metal fragments';mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0,this.tint);mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.count=0;mesh.visible=false;mesh.frustumCulled=false;root.add(mesh);
 }
 emit(actor,blast,low,now){
  const r=actor.row,hit=r.crash,root=actor.root,p=root.position;
  const power=blast?1:Math.min(1,hit?.power||0);
  if(power<.17)return;
  this.shardsUntil=now+5000;
  const dx=blast?0:(hit.x||0)*.95,dz=blast?0:(hit.z||0)*2.22;
  const s=Math.sin(root.rotation.y),c=Math.cos(root.rotation.y);
  const x=p.x+c*dx+s*dz,z=p.z-s*dx+c*dz;
  const seed=(actor.fxSeed||1)*57+(blast?r.explosionSeq||0:hit.seq||0);
  const count=Math.ceil((blast?26:5+power*13)*(low?.5:1));
  for(let i=0;i<count;i++){
   const k=seed+11*i,a=random(k)*Math.PI*2;
   const speed=(.8+random(k+1)*3.3)*power,fly=blast?2:1;
   const slot=trajectory(this.slots[this.cursor++%MAX_SHARDS],x,p.y+.74,z,p.y+.042,
    Math.cos(a)*speed,fly*(1.15+random(k+2)*2.8)*power,Math.sin(a)*speed,(random(k+3)-.5)*30,now,this.terrain,.042);
   slot.size=(i%3===0?.34:.105)*(.52+random(k+4))*power;
   slot.tint=i%3===0?0x393736:i%2?0xa9bbc0:0x566268;
  }
 }
 // Reuse a detached panel's original geometry/material. It remains owned by
 // the car. Drop the temporary instance on repair, LOD switch or despawn.
 releasePanel(actor,part,now){
  const root=actor.root,p=root.position,centre=part.point.clone();
  const body=actor.model.root;body.updateWorldMatrix(true,false);centre.applyMatrix4(body.matrixWorld);
  const mesh=new THREE.Mesh(part.mesh.geometry,part.mesh.material);
  mesh.name='Dislodged '+part.mesh.name;mesh.matrixAutoUpdate=false;
  part.mesh.updateWorldMatrix(true,false);
  const offset=new THREE.Matrix4().makeTranslation(-centre.x,-centre.y,-centre.z).multiply(part.mesh.matrixWorld);
  const angle=Math.atan2(centre.z-p.z,centre.x-p.x);
  // Settle flat on the thinnest local face even if the donor is rolling.
  const d=part.size,thin=Math.min(d.x,d.y,d.z);
  const rest=new THREE.Quaternion().setFromEuler(new THREE.Euler(thin===d.z?Math.PI/2:0,
   angle,thin===d.x?Math.PI/2:0,'YXZ')).multiply(body.getWorldQuaternion(new THREE.Quaternion()).invert());
  this.panels.push(trajectory({actor,part,mesh,offset,rest,model:actor.model},
   centre.x,centre.y,centre.z,p.y+thin*.5+.035,Math.cos(angle)*2.4,2.6,Math.sin(angle)*2.4,5.9,now,this.terrain,thin*.5+.035));
  this.root.add(mesh);
 }
 observe(actor,distance,now,low){
  const row=actor.row,near=distance<(low?22:47)&&actor.root.visible;
  if(actor.hitAt!==undefined){
   if(near&&now-actor.hitAt<420&&row.crash)this.emit(actor,false,low,now);
   actor.hitAt=undefined;
  }
  if(row.condition==='exploded'&&row.explosionSeq!==actor.blastSeen){
   actor.blastSeen=row.explosionSeq;
   if(near&&row.explosionAge<.45)this.emit(actor,true,low,now);
  }
  const model=actor.model;
  if(!model?.pendingPanels)return;
  model.pendingPanels=false;
  for(const part of model.loosePanels){
   if(!part.pending)continue;
   part.pending=false;
   if(near&&part.detached&&this.panels.length<(low?2:MAX_PANELS)&&
      (now-actor.lastImpactAt<750||row.explosionAge!=null&&row.explosionAge<.6))this.releasePanel(actor,part,now);
  }
 }
 step(now,player){
  const mesh=this.mesh,b=this.pivot;
  let count=0;
  if(now<this.shardsUntil)for(const slot of this.slots){
   const t=(now-slot.at)*.001;
   if(t<0||t>5||Math.abs(player.x-slot.x)>55||Math.abs(player.z-slot.z)>55)continue;
   const spin=sample(slot,t,b.position),rest=Math.max(0,1-4*(t-slot.land));
   b.rotation.set(spin*Math.min(1,rest),spin*.52,0);
   b.scale.setScalar(slot.size*Math.min(1,5-t));b.updateMatrix();
   mesh.setMatrixAt(count,b.matrix);mesh.setColorAt(count++,this.tint.setHex(slot.tint));
  }
  mesh.count=count;mesh.visible=count>0;
  if(count){mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;}
  for(let i=this.panels.length-1;i>=0;i--){
   const o=this.panels[i],t=(now-o.at)*.001;
   if(t>=7||o.actor.model!==o.model||!o.actor.root.parent||!o.part.detached||o.actor.row.hp===100){
    o.mesh.removeFromParent();this.panels.splice(i,1);continue;
   }
   const spin=sample(o,t,b.position);
   b.rotation.set(spin*.35,spin,.14*Math.sin(spin));
   b.quaternion.slerp(o.rest,THREE.MathUtils.smoothstep(t,o.land-.25,o.land+.22));
   b.scale.setScalar(Math.min(1,7-t));b.updateMatrix();
   o.mesh.matrix.multiplyMatrices(b.matrix,o.offset);o.mesh.matrixWorldNeedsUpdate=true;
  }
 }
 dispose(){
  for(const o of this.panels)o.mesh.removeFromParent();this.panels.length=0;
  this.mesh.removeFromParent();this.mesh.dispose();this.mesh.geometry.dispose();this.mesh.material.dispose();
 }
}
