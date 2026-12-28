// Bundle from the repository root with esbuild and the standard Rapier ESM alias.
// Optional first argument is the assets/polyhaven directory of a native build.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {TrafficView,createImportedVehicle,fitServiceModel,measureFittedDriver,nearestVehicle,normalizeVehicleTemplate,prepareVehicleBatches,taxiPassengerSeat} from '../web/engine/free_traffic.js';
import {DEFAULT_CHARACTER,createCharacter,disposeCharacter} from '../web/engine/character.js';
import {FreeWorldView,cabinPose,showCabinDoor} from '../web/engine/free_world.js';
import {closeCabinDoor,releaseCabinDoor} from '../web/engine/cabin_doors.js';
import {createFireEngine} from '../web/engine/fire_engine.js';
import {createRepairTruck} from '../web/engine/repair_truck.js';

const services={'tow-service':[2.5,2.65,6.6],ambulance:[2.25,2.65,4.8]};
let checked=0;
function check(model,key,side,rear=false){
 const root=new THREE.Group(),row={id:key,assetModel:key,kind:key};
 const car={root,row,model,driver:new THREE.Group(),passenger:new THREE.Group()};
 root.add(model.root);root.rotation.y=.72;root.position.set(13,.1,-11);
 root.updateMatrixWorld(true);
 const originals=new Map();model.root.traverse(o=>{if(o.isMesh)originals.set(o,o.geometry);});
 const outside=new THREE.Vector3(side*1.95,0,rear ? .85 : 0).applyMatrix4(root.matrixWorld);
 const t={entering:true,passenger:rear||side===1,custodySide:rear?side:0,
  outside:{x:outside.x,y:outside.y,z:outside.z,yaw:0}};
 for(let i=0;i<30;i++){
  t.t=i/30;
  const pose=cabinPose(car,t,t.outside);
  assert.equal(pose.side,side);assert.ok(pose.point.toArray().every(Number.isFinite));
  showCabinDoor(car,t,pose);
  if(i===15){
   root.updateMatrixWorld(true);
   const {hinge,parts}=t.door;
   const box=new THREE.Box3().setFromObject(hinge,true);
   const inv=root.matrixWorld.clone().invert();
   const frame=new THREE.Box3(),point=new THREE.Vector3();
   hinge.traverse(o=>{
    if(!o.isMesh)return;
    const g=o.geometry,position=g.attributes.position;
    for(let i=0;i<(g.index?.count||position.count);i++){
     point.fromBufferAttribute(position,g.index?g.index.getX(i):i).applyMatrix4(o.matrixWorld);
     frame.expandByPoint(point.applyMatrix4(inv));
    }
   });
   assert.ok(!box.isEmpty()&&side*(side<0?frame.min.x:frame.max.x)>1.30,key+' leaf swings outward');
   if(parts){
    assert.ok(parts.some(p=>p.mesh.geometry===p.rest&&p.rest.index.count>0),'the closed shell was actually cut');
    for(const p of parts){
     assert.ok(p.panel.index.count>0);
     assert.ok(p.panel.attributes.position.array.every(Number.isFinite));
    }
   }
   if(rear)assert.ok(frame.min.z>.13,'rear door only');
  }
  closeCabinDoor(t);
  for(const [mesh,geometry] of originals)assert.equal(mesh.geometry,geometry);
 }
 t.t=1;
 const final=cabinPose(car,t,t.outside),seat=model.driver||model.driverSeat;
 const target=t.passenger?taxiPassengerSeat(seat,t.custodySide):seat;
 assert.ok(final.point.distanceTo(new THREE.Vector3(...target.position).applyMatrix4(root.matrixWorld))<.001);
 if(rear)assert.ok(target.eye[2]-seat.eye[2]>.6,'rear camera');
 releaseCabinDoor(t);
 assert.equal(t.door,null);checked++;
}

