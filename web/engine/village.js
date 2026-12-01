import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {VillageDamageMask,VillageRubble,villageParts,VILLAGE_DOOR_INDEX} from './village_damage.js';
import {VillageRoads,VillageForest} from './village_landscape.js';
import {VillageInterior} from './village_interior.js';
import {serviceSignAnchor} from './free_traffic.js';
import {measureBuildingEnvelope,fitBuildingShell,visibleModelBounds} from './model_fit.js';

// Vertex ranges in the four prepared CC0 assemblies. Verify the source bounds
// and exact triangle counts before separating a leaf; arbitrary custom models
// are left intact and use the fitted procedural door instead.
const DOOR_RANGES={
 'house-a':{'MI_Trim_MetalConcrete':[0,980,980,676]},
 'house-b':{'MI_Trim_MetalConcrete':[0,980,980,676]},
 'shop-a':{'MI_Trim_MetalConcrete':[856,268,3960,184],'MI_Glass':[125,4,769,2]},
 'shop-b':{'MI_Trim_MetalConcrete':[0,268,268,184],'MI_Glass':[116,4,584,2]}
};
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
// Align a new source's identifiable front door towards local +Z, then use
// the existing server doorway and floor. Older prepared GLBs retain their
// exact original orientation and native door extraction.
export function orientCityModel(raw){
 const group=new THREE.Group();group.add(raw);raw.updateWorldMatrix(true,true);
 const box=new THREE.Box3().setFromObject(raw),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
 const candidates=[];
 raw.traverse(o=>{
  if(!/^(front[_ -]?door|entrance[_ -]?door|door|door[_ -]?(left|right|l|r))$/i.test(o.name))return;
  const b=new THREE.Box3().setFromObject(o);if(b.isEmpty())return;
  const c=b.getCenter(new THREE.Vector3());if(c.y>box.min.y+size.y*.65)return;
  candidates.push({o,c});
 });
 if(candidates.length){
  const front=new THREE.Vector3();for(const e of candidates)front.add(e.c);front.multiplyScalar(1/candidates.length).sub(center);
  if(Math.hypot(front.x,front.z)>Math.min(size.x,size.z)*.18){
   raw.rotation.y-=Math.atan2(front.x,front.z);
   // The existing animated physical door remains the sole entrance leaf.
   for(const e of candidates)e.o.visible=false;
  }
 }
 // Source furnishings and stockroom partitions are not interactive; the
 // authoritative furnished room is installed once by VillageInterior.
 raw.traverse(o=>{if(/(^|[_ -])(shelf|shelves|stockroom|checkout|furniture|bookcase|rack|counter|goods)([_ -]|$)/i.test(o.name||''))o.visible=false;});
 group.updateWorldMatrix(true,true);return group;
}
// Architectural infill for a native model's mismatched street opening.
 // All dimensions come from the server door and physical wall slab.
 // The original GLB still supplies the rest of the textured building.
