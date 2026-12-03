import assert from 'node:assert/strict';
import * as THREE from 'three';
import {ServiceModelDamage,ServiceDamageDebris,buildServiceDamageTree,serviceDamageTreeWear,hospitalStructureDamageZones,serviceDamageZones} from './service_model_damage.js';

const zones=Array.from({length:512},(_,i)=>({id:String(i),min:[i%16*2,Math.floor(i/16)%8*2,Math.floor(i/128)*2],
 max:[i%16*2+.7,Math.floor(i/16)%8*2+.8,Math.floor(i/128)*2+.6],wear:(i%4+1)/4}));
const tree=buildServiceDamageTree(zones);
const reference=p=>zones.reduce((wear,z)=>p.every((v,a)=>v>=z.min[a]&&v<=z.max[a])?Math.max(wear,z.wear):wear,0);
let state=43023;
const random=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};
for(let i=0;i<2500;i++){
 const p=[random()*34-1,random()*18-1,random()*10-1];
 assert.ok(Math.abs(serviceDamageTreeWear(tree,p)-reference(p))<.000001,'Spatial tree disagrees with all original damage boxes');
}
let maxVisits=0;
for(const z of zones){
 const p=z.min.map((v,a)=>(v+z.max[a])/2),stats={};
 assert.equal(serviceDamageTreeWear(tree,p,stats),z.wear);maxVisits=Math.max(maxVisits,stats.visits);
}
assert.ok(maxVisits<50,'A local hit must not scan all 512 damaged areas: '+maxVisits);
assert.equal(tree.count,1023);
const outside={};assert.equal(serviceDamageTreeWear(tree,[-10,-10,-10],outside),0);assert.equal(outside.visits,1);
const nested=buildServiceDamageTree(Array.from({length:73},(_,i)=>({min:[-i-1,-1,-1],max:[i+1,1,1],wear:i/100})));
assert.ok(Math.abs(serviceDamageTreeWear(nested,[0,0,0])-.72)<.000001,'Overlapping damage must use the strongest wear');
assert.equal(serviceDamageTreeWear(buildServiceDamageTree([]),[0,0,0]),0);

const source=new THREE.MeshStandardMaterial({color:0xc2bdb2}),model=new THREE.Mesh(new THREE.BoxGeometry(130,3,.2),source);
model.position.set(65,1.5,0);
const mask=new ServiceModelDamage(model,'hospital');
const parts=Array.from({length:60},(_,i)=>({id:'hospital:section-'+i,solid:true,hp:0,bounds:[[i*2+.7,.5,-.1],[.5,1.5,.2]]}));
mask.update(parts);
assert.equal(mask.zones.length,60,'Do not silently discard the 25th and later authoritative damage parts');
for(let i=0;i<parts.length;i++)assert.equal(mask.intact(new THREE.Vector3(i*2+.95,1,0)),false,'Visible hole missing for '+i);
const texture=mask.uniforms.serviceDamageTree.value,version=texture.version;
mask.update(structuredClone(parts));assert.equal(mask.uniforms.serviceDamageTree.value,texture);assert.equal(texture.version,version,'Repeated snapshots must not upload damage again');
const originalColor=source.color.clone();assert.ok(source.color.equals(originalColor));assert.notEqual(model.material,source);
mask.update(parts.map(p=>({...p,hp:100})));
for(let i=0;i<parts.length;i++)assert.equal(mask.intact(new THREE.Vector3(i*2+.95,1,0)),true);
mask.dispose();assert.equal(model.material,source);mask.dispose();

const structure=hospitalStructureDamageZones([{id:'room:wall',hp:0,solid:true,bounds:[[0,0,0],[4,2,1]],pieces:[
 {bounds:[[0,0,0],[1,2,1]]},{bounds:[[1,0,0],[1,2,1]]},{bounds:[[3,0,0],[1,2,1]]}
]}]);
assert.equal(structure.length,2,'Only truly adjacent original pieces may be merged');
const structural=buildServiceDamageTree(structure);
for(const x of [.5,1.5,3.5])assert.equal(serviceDamageTreeWear(structural,[x,1,.5]),1);
assert.equal(serviceDamageTreeWear(structural,[2.5,1,.5]),0,'Enclosing collision bounds must not erase a separate intact surface');

