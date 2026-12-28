// Run from the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {TownGrowthView} from './web/engine/town_growth.js';
 import {VillageView} from './web/engine/village.js';
 const check=(v,why)=>{if(!v)throw Error(why);};
 const scene=new THREE.Scene(),view=new TownGrowthView(scene);
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 renderer.setSize(736,414);
 document.body.appendChild(renderer.domElement);
 scene.background=new THREE.Color(0x9cb8dc);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(90,90),new THREE.MeshStandardMaterial({color:0x738b4b}));
 ground.rotation.x=-Math.PI/2;
 const sun=new THREE.DirectionalLight(0xfff0d7,2.4);
 sun.position.set(6,9,3);
 scene.add(ground,sun,new THREE.HemisphereLight(0xd0e7ff,0xd3cdb3,1.7));
 const camera=new THREE.PerspectiveCamera(54,736/414,.08,120);
 const roads=[{x:8,z:-9,w:14,d:5,kind:'street'},{x:7.6,z:0,w:5,d:12,kind:'street'}];
 const native={id:'a',side:1,bounds:[[-8.4,0,-3.6],[8.4,7.27,7.2]],entryZ:2.2,roads,wood:8,roadCount:1};
 const right={...native,id:'b',side:-1,bounds:[[18,0,-3],[8,6.27,6]],entryZ:1.75};
 window.renderStage=phase=>{
  const lot={...native,phase};
  const old=view.lots.get(lot.id);
  let disposed=0;
  old?.geometry.addEventListener('dispose',()=>disposed++);
  view.sync([lot,{...right,phase}]);
  if(old)check(!old.parent&&disposed===1,'detached previous stage');
  const current=view.lots.get(lot.id);
  view.sync([{...lot,progress:.4},{...right,phase}]);
  check(view.lots.get(lot.id)===current,'timer should not rebuild lot');
  check(view.lots.size===2,'second house');
  view.update({x:-250,y:0,z:100},0,40);
  check(!current.visible,'distance culling');
  view.update({x:2,y:0,z:2},0,60,{cover:.6,wetness:.4});
  check(view.snow.value===.6&&current.material.roughness<.8,'weather');
  view.update({x:2,y:0,z:2},1,60);
  check(current.visible,'nearby plot');
  for(const mesh of view.lots.values()){
   const geometry=mesh.geometry;
   check(geometry.index.count>3&&geometry.index.count<45000,'triangle budget');
   for(const attribute of Object.values(geometry.attributes))check(attribute.array.every(Number.isFinite),'finite coordinates');
   check(geometry.index.array.every(i=>i<geometry.attributes.position.count),'valid indices');
   if(phase==='done'||phase==='garden'){
    const p=geometry.attributes.position,entry=mesh===current?native.entryZ:right.entryZ;
    for(let i=0;i<p.count;i++){
     if(p.getY(i)>.05)check(Math.abs(p.getZ(i)-entry)>=1,'entrance clearance');
     check(p.getX(i)>=0&&p.getX(i)<=5,'front garden footprint');
    }
   }
  }
  if(phase==='done'||phase==='garden'){
   camera.position.set(7.7,3.18,3.65);camera.lookAt(2.6,.33,-.55);
  }else if(phase==='road'){
   camera.position.set(13,8,7);camera.lookAt(3,.25,-.2);
  }else{
   camera.position.set(12.5,6.9,8.35);camera.lookAt(-1.6,2.15,0);
  }
  renderer.render(scene,camera);
  check(renderer.info.render.calls<=3,'one draw per project');
  check(renderer.getContext().getError()===0,'WebGL');
  return current.geometry.index.count/3;
 };
 let village;
 window.rebuild=phase=>{
  if(!village){
   village=new VillageView(scene,{deferModels:true});
   village.set([native,right].map(lot=>({...lot,kind:'house',hp:0,damage:{'-1':4}})),[]);
   check(view.lots.get('a').userData.phase==='done','existing garden');
  }
  const entry=village.buildings.get('a'),ruin=entry.ruin.root,garden=view.lots.get('a');
  const site={id:native.id,bounds:native.bounds,entryZ:native.entryZ,side:native.side,phase};
  const old=entry.worksite;
  let disposed=0;
  old?.geometry.addEventListener('dispose',()=>disposed++);
  old?.material.addEventListener('dispose',()=>disposed++);
  village.syncRebuild(site);
  const mesh=entry.worksite;
  if(old)check(!old.parent&&disposed===2,'dispose previous worksite');
  village.set([...village.buildings.values()].map(e=>({...e.row})),[]);
  village.syncRebuild({...site});
  check(mesh===entry.worksite&&entry.ruin.root===ruin&&garden===view.lots.get('a'),'reuse worksite, debris and garden');
  check(ruin.visible===(phase==='clear'),'rubble while clearing only');
  village.updateRange({x:-250,y:0,z:100},40);
  check(!mesh.visible&&!ruin.visible,'cull worksite');
  village.updateRange({x:2,y:0,z:2},60);
  check(mesh.visible&&ruin.visible===(phase==='clear'),'culling preserves stage');
  const geometry=mesh.geometry;
  geometry.computeBoundingBox();
  check(geometry.boundingBox.max.x<=0,'workers and established garden remain clear');
  check(geometry.index.count>3&&geometry.index.count<45000,'rebuild triangle budget');
  for(const a of Object.values(geometry.attributes))check(a.array.every(Number.isFinite),'finite worksite');
  camera.position.set(12.5,6.9,8.35);camera.lookAt(-1.6,2.15,0);
  renderer.render(scene,camera);
  check(renderer.getContext().getError()===0,'rebuild WebGL');
 };
 window.finish=()=>{
  const a=village.buildings.get('a'),b=village.buildings.get('b');
  const site={...right,phase:'frame'};
  village.syncRebuild(site);
  check(!a.worksite&&a.ruin.root.visible&&!b.ruin.root.visible,'crew moves to another ruin');
  check(b.worksite.scale.x===-1&&b.worksite.position.x===18,'mirrored foundation');
  village.syncRebuild();
  check(!b.worksite&&b.ruin.root.visible,'cancel restores debris');
  village.syncRebuild(site);
  const frame=b.worksite,ruin=b.ruin.root;
  village.set([{...right,kind:'house',hp:100,damage:{}}],[]);
  village.syncRebuild(site);
  check(!b.worksite&&!frame.parent&&!ruin.parent&&!b.ruin,'restored house supersedes late worksite');
  village.set([],[]);
  const legacy={...native,id:'legacy',bounds:[[-90,0,13],[10,6.6,10]],entryZ:18};
  for(const phase of ['frame','done']){
   view.sync([{...legacy,phase}]);
   const mesh=view.lots.get('legacy'),p=mesh.geometry.attributes.position;
   check(p.count<30000,'fallback budget');
   if(phase==='done')for(let i=0;i<p.count;i++){
    if(p.getY(i)>.05)check(Math.abs(p.getZ(i))>=1,'centred door clearance');
   }
  }
  const {material}=view;
  let disposed=0;
  material.addEventListener('dispose',()=>disposed++);
  const old=[...view.lots.values()];
  view.sync([]);
  check(!view.lots.size&&old.every(m=>!m.parent),'remove obsolete plots');
  view.clear();view.clear();
  check(!view.material&&disposed===1,'release shared material');
  renderer.dispose();
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:736,height:414}}),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.setContent('<style>body{margin:0}</style>');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const triangles={};
 for(const phase of ['clear','road','foundation','frame','roof','garden','done']){
  triangles[phase]=await page.evaluate(p=>window.renderStage(p),phase);
  if(process.env.GROWTH_PREVIEWS)await page.screenshot({path:resolve(process.env.GROWTH_PREVIEWS,phase+'.jpg')});
 }
 for(const phase of ['clear','foundation','frame','roof']){
  await page.evaluate(p=>window.rebuild(p),phase);
  if(process.env.GROWTH_PREVIEWS)await page.screenshot({path:resolve(process.env.GROWTH_PREVIEWS,'rebuild-'+phase+'.jpg')});
 }
 await page.evaluate(()=>window.finish());
 assert.deepEqual(errors,[]);
 console.log('Town growth in Chromium, triangles per phase',triangles);
}finally{await browser.close();}