export function fittedFacadeLayout(row){
 const [p,s]=row.bounds,d=row.door,front=d.side,depth=s[0]*.085,floor=s[1]*.025;
 const doorTop=d.height-p[1],top=Math.min(s[1]*.86-.025,Math.max(doorTop+.25,row.fit?.frontTop||3.10));
 const dz=d.z-(p[2]+s[2]/2),left=dz-d.width/2,right=dz+d.width/2,half=s[2]/2;
 const result=[],shop=row.kind==='shop';
 const push=(kind,a,b,y0,y1)=>{
  if(b-a<.004||y1-y0<.004)return;
  const glass=kind==='glass',t=glass?.045:depth;
  result.push({kind,p:[front*(s[0]/2-(glass?.055:depth/2)),(y0+y1)/2,(a+b)/2],s:[t,y1-y0,b-a]});
 };
 for(const [a,b] of [[-half,left],[right,half]]){
  const w=b-a,sill=floor+(shop?.48:.88),windowTop=Math.min(doorTop-.07,floor+2.14);
  const win=Math.min(shop?w-.75:1.78,w-.46),center=(a+b)/2;
  const lo=center-win/2,hi=center+win/2,frame=.075;
  if(win<.28||windowTop<=sill){push('wall',a,b,floor,top);continue;}
  push('wall',a,b,floor,sill);push('wall',a,b,windowTop,top);
  push('wall',a,lo,sill,windowTop);push('wall',hi,b,sill,windowTop);
  push('frame',lo,hi,sill,sill+frame);push('frame',lo,hi,windowTop-frame,windowTop);
  const panes=shop?Math.max(1,Math.ceil(win/1.35)):2;
  for(let i=0;i<panes;i++){
   const x0=lo+(hi-lo)*i/panes,x1=lo+(hi-lo)*(i+1)/panes;
   push('frame',x0,x0+frame/2,sill+frame,windowTop-frame);
   push('glass',x0+frame/2,x1-frame/2,sill+frame,windowTop-frame);
   push('frame',x1-frame/2,x1,sill+frame,windowTop-frame);
  }
 }
 push('wall',left,right,doorTop,top);
 return {panels:result,top,floor};
}
export class VillageView{
 constructor(scene,{stableLighting=false}={}){
  this.root=new THREE.Group();this.root.name='Hidden village';scene.add(this.root);
  this.treeRoot=new THREE.Group();this.buildingRoot=new THREE.Group();this.roadRoot=new THREE.Group();
  this.interiorRoot=new THREE.Group();this.interiorRoot.name='Village furnished interiors';
  this.root.add(this.treeRoot,this.buildingRoot,this.roadRoot,this.interiorRoot);
  this.interior=new VillageInterior(this.interiorRoot,{stableLighting});
  this.cube=new THREE.BoxGeometry(1,1,1);
  this.forest=new VillageForest(this.treeRoot);
  this.roads=new VillageRoads(this.roadRoot,(...args)=>this.box(...args),{stableLighting});
  this.walls=[0xb98d6c,0xd7bd9c,0xa5917c,0xb78a7a,0xd8c4ad,0x9f846d].map(color=>new THREE.MeshStandardMaterial({color,roughness:.93}));
  this.trim=new THREE.MeshStandardMaterial({color:0xb8ada0,roughness:.88});
  this.roof=new THREE.MeshStandardMaterial({color:0x43484b,roughness:.95});
  this.glass=new THREE.MeshStandardMaterial({color:0x567079,roughness:.28,metalness:.12});
  this.door=new THREE.MeshStandardMaterial({color:0x4b3c30,roughness:.78});
  this.marketWall=new THREE.MeshStandardMaterial({color:0xd9d3c3,roughness:.88});
  this.cafeWall=new THREE.MeshStandardMaterial({color:0xbca58e,roughness:.90});
  this.entryMetal=new THREE.MeshStandardMaterial({color:0x465059,roughness:.49,metalness:.45});
  this.entryGlass=new THREE.MeshStandardMaterial({color:0xaac7d3,roughness:.21,transparent:true,opacity:.36,depthWrite:false,side:THREE.DoubleSide});
  this.entryWood=new THREE.MeshStandardMaterial({color:0x826b50,roughness:.78});
  this.signMat=new THREE.MeshStandardMaterial({color:0x375567,roughness:.85});

  this.buildings=new Map();this.assetBank=new Map();this.modelStatus={};this.modelErrors={};this.roadKey='';this.treeKey='';
  this.rubble=new VillageRubble(scene);this.assetReady=this.loadModels();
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
  const row=entry.row,d=row.door;if(!d)return;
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
  const p=entry.doorPivot,d=entry.row.door;if(!p||!d)return;
  p.visible=(entry.row.damage?.[VILLAGE_DOOR_INDEX]||0)<4;
  entry.doorAngle=d.open?-Math.PI/2:0;
  entry.doorSlide=d.open?d.width/2:0;
 }
 updateRange(player,radius){
  // Cull entire distant buildings, including hidden damage fragments and
  // door leaves, without touching authoritative colliders or damage state.
  for(const e of this.buildings.values()){
   const visible=villageBoundsDistance(e.row.bounds,player)<radius;
   const root=e.imported||e.fallback;
   if(root)root.visible=visible;
   if(e.doorPivot)e.doorPivot.visible=visible&&(e.row.damage?.[VILLAGE_DOOR_INDEX]||0)<4;
   if(e.mask?.cuts)e.mask.cuts.visible=visible&&(e.mask.cuts.geometry.attributes.position?.count||0)>0;
  }
 }
 step(dt){
  this.forest.step(dt);
  const t=1-Math.exp(-Math.max(0,dt)*10);
  for(const e of this.buildings.values())if(e.doorPivot){
   if(e.slidingDoors)for(const {leaf,z,side} of e.slidingDoors)leaf.position.z+=(z+side*e.doorSlide-leaf.position.z)*t;
   else e.doorPivot.rotation.y+=(e.doorAngle-e.doorPivot.rotation.y)*t;
  }
 }
 async loadModels(){
  const keys=['house-a','house-b','shop-a','shop-b'];
  if(typeof window==='undefined')return;
  const json=async url=>{try{const r=await fetch(url,{cache:'no-store'});return r.ok?await r.json():null;}catch{return null;}};
  const [city,legacy]=await Promise.all([json('/assets/polyhaven/world-models/manifest.json'),json('/assets/village/manifest.json')]);
  const files=new Map((city?.format==='world-models-v1'&&Array.isArray(city.files)?city.files:[]).filter(f=>/^(house-a|house-b|shop-a|shop-b)-png\.glb$/.test(f.file||'')).map(f=>[f.file,f]));
  const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // Sequential decoding caps texture memory and avoids four simultaneous
  // expensive browser loads. Existing facades stay visible until ready.
  for(const key of keys){
   this.modelStatus[key]='loading';
   const file=key+'-png.glb',record=files.get(file);
   const attempts=record?[true,false]:[false];
   let error='';
   for(const isCity of attempts){
    if(!isCity&&(!Array.isArray(legacy)||!legacy.includes(key)))continue;
    try{
     let gltf;
     if(isCity){
      const res=await fetch('/assets/polyhaven/world-models/'+file+'?v='+encodeURIComponent(String(record.sha256||'').slice(0,12)));
      if(!res.ok)throw Error('HTTP '+res.status);
      const data=await res.arrayBuffer();if(data.byteLength!==record.bytes)throw Error('Invalid GLB length');
      gltf=await loader.parseAsync(data,'');
     }else gltf=await loader.loadAsync('/assets/village/'+key+'.glb');
     const model=isCity?orientCityModel(gltf.scene):gltf.scene;
     const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3());
     if(![size.x,size.y,size.z].every(v=>Number.isFinite(v)&&v>.001))throw Error('Invalid bounds');
     const measured=measureBuildingEnvelope(model);
     this.assetBank.set(key,{model,box,size,city:isCity,measured});this.modelStatus[key]=isCity?'ready'+(record.provider==='local-licensed'?' (lokal)':''):'legacy';
     if(isCity)delete this.modelErrors[key];else if(error)this.modelErrors[key]=error;
     for(const entry of this.buildings.values())if(entry.key===key)this.installModel(entry);
     break;
    }catch(e){error=String(e.message||e).slice(0,160);console.warn('Optional village model',key,error);}
   }
   if(!this.assetBank.has(key)){this.modelStatus[key]='fallback';this.modelErrors[key]=error||'Kein Stadtmodell im Build';}
  }
 }
 installModel(entry){
  const asset=this.assetBank.get(entry.key);if(!asset||entry.imported)return;
  const row=entry.row,[min,s]=row.bounds,front=row.door?.side??(min[0]+s[0]/2<-65?1:-1);
  const clone=asset.model.clone(true),placed=new THREE.Group(),wrapper=new THREE.Group();
  placed.position.set(min[0]+s[0]/2,min[1],min[2]+s[2]/2);wrapper.rotation.y=front*Math.PI/2;
  const floor=s[1]*.025,metric=!!row.fit&&!!row.door;
  if(metric||asset.city){
   const fitted=fitBuildingShell(clone,[s[2],s[1],s[0]],[0,0,0],floor,asset.measured);
   wrapper.add(fitted);placed.userData.buildingFit=fitted.userData.buildingFit;
  }else{
   const center=asset.box.getCenter(new THREE.Vector3());
   const factor=new THREE.Vector3(s[2]/asset.size.x,s[1]/asset.size.y,s[0]/asset.size.z);
   wrapper.scale.copy(factor);clone.position.set(-center.x,-asset.box.min.y,-center.z);wrapper.add(clone);
   clone.traverse(o=>{if(o.isMesh&&o.material?.name==='MI_InteriorFloor')o.position.y+=(floor-.002)/factor.y-.10+asset.box.min.y;});
  }
  placed.add(wrapper);
  entry.cityFit=metric||!!asset.city;
  const original=row.door&&!entry.cityFit?this.extractOriginalDoor(wrapper,asset,entry.key):null;
  clone.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  const fittedRoot=new THREE.Group();fittedRoot.name='Metric foundation and entrance '+row.id;placed.add(fittedRoot);
  if(entry.cityFit){
   // Continuous foundation; no second raised floor or generic floating base.
   this.box(fittedRoot,[0,floor/2,0],[s[0],floor,s[2]],row.kind==='shop'?this.trim:this.entryWood);
   const facade=fittedFacadeLayout(row);
   const wall=row.fit?.facade==='market'?this.marketWall:row.fit?.facade==='cafe'?this.cafeWall:this.walls[row.variant%this.walls.length];
   for(const panel of facade.panels)this.box(fittedRoot,panel.p,panel.s,panel.kind==='glass'?this.entryGlass:panel.kind==='frame'?this.entryMetal:wall);
   const d=row.door,u=entry.mask.nativeUniforms,tx=s[0]*.085;
   // Replace only the incompatible lower street facade, not the roof,
   // remaining exterior geometry or original material textures.
   // Use actual transformed exterior bounds, not a fixed extra metre.
   // Native protruding shop frames must not survive outside the new facade.
   const nativeBox=visibleModelBounds(wrapper),inside=d.front-front*tx;
   const outer=front===1?Math.max(d.front,nativeBox.max.x):Math.min(d.front,nativeBox.min.x);
   u.villageFacadeClear.value=1;
   u.villageFacadeMin.value.set(Math.min(inside,outer)-.012,min[1]+floor-.025,Math.min(min[2],nativeBox.min.z)-.02);
   u.villageFacadeMax.value.set(Math.max(inside,outer)+.012,min[1]+facade.top-.001,Math.max(min[2]+s[2],nativeBox.max.z)+.02);
   u.villageInteriorClear.value=1;
   u.villageInteriorMin.value.set(min[0]+s[0]*.085+.005,min[1]+floor-.025,min[2]+s[2]*.085+.005);
   u.villageInteriorMax.value.set(min[0]+s[0]*.915-.005,min[1]+facade.top-.03,min[2]+s[2]*.915-.005);
   if(row.label)this.sign(fittedRoot,row.label,front*(s[0]/2+.022),(d.height-min[1]+facade.top)/2,0,front*Math.PI/2,3.2,Math.min(.36,facade.top-(d.height-min[1])-.06));
  }else if(row.label)this.sign(fittedRoot,row.label,front*(s[0]/2+.04),s[1]*.49,0,front*Math.PI/2);
  const releaseNative=entry.mask.attach(wrapper,entry.cityFit),releaseFitted=entry.mask.attach(fittedRoot);
  this.buildingRoot.remove(entry.fallback);entry.release?.();entry.fallback=null;entry.release=()=>{releaseNative();releaseFitted();};
  entry.nativeRoot=wrapper;entry.fittedRoot=fittedRoot;this.buildingRoot.add(placed);entry.imported=placed;this.installDoor(entry,original);
 }
 setRoads(roads){this.roads.set(roads);}
 set(rows,roads){
  this.setRoads(roads||[]);
  const buildings=rows.filter(r=>r.kind!=='tree'),active=new Set(buildings.map(r=>r.id));
  for(const [id,entry] of this.buildings)if(!active.has(id)){
   this.buildingRoot.remove(entry.imported||entry.fallback);entry.doorPivot?.removeFromParent();for(const g of entry.doorGeometries||[])g.dispose();entry.release?.();entry.mask.dispose();this.buildings.delete(id);
  }
  for(const row of buildings){
   const current=this.buildings.get(row.id);
   if(current){
    const old=current.row.damage||{};
    if(JSON.stringify(old)!==JSON.stringify(row.damage||{})){
     for(const part of villageParts(row))if(part.stage===4&&(old[part.index]||0)<4)this.rubble.spawn(part);
    }
    current.row=row;current.mask.update(row);this.updateDoor(current);continue;
   }
   const entry={row,key:row.modelKey||row.kind+'-'+(row.variant<3?'a':'b'),cityFit:!!row.fit,fallback:this.fallbackBuilding(row),imported:null,mask:new VillageDamageMask(row)};
   entry.release=entry.mask.attach(entry.fallback);
   this.buildings.set(row.id,entry);this.buildingRoot.add(entry.fallback,entry.mask.cuts);this.installDoor(entry);this.installModel(entry);
  }
  this.interior.set(buildings);
  this.forest.set(rows.filter(r=>r.kind==='tree'));
 }
}
