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
import {VillageView,orientCityModel} from './village.js';
import {VillageDamageMask,villageMaskAccept} from './village_damage.js';
import {fitServiceModel,serviceClearances,ServiceModelDamage,workshopShellCoverage,VehicleServiceView} from './free_traffic.js';
import {measureBuildingEnvelope,visibleModelBounds} from './model_fit.js';
const bank=process.argv[2]||'/build/polyhaven',layout=JSON.parse(fs.readFileSync('/build/building_layout.json','utf8'));
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
async function model(folder,key){
 const file=path.join(bank,folder,key+'-png.glb');
 if(!fs.existsSync(file)){console.warn('Actual geometry unavailable:',key);return null;}
 const {doc,bin}=readGLB(fs.readFileSync(file));
 doc.materials=(doc.materials||[]).map(m=>({name:m.name,alphaMode:m.alphaMode,doubleSided:m.doubleSided,
  pbrMetallicRoughness:{baseColorFactor:m.pbrMetallicRoughness?.baseColorFactor||[1,1,1,1]}}));
 // Keep only extensions that can affect the decoded vertex data/instances.
 const geometryExtensions=new Set(['EXT_meshopt_compression','KHR_mesh_quantization','EXT_mesh_gpu_instancing']);
 for(const k of ['extensionsUsed','extensionsRequired'])if(doc[k])doc[k]=doc[k].filter(x=>geometryExtensions.has(x));
 delete doc.textures;delete doc.images;delete doc.samplers;
 const glb=writeGLB(doc,bin);return (await loader.parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'')).scene;
}
const fmt=a=>a.map(x=>Math.round(x*100)/100).join(' x ');
let count=0;
for(const [key,fit] of Object.entries(layout.village)){
 const raw=await model('world-models',key);if(!raw)continue;
 const native=orientCityModel(raw),measured=measureBuildingEnvelope(native);
 const scene=new THREE.Scene(),view=new VillageView(scene);
 const box=visibleModelBounds(native);
 view.assetBank.set(key,{model:native,box,size:box.getSize(new THREE.Vector3()),city:true,measured});
 for(const side of [-1,1]){
  const x=side===1?-75:-55,z=-30,s=fit.size,floor=s[1]*.025,h=floor+fit.doorClearHeight;
  const row={id:'geometry-'+key+'-'+side,kind:key.startsWith('shop')?'shop':'house',variant:side===1?0:3,fit,modelKey:key,
   bounds:[[side===1?x-s[0]:x,0,z-s[2]/2],s],damage:{},
   door:{side,front:x,z,width:fit.doorWidth,height:h,floor,open:true,bounds:[[side===1?x-s[0]*.085:x,0,z-fit.doorWidth/2],[s[0]*.085,h,fit.doorWidth]]}};
  const entry={row,key,fallback:view.fallbackBuilding(row),mask:new VillageDamageMask(row)};
  view.buildingRoot.add(entry.fallback);entry.release=entry.mask.attach(entry.fallback);
  view.installModel(entry);scene.updateMatrixWorld(true);
  assert.ok(entry.imported&&entry.nativeRoot&&entry.fittedRoot,key+' native model not installed');
  const actual=visibleModelBounds(entry.nativeRoot);
  assert.ok(Math.abs(actual.max.y-s[1])<.025,key+' roof anchor '+actual.max.y);
  assert.ok(actual.min.y<=floor+.01,key+' floating foundation '+actual.min.y);
  const ray=new THREE.Raycaster(),meshes=[];
  entry.nativeRoot.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
  assert.ok(meshes.length>0,key+' empty imported scene');
  for(const height of [.55,1.55,Math.min(h-.12,1.95)]){
   ray.set(new THREE.Vector3(x+side*2,height,z),new THREE.Vector3(-side,0,0));ray.near=0;ray.far=4;
   assert.ok(!ray.intersectObjects(meshes,false).some(hit=>villageMaskAccept(entry.mask.nativeUniforms,hit.point)),key+' native obstruction in doorway at '+height);
   assert.ok(!ray.intersectObject(entry.fittedRoot,true).some(hit=>villageMaskAccept(entry.mask.uniforms,hit.point)),key+' fitted obstruction in doorway');
  }
  for(const dz of [-3,-fit.doorWidth/2-.20,fit.doorWidth/2+.20,3]){
   ray.set(new THREE.Vector3(x+side*2,1.55,z+dz),new THREE.Vector3(-side,0,0));ray.near=0;ray.far=3;
   assert.ok(ray.intersectObject(entry.fittedRoot,true).some(hit=>villageMaskAccept(entry.mask.uniforms,hit.point)),key+' invisible solid facade');
  }
  assert.ok(Math.abs(entry.doorPivot.position.y-floor)<.001,key+' door threshold');
  console.log('Actual fitted building:',key,side,'source',fmt(entry.imported.userData.buildingFit.source),'target',fmt(s),'scale',fmt(entry.imported.userData.buildingFit.scale));
  entry.release();entry.mask.dispose();entry.imported.removeFromParent();entry.doorPivot.removeFromParent();
 }
 count++;
}
for(const key of ['workshop','hospital']){
 const raw=await model('service-models',key);if(!raw)continue;
 const fit=layout.service[key],station={origin:[0,0,0],modelFit:{[key]:fit},parts:[]};
 if(key==='workshop'){
  // Mirrors the current authoritative station_at() part dimensions.
  const [w,h,d]=fit.size,[cx,,cz]=fit.center,wallTop=h-.38,opening=fit.openingHeight;
  const add=(name,p,s)=>station.parts.push({id:'fuel:shop-'+name,bounds:[p.map((v,i)=>v-s[i]/2),s],solid:true,hp:100,color:'#d9d9d4'});
  add('back',[11.8,wallTop/2,cz],[.4,wallTop,8.5]);
  add('side-0',[cx,wallTop/2,1.85],[9,wallTop,.36]);
  add('side-1',[cx,wallTop/2,10.15],[9,wallTop,.36]);
  add('fascia',[cx-w/2,(opening+wallTop)/2,cz],[.22,wallTop-opening,d]);
 }
 const root=fitServiceModel(raw,key,fit.size,fit.center,fit.floor),actual=visibleModelBounds(root);
 assert.ok(Math.abs(actual.max.y-fit.size[1])<.025,key+' roof anchor');
 assert.ok(actual.min.y<=fit.floor+.01,key+' floating model');
 const mask=new ServiceModelDamage(root,key,serviceClearances(key,station,actual));mask.update([]);
 const meshes=[];root.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
 const ray=new THREE.Raycaster();
 if(key==='workshop'){
  // Verify the exact same presentation decision as the game. Previous
  // regressions checked only the EMPTY drive-through region, so a building
  // with no walls incorrectly passed. Require walls AND the free opening.
  const scene=new THREE.Scene(),parent=new THREE.Group(),view=new VehicleServiceView(scene);scene.add(parent);parent.add(root);
  view.station=parent;view.stationRow=station;
  root.userData.workshopCovered=[...workshopShellCoverage(root,station,mask)];
  view.stationModels.set(key,root);view.stationMasks.set(key,mask);
  for(const part of station.parts){
   const [b,s]=part.bounds,material=new THREE.MeshStandardMaterial({color:part.color});
   const mesh=new THREE.Mesh(new THREE.BoxGeometry(...s),material),debris=new THREE.Group();
   mesh.position.set(...b.map((v,i)=>v+s[i]/2));parent.add(mesh,debris);
   view.partMeshes.set(part.id,{mesh,debris,material,original:material.color.clone(),part});
  }
  view.updateStationDamage();scene.updateMatrixWorld(true);
  for(const part of station.parts){
   if(part.id.endsWith('fascia'))continue;
   const [b,s]=part.bounds,axis=part.id.includes('side-')?2:0,span=axis===2?0:2,sign=part.id.endsWith('side-0')?-1:1;
   for(const u of [.06,.2,.4,.6,.8,.94])for(const v of [.15,.40,.65,.87]){
    const p=new THREE.Vector3(...b);p.setComponent(axis,b[axis]+(sign>0?s[axis]:0)+sign*.35);p.setComponent(span,b[span]+s[span]*u);p.y=b[1]+s[1]*v;
    const dir=new THREE.Vector3();dir.setComponent(axis,-sign);ray.set(p,dir);ray.near=0;ray.far=s[axis]+.7;
    const native=ray.intersectObjects(meshes,false).some(hit=>mask.intact(hit.point));
    const lining=view.partMeshes.get(part.id).mesh;
    assert.ok(native||(lining.visible&&ray.intersectObject(lining,false).length>0),part.id+' missing physical wall at '+u+'/'+v);
   }
  }
  console.log('Actual workshop wall coverage:',root.userData.workshopCovered.join(',')||'none','; every intact side/rear wall verified');
  const rear=station.parts[0],rearView=view.partMeshes.get(rear.id);rear.hp=0;view.updateStationDamage();assert.ok(!rearView.mesh.visible&&root.visible);
  rear.hp=100;view.updateStationDamage();assert.equal(rearView.mesh.visible,!root.userData.workshopCovered.includes(rear.id));
  for(const z of [3.6,6,8.4])for(const y of [.5,1.65,3.0]){
   const start=fit.center[0]-fit.size[0]/2-2;
   ray.set(new THREE.Vector3(start,y,z),new THREE.Vector3(1,0,0));ray.near=0;ray.far=fit.size[0]-.1;
   assert.ok(!ray.intersectObjects(meshes,false).some(hit=>mask.intact(hit.point)),key+' obstructed vehicle bay '+y+'/'+z);
  }
 }else{
  for(const x of [-.9,0,.9]){
   ray.set(new THREE.Vector3(x,1.6,1.5),new THREE.Vector3(0,0,-1));ray.near=0;ray.far=5;
   assert.ok(!ray.intersectObjects(meshes,false).some(hit=>mask.intact(hit.point)),key+' obstructed entrance');
  }
 }
 console.log('Actual fitted service:',key,'source',fmt(root.userData.buildingFit.source),'target',fmt(fit.size),'scale',fmt(root.userData.buildingFit.scale));count++;
}
console.log('Real model geometry checked:',count,'/ 6 building sources. Missing files are reported by HTTP model-delivery CI.');
