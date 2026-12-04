// Local CC0 street furniture, shared geometry and independently controlled
// signal lenses. The server remains the sole authority for signal phases.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';

const KEYS=new Set(['traffic-light','street-lamp']);
let manifestJob=null,manifestAt=-Infinity;
const jobs=new Map(),failures=new Map();
async function manifest(){
 if(!manifestJob||performance.now()-manifestAt>=30000){
  manifestAt=performance.now();
  manifestJob=fetch('/assets/polyhaven/world-models/manifest.json',{cache:'no-store'}).then(async r=>{
   if(!r.ok)throw Error('Modellmanifest HTTP '+r.status);
   const m=await r.json();if(m.format!=='world-models-v1'||!Array.isArray(m.files))throw Error('Ungueltiges Stadtmodellmanifest');
   return m;
  });
  manifestJob.catch(()=>{});
 }
 return manifestJob;
}
function disposeSource(root){
 const all=new Set();
 root?.traverse(o=>{if(o.geometry)all.add(o.geometry);for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){all.add(m);for(const t of Object.values(m))if(t?.isTexture)all.add(t);}});
 for(const r of all)r.dispose?.();
}
export async function streetModel(key){
 if(!KEYS.has(key))throw Error('Unknown street model');
 if(jobs.has(key))return jobs.get(key);
 if(performance.now()<(failures.get(key)||0))throw Error('Warte auf neuen Modellversuch');
 const job=(async()=>{
  let raw=null;
  try{
   const m=await manifest(),file=key+'-png.glb',e=m.files.find(f=>f.file===file);
   if(!e)throw Error(m.errors?.find(x=>x.model===key)?.error||'Modell fehlt im Build');
   const res=await fetch('/assets/polyhaven/world-models/'+file+'?v='+encodeURIComponent(String(e.sha256||'').slice(0,12)));
   if(!res.ok)throw Error('GLB HTTP '+res.status);
   const data=await res.arrayBuffer();
   if(data.byteLength!==e.bytes||data.byteLength<20||new DataView(data).getUint32(0,true)!==0x46546c67)throw Error('Invalid GLB');
   raw=(await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data,'')).scene;
   return key==='traffic-light'?prepareTrafficSignal(raw):prepareStreetLamp(raw);
  }catch(e){disposeSource(raw);throw e;}
 })();
 jobs.set(key,job);
 job.catch(()=>{if(jobs.get(key)===job)jobs.delete(key);failures.set(key,performance.now()+30000);});
 return job;
}

