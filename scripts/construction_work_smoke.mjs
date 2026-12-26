// Run bundled with esbuild in ESM mode. Positions use metres in world space.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {ConstructionWorkView} from '../web/engine/construction_work.js';

const scene=new THREE.Scene();
const parts=[];
const floors=[.015,3.98,7.44,11.05,14.68,18.12],cols=[-10.94,-5.22,.74,6.82,12.65];
for(let r=0;r<5;r++)for(let j=0;j<4;j++){
 if(r===0&&j===1)continue;
 const left=cols[j],bottom=floors[r]+.015,w=cols[j+1]-cols[j],h=floors[r+1]-floors[r];
 for(const [kind,y,size] of [['wall',bottom,.78],['window',bottom+.78,h-1.27],['wall',bottom+h-.49,.49]]){
  const stage=2*r+(kind==='wall'?1:2);
  parts.push({kind,bounds:[[left,y,kind==='wall'?8.32:8.39],[w,size,kind==='wall'? .24 : .12]],stage});
 }
}
parts.push({kind:'roof',bounds:[[.70,18.135,-3.25],[12.30,.2,11.95]],stage:11});
const equipment=[{kind:'crane',position:[-6.3,.018,14.7],yaw:Math.PI/2},{kind:'mixer',position:[4.7,.018,14.7],yaw:Math.PI/2}];
const state={stage:11,total:11,active:false,progress:1,parts,equipment,bounds:[[-16.3,0,-15],[46,24,36]]};
const view=new ConstructionWorkView(scene);
view.sync(state);view.update({x:1,z:38},2200,140);
assert.equal(scene.children.length,1);
assert.ok(view.root.getObjectByName('crane')&&view.root.getObjectByName('mixer'));
assert.equal(view.shell.children.length,3,'batches by finish, independent of storey count');
const triangles=view.shell.children.reduce((sum,m)=>sum+m.geometry.index.count/3,0);
assert.ok(triangles<9000,'bounded facade budget: '+triangles);
const cast=(x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,15),new THREE.Vector3(0,0,-1)).intersectObject(view.shell,true);
const entry=(cols[1]+cols[2])*.5;
assert.equal(cast(entry,1.5).length,0,'clear entrance');
assert.equal(cast(entry,4.2)[0].object.name,'Site masonry');
assert.equal(cast(entry+.5,5.3)[0].object.name,'Site glazing');
assert.ok(new THREE.Raycaster(new THREE.Vector3(6,23,4),new THREE.Vector3(0,-1,0)).intersectObject(view.shell,true).length,'roof installed');
const initial=[...view.shell.children],crane=view.root.getObjectByName('crane');
view.sync(structuredClone({...state,progress:.1}));
assert.equal(view.root.getObjectByName('crane'),crane);
assert.ok(initial.every((m,i)=>m===view.shell.children[i]),'progress and duplicate snapshots reuse all finishes');
view.update({x:300,z:-300},5700,60);
assert.ok(!view.root.visible);
view.update({x:0,z:30},5910,100,{cover:.82});
assert.ok(view.root.visible);assert.equal(view.snow.value,.82);
let released=0;
for(const mesh of initial)mesh.geometry.addEventListener('dispose',()=>released++);
view.sync({...state,stage:1,active:true,progress:.34,parts:parts.filter(p=>p.stage===1)});
assert.equal(released,3);
assert.equal(cast(3,1.6).length,0,'no early windows');
assert.ok(cast(3,.8).length,'ground floor masonry');
view.sync({...state,stage:2,active:true,progress:.5,parts:parts.filter(p=>p.stage<=2)});
assert.equal(cast(3,1.6)[0].object.name,'Site glazing');
view.sync({...state,parts:[],equipment:[]});
assert.equal(view.shell.children.length,0,'no suspended facade after structural loss');
assert.ok(!view.root.getObjectByName('Construction fleet'));
let materials=0;
for(const m of Object.values(view.materials))m.addEventListener('dispose',()=>materials++);
view.clear();view.clear();
assert.equal(scene.children.length,0);assert.equal(materials,3);
view.sync(state);assert.equal(view.shell.children.length,3);
view.sync(null);assert.equal(scene.children.length,0);
console.log('Construction stages, clear entrance, glazing, roof, vehicle lifetime, visibility and disposal passed:',triangles,'triangles');
