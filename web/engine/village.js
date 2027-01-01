import {collapseSections,setStructuralCuts,restoreCuts,shedSections,stopSections} from './structure_fracture.js';
import * as THREE from 'three';
import {tintStructure,tintNativeStructure} from './structure_damage.js';
import {streetReflection} from './street_finish.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {loadVerifiedModel} from './model_texture_loader.js';
import {startupFetch} from './startup_assets.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {VillageDamageMask,VillageRubble,villageParts,villageWindowSwing,VILLAGE_DOOR_INDEX,burnedOut,burnedPlot,buildingScorch} from './village_damage.js';
import {VillageRoads,VillageForest} from './village_landscape.js';
import {PublicParks} from './public_parks.js';
import {VillageInterior} from './village_interior.js';
import {rebuildPlot} from './town_growth.js';
import {fitHouseEntrance} from './house_finish.js';
import {terrainHeight} from './free_terrain.js';
import {measureBuildingEnvelope,fitBuildingShell,fitOriginalBuilding,mountNativeDoors,poseNativeDoors,applyNativeAperture,nativeDoorName,prepareModernVillageKit} from './model_fit.js';

// Vertex ranges in the four prepared CC0 assemblies. Verify the source bounds
// and exact triangle counts before separating a leaf; arbitrary custom models
// are left intact and use the fitted procedural door instead.
const RESIDENTIAL_KEYS=['residence-deck','residence-terrace','residence-concept'];
const VILLAGE_MODEL_KEYS=['house-a','house-b','shop-a','shop-b',...RESIDENTIAL_KEYS];
// Finish only explicitly surveyed, untextured surfaces. Existing mapped
// materials and the supplied model geometry remain unchanged. Two tiny
// reusable textures are generated once, never during the render loop.
const estateFinishes=new Map();
function estateFinishTexture(kind){
 if(estateFinishes.has(kind))return estateFinishes.get(kind);
 const n=128,data=new Uint8Array(n*n*4);let seed=39147;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  let v=246+((seed>>>24)-128)*.048;
  if(kind==='wood'){
   const lane=y%16,offset=((y>>4)%2)*64,edge=(x+offset)%128;
   v-=lane<2||edge<1?32:5+4*Math.sin(y*.82+Math.sin(x*.058)*.5);
  }
  const i=(y*n+x)*4;data[i]=data[i+1]=data[i+2]=Math.max(0,Math.min(255,v));data[i+3]=255;
 }
 const tex=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);
 tex.colorSpace=THREE.SRGBColorSpace;tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
 tex.magFilter=THREE.LinearFilter;tex.minFilter=THREE.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.needsUpdate=true;
 estateFinishes.set(kind,tex);return tex;
}
// The original graphite lever belongs to a different source material
// batch than the front leaf. Isolate its exact 24 triangles once, without
// regenerating any part of the building or cloning the entire source bank.
function attachTerraceEntranceHandle(root,owned){
 const leaf=root.getObjectByName('front_door');if(!leaf)return;
 let handle=null;
 root.traverse(o=>{
  if(handle||!o.isMesh||o.material?.name!=='Drainage_Graphite_Material')return;
  const g=o.geometry,p=g.attributes.position,index=g.index?.array;if(!p||!index)return;
  const selected=[],keep=[];
  const inside=i=>p.getX(i)>=-2.656&&p.getX(i)<=-2.543&&p.getY(i)>=1.014&&p.getY(i)<=1.166&&p.getZ(i)>=3.191&&p.getZ(i)<=3.249;
  for(let i=0;i<index.length;i+=3){
   const a=index[i],b=index[i+1],c=index[i+2];
   (inside(a)&&inside(b)&&inside(c)?selected:keep).push(a,b,c);
  }
  if(!selected.length)return;
  const remainder=g.clone();remainder.setIndex(keep);o.geometry=remainder;owned.push(remainder);
  const h=new THREE.BufferGeometry(),verts=[...new Set(selected)],map=new Map(verts.map((v,i)=>[v,i]));
  for(const [name,a] of Object.entries(g.attributes)){
   const values=new a.array.constructor(verts.length*a.itemSize);
   verts.forEach((v,i)=>{for(let j=0;j<a.itemSize;j++)values[i*a.itemSize+j]=a.array[v*a.itemSize+j];});
   h.setAttribute(name,new THREE.BufferAttribute(values,a.itemSize,a.normalized));
  }
  h.setIndex(selected.map(v=>map.get(v)));h.computeBoundingSphere();handle=new THREE.Mesh(h,o.material);
  handle.name='Original entrance lever';handle.castShadow=true;handle.receiveShadow=true;owned.push(h);
 });
 if(handle)leaf.add(handle);
}
// Preserve both original gate surfaces and adapt only the rear wing once
// at installation. The shared GLB buffers remain immutable for other users.
function prepareVillaGarage(root,fit,owned){
 const a=fit.garageAdaptation,rigs=new Map();if(!a)return rigs;
 const gates=fit.nativeObstacles.filter(p=>p.garage),rear=a.front+(a.rear-a.front)*a.depthScale;
 const zmap=z=>z>=a.front||z<=a.limit?z:z>=a.rear?a.front+(z-a.front)*a.depthScale:a.limit+(z-a.limit)*(rear-a.limit)/(a.rear-a.limit);
 for(const gate of gates){
  const pivot=new THREE.Group(),x=gate.bounds[0][0]+gate.bounds[1][0]/2;
  pivot.name=gate.node;pivot.position.set(x,gate.hingeHeight,gate.hingeZ);rigs.set(gate.node,pivot);
 }
 root.traverse(mesh=>{
  const original=mesh.geometry,p=original?.attributes.position;
  if(!mesh.isMesh||!p)return;
  let changed=false;
  for(let i=0;i<p.count;i++)if(p.getZ(i)<a.front||p.getZ(i)<-13.6&&p.getY(i)>a.floor+1e-5&&Math.abs(p.getX(i))<7.09){changed=true;break;}
  if(!changed&&!['FrontColor','Cladding_Siding_White_1'].includes(mesh.material?.name))return;
  const g=original.clone(),pos=g.attributes.position,n=g.attributes.normal;
  for(let i=0;i<pos.count;i++){
   const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i),lift=z<-13.6&&y>a.floor+1e-5&&Math.abs(x)<7.09;
   pos.setXYZ(i,x,lift?a.floor+(y-a.floor)*a.heightScale:y,zmap(z));
   if(n){const sy=lift?a.heightScale:1,sz=z>=a.front||z<=a.limit?1:z>=a.rear?a.depthScale:(rear-a.limit)/(a.rear-a.limit);
    const nx=n.getX(i),ny=n.getY(i)/sy,nz=n.getZ(i)/sz,len=Math.hypot(nx,ny,nz)||1;n.setXYZ(i,nx/len,ny/len,nz/len);}
  }
  g.computeBoundingBox();g.computeBoundingSphere();mesh.geometry=g;owned.push(g);
  if(!['FrontColor','Cladding_Siding_White_1'].includes(mesh.material?.name)||!g.index)return;
  const keep=[],selected=gates.map(()=>[]),index=g.index.array;
  const inside=(i,gate)=>{const [b,d]=gate.bounds,x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
   return x>=b[0]-.002&&x<=b[0]+d[0]+.002&&y>=b[1]-.002&&y<=gate.hingeHeight+.002&&z>=b[2]-.003&&z<=gate.hingeZ+.002;};
  for(let i=0;i<index.length;i+=3){
   const ids=[index[i],index[i+1],index[i+2]],k=gates.findIndex(gate=>ids.every(id=>inside(id,gate)));
   (k<0?keep:selected[k]).push(...ids);
  }
  for(let k=0;k<gates.length;k++){
   const ids=selected[k];if(!ids.length)continue;
   const pivot=rigs.get(gates[k].node),leaf=new THREE.BufferGeometry(),verts=[...new Set(ids)],map=new Map(verts.map((v,i)=>[v,i]));
   for(const [name,attr] of Object.entries(g.attributes)){
    const values=new attr.array.constructor(verts.length*attr.itemSize);
    verts.forEach((v,i)=>{for(let j=0;j<attr.itemSize;j++)values[i*attr.itemSize+j]=attr.array[v*attr.itemSize+j];});
    leaf.setAttribute(name,new THREE.BufferAttribute(values,attr.itemSize,attr.normalized));
   }
   leaf.setIndex(ids.map(v=>map.get(v)));leaf.translate(-pivot.position.x,-pivot.position.y,-pivot.position.z);
   leaf.computeBoundingSphere();const panel=new THREE.Mesh(leaf,mesh.material);panel.castShadow=true;panel.receiveShadow=true;pivot.add(panel);owned.push(leaf);
  }
  g.setIndex(keep);g.computeBoundingSphere();
 });
 for(const pivot of rigs.values()){
  if(!pivot.children.length)throw Error('Missing original garage panel '+pivot.name);
  root.add(pivot);
 }
 return rigs;
}
function finishResidentialSurfaces(model){
 model.traverse(o=>{
  const m=o.material,g=o.geometry,p=g?.attributes.position,normal=g?.attributes.normal;
  if(!o.isMesh||!m?.isMeshStandardMaterial||m.map||m.transparent||!p||!normal)return;
  const name=m.name,unfinished=name==='Interior_Unfurnished_Material';
  const kind=name==='Wood__Floor'?'wood':unfinished||['Cladding_Siding_White','M_0130_Gainsboro','C01_Vanilla_Cream'].includes(name)?'plaster':null;
  if(!kind)return;
  // Canonical metres rather than bounding-box UVs keep grain at the
  // same physical scale on each storey and on all exterior walls.
  const uv=new Float32Array(p.count*2);
  for(let i=0;i<p.count;i++){
   const nx=Math.abs(normal.getX(i)),ny=Math.abs(normal.getY(i)),nz=Math.abs(normal.getZ(i));
   const u=nx>nz&&nx>ny?p.getZ(i):p.getX(i),v=ny>=nx&&ny>=nz?p.getZ(i):p.getY(i);
   uv[i*2]=u/(kind==='wood'?1.5:.85);uv[i*2+1]=v/(kind==='wood'?1.25:.85);
  }
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  m.map=estateFinishTexture(kind);m.needsUpdate=true;
  if(!unfinished)return;
  // The supplied unfurnished house uses a single brown material even
  // on walls and ceilings. Keep its exact geometry but finish walls
  // in warm plaster and horizontal room floors in timber.
  const old=g.index?.array,plain=[],floor=[];
  for(let i=0;i<(old?.length??p.count);i+=3){
   const a=old?old[i]:i,b=old?old[i+1]:i+1,c=old?old[i+2]:i+2;
   const y=(p.getY(a)+p.getY(b)+p.getY(c))/3;
   const up=Math.min(normal.getY(a),normal.getY(b),normal.getY(c))>.9;
   (up&&((y>=-.02&&y<=.18)||Math.abs(y-3.18)<.05)?floor:plain).push(a,b,c);
  }
  m.color.setHex(0xe4ded3);m.roughness=.87;
  if(floor.length&&plain.length){
   const wood=m.clone();wood.name='Residential finished timber floor';wood.color.setHex(0xb28c69);wood.map=estateFinishTexture('wood');wood.roughness=.68;
   g.setIndex([...plain,...floor]);g.clearGroups();g.addGroup(0,plain.length,0);g.addGroup(plain.length,floor.length,1);o.material=[m,wood];
  }
 });
}
const DOOR_RANGES={
 'house-a':{'MI_Trim_MetalConcrete':[0,980,980,676]},
 'house-b':{'MI_Trim_MetalConcrete':[0,980,980,676]},
 'shop-a':{'MI_Trim_MetalConcrete':[856,268,3960,184],'MI_Glass':[125,4,769,2]},
 'shop-b':{'MI_Trim_MetalConcrete':[0,268,268,184],'MI_Glass':[116,4,584,2]}
};
// Batch immutable, opaque native geometry within each building. Preserve
// named interactive subtrees and the exact source material/vertex attributes.
// Do not merge independent buildings: their world-space damage masks differ.
function batchNativeBuilding(root,entry,asset,uniqueGeometries){
 const protectedNodes=new Set();
 const row=entry.row;
 for(const pivot of entry.garageDoorRigs?.values()||[])protectedNodes.add(pivot);
 for(const name of [...(row.fit?.windows||[]).map(p=>p.node),...(row.windows||[]).map(p=>p.node),...(row.interior||[]).map(p=>p.nativeNode)].filter(Boolean)){
  const node=entry.imported.getObjectByName(name);if(node)protectedNodes.add(node);
 }
 const groups=new Map();
 root.traverse(mesh=>{
  const g=mesh.geometry,m=mesh.material;
  if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.children.length||
     !g?.attributes.position||!m||Array.isArray(m)||m.transparent||m.transmission>0||
     mesh.customDepthMaterial||mesh.customDistanceMaterial||mesh.morphTargetInfluences||
     mesh.userData.villageWindow||mesh.onBeforeRender!==THREE.Object3D.prototype.onBeforeRender||
     mesh.onAfterRender!==THREE.Object3D.prototype.onAfterRender||
     Object.keys(g.morphAttributes||{}).length)return;
  const count=g.index?.count??g.attributes.position.count;
  if(g.drawRange.start!==0||g.drawRange.count<count)return;
  const attrs=Object.entries(g.attributes).sort(([a],[b])=>a.localeCompare(b));
  if(attrs.some(([name,a])=>a.isInterleavedBufferAttribute||!a.array||
     (['position','normal','tangent'].includes(name)&&!(a.array instanceof Float32Array))))return;
  const matrix=new THREE.Matrix4();
  for(let n=mesh;n!==root;n=n.parent){
   if(!n||!n.visible||protectedNodes.has(n))return;
   if(n.matrixAutoUpdate)n.updateMatrix();
   matrix.premultiply(n.matrix);
  }
  if(matrix.determinant()<=0)return;
  const signature=JSON.stringify([m.uuid,mesh.castShadow,mesh.receiveShadow,mesh.layers.mask,mesh.renderOrder,mesh.frustumCulled,!!g.index,
      attrs.map(([name,a])=>[name,a.itemSize,a.normalized,a.array.constructor.name,a.gpuType])]);
  if(!groups.has(signature))groups.set(signature,[]);
  groups.get(signature).push({mesh,matrix});
 });
 const owned=[],retained=[];
 asset.renderBatches??=new Map();
 let saved=0;
 for(const [signature,items] of groups){
  if(items.length<2)continue;
  const share=items.every(({mesh})=>!uniqueGeometries.has(mesh.geometry));
  const key=signature+'|'+items.map(({mesh,matrix})=>mesh.geometry.uuid+':'+matrix.elements.join(',')).join('|');
  let geometry=share?asset.renderBatches.get(key):null;
  if(!geometry){
   const copies=[];
   try{
    for(const {mesh,matrix} of items)copies.push(mesh.geometry.clone().applyMatrix4(matrix));
    geometry=mergeGeometries(copies,false);
    if(geometry){geometry.computeBoundingSphere();geometry.computeBoundingBox();}
   }catch(error){console.warn('Native building render batch:',error?.message||error);}
   finally{for(const g of copies)g.dispose();}
   if(!geometry)continue;
   if(share&&asset.renderBatches.size<48)asset.renderBatches.set(key,geometry);else owned.push(geometry);
  }
  const first=items[0].mesh,batch=new THREE.Mesh(geometry,first.material);
  // Preserve provenance for offline asset checks, without retaining any
  // extra geometry in a browser or touching the live scene graph.
  if(asset.recordBatch)asset.recordBatch(batch,items);
  batch.name='Batched original building surfaces';batch.castShadow=first.castShadow;batch.receiveShadow=first.receiveShadow;
  batch.layers.mask=first.layers.mask;batch.renderOrder=first.renderOrder;batch.frustumCulled=first.frustumCulled;
  batch.updateMatrix();batch.matrixAutoUpdate=false;root.add(batch);
  for(const {mesh} of items){mesh.removeFromParent();}
  retained.push(batch);saved+=items.length-1;
 }
 entry.imported.userData.villageBatchedDraws=saved;
 return ()=>{for(const batch of retained)batch.removeFromParent();for(const geometry of owned)geometry.dispose();};
}
export function preparedDoorTriangles(key,name,geometry){
 const range=DOOR_RANGES[key]?.[name],p=geometry.attributes.position;
 if(!range||!p||!geometry.index||p.count!==range[2])return null;
 const [start,count,,triangles]=range,end=start+count,keep=[],take=[],idx=geometry.index.array;
 for(let i=start;i<end;i++)if(Math.abs(p.getX(i))>.501||p.getY(i)<-.011||p.getY(i)>2.201||p.getZ(i)<4.765||p.getZ(i)>5.032)return null;
 for(let i=0;i<idx.length;i+=3){
  const tri=[idx[i],idx[i+1],idx[i+2]],inside=tri.filter(j=>j>=start&&j<end).length;
  if(inside&&inside!==3)return null;
  (inside?take:keep).push(...tri);
 }
 return take.length===triangles*3?{take,keep}:null;
}
// The authoritative server provides all scenery coordinates, collision sizes and health.
// A small local model bank may replace these original procedural facade meshes.
export function villageBoundsDistance(bounds,player){
 const [p,s]=bounds;
 return Math.hypot(Math.max(p[0]-player.x,0,player.x-p[0]-s[0]),Math.max(p[2]-player.z,0,player.z-p[2]-s[2]));
}
// Village entries own their ruin, while other plots are the ruin itself.
function debrisRoot(entry){return entry.ruin?.root??entry.root;}
export function setRuinVisible(entry,visible){
 const mesh=entry.worksite;
 if(mesh)mesh.visible=visible;
 debrisRoot(entry).visible=visible&&(!mesh||mesh.userData.phase==='clear');
}
// Align a new source's identifiable front door towards local +Z, then use
// the existing server doorway and floor. Older prepared GLBs retain their
// exact original orientation and native door extraction.
export function orientCityModel(raw){
 const group=new THREE.Group();group.add(raw);raw.updateWorldMatrix(true,true);
 if(raw.userData.modernVillageKit){group.userData.modernVillageKit=raw.userData.modernVillageKit;group.updateWorldMatrix(true,true);return group;}
 const box=new THREE.Box3().setFromObject(raw),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
 const candidates=[];
 raw.traverse(o=>{
  if(!nativeDoorName(o.name))return;
  const b=new THREE.Box3().setFromObject(o);if(b.isEmpty())return;
  const c=b.getCenter(new THREE.Vector3()),s=b.getSize(new THREE.Vector3());
  if(c.y>box.min.y+size.y*.65||b.min.y>box.min.y+Math.max(.8,size.y*.18)||s.y<.85||s.y>3.8)return;
  // Off-centre doors must NOT point along a vector from the centre of
  // an asymmetric roof/woodshed: that rotates the entire building diagonally.
  const axis=s.x<s.z?'x':'z',sign=c[axis]>=center[axis]?1:-1;
  if(s[axis]>Math.max(.5,s[axis==='x'?'z':'x']*.45))return;
  const distance=Math.abs(c[axis]-center[axis])/Math.max(.1,size[axis]);
  if(distance<.06)return;
  const namedEntrance=/(?:front|entrance|entry|main|exterior|external|automatic)/i.test(o.name);
  candidates.push({axis,sign,distance:distance+(namedEntrance?.35:0)});
 });
 candidates.sort((a,b)=>b.distance-a.distance);
 if(candidates.length){
  const {axis,sign}=candidates[0];
  raw.rotation.y+=axis==='x'?-sign*Math.PI/2:sign<0?Math.PI:0;
 }
 group.updateWorldMatrix(true,true);return group;
}