function measured(raw){
 raw.updateWorldMatrix(true,true);
 const box=new THREE.Box3().setFromObject(raw),size=box.getSize(new THREE.Vector3());
 if(![size.x,size.y,size.z].every(v=>Number.isFinite(v)&&v>.02)||size.y<.5)throw Error('Invalid street model bounds');
 const base=new THREE.Box3(),v=new THREE.Vector3();
 // Find the actual footing, not the centre of an overhanging mast arm.
 raw.traverse(o=>{
  const p=o.geometry?.attributes.position;if(!o.isMesh||!p)return;
  for(let i=0;i<p.count;i++){
   v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);
   if(v.y<=box.min.y+size.y*.035)base.expandByPoint(v);
  }
 });
 const foot=(base.isEmpty()?box:base).getCenter(new THREE.Vector3());foot.y=box.min.y;
 return {box,size,foot};
}
function normalized(raw,foot,yaw,scale){
 const aligned=new THREE.Group(),shift=new THREE.Group(),root=new THREE.Group();
 shift.position.copy(foot).negate();shift.add(raw);aligned.add(shift);aligned.rotation.y=yaw;root.add(aligned);root.scale.setScalar(scale);
 root.updateWorldMatrix(true,true);root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=true;}});
 return {root,shift};
}
function materials(mesh){return Array.isArray(mesh.material)?mesh.material:[mesh.material];}
const normalizeLabel=name=>String(name||'').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/[^a-z0-9]+/g,' ');
function labelOf(mesh,m){
 return normalizeLabel((m?.name||'')+' '+(mesh.name||''));
}
function ancestorLabel(mesh){
 const names=[];for(let o=mesh.parent;o&&o.parent;o=o.parent)names.push(o.name||'');
 return normalizeLabel(names.join(' '));
}
export function signalColor(label,rgb){
 // Backplates, hoods and pedestrian push buttons must never change colour.
 if(/\b(backplate|border|housing|pole|button|trim|frame|hood|visor|bracket)\b/.test(label))return null;
 const colors=['red','yellow','green'],names=label.match(/\b(red|yellow|amber|orange|green|rot|gelb|gruen)\b/g)||[];
 const named=new Set(names.map(n=>n==='rot'?'red':n==='gruen'?'green':['amber','orange','gelb'].includes(n)?'yellow':n));
 if(named.size===1)return [...named][0];
 if(named.size>1||!rgb)return null;
 const [r,g,b]=rgb,max=Math.max(r,g,b);
 if(max<.08||max-Math.min(r,g,b)<max*.25)return null;
 if(r>b*2&&g>b*1.55&&g>=r*.20&&g<=r*1.25)return colors[1];
 if(r>g*1.65&&r>b*1.55)return colors[0];
 if(g>r*1.35&&g>b*1.28)return colors[2];
 return null;
}
function colorOf(m){
 const c=m?.emissive&&m.emissiveIntensity>0&&Math.max(m.emissive.r,m.emissive.g,m.emissive.b)>.03?m.emissive:m?.color;
 return c?[c.r,c.g,c.b]:null;
}
const SIGNAL_STATES=['red','yellow','green'];
const SIGNAL_COLORS={red:0xff2626,yellow:0xffb52c,green:0x26e663};
export function prepareTrafficSignal(raw){
 const {box,size,foot}=measured(raw),matches=new Map(SIGNAL_STATES.map(k=>[k,[]]));
 raw.traverse(o=>{
  if(!o.isMesh||!o.geometry)return;
  const b=new THREE.Box3().setFromObject(o),s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
  // Only compact optical pieces in the upper signal head are eligible.
  if(c.y<box.min.y+size.y*.61||s.y>size.y*.20||Math.max(s.x,s.z)>size.y*.21)return;
  materials(o).forEach((m,index)=>{
   const label=labelOf(o,m);
   const named=signalColor(normalizeLabel(m?.name),null);
   const color=named||signalColor(label,colorOf(m))||(!/\b(backplate|border|housing|pole|button|trim|frame|hood|visor|bracket)\b/.test(label)?signalColor(ancestorLabel(o),null):null);
   if(color)matches.get(color).push({o,m,index,c});
  });
 });
 if(SIGNAL_STATES.some(k=>!matches.get(k).length))throw Error('Drei getrennte Ampellinsen fehlen');
 const centers=SIGNAL_STATES.map(k=>{const a=matches.get(k),v=new THREE.Vector3();for(const e of a)v.add(e.c);return v.multiplyScalar(1/a.length);});
 if(!(centers[0].y>centers[1].y+size.y*.018&&centers[1].y>centers[2].y+size.y*.018))throw Error('Ampellinsen nicht eindeutig angeordnet');
 if(Math.hypot(centers[0].x-centers[2].x,centers[0].z-centers[2].z)>size.y*.15)throw Error('Ampellinsen nicht auf gleicher Achse');
 const front=centers[1].clone().sub(foot);
 if(Math.hypot(front.x,front.z)<size.y*.018)throw Error('Ampelfront nicht eindeutig');
 const yaw=-Math.atan2(front.x,front.z),fit=normalized(raw,foot,yaw,3.55/size.y);
 const variants={};
 for(const state of SIGNAL_STATES){
  variants[state]=new Map();
  for(const {o,m,index} of matches.get(state)){
   if(!variants[state].has(m)){
    const off=m.clone(),on=m.clone(),hue=new THREE.Color(SIGNAL_COLORS[state]);
    off.color?.copy(hue).multiplyScalar(.13);if(off.emissive)off.emissive.set(0);off.emissiveIntensity=0;
    on.color?.copy(hue);if(on.emissive)on.emissive.copy(hue);on.emissiveIntensity=2.4;
    variants[state].set(m,{on,off});
   }
   o.userData.signalSlots??=[];o.userData.signalSlots[index]=state;
  }
 }
 return {root:fit.root,variants};
}
const originalSignalMaterials=new WeakMap();
export function applyTrafficSignal(model,template,state){
 model.traverse(o=>{
  if(!o.isMesh||!o.userData.signalSlots)return;
  // Keep the original material references for repeatable phase changes.
  if(!originalSignalMaterials.has(o))originalSignalMaterials.set(o,materials(o).slice());
  const next=originalSignalMaterials.get(o).map((m,i)=>{
   const key=o.userData.signalSlots[i],v=template.variants[key]?.get(m);
   return v?(state===key?v.on:v.off):m;
  });
  o.material=Array.isArray(o.material)?next:next[0];
 });
}

