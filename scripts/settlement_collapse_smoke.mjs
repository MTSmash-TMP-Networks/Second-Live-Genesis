// Run from the repository root with esbuild, Three and playwright-core.
// Optionally pass the normalized PNG hospital GLB as argv[2] for the asset check.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
 import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
 import {burnedPlot,VillageDamageMask,VillageRubble,villageFaces} from './web/engine/village_damage.js';
 import {ServiceModelDamage} from './web/engine/service_model_damage.js';
 import {setDebrisWorld} from './web/engine/debris_physics.js';
 const check=(v,why)=>{if(!v)throw Error(why);};
 const scene=new THREE.Scene();
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 renderer.setSize(560,350);document.body.appendChild(renderer.domElement);
 scene.background=new THREE.Color(0x9cb8dc);
 const sun=new THREE.DirectionalLight(0xfff0d7,2.4);sun.position.set(6,9,3);
 scene.add(sun,new THREE.HemisphereLight(0xd0e7ff,0xd3cdb3,1.7));
 const camera=new THREE.PerspectiveCamera(54,1.6,.08,350);
 const draw=()=>renderer.render(scene,camera);
 let samples=0;
 setDebrisWorld(scene,()=>{samples++;return {floor:0};});
 window.checkRim=()=>{
  const row={id:'house',kind:'house',bounds:[[-4,0,-3],[8,7,6]],damage:{}};
  const mask=new VillageDamageMask(row,{nativeOnly:true});
  check(!mask.rim,'no undamaged cut');
  const cell=villageFaces(row)[2].parts[12].index;
  mask.update({...row,damage:{[cell]:4}});
  scene.add(mask.cuts);camera.position.set(-11,3,0);camera.lookAt(0,3,0);
  check(mask.rim?.geometry.attributes.position.count>0&&mask.cuts.visible,'missing breach thickness');
  draw();mask.update(row);
  check(!mask.rim&&!mask.cuts.visible,'rim not released on repair');mask.dispose();
  const chips=new VillageRubble(scene);
  chips.spawn({bounds:[[0,1.7,0],[1,.3,1]]});
  for(let i=0;i<60;i++)chips.step(1/60);
  check(samples>=300,'no world contacts');
  for(let i=0;i<8;i++)chips.spawn({windowPane:true,bounds:[[0,1.7,0],[1,.3,1]]});
  chips.step(1/60);
  check(scene.children.filter(n=>n.name==='Village debris').length===2&&chips.items.length===80,'debris budget');
  draw();chips.clear();
  check(!scene.getObjectByName('Village debris'),'debris left after scene reset');samples=0;
 };
 let plot,model,shell,initial,row,base,release;
 window.prepare=async id=>{
  if(id==='hospital')model=(await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/model.glb')).scene;
  else{
   model=new THREE.Group();
   const box=new THREE.Mesh(new THREE.BoxGeometry(8,7,6),new THREE.MeshStandardMaterial({color:0xbeb98d}));
   box.position.y=3.5;model.rotation.y=Math.PI/2;model.add(box);
  }
  scene.add(model);model.position.set(24,.035,11);
  const box=new THREE.Box3().setFromObject(model),s=box.getSize(new THREE.Vector3()),c=box.getCenter(new THREE.Vector3());
  camera.position.copy(c).add(new THREE.Vector3(s.x*.73,s.y*.32,s.z+Math.max(s.x,s.y)));
  camera.lookAt(c);
  row={id,bounds:[box.min.toArray(),s.toArray()]};
  if(id==='house'||id==='shop'){
   const mask=new VillageDamageMask(row,{nativeOnly:true}),detach=mask.attach(model,true);
   mask.update({...row,damage:{[villageFaces(row)[2].parts[12].index]:4}});
   release=()=>{detach();mask.dispose();};
  }else{
   const mask=new ServiceModelDamage(model,id);
   release=()=>mask.dispose();
  }
  draw();base={...renderer.info.memory};
  const begin=performance.now();
  plot=burnedPlot(row,true,model);
  const elapsed=performance.now()-begin;
  scene.add(plot.root);model.visible=false;
  shell=plot.root.getObjectByName('Structural fall '+id);
  check(shell&&shell.children.length<=9,'unbounded or absent structural fall');
  let frames=0,worst=0;
  while(shell.getObjectByName('Settling shell')&&frames<40){
   const start=performance.now();
   plot.step(1/60);
   worst=Math.max(worst,performance.now()-start);frames++;
  }
  check(shell.children.length<=9&&!shell.getObjectByName('Settling shell'),'timely handoff to bounded collapse geometry');
  const meshes=shell.children.filter(o=>o.name==='Falling cladding');
  const triangles=meshes.reduce((n,m)=>n+m.geometry.attributes.position.count/3,0);
  check(triangles>=12&&triangles<=26000,'face budget');
  check(meshes.every(m=>m.geometry.attributes.priorPosition),'damage coordinates lost');
  initial=meshes[0].geometry.attributes.position.array.slice();draw();
  return {id,triangles,frames,worst,ms:elapsed};
 };
 window.tick=()=>{
  for(let i=0;i<60;i++)plot.step(1/60);
  draw();
  const p=shell.getObjectByName('Falling cladding').geometry.attributes.position;
  check(samples>0&&p.array.every(Number.isFinite)&&initial.some((v,i)=>Math.abs(v-p.array[i])>.15),'static/invalid fragments');
  check(renderer.getContext().getError()===0,'WebGL');
 };
 window.finish=()=>{
  plot.step(10);
  check(!shell.parent&&plot.root.children.length===2,'temporary meshes still present');
  plot.dispose();plot.dispose();model.visible=true;draw();
  check(renderer.info.memory.geometries===base.geometries&&renderer.info.memory.textures===base.textures,'GPU leak');
  plot=burnedPlot(row,false,model);
  check(!plot.root.getObjectByName('Structural fall '+row.id),'replayed collapse');plot.dispose();
  plot=burnedPlot(row,true,model);plot.step(.6);plot.dispose();
  check(!plot.root.children.length,'interrupted collapse cleanup');
  release();model.removeFromParent();samples=0;
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:560,height:350}}),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.route('http://localhost/**',r=>r.request().url().endsWith('/model.glb')?
  r.fulfill({path:resolve(process.argv[2])}):r.fulfill({contentType:'text/html',body:'<style>body{margin:0}</style>'}));
 await page.goto('http://localhost/');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.evaluate(()=>window.checkRim());
 for(const key of ['house','shop','workshop','fuel',...(process.argv[2]?['hospital']:[])]){
  console.log(await page.evaluate(k=>window.prepare(k),key));
  if(process.env.SETTLEMENT_PREVIEWS)await page.screenshot({path:resolve(process.env.SETTLEMENT_PREVIEWS,key+'-first.jpg')});
  await page.evaluate(()=>window.tick());
  if(process.env.SETTLEMENT_PREVIEWS)await page.screenshot({path:resolve(process.env.SETTLEMENT_PREVIEWS,key+'-fall.jpg')});
  await page.evaluate(()=>window.finish());
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();}
