import assert from 'node:assert/strict';
import * as THREE from 'three';
import {TrafficView,nearestHeadlightCar} from './free_traffic.js';
const view=new TrafficView(new THREE.Scene(),{originalOnly:true});
view.terrain={version:1,half:150,step:2,heights:Array(151*151).fill(0),lakes:[],roads:[{width:7,points:[[0,-50],[0,50]]}]};
const profile=[25,6,1,6500,850,2.65],handling={mass:1560,comHeight:.49,frequency:2.1,damping:.73,compression:.12,droop:.15,drive:'rear',frontWeight:.52,wheelbase:2.65,steeringLock:34,tractionLoss:.82,tractionBias:.53,brakeBias:.63,brakeDeceleration:10.4};
const state={id:'car-1',assetModel:'grand-tourer',position:[0,.085,0],yaw:0,speed:18,steer:0,hp:100,spawnSeq:0,impactSeq:0};
const seed={version:1,vehicleId:'car-1',time:10,ack:0,input:[1,0],handbrake:false,profile,handling,state};
const wall={id:'thin-wall',hp:100,bounds:[[-5,0,-2.85],[10,4,.1]]};
view.setPredictionObstacles([wall]);view.setPrediction(seed,1000);view.setDriveInput('car-1',{drive:[1,0],handbrake:false},1000);
const blocked=view.predictionFrame(1200,'car-1','driver');assert.ok(blocked.position[2]>=-.45);assert.equal(blocked.speed,0);assert.equal(view.prediction.blocked,true,'cached thin wall stops the swept local car');
const sweeps=view.predictionObstacles.queryCount;
const sameContact=view.predictionFrame(1216,'car-1','driver');
assert.equal(view.predictionObstacles.queryCount,sweeps,'blocked pose does not resweep every animation frame');
assert.equal(sameContact.speed,0);
assert.ok(view.prediction.contactReuses>0,'contact preview reuses prior collision verdict');
view.setPredictionObstacles([{...wall,hp:0}]);view.setPrediction({...seed,time:10.1},1200);
const open=view.predictionFrame(1300,'car-1','driver');assert.ok(open.position[2]<-1,'authoritatively destroyed obstacle permits prediction');
view.cars.set('car-2',{row:{...state,id:'car-2',position:[0,.085,-5.1],speed:0}});
view.setPrediction({...seed,time:10.2},1400);const car=view.predictionFrame(1600,'car-1','driver');assert.equal(car.speed,0);assert.ok(car.position[2]>=-.4,'predicted cars do not pass through authoritative other vehicles');
assert.equal(view.predictionFrame(1600,'car-1','passenger'),null,'passenger never predicts the driver');
assert.equal(view.predictionFrame(1600,'car-9','driver'),null,'prediction cannot cross vehicle ownership');
view.setPrediction(null,1700);assert.equal(view.predictionFrame(1701,'car-1','driver'),null,'missing driver seed falls back to authoritative interpolation');
// Variable snapshot latency and steering release must not make smoothing
// reinsert the chassis into a thin wall, even when an old turn is confirmed.
view.cars.delete('car-2');view.setPredictionObstacles([wall]);
for(const delay of [100,150,250]){
 view.setPrediction(null,2000);view.setPrediction(seed,2000);view.setDriveInput('car-1',{drive:[1,1],driveSeq:1},2000);
 for(let t=2000;t<2100+delay;t+=1000/60){
  if(t>=2050)view.setDriveInput('car-1',{drive:[1,0],driveSeq:2},t);
  const pose=view.predictionFrame(t,'car-1','driver');assert.equal(view.predictionObstacles.blocked(pose),false,'predicted/corrected pose stays outside thin wall');
 }
 const received=2100+delay;
 view.setPrediction({...seed,time:10.1,ack:1,input:[1,1],state:{...state,position:[0,.085,-.22],steer:.6,yaw:-.05}},received);
 for(let t=received;t<=received+250;t+=1000/60){
  view.setDriveInput('car-1',{drive:[1,0],driveSeq:2},t);
  const pose=view.predictionFrame(t,'car-1','driver');assert.equal(view.predictionObstacles.blocked(pose),false,'late turn/reconciliation cannot overlap thin wall');assert.ok(view.prediction.predictedMs<=200);
 }
}

// Thousands of hospital floor/stair pieces must be indexed individually.
// A vehicle contacting one wall must not test unrelated distant floors.
const farPieces=Array.from({length:400},(_,i)=>({bounds:[[50+i%25,3,50+Math.floor(i/25)],[.6,1,.6]],hp:100}));
view.setPredictionObstacles([{bounds:[[-5,0,-5],[100,20,100]],pieces:[wall,...farPieces],hp:100}]);
assert.equal(view.predictionObstacles.leafCount,401,'the hospital broadphase indexes actual child pieces');
const checks=view.predictionObstacles.exactCount;
assert.equal(view.predictionObstacles.blocked({...state,position:[0,.085,-2]}),true);
assert.ok(view.predictionObstacles.exactCount-checks<5,'near-contact broadphase skips distant rooms');
// Cosmetic changes reuse the validated static collision packet.
const packet={epoch:1};const rows1=[wall];rows1.spatial=packet;view.setPredictionObstacles(rows1);
const staticIndex=view.predictionObstacles;
const rows2=[{...wall,hp:75}];rows2.spatial=packet;view.setPredictionObstacles(rows2);
assert.equal(view.predictionObstacles,staticIndex);assert.equal(view.predictionRows,rows2);
const rows3=[{...wall,hp:0}];rows3.spatial={epoch:2};view.setPredictionObstacles(rows3);
assert.notEqual(view.predictionObstacles,staticIndex);
// NPC presentation uses one visual vehicle index per frame.
const g=new THREE.Group();g.position.set(0,.085,0);
view.cars.clear();view.cars.set('near',{row:{...state},root:g});
const h=new THREE.Group();h.position.set(100,.085,100);
view.cars.set('far',{row:{...state,id:'far',position:[100,.085,100]},root:h});
view.rebuildPedestrianVehicleIndex();
assert.equal(view.pedestrianBlocked([0,.085,0]),true,'nearby person retains exact car hull collision');
assert.equal(view.pedestrianBlocked([60,.085,60]),false,'distant vehicles do not enter a pedestrian collision query');

// Nearest headlight selection must match the former stable distance sort,
 // without allocating a new array or sorting every frame.
const fake=(x,z)=>({root:{position:{x,z}}}),headCars=new Map([
 ['one',fake(3,4)],['two',fake(1,1)],['three',fake(-1,-1)]]);
assert.equal(nearestHeadlightCar(headCars,null,{x:0,z:0}),headCars.get('two'));
assert.equal(nearestHeadlightCar(headCars,'one',{x:0,z:0}),headCars.get('one'));
assert.equal(nearestHeadlightCar(new Map(),null,{x:0,z:0}),null);
headCars.delete('two');assert.equal(nearestHeadlightCar(headCars,null,{x:0,z:0}),headCars.get('three'));
console.log('Traffic prediction integration: thin walls, damage geometry update, other cars, passenger and ownership guard passed');
