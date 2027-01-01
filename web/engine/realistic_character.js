// Prepared, locally hosted Microsoft Rocketbox avatars.
import * as THREE from 'three';
import {fitBeachOutfit} from './beach_outfit.js';
import {parseAvatar,releaseAvatarImages} from './avatar_images.js';
import {prepareImportedWorldModel} from './model_texture_loader.js';
import {avatarDownloadBudget,startupFetch} from './startup_assets.js';
import {clone as cloneSkinned} from 'three/addons/utils/SkeletonUtils.js';
import {resolveRocketboxLook,OUTFIT_PARTS,outfitParts,isGreetingTrack} from './rocketbox_look.js';
import {advanceVillageGait,npcStride} from './npc_gait_math.js';
import {buildNpcGaitPlan} from './npc_gait_client.js';
import {retainUnchangedNpcPalette} from './npc_skin_palette.js';
import {skipZeroNpcLight} from './npc_pbr_lighting.js';
export {advanceVillageGait} from './npc_gait_math.js';

const base='/assets/avatars/data/',pending=new Map(),cache=new Map(),queue=[];
const avatarByteBudget=32*1024*1024;
let cachedAvatarBytes=0,activeAvatarTransfers=0;
// The full-world byte preloader already downloads original files in parallel.
// Keep late avatar requests bounded while parsing and GPU uploads are serialized.
const maxAvatarTransfers=6;
function retainAvatarBytes(file,bytes){
 const previous=cache.get(file);if(previous){cachedAvatarBytes-=previous.byteLength;cache.delete(file);}
 if(bytes.byteLength>avatarByteBudget)return;
 cache.set(file,bytes);cachedAvatarBytes+=bytes.byteLength;
 while(cache.size>4||cachedAvatarBytes>avatarByteBudget){
  const key=cache.keys().next().value;cachedAvatarBytes-=cache.get(key).byteLength;cache.delete(key);
 }
}
let npcOverrides,npcOverrideRetryAt=0;
// A local event model and the built-in extra resident are never applied to
// ordinary NPC identities or player profiles.
export function selectVillageNpcOverride(entries,model,specialEvent=false,addon=null){
 if(addon===26){const extra=entries.get(addon);if(extra?.scope==='village-addon')return extra;}
 const entry=entries.get(model);
 return entry&&((entry.scope??'village')==='village'||entry.scope==='village-event'&&specialEvent&&model===9)?entry:null;
}
async function villageNpcOverrides(){
 if(npcOverrides)return npcOverrides;
 if(performance.now()<npcOverrideRetryAt)return null;
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
 npcOverrides=fetch(base+'npc-overrides.json',{cache:'no-store',signal:controller.signal})
  .then(r=>{if(r.status===404)return {format:'npc-overrides-v1',models:[]};if(!r.ok)throw Error('NPC manifest HTTP '+r.status);return r.json();})
  .then(m=>{
   if(m?.format!=='npc-overrides-v1'||!Array.isArray(m.models))throw Error('Ungültiges NPC-Verzeichnis');
   return new Map(m.models.filter(e=>Number.isInteger(e.model)&&
    (e.model>=1&&e.model<=20||e.model===26&&e.scope==='village-addon')&&
    new RegExp('^npc-'+String(e.model).padStart(2,'0')+'-[0-9a-f]{12}\\.glb$').test(e.file)&&Number.isInteger(e.size)&&e.size>0&&e.size<=16*1024*1024).map(e=>[e.model,e]));
  })
  .catch(error=>{npcOverrides=null;npcOverrideRetryAt=performance.now()+15000;console.warn('NPC manifest:',error.message||error);return null;})
  .finally(()=>clearTimeout(timer));
 return npcOverrides;
}

