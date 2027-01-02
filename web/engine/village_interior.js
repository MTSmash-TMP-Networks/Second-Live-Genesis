import * as THREE from 'three';
import {loadVerifiedModel,prepareImportedWorldModel} from './model_texture_loader.js';
import {startupFetch} from './startup_assets.js';
import {visibleModelBounds,hospitalModuleDoorRig,poseNativeDoors} from './model_fit.js';
import {prepareHospitalStairs} from './hospital_shell.js';
import {ServiceModelDamage,hospitalStructureDamageZones} from './service_model_damage.js';
import {bakeFurnitureAmbient} from './baked_trim.js';

const originalProps=new Map();
const worldModels='/assets/polyhaven/world-models/';
let propManifest=null,manifestJob=null;
// Both hotel startup and the entry plan already read this directory. A
// snapshot pins each original by name AND digest, even across a live update.
function validDirectory(m){return m?.format==='world-models-v1'&&Array.isArray(m.files);}
export function rememberInteriorManifest(manifest){
 if(validDirectory(manifest))propManifest=manifest;
}
async function furnitureRecord(name,hash){
 const find=m=>m?.files.find(f=>f?.file===name&&f.sha256===hash);
 let manifest=propManifest,record=find(manifest);
 if(!record){
  if(!manifestJob){
   const previous=propManifest;
   manifestJob=startupFetch(worldModels+'manifest.json',async response=>{
    const m=await response.json();
    if(!validDirectory(m))throw Error('Ungültiges Modellverzeichnis');
    return m;
   },{label:'Möbel und Krankenhaus · Modellverzeichnis',attempts:3,timeoutMs:8000,maxBytes:2*1024*1024})
    .then(m=>{if(propManifest===previous)propManifest=m;return m;})
    .finally(()=>{manifestJob=null;});
  }
  manifest=await manifestJob;
  if(find(propManifest))manifest=propManifest;
  record=find(manifest);
  if(!record)throw Error('Furniture profile mismatch: '+name);
 }
 return {record,variants:manifest.compressed_files};
}
async function originalProp(item){
 const name=item.asset+'-png.glb',key=name+':'+item.hash+(item.asset==='hospital-stairs'?':'+(item.terminal?'terminal':'continued'):'');
 if(!/^(?:prop-(?:shelf|checkout|chiller|fridge-row|workbench|wheelchair)|hospital-(?:ward|theatre|reception|corridor|corridor-doors|corridor-tee|stairs))-png\.glb$/.test(name)||!/^[a-f0-9]{64}$/.test(item.hash||''))throw Error('Invalid original furniture identity');
 if(!originalProps.has(key)){
  const promise=(async()=>{
   const {record,variants}=await furnitureRecord(name,item.hash);
   const gltf=await loadVerifiedModel(worldModels,record,variants,{reliable:true});
   const model=gltf.scene,b=visibleModelBounds(model),c=b.getCenter(new THREE.Vector3());
   if(b.isEmpty())throw Error('Empty furniture model');
   const template=new THREE.Group(),offset=new THREE.Group();
   offset.position.set(-c.x,-b.min.y,-c.z);offset.add(model);template.add(offset);
   if(item.asset==='hospital-stairs')prepareHospitalStairs(template,{continuation:!item.terminal});
   template.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=true;}});
   return template;
  })();
  originalProps.set(key,promise);
  promise.catch(()=>{originalProps.delete(key);});
 }
 return originalProps.get(key);
}
// A retained preview can outlive a failed request. Only an empty root can
// be retried, once per preparation, never from a frame or snapshot update.
function loadInterior(root,item,field,attach){
 const u=root.userData,disposed=()=>u.hospitalDisposed||u.interiorDisposed;
 function start(retry=false){
  if(disposed())return;
  delete root.retryInterior;delete u.modelError;
  u[field]=originalProp(item).then(async template=>{
   if(disposed())return;
   attach(template);
   if(retry)await prepareImportedWorldModel(root,root,()=>!disposed());
   return root;
  },error=>{
   if(!disposed())root.retryInterior=()=>start(true);
   throw error;
  }).catch(error=>{
   if(!disposed()){u.modelError=String(error.message||error);console.warn(root.name,error);}
  });
  return u[field];
 }
 start();
}
export function createOriginalInterior(item,origin=[0,0,0]){
 const root=new THREE.Group(),[b,s]=item.bounds;
 root.name='Original interior '+item.asset;root.userData.nativeInterior=true;
 root.position.set(b[0]+s[0]/2-origin[0],b[1]-origin[1],b[2]+s[2]/2-origin[2]);
 root.rotation.y=item.yaw||0;
 if(typeof window!=='undefined')loadInterior(root,item,'interiorReady',template=>root.add(template.clone(true)));
 return root;
}
// Shared render batches are built once per original asset and reused by all
// rooms with the same authored mesh layout. Never batch across a separately
// destructible object, articulated door, transparent surface or room.
const hospitalRenderBatches=new WeakMap();
const hospitalPristineMaterials=new WeakMap();
function pristineHospitalMaterial(material){
 if(!material||material.side===THREE.DoubleSide)return material;
 let copy=hospitalPristineMaterials.get(material);
 if(!copy){copy=material.clone();copy.side=THREE.DoubleSide;copy.onBeforeCompile=material.onBeforeCompile;copy.customProgramCacheKey=()=>material.customProgramCacheKey();hospitalPristineMaterials.set(material,copy);}
 return copy;
}
function batchHospitalMeshes(root,metric,template){
 const u=root.userData,owners=new Set([metric]),doors=new Set();
 for(const object of u.hospitalObjects.values())for(const node of object.nodes)owners.add(node);
 for(const door of u.hospitalDoors){doors.add(door.pivot);if(door.leaf)doors.add(door.leaf);}
 let cached=hospitalRenderBatches.get(template);
 if(!cached){cached=new Map();hospitalRenderBatches.set(template,cached);}
 const groups=new Map();
 metric.traverse(mesh=>{
  const g=mesh.geometry,m=mesh.material;
  if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.children.length||owners.has(mesh)||
     !g?.attributes.position||!m||Array.isArray(m)||m.transparent||m.transmission>0||
     mesh.customDepthMaterial||mesh.customDistanceMaterial||mesh.morphTargetInfluences||
     mesh.onBeforeRender!==THREE.Object3D.prototype.onBeforeRender||
     mesh.onAfterRender!==THREE.Object3D.prototype.onAfterRender||
     Object.keys(g.morphAttributes||{}).length)return;
  const count=g.index?.count??g.attributes.position.count;
  if(g.drawRange.start!==0||g.drawRange.count<count)return;
  const attrs=Object.entries(g.attributes).sort(([a],[b])=>a.localeCompare(b));
  if(attrs.some(([name,a])=>a.isInterleavedBufferAttribute||!a.array||
      (['position','normal','tangent'].includes(name)&&!(a.array instanceof Float32Array))))return;
  let owner=null;
  for(let n=mesh;n&&n!==root;n=n.parent){
   if(doors.has(n))return;
   if(owners.has(n)){owner=n;break;}
   if(!n.visible)return;
  }
  if(!owner)return;
  // Do not merge meshes under a door even if an independent object root was
  // encountered before its articulation pivot.
  for(let n=owner;n&&n!==root;n=n.parent)if(doors.has(n))return;
  const matrix=new THREE.Matrix4();
  for(let n=mesh;n!==owner;n=n.parent){
   if(n.matrixAutoUpdate)n.updateMatrix();
   matrix.premultiply(n.matrix);
  }
  if(matrix.determinant()<=0)return;
  const signature=JSON.stringify([m.uuid,mesh.castShadow,mesh.receiveShadow,mesh.renderOrder,mesh.layers.mask,mesh.frustumCulled,!!g.index,
      attrs.map(([name,a])=>[name,a.itemSize,a.normalized,a.array.constructor.name,a.gpuType])]);
  let list=groups.get(owner);
  if(!list){list=new Map();groups.set(owner,list);}
  if(!list.has(signature))list.set(signature,[]);
  list.get(signature).push({mesh,matrix});
 });
 let saved=0;
 for(const [owner,buckets] of groups)for(const [signature,items] of buckets){
  if(items.length<2)continue;
  // Preserve vertex attributes and the original local-to-owner transforms.
  // Cache by source geometry and transform, never by a world-space room ID.
  const key=signature+'|'+items.map(({mesh,matrix})=>mesh.geometry.uuid+':'+matrix.elements.join(',')).join('|');
  let geometry=cached.get(key);
  if(!geometry){
   const copies=[];
   try{
    for(const {mesh,matrix} of items)copies.push(mesh.geometry.clone().applyMatrix4(matrix));
    geometry=mergeGeometries(copies,false);
    if(geometry){geometry.computeBoundingSphere();geometry.computeBoundingBox();cached.set(key,geometry);}
   }catch(error){console.warn('Hospital static render batch:',error?.message||error);}
   finally{for(const g of copies)g.dispose();}
  }
  if(!geometry)continue;
  const source=items[0].mesh,batch=new THREE.Mesh(geometry,source.material);
  batch.name='Batched hospital original meshes';
  batch.castShadow=source.castShadow;batch.receiveShadow=source.receiveShadow;
  batch.renderOrder=source.renderOrder;batch.layers.mask=source.layers.mask;batch.frustumCulled=source.frustumCulled;
  batch.updateMatrix();batch.matrixAutoUpdate=false;
  owner.add(batch);
  for(const {mesh} of items)mesh.removeFromParent();
  saved+=items.length-1;
 }
 u.hospitalBatchedDraws=saved;
}

