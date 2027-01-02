// Bundle like repair_truck_smoke.mjs, using esbuild's standard Rapier ESM alias.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {BrakeTrails,tireContactPoints,TrafficView} from '../web/engine/free_traffic.js';

const scene=new THREE.Scene(),marks=new BrakeTrails(scene,32),root=new THREE.Group();
const terrain={half:40,step:2,heights:new Array(41**2).fill(0),lakes:[]};
const stamps=[],grassTracks={stamp:(...args)=>stamps.push(args)},view={grassTracks};
const wheels=[[-.8,-1.23],[.8,-1.23],[-.79,1.42],[.79,1.42]];
const row={id:'driver',kind:'sedan',bodyPhysics:true,driverSlot:1,spawnSeq:0,
 collisionShape:{size:[2.,1.5,4.6],wheelPoints:wheels},wheelContact:[true,true,true,true],
 wheelSurface:Array(4).fill('grass'),wheelSkid:[0,0,0,0],wheelSpin:[0,0,0,0]};
function step(z,speed=.4){
 root.position.z=z;
 marks.step(row,root,terrain,speed,.05,view);
}
step(0);step(-.02);
assert.equal(stamps.length,0,'ignore sub-pixel jitter');
step(-.05);
assert.deepEqual(stamps.map(r=>r[0]),wheels);
assert.ok(stamps.every(([from,to,width,power])=>Math.abs(from[1]-to[1]-.05)<1e-6&&width===.21&&power===.85));
assert.equal(marks.count,0,'slow rolling does not invent a skid');
step(-.05);step(-.15,0);step(-.2);
assert.equal(stamps.length,4,'no stationary stamping or connection through a pause');
row.wheelSurface=['asphalt','path','dirt','grass'];
row.wheelContact[2]=false;row.wheelSpin[3]=1;
root.rotation.set(.16,.3,-.25,'YXZ');
step(-.1,-3);
assert.equal(stamps.length,6);
assert.deepEqual(stamps.at(-1)[1],tireContactPoints(row,root)[3]);
assert.equal(stamps.at(-1)[3],1);
row.wheelContact[2]=true;row.wheelSpin[3]=0;row.wheelSurface=['grass','water','grass','paving'];
step(.15,-3);
assert.equal(stamps.length,6,'a rejoining wheel starts a new strip');
row.wheelSurface.fill('street');step(.3);step(.4);
assert.equal(stamps.length,6);
row.wheelSurface.fill('grass');step(.5);
row.airborne=true;step(.6);row.airborne=false;step(.7);
row.spawnSeq++;step(.8);row.driverSlot=2;step(.9);step(8);
row.towed=true;step(8.1);row.towed=false;step(8.2);
assert.equal(stamps.length,6,'no bridging jumps, vehicle resets or tows');
step(8.4);assert.equal(stamps.length,10);
marks.forget(row.id);step(8.5);
assert.equal(stamps.length,10,'forget discarded the last position');
terrain.lakes=[{x:0,z:8,rx:4,rz:4,level:1}];
step(8.6);
terrain.lakes.length=0;step(8.7);
assert.equal(stamps.length,10,'no tracks through water or the return to dry land');
marks.step(row,root,terrain,4,.05,view,90);
step(8.9);
assert.equal(stamps.length,10,'distant vehicles cannot evict nearby track pages');
delete row.wheelSurface;
grassTracks.blocked=()=>true;
step(9.1);step(9.3);
assert.equal(stamps.length,10,'missing AI surface data must not allocate grass pages on pavement');
grassTracks.blocked=x=>x<0;
root.rotation.set(0,0,0);step(9.5);step(9.7);
assert.equal(stamps.length,12,'only the wheels off the paved area leave marks');
assert.ok(stamps.slice(-2).every(([from,to])=>from[0]>0&&to[0]>0));
delete grassTracks.blocked;
marks.dispose();assert.equal(marks.grassSamples.size,0);

// Real streamed NPC with its original truck model. The sparse motion snapshots
// omit skid and surface arrays. Both sides must still depress grass in a turn.
const traffic=new TrafficView(scene,{streaming:true,originalOnly:true});
traffic.terrain=terrain;traffic.grassTracks=grassTracks;
const truck={id:'car-12',kind:'road-truck',assetModel:'road-truck',maintenanceService:true,
 maintenancePhase:'outbound',serviceState:'maintenance',collisionShape:row.collisionShape,
 hp:100,condition:'normal',speed:4,steer:.25,npc:true};
stamps.length=0;
for(let i=0;i<20;i++){
 const now=1000+i*50;
 traffic.sync([{...truck,position:[0,.085,-.2*i],yaw:i*.02}],[],now/1000,now);
 traffic.step(.05,{x:3,y:0,z:0},null,false,.7,now);
}
assert.ok(stamps.length>=12&&stamps.some(([a,b])=>Math.abs(a[0]-b[0])>.01));
assert.equal(traffic.brakeTrails.count,0,'no artificial rubber marks on hard surfaces');
traffic.clear();
console.log('Slow grass imprints, tyre contact continuity, reverse turns, original AI truck and resets verified');
