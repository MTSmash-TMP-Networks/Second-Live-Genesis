// Actual downloaded building geometry, not a synthetic cube. Textures are
// verified by door_texture_smoke and HTTP checks; omit texture decoding here
// to run the real Three.js scene/mesh transforms without a GPU or DOM.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {readGLB,writeGLB} from './convert_door.mjs';
import {VillageView,orientCityModel,fitConstructionPart} from './village.js';
import {VillageDamageMask,villageWindowSwing} from './village_damage.js';
import {freeBlocked,freeGround} from './free_world.js';
import {fitServiceModel,ServiceModelDamage,servicePartReplaced,attachServiceBeacons,measureVehicleCollision,measureVehicleWheelPoints,measureVehicleWheelBounds,measureFittedDriver} from './free_traffic.js';
import {measureBuildingEnvelope,visibleModelBounds,fitOriginalBuilding,nativeEntranceProfile,mountNativeDoors,poseNativeDoors,nativeApertureRepair,applyNativeAperture,alignFlatbed,nativeDoorLeaves,hospitalModuleDoorRig,prepareModernVillageKit,modernVillageSource,nativeCheckoutProfile,nativeInteriorProfile,nativeWindowProfile,nativeRoomProfile,nativeInteriorObstacles,constructionFrameColliders,constructionCabinProfile,excavatorRig,poseExcavator} from './model_fit.js';
import {createHash} from 'node:crypto';
import {fitOriginalHotelFurniture} from './room_decor.js';
import {HOTEL_LAYOUT} from './hotel_room.js';
const bank=process.argv[2]||'/build/polyhaven',layout=JSON.parse(fs.readFileSync('/build/building_layout.json','utf8'));
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function model(folder,key){
 const file=path.join(bank,folder,key+'-png.glb');
 if(!fs.existsSync(file)){console.warn('Actual geometry unavailable:',key);return null;}
 const {doc,bin}=readGLB(fs.readFileSync(file));
 doc.materials=(doc.materials||[]).map(m=>({name:m.name,alphaMode:m.alphaMode,doubleSided:m.doubleSided,emissiveFactor:m.emissiveFactor,
  pbrMetallicRoughness:{baseColorFactor:m.pbrMetallicRoughness?.baseColorFactor||[1,1,1,1]}}));
 // Keep only extensions that can affect the decoded vertex data/instances.
 const geometryExtensions=new Set(['EXT_meshopt_compression','KHR_mesh_quantization','EXT_mesh_gpu_instancing']);
 for(const k of ['extensionsUsed','extensionsRequired'])if(doc[k])doc[k]=doc[k].filter(x=>geometryExtensions.has(x));
 delete doc.textures;delete doc.images;delete doc.samplers;
 const glb=writeGLB(doc,bin);return (await loader.parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'')).scene;
}
const fmt=a=>a.map(x=>Math.round(x*100)/100).join(' x ');
const profiles={format:'second-live-native-buildings-v1',village:{},service:{},vehicles:{}};
const hash=(folder,key)=>createHash('sha256').update(fs.readFileSync(path.join(bank,folder,key+'-png.glb'))).digest('hex');
const geometryList=root=>{const out=[];root.traverse(o=>{if(o.isMesh)out.push(o.geometry.uuid);});return out.sort();};
const visibleCount=root=>{let n=0;root.traverseVisible(o=>{if(o.isMesh)n++;});return n;};
// Place original props only on real floors and away from source geometry.
const worldManifest=JSON.parse(fs.readFileSync(path.join(bank,'world-models','manifest.json'),'utf8'));
const propBank=new Map();
for(const key of ["prop-shelf","prop-checkout","prop-chiller","prop-fridge-row","prop-workbench","prop-wheelchair"]){
 const raw=await model('world-models',key);if(!raw)continue;
 const s=visibleModelBounds(raw).getSize(new THREE.Vector3()).toArray();
 if(s.every(v=>Number.isFinite(v)&&v>.05&&v<8)){
  const prop={size:s,hash:hash('world-models',key)};
  if(key==='prop-checkout'){
   const center=visibleModelBounds(raw).getCenter(new THREE.Vector3()),chairs=[],registers=[];
   raw.traverse(o=>{
    if(!o.isMesh&&!o.children.length)return;
    const name=o.name||'';
    const list=/chair|seat|stool/i.test(name)?chairs:/register|monitor|screen|till|terminal/i.test(name)?registers:null;
    if(!list)return;
    const b=visibleModelBounds(o);
    if(!b.isEmpty())list.push(b.getCenter(new THREE.Vector3()).sub(center));
   });
   const avg=arr=>arr.reduce((v,p)=>v.add(p),new THREE.Vector3()).multiplyScalar(1/arr.length);
   const target=chairs.length?avg(chairs):registers.length?avg(registers):new THREE.Vector3(s[0]*.32,0,s[2]*.34);
   const facing=registers.length?avg(registers):new THREE.Vector3(target.x,0,-target.z);
   prop.staffTarget=[target.x,target.z];prop.registerTarget=[facing.x,facing.z];
   console.log('Checkout chair/register anchor:',JSON.stringify({chairs:chairs.length,registers:registers.length,staffTarget:prop.staffTarget,registerTarget:prop.registerTarget}));
  }
  propBank.set(key,prop);
 }
}
function furnish(root,requests,limits,floor,allow=()=>true,existing=[],spacing=.85){
 root.updateWorldMatrix(true,true);
 const meshes=[];root.traverseVisible(o=>{if(o.isMesh){meshes.push(o);for(const m of Array.isArray(o.material)?o.material:[o.material])if(m)m.side=THREE.DoubleSide;}});
 const ray=new THREE.Raycaster(),out=[];
 function hit(from,dir,length){ray.set(new THREE.Vector3(...from),new THREE.Vector3(...dir));ray.near=0;ray.far=length;return ray.intersectObjects(meshes,false).find(h=>h.face);}
 for(const req of requests){
  const prop=propBank.get(req.asset);if(!prop)continue;
  const yaw=req.yaw||0,rotated=Math.abs(Math.sin(yaw))>.7;
  const size=rotated?[prop.size[2],prop.size[1],prop.size[0]]:prop.size.slice();
  const [w,h,d]=size;
  for(const [x,z] of req.points){
   if(x-w/2<limits[0]+.65||x+w/2>limits[1]-.65||z-d/2<limits[2]+.65||z+d/2>limits[3]-.65||!allow(x,z,size))continue;
   if([...existing,...out].some(p=>Math.abs(p.center[0]-x)<(p.size[0]+w)/2+spacing&&Math.abs(p.center[2]-z)<(p.size[2]+d)/2+spacing))continue;
   let ok=true;const floors=[];
   for(const a of [-.42,0,.42])for(const b of [-.42,0,.42]){
    const q=hit([x+a*w,floor+h+.10,z+b*d],[0,-1,0],h+.35);
    if(!q||Math.abs(q.point.y-floor)>.20){ok=false;break;}floors.push(q.point.y);
   }
   if(!ok||Math.max(...floors)-Math.min(...floors)>.10)continue;
   const y=floors.reduce((a,b)=>a+b,0)/floors.length;
   for(const level of [.18,h*.5,h*.9]){
    for(const a of [-.42,0,.42]){
     if(hit([x-w/2-.06,y+level,z+a*d],[1,0,0],w+.12)||hit([x+a*w,y+level,z-d/2-.06],[0,0,1],d+.12)){ok=false;break;}
    }
    if(!ok)break;
   }
   if(!ok)continue;
   const item={index:req.index,type:req.type,asset:req.asset,hash:prop.hash,center:[x,y,z],size,yaw};
   if(prop.staffTarget){
    const c=Math.cos(yaw),s=Math.sin(yaw),rot=v=>[v[0]*c+v[1]*s,-v[0]*s+v[1]*c];
    const t=rot(prop.staffTarget),r=rot(prop.registerTarget);
    item.staffTarget=[x+t[0],y,z+t[1]];item.registerTarget=[x+r[0],y,z+r[1]];
   }
   out.push(item);break;
  }
 }
 return out;
}
const grid=(xmin,xmax,zmin,zmax,step=1.5)=>{const a=[];for(let x=xmin;x<=xmax;x+=step)for(let z=zmin;z<=zmax;z+=step)a.push([x,z]);return a;};
// Inspect all new sources before the first assertion so diagnostics include
// actual geometry, even when the first model fails the access test.
for(const record of worldManifest.files.filter(r=>r.asset_id)){
 const key=record.file.replace(/-png\.glb$/,'');
 const root=await model('world-models',key);if(!root)continue;
 root.updateWorldMatrix(true,true);
 const nodes=[];
 root.traverse(o=>{
  if(!o.isMesh&&!/(door|entrance|entry|leaf|panel|hinge|floor|wall|shell|interior)/i.test(o.name))return;
  const box=visibleModelBounds(o);if(box.isEmpty())return;
  const round=v=>v.toArray().map(n=>Math.round(n*1000)/1000);
  nodes.push({name:o.name,parent:o.parent?.name||'',min:round(box.min),max:round(box.max),mesh:!!o.isMesh});
 });
 console.log('Modern source geometry:',key,JSON.stringify(nodes.slice(0,260)));
 const oriented=orientCityModel(root),measured=measureBuildingEnvelope(oriented);
 console.log('Modern source orientation:',key,JSON.stringify({envelope:[measured.box.min.toArray(),measured.box.max.toArray()],floor:measured.floor,leaves:nativeDoorLeaves(oriented).map(o=>o.node.name)}));
}
let count=0;
for(const [key,base] of Object.entries(layout.village)){
 const raw=await model('world-models',key);if(!raw)continue;
 const sourceRecord=worldManifest.files.find(r=>r.file===key+'-png.glb');
 const modern=modernVillageSource(sourceRecord);
 prepareModernVillageKit(raw,sourceRecord);
 if(modern)console.log('Prepared modern kit:',key,JSON.stringify(raw.userData.modernApertures));
 const source=geometryList(raw),sourceVisible=visibleCount(raw);
 const native=orientCityModel(raw),measured=measureBuildingEnvelope(native),d=measured.box.getSize(new THREE.Vector3()),height=measured.outer.max.y-measured.floor;
 // Real proportions. Existing street frontage and plot spacing are fixed;
 // the actual depth/width follow the selected GLB rather than a 10m cube.
 const shop=key.startsWith('shop'),max=key==='shop-a'?[26.5,6,22]:key==='shop-b'?[14,9,15]:[14,12,12];
 const scale=Math.min(1,max[0]/d.x,max[1]*.975/height,max[2]/d.z),h=height*scale/.975;
 const floor=.12,s=[d.z*scale,height*scale+floor,d.x*scale];
 const sample=fitOriginalBuilding(native.clone(true),scale,[0,0,0],floor,measured);
 const apertureRepair=nativeApertureRepair(sample,key,sourceRecord?.source);
 const repaired=applyNativeAperture(sample,apertureRepair);
 if(apertureRepair)assert.ok(repaired.length&&repaired[0].userData.affectedTriangles>0,key+' expected bounded source obstruction was not repaired');
 console.log('Native aperture repair:',key,JSON.stringify(apertureRepair),repaired.map(g=>g.userData.affectedTriangles));
 const entrance=nativeEntranceProfile(sample,s[2],s[0],floor,shop?'shop':'house');
 console.log('Native entrance details:',key,JSON.stringify(entrance));
 assert.ok(entrance.usable&&entrance.enabled&&entrance.width>=.58,key+' no verified open original door corridor');
 const fit={...base,nativeOnly:true,nativeAccess:true,nativeScale:scale,nativeHash:hash('world-models',key),size:s,entrance,apertureRepair};
 if(key==='shop-a'&&modern==='tokyo-convenience-store-kit'){
  const checkout=nativeCheckoutProfile(sample,517,fit.nativeHash,floor);
  const oldNames=['CVS_Gondolas','CVS_OpenCase','CVS_OpenCaseLight','CVS_FridgeDoorFrames','CVS_FridgeDoorGlass','CVS_FridgeDoorLights'];
  assert.ok(oldNames.every(name=>!sample.getObjectByName(name)),'Old integrated retail fixtures must not remain');
  assert.ok(sample.getObjectByName('CVS_WalkInCooler'),'Original walk-in cooler and backroom structure must remain');
  // Retain the three verified original stocked retail GLBs. Retain the
  // original material/stock meshes and authored LOD1, rather than inventing
  // boxes or placing products as thousands of individual scene objects.
  for(const [asset,source,budget] of [
   ['prop-chiller','https://tevy.dev/models/multideck-dairy-chiller/v1/lod1.glb',9504],
   ['prop-shelf','https://tevy.dev/models/grocery-shelf-run/v2/lod1.glb',16488],
   ['prop-fridge-row','https://tevy.dev/models/glass-door-fridge-row/v1/lod1.glb',13435]
  ]){
   const rec=worldManifest.files.find(r=>r.file===asset+'-png.glb');
   assert.ok(propBank.has(asset)&&rec?.source===source&&rec.provider==='Tevy'&&rec.license==='CC0-1.0'&&rec.triangles>0&&rec.triangles<=budget,'Required original stocked retail model: '+asset);
  }
  const floorBox=visibleModelBounds(sample.getObjectByName('CVS_FloorSlab'));
  const partition=visibleModelBounds(sample.getObjectByName('CVS_Partition'));
  const limits=[floorBox.min.x,floorBox.max.x,floorBox.min.z,floorBox.max.z];
  const cooler=visibleModelBounds(sample.getObjectByName('CVS_WalkInCooler'));
  const rear=Math.max(partition.max.z,cooler.max.z);
  const depth=propBank.get('prop-chiller').size[2];
  const chillerZ=rear+depth/2+.18;
  const fridgeSize=propBank.get('prop-fridge-row').size;
  assert.ok(fridgeSize.every((v,i)=>Math.abs(v-[3.75,2.1,1.01][i])<.20),'Unexpected original glass-door fridge dimensions: '+fridgeSize);
  const fridgeZ=rear+fridgeSize[2]/2+.18;
  // Face the open chiller toward +Z (the customer aisle). Keep a continuous
  // central entry lane and ample space between stocked shelf rows.
  const requests=[{index:518,type:'chiller',asset:'prop-chiller',yaw:0,
   points:[...([3.8,3.55,4.05,3.3,4.3].flatMap(x=>[chillerZ,chillerZ+.08,chillerZ+.16].map(z=>[x,z])))]},
   // One original five-door beverage row replaces the previous empty doors.
   // Prioritize wall fixtures before fitting the four gondolas into the aisles.
   {index:519,type:'chiller',asset:'prop-fridge-row',yaw:0,
    points:[-5.3,-5.7,-4.9,-6.1,-4.5,-6.5,-4.1].flatMap(x=>[fridgeZ,fridgeZ+.08,fridgeZ+.16].map(z=>[x,z]))}];
  for(const [i,x] of [-6.25,-2.9,2.85,5.75].entries()){
   const points=[x,x-.16,x+.16,x-.32,x+.32].flatMap(xx=>[1.9,2.05,1.75,2.2,1.6].map(z=>[xx,z]));
   requests.push({index:512+i,type:'shelf',asset:'prop-shelf',yaw:Math.PI/2,points});
  }
  const allowed=(x,z,sz)=>z-sz[2]/2>=rear+.11&&z+sz[2]/2<=limits[3]-.85
   &&(x+sz[0]/2<=entrance.x-1.15||x-sz[0]/2>=entrance.x+1.15);
  const stocked=furnish(sample,requests,limits,floor,allowed,[checkout],1.10);
  assert.equal(stocked.filter(p=>p.asset==='prop-chiller').length,1,'Original dairy chiller has no verified floor placement');
  assert.equal(stocked.filter(p=>p.asset==='prop-fridge-row').length,1,'Original glass-door fridge has no verified floor placement');
  assert.equal(stocked.filter(p=>p.asset==='prop-shelf').length,4,'Four original shelf rows must fit without blocked aisles');
  fit.furniture=[checkout,...stocked];
  console.log('Original embedded checkout:',JSON.stringify(checkout));
  console.log('Original stocked supermarket:',JSON.stringify(stocked));
 }else if(key==='shop-a'&&entrance.usable){
  const points=grid(-s[2]*.36,s[2]*.36,-s[0]*.36,s[0]*.25);
  const preferred=[[[-4,1],[-7,1]],[[4,1],[7,1]],[[-4,-3],[-7,-3]],[[4,-3],[7,-3]]];
  const requests=preferred.map((p,i)=>({index:512+i,type:'shelf',asset:'prop-shelf',yaw:Math.PI/2,points:[...p,...points]}));
  requests.unshift({index:517,type:'checkout',asset:'prop-checkout',yaw:0,points:[[4,s[0]*.28],[-4,s[0]*.28],...points]},
   {index:518,type:'chiller',asset:'prop-chiller',yaw:0,points:[[0,-s[0]*.34],[-6,-s[0]*.34],[6,-s[0]*.34],...points]},
   {index:519,type:'chiller',asset:'prop-fridge-row',yaw:0,points:[[-6,-s[0]*.34],[6,-s[0]*.34],...points]});
  fit.furniture=furnish(sample,requests,[-s[2]/2,s[2]/2,-s[0]/2,s[0]/2],floor,(x,z,size)=>z+size[2]/2<s[0]/2-1.6&&(z<0||Math.abs(x-entrance.x)>size[0]/2+1.15));
  console.log('Original supermarket furniture:',fit.furniture.map(p=>p.asset+'@'+p.center.map(v=>v.toFixed(2)).join(',')).join(' | ')||'no verified placement');
 }
 fit.nativeObstacles=nativeInteriorObstacles(sample,modern);
 if(fit.nativeObstacles.length)console.log('Original interior collision volumes:',key,fit.nativeObstacles.length);
 const interior=nativeInteriorProfile(sample,modern,floor);
 if(interior){fit.nativeWalk=interior;fit.windows=nativeWindowProfile(sample,modern);fit.rooms=nativeRoomProfile(sample,modern,interior);console.log('Original room lighting:',key,JSON.stringify(fit.rooms.map(({zones,...r})=>({...r,zoneCount:zones.length}))));console.log('Native stair/floor profile:',key,JSON.stringify(interior));console.log('Original independent glazing:',key,JSON.stringify(fit.windows));}
 profiles.village[key]=fit;
 assert.deepEqual(geometryList(native),source,key+' source geometry changed during orientation');
 assert.equal(visibleCount(native),sourceVisible,key+' source node hidden');
 const scene=new THREE.Scene(),view=new VillageView(scene),box=visibleModelBounds(native);
 view.assetBank.set(key,{model:native,box,size:box.getSize(new THREE.Vector3()),city:true,measured,hash:fit.nativeHash});
 for(const side of [-1,1]){
  const x=side===1?-75:-55,z=-30,doorZ=z-side*entrance.x,dh=entrance.height,w=entrance.width;
  const row={id:'geometry-'+key+'-'+side,kind:shop?'shop':'house',variant:side===1?0:3,fit,modelKey:key,
   bounds:[[side===1?x-s[0]:x,0,z-s[2]/2],s],damage:{},
   door:{side,front:x,z:doorZ,width:w,height:dh,floor,open:!!entrance.openOnly,usable:entrance.usable,enabled:entrance.enabled,bounds:[[side===1?x-s[0]*.085:x,0,doorZ-w/2],[s[0]*.085,dh,w]]}};
  const [base,dims]=row.bounds,cx=base[0]+dims[0]/2,cz=base[2]+dims[2]/2;
  row.windows=(fit.windows||[]).map(p=>{const [lo,sz]=p.bounds,[x,y,z]=lo.map((v,i)=>v+sz[i]/2),size=[sz[2],sz[1],sz[0]],center=[cx+side*z,base[1]+y,cz-side*x],face=Math.abs(p.face)===2?(side*p.face>0?3:2):(-side*p.face>0?5:4);return {...p,face,bounds:[center.map((v,i)=>v-size[i]/2),size]};});row.openWindows={};
  const entry={row,key,fallback:view.fallbackBuilding(row),mask:new VillageDamageMask(row)};
  entry.release=entry.mask.attach(entry.fallback);
  view.installModel(entry);scene.updateMatrixWorld(true);
  assert.ok(entry.imported&&entry.nativeRoot&&!entry.fittedRoot&&!entry.doorPivot,key+' procedural geometry');
  // Source geometry can differ only for the specifically measured
  // obstructing mesh. No walls, props or replacement doors are generated.
  const sourceMeshes=new Map();native.traverse(o=>{if(o.isMesh)sourceMeshes.set(o.name,o.geometry.uuid);});
  let adjusted=0;
  entry.imported.traverse(o=>{
   if(!o.isMesh)return;
   assert.ok(sourceMeshes.has(o.name),key+' synthetic building mesh '+o.name);
   if(o.geometry.uuid!==sourceMeshes.get(o.name)){
    assert.equal(o.name,apertureRepair?.node,key+' unrelated source geometry changed');
    assert.ok(o.geometry.userData.nativeAperture);
    adjusted++;
   }
  });
  assert.equal(geometryList(entry.imported).length,source.length,key+' mesh count');
  assert.equal(adjusted,repaired.length,key+' aperture geometry count');
  // Exercise the actual installed and rotated building as well, not only
  // the canonical probe. Test closed leaf, open passage and wall next to it.
  assert.ok(entry.nativeDoors.length,key+' installed door not found');
  const meshes=[];entry.imported.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
  const ray=new THREE.Raycaster(),frontX=x+side*.4,actualX=x+side*(entrance.z-s[0]/2);
  const materials=new Map();
  for(const m of meshes)for(const v of Array.isArray(m.material)?m.material:[m.material])if(v&&!materials.has(v)){materials.set(v,v.side);v.side=THREE.DoubleSide;}
  const trace=(dz,y)=>{
   ray.set(new THREE.Vector3(frontX,floor+y,doorZ+dz),new THREE.Vector3(-side,0,0));ray.near=0;ray.far=Math.abs(frontX-actualX)+.78;
   return ray.intersectObjects(meshes,false).some(h=>h.face);
  };
  assert.ok(trace(0,.8),key+' closed installed door must obstruct passage');
  poseNativeDoors(entry.nativeDoors,true);entry.imported.updateWorldMatrix(true,true);
  for(const dz of [-.25,0,.25])for(const y of [.22,.80,1.52])
   assert.ok(!trace(dz,y),key+' installed open doorway is obstructed at '+side+'/'+dz+'/'+y);
  poseNativeDoors(entry.nativeDoors,false);entry.imported.updateWorldMatrix(true,true);
  for(const [m,v] of materials)m.side=v;
  assert.equal(visibleCount(entry.imported),sourceVisible,key+' hidden native geometry');
  if(fit.windows?.length){
   const pane=fit.windows[0],other=fit.windows[1],node=entry.imported.getObjectByName(pane.node),neighbour=entry.imported.getObjectByName(other.node);
   assert.ok(node?.isMesh&&neighbour?.isMesh&&node.visible&&neighbour.visible);
   const original=new THREE.Box3().setFromObject(node),adjacent=new THREE.Box3().setFromObject(neighbour);
   const mapped=row.windows.find(p=>p.index===pane.index),expected=villageWindowSwing(mapped).bounds;
   row.openWindows[pane.index]=true;view.updateDoor(entry);entry.imported.updateWorldMatrix(true,true);
   const moved=new THREE.Box3().setFromObject(node),otherBox=new THREE.Box3().setFromObject(neighbour);
   assert.ok(moved.min.toArray().every((v,i)=>Math.abs(v-expected[0][i])<.025),'Open original pane matches server collision');
   assert.ok(otherBox.min.distanceTo(adjacent.min)<.001&&otherBox.max.distanceTo(adjacent.max)<.001,'Only selected window opens');
   assert.ok(node.visible,'Opening must not destroy glass');
   delete row.openWindows[pane.index];view.updateDoor(entry);entry.imported.updateWorldMatrix(true,true);
   assert.ok(new THREE.Box3().setFromObject(node).min.distanceTo(original.min)<.001,'Closing restores original pose');
   row.damage[pane.index]=4;view.updateDoor(entry);
   assert.equal(node.visible,false,'Only the struck original glass may disappear');
   assert.equal(neighbour.visible,true,'Adjacent glass must remain intact');
   assert.equal(visibleCount(entry.imported),sourceVisible-1,'No frame or wall may disappear with a pane');
   delete row.damage[pane.index];view.updateDoor(entry);
   assert.equal(visibleCount(entry.imported),sourceVisible,'Glass repair must restore original mesh');
  }
  assert.deepEqual(entry.imported.userData.buildingFit.scale,[scale,scale,scale]);
  assert.equal(entry.mask.nativeUniforms.villageHasDoor.value,0);
  assert.equal(entry.mask.nativeUniforms.villageInteriorClear.value,0);
  assert.equal(entry.mask.nativeUniforms.villageFacadeClear.value,0);
  console.log('Original city model:',key,side,'source',fmt([d.x,height,d.z]),'target',fmt(s),'uniform scale',scale.toFixed(3),'native entrance',entrance.usable,entrance.enabled);
  entry.release();entry.mask.dispose();entry.imported.removeFromParent();
 }
 for(const g of repaired)g.dispose();
 count++;
}
for(const key of ['workshop','hospital','fuel']){
 const raw=await model('service-models',key);if(!raw)continue;
 const base=layout.service[key],source=geometryList(raw),sourceVisible=visibleCount(raw);
 // First use the existing orientation logic, then measure the unchanged
 // oriented GLB. A common scale preserves architecture and signage.
 const probe=fitServiceModel(raw,key,base.size,[0,0,0],base.floor,1);
 const fitInfo=probe.userData.buildingFit;
 let spec={...base,nativeOnly:true,nativeHash:hash('service-models',key)};
 if(fitInfo){
  const [w,h,d]=fitInfo.source;
  const scale=key==='fuel'?Math.min(base.size[0]/w,(base.size[1]-base.floor)/h,base.size[2]/d):key==='workshop'?Math.min(1,14.5/w,15/d,7.2/h):(base.size[1]-base.floor)/h;
  spec.nativeScale=scale;spec.size=[w*scale,h*scale+base.floor,d*scale];
  if(key==='workshop'){spec.center=[2.7+spec.size[0]/2,0,1.55+spec.size[2]/2];spec.openingHeight=Math.min(3.35,spec.size[1]-.45);}
 }else throw Error('Missing native fit for '+key);
 // Reload before fitting; do not apply the original orientation twice.
 const original=await model('service-models',key),ids=geometryList(original),visible=visibleCount(original);
 const root=fitServiceModel(original,key,spec.size,spec.center,spec.floor,spec.nativeScale??null);
 assert.deepEqual(geometryList(root),ids,key+' native source changed');
 assert.equal(visibleCount(root),visible,key+' source hidden');
 if(Number.isFinite(spec.nativeScale))assert.deepEqual(root.userData.buildingFit.scale,[spec.nativeScale,spec.nativeScale,spec.nativeScale]);
 if(key==='hospital'){
  // Inspect the exact original exterior at metric scale before designing
  // a replacement interior. Never infer the usable volume from canopy,
  // helipad or total building bounds alone.
  const source=await model('service-models','hospital');
  const metric=fitServiceModel(source,'hospital',spec.size,[0,0,0],.12,1);
  metric.updateWorldMatrix(true,true);
  const round=v=>v.toArray().map(n=>Math.round(n*1000)/1000);
  const meshes=[],nodes=[];
  metric.traverseVisible(o=>{
   if(!o.isMesh)return;
   const box=visibleModelBounds(o);
   if(box.isEmpty())return;
   const materials=(Array.isArray(o.material)?o.material:[o.material]).map(m=>m?.name||'');
   meshes.push(o);nodes.push({name:o.name,parent:o.parent?.name||'',min:round(box.min),max:round(box.max),materials});
  });
  const envelope=visibleModelBounds(metric);
  console.log('Single hospital original metric shell:',JSON.stringify({min:round(envelope.min),max:round(envelope.max),nodes}));
  // A vertical ray through the original source distinguishes roof, solid
  // preview cores and authored floor slabs. A facade alone is not proof
  // of a traversable building; diagnostics are not gameplay permission.
  const rays=[],ray=new THREE.Raycaster(),sides=new Map();
  for(const mesh of meshes)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])if(m&&!sides.has(m)){sides.set(m,m.side);m.side=THREE.DoubleSide;}
  try{
   for(const x of [-10,-5,0,5,10])for(const z of [-8,-4,0,4,8]){
    ray.set(new THREE.Vector3(x,envelope.max.y+1,z),new THREE.Vector3(0,-1,0));ray.near=0;ray.far=envelope.max.y+2;
    const hits=ray.intersectObjects(meshes,false).filter(h=>h.face);
    rays.push({x,z,hits:hits.slice(0,32).map(h=>({y:Math.round(h.point.y*1000)/1000,node:h.object.name}))});
   }
   const facade=[];
   for(const x of [-5,-3,-2,-1,0,1,2,3,5])for(const y of [.35,1.15,1.7,2.2,2.7]){
    ray.set(new THREE.Vector3(x,y,envelope.max.z+1),new THREE.Vector3(0,0,-1));ray.near=0;ray.far=envelope.max.z-envelope.min.z+2;
    const hits=ray.intersectObjects(meshes,false).filter(h=>h.face);
    facade.push({x,y,hits:hits.slice(0,12).map(h=>({z:Math.round(h.point.z*1000)/1000,node:h.object.name}))});
   }
   console.log('Single hospital original floor/core intersections:',JSON.stringify(rays));
   console.log('Single hospital original entry intersections:',JSON.stringify(facade));
  }finally{for(const [m,side] of sides)m.side=side;}
 }
 const doors=key==='workshop'?mountNativeDoors(root,{axis:'x',side:-1,kind:'workshop'}):key==='hospital'?mountNativeDoors(root,{axis:'z',side:1,kind:'shop'}):[];
 if(doors.length)poseNativeDoors(doors,true);
 root.updateWorldMatrix(true,true);
 if(key==='workshop'){
  // A usable car lane must be free on the ACTUAL original geometry, not
  // merely inside the old rectangular collision envelope.
  const meshes=[];root.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
  const ray=new THREE.Raycaster(),[w,,d]=spec.size,[cx,,cz]=spec.center,front=cx-w/2;
  const candidates=[];
  for(let z=cz-d/2+1.4;z<=cz+d/2-1.4;z+=.35){
   let ok=true;const park=front+Math.min(w-2.8,Math.max(3.8,w*.50));
   for(const dz of [-1.03,0,1.03])for(const y of [.35,1.0,1.65]){
    ray.set(new THREE.Vector3(front-1.1,spec.floor+y,z+dz),new THREE.Vector3(1,0,0));ray.near=0;ray.far=park-front+3.3;
    if(ray.intersectObjects(meshes,false).some(h=>h.face)){ok=false;break;}
   }
   if(ok)candidates.push({z,park});
  }
  candidates.sort((a,b)=>Math.abs(a.z-cz)-Math.abs(b.z-cz));
  spec.driveable=!!candidates.length;
  if(candidates.length){spec.bayX=candidates[0].park;spec.bayZ=candidates[0].z;}
  console.log('Original workshop vehicle passage:',spec.driveable,spec.bayX,spec.bayZ);
 }
 if(key==='workshop'||key==='hospital'){
  const [w,,d]=spec.size,[cx,,cz]=spec.center;
  const pts=grid(cx-w*.35,cx+w*.35,cz-d*.35,cz+d*.35,1.15);
  const requests=key==='workshop'?[{index:530,type:'workbench',asset:'prop-workbench',yaw:Math.PI/2,points:pts}]:
   [{index:530,type:'wheelchair',asset:'prop-wheelchair',points:pts}];
  spec.furniture=furnish(root,requests,[cx-w/2,cx+w/2,cz-d/2,cz+d/2],spec.floor,(x,z,s)=>key==='workshop'?Math.abs(z-(spec.bayZ??cz))>s[2]/2+1.7:Math.abs(x-cx)>s[0]/2+1.3);
  console.log('Original '+key+' furniture:',spec.furniture.map(p=>p.asset).join(',')||'no verified placement');
 }
 assert.deepEqual(geometryList(root),ids,key+' additional door geometry');
 const mask=new ServiceModelDamage(root,key,[]);mask.update([]);
 assert.equal(mask.zones.length,0,key+' permanent model clipping');
 for(const id of ['fuel:shop-back','fuel:shop-side-0','fuel:shop-floor','fuel:shop-fascia'])assert.ok(servicePartReplaced('workshop',{id},root));
 profiles.service[key]=spec;
 console.log('Original service model:',key,'native meshes',visible,'scale',root.userData.buildingFit?.scale||'existing fuel fit','original door leaves',doors.length);
 count++;
}
// Measure the four construction originals before a server can advertise a
// parcel. No generated building, excavator, cabin or fence replacements.
profiles.construction={};
function cabinStairPath(cabin,box){
 const obstacles=cabin.upperOpened.map((g,i)=>({...g,id:'cabin:'+i,hp:100,constructionTile:true,cabinTile:true}));
 const [door,dim]=cabin.upper.bounds[0],axis=cabin.upper.axis==='x'?0:2,across=2-axis,side=cabin.upper.side;
 const front=door[axis]+(side>0?dim[axis]:0),floor=door[1];
 const step=.05,x0=box.min.x-.85,z0=box.min.z-.85;
 // A build-only spatial index avoids scanning every fine tile for each
 // sampled walking position. Runtime already has the server scene index.
 const cells={};for(const [i,g] of obstacles.entries()){
  const [b,d]=g.bounds;
  for(let x=Math.floor(b[0]);x<=Math.floor(b[0]+d[0]);x++)for(let z=Math.floor(b[2]);z<=Math.floor(b[2]+d[2]);z++)(cells[x+':'+z]??=[]).push(i);
 }
 obstacles.spatial={cellSize:1,cells};
 const nx=Math.ceil((box.max.x-box.min.x+1.70)/step),nz=Math.ceil((box.max.z-box.min.z+1.70)/step);
 const queue=[],seen=new Set(),key=(x,z,y)=>x+':'+z+':'+Math.round(y*1000);
 function add(x,z,y,parent=-1){
  const k=key(x,z,y);
  if(seen.has(k))return;seen.add(k);queue.push({x,z,y,parent});
 }
 for(let x=0;x<=nx;x++)for(let z=0;z<=nz;z++){
  if(x!==0&&x!==nx&&z!==0&&z!==nz)continue;
  if(!freeBlocked(obstacles,x0+x*step,0,z0+z*step))add(x,z,0);
 }
 let highest=0,highestPoint=null;const rejected=[];
 for(let i=0;i<queue.length&&i<150000;i++){
  const q=queue[i],p=[x0+q.x*step,q.y,z0+q.z*step];if(q.y>highest){highest=q.y;highestPoint=p;rejected.length=0;}
  const inward=side*(front-p[axis]);
  if(Math.abs(q.y-floor)<.28&&inward>.37&&inward<.95&&p[across]>door[across]+.24&&p[across]<door[across]+dim[across]-.24){
   const path=[];let at=i;
   while(at>=0){const v=queue[at];path.push([x0+v.x*step,v.y,z0+v.z*step]);at=v.parent;}
   return path.reverse();
  }
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=q.x+dx,z=q.z+dz;if(x<0||x>nx||z<0||z>nz)continue;
   const wx=x0+x*step,wz=z0+z*step,y=freeGround(obstacles,wx,q.y+.30,wz);
   if(y-q.y>.301||q.y-y>.301||freeBlocked(obstacles,wx,y,wz)){
    if(q.y>=highest-.06&&rejected.length<24){
     const blockers=[];
     for(const tile of obstacles){
      const [b,d]=tile.bounds;
      if(wx+.25<=b[0]||wx-.25>=b[0]+d[0]||wz+.25<=b[2]||wz-.25>=b[2]+d[2])continue;
      for(const piece of tile.pieces){
       const [p,t]=piece.bounds,top=p[1]+t[1],dx=Math.max(p[0]-wx,0,wx-p[0]-t[0]),dz=Math.max(p[2]-wz,0,wz-p[2]-t[2]);
       if(top<=y+.301||p[1]>=y+1.6||dx*dx+dz*dz>=.0625)continue;
       if(piece.cabinTread&&t[1]<=.151&&top<=y+.55&&!(wx>=p[0]-.008&&wx<=p[0]+t[0]+.008&&wz>=p[2]-.008&&wz<=p[2]+t[2]+.008))continue;
       blockers.push(piece);
      }
     }
     rejected.push({from:p,to:[wx,y,wz],rise:y-q.y,blockers:blockers.slice(0,8)});
    }
    continue;
   }
   add(x,z,y,i);
  }
 }
 console.log('Original upper cabin stair search:',queue.length,'reachable positions; highest step',highest,'door floor',floor,JSON.stringify({highestPoint,rejected}));
 return null;
}
for(const [key,catalogue,cap,triangleBudget] of [
 ['construction-frame',[28.89,21.46,19.93],[28.9,21.5,20.0],18314],
 ['construction-excavator',[3.25,5.04,9.02],[4,5.5,9.5],11824],
 ['construction-fence',[3.72,2.14,.70],[3.8,2.2,.85],542],
 ['construction-cabin',[10.06,5.44,3.90],[10.5,5.8,4.5],4656]
]){
 const raw=await model('world-models',key);
 assert.ok(raw,'Missing required construction GLB '+key);
 raw.updateMatrixWorld(true);
 const b=new THREE.Box3().setFromObject(raw),size=b.getSize(new THREE.Vector3()).toArray();
 assert.ok(size.every((v,i)=>Number.isFinite(v)&&v>catalogue[i]*.55&&v<catalogue[i]*1.35),key+' invalid original dimensions '+size);
 const record=worldManifest.files.find(r=>r.file===key+'-png.glb');
 assert.ok(record&&record.provider==='Tevy'&&record.license==='CC0-1.0'&&record.triangles>0&&record.triangles<=triangleBudget,key+' wrong source or triangle budget');
 const scale=Math.min(1,...cap.map((v,i)=>v/size[i])),fittedSize=size.map(v=>v*scale);
 profiles.construction[key]={size:fittedSize,scale,nativeHash:hash('world-models',key)};
 const p={asset:key,position:[0,.015,0],yaw:0,scale,hash:profiles.construction[key].nativeHash};
 const fitted=fitConstructionPart(raw,p),actual=new THREE.Box3().setFromObject(fitted);
 assert.ok(Math.abs(actual.min.y-.015)<.002,key+' wrong ground alignment');
 assert.ok(actual.getSize(new THREE.Vector3()).toArray().every((v,i)=>Math.abs(v-fittedSize[i])<.003),key+' incorrect proportional fit');
 if(key==='construction-frame'){
  const local=fitConstructionPart(raw,{...p,position:[0,0,0]});
  const groups=constructionFrameColliders(local);
  profiles.construction[key].collisionGroups=groups;
  console.log('Original concrete frame collision tiles:',groups.length,'physical boxes:',groups.reduce((n,g)=>n+g.pieces.length,0));
 }
 if(key==='construction-cabin'){
  const local=fitConstructionPart(raw,{...p,position:[0,0,0]});
  const cabin=constructionCabinProfile(local);
  assert.ok(cabin&&cabin.width>=.58&&cabin.names?.[0]==='door_lower','Original construction cabin has no verified movable main entrance');
  assert.ok(cabin.upper&&cabin.upper.width>=.58&&cabin.upper.bounds[0][0][1]>cabin.bounds[0][0][1]+1.6,'Original upper cabin door missing');
  const states=[cabin.closed,cabin.opened,cabin.upperOpened,cabin.bothOpened];
  assert.equal(new Set(states.map(s=>JSON.stringify(s))).size,4,'Upper and lower doors must have four distinct collision states');
  cabin.upperPath=cabinStairPath(cabin,new THREE.Box3().setFromObject(local));
  // Keep the release gate but report tire and other original-model
  // failures too, even if the staircase needs another correction.
  if(cabin.upperPath?.length>8)console.log('Original cabin stair and upper entrance path verified:',cabin.upper.names,cabin.upper.width,cabin.upperPath.length,'steps');
  else console.error('Original staircase has no continuous standing walk path');
  profiles.construction[key].cabinProfile=cabin;
 }
 if(key==='construction-excavator'){
  // Keep the installed original asset. Use a named cab when the LOD
  // has one, otherwise use an unobstructed elevated operator view.
  const local=fitConstructionPart(raw,{...p,position:[0,-.07,0],yaw:Math.PI});
  const metric=new THREE.Group();metric.add(local);
  const rig=excavatorRig(metric),rest=rig.tooth.getWorldPosition(new THREE.Vector3());
  assert.ok(rig.profile.pivots.every((p,i)=>i===0||Math.hypot(...p.map((v,j)=>v-rig.profile.pivots[i-1][j]))>.10),'Original excavator joints must be distinct');
  for(let i=0;i<3;i++){const a=[0,0,0];a[i]=.22;poseExcavator(rig,a);assert.ok(rig.tooth.getWorldPosition(new THREE.Vector3()).distanceTo(rest)>.025,'Original excavator joint does not move bucket '+i);}
  poseExcavator(rig,[0,0,0]);assert.ok(rig.tooth.getWorldPosition(new THREE.Vector3()).distanceTo(rest)<.001);
  profiles.construction[key].armProfile=rig.profile;
  console.log('Original excavator articulation:',JSON.stringify(rig.profile));
  const cabins=[];
  local.traverseVisible(o=>{
   if(!/(^|[_. -])(cab|cabin|operator.?cab)([_. -]|$)/i.test(o.name))return;
   const bb=new THREE.Box3().setFromObject(o),ss=bb.getSize(new THREE.Vector3());
   if(!bb.isEmpty()&&ss.x>.35&&ss.x<2.8&&ss.y>.65&&ss.y<3.2&&ss.z>.4&&ss.z<3.4)cabins.push({bb,ss});
  });
  cabins.sort((a,b)=>b.ss.x*b.ss.y*b.ss.z-a.ss.x*a.ss.y*a.ss.z);
  const c=cabins[0];
  const eye=c?[c.bb.getCenter(new THREE.Vector3()).x,c.bb.min.y+c.ss.y*.72,c.bb.getCenter(new THREE.Vector3()).z-.08]:[0,fittedSize[1]+.65,fittedSize[2]*.12];
  const driver=c?{eye,position:[eye[0],eye[1]-.91,eye[2]+.16],scale:.85,roof:c.bb.max.y}:null;
  profiles.construction[key].operatorEye=eye;
  profiles.construction[key].operatorDriver=driver;
  console.log('Excavator measured operator view:',JSON.stringify({eye,hasCab:!!c}));
 }
 console.log('Original construction model verified:',key,record.triangles,'triangles',fmt(fittedSize));
}
// Exercise the runtime metric fit with the actual downloaded GLBs.
for(const [id,key,source,budget] of [
 ['surface_radiator','hotel-radiator','https://tevy.dev/models/white-panel-radiator/v1/lod0.glb',4064],
 ['tv_stand','hotel-tv-stand','https://tevy.dev/models/tv-stand/v2/lod0.glb',1266]
]){
 const raw=await model('world-models',key);
 const record=worldManifest.files.find(r=>r.file===key+'-png.glb');
 assert.ok(raw&&record&&record.provider==='Tevy'&&record.license==='CC0-1.0'&&record.source===source&&record.triangles>0&&record.triangles<=budget,key+' invalid original source');
 const fitted=fitOriginalHotelFurniture(raw,id),bounds=new THREE.Box3().setFromObject(fitted);
 const size=bounds.getSize(new THREE.Vector3()).toArray(),slot=HOTEL_LAYOUT[id];
 assert.ok(Math.abs(bounds.min.y)<.002,key+' floating');
 assert.ok(size.every((v,i)=>Number.isFinite(v)&&v>slot.s[i]*.80&&v<=slot.s[i]+.002),key+' original does not match collider '+size);
 assert.ok(Math.abs(bounds.min.x+bounds.max.x)<.004&&Math.abs(bounds.min.z+bounds.max.z)<.004,key+' off-centre footprint');
 assert.ok(visibleCount(fitted)>0,key+' empty mesh');
 console.log('Original hotel furniture verified:',key,record.triangles,'triangles',fmt(size));
}
console.log('Original model geometry checked:',count,'/ 7 building sources. Missing files are reported by HTTP model-delivery CI.');

