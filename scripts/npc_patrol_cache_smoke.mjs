import assert from 'node:assert/strict';
import * as THREE from 'three';
import {cloneVillageTemplate,residentPatrolClip,stabilizePatrolClip} from '../web/engine/realistic_character.js';

// Identical shared name-bound animation, with non-trivial parent transform.
// Test against the former per-actor bake and keep animation clocks independent.
const scene=new THREE.Group(),parent=new THREE.Group(),hip=new THREE.Bone();
parent.rotation.set(.2,.3,.1);parent.scale.set(1.2,.9,1.1);hip.name='Hips';hip.position.set(.1,.8,.2);
scene.add(parent);parent.add(hip);
const source=new THREE.AnimationClip('walk',1,[new THREE.VectorKeyframeTrack('Hips.position',[0,.5,1],[0,.8,0,.2,1.1,.4,.4,.9,.8]),
 new THREE.QuaternionKeyframeTrack('Hips.quaternion',[0,.5,1],[0,0,0,1,0,.6,0,.8,0,0,0,1])]);
const uuidSource=new THREE.AnimationClip('uuid',1,[new THREE.VectorKeyframeTrack(hip.uuid+'.position',[0,1],[0,.8,0,1,.8,1])]);
const template={gltf:{scene,animations:[source,uuidSource]}};
const a=cloneVillageTemplate(template.gltf),b=cloneVillageTemplate(template.gltf);
const first=residentPatrolClip(a.animations[0],a.model,template);
const second=residentPatrolClip(b.animations[0],b.model,template);
assert.equal(first,second);
const expected=stabilizePatrolClip(source,b.model);
for(let i=0;i<first.tracks.length;i++){
 assert.deepEqual(first.tracks[i].values,expected.tracks[i].values);
 assert.deepEqual(first.tracks[i].times,expected.tracks[i].times);
}
assert.deepEqual([...source.tracks[0].values],Array.from(new Float32Array([0,.8,0,.2,1.1,.4,.4,.9,.8])));
const ma=new THREE.AnimationMixer(a.model),mb=new THREE.AnimationMixer(b.model);
ma.clipAction(first).play();mb.clipAction(second).play();
ma.update(.2);mb.update(.7);
const apos=a.model.getObjectByName('Hips').position.clone();
assert.notDeepEqual(apos,b.model.getObjectByName('Hips').position);
mb.update(.1);
assert.deepEqual(apos,a.model.getObjectByName('Hips').position);
const ua=residentPatrolClip(a.animations[1],a.model,template);
const ub=residentPatrolClip(b.animations[1],b.model,template);
assert.notEqual(ua,ub);assert.notEqual(ua.tracks[0].name,ub.tracks[0].name);
assert.equal(ua.tracks[0].name,a.model.getObjectByName('Hips').uuid+'.position');
assert.equal(ub.tracks[0].name,b.model.getObjectByName('Hips').uuid+'.position');
console.log('Exact shared keyframes, immutable originals, independent pose clocks and UUID remapping verified');
