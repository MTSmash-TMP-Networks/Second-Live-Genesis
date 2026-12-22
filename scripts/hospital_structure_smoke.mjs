import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createHospitalModule,updateHospitalModule,stepHospitalModule,disposeHospitalModule} from './village_interior.js';
import {hospitalModuleDoorRig} from './model_fit.js';

const boxOf=object=>{
 object.updateWorldMatrix(true,true);const box=new THREE.Box3().setFromObject(object);
 return [box.min.toArray(),box.getSize(new THREE.Vector3()).toArray()];
};
const structure=(id,object,hp=100)=>({id,hp,stage:hp===0?4:0,solid:true,hospitalDamage:true,hospitalStructure:true,bounds:boxOf(object),pieces:[{bounds:boxOf(object)}]});

// Original module clones share the authored source geometry, textures and
// materials. Only structural meshes receive private damage materials.
{
 const image=new THREE.DataTexture(new Uint8Array([200,180,160,255]),1,1);image.needsUpdate=true;
 const original=new THREE.MeshStandardMaterial({map:image,color:0xe8e5e1,roughness:.72}),geometry=new THREE.BoxGeometry(1,1,1);
 const template=new THREE.Group(),wall=new THREE.Mesh(geometry,original),floor=new THREE.Mesh(geometry,original);
 wall.name='wall';wall.position.set(-1.5,1.3,0);wall.scale.set(.18,2.6,3);
 floor.name='floor';floor.position.set(0,.05,0);floor.scale.set(3.2,.1,3.2);template.add(wall,floor);
 const chair=new THREE.Group(),seat=new THREE.Mesh(geometry,original);chair.name='chair';seat.name='unnamed-furniture-child';seat.position.set(0,.5,0);chair.add(seat);template.add(chair);
 const leaf=new THREE.Group(),leafMesh=new THREE.Mesh(geometry,original);leaf.name='door-leaf';leaf.position.set(-.4,0,1.5);leafMesh.position.set(.4,1,0);leafMesh.scale.set(.8,2,.08);leaf.add(leafMesh);template.add(leaf);
 const station=new THREE.Group();station.position.set(36,2,47);station.rotation.y=.35;
 const create=(id,x)=>{
  const item={id,asset:'hospital-ward',hash:'a'.repeat(64),position:[36+x,2.12,47],yaw:-.2,parts:[{id:id+':chair',nodes:['chair'],hp:100}],structureParts:[]};
  const root=createHospitalModule(item,[36,2,47]),metric=new THREE.Group();metric.add(template.clone(true));
  root.userData.hospitalDoors=hospitalModuleDoorRig(metric,['door-leaf']);root.add(metric);station.add(root);
  const ownWall=root.getObjectByName('wall');item.structureParts=[structure(id+':structure-0',ownWall)];
  updateHospitalModule(root,item);
  return {root,item,wall:ownWall,floor:root.getObjectByName('floor'),chair:root.getObjectByName('chair'),seat:root.getObjectByName('unnamed-furniture-child'),leaf:root.getObjectByName('door-leaf')};
 };
 const a=create('hospital-module:ward-a',0),b=create('hospital-module:ward-b',6);
 const pristine=a.wall.material;
 assert.equal(pristine,b.wall.material,'Pristine modules share the double-sided material');
 assert.equal(pristine.side,THREE.DoubleSide);
 for(const room of [a,b]){
  assert.equal(room.root.userData.hospitalStructureMask,null,'No per-room GPU damage textures before first hit');
  assert.deepEqual(new Set(room.root.userData.hospitalStructureMeshes),new Set([room.wall,room.floor]));
  updateHospitalModule(room.root,{...room.item,structureParts:room.item.structureParts.map(p=>({...p,hp:0,stage:4}))});
  updateHospitalModule(room.root,room.item);
 }
 const maskA=a.root.userData.hospitalStructureMask,maskB=b.root.userData.hospitalStructureMask;
 assert.ok(maskA&&maskB&&maskA!==maskB);
 assert.deepEqual(new Set(maskA.meshes),new Set([a.wall,a.floor]),'Furniture descendants and articulated original door leaves must be excluded');
 assert.equal(a.seat.material,original);assert.equal(a.leaf.children[0].material,original);
 assert.equal(a.wall.geometry,geometry);assert.equal(b.wall.geometry,geometry);
 assert.notEqual(a.wall.material,original);assert.notEqual(a.wall.material,b.wall.material);
 assert.equal(a.wall.material,a.floor.material,'Selected meshes within a module may share its single private clone');
 assert.equal(a.wall.material.map,image);assert.equal(b.wall.material.map,image);assert.ok(a.wall.material.color.equals(original.color));
 const materialA=a.wall.material,geometryA=a.wall.geometry,worldA=a.wall.getWorldPosition(new THREE.Vector3()),worldB=b.wall.getWorldPosition(new THREE.Vector3());
 const damaged={...a.item,door:{open:true},structureParts:a.item.structureParts.map(p=>({...p,hp:0,stage:4}))};
 updateHospitalModule(a.root,damaged);stepHospitalModule(a.root,.1);
 assert.equal(maskA.intact(worldA),false,'Structural damage must match real parent and module world transforms');
 assert.equal(maskA.intact(new THREE.Vector3(0,0,0)),true,'World damage cannot be incorrectly applied at local origin');
 assert.equal(maskB.intact(worldB),true,'Damaging one original module must leave its sibling intact');
 assert.equal(maskB.zones.length,0);assert.equal(a.chair.visible,true);assert.equal(a.leaf.visible,true);
 assert.equal(a.seat.material,original);assert.equal(a.leaf.children[0].material,original);
 const tree=maskA.tree,texture=maskA.uniforms.serviceDamageTree.value,version=texture.version;
 updateHospitalModule(a.root,structuredClone(damaged));
 assert.equal(maskA.tree,tree,'An unchanged snapshot must retain the existing damage BVH');
 assert.equal(maskA.uniforms.serviceDamageTree.value,texture);assert.equal(texture.version,version);
 updateHospitalModule(a.root,{...damaged,parts:damaged.parts.map(p=>({...p,hp:0}))});
 assert.equal(a.chair.visible,false);assert.equal(a.wall.material,materialA,'Independent object state must not recreate structure materials');
 updateHospitalModule(a.root,a.item);stepHospitalModule(a.root,1);
 assert.equal(maskA.intact(worldA),true);assert.equal(maskA.zones.length,0);assert.equal(a.chair.visible,true);
 assert.equal(a.wall.geometry,geometryA);assert.equal(a.wall.material,materialA);assert.equal(a.wall.material.map,image);
 let sourceDisposals=0,cloneDisposals=0;
 for(const resource of [geometry,original,image])resource.addEventListener('dispose',()=>sourceDisposals++);
 materialA.addEventListener('dispose',()=>cloneDisposals++);
 const siblingTree=maskB.tree;
 disposeHospitalModule(a.root);disposeHospitalModule(a.root);
 assert.equal(a.wall.material,pristine,'Disposal must restore each original material binding before detaching the clone');
 assert.equal(cloneDisposals,1);assert.equal(sourceDisposals,0,'Shared original resources must survive a module disposal');
 assert.equal(a.root.parent,null);assert.equal(a.root.children.length,0);assert.equal(a.root.userData.hospitalStructureMask,null);
 assert.equal(maskB.tree,siblingTree);assert.equal(maskB.intact(worldB),true);assert.notEqual(b.wall.material,original);
 updateHospitalModule(a.root,damaged);assert.equal(a.root.userData.hospitalStructureMask,null,'A disposed module cannot be revived by a late snapshot');
 disposeHospitalModule(b.root);assert.equal(sourceDisposals,0);geometry.dispose();original.dispose();image.dispose();
}

