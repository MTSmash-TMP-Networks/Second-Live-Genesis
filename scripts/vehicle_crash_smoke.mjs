// From repository root with the renderer dependencies installed:
// ./node_modules/.bin/esbuild scripts/vehicle_crash_smoke.mjs --bundle --platform=node --format=esm --alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js --outfile=/tmp/vehicle_crash.bundle.mjs
// node /tmp/vehicle_crash.bundle.mjs [/path/to/premium-vehicles]
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {TrafficView,vehicleDent,VehicleFireEffects} from '../web/engine/free_traffic.js';
import {applyVehicleDamageProgressive} from '../web/engine/vehicle_damage_progressive.js';
import {contactKernel,poseBlastWreck,VehicleDebris} from '../web/engine/vehicle_crash.js';
import {ShotEffects} from '../web/engine/shotfx.js';

const hit={x:.79,z:-1,power:.91,seq:1,coolant:.9,oil:.3};
const damage=[100,0,0,0];
for(const side of [-1,1]){
 const k=contactKernel({...hit,x:hit.x*side});
 const inside=vehicleDent(.8*side,.69,-2.3,damage,k),outside=vehicleDent(-.8*side,.69,-2.3,damage,k);
 assert.ok(inside[2]-outside[2]>.5);
 assert.deepEqual(vehicleDent(0,.69,2.1,damage,k),[0,.69,2.1]);
}
const car=new THREE.Group(),paint=new THREE.MeshStandardMaterial({roughness:.25});paint.name='Paint';
const body=new THREE.Mesh(new THREE.BoxGeometry(1.95,1.5,4.8,24,16,30),paint);
body.name='Body';body.position.y=.75;car.add(body);
const bumper=new THREE.Mesh(new THREE.BoxGeometry(1.75,.22,.21),paint);
bumper.name='Front_Bumper';bumper.position.set(0,.41,-2.27);car.add(bumper);
const glass=new THREE.Mesh(new THREE.BoxGeometry(1.51,.45,.08),paint);
glass.name='Front_Windshield';glass.position.set(0,1.16,-.94);car.add(glass);
car.userData.ownedMaterials=[paint];
const root=new THREE.Group(),scene=new THREE.Scene();scene.add(root);root.add(car);
const original=body.geometry,base=original.attributes.position.array.slice(),model={root:car};
const row={id:'crashtest',condition:'heavy-smoke',hp:24,damage,crash:hit};
let loops=0;
do{
 applyVehicleDamageProgressive(model,row,vehicleDent,.03);
 loops++;
}while(!model.damageKey&&loops<3000);
assert.ok(loops>1&&loops<3000,'Progressive job completed over multiple ticks');
assert.equal(bumper.visible,false);assert.equal(glass.visible,false);
assert.deepEqual(original.attributes.position.array,base,'No mutation of shared asset geometry');
assert.notDeepEqual(body.geometry.attributes.position.array,base);
const revision=body.geometry.attributes.position.version;
applyVehicleDamageProgressive(model,{...row,hp:23},vehicleDent,Infinity);
assert.equal(body.geometry.attributes.position.version,revision,'Engine wear must not restart geometry work');
const debris=new VehicleDebris(scene),actor={root,model,row,lastImpactAt:100,hitAt:100};
debris.observe(actor,2,130,false);debris.step(140,{x:0,z:0});
assert.equal(debris.panels.length,1);assert.equal(debris.panels[0].mesh.geometry,bumper.geometry);
assert.ok(debris.mesh.count>0);
const first=debris.mesh.count;
debris.observe(actor,2,155,false);debris.step(170,{x:0,z:0});
assert.equal(debris.mesh.count,first,'Crash sequence only fires once');
for(let i=0;i<60;i++)debris.emit(actor,true,false,184);
debris.step(200,{x:0,z:0});assert.equal(debris.mesh.count,72);
debris.step(7800,{x:0,z:0});assert.equal(debris.mesh.visible,false);assert.equal(debris.panels.length,0);
debris.terrain={half:16,step:32,heights:[-160,160,-160,160]};
debris.emit(actor,true,false,8000);debris.step(12200,{x:0,z:0});
assert.equal(debris.mesh.count,26);
for(let i=0;i<debris.mesh.count;i++){
 const m=new THREE.Matrix4();debris.mesh.getMatrixAt(i,m);
 const p=new THREE.Vector3().setFromMatrixPosition(m);
 assert.ok(Math.abs(p.y-.042-p.x*.1)<.001,'Fragments settle on local sloped terrain');
}
debris.dispose();
const blast={...row,condition:'exploded',hp:0,explosionSeq:1,explosionAge:0};
poseBlastWreck(model,blast,.58,1.95,1.5);
assert.ok(car.position.y>1.5);assert.ok(Math.abs(car.rotation.z)>1.4);
assert.deepEqual(root.position.toArray(),[0,0,0]);
poseBlastWreck(model,blast,5,1.95,1.5);
assert.ok(Math.abs(car.position.y-1.5)<.001);assert.ok(Math.abs(Math.cos(car.rotation.z)+1)<.001);
poseBlastWreck(model,{...blast,wreckPhysics:true},.58,1.95,1.5);
assert.deepEqual(car.position.toArray(),[0,0,0]);assert.equal(car.rotation.z,0,'No second visual roll');
poseBlastWreck(model,blast,.58,1.95,1.5);
poseBlastWreck(model,{...blast,towed:true},5,1.95,1.5);
assert.deepEqual(car.position.toArray(),[0,0,0]);assert.equal(car.rotation.z,0);
applyVehicleDamageProgressive(model,{hp:100,condition:'normal',damage:[0,0,0,0]},vehicleDent,Infinity);
assert.equal(glass.visible,true);assert.equal(bumper.visible,true);
assert.deepEqual(body.geometry.attributes.position.array,base);
assert.equal(paint.roughness,.25);
const fx=new VehicleFireEffects(scene),player={x:0,z:0},actors=new Map([[row.id,actor]]);
actor.row={...row,hp:77,condition:'normal'};
fx.step(actors,player,3,2000,{});assert.ok(fx.smoke.count>0);assert.equal(fx.fire.count,0);
const steady=fx.smoke.count;
actor.lastImpactAt=2000;
fx.step(actors,player,3.05,2050,{});
assert.ok(fx.smoke.count>steady,'Fresh radiator impact sprays coolant');
fx.step(actors,player,3,4100,{});
assert.equal(fx.smoke.count,steady,'Spray ends while steam persists');
actor.row={...row,hp:10,condition:'burning',fireRemaining:1};
fx.step(actors,player,4,3000,{});const fire=fx.fire.count;
fx.step(actors,player,4,3000,{reflections:false});assert.ok(fx.fire.count>0&&fx.fire.count<fire);
actor.row=blast;fx.step(actors,player,5,4000,{});assert.ok(fx.fire.count>=24);assert.equal(fx.debris.mesh.count,26);
fx.step(actors,{x:200,z:200},6,5000,{});assert.equal(fx.fire.count,0);assert.equal(fx.light.intensity,0);
fx.dispose();assert.deepEqual(scene.children,[root]);
{
 const slope=(x,z)=>.16*x-.13*z;
 const shots=new ShotEffects(new THREE.Scene(),100,()=>0);shots.groundHeight=slope;
 const launch=y=>shots.contact('launcher',{origin:[0,y+1,12],direction:[0,-.08,-1],distance:12,
   explosion:{point:[0,y,0]},flight:.5,age:.89});
 function checkDust(clouds,expected){
  const {motion,centerSize}=clouds.attributes;
  assert.ok(clouds.instanceCount<=centerSize.count);
  let dust=0;
  for(let i=0;i<clouds.instanceCount;i++)if(motion.getW(i)===8){
   dust++;
   const ground=slope(centerSize.getX(i),centerSize.getZ(i));
   const clearance=centerSize.getY(i)-ground;
   assert.ok(clearance>0&&clearance<1,'Dust follows the hill');
  }
  assert.equal(dust>0,expected);
 }
 launch(0);launch(20);launch(0);
 const [land,air,replay]=shots.items;
 checkDust(land.fx.clouds.geometry,true);checkDust(air.fx.clouds.geometry,false);
 assert.deepEqual(land.fx.clouds.geometry.attributes.centerSize.array,
  replay.fx.clouds.geometry.attributes.centerSize.array,'Same event age reproduces the same burst');
 const nearby=new VehicleFireEffects(scene,slope),wrecks=new Map();
 for(let i=0;i<6;i++)wrecks.set(i,{root:new THREE.Group(),row:{...blast},receivedAt:0,fxSeed:i+1});
 nearby.step(wrecks,player,.39,390,{});
 const {fire,clouds}=nearby.bursts.fx;
 assert.equal(nearby.bursts.count,2,'Nearby chain reaction has a fixed budget');
 assert.equal(fire.material,land.fx.fire.material);
 assert.ok(fire.visible&&clouds.visible);checkDust(clouds.geometry,true);
 const centers=clouds.geometry.attributes.centerSize.array.slice();
 wrecks.get(0).root.position.set(6,3,-2);
 nearby.step(wrecks,player,.39,390,{});
 assert.deepEqual(clouds.geometry.attributes.centerSize.array,centers,'Moving wreck leaves its dust behind');
 nearby.step(wrecks,player,1.7,1700,{});
 assert.ok(!fire.visible&&!clouds.visible&&nearby.smoke.count>0);
 nearby.dispose();assert.deepEqual(scene.children,[root]);
}
const traffic=new TrafficView(new THREE.Scene());
const ready={id:'test',kind:'sedan',position:[0,0,0],yaw:0,speed:0,steer:0,color:'#aaccee',spawnSeq:0};
traffic.sync([{...ready,hp:100}],[],1,1000);
traffic.sync([{...ready,...row,id:'test'}],[],1.05,1050);
traffic.step(.05,player,null,false,0,1051);
assert.ok(traffic.fireFX.debris.mesh.count>0);
traffic.clear();
console.log('Localized crash, progressive repair, panel separation, pooled debris, rollover and adaptive combustion verified');

