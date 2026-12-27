import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createAircraft} from '../web/engine/frontier_sites.js';
import {AircraftShadow,aircraftShadowBounds} from '../web/engine/aircraft_shadow.js';

const doc={half:60,step:2,heights:new Array(61*61).fill(0),
 frontier:{sites:{airport:{bounds:[[-20,0,-20],[40,14,40]]}}}};
const d=new THREE.Vector3(.6,.8,0),view={radius:100,fogNear:45,fogFar:95},player={x:0,z:0};
for(const kind of ['helicopter','plane']){
 const model=createAircraft(kind), shadow=new AircraftShadow(model,doc);
 assert.ok(shadow.parts.length>=2);
 for(const {source,mask} of shadow.parts){assert.equal(source.castShadow,false);assert.equal(mask.geometry,source.geometry);}
 model.position.set(0,8,0);
 assert.equal(shadow.prepare(d,1,player,view,1),true);
 assert.equal(shadow.mesh.visible,true);
 assert.ok(shadow.mesh.geometry.drawRange.count>0);
 const project=p=>p.clone().applyMatrix4(shadow.lightMatrix);
 const a=project(new THREE.Vector3(0,1.43,0)),b=project(new THREE.Vector3(0,1.43,0).addScaledVector(d,-12));
 assert.ok(Math.abs(a.x-b.x)<1e-10&&Math.abs(a.y-b.y)<1e-10,'sun ray projects to same mask pixel');
 const bounds=aircraftShadowBounds(shadow.origin,d,shadow.radius,0,0);
 const centre=[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2];
 assert.ok(Math.abs(centre[0]+6)<1e-10&&Math.abs(centre[1])<1e-10,'altitude casts the shadow away from sunlight');
 shadow.valid=true; // simulated completed mask render
 assert.equal(shadow.prepare(d,1,player,view,1),false,'parked, no GPU refresh');
 model.position.set(10,12,4);
 assert.equal(shadow.prepare(d,1,player,view,1),false,'translation changes receiver, not shape');
 assert.deepEqual(shadow.origin.toArray(),[10,12,4]);
 model.userData.animate(1,1);model.userData.animate(1.1,1);
 assert.equal(shadow.prepare(d,1,player,view,1),true,'rotor/propeller rotation refreshes exact mask');
 model.rotation.set(.16,.42,-.22,'YXZ');
 assert.equal(shadow.prepare(d,1,player,view,1),true,'bank/pitch/yaw are represented');
 shadow.valid=true;
 const y=shadow.mesh.geometry.attributes.position;
 const count=shadow.mesh.geometry.drawRange.count;
 assert.ok(count<61*61*6);
 // Mesh patch follows actual ground heights; changes invalidate geometry.
 doc.heights.fill(70);shadow.prepare(d,1,player,view,2);
 assert.ok(Math.abs(y.getY(0)-.724)<1e-5);
 doc.heights.fill(0);
 assert.equal(shadow.prepare(new THREE.Vector3(0,-1,0),0,player,view,2),false);
 assert.equal(shadow.mesh.visible,false);
 const off=new THREE.Vector3(-.6,.8,0);
 assert.equal(shadow.prepare(off,1,{x:2000,z:2000},{...view,radius:10},3),false);
 assert.equal(shadow.mesh.visible,false);
 assert.equal(shadow.prepare(off,1,player,view,3),true,'offscreen sun changes invalidate silhouette');
 const scene=new THREE.Scene();scene.add(shadow.mesh);let disposed=0;
 shadow.target.addEventListener('dispose',()=>disposed++);
 shadow.dispose();assert.equal(disposed,1);assert.equal(scene.children.length,0);
}
console.log('Aircraft shadow: real mesh silhouette, sun ray, altitude, translation, rotor, attitude, terrain edits, darkness, culling and cleanup passed');
