import * as THREE from 'three';
import {contactKernel,loosePanel} from './vehicle_crash.js';

// Frame-budgeted deformation of the original vehicle's *full* body mesh.
// The server already confirmed the crash. Never stall the main game loop
// while preparing up to 360,000 vertices of client-only damage geometry.
const EXCLUDED=/wheel|tyre|tire|steer|seat|interior|glass|window|windshield|lamp|light|mirror|brake|disc|rim/i;
const BODY=/body|bonnet|hood|bumper|fender|door|trunk|roof|chassis/i;
const PAINT=/paint|bodywork|car.?body|exterior.?body|body.?color/i;
const WIDTH=1.95,LENGTH=4.8;
const bounded=(x,a,b)=>Math.max(a,Math.min(b,x));
const epoch=()=>performance.now();
// A pile-up must share one 3ms presentation budget across *all* cars,
// rather than spending 2.5ms per damaged NPC on the same animation frame.
let frameBudget=Infinity,frameToken=null;
export function beginVehicleDamageFrame(now){
 if(typeof window==='undefined')return;
 if(frameToken!==now){frameToken=now;frameBudget=3;}
}

function* prepareVehicle(model){
 const root=model.root,owned=new Set(root.userData.ownedMaterials||[]),paint=root.userData.ownedPaint;
 root.updateWorldMatrix(true,true);
 const inverse=root.matrixWorld.clone().invert(),bodyBounds=new THREE.Box3();
 const meshes=[];root.traverse(o=>{if(o.isMesh&&o.geometry?.attributes.position)meshes.push(o);});
 const metadata=[];
 for(const o of meshes){
  const matrix=new THREE.Matrix4().multiplyMatrices(inverse,o.matrixWorld);
  if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
  const box=o.geometry.boundingBox.clone().applyMatrix4(matrix);
  bodyBounds.union(box);metadata.push({o,matrix,box});
  yield;
 }
 const extent=bodyBounds.getSize(new THREE.Vector3()),center=bodyBounds.getCenter(new THREE.Vector3());
 model.crushFit={x:Math.max(.5,extent.x/WIDTH),z:Math.max(.5,extent.z/LENGTH),cx:center.x,cz:center.z};
 model.damageParts=[];model.damageMaterials=new Map();model.damageWindows=[];model.loosePanels=[];
 const candidates=[];
 for(const {o,matrix,box} of metadata){
  const mats=Array.isArray(o.material)?o.material:[o.material],label=mats.map(m=>m?.name||'').join(' ')+' '+o.name;
  const d=box.getSize(new THREE.Vector3()),p=box.getCenter(new THREE.Vector3());
  const panel=loosePanel(o,extent,center,d,p);
  if(panel)model.loosePanels.push(panel);
  if(/glass|window|windshield/i.test(label)&&!/lamp|light|mirror/i.test(label))model.damageWindows.push({
   mesh:o,visible:o.visible,zone:Math.abs(p.z-center.z)>Math.abs(p.x-center.x)*2?(p.z<center.z?0:1):(p.x<center.x?2:3)});
  for(const m of mats)if((owned.has(m)||m===paint)&&m?.color&&!/glass|window|windshield/i.test(label))
   model.damageMaterials.set(m,{color:m.color.clone(),roughness:m.roughness});
  if(mats.every(m=>!m||m.transparent)||EXCLUDED.test(label)){yield;continue;}
  let excluded=false;
  for(let n=o;n&&n!==root;n=n.parent)if(EXCLUDED.test(n.name)){excluded=true;break;}
  if(excluded){yield;continue;}
  const named=mats.some(m=>m===paint||PAINT.test(m?.name||''))||BODY.test(o.name);
  const external=box.max.y>.24&&(d.z>extent.z*.26||d.x>extent.x*.45)&&
   (Math.abs(p.z-center.z)+d.z/2>extent.z*.28||Math.abs(p.x-center.x)+d.x/2>extent.x*.30);
  if(named||external)candidates.push({o,matrix,panel,priority:named?2:1,span:d.x*d.z});
  yield;
 }
 candidates.sort((a,b)=>b.priority-a.priority||b.span-a.span);
 let vertices=0;
 for(const {o,matrix,panel} of candidates){
  const count=o.geometry.attributes.position.count;
  if(vertices>0&&vertices+count>360000)continue;vertices+=count;
  if(!o.userData.vehicleOwnedGeometry){o.geometry=o.geometry.clone();o.userData.vehicleOwnedGeometry=true;}
  const geo=o.geometry,source=geo.attributes.position,normal=geo.attributes.normal;
  const base=new Float32Array(count*3),normals=normal?new Float32Array(count*3):null;
  // Copy in short slices instead of running hundreds of thousands of
  // getX/getY/getZ calls inside the frame that receives the first impact.
  for(let i=0;i<count;i++){
   base[i*3]=source.getX(i);base[i*3+1]=source.getY(i);base[i*3+2]=source.getZ(i);
   if(normals){normals[i*3]=normal.getX(i);normals[i*3+1]=normal.getY(i);normals[i*3+2]=normal.getZ(i);}
   if(i%512===511)yield;
  }
  geo.setAttribute('position',new THREE.BufferAttribute(base.slice(),3).setUsage(THREE.DynamicDrawUsage));
  if(normals)geo.setAttribute('normal',new THREE.BufferAttribute(normals.slice(),3).setUsage(THREE.DynamicDrawUsage));
  // Original bounding volume is retained with safe deformation headroom.
  if(geo.boundingBox)geo.boundingBox.expandByScalar(2);
  if(geo.boundingSphere)geo.boundingSphere.radius+=2;
  model.damageParts.push({o,base,normals,matrix,panel,inverse:matrix.clone().invert()});
  yield;
 }
 model.damagePrepared=true;
}

