// Bundle with esbuild --platform=node --format=esm as for vehicle_crash_smoke.mjs.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {ShotEffects} from '../web/engine/shotfx.js';
import {impactMaterial} from '../web/engine/impact_fragments.js';

const scene=new THREE.Scene(),effects=new ShotEffects(scene,110,()=>0);
const {fragments}=effects,{batches,layers}=fragments;
const count=()=>layers.reduce((n,b)=>n+b.mesh.count,0);
const ground=effects.fragmentHeight=(x,z)=>.054*x+.027*z;
const shot={origin:[0,1.4,4],direction:[0,0,-1],distance:4,impact:true};
const rocket={...shot,flight:.3,explosion:{point:[0,1.4,0],surface:'concrete'}};
assert.equal(new ShotEffects(new THREE.Scene()).fragments,undefined);
assert.equal(impactMaterial({worldDamage:{id:'harbor-tree:2'}}),'wood');
assert.equal(impactMaterial({surface:'harbor-street:signal:0'}),'metal');
assert.equal(impactMaterial({surface:'terrain'}),'earth');
assert.equal(impactMaterial({target:'vehicle'}),'vehicle');
assert.equal(impactMaterial({surface:'glass'}),'glass');
for(const skip of [{target:'avatar',surface:'vehicle'},{surface:'air'},{surface:'water'},{npcHit:{id:3}},{}]){
 effects.contact('rifle',{...shot,...skip});
}
effects.contact('launcher',{...rocket,age:1.5});
effects.contact('launcher',{...rocket,explosion:{point:[0,1.4,0]},age:.35});
effects.contact('launcher',{...rocket,target:'avatar',age:.35});
assert.equal(count(),0);assert.equal(fragments.root.parent,null);
effects.contact('launcher',rocket);
effects.update(.28);assert.equal(count(),0);
effects.update(.04);assert.equal(count(),46);
assert.ok(batches.stone.mesh.count&&batches.metal.mesh.count);
assert.equal(fragments.root.parent,scene);
const chip=batches.stone.states[0],start=chip.pose.position.clone(),q=chip.pose.quaternion.clone();
effects.update(.1);
assert.ok(start.distanceTo(chip.pose.position)>.05&&q.angleTo(chip.pose.quaternion)>.005);
assert.equal(count(),46,'One flight produces exactly one burst');
let bouncing=false;
for(let i=0;i<240;i++){
 effects.update(1/60);
 bouncing ||= layers.some(({mesh,states})=>states.slice(0,mesh.count).some(s=>s.bounces>0&&!s.rest&&s.velocity.y>0));
}
assert.ok(bouncing);
assert.equal(effects.items.length,0);
assert.equal(count(),46,'Fracture debris survives its smoke');
for(const {mesh,states} of layers){
 assert.ok(mesh.isInstancedMesh&&mesh.geometry.attributes.position.array.every(Number.isFinite));
 for(const state of states.slice(0,mesh.count)){
  const {x,y,z}=state.pose.position;
  assert.ok(state.rest&&state.bounces>0);
  assert.ok(Math.abs(y-ground(x,z)-.002-state.scale.y*.5)<1e-5);
  const up=new THREE.Vector3(0,1,0).applyQuaternion(state.pose.quaternion);
  assert.ok(up.dot(new THREE.Vector3(-.054,1,-.027).normalize())>.9999);
 }
}
const versions=layers.map(b=>b.mesh.instanceMatrix.version);
effects.update(.01);
assert.deepEqual(layers.map(b=>b.mesh.instanceMatrix.version),versions,'No uploads for sleeping fragments');
effects.update(5);
assert.equal(count(),0);assert.equal(fragments.root.parent,null);
effects.contact('rifle',{...shot,surface:'tree'});
assert.ok(batches.wood.mesh.count>0);
effects.contact('rifle',{...shot,surface:'glass'});
assert.ok(batches.glass.mesh.count>0);
for(let i=0;i<64;i++){
 const surface=['vehicle','tree','concrete','glass'][i%4];
 effects.contact('launcher',{...rocket,explosion:{point:[i/10,1.4,0],surface},age:.36});
 effects.update(.02);
}
assert.equal(count(),200);
assert.ok(layers.every(b=>b.mesh.instanceMatrix.array.every(Number.isFinite)));
assert.ok(layers.every(b=>b.mesh.count<=b.mesh.instanceMatrix.count));
for(let i=0;i<100;i++)effects.update(.1);
assert.equal(count(),0);
assert.equal(scene.children.length,1);
assert.ok(layers.every(b=>!b.mesh.visible));
console.log('Authoritative contact, material bursts, bounce, sleep, overflow, expiry and terrain alignment verified');
