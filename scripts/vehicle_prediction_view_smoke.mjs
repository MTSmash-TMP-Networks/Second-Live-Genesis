import assert from 'node:assert/strict';
import * as THREE from 'three';
import {TrafficView,VehicleMotion,nearestHeadlightCar,vehicleOrbitPose} from './free_traffic.js';
import {VehiclePhysicsClient} from './vehicle_physics_client.js';
import {VehiclePhysicsRuntime} from './vehicle_physics_worker.js';
const view=new TrafficView(new THREE.Scene(),{originalOnly:true});
view.terrain={version:1,half:150,step:2,heights:Array(151*151).fill(0),lakes:[],roads:[{width:7,points:[[0,-50],[0,50]]}]};
const profile=[25,6,1,6500,850,2.65],handling={mass:1560,comHeight:.49,frequency:2.1,damping:.73,compression:.12,droop:.15,drive:'rear',frontWeight:.52,wheelbase:2.65,steeringLock:34,tractionLoss:.82,tractionBias:.53,brakeBias:.63,brakeDeceleration:10.4};
const state={id:'car-1',assetModel:'grand-tourer',position:[0,.085,0],yaw:0,speed:18,steer:0,hp:100,spawnSeq:0,impactSeq:0};
// A fast car reaches a trunk one display step ahead of the sweep. The
// remaining checked distance should cover the wait for the next snapshot.
for(const hz of [60,120]){
 const motion=new VehicleMotion(),dt=1000/hz;
 const stop={...state,position:[0,.085,10],speed:0};
 motion.push({...stop,speed:20},10,1000);
 let z=10+20/hz;
 motion.driverFrame(1000+dt,{...state,speed:20,position:[0,.085,z]},false);
 for(let i=2;i*dt<100-.001;i++){
  const pose=motion.driverFrame(1000+i*dt,stop,true);
  assert.ok(pose.position[2]<z&&pose.position[2]>=10,'continued approach within checked segment');
  z=pose.position[2];
 }
 assert.equal(motion.driverFrame(1110,stop,true).position[2],10,'missing reply stops at trunk');
}
const seed={version:1,vehicleId:'car-1',time:10,ack:0,input:[1,0],handbrake:false,profile,handling,state};
// A rocket can take control of a car already pinned by a blocked local
// sweep. The first launch packet can replace the very same simulation tick.
{
 const motion=new VehicleMotion(),remote=new VehicleMotion();
 const car={...state,bodyPhysics:true,speed:0},launch={...car,position:[0,.085,0],verticalSpeed:5,
  wheelContact:[false,false,false,false],airborne:true,impactSeq:1,condition:'burning'};
 motion.push(car,10,1000);
 motion.driverFrame(1000,car,true);
 assert.ok(motion.driverContact);
 // Host writes vertical velocity first. Airborne follows at the next
 // suspension tick when all four tires have separated from the road.
 motion.push({...launch,airborne:false},10,1001);
 const first=motion.driverFrame(1001,null,false);
 assert.ok(first.verticalSpeed===5&&!motion.driverContact);
 remote.push(launch,10,1001);
 const sample=t=>({...launch,position:[4*t,.085+5*t-4.905*t*t,0],pitch:t*.4,roll:-t*.18,verticalSpeed:5-9.81*t});
 for(let i=1;i<=5;i++){
  const t=i*.2;
  remote.push(sample(t),10+t,1001+i*200);
  motion.push(sample(t),10+t,1001+i*200);
  const pose=remote.frame(901+i*200,false,9900+i*200);
  assert.ok(Math.abs(pose.position[1]-sample(t-.1).position[1])<1e-6,'apex between sparse flight samples');
  const driver=motion.driverFrame(1001+i*200,null,false);
  assert.ok((i<3||driver.airborne)&&driver.position[1]>.085&&driver.pitch>0&&driver.roll<0);
 }
 const landing={...car,position:[4.1,.085,0],airborne:false,impactSeq:1};
 remote.push(landing,11.1,2101);
 assert.deepEqual(remote.frame(2800).position,landing.position,'land at confirmed height');
 assert.deepEqual(motion.driverFrame(2101,landing,false).position,landing.position,'return to prediction');
}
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
headCars.get('three').row={hp:0};
assert.equal(nearestHeadlightCar(headCars,null,{x:0,z:0}),headCars.get('one'));
{
 const traffic=new TrafficView(new THREE.Scene()),player={x:0,y:0,z:0};
 const row={...state,kind:'sedan',yaw:Math.PI/2,speed:0,color:'#aaccee'};
 traffic.sync([row],[],1,1000);
 traffic.step(.016,player,row.id,true,1,1000);
 const lights=traffic.headlights.lights;
 assert.equal(lights.length,2);
 for(const l of lights){
  assert.ok(l.visible&&!l.castShadow&&l.position.x<-2&&l.target.position.x<-20);
  assert.ok(l.target.position.y<l.position.y&&l.distance>=45);
  assert.ok(l.intensity/Math.pow(25,l.decay)>4,'Light reaches the road beyond the hood');
 }
 traffic.step(.016,player,row.id,true,0,1016);
 assert.ok(lights.every(l=>l.intensity===0),'Daylight disables headlights on the next driver frame');
 traffic.step(.016,player,row.id,true,.48,1032);
 assert.ok(lights.every(l=>l.intensity>0),'Heavy rain switches on headlights');
 traffic.cars.get(row.id).row.hp=0;
 traffic.step(.016,player,row.id,true,1,1048);
 assert.ok(lights.every(l=>l.intensity===0),'A wreck has no power');
 traffic.clear();
}

