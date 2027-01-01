// Bundle from the repository root with esbuild and the standard Rapier ESM alias.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {TrafficView,importedVehicleSatisfied,nearestVehicle} from '../web/engine/free_traffic.js';
import {DEFAULT_CHARACTER} from '../web/engine/character.js';
import {vehicleBlocked} from '../web/engine/vehicle_collision.js';

const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true,originalOnly:true});
const worker={...DEFAULT_CHARACTER,model:3};
const row={id:'car-12',kind:'road-truck',assetModel:'road-truck',maintenanceService:true,
 maintenancePhase:'outbound',serviceState:'maintenance',collisionShape:{size:[2.2,2.85,5.6],base:.12},
 hp:100,condition:'normal',speed:4,steer:.25,position:[0,.085,0],yaw:0,
 avatar:worker,passengerAvatar:{...worker,model:5},passengerSlot:-621};
const player={x:3,y:0,z:0};
traffic.sync([row],[],100,1000);
const actor=traffic.cars.get(row.id),truck=actor.model;
assert.equal(actor.loadStatus,'ready');
assert.ok(truck.repairTruck&&truck.nativeLights&&truck.backhoe&&!truck.strobes&&!truck.premium);
assert.ok([0,1,2].every(lod=>importedVehicleSatisfied(actor,lod)));
assert.equal(nearestVehicle([row],player),null);
assert.ok(vehicleBlocked([row],0,0,2.9)&&!vehicleBlocked([row],0,0,3.2));
assert.deepEqual(truck.wheels.map(w=>w.slot),[0,1,2,3]);
actor.root.updateMatrixWorld(true);
for(const {node} of truck.wheels){
 const bounds=new THREE.Box3().setFromObject(node);
 assert.ok(Math.abs(bounds.min.y)<.001,'grounded tires');
}
traffic.step(.04,player,null,false,.7,1040);
assert.ok(truck.wheels.every(w=>Math.abs(w.node.quaternion.x)>.05));
assert.ok(truck.wheels.every(w=>w.front===(Math.abs(w.node.quaternion.y)>.001)));
assert.ok(truck.warning.emissiveIntensity>2&&!actor.lights);
assert.ok(actor.driver.visible&&actor.passenger.visible);
assert.ok(actor.driver.position.x<0&&actor.passenger.position.x>0);
assert.equal(actor.driver.position.z,actor.passenger.position.z);
const bucket=truck.root.getObjectByName('backhoe-bucket');
const bucketPosition=()=>truck.root.worldToLocal(bucket.getWorldPosition(new THREE.Vector3()));
const rest=bucketPosition();
assert.ok(rest.z<1.6&&rest.y>1.5,'stowed above gravel');
const dig={x:0,y:-.39,z:5.6,progress:.362};
traffic.sync([{...row,speed:0,maintenancePhase:'excavating',maintenanceDig:dig}],[],101,2000);
traffic.step(.05,player,null,false,.7,2050);
const extended=bucketPosition();
assert.ok(Math.abs(extended.z-dig.z)<.1&&extended.y<.35,'reaches down into the assigned crater');
traffic.sync([{...row,maintenancePhase:'idle',speed:0}],[],102,3000);
traffic.step(.05,player,null,false,1,3050);
assert.ok(bucketPosition().distanceTo(rest)<.001,'returns to bed');
traffic.step(.05,{x:82,y:0,z:0},null,false,1,3250);
assert.equal(truck.warning.emissiveIntensity,0);
assert.ok(truck.detail.visible&&actor.model===truck,'Retain the complete truck at distance');
assert.equal(traffic.loadPending,0);
let disposed=0;
truck.warning.addEventListener('dispose',()=>disposed++);
traffic.clear();
assert.equal(disposed,1);
assert.equal(scene.children.length,0);
console.log('Road truck, crew seats, amber lamps, wheel and backhoe integration, model retention and cleanup verified');