export function prepareStreetLamp(raw){
 const {box,size,foot}=measured(raw),emitters=[];
 raw.traverse(o=>{
  if(!o.isMesh)return;
  const b=new THREE.Box3().setFromObject(o),c=b.getCenter(new THREE.Vector3()),s=b.getSize(new THREE.Vector3());
  if(c.y<box.min.y+size.y*.70||s.y>size.y*.24)return;
  for(const m of materials(o)){
   const label=labelOf(o,m);
   const named=/\b(led|emission|emissive|diffuser|lens|light panel|lightpanel|bulb|luminaire)\b/.test(label)||/\b(led|emissive|lens|diffuser)\b/.test(ancestorLabel(o));
   const emissive=m?.emissive&&Math.max(m.emissive.r,m.emissive.g,m.emissive.b)>.08;
   if(named||emissive)emitters.push({m,c});
  }
 });
 if(!emitters.length)throw Error('Laternen-Leuchtflaeche fehlt');
 emitters.sort((a,b)=>Math.hypot(b.c.x-foot.x,b.c.z-foot.z)-Math.hypot(a.c.x-foot.x,a.c.z-foot.z));
 const head=emitters[0].c,front=head.clone().sub(foot);
 if(Math.hypot(front.x,front.z)<size.y*.055)throw Error('Laternenarm nicht eindeutig');
 const yaw=-Math.atan2(front.x,front.z),scale=4.0/size.y,fit=normalized(raw,foot,yaw,scale);
 const emitter=head.clone().sub(foot).applyAxisAngle(new THREE.Vector3(0,1,0),yaw).multiplyScalar(scale);
 emitter.y-=.10;
 const glowing=new Set(emitters.filter(e=>e.c.distanceTo(head)<size.y*.18).map(e=>e.m).filter(m=>m?.emissive));
 if(!glowing.size)throw Error('Laternenmaterial nicht schaltbar');
 for(const m of glowing){m.emissive.set(0xffe5bd);m.emissiveIntensity=0;}
 return {root:fit.root,emitter,glowing};
}
export function setStreetLampNight(template,level){
 for(const m of template.glowing)m.emissiveIntensity=.08+2.4*level;
}
// Both intact and fallen street lamps retain their instanced geometry.
// Collision changes update only affected instance matrices, never rebuild
// the whole original GLB batch (or compile its materials) at impact time.
export function setStreetLampInstance(mesh,site,index,enabled){
 const position=new THREE.Vector3(...site.position);
 const rotation=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),site.yaw);
 if(mesh.userData.streetLampFallen)rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),Math.PI*.48));
 const scale=new THREE.Vector3(enabled?1:0,enabled?1:0,enabled?1:0);
 const matrix=new THREE.Matrix4().compose(position,rotation,scale).multiply(mesh.userData.streetLampSourceMatrix);
 mesh.setMatrixAt(index,matrix);
 mesh.instanceMatrix.needsUpdate=true;
}
export function batchStreetLamps(template,sites,parent,fallen=false,active=null){
 if(!sites.length)return [];
 if(fallen&&!template.darkMaterials){
  template.darkMaterials=new Map();
  for(const m of template.glowing){const dark=m.clone();dark.emissiveIntensity=0;template.darkMaterials.set(m,dark);}
 }
 const up=new THREE.Vector3(0,1,0);
 template.root.updateWorldMatrix(true,true);
 template.root.traverse(o=>{
  if(!o.isMesh)return;
  const dark=m=>fallen?(template.darkMaterials.get(m)||m):m;
  const mat=Array.isArray(o.material)?o.material.map(dark):dark(o.material);
  const mesh=new THREE.InstancedMesh(o.geometry,mat,sites.length);
  mesh.name='Imported streetlamp '+o.name;mesh.castShadow=false;mesh.receiveShadow=true;mesh.userData.noImpact=true;
  mesh.userData.streetLampFallen=fallen;
  mesh.userData.streetLampSourceMatrix=o.matrixWorld.clone();
  // Static fixtures are inexpensive to draw, but damage can restore any
  // hidden instance. Don't depend on an obsolete initial bounding sphere.
  mesh.frustumCulled=false;
  sites.forEach((site,i)=>setStreetLampInstance(mesh,site,i,active?active(site):true));
  parent.add(mesh);
 });
 return sites.map(site=>template.emitter.clone().applyAxisAngle(up,site.yaw).add(new THREE.Vector3(...site.position)));
}