for(const side of [-1,1]){
 check(createRepairTruck(),'road-truck',side);
 check(createFireEngine(),'fire-engine',side);
}
if(process.argv[2]){
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 globalThis.Image=class{set src(value){this.height=1;queueMicrotask(()=>this.onload?.());}};
 const path=process.argv[2],profiles=JSON.parse(readFileSync(join(path,'premium-vehicles/manifest.json'))).profiles;
 const load=async file=>{
  const data=readFileSync(join(path,file));
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'')).scene;
 };
 for(const [key,size] of Object.entries(services)){
  const name=key==='tow-service'?'tow-truck':key;
  const model=fitServiceModel(await load('service-models/'+name+'-png.glb'),name,size,[0,0,0]);
  const root=new THREE.Group();root.add(model);
  check({root,driverSeat:measureFittedDriver(model,name)},key,-1);
 }
 for(const [key,profile] of Object.entries(profiles))for(const lod of [0,1]){
  const raw=await load('premium-vehicles/'+key+'-lod'+lod+'-png.glb');
  const template=normalizeVehicleTemplate(raw,key,profile);
  const row={assetModel:key,color:'#ffffff',police:key==='luxury-suv',kind:'suv',hp:100};
  const model=createImportedVehicle(template,row,lod);
  await prepareVehicleBatches(model,row,()=>true,async()=>{});
  for(const side of [-1,1]){
   check(model,key,side);
   if(row.police)check(model,key,side,true);
  }
 }
}
const car={id:'police-patrol-1',passengerSlot:null,position:[0,0,0],hp:100};
const boarded={...car,passengerSlot:14,custodySide:-1};
const peers=new Map([[14,{target:{position:[-1.6,0,.8],yaw:0}}]]);
const context={peers};
FreeWorldView.prototype.syncCabins.call(context,new Map([[car.id,car]]),[boarded],1,{x:1,z:0},120);
assert.equal(context.remoteCabins.get(14).custodySide,-1);
assert.ok(!peers.has(14));
// Both station officers use the existing walking actors and opposite front
// doors. The two cuts may share a single body mesh, as on a merged SUV.
{
 const parked={...car,id:'police-station-1',kind:'suv',assetModel:'luxury-suv',police:true,
  npc:false,driverSlot:null,yaw:0,speed:0};
 const waiting={...parked,stationDuty:true};
 const assigned={...waiting,npc:true,patrolDriverSlot:-741,passengerSlot:-731};
 const occupants=[[assigned.patrolDriverSlot,-1],[assigned.passengerSlot,1]];
 const origin={x:1.55,y:0,z:0};
 assert.equal(nearestVehicle([parked],origin),parked);
 assert.equal(nearestVehicle([waiting],origin),null);
 const view=Object.create(FreeWorldView.prototype),scene=new THREE.Scene();
 const root=new THREE.Group(),model={root:new THREE.Group(),driver:{position:[-.46,.22,.11],scale:.84}};
 const skin=new THREE.BoxGeometry(1.82,1.4,4.6,4,4,12).translate(0,.8,0);
 const body=new THREE.Mesh(skin,new THREE.MeshBasicMaterial());
 model.root.add(body);root.add(model.root);scene.add(root);
 const suv={row:assigned,root,model,driver:new THREE.Group(),passenger:new THREE.Group()};
 view.traffic={cars:new Map([[parked.id,suv]])};
 const actors=()=>{
  const peers=new Map();
  for(const [slot,side] of occupants){
   const avatar={...DEFAULT_CHARACTER,model:side<0?9:14};
   const g=createCharacter(avatar,{lowDetail:true,legacyOnly:true,villageNpc:true});
   scene.add(g);
   peers.set(slot,{g,target:{slot,position:[side*1.72,0,0],yaw:0,avatar,staffRole:'police'}});
  }
  return peers;
 };
 view.peers=actors();
 const apply=(a,b,t)=>view.syncCabins(new Map([[a.id,a]]),[b],1,origin,t);
 apply(parked,waiting,1);
 assert.ok(!view.remoteCabins?.size);
 for(const entering of [true,false]){
  const time=entering?100:1600;
  suv.row=entering?assigned:waiting;
  apply(entering?waiting:assigned,suv.row,time);
  assert.equal(view.peers.size,0);
  if(!entering)view.peers=actors();
  assert.equal(view.remoteCabins.size,2);
  view.remoteTransfers(time+350,.016,null);
  for(const [slot,side] of occupants){
   const transfer=view.remoteCabins.get(slot);
   assert.equal(transfer.entering,entering);
   assert.equal(transfer.door.side,side);
   assert.ok(transfer.door.hinge.rotation.y*side>1);
   assert.ok(transfer.door.parts.length);
  }
  if(entering)assert.ok(!suv.driver.visible&&!suv.passenger.visible);
  view.closeCabins();
  assert.equal(body.geometry,skin);
  view.remoteTransfers(time+1100,.016,null);
  assert.equal(view.remoteCabins.size,0);
  assert.equal(view.peers.size,entering?0:2);
 }
 for(const {g} of view.peers.values())disposeCharacter(g);
 body.material.dispose();skin.dispose();
}
// A busy browser fits seats over multiple frames. An officer must not
// restart the same fit on every frame or remain in a culled car on exit.
{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true});
 const avatar={...DEFAULT_CHARACTER,model:9};
 const patrol={...car,kind:'suv',assetModel:'luxury-suv',police:true,patrol:true,
  color:'#223344',yaw:0,speed:0,avatar,npc:true,driverSlot:null};
 const partner={...patrol,passengerSlot:-711,passengerAvatar:avatar};
 const transport={...patrol,...boarded,passengerAvatar:{...DEFAULT_CHARACTER,model:7},escortAvatar:avatar};
 traffic.sync([transport]);
 const a=traffic.cars.get(patrol.id);
 a.model.driver={position:[-.46,.22,.11],scale:.84,cabinRoof:1.55};
 a.model.coarse=false;traffic.driverLoadAt=Infinity;
 const clock=globalThis.performance,browser=globalThis.window;
 let now=1000,elapsed=0;
 const frame=(x=0)=>traffic.step(.016,{x,z:1},null,false,0,now+=17);
 try{
  globalThis.window={};globalThis.performance={now:()=>++elapsed};
  for(let i=0;i<80;i++)frame();
  const {driver,escort,passenger}=a;
  assert.ok(driver.visible&&escort.visible&&passenger.visible,'all three seats fitted');
  assert.ok(driver.position.x<0&&escort.position.x>0&&passenger.position.z-escort.position.z>.65);
  assert.equal(traffic.takeDriver(car.id,avatar),null,'partner cannot take the active driver');
  traffic.sync([transport]);frame();
  assert.equal(a.escort,escort);
  frame(400);assert.equal(a.root.parent,null);
  traffic.sync([patrol]);
  assert.equal(a.escort,null);assert.equal(a.passenger,null);
  for(const g of [escort,passenger])assert.ok(!g.parent&&g.userData.disposed);
  traffic.sync([partner]);
  for(let i=0;i<50;i++)frame();
  assert.ok(a.passenger.visible&&a.passenger.position.x>0&&!a.escort);
  assert.equal(a.driver,driver);
  traffic.sync([{...patrol,npc:false,avatar:null}]);
  assert.ok(!driver.visible&&!a.passenger);
  assert.equal(traffic.takeDriver(car.id,avatar),driver,'actual driver exit');
  disposeCharacter(driver);
 }finally{
  globalThis.performance=clock;
  if(browser===undefined)delete globalThis.window;else globalThis.window=browser;
  traffic.clear();
 }
 assert.equal(scene.children.length,0);
}
// Interrupting a cold first entry must not reattach geometry after exit.
{
 const previous=globalThis.Worker;
 let instance,terminated=false;
 try{
  globalThis.Worker=class{
   constructor(){instance=this;}
   postMessage(data){assert.equal(data.type,'cabin');assert.ok(data.items.length);}
   terminate(){terminated=true;}
  };
  const model=createRepairTruck(),car={row:{kind:'road-truck'},model},transfer={};
  const count=model.root.children.length;
  showCabinDoor(car,transfer,{reach:.15,side:-1});
  assert.equal(transfer.door.worker,instance);
  releaseCabinDoor(transfer);
  instance.onmessage({data:{type:'cabin',doors:[{}]}});
  assert.ok(terminated&&!transfer.door);
  assert.equal(model.root.children.length,count);
 }finally{if(previous===undefined)delete globalThis.Worker;else globalThis.Worker=previous;}
}
console.info(checked,'animated doors checked, including original geometry restoration and interrupted worker');