for(const [key,medical,size] of [['ambulance',true,[2.25,2.65,4.8]],['tow-truck',false,[2.5,2.65,6.6]]]){
 const raw=await model('service-models',key);if(!raw)continue;
 const fitted=fitServiceModel(raw,key,size,[0,0,0],0);
 if(!medical)alignFlatbed(fitted);
 const collision=measureVehicleCollision(fitted);
 assert.ok(collision.size.every((v,i)=>v>size[i]*.80&&v<=size[i]+.06),key+' invalid original collision profile '+collision.size);
 const wheelPoints=measureVehicleWheelPoints(fitted),wheelBounds=measureVehicleWheelBounds(fitted),driver=measureFittedDriver(fitted,key);
 profiles.vehicles[key]={...collision,...(wheelPoints?{wheelPoints}:{}),...(wheelBounds?{wheelBounds}:{}),driver,nativeHash:hash('service-models',key)};
 console.log('Original service cabin and wheel anchors:',key,driver.source,JSON.stringify(wheelPoints));
 console.log('Original vehicle collision shape:',key,JSON.stringify(collision));
 const metric=new THREE.Group();metric.add(fitted);
 const lighting=attachServiceBeacons(fitted,metric,medical);
 assert.ok(lighting.mode!=='unavailable',key+' no safe emergency lamp mount');
 assert.ok(lighting.materials.length>0);
 const b=visibleModelBounds(fitted);
 for(const a of lighting.anchors){
  assert.ok(a[1]<=b.max.y+.02&&a[1]>=b.min.y+(b.max.y-b.min.y)*.55,key+' emergency lamp outside upper vehicle');
  assert.ok(a[0]>=b.min.x-.01&&a[0]<=b.max.x+.01&&a[2]>=b.min.z-.01&&a[2]<=b.max.z+.01);
 }
 if(lighting.fixture)assert.ok(Math.abs(lighting.fixture.position.y-.085/2-lighting.anchors[0][1])<.01,key+' hovering roof fixture');
 console.log('Actual service beacon:',key,lighting.mode,JSON.stringify(lighting.anchors));
}


