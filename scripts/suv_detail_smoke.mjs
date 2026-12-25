// Bundle as for vehicle_crash_smoke.mjs, then pass the premium-vehicles directory.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {applyVehicleDamage,createImportedVehicle,normalizeVehicleTemplate,prepareVehicleBatches} from '../web/engine/free_traffic.js';

const dir=process.argv[2]||'web/assets/polyhaven/premium-vehicles';
const profile=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')).profiles['luxury-suv'];
const bytes=await readFile(join(dir,'luxury-suv-lod0-png.glb'));
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1});
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const glb=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
const template=normalizeVehicleTemplate(glb.scene,'luxury-suv',profile);
const row={kind:'taxi',id:'car-11',color:'#f9ba22',hp:100,condition:'normal',damage:[0,0,0,0]};
const labels=[];
globalThis.document={createElement:()=>({getContext:()=>({
 fillRect(){},fillText(text){labels.push(text);},arc(){},beginPath(){},fill(){}
})})};
assert.ok(!createImportedVehicle(template,row,1).exterior);
const a=createImportedVehicle(template,row),b=createImportedVehicle(template,{...row,id:'car-10'});
assert.ok(labels.includes('SL  TX 011')&&labels.includes('SL  TX 010')&&labels.includes('TAXI'));
labels.length=0;
const ordinary=createImportedVehicle(template,{...row,kind:'suv'});
assert.ok(ordinary.exterior&&!labels.includes('TAXI'));
assert.equal(a.exterior.children.length,3);
let triangles=0;
for(const [i,m] of a.exterior.children.entries()){
 const other=b.exterior.children[i];
 assert.equal(m.geometry,other.geometry);
 assert.notEqual(m.material,other.material);
 assert.ok(m.userData.noImpact&&a.root.userData.ownedMaterials.has(m.material));
 if(m.material.map)assert.ok(a.root.userData.ownedTextures.has(m.material.map));
 const attr=m.geometry.attributes;
 for(const v of Object.values(attr))assert.ok(v.array.every(Number.isFinite));
 const n=new Vector3();
 for(let j=0;j<attr.normal.count;j++)assert.ok(Math.abs(n.fromBufferAttribute(attr.normal,j).length()-1)<1e-5);
 m.geometry.computeBoundingBox();
 const {min,max}=m.geometry.boundingBox;
 assert.ok(Math.max(-min.x,max.x)<.9&&Math.max(-min.z,max.z)<2.141&&min.y>.3&&max.y<1.45);
 triangles+=attr.position.count/3;
}
assert.ok(triangles<1024);
await prepareVehicleBatches(a,row,()=>true,()=>Promise.resolve());
applyVehicleDamage(a,{...row,hp:79,damage:[20,0,0,0]});
assert.ok(a.exterior.visible);
for(let i=0;i<3;i++)assert.notEqual(a.exterior.children[i].geometry,b.exterior.children[i].geometry);
applyVehicleDamage(a,{...row,hp:14,damage:[89,0,0,0]});
assert.equal(a.exterior.visible,false);
applyVehicleDamage(a,row);
assert.equal(a.exterior.visible,true);
console.log('SUV detail LOD, ownership, markings, damage and repair verified:',triangles,'triangles');
