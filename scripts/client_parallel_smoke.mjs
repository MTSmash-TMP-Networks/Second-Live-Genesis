import assert from 'node:assert/strict';
import * as THREE from 'three';
import {LocalVehiclePrediction,PredictionSurfaces} from './vehicle_prediction.js';
import {PredictionObstacles,predictionCollisionGuard} from './vehicle_collision.js';
import {terrainHeight,terrainWater} from './world_collision_math.js';
import {VehiclePhysicsRuntime} from './vehicle_physics_worker.js';
import {VehiclePhysicsClient} from './vehicle_physics_client.js';
import {buildNpcGaitPlan,serializeNpcGaitPlan} from './npc_gait_client.js';
import {NpcGaitRuntime} from './npc_gait_worker.js';
import {advanceVillageGait,gaitClock} from './npc_gait_math.js';

// Compare the actual worker runtime against the original synchronous path.
const terrain={version:1,half:150,step:2,heights:Array(151*151).fill(0),lakes:[],roads:[{width:7,points:[[0,-50],[0,50]]}]};
const handling={mass:1560,comHeight:.49,frequency:2.1,damping:.73,compression:.12,droop:.15,drive:'rear',frontWeight:.52,wheelbase:2.65,steeringLock:34,tractionLoss:.82,tractionBias:.53,brakeBias:.63,brakeDeceleration:10.4};
const state={id:'car-1',assetModel:'grand-tourer',position:[0,.085,0],yaw:0,speed:18,steer:0,hp:100,spawnSeq:0,impactSeq:0};
const seed={version:1,vehicleId:state.id,time:10,ack:0,input:[1,0],handbrake:false,profile:[25,6,1,6500,850,2.65],handling,state};
const wall={id:'wall',hp:100,bounds:[[-5,0,-2.85],[10,4,.1]]};
const cars=[{...state,id:'car-2',position:[0,.085,-5.1],speed:0},{...state,id:'car-3',position:[5,.085,-8],speed:0}];
const runtime=new VehiclePhysicsRuntime(),direct=new LocalVehiclePrediction();
runtime.receive({type:'geometry',rows:[wall]});
runtime.receive({type:'environment',terrain,roads:[],parking:null,courts:[]});
runtime.receive({type:'snapshot',packet:seed,received:1000,rows:cars});
direct.push(seed,1000);
const surfaces=new PredictionSurfaces(terrain),guard=predictionCollisionGuard(new PredictionObstacles([wall]),cars,state.id);
const context={terrain:(x,z)=>terrainHeight(terrain,x,z),water:(x,z)=>terrainWater(terrain,x,z),surfaces,blocked:guard};
const control={drive:[1,0],handbrake:false,driveSeq:1};
runtime.receive({type:'input',vehicle:state.id,payload:control,now:1000});direct.setInput(state.id,control,1000);
let hit=false;
for(let now=1000;now<=1220;now+=10){
 const result=runtime.receive({type:'frame',id:now,generation:2,vehicle:state.id,now});
 assert.deepEqual(result.pose,direct.frame(now,context));
 assert.equal(result.blocked,direct.blocked);hit||=result.blocked;
}
assert.ok(hit,'exact swept contact is preserved in the worker');
assert.equal(runtime.builds,1);
runtime.receive({type:'geometry',rows:[]});
assert.equal(runtime.builds,2);

// No backlog or late-result resurrection across geometry/vehicle changes.
const sent=[],fake={postMessage:m=>sent.push(m),terminate(){}};
const client=new VehiclePhysicsClient(()=>fake);fake.onmessage({data:{type:'ready'}});
client.input(state.id,control,1000);client.input(state.id,control,1001);
assert.equal(sent.filter(m=>m.type==='input').length,1);
client.frame(1000,state.id);client.frame(1010,state.id);
assert.equal(sent.filter(m=>m.type==='frame').length,1);
let request=sent.at(-1);
client.geometry([wall]);
fake.onmessage({data:{...request,pose:state,blocked:false}});
assert.equal(client.frame(1020,state.id),null,'obsolete collision epoch cannot publish a pose');
request=sent.at(-1);
fake.onmessage({data:{...request,pose:state,blocked:false}});
assert.deepEqual(client.frame(1030,state.id).pose,state);
client.input(state.id,{drive:[0,1]},1031);
assert.deepEqual(client.frame(1032,state.id).pose,state,'steering edge keeps the last continuous pose');
client.close();

// Real Three.js mixer with original transform clips and independent actor
// clocks. Idle and walk may have different channels; the bind pose is kept.
function gaitFixture(){
 const model=new THREE.Group(),joint=new THREE.Bone(),arm=new THREE.Bone();
 joint.name='joint';arm.name='arm';joint.position.set(1,2,3);arm.rotation.x=.25;model.add(joint,arm);
 const q=a=>new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),a).toArray();
 const idle=new THREE.AnimationClip('idle',1,[
  new THREE.VectorKeyframeTrack('joint.position',[0,.5,1],[1,2,3,1,2.2,3,1,2,3]),
  new THREE.QuaternionKeyframeTrack('arm.quaternion',[0,1],[...q(0),...q(.4)])]);
 const walk=new THREE.AnimationClip('walk',1,[
  new THREE.VectorKeyframeTrack('joint.position',[0,.5,1],[1,2,3,1,2.5,3,1,2,3]),
  new THREE.QuaternionKeyframeTrack('joint.quaternion',[0,.5,1],[...q(-.2),...q(.2),...q(-.2)])]);
 const plan=buildNpcGaitPlan(model,idle,walk);assert.ok(plan,'native transform clip bindings');
 const mixer=new THREE.AnimationMixer(model),actions={idle:mixer.clipAction(idle).play(),walk:mixer.clipAction(walk).play()};
 actions.idle.setEffectiveWeight(1);actions.walk.setEffectiveWeight(0).setEffectiveTimeScale(0);
 mixer.update(0);return {model,plan,rig:{mixer,actions,time:0,walkWeight:0,walkRate:1}};
}
const a=gaitFixture(),b=gaitFixture(),gait=new NpcGaitRuntime();
gait.register('model',serializeNpcGaitPlan(a.plan));
for(let frame=0;frame<100;frame++)for(const [i,actor] of [a,b].entries()){
 const dt=frame%4===0?.025:.033,moving=(frame+i*11)%37<23,playback=i?1.27:.9;
 const result=gait.sample({index:i,key:'model',state:gaitClock(actor.rig),dt,moving,playback});
 advanceVillageGait(actor.rig,dt,moving,playback);
 const expected=actor.plan.channels.flatMap(c=>c.node[c.property].toArray());
 assert.ok(expected.every((v,n)=>Math.abs(v-result.pose[n])<2e-5),'worker native clip transforms equal the original mixer: '+JSON.stringify({frame,i,expected,actual:[...result.pose],direct:gaitClock(actor.rig),worker:result.state}));
 assert.ok(Math.abs(gaitClock(actor.rig).walkTime-result.state.walkTime)<1e-8);
}
console.log('Parallel client: identical vehicle sweeps, bounded worker messaging, stale result rejection, independent exact native NPC gait passed.');