// A verified interior layout can instantiate original hospital modules
// without per-frame GLB scanning, geometry cloning or extra shadow lights.
export function createHospitalModule(item,origin){
 const root=new THREE.Group();root.name='Hospital module '+item.id;
 root.userData.nativeInterior=true;
 root.position.set(...item.position.map((v,i)=>v-origin[i]));root.rotation.y=item.yaw||0;
 root.userData.hospitalOpen=!!item.door?.open;
 root.userData.hospitalDoors=[];
 root.userData.hospitalParts=item.parts||[];root.userData.hospitalObjects=new Map();
 root.userData.hospitalStructureParts=item.structureParts||[];
 root.userData.hospitalStructureMask=null;root.userData.hospitalStructureMeshes=[];root.userData.hospitalStructureKey=null;
 root.userData.hospitalDisposed=false;
 if(typeof window==='undefined')root.userData.hospitalReady=Promise.resolve(root);
 else loadInterior(root,item,'hospitalReady',template=>{
  // Construct articulation in an unparented normalized metre frame.
  const metric=new THREE.Group();metric.add(template.clone(true));
  const doors=hospitalModuleDoorRig(metric,item.doorNames||[]);
  poseNativeDoors(doors,root.userData.hospitalOpen);
  root.userData.hospitalDoors=doors;root.add(metric);
  applyHospitalObjectStates(root);
  batchHospitalMeshes(root,metric,template);
  applyHospitalStructureStates(root);
 });
 return root;
}
export function updateHospitalModule(root,item){
 if(root.userData.hospitalDisposed)return;
 root.userData.hospitalOpen=!!item.door?.open;
 root.userData.hospitalParts=item.parts||[];
 root.userData.hospitalStructureParts=item.structureParts||[];
 applyHospitalObjectStates(root);
 applyHospitalStructureStates(root);
}
function applyHospitalObjectStates(root){
 if(!root.children.length)return;
 for(const part of root.userData.hospitalParts||[]){
  let object=root.userData.hospitalObjects.get(part.id);
  if(!object){
   const nodes=(part.nodes||[]).map(name=>root.getObjectByName(name));
   if(!nodes.length||nodes.some(n=>!n))throw Error('Missing original hospital damage object '+part.id);
   object={nodes,part};root.userData.hospitalObjects.set(part.id,object);
  }
  object.part=part;
  // Hide only the authored object root. Its original geometry/materials and
  // door articulation remain attached, so a repair restores the same model.
  for(const node of object.nodes)node.visible=(part.hp??100)>0;
 }
}
function applyHospitalStructureStates(root){
 const u=root.userData;if(u.hospitalDisposed||!root.children.length)return;
 const parts=u.hospitalStructureParts||[];
 if(!u.hospitalStructureMask){
  if(!parts.length)return;
  // Furniture and articulated leaves own their independent damage state.
  // Exclude complete named assemblies, including unnamed child meshes and
  // the extra pivots created around original hospital doors.
  const excluded=new Set();
  for(const object of u.hospitalObjects.values())for(const node of object.nodes)excluded.add(node);
  for(const door of u.hospitalDoors||[]){excluded.add(door.pivot);if(door.leaf)excluded.add(door.leaf);}
  const selectMesh=mesh=>{
   for(let node=mesh;node&&node!==root;node=node.parent)if(excluded.has(node))return false;
   return true;
  };
  // Authoritative pieces are in world coordinates. Resolve the real parent
  // transform before measuring the selected original structure.
  if(!u.hospitalStructureMeshes.length)root.traverse(o=>{
   if(!o.isMesh||!selectMesh(o))return;
   o.material=Array.isArray(o.material)?o.material.map(pristineHospitalMaterial):pristineHospitalMaterial(o.material);
   u.hospitalStructureMeshes.push(o);
  });
  // Pristine rooms need neither per-room material clones nor the two
  // damage-BVH GPU textures. Keep exact impact target meshes and install the
  // original damage shader immediately on the first actual damage event.
  if(!parts.some(part=>part.solid&&(part.hp??100)<100))return;
  root.updateWorldMatrix(true,true);
  u.hospitalStructureMask=new ServiceModelDamage(root,'hospital-module',[],{selectMesh,zoneBuilder:hospitalStructureDamageZones});
  u.hospitalStructureMeshes=u.hospitalStructureMask.meshes;
 }
 // The original module profile and stable part IDs fix the geometry for
 // this visit. Polls carrying the same HP/stage must not rebuild its BVH.
 const key=JSON.stringify(parts.map(part=>[part.id,part.hp??100,part.stage??0]));
 if(key===u.hospitalStructureKey)return;
 u.hospitalStructureMask.update(parts);u.hospitalStructureKey=key;
}
export function stepHospitalModule(root,dt){
 if(root.userData.hospitalDisposed)return;
 poseNativeDoors(root.userData.hospitalDoors,root.userData.hospitalOpen,Math.min(1,1-Math.exp(-dt*12)));
}
export function disposeHospitalModule(root){
 const u=root.userData;if(u.hospitalDisposed)return;
 u.hospitalDisposed=true;delete root.retryInterior;
 u.hospitalStructureMask?.dispose();u.hospitalStructureMask=null;
 u.hospitalStructureMeshes=[];u.hospitalStructureParts=[];u.hospitalStructureKey=null;
 u.hospitalDoors=[];u.hospitalParts=[];u.hospitalObjects?.clear();
 // Geometries, textures and untouched materials belong to originalProps
 // and other module clones. Only the private mask frees GPU resources.
 root.clear();root.removeFromParent();
}
function releaseInterior(root){
 if(root.userData.interiorReady){root.userData.interiorDisposed=true;delete root.retryInterior;}
 if(root.houseTemplate){
  const {cache,key}=root.houseTemplate;
  root.removeFromParent();
  if(--root.houseTemplate.instances)return;
  cache.delete(key);
 }
 if(!root.userData.nativeInterior)root.traverse(o=>{if(o.isMesh)o.geometry.dispose();if(o.isPointLight)o.dispose?.();});
 root.removeFromParent();
}
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Shared static furniture: dimensions and persistent IDs come from the server.
// Build details once, then batch each prop by material; no external downloads.
function grain(kind){
 const n=128,data=new Uint8Array(n*n*4);let seed=7821;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const noise=(seed/4294967296-.5)*13;
  const vein=y+.9*Math.sin(x*.035+y*.092)+.56*Math.cos(x*.023+y*.22);
  const v=kind==='wood'?208+4*Math.sin(vein*.23)+8*Math.sin(vein*1.06)+5*Math.cos(vein*2.9)+noise:
   226+noise*1.8+11*Math.cos(x*Math.PI*.5)*Math.cos(y*Math.PI*.5);
  const i=(y*n+x)*4;data.set([v,v,v,255].map(k=>Math.max(0,Math.min(255,k))),i);
 }
 const t=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t;
}
export function interiorMaterials(){
 const wood=grain('wood'),fabric=grain('fabric');
 const m=(color,roughness=.88,map=null,extra={})=>new THREE.MeshStandardMaterial({color,roughness,map,...extra});
 return {wood:m(0x886247,.83,wood),lightWood:m(0xc1a17b,.78,wood),darkWood:m(0x49372d,.85,wood),
  cream:m(0xe8e1d2,.86),metal:m(0x434a4b,.48,null,{metalness:.45}),chrome:m(0xb1b8bd,.29,null,{metalness:.62}),
  teal:m(0x527779,.96,fabric),rust:m(0x956651,.95,fabric),blue:m(0x536d90,.95,fabric),linen:m(0xe6ddca,.96,fabric),
  green:m(0x4d7851,.93),leaf:m(0x638c50,.92),soil:m(0x46362d),pot:m(0x9d7356),black:m(0x202426,.55),
  screen:m(0x17232c,.34),paper:m(0xf4e9d5,.95),red:m(0xb74d42),yellow:m(0xe1b452),orange:m(0xd48a3e),white:m(0xf3f0e7,.56),
  brown:m(0x69523c),glass:m(0x50757b,.32),shade:m(0xf1dfb9,.77,null,{emissive:0xffdb9a,emissiveIntensity:.38})};
}
// Bake the existing wood, weave and plain finishes into a single draw per
// destructible home prop. The two copies of each house share the meshes.
const homeMaterials=new WeakMap();
function homeFinish(mats){
 if(homeMaterials.has(mats))return homeMaterials.get(mats);
 const wood=mats.wood.map.image,fabric=mats.teal.map.image;
 const pixels=new Uint8Array(wood.data.length*3);
 pixels.set(wood.data);pixels.set(fabric.data,wood.data.length);pixels.fill(255,2*wood.data.length);
 const map=new THREE.DataTexture(pixels,wood.width,wood.height*3);
 map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.LinearFilter;
 map.minFilter=THREE.LinearMipmapLinearFilter;map.generateMipmaps=true;map.needsUpdate=true;
 const home={material:new THREE.MeshStandardMaterial({map,vertexColors:true,roughness:.82}),templates:new Map()};
 homeMaterials.set(mats,home);return home;
}
function maker(root,mats,home){
 const groups=new Map(),dummy=new THREE.Object3D();
 function add(geo,p,s,mat,ry=0,rz=0,rx=0){
  dummy.position.set(...p);dummy.scale.set(...s);dummy.rotation.set(rx,ry,rz);dummy.updateMatrix();
  const g=geo.index?geo.toNonIndexed():geo;g.applyMatrix4(dummy.matrix);
  if(g!==geo)geo.dispose();
  let m=mats[mat]||mats.wood;
  if(home){
   const uv=g.attributes.uv,shade=g.attributes.color,tint=new THREE.Float32BufferAttribute(new Float32Array(uv.count*3),3);
   const strip=m.map===mats.wood.map?0:m.map===mats.teal.map?1:2;
   for(let i=0;i<uv.count;i++){
    const k=shade?.getX(i)??1;
    tint.setXYZ(i,k*m.color.r,k*m.color.g,k*m.color.b);
    uv.setY(i,(strip+.04+.92*uv.getY(i))/3);
   }
   g.setAttribute('color',tint);m=home.material;
  }
  if(!home)g.deleteAttribute('color');
  if(!groups.has(m))groups.set(m,[]);groups.get(m).push(g);
 }
 const box=(p,s,m,soft=false,ry=0,rz=0,rx=0)=>add(soft?new RoundedBoxGeometry(1,1,1,home?1:2,typeof soft==='number'?soft:.08):new THREE.BoxGeometry(1,1,1),p,s,m,ry,rz,rx);
 const cyl=(p,s,m,top=1,bottom=1)=>add(new THREE.CylinderGeometry(top/2,bottom/2,1,Math.max(s[0],s[2])<.09?10:16),p,s,m);
 const ball=(p,s,m,rz=0)=>add(new THREE.SphereGeometry(.5,9,6),p,s,m,0,rz);
 // Rings in the horizontal plane. The fourth value offsets their centres
 // along the depth axis, the fifth shades undercuts in the shared atlas.
 // Reverse the progression in Y to make the inside of a hollow vessel.
 function profile(p,rings,mat,segments=20,exponent=1,closed=false){
  const vertices=[],uv=[],tint=[],index=[];
  const shape=t=>Math.sign(t)*Math.pow(Math.abs(t),exponent);
  for(const [j,[y,rx,rz,x=0,k=1]] of rings.entries())for(let i=0;i<segments;i++){
   const angle=i*Math.PI*2/segments,a=shape(Math.cos(angle)),b=shape(Math.sin(angle));
   vertices.push(x+a*rx,y,b*rz);uv.push(.5+.47*a,j/(rings.length-1));tint.push(k,k,k);
   if(j===0&&!closed)continue;
   const start=((j||rings.length)-1)*segments,u=start+i,v=start+(i+1)%segments;
   const next=j*segments+i,end=j*segments+(i+1)%segments;
   index.push(u,next,v,v,next,end);
  }
  const geo=new THREE.BufferGeometry();
  geo.setIndex(index);
  geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(tint,3));
  geo.computeVertexNormals();add(geo,p,[1,1,1],mat);
 }
 function tube(points,radius,mat,segments=8){
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
  add(new THREE.TubeGeometry(curve,segments,radius,8,false),[0,0,0],[1,1,1],mat);
 }
 // Closed upholstered pad. Compress the edge into a welt and vary the crown
 // towards the seams, with the same folds on every copy of a house kit.
 function pad(p,s,mat,tilt=0,wrinkle=.055){
  const geo=new THREE.SphereGeometry(.5,16,10),pos=geo.attributes.position;
  const power=t=>Math.sign(t)*Math.pow(Math.abs(t),.43);
  const shade=[];
  for(let i=0;i<pos.count;i++){
   const x=power(2*pos.getX(i)),y=power(2*pos.getY(i)),z=power(2*pos.getZ(i));
   const ridge=wrinkle*(Math.sin(x*11+z)*Math.cos(6*z-x*3)+.51*Math.sin(z*12+x*3));
   pos.setXYZ(i,x*.5,y*(.5+ridge*(1-Math.abs(y)**4)),z*.5);
   const v=.96+.11*y-.24*(Math.abs(y)<.025?1:0)+ridge*.85;shade.push(v,v,v);
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(shade,3));
  geo.computeVertexNormals();add(geo,p,s,mat,0,tilt);
 }

 // Each leaf has a central rib and a bent tip. The underside is a separate
 // face, so backface culling on the shared furniture material stays intact.
 function leaves(p,radius,height,count){
  const vertices=[],uv=[],index=[],shade=[];
  for(let i=0;i<count;i++)for(const facing of [1,-1]){
   const angle=i*2.4,dx=Math.cos(angle),dz=Math.sin(angle),offset=vertices.length/3;
   const lift=.48+.51*i/count,reach=1-.7*i/count;
   for(let j=0;j<=5;j++)for(let k=-1;k<=1;k++){
    const t=j/5,across=radius*k*(.015+.238*Math.sin(t*Math.PI));
    const r=radius*(.07+reach*t),y=height*(lift*t+.18*Math.sin(t*Math.PI)-.036*Math.abs(k)*Math.sin(t*Math.PI));
    vertices.push(r*dx-across*dz,y,r*dz+across*dx);
    uv.push((k+1)/2,t);
    const v=(facing<0?.69:1)*(.46+.62*t+.14*Math.sin(i)+.15*(1-Math.abs(k)));
    shade.push(v,v,v);
    if(k===1||j===5)continue;
    const a=offset+j*3+k+1;
    if(facing===1)index.push(a,a+1,a+3,a+1,a+4,a+3);
    else index.push(a,a+3,a+1,a+1,a+3,a+4);
   }
  }
  const geo=new THREE.BufferGeometry();
  geo.setIndex(index);geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setAttribute('color',new THREE.Float32BufferAttribute(shade,3));
  geo.computeVertexNormals();add(geo,p,[1,1,1],'leaf');
 }
 function finish(){
  for(const [m,geos] of groups){
   if(home)bakeFurnitureAmbient(geos);
   const merged=mergeGeometries(geos,false);
   for(const geo of geos)geo.dispose();
   if(!merged)throw new Error('Village furniture geometry merge failed');
   const mesh=new THREE.Mesh(merged,m);mesh.castShadow=!home;mesh.receiveShadow=true;root.add(mesh);
  }
 }
 return {box,cyl,ball,profile,tube,pad,leaves,finish};
}
export function makeInteriorProp(item,mats){
 const root=new THREE.Group(),[p,s]=item.bounds,[d,h,w]=s;
 root.name=item.type+' '+item.index;root.position.set(p[0]+d/2,p[1],p[2]+w/2);
 root.rotation.y=(item.side===1?Math.PI:0)+(item.flip?Math.PI:0);
 // Preserve the separate, switchable lamps. All other procedural pieces
 // share the same atlas and immutable geometry, including the café sets.
 const home=item.type==='lamp'?null:homeFinish(mats);
 const accent=item.theme==='cafe'?'rust':item.index%2?'blue':'teal';
 const key=home&&[item.type,d,h,w,accent,item.houseRoom!=null].join(':');
 const cached=home?.templates.get(key);
 if(cached){
  root.add(cached.mesh.clone(false));root.houseTemplate=cached;cached.instances++;
  return root;
 }
 const {box,cyl,ball,profile,tube,pad,leaves,finish}=maker(root,mats,home);
 const legs=(top,dx=d,dz=w,mat='darkWood')=>{for(const x of [-1,1])for(const z of [-1,1])box([x*(dx/2-.07),top/2,z*(dz/2-.07)],[.055,top,.055],mat);};
 const cup=(x,y,z)=>{
  profile([x,y,z],[[0,.032,.032],[.006,.035,.035],[.094,.045,.045],[.1,.043,.043],
   [.099,.038,.038],[.079,.037,.037,0,.62]],'white',14);
  cyl([x,y+.082,z],[.075,.006,.075],'brown');
  tube([[x,y+.079,z+.034],[x,y+.077,z+.069],[x,y+.046,z+.068],[x,y+.027,z+.031]],.006,'white',5);
 };
 const succulent=(x,y,z)=>{
  cyl([x,y+.055,z],[.14,.11,.14],'pot',1,.74);
  cyl([x,y+.112,z],[.12,.01,.12],'soil');
  leaves([x,y+.112,z],.086,.118,12);
 };
 const books=(y,count=9)=>{
  for(let j=0;j<count;j++){
   const thick=w/count*.77,bh=.185+(j%3)*.035+Math.cos(j*2.4)*.03;
   const z=w*((j+.5)/count-.5)*.81,x=-d*.13+.009*Math.sin(j*3.1);
   box([x,y+bh/2,z],[.19,bh,thick],['blue','red','cream','green','brown','yellow'][j%6]);
   box([x-.096,y+bh*.76,z],[.003,.022,thick*.68],'paper');
   box([x-.096,y+.026,z],[.003,.008,thick*.89],'lightWood');
  }
 };
 function cabinet(height,mat='wood'){
  box([0,.04,0],[d*.86,.08,w*.94],'darkWood');
  box([0,(height+.03)/2,0],[d*.98,height-.13,w*.98],mat);
  box([0,height-.025,0],[d,.05,w],'lightWood');
 }
 function sink(z,top,rx,rz,mat){
  profile([0,top,z],[
   [-.12,rx*.97,rz*.97,0,.58],[-.008,rx,rz],[-.002,rx-.006,rz-.006],
   [0,rx-.016,rz-.016],[0,rx*.71,rz*.74],[-.007,rx*.68,rz*.71,0,.85],
   [-.058,rx*.61,rz*.65,0,.72],[-.085,rx*.43,rz*.48,0,.79],[-.094,.04,.04,0,.60]
  ],mat,24,.57);
  cyl([0,top-.095,z],[.084,.008,.084],'chrome');
  cyl([0,top-.09,z],[.053,.003,.053],'black');
  cyl([0,top-.088,z],[.04,.003,.04],'chrome');
  const x=rx*.8;
  cyl([x,top+.004,z],[.068,.011,.068],'chrome');
  tube([[x,top,z],[x,top+.13,z],[x-.03,top+.16,z],[.075,top+.157,z],[.06,top+.13,z]],.018,'chrome');
  box([x-.025,top+.08,z-.038],[.095,.015,.022],'chrome',true);
 }
 function pull(x,y,z,length){
  for(const s of [-1,1])box([x-.014,y,z+length*.39*s],[.042,.016,.018],'metal');
  box([x-.039,y,z],[.017,.02,length],'chrome');
 }
 switch(item.type){
 case 'sofa':
  legs(.13);box([0,.23,0],[d,.23,w],'darkWood',true);box([d*.35,.58,0],[d*.24,.64,w*.95],accent,true);
  for(const z of [-1,1])pad([0,.48,z*w*.435],[d*.98,.42,w*.13],accent);
  for(let j=0;j<3;j++){
   const z=(j-1)*w*.244;
   pad([-d*.10,.43,z],[d*.71,.18,w*.25],accent);
   pad([d*.18,.70,z],[d*.23,.43,w*.25],accent,-.17);
  }
  pad([-.04,.67,-w*.29],[.19,.34,.33],'linen',-.35,.15);
  pad([-.055,.66,w*.30],[.18,.33,.32],'rust',-.29,.15);break;
 case 'coffee':
  legs(h-.07);box([0,h-.035,0],[d,.07,w],'lightWood',true);
  box([.06,h+.017,.16],[.20,.034,.28],'blue');
  box([.06,h+.035,.16],[.19,.014,.27],'paper');box([.06,h+.044,.16],[.20,.004,.28],'blue');
  box([.06,h+.047,.16],[.06,.002,.22],'cream');
  cyl([-.12,h+.004,-.23],[.144,.008,.144],'darkWood');cup(-.12,h+.008,-.23);break;
 case 'media':
  cabinet(.46,'darkWood');
  for(const side of [-1,1]){
   box([-d*.485,.244,side*w*.322],[.021,.305,w*.305],'wood');
   pull(-d*.51,.32,side*w*.322,.156);
  }
  box([-d*.49,.244,0],[.016,.303,w*.322],'black');
  box([-d*.513,.2,0],[.034,.058,w*.26],'metal');
  box([-d*.533,.2,.11],[.008,.009,.021],'teal');
  box([d*.07,.477,0],[.27,.034,.53],'black',true);box([d*.12,.537,0],[.043,.114,.135],'metal');
  box([d*.12,.87,0],[.08,.66,w*.82],'black',true);box([d*.067,.87,0],[.014,.59,w*.76],'screen');
  box([d*.12-.041,.566,w*.34],[.005,.005,.014],'red');break;
 case 'bed':{
  legs(.16);box([0,.26,0],[d,.21,w],'wood',true);box([d*.45,.48,0],[d*.10,.80,w],'lightWood',true);
  box([d*.396,.673,0],[.042,.34,w*.90],accent,.16);
  box([-d*.04,.43,0],[d*.89,.22,w*.94],'linen',true);
  pad([-d*.217,.556,0],[d*.566,.154,w*.996],accent,0,.115);
  // Turned-back top and a separate runner at the foot.
  pad([d*.017,.625,0],[d*.11,.046,w*.979],accent,0,.09);
  pad([-d*.322,.627,0],[d*.16,.046,w*.975],'linen',0,.13);
  for(const slot of w<1.2?[0]:[-1,1])pad([d*.28,.609,slot*w*.23],[d*.232,.171,w*(slot?.43:.78)],'linen',-.13,.132);
  break;}
 case 'dresser':
  cabinet(h);
  for(let j=0;j<3;j++){
   const y=(j+.5)*h/3;
   box([-d*.49,y,0],[.045,h*.29,w*.89],'lightWood');pull(-d*.49-.022,y,0,.21);
  }
  break;
 case 'desk':
  legs(.73);box([0,.76,0],[d,.06,w],'lightWood',true);
  box([.13,.801,0],[.20,.022,.30],'black');box([.14,.90,0],[.04,.18,.06],'metal');
  box([.14,1.05,0],[.05,.34,.57],'black',true);box([.112,1.05,0],[.012,.29,.52],'screen');
  box([-.13,.799,0],[.15,.018,.43],'metal',true);
  for(let row=0;row<5;row++)for(let col=0;col<13;col++){
   if(row===0&&col>3&&col<9)continue;
   box([-.182+row*.026,.811,(col-6)*.031],[.023,.008,.027],'black');
  }
  box([-.182,.811,0],[.023,.008,.149],'black');ball([-.114,.804,-.295],[.107,.046,.069],'black');
  cup(-.09,.79,w*.34);succulent(.12,.79,-w*.38);break;
 case 'basin':
  cabinet(.77,'wood');
  for(const y of [.253,.59]){
   box([-d*.48,y,0],[.035,.329,w*.94],'lightWood');pull(-d*.48-.017,y+.096,0,.22);
  }
  sink(0,.888,d*.5,w*.5,'white');break;
 case 'toilet':{
  const x=-.067;
  profile([x,0,0],[
   [0,.151,.117,.037,.63],[.018,.151,.117,.037],[.055,.128,.097,.04],[.183,.12,.09,.04,.64],
   [.237,.141,.112,.033,.69],[.306,.19,.166,0,.9],[.374,.202,.191],
   [.406,.202,.191],[.412,.196,.183],[.412,.157,.137],[.397,.151,.132,0,.64],
   [.328,.141,.115,.008,.48],[.268,.096,.082,.022,.38],[.224,.073,.06,.025,.32]
  ],'white',24,.87);
  profile([x,0,0],[
   [.424,.192,.172],[.432,.202,.186],[.449,.202,.186],[.459,.188,.169],
   [.459,.161,.136],[.453,.152,.128],[.43,.152,.128,0,.76],[.424,.164,.139]
  ],'cream',24,.9,true);
  cyl([x+.023,.258,0],[.201,.008,.173],'glass');
  box([.199,.487,0],[.155,.587,.40],'white',true);
  box([.199,.779,0],[.162,.026,.41],'white',true);
  cyl([.19,.795,0],[.065,.009,.065],'chrome');
  for(const side of [-1,1])cyl([.076,.421,side*.091],[.036,.025,.036],'chrome');
  break;}
 case 'kitchen':{
  cabinet(.819,'darkWood');
  for(let j=0;j<3;j++){
   const z=(j-1)*w/3;
   box([-d*.49,.468,z],[.035,.771,w*.322],'wood');pull(-d*.49-.017,.747,z,.195);
  }
  // Counter strips surround the recess. The only surface below the drain
  // is the cupboard, so there is no solid worktop clipping into the sink.
  const sinkZ=-w*.29,half=w*.14;
  for(const s of [-1,1]){
   const opening=half-.031,len=w/2-s*sinkZ-opening;
   box([0,.881,sinkZ+s*(opening+len/2)],[d,.108,len],'darkWood');
   box([s*d*.393,.881,sinkZ],[d*.214,.108,2*opening],'darkWood');
  }
  sink(sinkZ,.942,d*.38,half+.014,'chrome');
  box([.02,.946,w*.23],[d*.68,.016,w*.32],'black');
  for(const z of [-.10,.10])for(const x of [-.12,.12]){
   cyl([x,.956,w*.23+z],[.165,.006,.165],'chrome');
   cyl([x,.96,w*.23+z],[.153,.005,.153],'metal');
  }
  for(let i=0;i<4;i++)cyl([-.112+i*.07,.964,w*.23+.241],[.035,.025,.035],'chrome');
  break;}
 case 'dining':
  legs(h-.075);box([0,h-.0375,0],[d,.075,w],'lightWood',true);
  for(const z of [-1,1]){
   profile([0,h,z*w*.28],[[0,.079,.079],[.012,.106,.106],[.023,.119,.119],[.025,.115,.115],[.014,.094,.094]],'white');
   cyl([0,h+.009,z*w*.28],[.193,.012,.193],'white');cup(d*.26,h,z*w*.28);
  }
  succulent(0,h,0);break;
 case 'chair':
  legs(.43);box([0,.455,0],[d,.075,w],'lightWood',true);
  for(const z of [-1,1])box([d*.42,.67,z*w*.42],[.05,.48,.05],'darkWood',false,0,-.08);
  pad([d*.413,.79,0],[.071,.30,w*.92],accent,-.08);pad([-.02,.52,0],[d*.87,.065,w*.88],accent);break;
 case 'bookcase':
 case 'shelf':{
  const retail=item.type==='shelf',mat=retail?'metal':'wood';
  for(const z of [-1,1])box([0,h/2,z*(w/2-.03)],[d,h,.06],mat);
  box([d*.46,h/2,0],[.065,h,w],mat);
  for(let j=0;j<4;j++){
   const y=.07+j*(h-.16)/4;box([0,y,0],[d,.055,w],retail?'cream':'lightWood');
   if(!retail)books(y+.03);
   else for(let k=0;k<Math.max(6,Math.floor(w/.19));k++){
    const count=Math.max(6,Math.floor(w/.19)),z=-w*.43+k*w*.86/(count-1),color=['red','blue','yellow','green','cream','orange'][(j*3+k)%6];
    if((k+j)%3===0){
     profile([-d*.18,y+.028,z],[[0,.054,.054],[.185,.06,.06],[.218,.026,.026],[.249,.026,.026]],color,10);
     cyl([-d*.18,y+.283,z],[.06,.026,.06],'white');
     box([-d*.18-.057,y+.129,z],[.009,.082,.08],'paper');
    }else{
     box([-d*.18,y+.118,z],[.16,.18,.13],color);box([-d*.18-.081,y+.121,z],[.005,.065,.11],'paper');
     box([-d*.18-.085,y+.136,z],[.004,.012,.084],'black');
    }
   }
  }
  box([0,h-.03,0],[d,.06,w],mat);break;}
 case 'checkout':
 case 'cafe-counter':{
  const cafe=item.type==='cafe-counter',counter=cafe?1.00:.90;
  cabinet(counter,cafe?'darkWood':'cream');box([0,counter,0],[d,.085,w],'lightWood');
  box([-.11,counter+.11,-w*.28],[.37,.20,.42],'black',true);
  box([-.16,counter+.24,-w*.28],[.07,.23,.38],'screen',true,0,-.18);
  for(const i of [-1,0,1])box([-.2+i*.008,counter+.274+i*.046,-w*.28],[.006,.018,.247-i*.04],'teal',false,0,-.18);
  box([-.37,counter+.05,-w*.28],[.26,.035,.30],'metal');
  if(cafe){
   box([.12,counter+.18,w*.28],[.42,.36,.62],'chrome',true);
   box([-.13,counter+.16,w*.28],[.08,.20,.51],'black');
   for(const s of [-1,1]){
    cyl([-.184,counter+.244,w*.28+s*.135],[.09,.042,.09],'chrome');
    cyl([-.184,counter+.216,w*.28+s*.135],[.021,.028,.021],'metal');
   }
   for(let j=0;j<3;j++)cup(-.30,counter+.044,w*.28+(j-1)*.18);
  }else{
   box([.02,counter+.05,w*.22],[.54,.03,.64],'black');box([.06,counter+.08,w*.22],[.16,.035,.25],'red');
   for(const side of [-1,1])box([.02+.27*side,counter+.064,w*.22],[.036,.051,.68],'chrome');
  }break;}
 case 'produce':
  box([0,.31,0],[d*.86,.62,w*.89],'darkWood');box([0,.69,0],[d,.14,w],'wood');
  for(const x of [-1,1])box([x*d*.47,.83,0],[.05,.23,w],'lightWood');
  for(const z of [-1,1])box([0,.83,z*w*.47],[d,.23,.05],'lightWood');
  for(const z of [-1,1])box([0,.842,z*w*.14],[d*.92,.17,.025],'wood');
  for(let i=0;i<5;i++)for(let j=0;j<6;j++){
   const x=(i-2)*d*.15,z=(j-2.5)*w*.14;
   ball([x,.84,z],[.17,.16,.17],['red','orange','green'][Math.floor(j/2)]);
   box([x,.925,z],[.011,.036,.009],'brown',false,0,Math.sin(i+j)*.31);
  }break;
 case 'crate':
  box([0,.06,0],[d*.98,.12,w*.98],'wood');
  for(const x of [-1,1])for(const z of [-1,1])box([x*d*.44,.25,z*w*.44],[.055,.5,.055],'wood');
  for(const s of [-1,1])for(let j=0;j<3;j++){
   box([s*d*.49,.1+j*.16,0],[.025,.12,w],'lightWood');
   box([0,.1+j*.16,s*w*.49],[d*.96,.12,.02],'wood');
  }
  box([0,.284,0],[d*.93,.31,w*.91],'darkWood');
  for(const x of [-1,0,1])for(let j=0;j<5;j++)ball([x*.17,.505,(j-2)*w*.16],[.13,.13,.13],x?'green':'orange');break;
 case 'cafe-table':
  cyl([0,.025,0],[d*.60,.05,w*.60],'metal',.78,1);cyl([0,h/2,0],[.09,h-.06,.09],'metal');
  cyl([0,h-.07,0],[d,.066,w],'darkWood');cyl([0,h-.022,0],[d,.044,w],'lightWood');
  cup(-.13,h,-.16);cup(.13,h,.16);box([0,h+.013,0],[.18,.026,.12],'paper');break;
 case 'lamp':
  cyl([0,.04,0],[d,.08,w],'metal',.78,1);cyl([0,.83,0],[.043,1.60,.043],'metal');
  profile([0,h-.19,0],[[-.18,d*.50,w*.50],[.18,d*.31,w*.31],[.18,d*.29,w*.29],[-.18,d*.48,w*.48]],item.theme==='home'?'cream':'shade',24,1,true);
  ball([0,h-.21,0],[.126,.165,.126],'shade');break;
 case 'plant':
  cyl([0,.18,0],[d,.36,w],'pot',1,.70);cyl([0,.342,0],[d*1.04,.054,w*1.04],'pot');
  cyl([0,.372,0],[d*.86,.015,w*.86],'soil');
  leaves([0,.374,0],.47*Math.min(d,w),.56,16);break;
 default:box([0,h/2,0],[d,h,w],'wood');
 }
 finish();
 // Details (handles, cushions and books) must remain inside the server prop
 // envelope. Fit merged local meshes without changing the saved item ID.
 const actual=new THREE.Box3();
 for(const mesh of root.children)if(mesh.isMesh){mesh.geometry.computeBoundingBox();actual.union(mesh.geometry.boundingBox);}
 if(!actual.isEmpty()){
  const size=actual.getSize(new THREE.Vector3()),c=actual.getCenter(new THREE.Vector3());
  const scale=new THREE.Vector3(Math.min(1,d/Math.max(.001,size.x)),Math.min(1,h/Math.max(.001,size.y)),Math.min(1,w/Math.max(.001,size.z)));
  for(const mesh of root.children)if(mesh.isMesh){mesh.scale.copy(scale);mesh.position.set(-c.x*scale.x,-actual.min.y*scale.y,-c.z*scale.z);}
 }
 if(home){
  root.children[0].castShadow=item.houseRoom==null;
  root.houseTemplate={cache:home.templates,key,instances:1,mesh:root.children[0]};
  home.templates.set(key,root.houseTemplate);
 }
 if(item.type==='lamp'){
  const light=new THREE.PointLight(0xffe6c2,0,8.5,2);light.position.set(0,h-.26,0);light.visible=false;light.castShadow=false;root.add(light);root.userData.interiorLight=light;
 }
 return root;
}
// Small, self-contained shader for the active displays. The mountain lake
// is drawn only on the panel itself, without a video decoder or a second scene.
function displayPanel(root,desktop,d,w){
 const time={value:0},material=new THREE.ShaderMaterial({
  uniforms:{time,desktop:{value:desktop}},toneMapped:false,
  vertexShader:`varying vec2 v;
   void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`varying vec2 v;
   uniform float time;
   uniform bool desktop;
   float cloud(float x){return sin(x)+.51*sin(3.7*x)+.29*sin(7.1*x);}
   float rect(vec2 p,vec2 size){return step(max(abs(p.x)-size.x,abs(p.y)-size.y),0.);}
   void main(){
    float t=.25*time;
    vec2 p=v;
    bool water=p.y<.34;
    float wave=.0;
    if(water){
     wave=cloud(p.y*109.+t+sin(11.*p.x+2.*t));
     p.y=.68-p.y+.015*wave;
     p.x+=.018*wave;
    }
    vec2 sun=(p-vec2(.65+.09*sin(.42*t),.59))*vec2(2.,1.);
    float r=length(sun);
    vec3 col=mix(vec3(1.,.345,.121),vec3(.034,.12,.38),smoothstep(.38,1.,p.y));
    col+=vec3(.78,.45,.17)*exp(-6.*r);
    col=mix(col,vec3(1.,.93,.61),1.-smoothstep(.092,.098,r));
    if(p.y<.45+.074*cloud(p.x*8.+.05*t))col=vec3(.25,.135,.26);
    if(p.y<.40+.038*cloud(p.x*11.+2.+.10*t))col=vec3(.064,.062,.157);
    if(p.y<.349+.12*abs(2.*p.x-1.)+.023*cloud(p.x*14.+5.+.14*t))col=vec3(.009,.027,.063);
    if(water){
     col=mix(col,vec3(.025,.12,.22),.34);
     col+=vec3(1.,.64,.26)*max(0.,wave)*exp(-13.*abs(sun.x))*.68;
    }else{
     for(int i=0;i<3;i++){
      float k=float(i);
      vec2 b=p-vec2(fract(.28+.073*k+.124*t),.74+.05*sin(3.*k+2.*t));
      if(abs(b.x)<.021&&abs(b.y-abs(b.x)*(.28+.95*sin(11.*t+k)))<.005)col=vec3(.03,.012,.03);
     }
    }
    if(desktop){
     vec2 q=v-vec2(.56,.54);
     if(rect(q,vec2(.31,.306))>.5){
      col=vec3(.024,.043,.09);
      if(q.y>.229)col=vec3(.065,.12,.18);
      if(q.y>.23&&length(vec2(1.7,1.)*(q-vec2(-.28,.267)))<.021)col=vec3(1.,.52,.23);
      float y=.066*cloud(10.*q.x-1.6*t)-.02;
      if(abs(q.x)<.276&&q.y>-.18&&q.y<y)col=q.y>y-.017?vec3(.28,1.,.83):vec3(.02,.23,.27);
      if(rect(q+vec2(.17,.24),vec2(.109,.015))>.5)col=vec3(.45,.7,.84);
     }
     if(v.x>.044&&v.x<.108&&v.y>.27&&v.y<.94&&fract((v.y-.27)*6.)<.6)col=vec3(.52,.84,.96);
     if(v.y<.09)col=vec3(.02,.032,.065);
    }
    gl_FragColor=vec4(col,1.);
    #include <colorspace_fragment>
   }`
 });
 const panel=new THREE.Mesh(new THREE.PlaneGeometry(desktop?.52:w*.76,desktop?.29:.59),material);
 panel.rotation.y=-Math.PI/2;
 // The TV cabinet bezel can project past its stock screen for shallow kits.
 panel.position.set(desktop?.104:Math.min(d*.067-.007,d*.12-.04)-.002,desktop?1.05:.87,0);
 root.add(panel);
 return age=>{time.value=age;};
}

function steam(root,x,y,z,height){
 const time={value:0},mat=new THREE.ShaderMaterial({
  uniforms:{time},transparent:true,depthWrite:false,
  vertexShader:`varying vec2 v;
   void main(){
    v=uv;
    vec4 p=modelViewMatrix*vec4(0.,0.,0.,1.);
    p.xy+=position.xy;
    gl_Position=projectionMatrix*p;
   }`,
  fragmentShader:`varying vec2 v;
   uniform float time;
   void main(){
    float u=v.x-.5,h=v.y,t=5.*h-2.6*time;
    float a=sin(t)*(.06+.12*h),w=.05+.13*h;
    float fog=exp(-pow(abs((u-a)/w),2.))+.55*exp(-pow(abs((u+.14-.11*sin(t*1.7))/w),2.));
    gl_FragColor=vec4(.89,.94,1.,.38*fog*smoothstep(0.,.09,h)*(1.-smoothstep(.15,.98,h)));
    #include <colorspace_fragment>
   }`
 });
 const puff=new THREE.Mesh(new THREE.PlaneGeometry(height*.69,height),mat);
 puff.position.set(x,y+height/2,z);root.add(puff);
 return age=>{time.value=age;};
}
function waterDrops(root,plant,d){
 const count=plant?24:12;
 const drops=new THREE.InstancedMesh(new THREE.SphereGeometry(1,7,5),
  new THREE.MeshBasicMaterial({color:0x90dafa,transparent:true,opacity:.78,depthWrite:false}),plant?count:count+2);
 const matrix=new THREE.Matrix4();
 drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
 // The entire group is culled with its host item. Its first pose cannot
 // describe the bounding sphere of all the subsequent drops.
 drops.frustumCulled=false;root.add(drops);
 return age=>{
  for(let i=0;i<count;i++){
   const t=(age*(plant?1.45:3.3)+i*.618034)%1,angle=i*1.24;
   const r=plant?(.035+.17*t)*d:.087*t;
   const y=plant?1.147-.764*t*t:.805+.10*t*(1-t);
   const size=plant?.007:.004;
   matrix.makeScale(size,size*(plant?2.45:1.5),size);
   matrix.setPosition((plant?d*(-.54+.32*t):.06)+r*Math.cos(angle),y,r*Math.sin(angle));
   drops.setMatrixAt(i,matrix);
  }
  if(!plant){
   drops.setMatrixAt(count,matrix.makeScale(.009,.108,.009).setPosition(.06,.914,0));
   drops.setMatrixAt(count+1,matrix.makeScale(.072,.008,.085+.014*Math.sin(age*12)).setPosition(.043,.801,0));
  }
  drops.instanceMatrix.needsUpdate=true;
 };
}

// One private, removable layer per active item. Copy the static mesh's exact
// fit inside the server collision box, including its non-uniform scale. Never
// recolour or move the base mesh shared by multiple houses.
function furnitureEffect(entry,mats,ready,portions){
 const {item,root:host}=entry,[d,h,w]=item.bounds[1],fit=host.children[0];
 const root=new THREE.Group(),home=homeFinish(mats);
 root.position.copy(fit.position);root.scale.copy(fit.scale);
 root.name='Active '+item.type;
 const {box,cyl,ball,finish}=maker(root,mats,home);
 const meal=(y,z)=>{
  ball([-.02,y+.043,z],[.105,.056,.136],'brown');
  for(let i=0;i<5;i++)ball([.038+.024*Math.cos(i),y+.046,z+.045*Math.sin(i)],[.043,.038,.045],['red','leaf','yellow','green','orange'][i]);
  for(const dir of [-1,1]){
   box([0,y+.006,z+.133*dir],[.17,.008,.014],'chrome');
   box([.062,y+.008,z+.133*dir],[.06,.01,.027],'chrome');
  }
 };
 let animate;
 switch(item.type){
  case 'media':case 'desk':
   animate=displayPanel(root,item.type==='desk',d,w);break;
  case 'dresser':{
   const face=-d*.49,depth=d*.64,y=h*5/6;
   box([face-depth/2,y-.11,0],[depth,.02,w*.88],'darkWood');
   for(const side of [-1,1])box([face-depth/2,y-.03,w*.42*side],[depth,.16,.022],'wood');
   box([face-depth,y,0],[.045,h*.29,w*.89],'lightWood');
   box([face-depth-.046,y,0],[.05,.035,.21],'metal',true);
   for(const side of [-1,1])for(let i=0;i<3;i++)
    box([face-depth*.55,y-.068+.07*i,w*.185*side],[depth*.65,.07,w*.33],i===1?'linen':side>0?'blue':'rust',.14);
   const x=root.position.x;
   animate=age=>{root.position.x=x+depth*fit.scale.x*Math.pow(Math.max(0,1-age/.38),3);};
   break;}
  case 'bookcase':{
   const x=-d*.5-.124,y=.07+3*(h-.16)/4+.026;
   box([x,y,0],[.30,.025,.51],'darkWood',true);
   for(const side of [-1,1]){
    const tilt=-side*.19;
    box([x,y+.04,side*.104],[.275,.017,.217],'rust',false,0,0,tilt);
    box([x,y+.055,side*.102],[.258,.020,.20],'paper',false,0,0,tilt);
    for(let i=0;i<9;i++)box([x+.09-i*.021,y+.066,side*.102],[.004,.002,i%4?.16:.11],'brown',false,0,0,tilt);
   }
   box([x-.10,y+.05,0],[.15,.006,.014],'red');break;}
  case 'basin':animate=waterDrops(root,false,d);break;
  case 'plant':
   animate=waterDrops(root,true,d);break;
  case 'kitchen':{
   if(ready){
    cyl([0,.944,0],[.23,.018,.23],'white');meal(.935,0);break;
   }
   const x=-.12,z=w*.23+.10;
   cyl([x,.971,z],[.175,.012,.175],'red');
   cyl([x,1.02,z],[.204,.093,.204],'pot',1,.86);
   cyl([x,1.068,z],[.214,.013,.214],'chrome');
   cyl([x,1.076,z],[.19,.01,.19],'orange');
   box([x-.103,1.045,z+.14],[.04,.034,.21],'black',true,-.63);
   for(let i=0;i<6;i++)ball([x+.06*Math.cos(i),1.081,z+.06*Math.sin(i)],[.034,.015,.022],i%2?'leaf':'cream');
   animate=steam(root,x,1.082,z,.43);break;}
  case 'coffee':animate=steam(root,-.12,h+.104,-.23,.29);break;
  case 'dining':
   meal(h,-w*.28);if(portions!==1)meal(h,w*.28);
   break;
  case 'lamp':{
   const shade=new THREE.Mesh(new THREE.CylinderGeometry(.314*d,.505*d,.362,16),new THREE.MeshBasicMaterial({color:0xffe6ad}));
   shade.position.y=h-.19;root.add(shade);break;}
  default:return null;
 }
 finish();host.add(root);
 return {root,animate,dispose(){
  root.removeFromParent();
  root.traverse(o=>{
   if(!o.isMesh)return;
   o.geometry.dispose();
   if(o.isInstancedMesh)o.dispose();
   if(o.material!==home.material)o.material.dispose();
  });
 }};
}
function makeRoomLighting(room){
 const root=new THREE.Group(),fixture=new THREE.Group(),switchRoot=new THREE.Group();
 root.name='Room lights '+room.id;fixture.position.set(...room.lamp);
 const housing=new THREE.MeshStandardMaterial({color:0xe8e8e4,roughness:.48});
 const diffuser=new THREE.MeshStandardMaterial({color:0xece7dd,roughness:.36,emissive:0xffe6c2,emissiveIntensity:0});
 const rockerMat=new THREE.MeshStandardMaterial({color:0xf4f3ef,roughness:.47});
 const base=new THREE.Mesh(new THREE.CylinderGeometry(.17,.17,.055,12),housing);base.position.y=.025;fixture.add(base);
 const shade=new THREE.Mesh(new THREE.CylinderGeometry(.145,.16,.075,12),diffuser);shade.position.y=-.035;fixture.add(shade);
 const [b,s]=room.bounds;switchRoot.position.set(...b.map((v,i)=>v+s[i]/2));
 switchRoot.rotation.y=Math.atan2(room.normal[0],room.normal[2]);
 const plate=new THREE.Mesh(new THREE.BoxGeometry(.13,.16,.038),housing);switchRoot.add(plate);
 const rocker=new THREE.Mesh(new THREE.BoxGeometry(.08,.105,.025),rockerMat);rocker.position.z=.025;switchRoot.add(rocker);
 const light=new THREE.PointLight(0xffe6c2,0,room.radius,2);light.position.y=-.13;light.visible=false;light.castShadow=false;fixture.add(light);
 root.add(fixture,switchRoot);
 return {root,room,diffuser,rocker,light,on:false};
}
function releaseRoomLighting(e){
 e.root.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}if(o.isPointLight)o.dispose?.();});
 e.root.removeFromParent();
}
function roomContains(room,player){
 return Number.isFinite(player.y)&&Math.abs(player.y-room.floor)<.85&&room.zones.some(([a,b,c,d])=>player.x>=a-.08&&player.x<=c+.08&&player.z>=b-.08&&player.z<=d+.08);
}
export class VillageInterior{
 furniture=new Map();
 // Keep pending states when a house GLB is still loading. Sparse snapshot
 // omissions leave the current state intact. An explicit [] turns it off.
 syncFurniture(states){
  if(!Array.isArray(states))return;
  this.furnitureSynced=true;
  if(!states.length&&!this.furniture.size)return;
  for(const [id,s] of this.furniture){
   if(states.some(a=>a.id===id&&a.type===s.type&&!!a.ready===s.ready&&a.portions===s.portions))continue;
   s.effect?.dispose();this.furniture.delete(id);
  }
  for(const {id,type,age,ready,portions} of states){
   const s=this.furniture.get(id)||{type,ready:!!ready,portions};
   s.age=Number.isFinite(age)?Math.max(0,age):0;
   this.furniture.set(id,s);
   this.attachFurniture(id,s);
  }
 }
 attachFurniture(id,s){
  const e=this.entries.get(id);
  if(!e?.intact||e.item.type!==s.type||e.item.theme!=='home'||e.item.asset){
   s.effect?.dispose();s.effect=null;
   return;
  }
  if(!s.effect){
   s.effect=furnitureEffect(e,this.materials,s.ready,s.portions);
   s.effect?.animate?.(s.age);
  }
 }
 stepFurniture(dt){
  if(!this.furniture.size)return;
  for(const s of this.furniture.values()){
   s.age+=dt;
   if(s.effect?.root.parent?.visible)s.effect.animate?.(s.age);
  }
 }
 releaseEntry(id,e){
  const s=this.furniture.get(id);
  if(s?.effect){s.effect.dispose();s.effect=null;}
  releaseInterior(e.root);this.entries.delete(id);
 }
 constructor(root,{stableLighting=false}={}){this.root=root;this.materials=interiorMaterials();this.entries=new Map();this.roomEntries=new Map();this.shopLights=[];this.shopPool=[];this.lightPool=stableLighting?Array.from({length:6},()=>new THREE.PointLight(0xffe6c2,0,8.5,2)):[];for(const light of this.lightPool)this.root.add(light);this.lightPosition=new THREE.Vector3();}
 set(rows){
  const wanted=new Set();
  for(const row of rows)for(const item of row.interior||[]){
    if(item.nativeNode)continue; // already included in the original GLB
   const id=row.id+':'+item.index;wanted.add(id);
   let e=this.entries.get(id);
   const layout=JSON.stringify([item.type,item.bounds,item.side,item.flip,item.theme,item.asset,item.hash,item.yaw,item.houseRoom]);
   if(e&&e.layout!==layout){this.releaseEntry(id,e);e=null;}
   if(!e){const root=item.asset?createOriginalInterior(item):makeInteriorProp(item,this.materials);this.root.add(root);e={root,item,layout};this.entries.set(id,e);}
   e.intact=(row.damage?.[item.index]||0)<4;e.root.visible=e.intact&&e.inRange!==false;
   if(!e.root.visible&&e.root.userData.interiorLight)e.root.userData.interiorLight.visible=false;
  }
  for(const [id,e] of this.entries)if(!wanted.has(id))this.releaseEntry(id,e);
  for(const [id,s] of this.furniture)this.attachFurniture(id,s);
  this.shopLights=[];
  for(const row of rows){
   if(row.kind!=='shop'||!row.fit?.nativeOnly||(row.hp??100)<=0)continue;
   const [b,s]=row.bounds,side=row.door?.side??1;
   for(const [x,y,z] of row.fit.interiorLights||[]){
    this.shopLights.push({row,position:new THREE.Vector3(b[0]+s[0]/2+side*z,b[1]+y,b[2]+s[2]/2-side*x)});
   }
  }
  const roomIds=new Set();
  for(const row of rows)for(const room of row.rooms||[]){
   roomIds.add(room.id);let e=this.roomEntries.get(room.id);const layout=JSON.stringify(room);
   if(e&&e.layout!==layout){releaseRoomLighting(e);this.roomEntries.delete(room.id);e=null;}
   if(!e){e=makeRoomLighting(room);e.layout=layout;this.root.add(e.root);this.roomEntries.set(room.id,e);}
   e.on=row.roomLights?.[room.index]===true;e.diffuser.emissiveIntensity=e.on?2.1:0;e.rocker.rotation.x=e.on?-.18:.18;
   if(!e.on){e.light.visible=false;e.light.intensity=0;}
  }
  for(const [id,e] of this.roomEntries)if(!roomIds.has(id)){releaseRoomLighting(e);this.roomEntries.delete(id);}
 }
 get(id){return this.entries.get(id);}
 setNight(night,player,radius=Infinity,maxLights=4,fixtures=null){
  const lights=[];for(const [id,e] of this.entries){
   if(e.item.houseRoom!=null){
    const p=e.root.position,dx=p.x-player.x,dz=p.z-player.z,limit=Math.min(radius,10)+(e.inRange?2:0);
    e.inRange=dx*dx+dz*dz<limit*limit&&Math.abs((player.y??0)-p.y)<2.6;
    e.root.visible=e.intact&&e.inRange;
    continue;
   }
   const distance=Math.hypot(e.root.position.x-player.x,e.root.position.z-player.z);
   const visibleRadius=e.root.userData.interiorLight?Math.max(radius,100):radius;
   e.inRange=distance<visibleRadius+(e.inRange?4:0);e.root.visible=e.intact&&e.inRange;
   const light=e.root.userData.interiorLight;if(!light)continue;
   if(!e.intact||e.item.theme==='home'&&this.furnitureSynced&&!this.furniture.has(id)){light.visible=false;continue;}
   if(distance>=100){light.visible=false;continue;}
   lights.push({light,distance});
  }
  const occupied=[...this.roomEntries.values()].find(e=>roomContains(e.room,player));
  for(const e of this.roomEntries.values()){
   const p=e.room.lamp,distance=Math.hypot(p[0]-player.x,p[2]-player.z,((player.y??0)+1.4-p[1])*1.8);
   e.root.visible=distance<125;e.light.visible=false;
   // Prioritize the observer's own room. Do not light a switched-off
   // room with a point-light from its neighbour through a thin wall.
   if(e.root.visible&&e.on&&(!occupied||occupied.room.building!==e.room.building||occupied===e))
    lights.push({light:e.light,distance:occupied===e?0:distance,room:e.room});
  }
  const shop=this.shopLights.map(e=>{
   const [b,s]=e.row.bounds;
   const inside=player.x>=b[0]&&player.x<=b[0]+s[0]&&player.z>=b[2]&&player.z<=b[2]+s[2]&&(!Number.isFinite(player.y)||player.y>=b[1]-.3&&player.y<=b[1]+3.2);
   const noodle=e.row.modelKey==='shop-b'&&e.row.fit?.nativeObstacles?.some(o=>o.node==='NoodleRearPartition');
   return {...e,inside,intensity:noodle?(inside?12:5):(inside?30:15),distance:Math.hypot(e.position.x-player.x,e.position.z-player.z)};
  }).filter(e=>e.distance<100&&!occupied).sort((a,b)=>Number(b.inside)-Number(a.inside)||a.distance-b.distance);
  const localShop=shop.find(e=>e.inside)?.row;
  const shopCount=Math.min(maxLights,localShop?4:2);
  const selected=shop.filter(e=>!localShop||e.row===localShop).slice(0,shopCount);
  // Calibrated on the original shop materials at the game's ACES exposure.
  // Keep shelf labels and tile joints visible under overlapping ceiling lights.
  for(const e of selected)lights.push({shop:e,position:e.position,distance:e.inside?-.1:e.distance});
  // Nearby civic interiors borrow existing slots. Never grow the light
  // count or displace lamps while the viewer occupies a house or shop.
  if(this.lightPool.length&&fixtures&&!occupied&&!localShop)for(const e of fixtures){
   const p=e.position,d2=(p.x-player.x)**2+(p.y-(player.y??0))**2+(p.z-player.z)**2;
   if(d2>=24*24)continue;
   e.distance=Math.sqrt(d2);lights.push(e);
  }
  lights.sort((a,b)=>a.distance-b.distance);
  const level=Math.max(0,Math.min(1,Number.isFinite(night)?night:0));
  if(this.lightPool.length){
   for(let i=0;i<this.lightPool.length;i++){
    const slot=this.lightPool[i],entry=i<maxLights&&lights[i]?.distance<100?lights[i]:null,source=entry?.light;
    if(entry?.fixture){
     slot.position.copy(this.root.worldToLocal(this.lightPosition.copy(entry.position)));
     slot.color.set(0xfff8ee);slot.distance=5.5;
     slot.intensity=(16+3*level)*THREE.MathUtils.smoothstep(24-entry.distance,0,12);
     continue;
    }
    if(entry?.shop){slot.position.copy(this.root.worldToLocal(this.lightPosition.copy(entry.position)));slot.color.set(0xfff5e5);slot.distance=8.5;slot.intensity=entry.shop.intensity*THREE.MathUtils.smoothstep(100-entry.shop.distance,0,45);continue;}
    slot.color.set(0xffe6c2);
    if(source){source.getWorldPosition(this.lightPosition);slot.position.copy(this.root.worldToLocal(this.lightPosition));}
    slot.distance=entry?.room?.radius??8.5;
    slot.intensity=source?(entry.room?46:28+37*level)*Math.max(0,Math.min(1,(100-entry.distance)/25)):0;
   }
  }else{
   const chosen=lights.slice(0,maxLights).filter(e=>e.shop);
   while(this.shopPool.length<chosen.length){const l=new THREE.PointLight(0xfff5e5,0,8.5,2);l.castShadow=false;this.shopPool.push(l);}
   for(const [i,l] of this.shopPool.entries()){
    const entry=chosen[i];
    if(entry){if(!l.parent)this.root.add(l);l.position.copy(this.root.worldToLocal(this.lightPosition.copy(entry.position)));l.intensity=entry.shop.intensity*THREE.MathUtils.smoothstep(100-entry.shop.distance,0,45);}
    else{l.intensity=0;l.removeFromParent();}
   }
   for(let i=0;i<lights.length;i++){
    const {light,distance,room}=lights[i];if(!light)continue;
    light.visible=i<maxLights&&distance<100;
    light.intensity=(room?46:28+37*level)*Math.max(0,Math.min(1,(100-distance)/25));
   }
  }
  this.materials.shade.emissiveIntensity=.38+.55*level;
 }
}