// Actual converted vegetation, decoded with the same meshopt loader and
// instancing preparation as the browser. Textures were checked by converter.
import {importedPlant,importedPlantLimit} from './free_vegetation.js';
{
 const manifest=JSON.parse(fs.readFileSync(path.join(bank,'vegetation','manifest.json'),'utf8'));
 const kinds=['grass','tall','meadow','reeds','cattails','bush','juniper','hedge','daisies','poppies','lily'];
 assert.equal(manifest.format,'vegetation-meshopt-png-v2');
 assert.equal(manifest.ready,kinds.length);
 for(const kind of kinds){
  const raw=await model('vegetation',kind);
  assert.ok(raw,'Missing actual vegetation model '+kind);
  const plant=importedPlant(raw,kind),limit=importedPlantLimit(kind,plant);
  assert.ok(limit>0,kind+' cannot be displayed within existing near-field budget; parts '+plant.parts.length+' triangles '+plant.triangles);
  const b=new THREE.Box3();
  for(const part of plant.parts){
   part.geometry.computeBoundingBox();b.union(part.geometry.boundingBox);
   assert.ok(part.geometry.attributes.position.array.every(Number.isFinite),kind+' invalid plant vertices');
  }
  assert.ok(!b.isEmpty()&&Math.abs(b.min.y)<.015&&b.max.y>.001&&b.max.y<4,kind+' invalid plant ground alignment '+JSON.stringify([b.min.toArray(),b.max.toArray()]));
  for(const part of plant.parts){part.geometry.dispose();part.material.dispose();}
  console.log('Actual vegetation geometry verified:',kind,plant.triangles,'triangles;',plant.parts.length,'parts; near instances',limit);
 }
}