// Optional first argument: path to the freshly downloaded premium-vehicles
// bank. Parse real geometry and transforms, omit image decoding in Node.
import fs from 'node:fs';
import path from 'node:path';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {normalizeVehicleTemplate,createImportedVehicle,poseCockpitSteering,updateCockpit} from '../web/engine/free_traffic.js';
// Exercise the real low roof, hub, dashboard and cockpit eye together.
// Canvas text is checked here, while the actual raster uses WebGL.
function checkCockpit(instance,file){
 const rig=instance.cockpit;assert.ok(rig,file+' missing cockpit');
 const before=rig.node.position.clone(),saved=globalThis.document,labels=[];
 const gradient={addColorStop(){}};
 const context=new Proxy({createLinearGradient:()=>gradient,createRadialGradient:()=>gradient,fillText:text=>labels.push(text)},
  {get:(target,key)=>target[key]??(()=>{})});
 globalThis.document={createElement:()=>({getContext:()=>context})};
 try{
  updateCockpit(rig,false,true,14,1,2600,3);assert.ok(!rig.display);
  updateCockpit(rig,true,true,14,1,2600,3);
  const {mesh,hood,map}=rig.display;
  assert.ok(mesh.visible&&hood.parent===mesh&&mesh.parent===instance.root);
  assert.ok(labels.includes('50')&&labels.includes('D3'));
  const v=map.version;
  updateCockpit(rig,true,true,14,1,2600,3);assert.equal(map.version,v);
  updateCockpit(rig,true,true,-3,0,1200,-1);assert.ok(map.version>v&&labels.includes('R'));
  const eye=new THREE.Vector3(...instance.driver.eye);
  const {width,height}=mesh.geometry.parameters;
  for(const angle of [0,.16,-.32]){
   poseCockpitSteering(rig,angle);instance.root.updateMatrixWorld(true);
   // Rays through both dials, current speed, gear and lamp indicator.
   for(const [x,y] of [[-.32,0],[.32,0],[0,0],[0,-.34],[0,.35]]){
    const target=mesh.localToWorld(new THREE.Vector3(x*width,y*height,0));
    assert.ok(target.y<eye.y-.22*(eye.z-target.z),file+' cluster blocks windshield');
    const ray=new THREE.Raycaster(eye,target.clone().sub(eye).normalize());
    const hit=ray.intersectObject(instance.root,true).find(h=>h.object.visible);
    assert.ok(hit?.object===mesh,file+' gauge '+[x,y]+' blocked by '+hit?.object?.name+' at '+angle);
   }
  }
  poseCockpitSteering(rig,0);
  updateCockpit(rig,true,false,14,1,2600,3);
  assert.ok(!mesh.visible&&before.distanceTo(rig.node.position)<1e-8);
  updateCockpit(rig,true,true,14,1,2600,3);
  updateCockpit(rig,false,true,14,1,2600,3);
  assert.ok(!mesh.visible&&before.distanceTo(rig.node.position)<1e-8);
 }finally{if(saved===undefined)delete globalThis.document;else globalThis.document=saved;}
}
if(process.argv[2]){
 globalThis.self=globalThis;
 globalThis.createImageBitmap=async()=>({width:1,height:1});
 const bank=process.argv[2],manifest=JSON.parse(fs.readFileSync(path.join(bank,'manifest.json')));
 const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
 for(const entry of manifest.files){
  const bytes=fs.readFileSync(path.join(bank,entry.file));
  const glb=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  const template=normalizeVehicleTemplate(glb.scene,entry.model,manifest.profiles[entry.model]);
  const instance=createImportedVehicle(template,{kind:'sedan',color:'#ffffff'});
  if(entry.lod===0)checkCockpit(instance,entry.file);
  const target={...row,damage:[100,100,100,100]};
  let frames=0;
  do{
   applyVehicleDamageProgressive(instance,target,vehicleDent,2.5);
   frames++;
  }while(!instance.damageKey&&frames<4000);
  assert.ok(instance.damageKey&&instance.damageParts.length);
  assert.ok(instance.loosePanels.length>0&&instance.loosePanels.every(p=>p.detached&&!p.mesh.visible));
  assert.ok(instance.wheels.every(w=>w.node.visible));
  assert.ok(instance.damageParts.every(p=>p.o.geometry.attributes.position.array.every(Number.isFinite)));
  const roof=instance.driver.roof;
  poseBlastWreck(instance,blast,4,1.95,roof);
  const bounds=new THREE.Box3().setFromObject(instance.root,true);
  assert.ok(Math.abs(bounds.min.y)<.2,entry.file+' roof height '+bounds.min.y);
  poseBlastWreck(instance,row,0,1.95,roof);
  applyVehicleDamageProgressive(instance,{hp:100,condition:'normal',damage:[0,0,0,0]},vehicleDent,Infinity);
  assert.ok(instance.loosePanels.every(p=>p.mesh.visible));
  console.log(entry.file,frames,'slices,',instance.loosePanels.map(p=>p.mesh.name).join(', '));
 }
}
