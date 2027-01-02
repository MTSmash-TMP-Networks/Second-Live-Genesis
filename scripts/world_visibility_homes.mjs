// Exercise the actual built assets, e.g.
// node scripts/world_visibility_homes.mjs /path/to/polyhaven/world-models
import {resolve,basename} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';

const folder=process.argv[2];
if(!folder)throw Error('Provide converted world-models directory');
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
import * as THREE from 'three';

import {HomeExtensions} from './web/engine/home_extensions.js';
import {configureModelTextureCompression,modelTextureStats} from './web/engine/model_texture_loader.js';
window.run=async ({compressed,preview})=>{
 const renderer=new THREE.WebGLRenderer({antialias:preview,preserveDrawingBuffer:preview}),scene=new THREE.Scene();
 if(compressed)configureModelTextureCompression(renderer);
 renderer.setSize(preview?1050:240,preview?700:160);
 document.body.appendChild(renderer.domElement);
 scene.background=new THREE.Color(0xb9d8e9);
 const sun=new THREE.DirectionalLight(0xffefd8,2.1);
 sun.position.set(6,9,5);
 const grass=new THREE.Mesh(new THREE.PlaneGeometry(130,130),new THREE.MeshStandardMaterial({color:0x72925a}));
 grass.rotation.x=-Math.PI/2;
 if(preview){
  renderer.shadowMap.enabled=true;sun.castShadow=true;grass.receiveShadow=true;
  sun.shadow.mapSize.set(1024,1024);sun.shadow.normalBias=.012;
 }
 scene.add(new THREE.HemisphereLight(0xfffaf0,0x939695,1.8),sun,grass);
 const view=new HomeExtensions(scene,{value:0});
 const camera=new THREE.PerspectiveCamera(48,1.5,.025,340);
 const check=(v,msg)=>{if(!v)throw Error(msg);};
 const row={id:'annex:test',home:'test',center:[0,0],out:[0,1],phase:'base'};
 view.sync([row]);
 await view.ready;
 if(view.error)throw view.error;
 let last,peakCalls=0,peakTriangles=0;
 for(const phase of ['base','walls','roof','done']){
  row.phase=phase;view.sync([row]);
  const group=view.rows.get(row.id);
  check(group&&(!last||!last.parent),'Old phase still attached');
  last=group;
  check(!!group.getObjectByName('annex-bed')===(phase==='done'),'Unexpected furniture');
  check(!!group.getObjectByName('annex-scaffold')===(phase!=='done'),'Scaffold mismatch');
  for(let i=0;i<9;i++){
   camera.position.set(4,3.8,8.6+i*25);camera.lookAt(0,1.95,0);
   view.update(camera.position,130);renderer.render(scene,camera);
   const {calls,triangles}=renderer.info.render;
   peakCalls=Math.max(peakCalls,calls);peakTriangles=Math.max(peakTriangles,triangles);
   check(group.visible===(i<=5),'Bad distance culling');
   view.sync([structuredClone(row)]);
   check(view.rows.get(row.id)===group,'Rebuilt on movement');
  }
 }
 const hits=x=>new THREE.Raycaster(new THREE.Vector3(x,1.4,3),new THREE.Vector3(0,0,-1),0,2).intersectObject(last);
 check(!hits(1).length&&hits(1.7).length,'Doorway and server aperture disagree');
 check(peakCalls>1&&peakCalls<50&&peakTriangles<120000,'Housing budget exceeded');
 camera.position.set(4,3.8,8.6);camera.lookAt(0,1.95,0);view.update(camera.position);
 renderer.render(scene,camera);
 check(renderer.getContext().getError()===0,'WebGL error');
 const stats=modelTextureStats();check(!stats.failures && stats.compressed+stats.png===10,'Unexpected format retry');
 view.sync([]);view.dispose();
 check(!last.parent&&!view.rows.size,'Scene resources retained');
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
  const result=await page.evaluate(data=>window.run(data), {compressed,preview:!!process.argv[3]&&!compressed});
  if(process.argv[3]&&!compressed)await page.locator('canvas').screenshot({path:process.argv[3]});
  assert.deepEqual(errors,[]);
  assert.equal(models.length,10);assert.equal(new Set(models).size,10);
  console.log('Original residential modules, 36 camera steps',result);
  await page.close();
 }
}finally{await browser.close();}
