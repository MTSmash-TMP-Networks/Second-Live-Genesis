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
import {VillageDamageMask} from './village_damage.js';
import {fitServiceModel,ServiceModelDamage,servicePartReplaced} from './free_traffic.js';
import {measureBuildingEnvelope,visibleModelBounds,fitOriginalBuilding,nativeEntranceProfile,mountNativeDoors,poseNativeDoors} from './model_fit.js';
import {createHash} from 'node:crypto';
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
const profiles={format:'second-live-native-buildings-v1',village:{},service:{}};
const hash=(folder,key)=>createHash('sha256').update(fs.readFileSync(path.join(bank,folder,key+'-png.glb'))).digest('hex');
const geometryList=root=>{const out=[];root.traverse(o=>{if(o.isMesh)out.push(o.geometry.uuid);});return out.sort();};
const visibleCount=root=>{let n=0;root.traverseVisible(o=>{if(o.isMesh)n++;});return n;};
let count=0;
for(const [key,base] of Object.entries(layout.village)){
 const raw=await model('world-models',key);if(!raw)continue;
 const source=geometryList(raw),sourceVisible=visibleCount(raw);
 const native=orientCityModel(raw),measured=measureBuildingEnvelope(native),d=measured.box.getSize(new THREE.Vector3()),height=measured.outer.max.y-measured.floor;
 // Real proportions. Existing street frontage and plot spacing are fixed;
 // the actual depth/width follow the selected GLB rather than a 10m cube.
 const shop=key.startsWith('shop'),max=shop?[26.5,6,22]:[10.5,12,12];
 const scale=Math.min(1,max[0]/d.x,max[1]*.975/height,max[2]/d.z),h=height*scale/.975;
 const s=[d.z*scale,h,d.x*scale],floor=h*.025;
 const sample=fitOriginalBuilding(native.clone(true),scale,[0,0,0],floor,measured);
 const entrance=nativeEntranceProfile(sample,s[2],s[0],floor);
 const fit={...base,nativeOnly:true,nativeScale:scale,nativeHash:hash('world-models',key),size:s,entrance};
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
  const entry={row,key,fallback:view.fallbackBuilding(row),mask:new VillageDamageMask(row)};
  entry.release=entry.mask.attach(entry.fallback);
  view.installModel(entry);scene.updateMatrixWorld(true);
  assert.ok(entry.imported&&entry.nativeRoot&&!entry.fittedRoot&&!entry.doorPivot,key+' procedural geometry');
  assert.deepEqual(geometryList(entry.imported),source,key+' extra or missing geometry');
  assert.equal(visibleCount(entry.imported),sourceVisible,key+' hidden native geometry');
  assert.deepEqual(entry.imported.userData.buildingFit.scale,[scale,scale,scale]);
  assert.equal(entry.mask.nativeUniforms.villageHasDoor.value,0);
  assert.equal(entry.mask.nativeUniforms.villageInteriorClear.value,0);
  assert.equal(entry.mask.nativeUniforms.villageFacadeClear.value,0);
  console.log('Original city model:',key,side,'source',fmt([d.x,height,d.z]),'target',fmt(s),'uniform scale',scale.toFixed(3),'native entrance',entrance.usable,entrance.enabled);
  entry.release();entry.mask.dispose();entry.imported.removeFromParent();
 }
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
  const scale=key==='fuel'?Math.min(base.size[0]/w,(base.size[1]-base.floor)/h,base.size[2]/d):(base.size[1]-base.floor)/h;
  spec.nativeScale=scale;spec.size=[w*scale,h*scale+base.floor,d*scale];
  if(key==='workshop')spec.center=[2.7+spec.size[0]/2,0,1.55+spec.size[2]/2];
 }else throw Error('Missing native fit for '+key);
 // Reload before fitting; do not apply the original orientation twice.
 const original=await model('service-models',key),ids=geometryList(original),visible=visibleCount(original);
 const root=fitServiceModel(original,key,spec.size,spec.center,spec.floor,spec.nativeScale??null);
 assert.deepEqual(geometryList(root),ids,key+' native source changed');
 assert.equal(visibleCount(root),visible,key+' source hidden');
 if(Number.isFinite(spec.nativeScale))assert.deepEqual(root.userData.buildingFit.scale,[spec.nativeScale,spec.nativeScale,spec.nativeScale]);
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
 assert.deepEqual(geometryList(root),ids,key+' additional door geometry');
 const mask=new ServiceModelDamage(root,key,[]);mask.update([]);
 assert.equal(mask.zones.length,0,key+' permanent model clipping');
 for(const id of ['fuel:shop-back','fuel:shop-side-0','fuel:shop-floor','fuel:shop-fascia'])assert.ok(servicePartReplaced('workshop',{id},root));
 profiles.service[key]=spec;
 console.log('Original service model:',key,'native meshes',visible,'scale',root.userData.buildingFit?.scale||'existing fuel fit','original door leaves',doors.length);
 count++;
}
fs.writeFileSync(path.join(bank,'native-buildings.json'),JSON.stringify(profiles,null,2)+'\n');
console.log('Original model geometry checked:',count,'/ 7 building sources. Missing files are reported by HTTP model-delivery CI.');