// Run the same walking support/obstruction functions used by the game.
// No flying camera or assumed staircase can qualify a hospital layout.
function hospitalModuleWalk(groups,size,doors,stairs=false,reception=false){
 const obstacles=groups.map((g,i)=>({...g,id:'hospital-profile:'+i,hp:100,constructionTile:true,cabinTile:true}));
 const cells={};for(const [i,g] of obstacles.entries()){
  const [b,d]=g.bounds;
  for(let x=Math.floor(b[0]);x<=Math.floor(b[0]+d[0]);x++)for(let z=Math.floor(b[2]);z<=Math.floor(b[2]+d[2]);z++)(cells[x+':'+z]??=[]).push(i);
 }
 obstacles.spatial={cellSize:1,cells};
 const step=.10,x0=-size[0]/2-.65,z0=-size[2]/2-.65;
 const nx=Math.ceil((size[0]+1.3)/step),nz=Math.ceil((size[2]+1.3)/step);
 const queue=[],seen=new Set(),round=v=>Math.round(v*1000)/1000;
 const point=q=>[round(x0+q.x*step),round(q.y),round(z0+q.z*step)];
 function add(x,z,y,parent=-1){
  const k=x+':'+z+':'+Math.round(y*1000);if(seen.has(k))return;
  seen.add(k);queue.push({x,z,y,parent});
 }
 // For doors, start directly in front of the measured leaves rather than
 // finding an accidental alternative through the back/window of the room.
 const center=doors.length?doors.reduce((a,d)=>a.map((v,i)=>v+(d.min[i]+d.max[i])/2/doors.length),[0,0,0]):null;
 const axis=doors.length?((doors[0].max[0]-doors[0].min[0])<(doors[0].max[2]-doors[0].min[2])?0:2):null;
 const sign=center?Math.sign(center[axis])||1:1;
 const across=axis===null?null:2-axis;
 const halfDoor=center?(Math.max(...doors.map(d=>d.max[across]))-Math.min(...doors.map(d=>d.min[across])))/2:0;
 if(center){
  const p=center.slice();p[axis]+=sign*.55;
  const x=Math.round((p[0]-x0)/step),z=Math.round((p[2]-z0)/step);
  if(!freeBlocked(obstacles,x0+x*step,0,z0+z*step))add(x,z,0);
 }else for(let x=0;x<=nx;x++)for(let z=0;z<=nz;z++){
  if(x!==0&&x!==nx&&z!==0&&z!==nz)continue;
  if(!freeBlocked(obstacles,x0+x*step,0,z0+z*step))add(x,z,0);
 }
 let highest=0;
 for(let i=0;i<queue.length&&i<95000;i++){
  const q=queue[i],p=point(q);highest=Math.max(highest,q.y);
  const sides=[[0,-1],[0,1],[2,-1],[2,1]];
  const exit=stairs&&p[1]>=3.30&&p[1]<=3.90&&sides.find(([a,b])=>{
   if(b*p[a]<size[a]/2-.38)return false;
   for(let d=.10;d<=.70;d+=.10){const v=p.slice();v[a]+=b*d;if(freeBlocked(obstacles,v[0],v[1],v[2]))return false;}
   return true;
  });
  const target=stairs?!!exit:reception?Math.abs(p[0])<size[0]/2-.90&&Math.abs(p[2])<size[2]/2-.90&&p[1]<.50:
   center&&sign*(center[axis]-p[axis])>.75&&Math.abs(p[2-axis]-center[2-axis])<.85&&p[1]<.50;
  if(target){
   const path=[];let at=i;while(at>=0){path.push(point(queue[at]));at=queue[at].parent;}
   return {path:path.reverse(),highest,visited:queue.length,exit:exit||null};
  }
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=q.x+dx,z=q.z+dz;if(x<0||x>nx||z<0||z>nz)continue;
   const wx=x0+x*step,wz=z0+z*step;
   // A closed-door regression must test this aperture. The authored
   // preview modules can have another open side; walking around the
   // exterior is not a successful passage through a closed door.
   if(center&&Math.abs((across===0?wx:wz)-center[across])>halfDoor+.10)continue;
   const y=freeGround(obstacles,wx,q.y+.30,wz);
   if(y-q.y>.301||q.y-y>.301||freeBlocked(obstacles,wx,y,wz))continue;
   add(x,z,y,i);
  }
 }
 return {path:null,highest,visited:queue.length};
}

