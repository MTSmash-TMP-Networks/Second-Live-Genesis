import * as THREE from 'three';
import {loadVerifiedModel} from './model_texture_loader.js';
import {visibleModelBounds,hospitalModuleDoorRig,poseNativeDoors} from './model_fit.js';
import {prepareHospitalStairs} from './hospital_shell.js';
import {ServiceModelDamage,hospitalStructureDamageZones} from './service_model_damage.js';

const originalProps=new Map();
let propManifest=null;
async function originalProp(item){
 const name=item.asset+'-png.glb',key=name+':'+item.hash+(item.asset==='hospital-stairs'?':'+(item.terminal?'terminal':'continued'):'');
 if(!/^(?:prop-(?:shelf|checkout|chiller|fridge-row|workbench|wheelchair)|hospital-(?:ward|theatre|reception|corridor|corridor-doors|corridor-tee|stairs))-png\.glb$/.test(name)||!/^[a-f0-9]{64}$/.test(item.hash||''))throw Error('Invalid original furniture identity');
 if(!originalProps.has(key)){
  const promise=(async()=>{
   propManifest??=fetch('/assets/polyhaven/world-models/manifest.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Furniture manifest '+r.status);return r.json();});
   const manifest=await propManifest;
   const record=manifest.files?.find(f=>f.file===name&&f.sha256===item.hash);
   if(!record)throw Error('Furniture profile mismatch: '+name);
   const gltf=await loadVerifiedModel('/assets/polyhaven/world-models/',record,manifest.compressed_files);
   const model=gltf.scene,b=visibleModelBounds(model),c=b.getCenter(new THREE.Vector3());
   if(b.isEmpty())throw Error('Empty furniture model');
   const template=new THREE.Group(),offset=new THREE.Group();
   offset.position.set(-c.x,-b.min.y,-c.z);offset.add(model);template.add(offset);
   if(item.asset==='hospital-stairs')prepareHospitalStairs(template,{continuation:!item.terminal});
   template.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=true;}});
   return template;
  })();
  originalProps.set(key,promise);
  promise.catch(()=>{originalProps.delete(key);propManifest=null;});
 }
 return originalProps.get(key);
}
export function createOriginalInterior(item,origin=[0,0,0]){
 const root=new THREE.Group(),[b,s]=item.bounds;
 root.name='Original interior '+item.asset;root.userData.nativeInterior=true;
 root.position.set(b[0]+s[0]/2-origin[0],b[1]-origin[1],b[2]+s[2]/2-origin[2]);
 root.rotation.y=item.yaw||0;
 if(typeof window!=='undefined')originalProp(item).then(template=>root.add(template.clone(true))).catch(e=>{root.userData.modelError=String(e.message||e);console.warn(root.name,e);});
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
 root.userData.hospitalReady=typeof window!=='undefined'?originalProp(item).then(template=>{
  // The shared original can finish loading after the world is left. Do
  // not attach another clone or create private GPU materials for that visit.
  if(root.userData.hospitalDisposed)return;
  // Construct articulation in an unparented normalized metre frame.
  const metric=new THREE.Group();metric.add(template.clone(true));
  const doors=hospitalModuleDoorRig(metric,item.doorNames||[]);
  poseNativeDoors(doors,root.userData.hospitalOpen);
  root.userData.hospitalDoors=doors;root.add(metric);
  applyHospitalObjectStates(root);
  batchHospitalMeshes(root,metric,template);
  applyHospitalStructureStates(root);
  return root;
 }).catch(e=>{if(!root.userData.hospitalDisposed){root.userData.modelError=String(e.message||e);console.warn(root.name,e);}}):Promise.resolve(root);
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
 u.hospitalDisposed=true;
 u.hospitalStructureMask?.dispose();u.hospitalStructureMask=null;
 u.hospitalStructureMeshes=[];u.hospitalStructureParts=[];u.hospitalStructureKey=null;
 u.hospitalDoors=[];u.hospitalParts=[];u.hospitalObjects?.clear();
 // Geometries, textures and untouched materials belong to originalProps
 // and other module clones. Only the private mask frees GPU resources.
 root.clear();root.removeFromParent();
}
function releaseInterior(root){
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
  const v=kind==='wood'?203+15*Math.sin(y*.38+2*Math.sin(x*.035))+8*Math.sin(y*1.7+x*.024)+noise:222+noise+4*Math.cos(x*Math.PI)*Math.cos(y*Math.PI);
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
 function add(geo,p,s,mat,ry=0,rz=0){
  dummy.position.set(...p);dummy.scale.set(...s);dummy.rotation.set(0,ry,rz);dummy.updateMatrix();
  const g=geo.index?geo.toNonIndexed():geo;g.applyMatrix4(dummy.matrix);
  if(g!==geo)geo.dispose();
  let m=mats[mat]||mats.wood;
  if(home){
   const uv=g.attributes.uv,tint=new THREE.Float32BufferAttribute(new Float32Array(uv.count*3),3);
   const strip=m.map===mats.wood.map?0:m.map===mats.teal.map?1:2;
   for(let i=0;i<uv.count;i++){
    tint.setXYZ(i,m.color.r,m.color.g,m.color.b);
    uv.setY(i,(strip+.04+.92*uv.getY(i))/3);
   }
   g.setAttribute('color',tint);m=home.material;
  }
  if(!groups.has(m))groups.set(m,[]);groups.get(m).push(g);
 }
 const box=(p,s,m,soft=false,ry=0,rz=0)=>add(soft?new RoundedBoxGeometry(1,1,1,home?1:2,typeof soft==='number'?soft:.08):new THREE.BoxGeometry(1,1,1),p,s,m,ry,rz);
 const cyl=(p,s,m,top=1,bottom=1)=>add(new THREE.CylinderGeometry(top/2,bottom/2,1,16),p,s,m);
 const ball=(p,s,m,rz=0)=>add(new THREE.SphereGeometry(.5,12,8),p,s,m,0,rz);
 function finish(){
  for(const [m,geos] of groups){
   const merged=mergeGeometries(geos,false);
   for(const geo of geos)geo.dispose();
   if(!merged)throw new Error('Village furniture geometry merge failed');
   const mesh=new THREE.Mesh(merged,m);mesh.castShadow=!home;mesh.receiveShadow=true;root.add(mesh);
  }
 }
 return {box,cyl,ball,finish};
}
export function makeInteriorProp(item,mats){
 const root=new THREE.Group(),[p,s]=item.bounds,[d,h,w]=s;
 root.name=item.type+' '+item.index;root.position.set(p[0]+d/2,p[1],p[2]+w/2);
 root.rotation.y=(item.side===1?Math.PI:0)+(item.flip?Math.PI:0);
 const home=item.houseRoom!=null?homeFinish(mats):null;
 const accent=item.theme==='cafe'?'rust':item.index%2?'blue':'teal';
 const key=home&&[item.type,d,h,w,accent].join(':');
 const cached=home?.templates.get(key);
 if(cached){
  root.add(cached.mesh.clone(false));root.houseTemplate=cached;cached.instances++;
  return root;
 }
 const {box,cyl,ball,finish}=maker(root,mats,home);
 const legs=(top,dx=d,dz=w,mat='darkWood')=>{for(const x of [-1,1])for(const z of [-1,1])box([x*(dx/2-.07),top/2,z*(dz/2-.07)],[.055,top,.055],mat);};
 const cup=(x,y,z)=>{cyl([x,y+.048,z],[.085,.096,.085],'white',1,.76);cyl([x,y+.099,z],[.065,.009,.065],'brown');};
 const succulent=(x,y,z)=>{
  cyl([x,y+.055,z],[.14,.11,.14],'pot',1,.74);
  cyl([x,y+.112,z],[.12,.01,.12],'soil');
  for(let i=0;i<5;i++){
   const a=i*2.4;
   ball([x+.043*Math.cos(a),y+.15+i*.009,z+.043*Math.sin(a)],[.061,.125,.061],i%2?'leaf':'green',-.52*Math.cos(a));
  }
 };
 const books=(x,y,z,width,count=7)=>{for(let j=0;j<count;j++){const thick=width/count*.8,bh=.15+(j%3)*.045;box([x,y+bh/2,z-width/2+(j+.5)*width/count],[.19,bh,thick],['blue','red','cream','green','brown','yellow'][j%6]);}};
 const cabinet=(height,mat='wood')=>{box([0,height/2,0],[d*.98,height,w*.98],mat);box([0,height-.025,0],[d,.05,w],'lightWood');};
 switch(item.type){
 case 'sofa':
  legs(.13);box([0,.23,0],[d,.23,w],'darkWood',true);box([d*.35,.58,0],[d*.24,.64,w*.95],accent,true);
  for(const z of [-1,1])box([0,.48,z*w*.435],[d*.98,.42,w*.13],accent,true);
  for(let j=0;j<3;j++){
   const z=(j-1)*w*.265;
   box([-d*.10,.43,z],[d*.62,.18,w*.26],accent,.17);
   box([d*.18,.70,z],[d*.20,.42,w*.26],accent,.20,0,-.17);
  }
  box([-.04,.67,-w*.29],[.17,.34,.33],'linen',.28,.32,-.35);
  box([-.055,.66,w*.30],[.16,.33,.32],'rust',.28,-.38,-.29);break;
 case 'coffee':
  legs(h-.07);box([0,h-.035,0],[d,.07,w],'lightWood',true);box([.06,h+.02,.16],[.20,.04,.28],'blue');box([.06,h+.045,.16],[.18,.01,.25],'paper');cup(-.12,h,-.23);break;
 case 'media':
  cabinet(.46,'darkWood');box([-d*.48,.23,0],[.025,.31,w*.84],'wood');box([d*.07,.51,0],[.29,.07,.55],'black');box([d*.12,.87,0],[.08,.66,w*.82],'black',true);box([d*.067,.87,0],[.014,.59,w*.76],'screen');break;
 case 'bed':
  legs(.16);box([0,.26,0],[d,.21,w],'wood',true);box([d*.45,.48,0],[d*.10,.80,w],'lightWood',true);box([-d*.04,.43,0],[d*.89,.22,w*.94],'linen',true);
  box([-d*.23,.56,0],[d*.54,.13,w*.99],accent,true);
  box([-d*.30,.63,0],[d*.17,.025,w*.94],'linen',true);
  for(const z of [-1,1])box([d*.28,.608,z*w*.23],[d*.25,.16,w*.43],'white',.24,0,-.13);break;
 case 'dresser':
  cabinet(h);for(let j=0;j<3;j++){const y=(j+.5)*h/3;box([-d*.49,y,0],[.045,h*.29,w*.89],'lightWood');box([-d*.53,y,0],[.05,.035,.21],'metal',true);}break;
 case 'desk':
  legs(.73);box([0,.76,0],[d,.06,w],'lightWood',true);
  box([.13,.81,0],[.20,.04,.30],'black');box([.14,.90,0],[.04,.18,.06],'metal');
  box([.14,1.05,0],[.05,.34,.57],'black',true);box([.112,1.05,0],[.012,.29,.52],'screen');
  box([-.13,.805,0],[.15,.03,.43],'metal',true);cup(-.09,.79,w*.34);succulent(.12,.79,-w*.38);break;
 case 'basin':
  cabinet(.78,'wood');box([-d*.49,.44,0],[.035,.62,w*.90],'lightWood');
  box([-d*.53,.66,0],[.04,.025,.22],'chrome');
  box([0,.83,0],[d,.11,w],'white',true);box([-.03,.89,0],[d*.63,.025,w*.73],'chrome',true);
  cyl([d*.36,.965,0],[.037,.19,.037],'chrome');box([.12,1.05,0],[.16,.037,.036],'chrome',true);break;
 case 'toilet':
  cyl([-.01,.16,0],[.33,.32,.26],'white',1,.83);
  ball([-.065,.32,0],[.43,.25,.38],'white');cyl([-.065,.439,0],[.42,.04,.38],'cream');
  box([.197,.48,0],[.155,.63,.40],'white',true);cyl([.19,.8,0],[.055,.009,.055],'chrome');break;
 case 'kitchen':
  cabinet(.86,'cream');box([0,.89,0],[d,.09,w],'darkWood');for(let j=0;j<3;j++){const z=(j-1)*w/3;box([-d*.49,.44,z],[.035,.72,w*.30],'wood');box([-d*.53,.68,z],[.055,.028,.16],'chrome');}
  box([.03,.943,-w*.29],[d*.72,.015,w*.30],'chrome');box([.03,.954,-w*.29],[d*.52,.012,w*.22],'metal');cyl([d*.25,1.01,-w*.29],[.033,.14,.033],'chrome');
  box([.02,.946,w*.23],[d*.68,.016,w*.32],'black');for(const z of [-.10,.10])for(const x of [-.12,.12])cyl([x,.96,w*.23+z],[.15,.012,.15],'metal');break;
 case 'dining':
  legs(h-.075);box([0,h-.0375,0],[d,.075,w],'lightWood',true);
  for(const z of [-1,1]){cyl([0,h+.008,z*w*.28],[.22,.016,.22],'white');cup(d*.24,h,z*w*.28);}ball([0,h+.065,0],[.22,.13,.22],'green');break;
 case 'chair':
  legs(.43);box([0,.455,0],[d,.075,w],'lightWood',true);
  for(const z of [-1,1])box([d*.42,.67,z*w*.42],[.05,.48,.05],'darkWood');
  box([d*.43,.79,0],[.065,.30,w*.92],accent,true);box([-.02,.52,0],[d*.87,.065,w*.88],accent,true);break;
 case 'bookcase':
 case 'shelf':{
  const retail=item.type==='shelf',mat=retail?'metal':'wood';
  for(const z of [-1,1])box([0,h/2,z*(w/2-.03)],[d,.98*h,.06],mat);
  box([d*.46,h/2,0],[.065,h,w],mat);
  for(let j=0;j<4;j++){
   const y=.07+j*(h-.16)/4;box([0,y,0],[d,.055,w],retail?'cream':'lightWood');
   if(!retail)books(-d*.13,y+.03,0,w*.80);
   else for(let k=0;k<Math.max(6,Math.floor(w/.19));k++){
    const count=Math.max(6,Math.floor(w/.19)),z=-w*.43+k*w*.86/(count-1),color=['red','blue','yellow','green','cream','orange'][(j*3+k)%6];
    if((k+j)%3===0){cyl([-d*.18,y+.15,z],[.12,.24,.12],color,.75,1);cyl([-d*.18,y+.28,z],[.07,.035,.07],'white');}
    else{box([-d*.18,y+.115,z],[.16,.18,.13],color);box([-d*.265,y+.115,z],[.01,.065,.11],'paper');}
   }
  }
  box([0,h-.03,0],[d,.06,w],mat);break;}
 case 'checkout':
 case 'cafe-counter':{
  const cafe=item.type==='cafe-counter',counter=cafe?1.00:.90;cabinet(counter,cafe?'darkWood':'cream');box([0,counter,0],[d,.085,w],'lightWood');
  box([-.11,counter+.11,-w*.28],[.37,.20,.42],'black',true);box([-.16,counter+.24,-w*.28],[.07,.23,.38],'screen',true);box([-.37,counter+.05,-w*.28],[.26,.035,.30],'metal');
  if(cafe){box([.12,counter+.18,w*.28],[.42,.36,.62],'chrome',true);box([-.13,counter+.16,w*.28],[.08,.20,.51],'black');for(let j=0;j<3;j++)cup(-.30,counter,w*.07+j*.18);}
  else{box([.02,counter+.045,w*.22],[.54,.03,.64],'black');box([.06,counter+.065,w*.22],[.16,.035,.25],'red');}break;}
 case 'produce':
  box([0,.24,0],[d*.86,.48,w*.89],'darkWood');box([0,.69,0],[d,.14,w],'wood');
  for(const x of [-1,1])box([x*d*.47,.83,0],[.05,.23,w],'lightWood');
  for(const z of [-1,1])box([0,.83,z*w*.47],[d,.23,.05],'lightWood');
  for(let i=0;i<5;i++)for(let j=0;j<6;j++)ball([(i-2)*d*.15,.84+(i+j)%2*.04,(j-2.5)*w*.14],[.17,.16,.17],['red','orange','green'][(i+2*j)%3]);break;
 case 'crate':
  box([0,.25,0],[d*.98,.5,w*.98],'wood');for(const x of [-1,1])for(let j=0;j<3;j++)box([x*d*.495,.1+j*.16,0],[.025,.12,w],'lightWood');for(let j=0;j<5;j++)ball([0,.52,(j-2)*w*.16],[.13,.13,.13],'green');break;
 case 'cafe-table':
  cyl([0,.045,0],[d*.60,.09,w*.60],'metal');cyl([0,.39,0],[.09,.68,.09],'metal');cyl([0,h-.04,0],[d,.08,w],'lightWood');cup(-.13,h,-.16);cup(.13,h,.16);box([0,h+.013,0],[.18,.026,.12],'paper');break;
 case 'lamp':
  cyl([0,.04,0],[d,.08,w],'metal');cyl([0,.83,0],[.043,1.60,.043],'metal');cyl([0,h-.19,0],[d,.36,w],'shade',.62,1);break;
 case 'plant':
  cyl([0,.18,0],[d,.36,w],'pot',1,.70);cyl([0,.365,0],[d*.86,.015,w*.86],'soil');
  for(let j=0;j<7;j++){const a=j*2.39996,x=Math.cos(a)*d*.22,z=Math.sin(a)*w*.22;ball([x,.56+(j%3)*.11,z],[d*.48,.42,w*.43],j%2?'green':'leaf',Math.sin(a)*.65);}break;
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
  root.houseTemplate={cache:home.templates,key,instances:1,mesh:root.children[0]};
  home.templates.set(key,root.houseTemplate);
 }
 if(item.type==='lamp'){
  const light=new THREE.PointLight(0xffe6c2,0,8.5,2);light.position.set(0,h-.26,0);light.visible=false;light.castShadow=false;root.add(light);root.userData.interiorLight=light;
 }
 return root;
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
 constructor(root,{stableLighting=false}={}){this.root=root;this.materials=interiorMaterials();this.entries=new Map();this.roomEntries=new Map();this.shopLights=[];this.shopPool=[];this.lightPool=stableLighting?Array.from({length:6},()=>new THREE.PointLight(0xffe6c2,0,8.5,2)):[];for(const light of this.lightPool)this.root.add(light);this.lightPosition=new THREE.Vector3();}
 set(rows){
  const wanted=new Set();
  for(const row of rows)for(const item of row.interior||[]){
    if(item.nativeNode)continue; // already included in the original GLB
   const id=row.id+':'+item.index;wanted.add(id);
   let e=this.entries.get(id);
   const layout=JSON.stringify([item.type,item.bounds,item.side,item.flip,item.theme,item.asset,item.hash,item.yaw,item.houseRoom]);
   if(e&&e.layout!==layout){releaseInterior(e.root);this.entries.delete(id);e=null;}
   if(!e){const root=item.asset?createOriginalInterior(item):makeInteriorProp(item,this.materials);this.root.add(root);e={root,item,layout};this.entries.set(id,e);}
   e.intact=(row.damage?.[item.index]||0)<4;e.root.visible=e.intact&&e.inRange!==false;
   if(!e.root.visible&&e.root.userData.interiorLight)e.root.userData.interiorLight.visible=false;
  }
  for(const [id,e] of this.entries)if(!wanted.has(id)){releaseInterior(e.root);this.entries.delete(id);}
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
 setNight(night,player,radius=Infinity,maxLights=4){
  const lights=[];for(const e of this.entries.values()){
   if(e.item.houseRoom!=null){
    const p=e.root.position,dx=p.x-player.x,dz=p.z-player.z,limit=Math.min(radius,10)+(e.inRange?2:0);
    e.inRange=dx*dx+dz*dz<limit*limit&&Math.abs((player.y??0)-p.y)<2.6;
    e.root.visible=e.intact&&e.inRange;
    continue;
   }
   const distance=Math.hypot(e.root.position.x-player.x,e.root.position.z-player.z);
   e.inRange=distance<radius+(e.inRange?4:0);e.root.visible=e.intact&&e.inRange;
   const light=e.root.userData.interiorLight;if(!light)continue;
   if(!e.intact){light.visible=false;continue;}
   if(distance>=100){light.visible=false;continue;}
   lights.push({light,distance});
  }
  const occupied=[...this.roomEntries.values()].find(e=>roomContains(e.room,player));
  for(const e of this.roomEntries.values()){
   const p=e.room.lamp,distance=Math.hypot(p[0]-player.x,p[2]-player.z,((player.y??0)+1.4-p[1])*1.8);
   e.root.visible=distance<100;e.light.visible=false;
   // Prioritize the observer's own room. Do not light a switched-off
   // room with a point-light from its neighbour through a thin wall.
   if(e.root.visible&&e.on&&(!occupied||occupied.room.building!==e.room.building||occupied===e))
    lights.push({light:e.light,distance:occupied===e?0:distance,room:e.room});
  }
  const shop=this.shopLights.map(e=>{
   const [b,s]=e.row.bounds;
   const inside=player.x>=b[0]&&player.x<=b[0]+s[0]&&player.z>=b[2]&&player.z<=b[2]+s[2]&&(!Number.isFinite(player.y)||player.y>=b[1]-.3&&player.y<=b[1]+3.2);
   return {...e,inside,distance:Math.hypot(e.position.x-player.x,e.position.z-player.z)};
  }).filter(e=>e.distance<12&&!occupied).sort((a,b)=>Number(b.inside)-Number(a.inside)||a.distance-b.distance);
  const localShop=shop.find(e=>e.inside)?.row;
  const shopCount=Math.min(maxLights,localShop?4:2);
  const selected=shop.filter(e=>!localShop||e.row===localShop).slice(0,shopCount);
  // Calibrated on the original shop materials at the game's ACES exposure.
  // Keep shelf labels and tile joints visible under overlapping ceiling lights.
  for(const e of selected)lights.push({shop:e,position:e.position,distance:e.inside?-.1:e.distance});
  lights.sort((a,b)=>a.distance-b.distance);
  const level=Math.max(0,Math.min(1,Number.isFinite(night)?night:0));
  if(this.lightPool.length){
   for(let i=0;i<this.lightPool.length;i++){
    const slot=this.lightPool[i],entry=i<maxLights&&lights[i]?.distance<100?lights[i]:null,source=entry?.light;
    if(entry?.shop){slot.position.copy(this.root.worldToLocal(this.lightPosition.copy(entry.position)));slot.color.set(0xfff5e5);slot.distance=8.5;slot.intensity=entry.shop.inside?30:15;continue;}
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
    if(entry){if(!l.parent)this.root.add(l);l.position.copy(this.root.worldToLocal(this.lightPosition.copy(entry.position)));l.intensity=entry.shop.inside?30:15;}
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