const shell=serviceDamageZones('hospital',[{id:'hospital:shell-1:storey-3',nativeShell:true,hp:0,solid:true,
 bounds:[[0,10,0],[4,3.6,1]],pieces:[{bounds:[[0,10,0],[1,3.6,1]]},{bounds:[[3,10,0],[1,3.6,1]]}]}],
 new THREE.Box3(new THREE.Vector3(0,0,0),new THREE.Vector3(4,20,1)));
const shellTree=buildServiceDamageTree(shell);
assert.equal(serviceDamageTreeWear(shellTree,[.5,11,.5]),1);
assert.equal(serviceDamageTreeWear(shellTree,[3.5,11,.5]),1);
assert.equal(serviceDamageTreeWear(shellTree,[2,11,.5]),0,'Native exterior masks must retain gaps in the measured shell');
assert.equal(serviceDamageTreeWear(shellTree,[.5,9.95,.5]),0,'Native exterior masks must not bleed onto the intact storey below');
assert.equal(serviceDamageTreeWear(shellTree,[.5,13.65,.5]),0,'Native exterior masks must not bleed onto the intact storey above');

const debrisScene=new THREE.Scene(),debris=new ServiceDamageDebris(debrisScene),part={id:'hospital:local-cell',hp:0,solid:true,bounds:[[2,12,2],[1,1,1]]};
const floor={hp:100,solid:true,bounds:[[0,10,0],[6,.1,6]]};
await debris.ready;
debris.spawn(part,[floor]);assert.equal(debris.items.length,5);assert.equal(debris.mesh.count,5);
for(let i=0;i<240;i++)debris.step(1/60);
assert.ok(debris.items.every(e=>e.position.y>=10.1&&e.position.y<10.4),'Rapier fragments settle on their actual upper-storey floor');
assert.ok(debris.items.every(e=>Math.abs(e.body.linvel().y)<.1),'Actual floor contacts settle the rigid bodies');
debris.syncSupports([{...floor,hp:0}]);
for(let i=0;i<60;i++)debris.step(1/60);
assert.ok(debris.items.every(e=>e.position.y<9),'Removing a floor wakes debris and lets it fall through the real opening');
debris.repair(part.id);assert.equal(debris.items.length,0);assert.equal(debris.mesh.count,0);
const wall={id:'hospital:wall',hp:75,solid:true,bounds:[[3,10.1,0],[.15,3,6]],impact:{point:[3,11.2,2.5],direction:[1,0,0],strength:1}};
debris.spawn(wall,[floor,wall]);assert.equal(debris.items.length,3,'A partial bullet hit releases chips immediately');
assert.ok(debris.items.every(e=>e.position.distanceTo(new THREE.Vector3(...wall.impact.point))<.2),'Fragments start at the actual server-confirmed contact');
for(const e of debris.items)e.body.setLinvel({x:4,y:0,z:0},true);
for(let i=0;i<45;i++)debris.step(1/60);
assert.ok(debris.items.every(e=>e.position.x<3),'Remaining original wall collision stops fragments');
debris.repair(wall.id);
for(let i=0;i<30;i++)debris.spawn({...part,id:'cell-'+i},[floor]);
assert.equal(debris.items.length,80,'A simultaneous destructive impact has a fixed fragment budget');
assert.equal(debrisScene.children.length,1,'All service debris shares one instanced draw');
for(let i=0;i<145;i++)debris.step(.05);
assert.equal(debris.items.length,0,'Fragments expire; no permanent simulation workload remains');
debris.dispose();assert.equal(debrisScene.children.length,0);debris.dispose();
source.dispose();model.geometry.dispose();
console.log('Complete service/hospital damage: 60 retained parts, 512 spatial regions, overlapping wear, exact piece gaps, cache reuse and safe restoration passed; maximum local BVH visits '+maxVisits);
