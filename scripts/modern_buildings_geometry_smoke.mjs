/*
 * Real model compatibility check. Run from the prepared native build
 * directory with the licensed optional-city-models directory as argument.
 * No downloads or image decoding; verify actual original geometry.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {prepareModernVillageKit,modernVillageSource,visibleModelBounds,measureBuildingEnvelope,fitOriginalBuilding,
 nativeEntranceProfile,nativeInteriorProfile,nativeWindowProfile,nativeRoomProfile,nativeInteriorObstacles,
 nativeCheckoutProfile,mountNativeDoors,poseNativeDoors} from './model_fit.js';
import {fitHouseEntrance} from './house_finish.js';

const folder=process.argv[2]||path.join(path.dirname(new URL(import.meta.url).pathname),'optional-city-models');
const manifest=JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'),'utf8')).models;
const loader=new GLTFLoader();
const triangles=root=>{let count=0;root.traverse(o=>{if(o.isMesh)count+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;});return count;};
async function read(key){
 const data=fs.readFileSync(path.join(folder,key+'.glb'));
 assert.ok(data.length<=12*1024*1024);
 assert.equal(createHash('sha256').update(data).digest('hex'),manifest[key].sha256);
 assert.equal(data.toString('ascii',0,4),'glTF');assert.equal(data.readUInt32LE(4),2);
 assert.equal(data.readUInt32LE(8),data.length);assert.equal(data.toString('ascii',16,20),'JSON');
 const n=data.readUInt32LE(12),doc=JSON.parse(data.subarray(20,20+n));
 // Exact same geometry-only mode as the native profile generator.
 doc.materials=(doc.materials||[]).map(m=>({name:m.name,alphaMode:m.alphaMode,doubleSided:m.doubleSided,
  pbrMetallicRoughness:{baseColorFactor:m.pbrMetallicRoughness?.baseColorFactor||[1,1,1,1]}}));
 delete doc.textures;delete doc.images;delete doc.samplers;
 const geometryExtensions=new Set(['EXT_meshopt_compression','KHR_mesh_quantization','EXT_mesh_gpu_instancing']);
 for(const k of ['extensionsUsed','extensionsRequired'])if(doc[k])doc[k]=doc[k].filter(x=>geometryExtensions.has(x));
 const bytes=Buffer.from(JSON.stringify(doc)),j=Buffer.concat([bytes,Buffer.alloc((4-bytes.length%4)%4,32)]),h=Buffer.alloc(20),bin=data.subarray(20+n);
 h.write('glTF');h.writeUInt32LE(2,4);h.writeUInt32LE(20+j.length+bin.length,8);h.writeUInt32LE(j.length,12);h.write('JSON',16);
 const all=Buffer.concat([h,j,bin]);
 return (await loader.parseAsync(all.buffer.slice(all.byteOffset,all.byteOffset+all.byteLength),'')).scene;
}

for(const key of ['house-a','house-b','shop-a']){
 const root=await read(key),record=manifest[key],id=modernVillageSource(record),shop=key==='shop-a';
 assert.ok(id,'Original source metadata missing '+key);
 const count=triangles(root);
 const packedHouse=!shop&&root.getObjectByName('HouseEntry_Pull')&&root.getObjectByName('S1_FloorWood');
 const packedShop=shop&&root.getObjectByName('CVS_Floor')&&root.getObjectByName('CVS_LeafL');
 const leaf=root.getObjectByName('HouseEntry_Door'),pull=root.getObjectByName('HouseEntry_Pull');
 if(packedHouse)assert.equal(pull.parent,leaf);
 prepareModernVillageKit(root,record);
 const preparedCount=triangles(root);
 if(packedHouse){
  assert.equal(preparedCount,count,'Original house triangles must be preserved');
  assert.equal(pull.parent,leaf,'Original handle hierarchy retained');
  assert.ok(root.getObjectByName('S1_Doma')&&root.getObjectByName('S1_DomaBaseboard'));
 }
 if(packedShop){
  assert.ok(root.getObjectByName('Front_Door_Left').getObjectByName('CVS_LeafLGlass'));
  assert.ok(root.getObjectByName('Front_Door_Right').getObjectByName('CVS_LeafRGlass'));
  assert.ok(root.getObjectByName('CVS_WalkInCooler').getObjectByName('CVS_CoolerLoadDoor'));
  let invalid=false;root.traverse(o=>{if(/^(?:CVT|CVE|CTE)_/.test(o.name))invalid=true;});
  assert.equal(invalid,false);
 }
 prepareModernVillageKit(root,record);assert.equal(triangles(root),preparedCount,'Preparation must be idempotent');
 const native=new THREE.Group();native.add(root);native.userData.modernVillageKit=id;
 const measured=measureBuildingEnvelope(native),d=measured.box.getSize(new THREE.Vector3()),height=measured.outer.max.y-measured.floor;
 const max=shop?[26.5,6,22]:[14,12,12],scale=Math.min(1,max[0]/d.x,max[1]*.975/height,max[2]/d.z),floor=.12;
 const sample=fitOriginalBuilding(native.clone(true),scale,[0,0,0],floor,measured);
 const entrance=nativeEntranceProfile(sample,d.x*scale,d.z*scale,floor,shop?'shop':'house');
 assert.ok(entrance.usable&&entrance.enabled&&entrance.width>=.58,key+' no passable entrance');
 const obstacles=nativeInteriorObstacles(sample,id),walk=nativeInteriorProfile(sample,id,floor);
 if(shop){
  assert.equal(obstacles.length,2);
  assert.ok(nativeCheckoutProfile(sample,517,record.sha256,floor).size[0]>.05);
 }else{
  assert.equal(obstacles.filter(o=>o.node.endsWith('_Leaf')).length,8);
  assert.ok(walk.steps.length>=8);
  const windows=nativeWindowProfile(sample,id),rooms=nativeRoomProfile(sample,id,walk);
  assert.equal(windows.length,key==='house-a'?20:14);
  assert.ok(rooms.length>=4);
  console.log(key,preparedCount,'triangles;',walk.steps.length,'stair treads;',windows.length,'panes;',rooms.length,'rooms');
 }
 // Test the same two rotated street orientations and physical ray probes
 // as the full building model smoke, including the actual fitted sill.
 for(const side of [-1,1]){
  const fitted=fitOriginalBuilding(native.clone(true),scale,[0,0,0],floor,measured);
  if(walk)fitHouseEntrance(fitted,floor);
  const placed=new THREE.Group();placed.add(fitted);fitted.rotation.y=side*Math.PI/2;
  placed.updateWorldMatrix(true,true);
  const doors=mountNativeDoors(placed,{axis:'x',side,kind:shop?'shop':'house',motion:entrance.motion});
  assert.equal(doors.length,shop?2:1,key+' exterior door count');
  const meshes=[];placed.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
  const ray=new THREE.Raycaster(),frontX=side*(d.z*scale/2+.4),actualX=side*entrance.z,doorZ=-side*entrance.x;
  const materials=new Map();
  for(const mesh of meshes)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])if(m&&!materials.has(m)){materials.set(m,m.side);m.side=THREE.DoubleSide;}
  const trace=(dz,y)=>{
   ray.set(new THREE.Vector3(frontX,floor+y,doorZ+dz),new THREE.Vector3(-side,0,0));
   ray.near=0;ray.far=Math.abs(frontX-actualX)+.78;
   return ray.intersectObjects(meshes,false).some(h=>h.face);
  };
  assert.ok(trace(0,.8),key+' closed entrance');
  poseNativeDoors(doors,true);placed.updateWorldMatrix(true,true);
  if(walk)for(const dz of [-.24,0,.24])for(let i=-65;i<=15;i++){
   const offset=i*.02;
   ray.set(new THREE.Vector3(actualX+side*offset,floor+.16,doorZ+dz),new THREE.Vector3(0,-1,0));
   ray.near=0;ray.far=.24;
   const hit=ray.intersectObjects(meshes,false)[0];
   assert.ok(hit&&hit.point.y<=floor+.01&&hit.point.y>=(offset<-.10?floor-.01:.05),
    key+' unwalkable entry surface '+side+'/'+dz+'/'+offset+' height '+hit?.point.y);
  }
  for(const dz of [-.25,0,.25])for(const y of [.22,.80,1.52])assert.ok(!trace(dz,y),key+' obstructed opened entrance');
  poseNativeDoors(doors,false);placed.updateWorldMatrix(true,true);assert.ok(trace(0,.8));
  for(const [m,v] of materials)m.side=v;
 }
 console.log(key,'original entrance and collision probes verified in both street orientations');
}
