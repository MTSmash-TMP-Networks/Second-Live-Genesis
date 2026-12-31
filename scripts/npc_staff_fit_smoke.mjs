// Bundle with esbuild --platform=node --format=esm to load the weapon JSON.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {applyVillageStaffUniform} from '../web/engine/avatar_room_pose.js';

function staff(){
 const root=new THREE.Group(),model=new THREE.Group(),hips=new THREE.Bone(),spine=new THREE.Bone();
 root.add(model);model.add(hips);hips.add(spine);hips.name='Hips';spine.name='Spine';
 spine.position.y=.79;
 const geometry=new THREE.BufferGeometry(),positions=[],indices=[],weights=[],shapes=[];
 for(let i=0;i<14001;i++){
  positions.push(.04,.72+i*.00006,-.12-i*.000005);
  indices.push(0,1,0,0);weights.push(.25,.75,0,0);shapes.push(0,0,-.045);
 }
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));
 geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
 geometry.morphAttributes.position=[new THREE.Float32BufferAttribute(shapes,3)];
 geometry.morphTargetsRelative=true;
 const skeleton=new THREE.Skeleton([hips,spine]),parts=[];
 let samples=0;
 for(const label of ['Top_shirt','Trousers']){
  const mesh=new THREE.SkinnedMesh(geometry,new THREE.MeshBasicMaterial());
  model.add(mesh);mesh.bind(skeleton);mesh.morphTargetInfluences[0]=.8;
  mesh.getVertexPosition=function(i,v){samples++;return THREE.SkinnedMesh.prototype.getVertexPosition.call(this,i,v);};
  parts.push({mesh,label});
 }
 root.userData={villageNpc:true,realistic:{model,height:1.77,parts}};
 root.position.set(1.,.04,3.);root.rotation.y=.72;spine.rotation.x=-.08;
 root.updateMatrixWorld(true);
 return {root,spine,parts,samples:()=>samples};
}
const original=staff(),expected=applyVillageStaffUniform(original.root,'maintenance');
assert.equal(original.samples(),14002);
const callbacks=[];
globalThis.requestAnimationFrame=fn=>callbacks.push(fn);
let now=0;
globalThis.performance={now:()=>++now}; // separate batches deterministically
const live=staff(),removed=staff();
const broken=staff(),warn=console.warn;
broken.parts[0].mesh.skeleton.bones[0]=undefined;
let warnings=0;
try{
 console.warn=()=>warnings++;
 for(let i=0;i<2;i++)applyVillageStaffUniform(broken.root,'maintenance');
}finally{console.warn=warn;}
assert.equal(warnings,1);
assert.equal(callbacks.length,0);
for(const actor of [live,live,removed])applyVillageStaffUniform(actor.root,'maintenance');
assert.equal(callbacks.length,1);
assert.equal(live.samples(),0);
callbacks.shift()();
assert.ok(live.samples()>0&&live.samples()<14002);
removed.root.userData.disposed=true;
live.spine.rotation.x=.7;live.root.rotation.y=-.3;
for(const {mesh} of live.parts)mesh.morphTargetInfluences[0]=0;
live.root.updateMatrixWorld(true);
for(let frame=0;callbacks.length&&frame<200;frame++){
 applyVillageStaffUniform(live.root,'maintenance');
 assert.equal(callbacks.length,1);
 callbacks.shift()();
}
assert.equal(callbacks.length,0);
assert.equal(removed.samples(),0);
assert.ok(!removed.root.userData.staffApronRealistic);
const actual=applyVillageStaffUniform(live.root,'maintenance');
assert.equal(actual.parent,live.spine);
assert.equal(live.samples(),14002);
assert.deepEqual(actual.matrix.elements,expected.matrix.elements);
assert.deepEqual(actual.children.map(m=>m.geometry.attributes.position.array),expected.children.map(m=>m.geometry.attributes.position.array));
console.log('Shared bounded staff fit, posed geometry, moving anchor and disposal verified');
