// Bundle with esbuild in the same Node environment as the vehicle profile builder.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {Vector3} from 'three';
import {showCabinDoor,releaseCabinDoor} from '../web/engine/cabin_doors.js';
import {measureVehicleProfile,normalizeVehicleTemplate,measureVehicleCollision,measureVehicleWheelPoints,measureVehicleWheelBounds,createImportedVehicle,prepareVehicleBatches,poseCockpitSteering} from '../web/engine/free_traffic.js';
globalThis.self=globalThis;
// Probe support in Node only. Actual textures are decoded by the Chromium renderer.
globalThis.Image=class {set src(value){this.height=1;queueMicrotask(()=>this.onload());}};
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
const dir='optional-vehicles/fleet',pins=JSON.parse(readFileSync(dir+'/manifest.json'));
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),shapes={};
for(const [key,pin] of Object.entries(pins)){
 let profile;
 for(const lod of [0,1]){
  const raw=readFileSync(dir+'/'+pin.id+'-lod'+lod+'.glb');
  assert.equal(createHash('sha256').update(raw).digest('hex'),pin.sha256[lod]);
  const {scene}=await loader.parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
  if(!lod)profile=measureVehicleProfile(scene);
  const fit=normalizeVehicleTemplate(scene,key,profile);
  const driver=fit.userData.driver,collision=measureVehicleCollision(fit);
  const wheelPoints=measureVehicleWheelPoints(fit),wheelBounds=measureVehicleWheelBounds(fit);
  const row={id:'test',assetModel:key,kind:key==='luxury-suv'?'taxi':'sedan',color:'#aabbcc'};
  const model=createImportedVehicle(fit,row,lod);
  console.log(pin.id,lod,collision.size,driver.scale,driver.eye[1],driver.cabinRoof,model.nativeLights.head.size,model.nativeLights.rear.size);
  assert.equal(model.fleet,pin.id);
  assert.ok(wheelPoints&&wheelBounds&&model.wheels.length===4);
  assert.ok(driver.scale>=.42&&driver.scale<=1&&driver.hip[0]<0&&driver.eye[1]<driver.cabinRoof);
  assert.ok(driver.footwell.floor<driver.hip[1]&&driver.footwell.floor>0);
  assert.ok(Math.abs(collision.base)<.03);
  await prepareVehicleBatches(model,row,()=>true,async()=>{});
  for(const side of [-1,1])for(const rear of pin.id==='alpina'?[false,true]:[false]){
   const transfer={custodySide:rear?side:0};
   showCabinDoor({model,row},transfer,{side,reach:1});
   const {parts,hinge}=transfer.door;
   assert.ok(parts.some(p=>p.mesh.material.name==='paint_body'&&p.rest.index.count>0));
   assert.ok(parts.some(p=>p.mesh.material.name==='glass'),pin.id+' carries its side window');
   hinge.updateWorldMatrix(true,true);
   let outer=0;
   const point=new Vector3();
   for(const panel of hinge.children){
    const {index,attributes}=panel.geometry;
    for(let i=0;i<index.count;i++){
     point.fromBufferAttribute(attributes.position,index.getX(i)).applyMatrix4(panel.matrixWorld);
     outer=Math.max(outer,side*point.x);
     if(rear)assert.ok(point.z>.13,'prisoner door stays behind front seats');
    }
   }
   assert.ok(outer>1.3,pin.id+' door swings out');
   releaseCabinDoor(transfer);
   assert.ok(parts.every(p=>p.mesh.geometry===p.source));
  }
  if(!lod){
   assert.ok(model.cockpit&&model.steering);
   poseCockpitSteering(model.cockpit,.3);
   poseCockpitSteering(model.cockpit,0);
   shapes[key]={...collision,wheelPoints,wheelBounds,driver};
  }else assert.ok(collision.size.every((v,i)=>Math.abs(v-shapes[key].size[i])<.045));
 }
}
assert.equal(Object.keys(shapes).length,6);
if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(shapes));