// Exact idle-pose bounds are model-invariant for village NPCs; avoid repeating
// the CPU skinning of every vertex when the same avatar asset is promoted.
const villageBounds=new Map(),villageTemplates=new Map();
let templateClock=0,templateIdleTimer=null,worldAvatarQueue=Promise.resolve();
const templateIdleMs=30000;
// Rig fitting and GPU preparation occupy a serialized, frame-friendly work queue.
function worldAvatarWork(task){
 const job=worldAvatarQueue.then(task);
 worldAvatarQueue=job.then(()=>{},()=>{}).then(()=>new Promise(resolve=>setTimeout(resolve,150)));
 return job;
}
function avatarProgress(job,loaded,attempt=job.attempt){
 job.attempt=attempt;
 job.progress={loaded,total:job.size,attempt};
 for(const u of job.users)if(!u.disposed)u.realisticProgress=job.progress;
}
function pump(){
 while(queue.length&&activeAvatarTransfers<maxAvatarTransfers){
  const job=queue.shift();
  if([...job.users].every(u=>u.disposed)){pending.delete(job.file);job.reject(Error('Avatar no longer needed'));continue;}
  activeAvatarTransfers++;
  const url=base+job.file+'?v='+job.version;
  startupFetch(url,async res=>{
   const bytes=await res.arrayBuffer();
   if(bytes.byteLength!==job.size||bytes.byteLength<20||new DataView(bytes).getUint32(0,true)!==0x46546c67)throw Error('Ungültige Modelldatei');
   return bytes;
  },{label:job.file,firstCache:'default',...avatarDownloadBudget(job.size),totalMs:null,maxBytes:job.size,
   onProgress:({loaded})=>avatarProgress(job,loaded),
   onRetry:()=>avatarProgress(job,0,2),
   // First use the existing hash-aware cache. A failed transfer bypasses the
   // optional worker on retry, instead of rejoining a broken cache request.
   fetcher:(path,opts)=>fetch(opts.cache==='no-store'?path+'&sl_boot=1&sl_retry=1':path,opts)})
   .then(bytes=>{
    retainAvatarBytes(job.file,bytes);
    job.resolve(bytes);
   }).catch(job.reject).finally(()=>{pending.delete(job.file);activeAvatarTransfers--;pump();});
 }
}
function requestModel(entry,u){
 if(cache.has(entry.file)){
  const bytes=cache.get(entry.file);cache.delete(entry.file);cache.set(entry.file,bytes);
  u.realisticProgress={loaded:bytes.byteLength,total:bytes.byteLength,attempt:1};
  return Promise.resolve(bytes);
 }
 let job=pending.get(entry.file);
 if(!job){
  job={file:entry.file,size:entry.size,version:(entry.sha256||entry.sha)?.slice(0,16)||'0.12.0',users:new Set(),attempt:1,progress:{loaded:0,total:entry.size,attempt:1}};
  job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});
  pending.set(entry.file,job);queue.push(job);
 }
 job.users.add(u);u.realisticProgress=job.progress;pump();return job.promise.finally(()=>job.users.delete(u));
}
// Preserve the articulated transform carrier for pose/hit helpers. Only
// remove the lightweight body's actual visual meshes and its own materials;
// the shared sphere geometry remains available to other distant figures.
export function releaseFallbackVisuals(root){
 const u=root.userData;
 if(u.fallbackMeshes){for(const mesh of u.fallbackMeshes)mesh.removeFromParent();u.fallbackMeshes=null;}
 if(u.fallbackMaterials){for(const m of u.fallbackMaterials)m.dispose();u.fallbackMaterials=null;}
 if(u.staffApronFallback){releaseAvatarScene(u.staffApronFallback);u.staffApronFallback=null;}
}
function sceneResources(scene){
 const geometry=new Set(),materials=new Set(),textures=new Set(),skeletons=new Set();
 scene.traverse(o=>{
  if(o.geometry)geometry.add(o.geometry);
  if(o.skeleton)skeletons.add(o.skeleton);
  for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){
   materials.add(m);for(const t of Object.values(m))if(t?.isTexture)textures.add(t);
  }
 });
 return {geometry,materials,textures,skeletons};
}
// Only the template owns shared geometry and textures. Each actor owns its
// material clones, skeleton and accessories (including fitted staff uniforms).
export function releaseAvatarScene(scene,shared=null){
 const resources=sceneResources(scene);
 for(const key of ['skeletons','geometry','textures','materials'])
  for(const item of resources[key])if(!shared?.[key]?.has(item))item.dispose();
 releaseAvatarImages(scene);
 scene.removeFromParent();
}
export function cloneVillageTemplate(gltf){
 const model=cloneSkinned(gltf.scene),original=[],cloned=[];
 gltf.scene.traverse(o=>original.push(o));model.traverse(o=>cloned.push(o));
 // SkeletonUtils creates a new Skeleton for every SkinnedMesh, even when
 // all garments shared one rig in the GLB. Keep that sharing within this
 // actor: WebGLObjects then updates/uploads its bone palette only once
 // per frame. Never share a live skeleton between different actors.
 const skeletons=new Map();
 for(let i=0;i<original.length;i++)if(original[i].isSkinnedMesh){
  const source=original[i].skeleton,mesh=cloned[i],shared=skeletons.get(source);
  if(shared){mesh.skeleton.dispose();mesh.skeleton=shared;}
  else{
   skeletons.set(source,mesh.skeleton);
   retainUnchangedNpcPalette(mesh.skeleton);
  }
 }
 const uuids=new Map(original.map((o,i)=>[o.uuid,cloned[i].uuid]));
 // GLTFLoader uses UUIDs for unnamed animation targets. A cloned rig has
 // new UUIDs, so remap those tracks while sharing name-based clips unchanged.
 const animations=gltf.animations.map(clip=>{
  const target=t=>uuids.get(t.name.split('.')[0]);
  if(!clip.tracks.some(target))return clip;
  const copy=clip.clone();for(const track of copy.tracks){const id=target(track);if(id)track.name=id+track.name.slice(track.name.indexOf('.'));}
  return copy;
 });
 return {model,animations};
}
// Measure the exact posed vertices, but let input/render tasks run between
// short slices. This work runs when a nearby identity first loads, outside
// the normal animation budget; a synchronous full skin scan stalls play.
// The detached model cannot animate until this preparation is complete.
export async function measureAvatarBounds(model,{cancelled=()=>false,maxSliceMs=3,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0))}={}){
 if(cancelled())return null;
 model.updateWorldMatrix(true,true);
 const bounds=new THREE.Box3(),point=new THREE.Vector3(),meshes=[];
 model.traverse(o=>{if(o.geometry?.attributes.position)meshes.push(o);});
 let sliceStart=performance.now(),batch=0;
 for(const mesh of meshes){
  if(mesh.isInstancedMesh){if(!mesh.boundingBox)mesh.computeBoundingBox();bounds.union(mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld));continue;}
  const positions=mesh.geometry.attributes.position;
  for(let i=0;i<positions.count;i++){
   if(mesh.isMesh)mesh.getVertexPosition(i,point);else point.fromBufferAttribute(positions,i);
   bounds.expandByPoint(point.applyMatrix4(mesh.matrixWorld));
   if(++batch===128){
    batch=0;if(cancelled())return null;
    if(performance.now()-sliceStart>=maxSliceMs){await yieldTask();if(cancelled())return null;sliceStart=performance.now();}
   }
  }
 }
 return bounds;
}
function pruneVillageTemplates(){
 clearTimeout(templateIdleTimer);templateIdleTimer=null;
 const now=performance.now(),idle=[...villageTemplates.values()].filter(e=>e.users===0&&e.gltf).sort((a,b)=>a.used-b.used);
 while(idle.length>2||idle.length&&now-idle[0].idleSince>=templateIdleMs){
  const e=idle.shift();villageTemplates.delete(e.file);releaseAvatarScene(e.gltf.scene);
 }
 if(idle.length){
  templateIdleTimer=setTimeout(pruneVillageTemplates,Math.max(1,templateIdleMs-(now-idle[0].idleSince)));
  templateIdleTimer?.unref?.(); // Node tests must not be held open by an idle resource.
 }
}
// Template pipeline state for the loading screen; no geometry inspection.
export function avatarPreparationStats(){
 const items=[...villageTemplates.values()].filter(item=>!item.gltf).map(item=>({file:item.file,stage:item.stage}));
 const seen=new Set(items.map(item=>item.file));
 for(const job of pending.values())if(!seen.has(job.file))items.push({file:job.file,stage:'Download'});
 return {pendingCount:items.length,pending:items.slice(0,5)};
}
function releaseVillageTemplate(item){
 if(!item)return;
 item.users=Math.max(0,item.users-1);item.used=++templateClock;
 if(!item.users)item.idleSince=performance.now();
 pruneVillageTemplates();
}
async function parseResidentAvatar(bytes,compact){
 let timer,expired=false;
 const parsing=parseAvatar(bytes.slice(0),undefined,{compact}).then(gltf=>{
  if(expired){releaseAvatarScene(gltf.scene);throw Error('Verspätetes Personenmodell');}return gltf;
 });
 try{return await Promise.race([parsing,new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('Zeitlimit beim Dekodieren des Personenmodells'));},45000);})]);}
 finally{clearTimeout(timer);}
}
async function acquireVillageTemplate(entry,u){
 let item=villageTemplates.get(entry.file);
 if(!item){
  item={file:entry.file,users:0,used:++templateClock,gltf:null,resources:null,stage:'Download',transfer:{disposed:false}};
  villageTemplates.set(entry.file,item);
  // Keep the resident crowd at 1K even on desktop. Decoding the complete
  // 2K wardrobe for each identity can exhaust the tab during map warm-up.
  // Custom models retain their authored dimensions.
  item.promise=requestModel(entry,item.transfer)
   .then(bytes=>{item.stage='Dekodier-Warteschlange';return worldAvatarWork(()=>{item.stage='Dekodieren';return parseResidentAvatar(bytes,!entry.customNpc);});})
   .then(gltf=>{item.stage='Vorlage bereit';item.gltf=gltf;item.resources=sceneResources(gltf.scene);return gltf;})
   .catch(error=>{if(villageTemplates.get(entry.file)===item)villageTemplates.delete(entry.file);throw error;});
 }
 if(u)u.realisticLoad=item;
 item.users++;item.used=++templateClock;
 try{await item.promise;return item;}catch(error){releaseVillageTemplate(item);throw error;}
}
const allParts=new Set(Object.values(OUTFIT_PARTS).flat());
function meshLabel(o){
 for(let n=o;n;n=n.parent){
  if(allParts.has(n.name))return n.name;
  const clean=n.name?.replace(/(?:[._]\d+)+$/,'');
  if(allParts.has(clean))return clean;
 }
 return o.name||'';
}
// Two inside hem strips in this revision of Emma's white shirt intersect
// the outer cloth during idle and turns. Fit just those UV islands inward
// once per shared geometry. Leave skin indices, weights and exterior intact.
const fittedShirts=new WeakSet();
export function fitShirtLining(asset,parts){
 if(asset.file!=='emma_casual.glb'||asset.sha!=='17f922a84643c38dee8771f9613d6c883672f539'||asset.customNpc)return;
 const geometry=parts.find(p=>p.label==='Top_shirt')?.mesh.geometry;
 if(!geometry||fittedShirts.has(geometry))return;
 const {position,normal,uv}=geometry.attributes;
 if(position?.count!==1154||normal?.count!==1154||uv?.count!==1154)return;
 const lining=[];
 for(let i=0;i<position.count;i++){
  const v=uv.getY(i);
  if(position.getY(i)<1.05&&(v<.058||v>.512&&v<.559))lining.push(i);
 }
 if(lining.length!==98)return;
 const n=new THREE.Vector3();
 for(const i of lining){
  const scale=uv.getY(i)<.058?.946:.86;
  position.setXYZ(i,position.getX(i)*scale,position.getY(i),position.getZ(i)*scale);
  n.fromBufferAttribute(normal,i);n.y*=scale;n.normalize();
  normal.setXYZ(i,n.x,n.y,n.z);
 }
 position.needsUpdate=normal.needsUpdate=true;fittedShirts.add(geometry);
}
function prepareMaterials(model,shared=false){
 const parts=[],originals=new Set(),morphMeshes=[];
 let skins=0;
 model.traverse(o=>{
  if(!o.isMesh)return;
  if(o.isSkinnedMesh){skins++;o.frustumCulled=false;}
  o.castShadow=true;o.receiveShadow=true;o.raycast=()=>{};
  const label=meshLabel(o),arr=Array.isArray(o.material)?o.material:[o.material];
  const materials=arr.map(src=>{
   originals.add(src);const m=src.clone();
   // Keep the shipped color, normal, roughness, AO and transparency maps.
   if(m.isMeshStandardMaterial){
    if(shared)m.onBeforeCompile=skipZeroNpcLight;
    m.metalness=0;
    if(/^Hair/.test(label)){m.roughness=.78;if(m.map){m.alphaTest=Math.max(m.alphaTest||0,.3);m.side=THREE.DoubleSide;}}
    else if(/^(Body|Skin)/.test(label)){m.roughness=m.roughnessMap?1:.55;}
   }
   return m;
  });
  o.material=Array.isArray(o.material)?materials:materials[0];
  parts.push({mesh:o,label,materials,base:materials.map(m=>m.color?.clone())});
  if(o.morphTargetDictionary&&o.morphTargetInfluences)morphMeshes.push(o);
 });
 if(!shared)for(const m of originals)m.dispose();
 if(!skins)throw Error('Avatar besitzt kein animierbares Skelett');
 return {parts,morphMeshes};
}
function applyAppearance(r,look){
 const available=new Set(r.parts.map(p=>p.label)),{top,visible}=outfitParts(r.beachOutfit?'tee':look.top,available);
 for(const p of r.parts){
  if(!look.model.customNpc&&!look.model.customPlayer&&allParts.has(p.label))p.mesh.visible=visible.has(p.label);
  for(let i=0;i<p.materials.length;i++){
   const m=p.materials[i];if(!m.color||!p.base[i])continue;
   m.color.copy(p.base[i]);
   if(r.beachOutfit||look.model.customNpc||look.model.customPlayer)continue;
   if(p.label==='Trousers')m.color.multiply(new THREE.Color(look.trousers));
   else if(look.tint&&/^(Outfit_|Top_)/.test(p.label)){
    m.color.multiply(new THREE.Color(look.tint));
    if(p.label.startsWith('Outfit_'))m.color.multiplyScalar(1.5);
   }
  }
 }
 r.pivot.scale.setScalar(look.height/r.nativeHeight);r.height=look.height;r.look=look;
 r.outfit=r.beachOutfit?'swim':top;
}
const clipKey=name=>name.toLowerCase().replace(/[^a-z0-9]+/g,'');
function findClip(animations,id){return animations.find(c=>clipKey(c.name)===id);}
// The route controls world translation. Keep vertical hip motion and skeletal
// rotations, but remove horizontal root/hip displacement and its loop seam.
export function stabilizePatrolClip(source,model){
 const clip=source.clone();model.updateMatrixWorld(true);
 for(const track of clip.tracks){
  if(!track.name.endsWith('.position')||track.getValueSize()!==3)continue;
  const name=track.name.slice(0,-9),node=THREE.PropertyBinding.findNode(model,name);
  if(!node||!(node===model||/(?:hips?|pelvis|root|armature)$/i.test(node.name)))continue;
  const matrix=new THREE.Matrix3().setFromMatrix4(node.parent?.matrixWorld||new THREE.Matrix4());
  if(Math.abs(matrix.determinant())<1e-12)continue;
  const inverse=matrix.clone().invert(),base=node.position.clone(),v=new THREE.Vector3();
  const values=track.values,first=new THREE.Vector3().fromArray(values,0).sub(base).applyMatrix3(matrix);
  const last=new THREE.Vector3().fromArray(values,values.length-3).sub(base).applyMatrix3(matrix);
  const span=track.times[track.times.length-1]-track.times[0];
  for(let i=0;i<track.times.length;i++){
   v.fromArray(values,i*3).sub(base).applyMatrix3(matrix);
   const phase=span>0?(track.times[i]-track.times[0])/span:0;
   v.set(0,v.y-(last.y-first.y)*phase,0).applyMatrix3(inverse).add(base).toArray(values,i*3);
  }
 }
 return clip;
}

