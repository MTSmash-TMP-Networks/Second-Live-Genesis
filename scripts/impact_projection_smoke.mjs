// Run with the same Three release as the browser bundle.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {DecalGeometry} from 'three/addons/geometries/DecalGeometry.js';
import {projectImpactGeometry} from '../web/engine/impact_marks.js';

const source=new THREE.PlaneGeometry(30,30,150,150),size=new THREE.Vector3(.175,.175,.03);
const mesh=new THREE.Mesh(source);
mesh.scale.set(.7,1.3,1.1);mesh.rotation.set(.3,.72,-.2);mesh.position.set(13,1,-9);
mesh.updateMatrixWorld(true);
const results=[];
for(const geometry of [source,source.toNonIndexed(),source.clone().deleteAttribute('normal')]){
 mesh.geometry=geometry;
 for(const [x,y] of [[0,0],[.083,-.124],[14.99,14.95],[16,0]]){
  const center=mesh.localToWorld(new THREE.Vector3(x,y,0));
  const orientation=mesh.rotation.clone();orientation.z+=.28;
  const start=performance.now();
  const expected=new DecalGeometry(mesh,center,orientation,size);
  const mid=performance.now();
  const actual=projectImpactGeometry(mesh,center,orientation,size);
  const end=performance.now();
  assert.equal(actual.attributes.position.count>0,x<16);
  for(const name of ['position','normal','uv'])
   assert.deepEqual(actual.attributes[name]?.array,expected.attributes[name]?.array,name+' differs');
  results.push([mid-start,end-mid]);
  expected.dispose();actual.dispose();
 }
 geometry.dispose();
}
const median=i=>results.map(r=>r[i]).sort((a,b)=>a-b)[Math.floor(results.length/2)].toFixed(2);
console.log('12 identical decal projections on 45,000 triangles, indexed and non-indexed, seams, edges, empty hits and missing normals. Median ms before '+median(0)+' / after '+median(1));
