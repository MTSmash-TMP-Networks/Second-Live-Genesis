import assert from 'node:assert/strict';
import * as THREE from 'three';
import {hiddenCabinRigs,withHiddenWorldMatrices,withOffscreenShadowCasters} from '../web/engine/world_render_pass.js';

const scene=new THREE.Scene(),traffic={cars:new Map()},hidden=[],rigs=[];
scene.matrixAutoUpdate=false;
scene.userData.worldShadowPending=false;
function rig(parent,visible=false){
 const root=new THREE.Group(),bones=[];
 parent.add(root);root.visible=visible;
 for(let i=0;i<52;i++){
  const bone=new THREE.Bone();
  bone.position.set(i*.007,.01,-.02);
  (i?bones[Math.floor((i-1)/2)]:root).add(bone);bones.push(bone);
 }
 const mesh=new THREE.SkinnedMesh();
 root.add(mesh);mesh.bind(new THREE.Skeleton(bones));
 rigs.push({root,bones,mesh});return root;
}
for(let i=0;i<25;i++){
 const actor=rig(scene,i>=15);
 actor.worldActorCull=true;
 if(!actor.visible)hidden.push(actor);
}
for(let i=0;i<12;i++){
 const root=new THREE.Group();scene.add(root);
 traffic.cars.set(i,{root,driver:rig(root,i>=8)});
}
const bus=traffic.cars.get(2),car=traffic.cars.get(3);
bus.busRiders=[{root:rig(bus.root)},{root:rig(bus.root,true)},{}];
car.passenger=rig(car.root);car.escort=rig(car.root);
for(const service of ['medical','service']){
 const truck=new THREE.Group();scene.add(truck);traffic[service]={truck,driver:rig(truck)};
}
const fitting=traffic.cars.get(0).driver,transferred=traffic.cars.get(1).driver;
fitting.userData.vehicleSeatPending={};
scene.add(transferred);
const cabins=hiddenCabinRigs(traffic);
assert.equal(cabins.length,11);
assert(!cabins.includes(fitting)&&!cabins.includes(transferred)&&!cabins.includes(bus.busRiders[1].root));
scene.updateMatrixWorld(true);
const actor=hidden[0],driver=car.driver,custom=driver.updateMatrixWorld.bind(driver);
driver.updateMatrixWorld=custom;
const sun={shadow:{autoUpdate:false,needsUpdate:false}};
let shadowCheck=()=>{};
const map={render(lights,source){if(source===scene)shadowCheck();}};
const nativeShadow=map.render;
function render(draw){
 return withHiddenWorldMatrices([hiddenCabinRigs(traffic)],()=>
  withOffscreenShadowCasters({shadowMap:map},scene,hidden,()=>{
   scene.updateMatrixWorld();
   if(draw)draw();
   map.render([sun],scene);
  }));
}
function move(frame){
 for(const {root,bones} of rigs){
  root.position.x=frame*.125;bones[7].rotation.z=.002*frame;
 }
 car.root.position.z=-frame*.1;
 car.root.rotation.y=.005*frame;
}
let visits=0;
const probe=[...hidden,...cabins].map(root=>root.children[0]);
for(const bone of probe){
 const native=bone.updateMatrixWorld;
 bone.updateMatrixWorld=function(force){visits++;native.call(this,force);};
}
for(let i=1;i<=60;i++){move(i);render();}
assert.equal(visits,0);
assert.equal(fitting.matrixWorld.elements[12],7.5);
assert.equal(transferred.matrixWorld.elements[12],7.5);
assert.equal(driver.updateMatrixWorld,custom);
assert(!Object.hasOwn(actor,'updateMatrixWorld'));

// A light can be invalidated between updating the camera list and the
// shadow pass. Both late changes and scheduled sun updates need current bones.
for(const scheduled of [false,true]){
 scene.userData.worldShadowPending=scheduled;
 sun.shadow.needsUpdate=scheduled;
 move(scheduled?70:65);
 shadowCheck=()=>{
  assert.equal(actor.visible,true);
  assert.equal(actor.matrixWorld.elements[12],actor.position.x);
  assert.equal(driver.visible,false);
 };
 render(()=>{sun.shadow.needsUpdate=true;});
 assert.equal(actor.visible,false);
}
assert.equal(visits,2*hidden.length);
scene.userData.worldShadowPending=false;
shadowCheck=()=>{throw Error('shadow failure');};
assert.throws(()=>render(),/shadow failure/);
assert.equal(map.render,nativeShadow);
assert.equal(driver.updateMatrixWorld,custom);
assert(!Object.hasOwn(actor,'updateMatrixWorld'));
assert.equal(actor.visible,false);
for(const bone of probe)delete bone.updateMatrixWorld;

// On reveal both the inherited vehicle transform and the current pose
// must match a full native recalculation down to every Float32 palette.
move(80);sun.shadow.needsUpdate=false;shadowCheck=()=>{};render();
for(const root of hidden.concat(cabins))root.visible=true;
const saved=hidden.splice(0);render();
const palettes=()=>rigs.map(({mesh})=>{mesh.skeleton.update();return mesh.skeleton.boneMatrices.slice();});
const shown=palettes();scene.updateMatrixWorld(true);
assert.deepEqual(shown,palettes());
console.log('Verified '+(probe.length*52*60)+' skipped bone transforms in 60 frames, exact palettes on reveal and live shadow refresh.');

if(process.argv.includes('--bench')){
 hidden.push(...saved);
 for(const root of hidden.concat(cabins))root.visible=false;
 const run=fn=>{
  const start=performance.now();
  for(let i=0;i<150;i++){move(i);fn();}
  return (performance.now()-start)/150;
 };
 const normal=()=>scene.updateMatrixWorld();
 run(normal);run(render);
 const full=[],culled=[];
 for(let i=0;i<9;i++){
  if(i%2)full.push(run(normal));
  culled.push(run(render));
  if(!(i%2))full.push(run(normal));
 }
 const median=a=>a.sort((x,y)=>x-y)[4].toFixed(3);
 console.log('Three.js matrix update median ms/frame, 25 NPCs + 12 vehicles with retained riders: '+median(full)+' -> '+median(culled));
}