// Name-bound animations from the same resident template share an identical
// neutral rig. Bake the in-place clip once; each avatar still gets independent
// mixer actions, clocks, bones and pose overlays. UUID-remapped tracks belong
// to their individual clone and must never be reused across two avatars.
export function residentPatrolClip(source,model,template=null){
 if(!template||!template.gltf.animations.includes(source))return stabilizePatrolClip(source,model);
 const cache=template.patrolClips??(template.patrolClips=new WeakMap());
 let clip=cache.get(source);
 if(!clip){clip=stabilizePatrolClip(source,model);cache.set(source,clip);}
 return clip;
}

// Bake one in-place running stride from the avatar's own idle skeleton.
// Coordinates are measured after the avatar's facing correction, before
// world placement. No IK, geometry scans or extra mixer run during play.
export function buildSprintClip(model,stride=3.3){
 const bones={};
 model.updateWorldMatrix(true,true);
 model.traverse(b=>{if(b.isBone)bones[b.name.replace(/^mixamorig:?/i,'')]=b;});
 const sides=['Left','Right'];
 if(!bones.Hips||!bones.Spine1||!bones.Spine2||
    sides.some(s=>['UpLeg','Leg','Foot','ToeBase','Arm','ForeArm','Hand'].some(k=>!bones[s+k])))return null;
 const pos=b=>new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
 const rotation=b=>new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(b.matrixWorld));
 const duration=.57,frames=20,times=Array.from({length:frames+1},(_,i)=>duration*i/frames);
 const tracks=[],animated=new Set();
 function turn(bone,sample){
  const values=[];
  for(let i=0;i<frames;i++)sample(i).toArray(values,4*i);
  values.push(...values.slice(0,4));animated.add(bone);
  tracks.push(new THREE.QuaternionKeyframeTrack(bone.name+'.quaternion',times,values));
 }
 // Aim the *authored* segment, including any nonstandard bone axes.
 function segment(bone,child){
  const from=pos(child).sub(pos(bone)).normalize(),q=rotation(bone);
  return (x,y,z)=>new THREE.Quaternion().setFromUnitVectors(from,new THREE.Vector3(x,y,z).normalize()).multiply(q);
 }
 const hip=bones.Hips,spine=bones.Spine1;
 const up=new THREE.Vector3(0,1,0),right=new THREE.Vector3(1,0,0);
 const core=Array.from({length:frames},(_,i)=>new THREE.Quaternion().setFromAxisAngle(up,.12*Math.cos(i*Math.PI/10))
  .multiply(new THREE.Quaternion().setFromAxisAngle(right,-.20)));
 const spineParent=rotation(spine.parent).invert(),upright=rotation(spine);
 turn(spine,i=>spineParent.clone().multiply(core[i]).multiply(upright));
 if(bones.Head){
  const neck=rotation(bones.Head.parent),head=rotation(bones.Head);
  turn(bones.Head,i=>neck.clone().invert().multiply(core[i].clone().invert().slerp(new THREE.Quaternion(),.25)).multiply(head));
 }
 // A stride covers 3.3 m at the Free World sprint speed. During ground
 // contact the foot travels backwards at 5.8 m/s, followed by toe-off,
 // heel recovery, knee drive and contact on the opposite leg.
 const travel=[-.28,-.115,.05,.215,.38,.50,.57,.56,.47,.35,.21,.08,-.05,-.16,-.26,-.34,-.40,-.45,-.46,-.405];
 const lift=[0,0,0,.023,.070,.145,.265,.37,.45,.50,.51,.49,.45,.40,.34,.27,.20,.14,.088,.035];
 const toe=[.45,.58,.62,.83,1.08,1.25,1.37,1.4,1.34,1.26,1.14,1.04,.94,.86,.75,.63,.49,.37,.30,.34];
 const bob=[-.069,-.101,-.104,-.076,-.026,.018,.036,.034,.01,-.025];
 const toHip=new THREE.Matrix3().setFromMatrix4(hip.parent.matrixWorld).invert(),heights=[];
 for(let i=0;i<=frames;i++)new THREE.Vector3(0,bob[i%10],0).applyMatrix3(toHip).add(hip.position).toArray(heights,i*3);
 tracks.push(new THREE.VectorKeyframeTrack(hip.name+'.position',times,heights));
 for(const [index,s] of sides.entries()){
  const thigh=bones[s+'UpLeg'],shin=bones[s+'Leg'],foot=bones[s+'Foot'],arm=bones[s+'Arm'],fore=bones[s+'ForeArm'];
  const thighQ=segment(thigh,shin),shinQ=segment(shin,foot),footQ=segment(foot,bones[s+'ToeBase']);
  const upperQ=segment(arm,fore),lowerQ=segment(fore,bones[s+'Hand']);
  const a=pos(thigh).distanceTo(pos(shin)),b=pos(shin).distanceTo(pos(foot));
  if(a<.1||b<.1)return null;
  const h=pos(thigh).y-pos(foot).y,side=Math.sign(pos(thigh).x-pos(hip).x)||1;
  const high=[],low=[],ankle=[],elbow=[],hand=[];
  for(let i=0;i<frames;i++){
   const j=(i+10*index)%frames,z=travel[j]*stride/3.3,y=h+bob[j%10]-lift[j];
   const reach=Math.min(a+b-.002,Math.hypot(y,z)),angle=Math.atan2(-z,y);
   const upper=angle+Math.acos(THREE.MathUtils.clamp((a*a+reach*reach-b*b)/(2*a*reach),-1,1));
   const lower=angle-Math.acos(THREE.MathUtils.clamp((b*b+reach*reach-a*a)/(2*b*reach),-1,1));
   high.push(thighQ(-side*.04,-Math.cos(upper),-Math.sin(upper)));
   low.push(shinQ(side*.02,-Math.cos(lower),-Math.sin(lower)));
   ankle.push(footQ(side*.08,-Math.sin(toe[j]),-Math.cos(toe[j])));
   const swing=-.25-.71*Math.cos((j+2)*Math.PI/10),bend=swing+1.37+.20*Math.sin(j*Math.PI/10);
   elbow.push(upperQ(side*.14,-Math.cos(swing),-Math.sin(swing)));
   hand.push(lowerQ(-side*.21,-Math.cos(bend),-Math.sin(bend)));
  }
  const pelvis=rotation(thigh.parent).invert(),shoulder=rotation(arm.parent).invert();
  turn(thigh,i=>pelvis.clone().multiply(high[i]));
  turn(shin,i=>high[i].clone().invert().multiply(low[i]));
  turn(foot,i=>low[i].clone().invert().multiply(ankle[i]));
  turn(arm,i=>shoulder.clone().multiply(core[i].clone().invert()).multiply(elbow[i]));
  turn(fore,i=>elbow[i].clone().invert().multiply(hand[i]));
 }
 // Keep the posed shoulders, hands and fingers while the walk fades out.
 for(const b of Object.values(bones))if(!animated.has(b))tracks.push(new THREE.QuaternionKeyframeTrack(b.name+'.quaternion',[0],b.quaternion.toArray()));
 return new THREE.AnimationClip('FreeWorldSprint',duration,tracks);
}

