import * as THREE from 'three';
import {loadVerifiedModel,prepareImportedWorldModel} from './model_texture_loader.js';
import {startupFetch} from './startup_assets.js';
import {snowSurface} from './street_finish.js';

const base='/assets/polyhaven/world-models/';
const beds={'park-central':'park-blue-hydrangea','park-country':'park-lavender-clump','park-east':'park-tulip-cluster'};
export const parkBedModel=row=>beds[row.id];
const lawn=.0375; // Top of the slab in PublicParks.build.

// All poses are relative to the selected parcel or a damageable fixture.
// Keep the original root transform, including buried stems and mesh quantization.
export function parkPlacements(row){
 const models=new Map();
 function add(key,part,x,y,z,yaw=0,scale=1){
  if(!models.has(key))models.set(key,[]);
  const pose=new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(scale,scale,scale)).setPosition(x,y,z);
  models.get(key).push({part,pose});
 }
 for(const part of row.colliders){
  const [[bx,by,bz],[w,,d]]=part.bounds,x=bx+w/2,z=bz+d/2;
  if(part.type==='glass-bus-shelter'){
   add(part.type,part,...part.position,part.yaw);
  }else if(part.model==='park-bench'){
   // Authored bounds in Z are [-.376,.308]. The back is on the -Z side.
   add('park-bench',part,x+.034*part.side,by+lawn+.014,z,part.side*Math.PI/2);
  }else if(part.type==='picnic-table'){
   add('park-picnic-table',part,x-.0155,by+lawn+.038,z);
  }else if(part.type==='rowan'){
   add('park-rowan',part,x,by+lawn,z,part.id.endsWith('-1')?2.16:-.51);
  }else if(part.type==='planter'&&parkBedModel(row)){
   const key=parkBedModel(row),tulips=key==='park-tulip-cluster';
   const count=tulips?3:4,step=tulips?.59:1.24;
   for(let i=0;i<count;i++){
    const phase=i*2.39+z;
    add(key,part,x+(i-(count-1)*.5)*step,by+.296,z+.022*Math.sin(phase),
        tulips?phase:i*Math.PI+.08*Math.sin(phase),tulips?1:.94+.036*Math.cos(phase));
   }
  }
 }
 if(row.id==='park-west'){
  const [[x,y,z],[,,d]]=row.bounds;
  // Leave the two narrow entrance beds low. No solid boxes for flowers.
  for(const [u,v,yaw] of [[3.25,1.14,.28],[4.13,1.28,1.8],[3.8,d-1.04,-.7]])
   add('park-lavender-clump',null,x+u,y+lawn,z+v,yaw);
 }
 return models;
}

// One decode per original, including simultaneous requests from separate
// parks. Release shared GPU resources only after the last group is gone.
export class ModelBank {
 constructor(snowCover){
  this.snowCover=snowCover;this.models=new Map();
 }
 load(key){
  if(!this.models.has(key))this.models.set(key,this.read(key));
  return this.models.get(key);
 }
 async read(key){
  this.manifest??=startupFetch(base+'manifest.json',r=>r.json(),{maxBytes:2*1024*1024});
  const manifest=await this.manifest;
  const record=manifest.format==='world-models-v1'&&manifest.files?.find(f=>f.file===key+'-png.glb');
  if(!record)throw Error('Originalmodell fehlt im Build: '+key);
  const {scene}=await loadVerifiedModel(base,record,manifest.compressed_files,{reliable:true});
  const meshes=[],materials=new Set();
  scene.updateMatrixWorld(true);
  scene.traverse(m=>{
   if(!m.isMesh)return;
   meshes.push(m);
   if(!materials.has(m.material)){
    materials.add(m.material);
    const leaf=key.startsWith('park-')&&key!=='park-bench'&&key!=='park-picnic-table';
    if(m.material.transparent){m.material.depthWrite=false;m.material.forceSinglePass=true;}
    else if(m.material.isMeshStandardMaterial)snowSurface(m.material,this.snowCover,leaf?'leaf':'ground');
   }
  });
  if(!meshes.length)throw Error('Leeres Modell: '+key);
  return meshes;
 }
 dispose(){
  for(const job of this.models.values())job.then(meshes=>{
   const resources=new Set();
   for(const {geometry,material} of meshes){
    resources.add(geometry);resources.add(material);
    for(const t of Object.values(material))if(t?.isTexture)resources.add(t);
   }
   for(const item of resources){item.dispose();if(item.isTexture)item.image?.close?.();}
  },()=>{});
  this.models.clear();this.manifest=null;
 }
}