// Exercise the actual asynchronous original GLB loader with one shared
// source. A removed visit must never attach its late clone; an active visit
// must apply the latest damage snapshot, not the item captured at creation.
{
 const floats=new Float32Array([-.5,0,0,.5,0,0,0,1,0]);
 const gltf={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'original-wall',mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:floats.byteLength}],bufferViews:[{buffer:0,byteOffset:0,byteLength:floats.byteLength}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-.5,0,0],max:[.5,1,0]}]};
 const json=Buffer.from(JSON.stringify(gltf)),jsonChunk=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(jsonChunk);
 const glb=Buffer.alloc(28+jsonChunk.length+floats.byteLength);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(jsonChunk.length,12);glb.writeUInt32LE(0x4e4f534a,16);jsonChunk.copy(glb,20);
 const binaryAt=20+jsonChunk.length;glb.writeUInt32LE(floats.byteLength,binaryAt);glb.writeUInt32LE(0x004e4942,binaryAt+4);Buffer.from(floats.buffer).copy(glb,binaryAt+8);
 let finish,start;const body=new Promise(resolve=>finish=resolve),requested=new Promise(resolve=>start=resolve),requests=[];
 const oldFetch=globalThis.fetch,oldWindow=globalThis.window;
 globalThis.window={};globalThis.fetch=async url=>{
  requests.push(url);
  if(url.endsWith('/manifest.json'))return {ok:true,json:async()=>({files:[{file:'hospital-reception-png.glb',sha256:'b'.repeat(64),bytes:glb.length}]})};
  start();return {ok:true,arrayBuffer:async()=>{await body;return glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength);}};
 };
 const item=(id,x)=>({id,asset:'hospital-reception',hash:'b'.repeat(64),position:[x,.12,0],parts:[],structureParts:[{id:id+':structure-0',hp:100,stage:0,solid:true,hospitalDamage:true,hospitalStructure:true,bounds:[[x-.5,.12,-.05],[1,1,.1]],pieces:[{bounds:[[x-.5,.12,-.05],[1,1,.1]]}]}]});
 let gone,live,sibling;
 try{
  const liveItem=item('hospital-module:active',10);
  gone=createHospitalModule(item('hospital-module:gone',0),[0,0,0]);live=createHospitalModule(liveItem,[0,0,0]);sibling=createHospitalModule(item('hospital-module:sibling',20),[0,0,0]);
  await requested;disposeHospitalModule(gone);
  updateHospitalModule(live,{...liveItem,structureParts:liveItem.structureParts.map(p=>({...p,hp:0,stage:4}))});
  assert.equal(live.children.length,0);assert.equal(live.userData.hospitalStructureMask,null);
  finish();await Promise.all([gone.userData.hospitalReady,live.userData.hospitalReady,sibling.userData.hospitalReady]);
  assert.equal(requests.filter(url=>url.includes('.glb')).length,1,'Original module bytes must remain shared across live instances');
  assert.equal(gone.children.length,0);assert.equal(gone.userData.hospitalStructureMask,null);assert.equal(gone.userData.modelError,undefined);
  assert.ok(live.children.length>0&&sibling.children.length>0);assert.equal(live.userData.modelError,undefined);assert.equal(sibling.userData.modelError,undefined);
  assert.equal(live.userData.hospitalStructureMask.intact(new THREE.Vector3(10,.5,0)),false,'Late completion must honor the latest snapshot damage');
  assert.equal(sibling.userData.hospitalStructureMask,null,'No damage shader on the intact sibling');
  assert.ok(sibling.userData.hospitalStructureMeshes.length>0&&sibling.userData.hospitalStructureMeshes.every(m=>m.visible));
 }finally{
  finish();for(const root of [gone,live,sibling])if(root)disposeHospitalModule(root);
  globalThis.fetch=oldFetch;if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;
 }
}
console.log('Hospital module structure: original material isolation, furniture/door exclusions, world-coordinate damage, exact repair, unchanged-state reuse and late-load disposal passed');