// The original high-rise is an exterior-only asset. Assemble a physical
// two-storey treatment wing next to it instead of pretending its solid
// facade is a walkable interior. Original room assets keep their metric
// size; only short architectural connections are built from slabs.
function buildHospitalWing(bank,hospital){
 const ward=bank['hospital-ward'],theatre=bank['hospital-theatre'],entry=bank['hospital-corridor-doors'],stairs=bank['hospital-stairs'],reception=bank['hospital-reception'];
 const required=[ward,theatre,entry,stairs,reception];
 if(required.some(m=>!m.walking?.path?.length)||[ward,theatre,entry].some(m=>m.closedWalk?.path))return {error:'A required original module lacks an independent walking path'};
 const round=v=>Math.round(v*100000)/100000,rot=(p,q)=>{const [c,t]=[[1,0],[0,1],[-1,0],[0,-1]][q];return [c*p[0]+t*p[2],p[1],-t*p[0]+c*p[2]];};
 const transformed=(p,row)=>rot(p,row.quarter).map((v,i)=>round(v+row.position[i]));
 function box(bounds,row){
  const [b,d]=bounds,corners=[];
  for(const x of [0,1])for(const y of [0,1])for(const z of [0,1])corners.push(transformed([b[0]+x*d[0],b[1]+y*d[1],b[2]+z*d[2]],row));
  const lo=[0,1,2].map(i=>Math.min(...corners.map(p=>p[i]))),hi=[0,1,2].map(i=>Math.max(...corners.map(p=>p[i])));
  return [lo,hi.map((v,i)=>round(v-lo[i]))];
 }
 const W=-8.65,E=6.65,F=3.15,modules=[],architecture=[],targets=[],obstacles=[];
 function add(id,asset,position,quarter=0,visit=true){
  const row={id,asset,position:position.map(round),quarter};modules.push(row);
  const m=bank[asset];
  for(const [i,g] of m.open.entries())obstacles.push({id:id+':'+i,bounds:box(g.bounds,row),pieces:g.pieces.map(p=>({bounds:box(p.bounds,row)})),hp:100,constructionTile:true,cabinTile:true});
  if(visit&&m.walking?.path){const path=m.walking.path.map(p=>transformed(p,row));targets.push({id,point:path.at(-1),path});}
  return row;
 }
 function slab(id,x0,x1,z0,z1,top,thickness=.12,color='#d1dce0'){
  if(x1-x0<.04||z1-z0<.04)return;
  const bounds=[[x0,top-thickness,z0],[x1-x0,thickness,z1-z0]].map(v=>v.map(round));
  architecture.push({id,bounds,color,solid:true});
  obstacles.push({id:'arch:'+id,bounds,pieces:[{bounds}],hp:100,constructionTile:true,cabinTile:true});
 }
 function wall(id,x0,x1,z0,z1,bottom,height,color='#e0e6e3'){slab(id,x0,x1,z0,z1,bottom+height,height,color);}
 function room(id,asset,cx,base){
  const m=bank[asset],front=m.doors.reduce((v,d)=>v+(d.min[2]+d.max[2])/2/m.doors.length,0);
  return add(id,asset,[cx,base,-front-.015]);
 }
 function side(p,size){
  const x=Math.abs(p[0])-size[0]/2,z=Math.abs(p[2])-size[2]/2;
  return x>z?[0,Math.sign(p[0])||1]:[2,Math.sign(p[2])||1];
 }
 const lower=stairs.walking.path[0],upper=stairs.walking.path.at(-1);
 const [axis,sign]=side(lower,stairs.size),sq=axis===0?(sign<0?0:2):(sign<0?1:3);
 const sw=sq%2?stairs.size[2]:stairs.size[0],sd=sq%2?stairs.size[0]:stairs.size[2];
 const sx=E+sw/2-.05,sz=1.5-rot(lower,sq)[2],stair=add('stair','hospital-stairs',[sx,0,sz],sq,false);
 const upperTop=upper[1],groundTop=Math.min(.24,Math.max(.06,ward.walking.path.at(-1)[1])),upperBase=upperTop-groundTop;
 if(upperBase<3.05||upperBase>4.05)return {error:'Unexpected measured upper floor elevation '+upperBase};
 for(const [level,base,top] of [[0,0,groundTop],[1,upperBase,upperTop]]){
  room('ward-'+level,'hospital-ward',-4.25,base);room('theatre-'+level,'hospital-theatre',3.15,base);
  slab('spine-'+level,W,E+.15,-.20,F+.05,top);
  wall('west-'+level,W,W+.12,-.15,F,top,2.85);
  // Cover open preview-module sides with real external architectural
  // wall surfaces, not invisible collision blockers. Leave the room
  // doors and the stair connection untouched.
  const rear=-Math.max(ward.size[2],theatre.size[2])-.18;
  wall('ward-rear-'+level,W,E,rear,rear+.12,top,2.9,'#d7e0e2');
  wall('ward-west-'+level,W,W+.12,rear,-.15,top,2.9,'#d7e0e2');
  wall('theatre-east-'+level,E-.12,E,rear,-.20,top,2.9,'#d7e0e2');
  wall('room-separator-'+level,-.10,.02,rear,-.25,top,2.85);

  slab('ceiling-'+level,W,E,-.15,F,top+3.03,.10,'#eef2ee');
 }
 const entrance=add('entry','hospital-corridor-doors',[0,0,F+entry.size[2]/2-.07],2);
 const [ra,rs]=side(reception.walking.path[0],reception.size),rq=ra===0?(rs>0?1:3):(rs>0?2:0);
 const rw=rq%2?reception.size[2]:reception.size[0],rd=rq%2?reception.size[0]:reception.size[2];
 const rc=-4.85;
 add('reception','hospital-reception',[rc,0,F+rd/2-.07],rq);
 // Close only the portions not occupied by the original reception/entry.
 wall('lower-front-a',W,rc-rw/2,F-.10,F+.02,groundTop,2.85);
 wall('lower-front-b',rc+rw/2,-entry.size[0]/2,F-.10,F+.02,groundTop,2.85);
 wall('lower-front-c',entry.size[0]/2,E,F-.10,F+.02,groundTop,2.85);
 wall('upper-front',W,E-.05,F-.10,F+.02,upperTop,2.85);
 // Connect the actual upper stair exit with a protected surrounding landing.
 const minX=sx-sw/2,maxX=sx+sw/2,minZ=sz-sd/2,maxZ=sz+sd/2,r=1.55;
 slab('landing-west',minX-r,minX+.08,minZ-r,maxZ+r,upperTop);
 slab('landing-east',maxX-.08,maxX+r,minZ-r,maxZ+r,upperTop);
 slab('landing-north',minX,maxX,minZ-r,minZ+.08,upperTop);
 slab('landing-south',minX,maxX,maxZ-.08,maxZ+r,upperTop);
 wall('rail-east',maxX+r-.12,maxX+r,minZ-r,maxZ+r,upperTop,1.05,'#768b92');
 wall('rail-north',minX-r,maxX+r,minZ-r,minZ-r+.12,upperTop,1.05,'#768b92');
 wall('rail-south',minX-r,maxX+r,maxZ+r-.12,maxZ+r,upperTop,1.05,'#768b92');
 // Lower landing has a full walking floor up to the measured lower door.
 slab('lower-stair-landing',E-.15,minX+.14,Math.min(-.20,sz-sd/2),Math.max(F,sz+sd/2),groundTop);
 const entryPath=entry.walking.path.map(p=>transformed(p,entrance)),start=entryPath.at(-1);
 // Test the whole connected site using its actual original collision tiles
 // and the precise same stair/walker implementation as the running client.
 const cells={};for(const [i,g] of obstacles.entries()){
  const [b,d]=g.bounds;
  for(let x=Math.floor(b[0]);x<=Math.floor(b[0]+d[0]);x++)for(let z=Math.floor(b[2]);z<=Math.floor(b[2]+d[2]);z++)(cells[x+':'+z]??=[]).push(i);
 }
 obstacles.spatial={cellSize:1,cells};
 const lo=[0,1,2].map(i=>Math.min(...obstacles.map(o=>o.bounds[0][i]))),hi=[0,1,2].map(i=>Math.max(...obstacles.map(o=>o.bounds[0][i]+o.bounds[1][i])));
 const step=.10,x0=start[0],z0=start[2],queue=[],seen=new Set(),found={entry:entryPath};
 function push(x,z,y,parent=-1){
  const key=x+':'+z+':'+Math.round(y*1000);if(seen.has(key))return;
  seen.add(key);queue.push({x,z,y,parent});
 }
 if(!freeBlocked(obstacles,start[0],start[1],start[2]))push(0,0,start[1]);
 for(let i=0;i<queue.length&&i<180000;i++){
  const q=queue[i],p=[x0+q.x*step,q.y,z0+q.z*step];
  for(const target of targets)if(!found[target.id]&&Math.hypot(p[0]-target.point[0],p[2]-target.point[2])<.22&&Math.abs(p[1]-target.point[1])<.22){
   const path=[];let at=i;while(at>=0){const v=queue[at];path.push([round(x0+v.x*step),round(v.y),round(z0+v.z*step)]);at=v.parent;}
   found[target.id]=entryPath.slice(0,-1).concat(path.reverse());
  }
  if(Object.keys(found).length===targets.length)break;
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=q.x+dx,z=q.z+dz,wx=x0+x*step,wz=z0+z*step;
   if(wx<lo[0]-.55||wx>hi[0]+.55||wz<lo[2]-.55||wz>hi[2]+.65)continue;
   const y=freeGround(obstacles,wx,q.y+.30,wz);
   if(y-q.y>.301||q.y-y>.301||freeBlocked(obstacles,wx,y,wz))continue;
   push(x,z,y,i);
  }
 }
 const missing=targets.map(t=>t.id).filter(id=>!found[id]);
 if(missing.length)return {error:'Connected wing walking path missing: '+missing.join(', '),visited:queue.length,found:Object.keys(found),stair:{lower,upper,quarter:sq,position:stair.position}};
 const shift=[hospital.size[0]/2-W+1.1,0,-1.0],translate=p=>p.map((v,i)=>round(v+shift[i]));
 for(const row of modules)row.position=translate(row.position);
 for(const a of architecture)a.bounds[0]=translate(a.bounds[0]);
 const routes=Object.fromEntries(Object.entries(found).map(([id,path])=>[id,path.map(translate)]));
 const bounds=[translate(lo),hi.map((v,i)=>round(v-lo[i]))];
 return {verified:true,levels:[groundTop,upperTop],modules,architecture,routes,bounds};
}