export async function installPark(view,group,row){
 const alive=()=>group.parent===view.root;
 const batches=new Map(),staging=new THREE.Group();
 const plans=Array.from(parkPlacements(row));
 const originals=await Promise.all(plans.map(([key])=>view.parkModels.load(key)));
 if(!alive())return;
 plans.forEach(([key,placements],i)=>{
  const parts=placements.map(p=>p.part);
  for(const source of originals[i]){
   const mesh=new THREE.InstancedMesh(source.geometry,source.material,parts.length);
   mesh.name=key;mesh.receiveShadow=true;mesh.castShadow=!source.material.transparent;
   const matrix=new THREE.Matrix4();
   placements.forEach(({pose},j)=>mesh.setMatrixAt(j,matrix.multiplyMatrices(pose,source.matrixWorld)));
   // Compile the actual damage variant and enclose even currently broken
   // fixtures, so that a later repair works without changing the bounds.
   if(parts.some(p=>p?.id)){mesh.setColorAt(0,new THREE.Color());mesh.instanceColor.array.fill(1);}
   mesh.computeBoundingSphere();
   batches.set(mesh,parts);staging.add(mesh);
  }
 });
 if(!batches.size)return;
 await prepareImportedWorldModel(staging,group,alive);
 if(!alive()){for(const mesh of batches.keys())mesh.dispose();return;}
 for(const [mesh,parts] of batches){view.batch(mesh,parts);group.add(mesh);}
 view.applyImpacts();
}

// One small atlas and one draw per stop, even with both faces of the lightbox.
// All destinations come from the fitted line, including on an older save.
export function shelterInfo(row,part){
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=640;
 const c=canvas.getContext('2d'),{destination,stops}=row.platform;
 const rect=(x,y,w,h,color)=>{c.fillStyle=color;c.fillRect(x,y,w,h);};
 const label=(title,x,y,size,color,width)=>{
  c.fillStyle=color;c.font='bold '+size+'px sans-serif';c.fillText(title,x,y,width);
 };
 const disc=(x,y,r,color)=>{c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();};
 const ink='#102936',paper='#f7f5eb',jade='#12796f';
 rect(0,0,512,640,ink);c.textAlign='center';
 label(row.label,256,61,55,'#ffcb59',472);
 label('→ '+destination,256,108,38,'#e2f5ee',472);
 // Network strip behind the front glass. Highlight the current stop.
 rect(0,136,250,378,paper);rect(0,136,250,77,jade);
 label('LINIENPLAN',125,185,28,paper,226);
 c.textAlign='left';
 const routes=stops||[row.label,destination];
 rect(28,255,5,(routes.length-1)*63,jade);
 routes.forEach((name,i)=>{
  const y=255+i*63,current=row.label.endsWith(' · '+name);
  disc(30,y,11,jade);disc(30,y,7,current?'#ffc950':paper);
  label(name,52,y+6,21,current?jade:ink,185);
 });
 label('→ '+destination,20,489,19,ink,205);
 // Local waterfront poster on the narrow, two-sided illuminated panel.
 rect(256,136,256,504,'#d7eae3');
 label('HAFEN',274,207,51,ink,217);label('AM WASSER',276,243,25,jade,217);
 disc(420,354,68,'#efa64b');
 rect(256,396,256,244,jade);
 for(const [x,h] of [[256,51],[282,24],[318,72],[351,32],[460,52],[489,40]])rect(x,400-h,28,h,ink);
 for(let i=0;i<9;i++)rect(335-i*7,412+i*13,132,4,'#a1cebc');
 rect(256,530,256,110,ink);
 label('SECOND LIVE',279,572,26,paper,210);label('KÜSTENLINIEN',280,603,16,'#a1cebc',204);
 const coords=[],uv=[],index=[];
 function panel(x,y,z,w,h,yaw,u,v,du,dv){
  const first=coords.length/3;
  for(const [a,b] of [[0,0],[1,0],[1,1],[0,1]]){
   coords.push(x+Math.cos(yaw)*w*(a-.5),y+h*(b-.5),z-Math.sin(yaw)*w*(a-.5));
   uv.push((u+a*du)/512,1-(v+(1-b)*dv)/640);
  }
  index.push(first,first+1,first+2,first,first+2,first+3);
 }
 panel(.65,2.175,.747,.666,.16,0,2,2,508,124);
 panel(.825,1.34,-.562,.676,.966,0,3,139,244,372);
 for(const side of [-1,1])panel(1.95+side*.075,1.145,.06,.98,1.67,side*Math.PI/2,259,139,250,498);
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
 geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(index);
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
 const mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map}));
 mesh.rotation.y=part.yaw;mesh.position.fromArray(part.position);
 return mesh;
}
