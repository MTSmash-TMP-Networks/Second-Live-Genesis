// Bundle as for vehicle_crash_smoke.mjs, then run with Node.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {BrakeTrails,TrafficView} from '../web/engine/free_traffic.js';

const rain={rain:1,wetness:1,wind:0},snow={snow:1,cover:1,wetness:.2};
const flat={half:100,step:100,heights:Array(9).fill(0),lakes:[]};
const car={id:'driver',kind:'sedan',wheelSkid:[0,0,0,0],wheelSurface:Array(4).fill('asphalt')};
function drive({weather=rain,row=car,speed=21,hz=60,low=false,terrain=flat,own=true,distance=0,roof=0,yaw=0}={}){
 const scene=new THREE.Scene(),trails=new BrakeTrails(scene),root=new THREE.Group();
 const view={weather,performance:{reflections:!low},weatherShelter:{height:()=>roof}};
 root.rotation.y=yaw;
 for(let i=0;i<hz;i++){
  root.position.x-=Math.sin(yaw)*speed/hz;root.position.z-=Math.cos(yaw)*speed/hz;
  trails.step(row,root,terrain,speed,1/hz,view,distance,own);
  trails.advance(1/hz,weather);
 }
 return trails;
}

for(const opts of [{weather:{}},{speed:0},{roof:3},{own:false,distance:56},
 {terrain:{...flat,lakes:[{x:0,z:0,rx:70,rz:70,level:.9}]}},
 ...[{towed:true},{airborne:true},{condition:'submerged'},{wheelContact:Array(4).fill(false)}].map(flags=>({row:{...car,...flags}}))]){
 const t=drive(opts);assert.equal(t.particles,null);assert.equal(t.count,0);t.dispose();
}
const fast=drive(),full=fast.driverCursor;
assert.ok(full>100&&fast.particles.count>30);
assert.ok(fast.sprayPool.some(p=>p.drop)&&fast.sprayPool.some(p=>!p.drop));
assert.ok(fast.sprayPool.every(p=>!p.powder&&p.vz>0&&p.vx*p.x>0));
assert.equal(fast.count,0,'rain alone does not leave brake marks');
assert.equal(fast.scene.children.length,2,'one mesh and one shared particle batch');
for(const opts of [{speed:6},{weather:{wetness:.34}},{low:true}]){
 const t=drive(opts);assert.ok(t.driverCursor>0&&t.driverCursor<full);t.dispose();
}
for(const hz of [30,120]){
 const t=drive({hz});assert.ok(Math.abs(full-t.driverCursor)<=4,'emission is time based');t.dispose();
}
const reverse=drive({speed:-12,yaw:Math.PI/2,row:{...car,wheelContact:[true,false,false,false]}});
assert.ok(reverse.driverCursor>0&&reverse.sprayPool.every(p=>p.vx<0&&p.vz>0));reverse.dispose();
const ai=drive({row:{id:'npc',kind:'sedan'},distance:15,own:false});
assert.ok(ai.trafficCursor>0&&ai.particles.count>0);assert.equal(ai.driverCursor,0);ai.dispose();
for(let i=0;i<60;i++)fast.advance(1/60);
assert.equal(fast.particles.count,0);assert.equal(fast.particles.points.visible,false);
fast.dispose();assert.equal(fast.scene.children.length,0);

const winter=drive({weather:snow}),braking=drive({weather:snow,row:{...car,wheelSkid:Array(4).fill(.85)}});
assert.ok(winter.sprayPool.some(p=>p.powder)&&winter.sprayPool.every(p=>p.powder));
assert.ok(winter.count>0&&winter.birth[0]<0&&braking.count>winter.count);
assert.ok(winter.colors[3]<braking.colors[2*24+3],'braking compresses the rear grooves more deeply');
assert.equal(winter.particleCursor+braking.particleCursor,0,'no dry tire smoke in snow');
assert.equal(winter.snowCover.value,1);winter.advance(.05,{});assert.equal(winter.snowCover.value,0);
winter.dispose();braking.dispose();

const scene=new THREE.Scene(),pool=new BrakeTrails(scene,64),root=new THREE.Group();
for(let tick=0;tick<120;tick++){
 root.position.z-=.78;
 for(let i=0;i<16;i++){
  root.position.x=i*2;
  pool.step({...car,id:i},root,flat,23.4,1/30,{weather:snow},i*2,i===0);
 }
 pool.advance(1/30,snow);
}
assert.ok(pool.trafficCursor>1000&&pool.driverCursor>160);
assert.ok(pool.sprayPool.length+pool.particlePool.length<=768&&pool.particles.count<=768);
assert.ok(pool.sprayPool.some(p=>Math.abs(p.x)<1),'nearby traffic preserves the player wake');
assert.equal(pool.count,64);assert.equal(scene.children.length,2);pool.dispose();

// Verify the streaming view feeds both the occupied car and nearby traffic.
const traffic=new TrafficView(scene,{streaming:true});
traffic.terrain=flat;traffic.weather=rain;traffic.load=()=>{};
const actor={...car,assetModel:'mid-engine-supercar',color:'#354795',yaw:0,speed:14,steer:0,hp:100,condition:'normal',spawnSeq:0};
for(let i=0;i<60;i++){
 const now=1000+i*1000/60,z=-i*14/60;
 if(i%3===0)traffic.sync([{...actor,position:[0,.085,z]},{...actor,id:'npc',position:[3,.085,z]}],[],now/1000,now);
 traffic.step(1/60,{x:0,y:.085,z},actor.id,false,0,now);
}
assert.ok(traffic.brakeTrails.driverCursor>0&&traffic.brakeTrails.trafficCursor>0);
traffic.clear();
console.log('Wet tire spray, reverse, contact, shelter, melting snow tracks, LOD and 16-car budget verified');