// Hospital interior originals. Publish exact metric extents and authored
// door pivots for the later layout/collision integration, not guessed boxes.
// These modules are not placed in the live world until a connected layout
// and authoritative navigation have been verified.
{
 const entries=[
  ['hospital-ward',8.2,3.6,6.16,['door_L','door_R']],
  ['hospital-theatre',6.1,3.6,6.11,['door_L','door_R']],
  ['hospital-reception',6.95,3.01,6.24,[]],
  ['hospital-corridor',2.15,3.6,4,['straight_door']],
  ['hospital-corridor-doors',2.1,3.6,4.06,['end_door_L','end_door_R']],
  ['hospital-corridor-tee',4.05,3.6,4.05,[]],
  ['hospital-stairs',4.1,4.72,6.05,[]]
 ];
 const round=v=>Math.round(v*100000)/100000,vec=v=>v.toArray().map(round);
 const modules={};
 for(const [key,w,h,d,expectedDoors] of entries){
  const raw=await model('world-models',key);
  assert.ok(raw,'Missing original hospital module '+key);
  raw.updateWorldMatrix(true,true);
  const record=worldManifest.files.find(f=>f.file===key+'-png.glb');
  assert.ok(record&&record.license==='CC0-1.0'&&record.provider==='Tevy',key+' unexpected source');
  const nativeHash=hash('world-models',key);
  assert.equal(record.sha256,nativeHash,key+' module hash');
  const box=visibleModelBounds(raw),size=box.getSize(new THREE.Vector3());
  assert.ok(!box.isEmpty()&&size.toArray().every(v=>Number.isFinite(v)&&v>.5&&v<12),key+' invalid original module geometry');
  // Provider dimensions are a sanity envelope, never a substitute for the
  // measured vertex bounds. Tolerate a different source horizontal axis.
  const sorted=a=>a.slice().sort((a,b)=>a-b);
  assert.ok(sorted([size.x,size.z]).every((v,i)=>Math.abs(v-sorted([w,d])[i])<.7)&&Math.abs(size.y-h)<.7,key+' unexpected measured dimensions '+size.toArray());
  const doors=[];
  for(const name of expectedDoors){
   const node=raw.getObjectByName(name);
   assert.ok(node,key+' missing original movable node '+name);
   const b=new THREE.Box3().setFromObject(node);
   assert.ok(!b.isEmpty(),key+' empty movable node '+name);
   doors.push({name,position:vec(node.getWorldPosition(new THREE.Vector3())),min:vec(b.min),max:vec(b.max)});
  }
  // Record geometry in a normalized local metre frame. The raw module
  // is never rescaled to guess a room size. Closed/open door variants use
  // the same triangle-based collider generator as the construction stairs.
  const center=box.getCenter(new THREE.Vector3()),metric=new THREE.Group();
  raw.position.sub(new THREE.Vector3(center.x,box.min.y,center.z));metric.add(raw);
  metric.updateWorldMatrix(true,true);
  const resolution=key==='hospital-stairs'?[.10,.06,.10]:[.20,.12,.20];
  const closed=constructionFrameColliders(metric,resolution);
  const leaves=hospitalModuleDoorRig(metric,expectedDoors);
  poseNativeDoors(leaves,true);
  const open=leaves.length?constructionFrameColliders(metric,resolution):closed;
  poseNativeDoors(leaves,false);
  const nodes=[];
  raw.traverseVisible(node=>{
   if(!node.isMesh)return;
   const bb=new THREE.Box3().setFromObject(node);
   if(!bb.isEmpty())nodes.push({name:node.name,min:vec(bb.min),max:vec(bb.max)});
  });
  const doorLocal=doors.map(d=>({...d,position:d.position.map((v,i)=>round(v-[center.x,box.min.y,center.z][i])),min:d.min.map((v,i)=>round(v-[center.x,box.min.y,center.z][i])),max:d.max.map((v,i)=>round(v-[center.x,box.min.y,center.z][i]))}));
  const stairs=key==='hospital-stairs';
  const reception=key==='hospital-reception';
  const walking=stairs||reception||doorLocal.length?hospitalModuleWalk(open,vec(size),doorLocal,stairs,reception):null;
  const closedWalk=doorLocal.length?hospitalModuleWalk(closed,vec(size),doorLocal):null;
  modules[key]={nativeHash,min:vec(box.min),max:vec(box.max),size:vec(size),doors:doorLocal,closed,open,walking,closedWalk};
  if(walking)console.log('Hospital walking path:',key,JSON.stringify({open:walking,closed:closedWalk}));
  if(stairs&&!walking.path)console.warn('Hospital staircase needs finer measured tread/landing profile before layout activation');
  if(doorLocal.length&&(!walking.path||closedWalk?.path))console.warn('Hospital door passage needs aperture/leaf alignment before layout activation:',key);
  console.log('Hospital geometry nodes:',key,JSON.stringify(nodes).slice(0,24000));
  console.log('Hospital collider budget:',key,closed.length,closed.reduce((n,g)=>n+g.pieces.length,0),open.length,open.reduce((n,g)=>n+g.pieces.length,0));
  console.log('Original hospital module:',key,JSON.stringify({nativeHash,size:vec(size),doors:doorLocal}));
 }
 const wing=buildHospitalWing(modules,profiles.service.hospital);
 console.log('Hospital connected two-storey wing:',JSON.stringify(wing.verified?{levels:wing.levels,modules:wing.modules,bounds:wing.bounds,routes:Object.fromEntries(Object.entries(wing.routes).map(([id,path])=>[id,path.length]))}:wing));
 // A draft may produce measurement diagnostics, but never silently expose an
 // unconnected or blocked wing to players.
 assert.ok(wing.verified,wing.error||'Hospital wing not connected');
 // Explicit design regression: the old adjacent wing is no longer an
 // acceptable release. Before merging, replace it with a genuinely
 // hollowed, measured single shell and a verified entrance route.
 const original=profiles.service.hospital,[cx,,cz]=original.center,[w,h,d]=original.size;
 const [lo,extent]=wing.bounds;
 const inside=lo[0]>=cx-w/2-.05&&lo[0]+extent[0]<=cx+w/2+.05&&lo[2]>=cz-d/2-.05&&lo[2]+extent[2]<=cz+d/2+.05&&lo[1]>=-.05&&lo[1]+extent[1]<=h+.05;
 assert.ok(inside,'Hospital layout is outside the original building envelope; a separate treatment wing is not permitted');

 fs.writeFileSync(path.join(bank,'hospital-interior-profile.json'),JSON.stringify({format:'second-live-hospital-interior-v1',modules,layout:wing},null,2)+'\n');
}