const uModel=root=>root.userData.character?.model;
export function updateRealistic(root,a,options){
 const r=root?.userData?.realistic;if(!r)return false;
 const look=resolveRocketboxLook(a,options);if(r.look.model.customNpc&&uModel(root)===a.model){applyAppearance(r,{...look,model:r.look.model});root.userData.character=a;return true;}
 if(look.model.file!==r.look.model.file)return false;
 applyAppearance(r,look);root.userData.character=a;return true;
}
export function prepareRealistic(root,a,options,studio=false){
 if(typeof window==='undefined')return;
 const u=root.userData;if(u.disposed||u.realistic||u.realisticStatus==='loading')return;
 u.realisticStatus='loading';u.realisticError='';u.realisticProgress=null;u.realisticStage='Manifest';u.realisticLoad=null;u.body.visible=!u.originalOnly&&!!u.lowDetail&&!studio;
 const standardLook=resolveRocketboxLook(a,options);
 const load=async(forceStandard=false)=>{
  let look=standardLook;
  let model=null,template=null,bytes=null;
  try{
   if(u.villageNpc&&!u.arenaStandard&&!u.beachOutfit&&!forceStandard){
    const entries=await villageNpcOverrides();
    if(!entries&&u.originalOnly)throw Error('NPC-Verzeichnis konnte nicht geladen werden');
    const entry=entries&&selectVillageNpcOverride(entries,a.model,u.specialEvent,u.npcAddon);
    if(entry)look={...standardLook,model:{...entry,customNpc:true}};
   }
   if(u.disposed)return;
   if(u.npcAddon===26&&look.model.scope!=='village-addon')throw Error('Zusätzliches NPC-Modell wird erneut geladen');
   if(u.villageNpc){
    try{template=await acquireVillageTemplate(look.model,u);}catch(e){if(!look.model.customNpc||u.originalOnly||u.npcAddon)throw e;u.customNpcError=String(e.message||e).slice(0,280);console.warn('Optional NPC failed:',u.customNpcError);look=standardLook;template=await acquireVillageTemplate(look.model,u);}
   }else{u.realisticStage='Download';bytes=await requestModel(look.model,u);}
   u.realisticLoad=null;u.realisticStage='Rig-Warteschlange';
   const attach=async()=>{
   u.realisticStage='Rig und Texturen';
   if(u.disposed){releaseVillageTemplate(template);template=null;return;}
   let animations;
   if(template)({model,animations}=cloneVillageTemplate(template.gltf));
   else{const gltf=await parseResidentAvatar(bytes,undefined);model=gltf.scene;animations=gltf.animations;}
   if(u.disposed){releaseAvatarScene(model,template?.resources);releaseVillageTemplate(template);return;}
   const {parts,morphMeshes}=prepareMaterials(model,!!template);
   fitShirtLining(look.model,parts);
   let idle=findClip(animations,'idle'),walk=findClip(animations,'walk');
   if(!idle||!walk)throw Error('Bewegungsanimationen fehlen');
   // All world-driven avatars (including players) use in-place gait.
   // Strip horizontal root motion while preserving vertical gait and bones.
   idle=residentPatrolClip(idle,model,template);walk=residentPatrolClip(walk,model,template);
   const mixer=new THREE.AnimationMixer(model),actions={idle:mixer.clipAction(idle),walk:mixer.clipAction(walk)};
   for(const id of ['run','crouch','crouchwalk']){let clip=findClip(animations,id);if(clip){clip=residentPatrolClip(clip,model,template);actions[id]=mixer.clipAction(clip);}}
   if(u.hotelNpc){
    const wave=findClip(animations,'wave');
    if(wave){
     const tracks=wave.tracks.filter(t=>isGreetingTrack(t.name)).map(t=>t.clone());
     if(tracks.length){
      const clip=new THREE.AnimationClip('HotelGreeting',wave.duration,tracks);
      actions.greeting=mixer.clipAction(clip).setLoop(THREE.LoopOnce,1);
      actions.greeting.clampWhenFinished=true;
     }
    }
   }
   actions.idle.play();mixer.update(0);model.updateMatrixWorld(true);
   // All shipped garments use the same body. Fit uniformly rather than distorting proportions.
   let bounds=u.villageNpc?villageBounds.get(look.model.file):null;
   if(!bounds){
    bounds=await measureAvatarBounds(model,{cancelled:()=>u.disposed});
    if(!bounds||u.disposed){releaseAvatarScene(model,template?.resources);releaseVillageTemplate(template);return;}
    if(u.villageNpc&&!bounds.isEmpty()&&Number.isFinite(bounds.min.y)&&Number.isFinite(bounds.max.y)){
     villageBounds.set(look.model.file,bounds);
     if(villageBounds.size>24)villageBounds.delete(villageBounds.keys().next().value);
    }
   }
   const size=bounds.getSize(new THREE.Vector3());
   if(bounds.isEmpty()||!Number.isFinite(size.y)||size.y<(look.model.customNpc?.05:1.1)||size.y>(look.model.customNpc?100:2.5))throw Error('Ungültige Modellgröße');
   const center=bounds.getCenter(new THREE.Vector3());
   const offset=new THREE.Group();offset.position.set(-center.x,-bounds.min.y,-center.z);offset.add(model);
   const pivot=new THREE.Group();pivot.rotation.y=Math.PI;pivot.add(offset);
   if(!studio&&!u.hotelNpc&&!actions.run){
    // Bake once per resident GLB, never on a gunshot or during animation.
    if(template&&template.sprint===undefined)template.sprint=buildSprintClip(model,npcStride);
    const run=template?template.sprint:buildSprintClip(model);
    if(run)actions.run=mixer.clipAction(run);
   }
   let gaitPlan=null;
   if(u.villageNpc){
    if(typeof Worker!=='undefined'&&typeof window!=='undefined'){
     // Return from the idle measurement to the actual bind transforms.
     mixer.stopAllAction();
     gaitPlan=buildNpcGaitPlan(model,idle,walk,actions.run?.getClip());
     actions.idle.play();mixer.update(0);
    }
    actions.walk.setEffectiveWeight(0).setEffectiveTimeScale(0).play();
    actions.run?.setEffectiveWeight(0).setEffectiveTimeScale(0).play();
   }
   const r={pivot,model,mixer,actions,current:actions.idle,parts,morphMeshes,nativeHeight:size.y,height:size.y,look,time:0,greetingActive:false,template,gaitPlan};
   // Fit the clone only after caching the original identity's neutral bounds.
   if(u.villageNpc&&u.beachOutfit&&fitBeachOutfit(parts,look.model,u.beachOutfit))r.beachOutfit=u.beachOutfit;
   applyAppearance(r,look);
   if(u.villageNpc||root.worldAssetOwner){
    u.realisticStage='GPU-Vorbereitung';
    await prepareImportedWorldModel(pivot,root,()=>!u.disposed);
    if(u.disposed){releaseAvatarScene(model,template?.resources);releaseVillageTemplate(template);return;}
   }
   root.add(pivot);u.realistic=r;
   // The old unconditional frustumCulled=false submits even off-camera
   // skinned geometry. Use a generous whole-avatar animated bound instead
   // of the bind-pose bound; no per-frame skinned vertex scan is required.
   if(u.villageNpc){
    root.updateWorldMatrix(true,true);
    const radius=Math.max(look.height*1.8,size.length()*look.height/size.y);
    for(const {mesh} of parts)if(mesh.isSkinnedMesh){
     const transform=mesh.matrixWorld.clone().invert().multiply(root.matrixWorld);
     mesh.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,look.height*.5,0),radius).applyMatrix4(transform);
     mesh.frustumCulled=true;
    }
   }
   model=null;template=null;
   u.body.visible=false;releaseFallbackVisuals(root);u.body.traverse(o=>{if(o.isMesh)o.raycast=()=>{};});
   u.realisticStatus='ready';u.realisticStage='';u.realisticLoad=null;u.realisticSource=look.model.customNpc?'licensed-custom':look.model.customPlayer?'player-pack':'Rocketbox';u.realisticFailures=0;u.realisticRetryAt=0;
   };
   if(u.villageNpc||root.worldAssetOwner)await worldAvatarWork(attach);else await attach();
  }catch(e){
   if(model)releaseAvatarScene(model,template?.resources);
   releaseVillageTemplate(template);
   if(!u.disposed&&look.model.customNpc&&!u.originalOnly&&!u.npcAddon){u.customNpcError=String(e.message||e).slice(0,280);console.warn('Optional NPC incompatible, using Rocketbox:',u.customNpcError);return load(true);}
   if(!u.disposed){
    u.realisticStatus='fallback';u.realisticStage='';u.realisticLoad=null;u.realisticError=e?.name==='AbortError'?'Download-Zeitlimit erreicht; Modell wird im Spiel erneut versucht':String(e?.message||e).slice(0,280);
    u.realisticFailures=(u.realisticFailures||0)+1;
    u.realisticRetryAt=performance.now()+Math.min(60000,5000*2**Math.min(4,u.realisticFailures-1));
    u.body.visible=!u.originalOnly&&!studio;console.warn('Second Live Avatar:',look.model.file,u.realisticError);
   }
  }
 };
 // Kick off bounded streaming immediately. Only completed original bytes
 // enter the serial world avatar work queue, so one slow person no longer
 // blocks every other nearby NPC behind it.
 u.realisticTimer=setTimeout(load,80);
}
// Keep both loops alive; a short stop does not reset the walk phase or stack fades.
export function animateRealistic(root,dt,moving,stance){
 const u=root.userData,r=u.realistic;if(!r)return false;
 // Native run takes precedence over the fitted sprint. Use a faster walk only for incompatible rigs.
 const crouch=stance==='crouch',sprint=stance==='sprint'&&moving;
 const delta=Math.max(0,Math.min(dt,.1));
 if(u.villageNpc){
  advanceVillageGait(r,dt,moving,u.villagePlayback||1,sprint?u.villageSprintSpeed||4:0);
  if(u.nameTag)u.nameTag.position.y=r.height+.17;
  return true;
 }
 const action=crouch?(moving?(r.actions.crouchwalk||r.actions.crouch||r.actions.walk):(r.actions.crouch||r.actions.idle)):moving?(sprint?(r.actions.run||r.actions.walk):r.actions.walk):r.actions.idle;
 if(action!==r.current){
  const last=r.current;
  action.reset();
  // Walk starts at passing, sprint starts just before that same support.
  if((action===r.actions.run&&last===r.actions.walk)||(action===r.actions.walk&&last===r.actions.run)){
   const shift=action===r.actions.run?.09:-.09;
   action.time=((last.time/last.getClip().duration+shift+1)%1)*action.getClip().duration;
  }
  action.setEffectiveWeight(1).play().crossFadeFrom(last,action===r.actions.run||last===r.actions.run?.15:.22,false);r.current=action;
 }
 action.setEffectiveTimeScale(action===r.actions.walk?(u.hotelNpc?(u.patrolPlayback||1):u.villageNpc?(u.villagePlayback||1):sprint?1.6:crouch?.65:1):1);
 // A separately weighted upper-body wave leaves the native walk cycle running.
 const greeting=r.actions.greeting,remaining=u.hotelGreeting||0;
 if(greeting){
  if(remaining>0){
   if(!r.greetingActive){greeting.reset().setDuration(1.7).play();r.greetingActive=true;}
   greeting.setEffectiveWeight(2*Math.max(0,Math.min(1,(1.7-remaining)*6+.1,remaining*5)));
  }else if(r.greetingActive){greeting.stop();r.greetingActive=false;}
 }
 r.mixer.update(delta);r.time+=delta;
 const phase=r.time%4.7,blink=Math.max(0,1-Math.abs(phase-.11)/.11);
 for(const m of r.morphMeshes)for(const key of ['eyeBlinkLeft','eyeBlinkRight']){
  const i=m.morphTargetDictionary[key];if(i!==undefined)m.morphTargetInfluences[i]=blink;
 }
 if(u.nameTag)u.nameTag.position.y=r.height+.17;
 return true;
}
export function disposeRealistic(root){
 const u=root.userData;u.disposed=true;clearTimeout(u.realisticTimer);releaseFallbackVisuals(root);
 const r=u.realistic;if(!r)return;
 r.mixer.stopAllAction();r.mixer.uncacheRoot(r.model);
 releaseAvatarScene(r.model,r.template?.resources);releaseVillageTemplate(r.template);r.pivot.removeFromParent();u.realistic=null;
}