function* recomputeNormals(geo){
 const positions=geo.attributes.position,normals=geo.attributes.normal;
 if(!normals)return;
 const data=normals.array;data.fill(0);
 const index=geo.index,count=index?.count??positions.count,coords=positions.array;
 for(let i=0;i<count;i+=3){
  const ia=index?index.getX(i):i,ib=index?index.getX(i+1):i+1,ic=index?index.getX(i+2):i+2;
  const ax=coords[ia*3],ay=coords[ia*3+1],az=coords[ia*3+2];
  const bx=coords[ib*3],by=coords[ib*3+1],bz=coords[ib*3+2];
  const cx=coords[ic*3],cy=coords[ic*3+1],cz=coords[ic*3+2];
  const ux=cx-bx,uy=cy-by,uz=cz-bz,vx=ax-bx,vy=ay-by,vz=az-bz;
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
  for(const j of [ia,ib,ic]){data[j*3]+=nx;data[j*3+1]+=ny;data[j*3+2]+=nz;}
  if(i%1536===0)yield;
 }
 for(let i=0;i<normals.count;i++){
  const p=i*3,len=Math.hypot(data[p],data[p+1],data[p+2])||1;
  data[p]/=len;data[p+1]/=len;data[p+2]/=len;
  if(i%1024===1023)yield;
 }
 normals.needsUpdate=true;
}

function* deformVehicle(model,zones,dent,hit){
 const damaged=zones.some(Boolean),point=new THREE.Vector3();
 for(const part of model.damageParts){
  if(part.panel?.detached)continue;
  const geo=part.o.geometry,pos=geo.attributes.position;
  for(let i=0;i<pos.count;i++){
   point.fromArray(part.base,i*3);
   if(damaged){
    point.applyMatrix4(part.matrix);
    const f=model.crushFit,v=dent((point.x-f.cx)/f.x,point.y,(point.z-f.cz)/f.z,zones,hit);
    point.set(v[0]*f.x+f.cx,v[1],v[2]*f.z+f.cz).applyMatrix4(part.inverse);
   }
   pos.setXYZ(i,point.x,point.y,point.z);
   if(i%512===511)yield;
  }
  pos.needsUpdate=true;
  if(damaged)yield* recomputeNormals(geo);
  else if(part.normals&&geo.attributes.normal){
   geo.attributes.normal.array.set(part.normals);
   geo.attributes.normal.needsUpdate=true;
  }
  yield;
 }
}

function applyAppearance(model,goal){
 const severity=1-goal.hp/100,burned=goal.condition==='exploded';
 for(const [m,base] of model.damageMaterials){
  m.color.copy(base.color);
  if(burned)m.color.multiplyScalar(.14).lerp(new THREE.Color(0x302b26),.65);
  else m.color.multiplyScalar(1-.16*severity);
  if(Number.isFinite(base.roughness))m.roughness=burned?1:Math.min(1,base.roughness+.60*severity);
 }
 for(const part of model.loosePanels){
  const detached=burned||goal.zones[part.zone]>=part.threshold;
  if(detached!==part.detached){
   part.mesh.visible=!detached;
   part.detached=part.pending=detached;
   if(detached)model.pendingPanels=true;
  }
 }
 for(const w of model.damageWindows)w.mesh.visible=w.visible&&!burned&&goal.zones[w.zone]<78;
}

// Explicit budget enables deterministic Node regressions. Real browsers use
// a 2.5ms target; an individual generator slice is at most 512 vertices.
export function applyVehicleDamageProgressive(model,row,dent,budgetMs=2.5){
 const zones=Array.isArray(row.damage)&&row.damage.length===4?row.damage.map(v=>Number.isFinite(v)?bounded(v,0,100):0):[0,0,0,0];
 const condition=row.condition||'normal',waterlogged=['sinking','submerged','flooded'].includes(condition);
 const hp=waterlogged?100:Number.isFinite(row.hp)?bounded(row.hp,0,100):100;
 const contactSeq=row.crash?.seq;
 const key=[hp,...zones,condition].join(':')+(contactSeq==null?'':':'+contactSeq);
 if(!model.progressPrepare&&!model.damagePrepared&&!zones.some(Boolean)&&hp===100&&(condition==='normal'||waterlogged))return;
 if(model.damagePrepared&&model.damageKey===key&&!model.progressShape)return;
 const start=epoch(),limit=Math.max(0,Math.min(budgetMs,frameBudget));
 if(limit<=0)return;
 const advance=job=>{let done=false;do{done=job.next().done;}while(!done&&epoch()-start<limit);return done;};
 const settleBudget=()=>{if(Number.isFinite(frameBudget))frameBudget=Math.max(0,frameBudget-(epoch()-start));};
 if(!model.damagePrepared){
  model.progressPrepare??=prepareVehicle(model);
  if(advance(model.progressPrepare)){model.progressPrepare=null;model.damagePrepared=true;}
  else {settleBudget();return;}
 }
 // Engine wear can change HP without another deformation. Preserve ongoing
 // work on large originals when only fire, smoke or material state changes.
 if(key!==model.progressGoalKey){
  const shape=zones.join(':')+':'+(contactSeq??'');
  model.progressGoalKey=key;model.damageKey=null;
  applyAppearance(model,{hp,zones,condition});
  if(model.progressShapeKey!==shape){
   model.progressShapeKey=shape;
   model.progressShape=deformVehicle(model,zones,dent,contactKernel(row.crash));
  }
  if(!model.progressShape){model.damageKey=key;settleBudget();return;}
 }
 if(epoch()-start>=limit){settleBudget();return;}
 if(advance(model.progressShape)){
  model.progressShape=null;model.damageKey=key;model.shapeKey=zones.join(':');
 }
 settleBudget();
}