// Fit a real downloaded asset on its measured footprint. No proxy mesh.
export function fitConstructionPart(raw,part){
 const clone=raw.clone(true),root=new THREE.Group(),aligned=new THREE.Group();
 clone.updateMatrixWorld(true);
 const box=new THREE.Box3().setFromObject(clone),center=box.getCenter(new THREE.Vector3());
 if(box.isEmpty()||!Number.isFinite(part.scale)||part.scale<=0)throw Error('Invalid original construction asset');
 clone.position.sub(new THREE.Vector3(center.x,box.min.y,center.z));
 aligned.add(clone);aligned.scale.setScalar(part.scale);
 root.add(aligned);root.position.set(...part.position);root.rotation.y=part.yaw||0;root.updateMatrixWorld(true);
 if(part.fallSign)poseFallenFence(root,part,1);
 root.name='Original construction / '+part.asset;
 root.traverse(o=>{if(o.isMesh){o.castShadow=!o.material?.transparent;o.receiveShadow=true;}});
 return root;
}
function poseFallenFence(root,part,t){
 root.rotation.order='YXZ';
 root.rotation.x=(part.fallSign<0?-1:1)*Math.PI/2*t;
 root.position.y=part.position[1];root.updateMatrixWorld(true);
 const b=new THREE.Box3().setFromObject(root);
 root.position.y+=Math.max(0,part.position[1]-b.min.y);
 root.updateMatrixWorld(true);
}
// Associate each authored pane with the physical room directly behind it.
export function windowRoom(row,pane){
 const [b,s]=pane.bounds,x=b[0]+s[0]/2,y=b[1]+s[1]/2,z=b[2]+s[2]/2;
 const dx=pane.face===2?.5:pane.face===3?-.5:0,dz=pane.face===4?.5:pane.face===5?-.5:0;
 let best=null,score=Infinity;
 for(const room of row.rooms||[]){
  if(y<room.floor-.15||y>room.floor+3.1)continue;
  for(const [a,c,X,Z] of room.zones){
   const gap=Math.hypot(Math.max(a-x-dx,0,x+dx-X),Math.max(c-z-dz,0,z+dz-Z));
   if(gap>1.3)continue;
   const d=gap*4+Math.abs(y-room.floor-1.3)*.65+Math.hypot(x-room.lamp[0],z-room.lamp[2])*.04;
   if(d<score){score=d;best=room;}
  }
 }
 return best;
}
const WINDOW_WARM=new THREE.Color(0xffdb9c);
export function windowLightLevel(row,pane,night,roomIndex=pane?windowRoom(row,pane)?.index:null){
 if((row.hp??100)<=0||(row.damage?.[pane?.index]||0)>=4)return 0;
 const on=row.kind==='shop'?!!row.fit?.interiorLights?.length:!!(pane&&row.roomLights?.[roomIndex]===true);
 return on?THREE.MathUtils.smoothstep(night,.04,.80):0;
}
function prepareWindowLights(entry,placed){
 const row=entry.row,owned=[],lights=[],seen=new Set();
 const setup=(node,pane)=>{
  if(!node?.isMesh||seen.has(node))return;seen.add(node);
  const original=Array.isArray(node.material)?node.material:[node.material];
  const materials=original.map(m=>{
   if(!m?.isMeshStandardMaterial||!m.emissive)return m;
   const clone=m.clone();owned.push(clone);
   lights.push({pane,node,roomIndex:pane?windowRoom(row,pane)?.index:null,material:clone,base:m.emissive.clone(),intensity:m.emissiveIntensity,opacity:m.opacity});
   return clone;
  });
  node.material=Array.isArray(node.material)?materials:materials[0];
  node.userData.villageWindow=true;
 };
 for(const pane of row.windows||[])setup(placed.getObjectByName(pane.node),pane);
 // Some shop kits have authored storefront glass but no openable-window
 // records. Only exterior glazing is eligible, never fridges or furniture.
 if(row.kind==='shop'){
  placed.updateWorldMatrix(true,true);
  const [b,s]=row.bounds,box=new THREE.Box3(),center=new THREE.Vector3();
  placed.traverse(node=>{
   if(!node.isMesh||seen.has(node)||!/glass|glaz|window|pane/i.test(node.name))return;
   const mats=Array.isArray(node.material)?node.material:[node.material];
   if(!mats.some(m=>m?.transparent&&m.isMeshStandardMaterial))return;
   box.setFromObject(node);if(box.isEmpty())return;box.getCenter(center);
   if(center.y<b[1]+.3||center.y>b[1]+3.1)return;
   if(Math.min(Math.abs(center.x-b[0]),Math.abs(center.x-b[0]-s[0]),Math.abs(center.z-b[2]),Math.abs(center.z-b[2]-s[2]))>.85)return;
   setup(node,null);
  });
 }
 entry.windowLights=lights;
 return ()=>{for(const m of owned)m.dispose();entry.windowLights=[];};
}
export class VillageView{
 constructor(scene,{stableLighting=false,originalOnly=false,deferModels=false}={}){
  this.originalOnly=typeof window!=='undefined'||originalOnly;
  this.root=new THREE.Group();this.root.name='Hidden village';scene.add(this.root);
  this.treeRoot=new THREE.Group();this.buildingRoot=new THREE.Group();this.roadRoot=new THREE.Group();
  this.interiorRoot=new THREE.Group();this.interiorRoot.name='Village furnished interiors';
  this.constructionRoot=new THREE.Group();this.constructionRoot.name='Original construction site';
  this.treeRoot.worldRenderClass='Baeume';this.buildingRoot.worldRenderClass='Haeuser';this.roadRoot.worldRenderClass='Strassen';this.interiorRoot.worldRenderClass='Ladeninterior';this.constructionRoot.worldRenderClass='Baustelle';
  this.estateRoot=new THREE.Group();this.estateRoot.name='Residential sidewalks and entrances';this.estateRoot.worldRenderClass='Strassen';
  this.root.add(this.treeRoot,this.buildingRoot,this.roadRoot,this.interiorRoot,this.constructionRoot,this.estateRoot);
  this.constructionAssets=new Map();this.constructionKey='';this.constructionRow=null;this.constructionOwned=[];
  this.interior=new VillageInterior(this.interiorRoot,{stableLighting});
  this.cube=new THREE.BoxGeometry(1,1,1);
  this.forest=new VillageForest(this.treeRoot);
  this.roads=new VillageRoads(this.roadRoot,(...args)=>this.box(...args),{stableLighting,originalOnly:this.originalOnly});
  this.parkRoot=new THREE.Group();this.parkRoot.name="Public parks";this.parkRoot.worldRenderClass="Parks";this.root.add(this.parkRoot);
  this.parks=new PublicParks(this.parkRoot,this.roads.snowCover);
  this.walls=[0xb98d6c,0xd7bd9c,0xa5917c,0xb78a7a,0xd8c4ad,0x9f846d].map(color=>new THREE.MeshStandardMaterial({color,roughness:.93}));
  this.trim=new THREE.MeshStandardMaterial({color:0xb8ada0,roughness:.88});
  this.roof=new THREE.MeshStandardMaterial({color:0x43484b,roughness:.95});
  this.glass=new THREE.MeshStandardMaterial({color:0x567079,roughness:.28,metalness:.12});
  this.door=new THREE.MeshStandardMaterial({color:0x4b3c30,roughness:.78});
  this.entryMetal=new THREE.MeshStandardMaterial({color:0x465059,roughness:.49,metalness:.45});
  this.entryGlass=new THREE.MeshStandardMaterial({color:0xaac7d3,roughness:.21,transparent:true,opacity:.36,depthWrite:false,side:THREE.DoubleSide});
  this.entryWood=new THREE.MeshStandardMaterial({color:0x826b50,roughness:.78});
  this.signMat=new THREE.MeshStandardMaterial({color:0x375567,roughness:.85});

  this.modelPreparation=null;this.windowGlass=new Set();
  this.buildings=new Map();this.assetBank=new Map();this.modelStatus={};this.modelErrors={};this.roadKey='';this.treeKey='';
  this.rubble=new VillageRubble(scene);this.modelQueue=Promise.resolve();this.modelRequested=new Set();this.modelRetries=new Map();this.assetReady=deferModels?Promise.resolve():this.loadModels();
 }
 box(parent,p,s,mat){
  const m=new THREE.Mesh(this.cube,mat);m.position.set(...p);m.scale.set(...s);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;
 }
 sign(parent,label,x,y,z,angle,width=3.2,height=.66){
  if(!label||typeof document==='undefined')return;
  const c=document.createElement('canvas');c.width=512;c.height=96;const ctx=c.getContext('2d');
  ctx.fillStyle='#375567';ctx.fillRect(0,0,512,96);ctx.fillStyle='#f6e9cb';ctx.font='bold 58px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,256,48,480);
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
  const m=new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshStandardMaterial({map:tex,roughness:.85}));
  m.position.set(x,y,z);m.rotation.y=angle;parent.add(m);
 }
 fallbackBuilding(row){
  const [min,s]=row.bounds,[w,h,d]=s;const group=new THREE.Group();
  const p=[min[0]+w/2,min[1],min[2]+d/2];group.position.set(...p);
  const wall=this.walls[row.variant%this.walls.length],shop=row.kind==='shop';
  // A shell rather than the former completely solid building cube.
  const tx=w*.085,tz=d*.085,base=h*.025,roof=h*.14,wh=h-base-roof;
  this.box(group,[0,base/2,0],[w,base,d],this.trim);
  for(const side of [-1,1]){
   this.box(group,[side*(w-tx)/2,base+wh/2,0],[tx,wh,d],wall);
   this.box(group,[0,base+wh/2,side*(d-tz)/2],[w-2*tx,wh,tz],wall);
  }
  this.box(group,[0,h-roof/2,0],[w,roof,d],this.roof);
  // No extra 32 cm slab crossing a walkable door threshold.
  this.box(group,[0,h-.13,0],[w+.32,.26,d+.32],this.roof);
  this.box(group,[0,h-.48,0],[w+.18,.18,d+.18],this.trim);
  const front=p[0]<-65?1:-1,fx=front*w/2;
  for(const side of [-1,1]){
   for(let floor=1;floor<Math.floor(h/2.5)+1;floor++){
    const y=1.5+floor*2.25;if(y+.62>=h-.4)continue;
    for(const offset of [-3,0,3]){
     this.box(group,[side*(w/2+.02),y,offset],[.10,1.35,1.42],this.trim);
     this.box(group,[side*(w/2+.08),y,offset],[.05,1.12,1.18],this.glass);
     this.box(group,[offset,y,side*(d/2+.03)],[1.42,1.35,.10],this.trim);
     this.box(group,[offset,y,side*(d/2+.09)],[1.18,1.12,.05],this.glass);
    }
   }
  }
  if(!row.door)this.box(group,[fx+front*.035,1.12,0],[.10,2.24,1.25],this.door);
  for(const offset of [-2.9,2.9]){
   this.box(group,[fx+front*.04,1.55,offset],[.12,shop?2.25:1.4,shop?3.1:1.55],this.trim);
   this.box(group,[fx+front*.11,1.55,offset],[.05,shop?2.02:1.18,shop?2.85:1.32],this.glass);
  }
  if(shop){
   this.box(group,[fx+front*.7,2.95,0],[1.4,.18,8.9],this.signMat);
   this.sign(group,row.label,fx+front*.06,3.5,0,front*Math.PI/2);
  }
  return group;
 }
 // Separate the original prepared Quaternius door triangles from the merged
 // facade. No second model download is necessary. Custom assets use a fitted leaf.
 extractOriginalDoor(wrapper,asset,key){
  if(asset.size.x<9.8||asset.size.x>10.4||asset.box.max.z<4.95||asset.box.max.z>5.25)return null;
  wrapper.updateMatrixWorld(true);
  const pieces=[],owned=[],edits=[];
  wrapper.traverse(mesh=>{
   if(!mesh.isMesh||Array.isArray(mesh.material))return;
   const name=mesh.material.name||'';
   if(!['MI_Trim_MetalConcrete','MI_Glass'].includes(name))return;
   const g=mesh.geometry,split=preparedDoorTriangles(key,name,g);
   if(split)edits.push({mesh,g,...split});
  });
  if(edits.length!==Object.keys(DOOR_RANGES[key]||{}).length||!edits.some(e=>(e.mesh.material.name||'')==='MI_Trim_MetalConcrete'))return null;
  const center=asset.box.getCenter(new THREE.Vector3()),hinge=new THREE.Vector3(.5-center.x,-asset.box.min.y,4.90-center.z).applyMatrix4(wrapper.matrixWorld);
  for(const {mesh,g,keep,take} of edits){
   const remaining=g.clone();remaining.setIndex(keep);mesh.geometry=remaining;owned.push(remaining);
   const leaf=g.clone();leaf.setIndex(take);leaf.applyMatrix4(mesh.matrixWorld);leaf.translate(-hinge.x,-hinge.y,-hinge.z);
   const part=new THREE.Mesh(leaf,mesh.material);part.castShadow=true;part.receiveShadow=true;pieces.push(part);owned.push(leaf);
  }
  return {hinge,pieces,owned};
 }
 installDoor(entry,original=null){
  entry.doorPivot?.removeFromParent();
  for(const g of entry.doorGeometries||[])g.dispose();
  const row=entry.row,d=row.door;if(!d||entry.nativeOnly||row.fit?.nativeOnly)return;
  const [min,s]=row.bounds,center=new THREE.Vector3(min[0]+s[0]/2,min[1],min[2]+s[2]/2);
  const pivot=new THREE.Group();pivot.name='Village door '+row.id;
  entry.slidingDoors=null;
  if(entry.cityFit&&row.kind==='shop'){
   const floor=min[1]+s[1]*.025,h=d.height-floor,w=d.width/2;
   pivot.position.set(d.front-d.side*.025,floor,d.z);
   entry.slidingDoors=[];entry.doorGeometries=[];
   for(const side of [-1,1]){
    const leaf=new THREE.Group();const z=side*w/2;leaf.position.z=z;pivot.add(leaf);
    this.box(leaf,[0,h/2,0],[.045,h-.10,w-.075],this.entryGlass);
    for(const a of [-1,1]){
     this.box(leaf,[0,h/2,a*(w/2-.022)],[.085,h,.045],this.entryMetal);
     this.box(leaf,[0,a>0?h-.024:.024,0],[.085,.048,w],this.entryMetal);
    }
    this.box(leaf,[d.side*.065,h*.52,-side*(w/2-.08)],[.045,.22,.038],this.entryMetal);
    entry.slidingDoors.push({leaf,z,side});
    if(d.open)leaf.position.z=z+side*w;
   }
  }else if(entry.cityFit){
   const floor=min[1]+s[1]*.025,h=d.height-floor,w=d.width;
   pivot.position.set(d.front-d.side*.025,floor,d.z-d.side*w/2);
   this.box(pivot,[0,h/2,d.side*w/2],[.09,h,w],this.entryWood);
   for(const a of [-1,1])this.box(pivot,[d.side*.052,h*.5,d.side*(w/2+a*w*.43)],[.025,h*.96,.065],this.door);
   for(const y of [.08,.47,.91])this.box(pivot,[d.side*.052,h*y,d.side*w/2],[.025,.075,w*.88],this.door);
   this.box(pivot,[d.side*.073,h*.49,d.side*w*.82],[.085,.045,.14],this.entryMetal);
   entry.doorGeometries=[];
  }else if(original){
   pivot.position.copy(center).add(original.hinge);pivot.add(...original.pieces);entry.doorGeometries=original.owned;
  }else{
   const floor=min[1]+s[1]*.025,h=d.height-floor;
   pivot.position.set(d.front-d.side*.08,floor,d.z-d.side*d.width/2);
   this.box(pivot,[0,h/2,d.side*d.width/2],[.10,h,d.width],this.door);
   this.box(pivot,[d.side*.085,h*.49,d.side*d.width*.81],[.10,.08,.13],this.trim);
   entry.doorGeometries=[];
  }
  // Swing inward, about the original hinge. The doorway collider is shared
  // by the server; an open leaf is parked beside the passage.
  pivot.rotation.y=entry.slidingDoors?0:d.open?-Math.PI/2:0;entry.doorPivot=pivot;
  this.buildingRoot.add(pivot);this.updateDoor(entry);
 }
 updateDoor(entry){
  if(entry.ruin)return;
  const p=entry.doorPivot,d=entry.row.door;if(!d)return;
  if(entry.nativeOnly){
    entry.nativeDoorOpen=!!d.open;entry.nativeDoorDestroyed=(entry.row.damage?.[VILLAGE_DOOR_INDEX]||0)>=4;
    for(const [id,pivot] of entry.roomDoorRigs||[]){
     const target=entry.row.roomDoors[id].open?-Math.PI/2:0;
     if(pivot.rotation.y!==target)(entry.movingDoors??=new Map()).set(pivot,target);
     else entry.movingDoors?.delete(pivot);
    }
    for(const [id,pivot] of entry.garageDoorRigs||[]){
     const target=entry.row.roomDoors[id].open?Math.PI/2:0;
     if(pivot.rotation.x!==target)(entry.movingGarageDoors??=new Map()).set(pivot,target);
     else entry.movingGarageDoors?.delete(pivot);
    }
    for(const pane of entry.row.fit?.windows||[]){const node=entry.imported?.getObjectByName(pane.node);if(node)node.visible=(entry.row.damage?.[pane.index]||0)<4;const rig=entry.windowRigs?.get(pane.index);if(rig)rig.pivot.rotation.y=entry.row.openWindows?.[pane.index]?rig.yaw:0;}
    for(const item of entry.row.interior||[])if(item.nativeNode){
     const node=entry.imported?.getObjectByName(item.nativeNode);if(node)node.visible=(entry.row.damage?.[item.index]||0)<4;
    }
    return;
   }
  if(!p)return;
  p.visible=(entry.row.damage?.[VILLAGE_DOOR_INDEX]||0)<4;
  entry.doorAngle=d.open?-Math.PI/2:0;
  entry.doorSlide=d.open?d.width/2:0;
 }
 setWindowNight(night,reflection){
  for(const entry of this.buildings.values())if(entry.imported?.visible!==false)for(const e of entry.windowLights||[]){
   const level=entry.ruin?0:windowLightLevel(entry.row,e.pane,night,e.roomIndex??null);
   e.material.emissive.copy(e.base).lerp(WINDOW_WARM,level);
   e.material.emissiveIntensity=e.intensity*(1-level)+1.55*level;
   if(e.material.transparent)e.material.opacity=Math.min(1,e.opacity+.12*level);
   if(e.material.envMap)e.material.envMapIntensity=reflection;
  }
 }
 setModelPreparationRange(position,radius){
  this.modelPreparation={player:{x:position[0],y:position[1],z:position[2]},radius:radius+35};
 }
 modelInPreparationRange(entry){
  return !this.modelPreparation||villageBoundsDistance(entry.row.bounds,this.modelPreparation.player)<=this.modelPreparation.radius;
 }
 pendingBuildingInstances(){
  return [...this.buildings.values()].filter(e=>!e.imported&&!e.ruin&&this.modelInPreparationRange(e)&&VILLAGE_MODEL_KEYS.includes(e.key));
 }
 updateRange(player,radius){
  if(this.modelPreparation){
   this.modelPreparation.player=player;this.modelPreparation.radius=radius+35;
   const pending=this.pendingBuildingInstances().filter(e=>!e.installationError&&this.assetBank.has(e.key)&&this.modelStatus[e.key]!=='profile-mismatch');
   pending.sort((a,b)=>villageBoundsDistance(a.row.bounds,player)-villageBoundsDistance(b.row.bounds,player));
   // Cached templates can serve many plots. Install only one instance per
   // turn through the range scheduler, never a village-wide clone burst.
   if(pending.length){
    const entry=pending[0];
    try{this.installModel(entry);}catch(error){
     entry.installationError=String(error.message||error);
     this.modelStatus[entry.key]='error';this.modelErrors[entry.key]=entry.installationError;
     entry.imported?.removeFromParent();entry.imported=null;entry.mask.cuts.removeFromParent();
     console.warn('Original building instance:',entry.key,entry.installationError);
    }
   }
  }
  this.constructionRoot.visible=!!this.constructionRow&&villageBoundsDistance(this.constructionRow.bounds,player)<radius;
  // The new real buildings are streamed only on approach, never loaded
  // with the initial hotel scene or duplicated per NPC.
  this.parks.updateFootballRange(player,radius);
  const local=[...this.buildings.values()].filter(e=>VILLAGE_MODEL_KEYS.includes(e.key)&&!this.assetBank.has(e.key)&&!this.modelRequested.has(e.key)&&(this.modelRetries.get(e.key)?.at||0)<=performance.now()&&villageBoundsDistance(e.row.bounds,player)<(this.modelPreparation?this.modelPreparation.radius:Math.min(90,radius+20)))
   .sort((a,b)=>villageBoundsDistance(a.row.bounds,player)-villageBoundsDistance(b.row.bounds,player));
  if(local.length)this.loadModels(local.map(e=>e.key));
  // Cull entire distant buildings, including hidden damage fragments and
  // door leaves, without touching authoritative colliders or damage state.
  for(const e of this.buildings.values()){
   const visible=villageBoundsDistance(e.row.bounds,player)<radius;
   if(e.ruin){setRuinVisible(e,visible);continue;}
   const root=e.imported||e.fallback;
   if(root)root.visible=visible&&(!e.row.fit?.nativeOnly||!!e.imported);
   if(e.doorPivot)e.doorPivot.visible=visible&&(e.row.damage?.[VILLAGE_DOOR_INDEX]||0)<4;
   if(e.mask?.cuts)e.mask.cuts.visible=visible&&(e.mask.nativeOnly?!!e.mask.rim:
     (e.mask.cuts.geometry.attributes.position?.count||0)>0);
  }
 }
 step(dt){
  this.forest.step(dt);
  this.interior?.stepFurniture(dt);
  const falls=this.constructionFalls;
  if(falls?.length){
   for(const f of falls){f.age=Math.min(.65,f.age+Math.max(0,dt));poseFallenFence(f.root,f.part,Math.sin(f.age/.65*Math.PI/2));}
   if(falls.every(f=>f.age>=.65)){this.constructionKey='';this.setConstruction(this.constructionRow);}
  }
  const t=1-Math.exp(-Math.max(0,dt)*10);
  for(const e of this.buildings.values()){
   if(e.ruin){e.ruin.step(dt);continue;}
   if(e.nativeOnly){
    poseNativeDoors(e.nativeDoors,e.nativeDoorOpen,t,e.nativeDoorDestroyed);
    if(e.movingDoors?.size)for(const [pivot,target] of e.movingDoors){
     pivot.rotation.y+=(target-pivot.rotation.y)*t;
     if(Math.abs(target-pivot.rotation.y)<.001){pivot.rotation.y=target;e.movingDoors.delete(pivot);}
    }
    if(e.movingGarageDoors?.size)for(const [pivot,target] of e.movingGarageDoors){
     pivot.rotation.x+=(target-pivot.rotation.x)*t;
     if(Math.abs(target-pivot.rotation.x)<.001){pivot.rotation.x=target;e.movingGarageDoors.delete(pivot);}
    }
    continue;
   }
   if(e.doorPivot){
    if(e.slidingDoors)for(const {leaf,z,side} of e.slidingDoors)leaf.position.z+=(z+side*e.doorSlide-leaf.position.z)*t;
    else e.doorPivot.rotation.y+=(e.doorAngle-e.doorPivot.rotation.y)*t;
   }
  }
 }
 loadModels(requested=['house-a','house-b','shop-a','shop-b']){
  const keys=[...new Set(requested)].filter(key=>VILLAGE_MODEL_KEYS.includes(key)&&!this.modelRequested.has(key)&&!this.assetBank.has(key)&&(this.modelRetries.get(key)?.at||0)<=performance.now());
  for(const key of keys){this.modelRequested.add(key);this.modelStatus[key]='queued';}
  if(!keys.length)return this.modelQueue;
  // One decoder queue per existing model bank. Foreground preparation can
  // request the entry-area identities before the normal world stream.
  this.modelQueue=this.modelQueue.catch(()=>{}).then(()=>this.loadModelKeys(keys));
  return this.modelQueue;
 }
 async loadModelKeys(keys){
  if(typeof window==='undefined')return;
  const json=async url=>{try{return await startupFetch(url,r=>r.json(),{timeoutMs:8000,maxBytes:2*1024*1024});}catch(error){console.warn('Village manifest:',error.message);return null;}};
  const baseNeeded=keys.some(k=>!RESIDENTIAL_KEYS.includes(k));
  const [city,legacy]=await Promise.all([baseNeeded?json('/assets/polyhaven/world-models/manifest.json'):null,baseNeeded&&!this.originalOnly?json('/assets/village/manifest.json'):null]);
  const files=new Map((city?.format==='world-models-v1'&&Array.isArray(city.files)?city.files:[]).filter(f=>/^(house-a|house-b|shop-a|shop-b)-png\.glb$/.test(f.file||'')).map(f=>[f.file,f]));
  const expansion=keys.some(k=>RESIDENTIAL_KEYS.includes(k))?await json('/assets/polyhaven/residential/manifest.json'):null;
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Sequential decoding caps texture memory and avoids four simultaneous
  // expensive browser loads. Existing facades stay visible until ready.
  for(const key of keys){
   this.modelStatus[key]='loading';
   const file=key+'-png.glb',isExpansion=RESIDENTIAL_KEYS.includes(key),record=isExpansion?expansion?.files?.find(f=>f.file===file):files.get(file);
   const attempts=this.originalOnly?(record?[true]:[]):record?[true,false]:[false];
   let error='';
   for(const isCity of attempts){
    if(!isCity&&(!Array.isArray(legacy)||!legacy.includes(key)))continue;
    try{
     let gltf;
     if(isCity){
      gltf=await loadVerifiedModel(isExpansion?'/assets/polyhaven/residential/':'/assets/polyhaven/world-models/',record,isExpansion?[]:city.compressed_files,{loader,reliable:isExpansion});
     }else gltf=await loader.loadAsync('/assets/village/'+key+'.glb');
     const model=isCity&&!isExpansion?orientCityModel(prepareModernVillageKit(gltf.scene,record)):gltf.scene;
     if(isExpansion)finishResidentialSurfaces(model);
     const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3());
     if(![size.x,size.y,size.z].every(v=>Number.isFinite(v)&&v>.001))throw Error('Invalid bounds');
     // Only native architectural glazing shares the vehicle probe.
     // Keep every authored material, texture, window hinge and aperture.
     model.traverse(o=>{
      const m=o.material;
      if(!m?.isMeshStandardMaterial||!m.transparent||!/(glass|glaz|window)/i.test(m.name)||m.envMap)return;
      m.envMap=streetReflection();m.envMapIntensity=.54;
      if(isExpansion)m.roughness=Math.min(m.roughness,.24);
      this.windowGlass.add(m);
     });
     const measured=isExpansion?null:measureBuildingEnvelope(model);
     this.assetBank.set(key,{model,box,size,city:isCity,measured,hash:isCity?record.sha256:null});this.modelStatus[key]=isCity?'ready'+(record.provider==='local-licensed'?' (lokal)':''):'legacy';
     if(isCity)delete this.modelErrors[key];else if(error)this.modelErrors[key]=error;
     // In Free World the range scheduler installs the matching plots in
     // bounded batches. Other scenes keep their original eager behavior.
     if(!this.modelPreparation)for(const entry of this.buildings.values())if(entry.key===key)this.installModel(entry);
     if(isExpansion&&this.modelStatus[key]==='profile-mismatch')throw Error('Modellprofil stimmt nicht mit Server überein');
     this.modelRetries.delete(key);
     break;
    }catch(e){if(isExpansion)this.assetBank.delete(key);error=String(e.message||e).slice(0,160);console.warn('Optional village model',key,error);}
   }
   if(!this.assetBank.has(key)){this.modelStatus[key]='fallback';this.modelErrors[key]=error||'Kein Stadtmodell im Build';
    const n=(this.modelRetries.get(key)?.n||0)+1;this.modelRetries.set(key,{n,at:performance.now()+Math.min(60000,3000*2**Math.min(n-1,5))});this.modelRequested.delete(key);
   }
  }
 }
 installModel(entry){
  const asset=this.assetBank.get(entry.key);if(!asset||entry.imported||entry.ruin||!this.modelInPreparationRange(entry))return;
  const row=entry.row,[min,s]=row.bounds,front=row.door?.side??(min[0]+s[0]/2<-65?1:-1);
  if(row.fit?.nativeHash&&row.fit.nativeHash!==asset.hash){
   this.modelErrors[entry.key]='Originalmodell stimmt nicht mit dem physischen Profil ueberein';
   this.modelStatus[entry.key]='profile-mismatch';return;
  }
  const clone=asset.model.clone(true),placed=new THREE.Group(),wrapper=new THREE.Group();
  placed.name='Original GLB '+entry.key;placed.position.set(min[0]+s[0]/2,min[1],min[2]+s[2]/2);wrapper.rotation.y=front*Math.PI/2;
  const floor=row.fit?.entrance?.floor??s[1]*.025;
  const fitted=row.fit?.expansion?clone:Number.isFinite(row.fit?.nativeScale)
    ?fitOriginalBuilding(clone,row.fit.nativeScale,[0,0,0],floor,asset.measured)
    :fitBuildingShell(clone,[s[2],s[1],s[0]],[0,0,0],floor,asset.measured);
  // The cut is performed in the fitted canonical coordinate system,
  // before the entire building is rotated and placed on its street plot.
  const apertureGeometry=applyNativeAperture(fitted,row.fit?.apertureRepair);
  const garageRigs=prepareVillaGarage(fitted,row.fit||{},apertureGeometry);
  if(row.fit?.expansion){
   // Correct only the measured local architectural apertures, once on
   // model installation; do not touch unrelated materials or geometry.
   for(const cut of row.fit.architectureCuts||[]){
    const low=new THREE.Vector3(...cut.min),high=new THREE.Vector3(...cut.max),box=new THREE.Box3(low,high);
    const targets=[];fitted.traverse(o=>{if(o.isMesh&&o.name!=='front_door'&&new THREE.Box3().setFromObject(o).intersectsBox(box))targets.push(o.name);});
    for(const node of targets)apertureGeometry.push(...applyNativeAperture(fitted,{...cut,node,keepIndexed:true}));
   }
   const stair=row.fit.nativeWalk;
   if(stair?.patches?.length){
    const timber=new THREE.MeshStandardMaterial({name:'Residential surveyed floor',color:0xb28c69,roughness:.72,map:estateFinishTexture('wood')});
    // A one millimetre visual offset avoids fighting an existing original
    // floor while keeping render and physical support within tolerance.
    const addSlab=(patches,bottom,top)=>{
     for(const [x0,z0,x1,z1] of patches){
      const geo=new THREE.BoxGeometry(x1-x0,top-bottom,z1-z0),uv=geo.attributes.uv;
      const pos=geo.attributes.position,n=geo.attributes.normal;
      for(let i=0;i<uv.count;i++){
       uv.setXY(i,(Math.abs(n.getX(i))>.5?pos.getZ(i):pos.getX(i))/(1.5),
        (Math.abs(n.getY(i))>.5?pos.getZ(i):pos.getY(i))/1.25);
      }
      geo.translate((x0+x1)/2,(bottom+top)/2,(z0+z1)/2);
      const mesh=new THREE.Mesh(geo,timber);mesh.name='Surveyed physical floor';mesh.castShadow=mesh.receiveShadow=true;
      fitted.add(mesh);apertureGeometry.push(geo);
     }
    };
    addSlab(stair.basePatches||[],.005,stair.base+.002);
    addSlab(stair.patches,stair.bottom,stair.upper+.002);
    const railBox=(x,y,z,w,h,d)=>{
     const g=new THREE.BoxGeometry(w,h,d),m=new THREE.Mesh(g,this.entryWood);
     m.name='Residential stair guard';m.position.set(x,y,z);m.castShadow=m.receiveShadow=true;
     fitted.add(m);apertureGeometry.push(g);
    };
    for(const [x,z0,,z1] of stair.rails||[]){
     const length=z1-z0;
     railBox(x,stair.upper+.95,(z0+z1)/2,.075,.075,length);
     const count=Math.ceil(length/.32);
     for(let i=0;i<=count;i++)railBox(x,stair.upper+.46,z0+length*i/count,.045,.92,.045);
    }
    // Material is owned by this building, not the shared original template.
    apertureGeometry.push({dispose:()=>timber.dispose()});
   }
  }
  if(row.modelKey==='residence-terrace')attachTerraceEntranceHandle(fitted,apertureGeometry);
  if(row.fit?.generatedDoor){
   const d=row.fit.entrance,leaf=new THREE.Group();
   leaf.name='front_door';leaf.position.set(d.x-d.width/2,d.floor,d.z);
   this.box(leaf,[d.width/2,(d.height-d.floor)/2,0],[d.width,d.height-d.floor,.075],this.entryWood);
   this.box(leaf,[d.width*.85,(d.height-d.floor)*.48,.065],[.12,.06,.10],this.entryMetal);
   fitted.add(leaf);
  }
  for(const item of row.fit?.nativeObstacles||[]){
   if(!item.generated)continue;
   const [b,s]=item.bounds,[hx,hz]=item.hinge;
   const geo=new THREE.BoxGeometry(...s);geo.translate(b[0]+s[0]/2-hx,s[1]/2,b[2]+s[2]/2-hz);
   const leaf=new THREE.Mesh(geo,this.entryWood);leaf.name=item.node;leaf.position.set(hx,b[1],hz);
   leaf.castShadow=true;leaf.receiveShadow=true;
   // Attach a lever to the generated leaf, never the static wall.
   const across=s[0]>s[2]?0:2,free=across===0?(hx<b[0]+s[0]/2?b[0]+s[0]-.13:b[0]+.13):(hz<b[2]+s[2]/2?b[2]+s[2]-.13:b[2]+.13);
   const gripGeo=new THREE.BoxGeometry(across===0?.12:.12,.05,across===0?.12:.12);
   const grip=new THREE.Mesh(gripGeo,this.entryMetal);grip.position.set(across===0?free-hx:b[0]+s[0]/2-hx,.98,across===2?free-hz:b[2]+s[2]/2-hz);leaf.add(grip);
   fitted.add(leaf);apertureGeometry.push(geo,gripGeo);
  }
  if(row.fit?.nativeWalk?.generated){
   const stair=row.fit.nativeWalk;let previous=stair.base;
   for(const [x0,z0,x1,z1,top] of stair.steps){
    const g=new THREE.BoxGeometry(x1-x0,top-stair.base,z1-z0);
    const mesh=new THREE.Mesh(g,this.entryWood);mesh.name='Surveyed stair tread';mesh.position.set((x0+x1)/2,(stair.base+top)/2,(z0+z1)/2);
    mesh.castShadow=mesh.receiveShadow=true;fitted.add(mesh);apertureGeometry.push(g);previous=top;
   }
  }
  if(row.kind==='house'&&row.fit?.nativeWalk&&!row.fit?.expansion)fitHouseEntrance(fitted,floor);
  wrapper.add(fitted);placed.add(wrapper);placed.userData.buildingFit=fitted.userData.buildingFit;
  // No floor, facade, sign, window, furniture or replacement door meshes.
  // Keep the entire downloaded scene and the source material assignments.
  for(const pane of row.fit?.windows||[]){const node=fitted.getObjectByName(pane.node);if(!node?.isMesh)throw Error('Missing original glass '+pane.node);node.userData.villageWindow=true;}
  entry.fallback?.removeFromParent();entry.release?.();entry.fallback=null;
  entry.doorPivot?.removeFromParent();entry.doorPivot=null;
  for(const g of entry.doorGeometries||[])g.dispose();entry.doorGeometries=[];entry.slidingDoors=null;
  entry.nativeOnly=true;entry.nativeRoot=wrapper;entry.fittedRoot=null;entry.cityFit=!!asset.city;
  this.buildingRoot.add(entry.mask.cuts);
  entry.mask.cuts.visible=!!entry.mask.rim||!!entry.mask.cuts.geometry?.attributes.position?.count;
  this.buildingRoot.add(placed);entry.imported=placed;
  entry.nativeDoors=mountNativeDoors(placed,{axis:'x',side:front,kind:row.kind,motion:row.fit?.entrance?.motion??1,names:row.fit?.expansion?['front_door']:null,surveyed:!!row.fit?.expansion});
  // The GLB leaf origin sits on the hinge pin. Keep its child handle
  // attached and the jamb static when partitioning the batch.
  entry.roomDoorRigs=new Map();entry.garageDoorRigs=new Map();
  for(const [id,part] of Object.entries(row.roomDoors||{})){
   if(part.garage){const pivot=garageRigs.get(part.node);if(!pivot)throw Error('Missing garage hinge '+part.node);pivot.rotation.x=part.open?Math.PI/2:0;entry.garageDoorRigs.set(id,pivot);continue;}
   const node=placed.getObjectByName(part.node);
   if(!node?.isMesh)throw Error('Missing original room door '+part.node);
   const pivot=new THREE.Group();pivot.name='Room hinge '+part.node;
   pivot.position.copy(placed.worldToLocal(node.getWorldPosition(new THREE.Vector3())));
   placed.add(pivot);pivot.attach(node);pivot.rotation.y=part.open?-Math.PI/2:0;
   entry.roomDoorRigs.set(id,pivot);
  }
  entry.windowRigs=new Map();placed.updateWorldMatrix(true,true);
  for(const pane of row.windows||[]){
   const node=placed.getObjectByName(pane.node);if(!node?.isMesh)continue;
   const {hinge,yaw}=villageWindowSwing(pane),pivot=new THREE.Group();pivot.name='Window hinge '+pane.index;
   pivot.position.copy(placed.worldToLocal(new THREE.Vector3(...hinge)));placed.add(pivot);pivot.updateWorldMatrix(true,true);pivot.attach(node);
   entry.windowRigs.set(pane.index,{pivot,yaw});
  }
  const releaseWindows=prepareWindowLights(entry,placed);
  // Attach shader damage AFTER the native leaves/windows have been moved
  // out of the static wrapper. Batch only the remaining opaque static meshes.
  const releaseBatch=batchNativeBuilding(wrapper,entry,asset,new Set(apertureGeometry));
  const releaseNative=entry.mask.attach(placed,true);
  entry.release=()=>{releaseNative();releaseBatch();releaseWindows();for(const g of apertureGeometry)g.dispose();};
  this.updateDoor(entry);poseNativeDoors(entry.nativeDoors,entry.nativeDoorOpen,1,entry.nativeDoorDestroyed);
  if(row.door?.usable===false)this.modelErrors[entry.key]='Originalmodell: kein begehbarer Eingang nachgewiesen';
  else if(row.door?.enabled!==false&&!entry.nativeDoors.length)this.modelErrors[entry.key]='Keine getrennte Original-Tuer im GLB';
  this.syncInteriors();
 }
 syncInteriors(){
  this.interior.set([...this.buildings.values()].filter(e=>!e.ruin&&(e.imported||!this.originalOnly&&!e.row.fit?.nativeOnly)).map(e=>e.row));
 }
 collapse(entry,animate){
  if(entry.ruin)return;
  entry.ruin=burnedPlot(entry.row,animate,entry.imported||entry.fallback);
  entry.mask.clearRim();
  this.buildingRoot.add(entry.ruin.root);
  for(const node of [entry.imported,entry.fallback,entry.doorPivot,entry.mask.cuts])if(node)node.visible=false;
 }
 setDamage(damage={},fractures={}){
  const before=this.siteFractures;
  this.siteDamage=damage;this.siteFractures=fractures;
  if(this.rebuilding){
   const mesh=this.rebuilding.worksite;
   tintStructure(mesh,damage[mesh.userData.rebuildKey]);
  }
  for(const child of this.constructionRoot.children){
   const id=child.userData.fireSite;
   if(!id)continue;
   const record=fractures[id],start=before?.[id]?.cuts?.length||0;
   if(before&&record?.cuts?.length>start&&this.constructionRoot.visible)
    shedSections(child,id,record.cuts.slice(start),record.point);
   else if(!record)stopSections(child,id);
   tintNativeStructure(child,damage[id]);
   setStructuralCuts(child,record);
  }
 }
 syncRebuild(site,plots){
  const entry=site&&(this.buildings.get(site.id)??plots?.get(site.id)),previous=this.rebuilding;
  if(previous){
   const mesh=previous.worksite;
   if(previous===entry&&mesh.userData.phase===site.phase)return;
   // Preserve the last distance cull if work stops or moves to another lot.
   debrisRoot(previous).visible=mesh.visible;
   mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
   previous.worksite=null;this.rebuilding=null;
  }
  // Only authoritative scenery may remove the ruin and restore its doors.
  const ruin=entry&&debrisRoot(entry);
  if(!ruin?.parent||!['clear','foundation','frame','roof'].includes(site.phase))return;
  const mesh=rebuildPlot(site,this.roads.snowCover);
  this.rebuilding=entry;entry.worksite=mesh;
  mesh.userData.rebuildKey='rebuild:'+site.id;
  tintStructure(mesh,this.siteDamage?.[mesh.userData.rebuildKey]);
  setRuinVisible(entry,ruin.visible);
  ruin.parent.add(mesh);
 }
 async constructionAsset(part){
  const key=part.asset+':'+part.hash;
  if(!this.constructionAssets.has(key)){
   const job=(async()=>{
    const r=await fetch('/assets/polyhaven/world-models/manifest.json',{cache:'no-store'});
    if(!r.ok)throw Error('Construction manifest HTTP '+r.status);
    const m=await r.json(),record=m.files?.find(f=>f.file===part.asset+'-png.glb'&&f.sha256===part.hash);
    if(!record||m.format!=='world-models-v1')throw Error('Construction model identity mismatch');
    return (await loadVerifiedModel('/assets/polyhaven/world-models/',record,m.compressed_files)).scene;
   })();
   this.constructionAssets.set(key,job);
   job.catch(()=>{if(this.constructionAssets.get(key)===job)this.constructionAssets.delete(key);});
  }
  return this.constructionAssets.get(key);
 }
 setTerrain(doc){this.terrain=doc;this.parks.setTerrain(doc);this.updateConstructionSurface();this.updateEstateHeight();}
 updateConstructionSurface(){const mesh=this.constructionSurface;if(!mesh||!this.terrain)return;const a=mesh.geometry.attributes.position;for(let i=0;i<a.count;i++){a.setY(i,terrainHeight(this.terrain,a.getX(i)+mesh.position.x,a.getZ(i)+mesh.position.z)+.018-mesh.position.y);}a.needsUpdate=true;mesh.geometry.computeVertexNormals();mesh.geometry.computeBoundingSphere();}
 setConstruction(row){
  const key=row?JSON.stringify([row.bounds,row.parts]):'';
  const previous=new Map((this.constructionRow?.parts||[]).map(p=>[p.id,p]));
  this.constructionRow=row;
  if(key===this.constructionKey){
   for(const [name,rig] of Object.entries(this.constructionCabinDoors||{}))poseNativeDoors(rig,(row?.doors?.[name]||(name==='lower'?row?.door:null))?.open);
   return;
  }
  this.constructionKey=key;this.constructionCabinDoors={};this.constructionFalls=[];
  for(const child of this.constructionRoot.children)if(child.userData.fireSite){
   const id=child.userData.fireSite;
   const body=row?.parts?.find(p=>p.asset===(id==='cabin'?'construction-cabin':'construction-frame'));
   if(body?.hp===0&&previous.get(body.id)?.hp>0&&this.constructionRoot.visible){
    const batches=[];
    child.traverseVisible(mesh=>{if(mesh.isMesh)batches.push({mesh});});
    if(!collapseSections(child,id,body.bounds,batches))shedSections(child,id,[body.bounds.flat()]);
   }else stopSections(child,id);
   restoreCuts(child);tintNativeStructure(child);
  }
  for(const item of this.constructionOwned)item.dispose?.();
  this.constructionOwned=[];this.constructionRoot.clear();this.constructionSurface=null;
  if(!row)return;
  const [b,s]=row.bounds,g=new THREE.PlaneGeometry(s[0],s[2],Math.ceil(s[0]/.5),Math.ceil(s[2]/.5));
  g.rotateX(-Math.PI/2);const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*s[0]/3,uv.getY(i)*s[2]/3);
  const surface=new THREE.Mesh(g,this.roads.materials.path);
  surface.name='Construction dirt surface';surface.position.set(b[0]+s[0]/2,b[1]+.010,b[2]+s[2]/2);
  surface.receiveShadow=true;this.constructionRoot.add(surface);this.constructionOwned.push(g);this.constructionSurface=surface;this.updateConstructionSurface();
  if(typeof window==='undefined')return;
  this.modelStatus.construction='loading';delete this.modelErrors.construction;
  (async()=>{
   const groups=new Map();
   for(const p of row.parts||[]){
    // The original excavator is now owned exclusively by TrafficView.
    if(p.asset==='construction-excavator'||(p.hp<=0&&!p.fallSign))continue;
    if(!/^construction-(frame|fence|cabin)$/.test(p.asset)||!/^([a-f0-9]{64})$/.test(p.hash))throw Error('Invalid construction asset record');
    const id=p.asset+':'+p.hash;if(!groups.has(id))groups.set(id,[]);groups.get(id).push(p);
   }
   for(const parts of groups.values()){
    const raw=await this.constructionAsset(parts[0]);
    if(this.constructionKey!==key)return;
    const standing=[];
    for(const p of parts){
     if(p.fallSign&&previous.has(p.id)&&!previous.get(p.id).fallSign){
      const root=fitConstructionPart(raw,{...p,fallSign:0});this.constructionRoot.add(root);this.constructionFalls.push({root,part:p,age:0});
     }else standing.push(p);
    }
    const roots=standing.map(p=>fitConstructionPart(raw,p));
    if(!roots.length)continue;
    if(roots.length===1){
     this.constructionRoot.add(roots[0]);
     if(parts[0].asset!=='construction-fence'){
      const id=parts[0].asset==='construction-cabin'?'cabin':'construction';
      roots[0].userData.fireSite=id;
      buildingScorch(roots[0],this.siteScars?.get(id));
     }
     if(parts[0].asset==='construction-cabin'&&this.constructionRow?.door){
      const doors=this.constructionRow.doors||{lower:this.constructionRow.door};
      const root=roots[0],position=root.position.clone();
      // The build measured repairs in the fitted model's local metric
      // coordinates. Use the same coordinates before mounting the leaf.
      root.position.set(0,0,0);root.updateMatrixWorld(true);
      for(const door of Object.values(doors))for(const spec of door.repairs||[])this.constructionOwned.push(...applyNativeAperture(root,spec));
      root.position.copy(position);root.updateMatrixWorld(true);
      for(const [name,door] of Object.entries(doors)){
       const rig=mountNativeDoors(root,{axis:door.axis,side:door.side,kind:'house',motion:door.motion,names:door.names||['door_lower'],elevated:!!door.elevated});
       if(!rig.length)throw Error('Missing original cabin door '+name);
       this.constructionCabinDoors[name]=rig;poseNativeDoors(rig,door.open);
      }
     }
     continue;
    }
    // Many fence panels: one draw call per authored mesh/material, rather
    // than one draw call for every panel. Share the original GPU resources.
    const lists=roots.map(r=>{const out=[];r.traverse(o=>{if(o.isMesh)out.push(o);});return out;});
    for(let i=0;i<lists[0].length;i++){
     const source=lists[0][i],mesh=new THREE.InstancedMesh(source.geometry,source.material,roots.length);
     for(let j=0;j<roots.length;j++)mesh.setMatrixAt(j,lists[j][i].matrixWorld);
     mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.castShadow=source.castShadow;mesh.receiveShadow=true;
     mesh.name='Original construction fence instances';this.constructionRoot.add(mesh);this.constructionOwned.push(mesh);
    }
   }
   if(this.siteDamage)this.setDamage(this.siteDamage,this.siteFractures);
   this.modelStatus.construction='ready';delete this.modelErrors.construction;
  })().catch(error=>{if(this.constructionKey===key){this.modelStatus.construction='error';this.modelErrors.construction=String(error.message||error).slice(0,180);console.warn('Original construction site:',error);}});
 }
 // Apply a single server-confirmed Voronoi damage cell without rebuilding
 // every building, road, tree and imported GLB in the world.
 applyPartDamage(id,index,stage,doorOpen){
  const entry=this.buildings.get(id);
  if(!entry||!Number.isInteger(index)||!Number.isInteger(stage))return false;
  const row=entry.row,old=row.damage?.[index]||0,wasOpen=!!row.door?.open;
  row.damage??={};
  if(stage>0)row.damage[index]=stage;else delete row.damage[index];
  if(typeof doorOpen==='boolean'&&row.door)row.door.open=doorOpen;
  if(stage===old&&wasOpen===!!row.door?.open)return true;
  if(old<4&&stage>=4){
   const broken=villageParts(row).find(part=>part.index===index);
   if(broken)this.rubble.spawn(broken);
  }
  entry.mask.update(row);
  this.updateDoor(entry);
  if(index>=512)this.syncInteriors();
  return true;
 }
 setEstatePaths(rows){
  const paths=rows.flatMap(r=>r.estatePaths||[]),key=JSON.stringify(paths);
  if(this.estateKey===key)return;this.estateKey=key;
  for(const mesh of this.estateRoot.children)mesh.geometry.dispose();this.estateRoot.clear();
  if(!paths.length)return;
  // Resample the curved roadside ribbon once. Continuous vertices and a
  // shared paving material keep it visually seamless and one draw call.
  const positions=[],uvs=[],indices=[];
  for(const path of paths){
   if(path.points.length<2)continue;
   const points=[];
   for(let j=1;j<path.points.length;j++){
    const a=path.points[j-1],b=path.points[j],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.45));
    for(let i=0;i<n;i++)points.push([a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n]);
   }
   points.push(path.points.at(-1));const base=positions.length/3,half=path.width/2;
   for(let i=0;i<points.length;i++){
    const a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)],p=points[i],dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;
    for(const side of [-1,1]){const x=p[0]+side*dz/l*half,z=p[1]-side*dx/l*half;positions.push(x,path.kind==='entrance'?.026:.023,z);uvs.push(x/2,-z/2);}
    if(i>0){const n=base+i*2;indices.push(n-2,n,n-1,n-1,n,n+1);}
   }
  }
  if(!positions.length)return;
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));geo.setIndex(indices);geo.computeVertexNormals();
  // Force upward triangle winding regardless of road orientation.
  if(geo.attributes.normal.getY(0)<0){for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];geo.setIndex(indices);geo.computeVertexNormals();}
  const mesh=new THREE.Mesh(geo,this.roads.materials.walk);mesh.name='Paved residential footpaths';mesh.userData.estateHeight=Float32Array.from(positions.filter((v,i)=>i%3===1));mesh.receiveShadow=true;this.estateRoot.add(mesh);this.updateEstateHeight();
 }
 updateEstateHeight(){
  for(const mesh of this.estateRoot.children){
   const pos=mesh.geometry.attributes.position,y=mesh.userData.estateHeight;
   for(let i=0;i<pos.count;i++)pos.setY(i,y[i]+(this.terrain?terrainHeight(this.terrain,pos.getX(i),pos.getZ(i)):0));
   pos.needsUpdate=true;mesh.geometry.computeVertexNormals();mesh.geometry.computeBoundingSphere();
  }
 }
 setRoads(roads){this.roads.set(roads);}
 syncDoors(rows,ids){
  for(const id of ids){
   const entry=this.buildings.get(id),row=rows.find(r=>r.id===id);
   if(!entry||!row)return false;
   entry.row=row;this.updateDoor(entry);
  }
  return true;
 }
 set(rows,roads){
  this.setRoads(roads||[]);this.setEstatePaths(rows);
  this.parks.set(rows.filter(r=>['park','beach','transit-stop'].includes(r.kind)));
  this.setConstruction(rows.find(r=>r.kind==='construction-site')||null);
  const buildings=rows.filter(r=>r.kind==='house'||r.kind==='shop'),active=new Set(buildings.map(r=>r.id));
  for(const [id,entry] of this.buildings)if(!active.has(id)){
   if(this.rebuilding===entry)this.syncRebuild(null);
   entry.ruin?.dispose();
   (entry.imported||entry.fallback)?.removeFromParent();entry.doorPivot?.removeFromParent();for(const g of entry.doorGeometries||[])g.dispose();entry.release?.();entry.mask.dispose();this.buildings.delete(id);
  }
  for(const row of buildings){
   const current=this.buildings.get(row.id);
   if(current){
    if(burnedOut(row)){
     current.row=row;this.collapse(current,true);continue;
    }
    if(current.ruin){
     if(this.rebuilding===current)this.syncRebuild(null);
     current.ruin.dispose();current.ruin=null;
     current.row=row;this.installModel(current);
     const root=current.imported||current.fallback;
     if(root)root.visible=!!current.imported||!row.fit?.nativeOnly;
    }
    const old=current.row.damage||{};
    if(JSON.stringify(old)!==JSON.stringify(row.damage||{})){
     for(const part of villageParts(row))if(part.stage===4&&(old[part.index]||0)<4)this.rubble.spawn(part);
    }
    current.row=row;current.mask.update(row);this.updateDoor(current);continue;
   }
   const entry={row,key:row.modelKey||row.kind+'-'+(row.variant<3?'a':'b'),cityFit:!!row.fit,fallback:this.originalOnly?null:this.fallbackBuilding(row),imported:null,mask:new VillageDamageMask(row,{nativeOnly:this.originalOnly,snowCover:this.roads.snowCover})};
   if(entry.fallback)entry.release=entry.mask.attach(entry.fallback);
   this.buildings.set(row.id,entry);
   if(entry.fallback&&!row.fit?.nativeOnly){this.buildingRoot.add(entry.fallback,entry.mask.cuts);this.installDoor(entry);}
   if(burnedOut(row))this.collapse(entry,false);
   else if(!this.modelPreparation)this.installModel(entry);
  }
  this.syncInteriors();
  this.forest.set(rows.filter(r=>r.kind==='tree'));
 }
}