console.log('Traffic prediction integration: thin walls, damage geometry update, other cars, passenger and ownership guard passed');

// Exercise the final car and camera pose. Deliver a real physics runtime
// reply one display frame later, including a 16 m collision window change.
function driveSequence({hz=60,speed=12,jitter=false,delayed=false,contact=null,worker=true}={}){
 const traffic=new TrafficView(new THREE.Scene(),{streaming:true,originalOnly:true});
 traffic.terrain=view.terrain;
 const runtime=new VehiclePhysicsRuntime(),replies=[];
 const port={postMessage(message){
  const result=runtime.receive(structuredClone(message));
  if(result)replies.push(result);
 },terminate(){}};
 if(worker){
  Object.defineProperty(traffic,'usesPhysicsWorker',{value:true});
  traffic.workerPhysics=new VehiclePhysicsClient(()=>port);
  port.onmessage({data:{type:'ready'}});
 }
 const rows=contact==='wall'?[{id:'wall',bounds:[[-5,0,4],[10,4,.1]]}]:[];
 rows.spatial={version:1,cellSize:8,count:rows.length,cells:rows.length?{'-1:0':[0],'0:0':[0]}:{}};
 traffic.setPredictionObstacles(rows);
 const start=contact&&speed>18?42:25,stop=6.56,dt=1000/hz,pushing=contact==='pushing';
 const delays=jitter?[0,14,2,24,7,9,3,14]:[0];
 const input={drive:[speed<0?-.2:.2,0],handbrake:false,driveSeq:1};
 let player={x:0,y:.085,z:start},tick=0,last=null,lastEye=null,sawContact=false;
 let maxBack=0,maxCameraBack=0,maxCameraStep=0,steps=0,stalls=0;
 for(let i=0;i*dt<=(pushing?2800:2200);i++){
  const t=i*dt,now=1000+t;
  if(replies.length&&(!delayed||i%13!==5))port.onmessage({data:replies.shift()});
  while(tick*100+delays[tick%delays.length]<=t+1e-6){
   const ms=tick*100,received=1000+ms+delays[tick%delays.length];
   const z=start-ms*speed/1000,hit=contact&&z<=stop;
   const pushed=pushing?Math.max(0,ms-1600)*.002:0;
   const car={...state,kind:'sedan',driverSlot:0,npc:false,position:[0,.085,hit?stop-pushed:z],speed:hit?(pushing?2:0):speed,impactSeq:hit?1:0};
   const nearby=contact==='car'||(pushing&&ms<2200);
   const others=nearby?[1.7,-5,-11].map((z,n)=>({...car,id:'npc-'+n,driverSlot:null,npc:true,position:[0,.085,z-pushed],speed:pushed?2:0})):[];
   if(delayed)others.push({...car,id:'npc-side',driverSlot:null,npc:true,position:[4,.085,10],speed:0});
   const snapshot={...seed,time:10+ms/1000,state:car,input:hit?[0,0]:input.drive,ack:1};
   traffic.sync([car,...others],[],snapshot.time,received);
   // The server omits the driver's prediction seed while applying an impulse.
   traffic.setPrediction(hit&&contact==='car'?null:snapshot,received);
   tick++;
  }
  traffic.setDriveInput(state.id,input,now);
  const pose=traffic.step(dt/1000,player,state.id,false,0,now,false,'driver');
  assert.equal(traffic.predictionError,null);
  assert.ok(Number.isFinite(pose.z));
  const eye=vehicleOrbitPose(pose).eye[2];
  if(contact){
   const limit=6.5-(pushing?Math.max(0,t-1600)*.002:0);
   assert.ok(pose.z>=limit-1e-6,'swept pose stays clear of the obstacle');
   sawContact||=worker?traffic.workerBlocked:traffic.prediction.blocked;
  }
  if(last){
   const advance=(last.z-pose.z)*Math.sign(speed);
   maxBack=Math.max(maxBack,-advance);
   maxCameraBack=Math.max(maxCameraBack,(eye-lastEye)*Math.sign(speed));
   maxCameraStep=Math.max(maxCameraStep,Math.abs(eye-lastEye));
   if(pushing&&t>1800)assert.ok(advance>.005&&advance<.10,'continuous motion through contact and release');
   if(t>300&&(!contact||t<1400)){
    steps++;
    const ratio=advance/(Math.abs(speed)/hz);
    if(ratio<.2)stalls++;
    assert.ok(Math.abs(1-ratio)<(jitter ? .4 : .06),'uneven travel at '+t+' ms, ratio '+ratio);
   }
  }
  last=pose;lastEye=eye;player=pose;
 }
 assert.equal(stalls,0);
 assert.ok(steps>50);
 assert.ok(maxBack<.065&&maxCameraBack<.065,'driver or camera rewound to buffered traffic');
 if(contact){
  assert.ok(sawContact,'test must reach a locally blocked sweep');
  if(pushing)assert.ok(Math.abs(last.z-(stop-2.4))<.08&&!traffic.cars.get(state.id).motion.driverContact,'control returns after separation');
  else assert.ok(Math.abs(last.z-stop)<1e-6&&last.speed===0,'host stop wins');
  assert.ok(maxCameraStep<1.6*speed/hz,'chase distance snaps at impact');
 }
 if(worker)assert.ok(runtime.builds>=2,'crossed a collision grid boundary');
 traffic.clear();
}
driveSequence();
driveSequence({hz:120});
driveSequence({speed:20});
// One missed worker deadline must not repeat and then double the distance.
for(const hz of [60,120])driveSequence({speed:22,delayed:true,hz});
driveSequence({speed:-6});
driveSequence({contact:'wall'});
driveSequence({speed:22,contact:'car',delayed:true});
driveSequence({contact:'wall',worker:false});
driveSequence({contact:'car',jitter:true});
driveSequence({contact:'pushing'});
driveSequence({contact:'wall',jitter:true,hz:120});
console.log('Driver and orbit camera motion verified at 60/120 Hz across packets, grid changes and contacts');
