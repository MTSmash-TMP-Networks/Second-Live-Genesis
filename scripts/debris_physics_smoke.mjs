// Bundle with esbuild as for scripts/impact_fragments_smoke.mjs.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {DebrisContacts,RestingDebris,debrisEnvironment,setDebrisWorld} from '../web/engine/debris_physics.js';
import {freeNearbyObstacles,bindSceneIndex} from '../web/engine/free_world.js';

const v=(x,y,z)=>new THREE.Vector3(x,y,z);
const solver=new DebrisContacts(),scene=new THREE.Scene();
const wall={id:'w',bounds:[[0,0,-1],[.02,3,2]]};
const view={groundRows:[wall],effects:{fragmentHeight:()=>0},traffic:{cars:new Map()},debrisFrame:0};
setDebrisWorld(scene,debrisEnvironment(view,freeNearbyObstacles));
function advance(p,velocity){
 view.debrisFrame++;
 solver.begin(.05);solver.addPosition(0,p,.1,1,velocity);solver.solve(scene);
}
// One long frame spans an entire thin wall.
const p=v(-1,1,0),velocity=v(20,0,0);
advance(p,velocity);p.x=.8;advance(p,velocity);
assert.ok(p.x<-.099&&velocity.x<0,'tunnelling through wall');
wall.collisionInactive=true;
p.x=.8;advance(p,velocity);assert.equal(p.x,.8,'inactive wall');
const car=new THREE.Group();car.position.set(1.95,0,0);
view.traffic.cars.set(3,{root:car,row:{width:1.9,length:4,height:1.4}});
velocity.x=14;p.x=1.95;advance(p,velocity);
assert.ok(p.x<1&&velocity.x<0,'no vehicle rebound');
car.position.z=20;
p.x=1.95;advance(p,velocity);assert.equal(p.x,1.95);
solver.clear();
const a=v(-.05,4,0),b=v(.05,4,0),va=v(1,0,0),vb=v(-1,0,0);
solver.begin(1/60);
solver.addPosition('a',a,.23,1,va);
solver.addPosition('b',b,.23,1,vb);
solver.solve(scene);
assert.ok(a.x<-.18&&b.x>.18&&va.x<0&&vb.x>0,'pair contact across bucket boundary');
const ma=new THREE.Matrix4().makeTranslation(3,3,3),mb=ma.clone();
solver.begin(.04);solver.add(0,ma,.7,.1);solver.add(1,mb,.4,1);solver.solve(scene);
assert.ok(Math.abs(ma.elements[12]-3)<Math.abs(mb.elements[12]-3),'inverse mass');
assert.ok(Math.abs(ma.elements[12]-mb.elements[12])>.8,'coincident centres');
solver.clear();
// Service rubble reuses immutable slots under the same mask as its building.
const pile={id:'rubble:hospital:0',kind:'rubble',bounds:[[1,0,1],[2,1,1]],hp:100,rubbleFor:'hospital'};
const base={version:1,cellSize:8,epoch:1,count:1,buildings:[pile],cells:{'0:0':[0]}};
const state={blocks:[],scenery:[],collisionPacket:base};
assert.ok(bindSceneIndex(state));assert.ok(state.obstacles[0].collisionInactive);
state.collisionPacket={...base,epoch:2,inactiveServices:['hospital']};
assert.ok(bindSceneIndex(state));assert.equal(state.obstacles[0],pile);
state.collisionPacket={...base,epoch:3};assert.ok(bindSceneIndex(state));
assert.ok(state.obstacles[0].collisionInactive&&!pile.collisionInactive);
const debris=new RestingDebris(scene);
assert.ok(debris.sync([pile]));assert.equal(debris.mesh.count,24);
assert.ok(debris.mesh.instanceMatrix.array.every(Number.isFinite));
assert.equal(debris.sync([structuredClone(pile)]),false);
assert.ok(debris.sync([]));assert.equal(scene.children.length,0);
console.log('Debris contacts with other fragments, thin walls and moving vehicles, service masks and cleanup verified');