// Validate and measure the actual new primary vehicle meshes, not a synthetic
// stand-in. Persist one authored LOD0 profile for both runtime detail levels.
import {measureVehicleProfile,normalizeVehicleTemplate,createImportedVehicle,applyVehicleDamage,setWheelBurstVisual,disposeWheelBurstVisual,poseCockpitSteering} from './free_traffic.js';
{
 const folder='premium-vehicles',manifestPath=path.join(bank,folder,'manifest.json');
 const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
 const keys=['boxy-off-roader','grand-tourer','luxury-suv','mid-engine-supercar','muscle-coupe'];
 assert.equal(manifest.format,'second-live-premium-vehicles-v2');
 assert.equal(manifest.ready,keys.length*2);
 const measuredProfiles={};
 for(const key of keys){
  const high=await model(folder,key+'-lod0');
  assert.ok(high,'Missing primary vehicle '+key);
  const profile=measuredProfiles[key]=measureVehicleProfile(high);
  for(const [lod,raw] of [[0,high],[1,await model(folder,key+'-lod1')]]){
   assert.ok(raw,'Missing primary vehicle '+key+' LOD'+lod);
   const fit=normalizeVehicleTemplate(raw,key,profile),bounds=new THREE.Box3().setFromObject(fit),size=bounds.getSize(new THREE.Vector3());
   assert.ok(size.toArray().every(Number.isFinite)&&size.x<2.1&&size.y<1.9&&size.z<5.0,key+' invalid fitted bounds '+size.toArray());
   assert.ok(Math.abs(bounds.min.y)<.03,key+' floating vehicle');
   const collision=measureVehicleCollision(fit);
   if(lod===0){
    const wheelPoints=measureVehicleWheelPoints(fit),wheelBounds=measureVehicleWheelBounds(fit);assert.ok(wheelPoints&&wheelBounds,key+' missing four original wheel hit groups');
    profiles.vehicles[key]={...collision,wheelPoints,wheelBounds,driver:fit.userData.driver,nativeHash:hash(folder,key+'-lod0')};
    console.log('Original driver and wheel anchors:',key,fit.userData.driver.source,JSON.stringify(wheelPoints));
    console.log('Original vehicle collision shape:',key,JSON.stringify(collision));
   }else{
    const primary=profiles.vehicles[key];
    assert.ok(collision.size.every((v,i)=>Math.abs(v-primary.size[i])<.045),key+' LOD changes physical dimensions');
    for(let i=0;i<32;i++){
     const x=Math.cos(i*Math.PI/16),z=Math.sin(i*Math.PI/16);
     const support=p=>Math.max(...p.hull.map(q=>q[0]*x+q[1]*z));
     assert.ok(Math.abs(support(collision)-support(primary))<.055,key+' LOD changes collision outline');
    }
   }
   const d=fit.userData.driver;
   assert.ok(d.eye.every(Number.isFinite)&&d.position.every(Number.isFinite)&&d.eye[1]>0&&d.eye[1]<d.roof,key+' invalid driver position');
   const instance=createImportedVehicle(fit,{kind:key==='luxury-suv'?'taxi':'sedan',color:'#336699'});
   assert.equal(instance.wheels.length,4);assert.ok(instance.premium);
   if(lod===0){
    assert.ok(instance.steering&&instance.cockpit,key+' missing original steering wheel');
    const rig=instance.cockpit,node=rig.node,base=rig.base.clone();
    const local=rig.offset.clone().divide(node.scale),center=node.localToWorld(local.clone());
    poseCockpitSteering(rig,.30);
    assert.ok(base.angleTo(node.quaternion)>1,key+' steering does not rotate');
    assert.ok(node.localToWorld(local.clone()).distanceTo(center)<.001,key+' steering hub drifts');
    poseCockpitSteering(rig,-.30);assert.ok(rig.angle>0,key+' steering reverse');
    poseCockpitSteering(rig,0);assert.ok(node.quaternion.equals(base)&&node.position.equals(rig.position),key+' steering reset');
   }
   assert.ok(instance.wheels.every(w=>w.node&&w.base&&w.axis),key+' invalid wheel pivots');
   for(const w of instance.wheels){
    const scale=w.node.scale.clone(),original=[];
    w.node.traverse(o=>{if(o.isMesh)original.push([o,o.geometry]);});
    setWheelBurstVisual(w,true);
    assert.ok(w.burstParts?.some(p=>p.removed>0),key+' LOD'+lod+' no torn tire geometry at wheel '+w.slot);
    assert.ok(w.node.scale.equals(scale),key+' rim was scaled');
    console.log('Original tire geometry failure:',key,lod,w.slot,w.burstParts.reduce((n,p)=>n+p.removed,0),'removed triangles');
    setWheelBurstVisual(w,false);
    assert.ok(original.every(([o,g])=>o.geometry===g),key+' repair did not restore original wheel');
    disposeWheelBurstVisual(w);
   }
   applyVehicleDamage(instance,{hp:38,damage:[100,0,0,0]});
   assert.ok(instance.damageParts?.length,key+' LOD'+lod+' lacks deformable original body');
   let displacement=0;
   for(const p of instance.damageParts){const a=p.o.geometry.attributes.position;for(let i=0;i<a.count;i++){displacement=Math.max(displacement,Math.abs(a.getX(i)-p.base[i*3]),Math.abs(a.getY(i)-p.base[i*3+1]),Math.abs(a.getZ(i)-p.base[i*3+2]));}}
   assert.ok(displacement>.005,key+' LOD'+lod+' body did not actually deform');
   applyVehicleDamage(instance,{hp:100,damage:[0,0,0,0]});
   for(const p of instance.damageParts){assert.deepEqual(p.o.geometry.attributes.position.array,p.base);p.o.geometry.dispose();}
   for(const m of instance.root.userData.ownedMaterials)m.dispose();
   const resources=new Set();fit.traverse(o=>{if(o.geometry)resources.add(o.geometry);for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[])resources.add(m);});
   for(const r of resources)r.dispose();
   console.log('Actual primary vehicle verified:',key,'LOD'+lod,JSON.stringify({size:size.toArray(),driver:d}));
  }
 }
 manifest.profiles=measuredProfiles;
 fs.writeFileSync(manifestPath+'.tmp',JSON.stringify(manifest,null,2));fs.renameSync(manifestPath+'.tmp',manifestPath);
}

// Publish the original asset-bound collision profiles only after every model test.
assert.ok(profiles.construction['construction-cabin']?.cabinProfile?.upperPath?.length>8,'Original staircase and upper entrance have no continuous standing walk path');
fs.writeFileSync(path.join(bank,'native-buildings.json'),JSON.stringify(profiles,null,2)+'\n');
