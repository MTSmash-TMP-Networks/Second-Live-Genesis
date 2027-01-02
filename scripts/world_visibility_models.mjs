// Exercise the actual built assets, e.g.
// node scripts/world_visibility_models.mjs /path/to/polyhaven/world-models
import {execFileSync} from 'node:child_process';
import {resolve,basename} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';

const folder=process.argv[2];
if(!folder)throw Error('Provide converted world-models directory');
const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import tempfile,json
from free_world import FreeWorld
with tempfile.TemporaryDirectory() as path:
    w=FreeWorld(path,lambda:100.,wall=lambda:0.)
    try:
        snap=w.window_snapshot()
        print(json.dumps(dict(rows=[r for r in snap['scenery'] if r['kind'] in ('park','transit-stop')],
                              site=snap['terrain']['frontier']['sites']['power'])))
    finally:w.stop_simulation()
`]));
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
import * as THREE from 'three';
import {PublicParks} from './web/engine/public_parks.js';
import {PowerPlantView} from './web/engine/power_plant.js';
import {configureModelTextureCompression,modelTextureStats} from './web/engine/model_texture_loader.js';
window.run=async ({rows,site,compressed})=>{
 const renderer=new THREE.WebGLRenderer(),scene=new THREE.Scene(),root=new THREE.Group(),snow={value:0};
 if(compressed)configureModelTextureCompression(renderer);
 renderer.setSize(240,135);
 scene.add(root,new THREE.HemisphereLight(0xfffaf0,0x69716a,1.66));
 const view=new PublicParks(root,snow),plant=new PowerPlantView(scene,snow);
 const camera=new THREE.PerspectiveCamera(65,240/135,.025,340);
 const check=(v,msg)=>{if(!v)throw Error(msg);};
 view.set(rows);plant.set(site);
 const bench='park-west:bench-0',stop='bus-stop-hotel:shelter';
 view.setDamage({[bench]:0,[stop]:0});
 await Promise.all([view.parkReady,plant.ready]);
 if(view.parkError||plant.error)throw view.parkError||plant.error;
 const meshes=[];
 root.traverse(m=>{if(m.name.startsWith('park-')||m.name==='glass-bus-shelter')meshes.push(m);});
 const count=key=>meshes.filter(m=>m.name===key).reduce((n,m)=>n+m.count,0);
 check(count('park-bench')===3 && count('glass-bus-shelter')===32,'Late model ignored damage');
 view.setDamage({});
 check(count('park-bench')===4 && count('glass-bus-shelter')===40,'Repair incomplete');
 check(count('park-rowan')===16 && count('park-tulip-cluster')===6 && count('park-lavender-clump')===11 &&
       count('park-picnic-table')===1 && count('park-blue-hydrangea')===8,'Wrong park composition');
 const triangles=meshes.reduce((n,m)=>n+m.count*m.geometry.index.count/3,0);
 check(meshes.length===55 && triangles===175356+5*30452,'Excessive model batches');
 const poses=meshes.map(m=>[m.geometry,m.material,m.instanceMatrix.version]);
 const plantScene=plant.root.children[0];
 check(plantScene?.getObjectByName('cooling-tower')&&plantScene.getObjectByName('substation'),'Missing power station');
 let peakCalls=0,peakTriangles=0;
 for(const [x,z] of [[-80,-3],[-46,39],[50,48],[-78,232],[-3,249]]){
  camera.position.set(x,2.1,z+29);camera.lookAt(x,1.4,z);
  for(let i=0;i<18;i++){
   camera.position.z-=2;renderer.render(scene,camera);
   const {calls,triangles}=renderer.info.render;
   peakCalls=Math.max(peakCalls,calls);peakTriangles=Math.max(peakTriangles,triangles);
  }
  view.set(structuredClone(rows));plant.set(structuredClone(site));
 }
 check(plant.root.children[0]===plantScene&&meshes.every((m,i)=>m.parent.parent===root&&m.geometry===poses[i][0]&&
       m.material===poses[i][1]&&m.instanceMatrix.version===poses[i][2]),'Drive caused a rebuild or reupload');
 check(peakCalls>0&&peakCalls<180&&peakTriangles<500000,'Scenery budget exceeded');
 check(renderer.getContext().getError()===0,'WebGL error');
 const stats=modelTextureStats();check(!stats.failures && stats.compressed+stats.png===10,'Unexpected format retry');
 view.set([]);plant.dispose();
 check(!root.children.length&&!view.batches.size&&!plant.root.parent,'Scene resources retained');
 renderer.dispose();
 return {peakCalls,peakTriangles,compressed:stats.compressed,png:stats.png};
};`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,
 args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 for(const compressed of [false,true]){
  const page=await browser.newPage(),models=[],errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('http://localhost/**',route=>{
   const path=new URL(route.request().url()).pathname;
   if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
   if(path.startsWith('/engine/basis/'))return route.fulfill({path:resolve('node_modules/three/examples/jsm/libs/basis',basename(path))});
   if(path.endsWith('.glb'))models.push(path);
   return route.fulfill({path:resolve(folder,basename(path))});
  });
  await page.goto('http://localhost/');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const result=await page.evaluate(data=>window.run(data),{...fixture,compressed});
  assert.deepEqual(errors,[]);
  assert.equal(models.length,10);assert.equal(new Set(models).size,10);
  console.log('Original world models, 90 camera steps',result);
  await page.close();
 }
}finally{await browser.close();}
