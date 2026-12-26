// Bundle from the repository root using esbuild, --platform=node --format=esm.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createSiteVehicles} from '../web/engine/site_vehicles.js';

const root=new THREE.Group(),fleet=createSiteVehicles(root,[
 {kind:'crane',position:[10,.018,29.7],yaw:Math.PI/2},
 {kind:'mixer',position:[21,.018,29.7],yaw:Math.PI/2},
]);
const part=name=>root.getObjectByName(name);
const point=name=>part(name).getWorldPosition(new THREE.Vector3());
const state={stage:0,total:11,progress:0,active:true};
const geometry=new Set();
root.traverse(m=>{if(m.isMesh)geometry.add(m.geometry);});
assert.ok(geometry.size<=15,'bounded draws');
assert.ok(new THREE.Box3().setFromObject(part('mixer')).min.z>27.8,'clear of the worker lane');
const pickup=point('hoist-block');
assert.ok(Math.abs(pickup.x-15.45)<.01&&Math.abs(pickup.z-29.2)<.01);
for(let i=0;i<=100;i++){
 state.progress=i/100;
 fleet.update(i*.3,true,state);
 const top=point('hoist-cable'),hook=point('hoist-block');
 const tip=part('telescope-4').localToWorld(new THREE.Vector3(0,0,5.868));
 assert.ok(top.distanceTo(tip)<.00001,'cable follows extending boom');
 assert.ok(Math.abs(top.y-hook.y-part('hoist-cable').scale.y)<.00001);
 if(top.z<=25){
  assert.ok(hook.y>22.9,'load clears roof');
  const foot=point('boom');
  const crossing=foot.y+(top.y-foot.y)*(foot.z-24.97)/(foot.z-top.z);
  assert.ok(crossing>21.8,'boom clears south face of the frame');
 }
 if(i===60){
  assert.ok(part('steel-bundle').visible&&part('concrete-stream').visible);
  assert.ok(Math.abs(hook.x-20.7)<.01&&Math.abs(hook.z-23.75)<.01);
  const drum=part('mixer-drum').rotation.y;
  fleet.update(51,true,{...state,active:false});
  assert.equal(part('mixer-drum').rotation.y,drum);
  assert.ok(point('hoist-block').distanceTo(hook)<.00001);
  assert.ok(!part('concrete-stream').visible);
 }
}
assert.ok(point('hoist-block').distanceTo(pickup)<.00001);
fleet.update(61,false,state);
assert.ok(!fleet.root.visible);
fleet.update(62,true,{...state,stage:11,progress:.4});
assert.ok(!part('steel-bundle').visible&&!part('concrete-stream').visible);
let disposed=0;
for(const g of geometry)g.addEventListener('dispose',()=>disposed++);
fleet.dispose();
assert.equal(disposed,geometry.size);
assert.equal(root.children.length,0);
console.log('Crane clearance, mixer, worker pause and cleanup verified across 101 poses, meshes:',geometry.size);
