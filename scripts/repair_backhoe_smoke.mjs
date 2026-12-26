// Run from the repository root with Node 22+.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createRepairBackhoe} from '../web/engine/repair_backhoe.js';

const truck=new THREE.Group(),arm=createRepairBackhoe(truck);
const link=name=>truck.getObjectByName('backhoe-'+name);
const point=(name,y=0,z=0)=>link(name).localToWorld(new THREE.Vector3(0,y,z));
const calls=()=>{let n=0;truck.traverseVisible(o=>{if(o.isMesh)n++;});return n;};
const stowed=new THREE.Box3().setFromObject(truck,true);
assert.ok(stowed.max.y<2.77&&stowed.min.z>-.82&&stowed.max.z<2.80);
assert.ok(stowed.min.x>-1.1&&stowed.max.x<1.1);
assert.ok(new THREE.Box3().setFromObject(link('bucket'),true).min.y>1.48,'bucket clears gravel');
arm.update(null,.016,false);
assert.equal(calls(),1,'one distant folded silhouette');
const resources=new Set();
truck.traverse(o=>{
 if(o.isInstancedMesh)resources.add(o);
 if(o.isMesh){resources.add(o.material);resources.add(o.geometry);}
});
const count=resources.size;
function draw(site,cycle){
 arm.update({...site,progress:.067+.866*cycle/2},0,true);
 truck.updateMatrixWorld(true);
}
for(const site of [{x:0,y:-.09,z:4.5},{x:-1,y:-.5,z:6.4},{x:1,y:-.5,z:6.4}]){
 for(let i=0;i<200;i++){
  draw(site,i/200);
  const reach=point('stick').distanceTo(point('bucket'));
  assert.ok(reach>=1.439&&reach<=2.471,'continuous telescoping stick');
  assert.ok(Math.abs(point('boom').distanceTo(point('stick'))-2.38)<.001);
  assert.ok(Math.abs(point('foot').y+.085)<.001&&Math.abs(point('foot').x)>1.45);
  const tip=point('bucket',-.38,-.46);
  assert.ok(Math.abs(tip.x)<1.8&&tip.y<4.6&&tip.z<site.z+.75,'inside safe sweep');
  assert.ok(calls()<=13);
 }
 draw(site,.16);
 assert.ok(link('load').visible&&point('bucket').z<1,'scoop from bed');
 draw(site,.609);
 assert.ok(calls()===13,'falling aggregate');
 draw(site,.681);
 const tip=point('bucket',-.38,-.46);
 assert.ok(tip.distanceTo(new THREE.Vector3(site.x,site.y,site.z))<.021,'teeth reach target');
 assert.equal(link('load').visible,false);
}
const sample={x:0,y:-.25,z:5.5,progress:.255};
arm.update(sample,.016,true);
const before=point('bucket');
arm.update({...sample,progress:.275},.016,true);
const middle=point('bucket');
arm.update({...sample,progress:.275},0,true);
assert.ok(before.distanceTo(middle)>0&&middle.distanceTo(point('bucket'))>0,'interpolate snapshots');
arm.update(null,.016,true);
assert.ok(stowed.equals(new THREE.Box3().setFromObject(truck,true)),'cancel deploy and stow');
let disposed=0;
for(const r of resources)r.addEventListener('dispose',()=>disposed++);
arm.dispose();
assert.equal(disposed,count);
assert.equal(truck.children.length,0);
console.log('Backhoe stow, support deployment, reach, aggregate, network smoothing and resource cleanup verified');
