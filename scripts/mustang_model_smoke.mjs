import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {createCharacter,DEFAULT_CHARACTER,disposeCharacter} from '../web/engine/character.js';
import {applyVehicleDriverPose,taxiPassengerSeat,measureVehicleProfile,normalizeVehicleTemplate,measureVehicleCollision,measureVehicleWheelPoints,measureVehicleWheelBounds,createImportedVehicle,prepareVehicleBatches,poseCockpitSteering,setWheelBurstVisual,disposeWheelBurstVisual,applyVehicleDamage} from '../web/engine/free_traffic.js';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const {convertGLB,readGLB}=await import(pathToFileURL(resolve('scripts/convert_door.mjs')).href);
import {showCabinDoor,releaseCabinDoor} from '../web/engine/cabin_doors.js';
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
const dir=process.argv[2]||'optional-vehicles/mustang';
async function load(lod){
 const raw=readFileSync(dir+'/mustang-fastback-lod'+lod+'.glb');
 const {raw:data,converted}=await convertGLB(raw,()=>{throw Error('Mustang should not need a Basis decoder');});
 assert.equal(converted,0);
 const {doc}=readGLB(data);
 assert.ok(doc.asset.extras.license.includes('CC-BY-NC-SA-4.0'));
 assert.equal(doc.asset.extras.lod,lod);
 return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'')).scene;
}
const high=await load(0),profile=measureVehicleProfile(high);
let primary;
for(const [lod,raw] of [[0,high],[1,await load(1)]]){
 const fit=normalizeVehicleTemplate(raw,'mustang-fastback',profile),collision=measureVehicleCollision(fit);
 const bounds=new THREE.Box3().setFromObject(fit),wheelPoints=measureVehicleWheelPoints(fit),wheelBounds=measureVehicleWheelBounds(fit),driver=fit.userData.driver;
 assert.ok(Math.abs(bounds.min.y)<.03&&collision.size[2]>4.5&&collision.size[2]<5);
 assert.ok(wheelPoints&&wheelBounds);
 assert.equal(driver.source,'seat:driver_seat');
 assert.ok(driver.eye[1]<driver.roof&&driver.position[0]<0);
 // The lightweight NPC is visible while the skinned driver streams in.
 for(const height of [0,1,2]){
  const npc=createCharacter({...DEFAULT_CHARACTER,height},{legacyOnly:true,lowDetail:true,villageNpc:true});
  for(const seat of [driver,taxiPassengerSeat(driver)]){
   assert.ok(applyVehicleDriverPose(npc,seat));
   const box=new THREE.Box3().setFromObject(npc,true);
   assert.ok(box.min.y>.30&&box.min.y<.36,'NPC soles outside Mustang footwell: '+box.min.y);
   assert.ok(box.max.y<driver.cabinRoof,'NPC head clips roof');
  }
  disposeCharacter(npc);
 }
 if(!lod)primary={...collision,wheelPoints,wheelBounds,driver};
 else{
  assert.ok(collision.size.every((v,i)=>Math.abs(v-primary.size[i])<.045));
  for(let i=0;i<32;i++){
   const x=Math.cos(i*Math.PI/16),z=Math.sin(i*Math.PI/16);
   const support=p=>Math.max(...p.hull.map(q=>q[0]*x+q[1]*z));
   assert.ok(Math.abs(support(collision)-support(primary))<.055);
  }
 }
 const row={id:'car-13',assetModel:'mustang-fastback',kind:'sedan',color:'#25272c'};
 const model=createImportedVehicle(fit,row,lod);
 await prepareVehicleBatches(model,row,()=>true,async()=>{});
 assert.ok(model.premium&&model.steering&&model.cockpit);
 assert.equal(model.wheels.length,4);
 assert.ok(model.nativeLights.head.size&&model.nativeLights.rear.size);
 const rig=model.cockpit,base=rig.node.quaternion.clone();
 poseCockpitSteering(rig,.30);assert.ok(base.angleTo(rig.node.quaternion)>1);
 poseCockpitSteering(rig,0);assert.ok(rig.node.quaternion.equals(base));
 for(const wheel of model.wheels){
  const originals=[];wheel.node.traverse(o=>{if(o.isMesh)originals.push([o,o.geometry]);});
  setWheelBurstVisual(wheel,true);assert.ok(wheel.burstParts?.some(p=>p.removed>0));
  setWheelBurstVisual(wheel,false);assert.ok(originals.every(([o,g])=>o.geometry===g));
  disposeWheelBurstVisual(wheel);
 }
 for(const side of [-1,1]){
  const original=new Map();model.root.traverse(o=>{if(o.isMesh)original.set(o,o.geometry);});
  const transfer={};
  showCabinDoor({row,model},transfer,{side,reach:1});
  assert.ok(transfer.door?.parts?.length,'original door must actually open');
  const box=new THREE.Box3().setFromObject(transfer.door.hinge,true);
  assert.ok(side*(side<0?box.min.x:box.max.x)>1.30,'door swings out');
  releaseCabinDoor(transfer);
  assert.ok([...original].every(([o,g])=>o.geometry===g),'original door restores');
 }
 applyVehicleDamage(model,{hp:38,damage:[100,0,0,0]});
 assert.ok(model.damageParts?.length);
 assert.ok(model.damageParts.some(p=>p.o.geometry.attributes.position.array.some((v,i)=>Math.abs(v-p.base[i])>.005)),'body actually deforms');
 applyVehicleDamage(model,{hp:100,damage:[0,0,0,0]});
 for(const p of model.damageParts)assert.deepEqual(p.o.geometry.attributes.position.array,p.base);
 console.log('Mustang LOD',lod,'driver, NPC footwell, collision outline, actual door geometry, steering, wheel damage, body repair and lights verified',collision.size);
}
if(process.argv[3])writeFileSync(process.argv[3],JSON.stringify(primary));
