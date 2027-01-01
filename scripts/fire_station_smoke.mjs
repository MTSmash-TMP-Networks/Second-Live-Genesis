import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {pathToFileURL} from 'node:url';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const fixtures=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import json
from fire_station import station_at,fire_solids
print(json.dumps([dict(site=s,parts=list(fire_solids(s))) for s in (station_at(132),station_at(138,1))]))
`],{encoding:'utf8'}));
const path=mkdtempSync(join(tmpdir(),'fire-station-'));
try{
 const file=join(path,'test.mjs');
 await build({stdin:{resolveDir:process.cwd(),contents:`
 import assert from 'node:assert/strict';
 import * as THREE from 'three';
 import {FireStationView,fireStationSolids} from './web/engine/fire_station.js';
 globalThis.document={createElement:()=>({getContext:()=>({fillRect(){},fillText(){}})})};
 export function run(fixtures){
  const scene=new THREE.Scene(),view=new FireStationView(scene);
  for(const {site,parts} of fixtures){
   assert.deepEqual(fireStationSolids(site),parts);
   view.set(site);
   assert.equal(view.root.rotation.y,site.yaw);
   scene.updateMatrixWorld(true);
   const p=view.root.localToWorld(new THREE.Vector3(6,.06,5.5));
   assert.ok(p.distanceTo(new THREE.Vector3(...site.entrance))<1e-8);
   view.update(1000,{x:p.x,y:1.6,z:p.z},new Map(),100,0);
   assert.equal(view.open,1);
   view.update(3000,{x:p.x,y:1.6,z:p.z+20},new Map(),100,0);
   assert.equal(view.open,0);
   view.update(4000,{x:p.x+300,y:1.6,z:p.z},new Map(),100,0);
   assert.equal(view.root.visible,false);
  }
  view.clear();assert.equal(scene.children.length,0);
 }
 `},outfile:file,bundle:true,platform:'node',format:'esm'});
 const {run}=await import(pathToFileURL(file));
 run(fixtures);
 console.log('Original and east-facing station: exact server collision, model rotation, doors, distance culling and cleanup.');
}finally{rmSync(path,{recursive:true,force:true});}
