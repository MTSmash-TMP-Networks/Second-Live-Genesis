// Run from the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {PoliceStationView} from './web/engine/police_station.js';
 import {FireStationView} from './web/engine/fire_station.js';
 import {TownGrowthView} from './web/engine/town_growth.js';
 import {VillageView,setRuinVisible} from './web/engine/village.js';
 import {FreeWorldView} from './web/engine/free_world.js';
 import {VehicleServiceView} from './web/engine/free_traffic.js';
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
  if(phase==='frame'){
   const old=current.geometry,other=view.lots.get('b').geometry;
   const shade=old.attributes.color.array[1],otherShade=other.attributes.color.array[1];
   view.setDamage({'worksite:a':41});
   check(old.attributes.color.array[1]<shade&&other.attributes.color.array[1]===otherShade,'individual frame damage');
   view.setDamage({'worksite:a':0});
   const rubble=current.geometry;
   rubble.computeBoundingBox();
   check(old!==rubble&&rubble.boundingBox.max.y<.5,'low rubble only on collapsed lot');
   view.sync([lot,{...right,phase}]);view.setDamage({'worksite:a':0});
   check(current.geometry===rubble&&view.lots.get('b').geometry===other,'repeated health snapshot reuses geometry');
   renderer.render(scene,camera);
   view.setDamage({});
   check(current.geometry!==rubble&&current.geometry.attributes.color.array[1]===shade,'frame rebuilt');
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
 };
 const city=Object.assign(Object.create(FreeWorldView.prototype),{
  scene,buildingRuins:new Map(),ruinTime:-Infinity,
  traffic:{service:new VehicleServiceView(scene),medical:new VehicleServiceView(scene,true)}
 });
 window.damageFacilities=()=>{
  const site={origin:[0,0,0],entrance:[5,.06,0],parts:[
   ['apron',0,0,5.6,20,.06,21.2],['roof',0,3.55,0,18.5,.4,10.5],
   ['glass',4.4,.06,4.9,6.4,2.74,.1]]};
  for(const [key,Station] of [['police',PoliceStationView],['firehouse',FireStationView]]){
   const station=new Station(scene);
   station.set(site);
   const {exterior,apronCount}=station.model,colors=exterior.instanceColor.array,original=colors.slice();
   station.setDamage({[key]:20});
   check(colors.some((v,i)=>v!==original[i])&&colors.slice(0,apronCount*3).every((v,i)=>v===original[i]),'apron paint intact');
   station.setDamage({[key]:0});
   check(exterior.count===apronCount&&station.root.children.filter(c=>c.visible).length===1,'apron stays when shell collapses');
   station.setRuined(true);station.setDamage({});
   check(station.model.collapsed,'fire ruins take over');
   station.setRuined(false);
   check(!station.model.collapsed&&colors.every((v,i)=>v===original[i]),'repaired station');
   station.clear();
  }
  const material=new THREE.MeshStandardMaterial(),geometry=new THREE.BoxGeometry();
  const native=new THREE.Mesh(geometry,material);
  native.userData.fireSite='cabin';village.constructionRoot.add(native);
  village.setDamage({cabin:50});
  check(material.color.r<.8&&native.visible,'damaged site office');
  village.setDamage({cabin:0});
  check(!native.visible,'collapsed site office');
  village.setDamage({});
  check(native.visible&&material.color.r===1,'restored native material');
  native.removeFromParent();geometry.dispose();material.dispose();
 };
 let clock=0;
 window.publicSite=([id,kind,w,h,d],phase)=>{
  city.village=village;
  const shop=kind==='shop';
  const site={id,kind,bounds:[[-w/2,.06,-d/2],[w,h,d]],side:shop?-1:1,entryZ:0,phase};
  if(shop)village.set([{...site,hp:0,damage:{'-1':4}}],[]);
  const rows=shop?[]:[{id,bounds:site.bounds}];
  const sync=(t,s)=>city.syncBuildingRuins(rows,t,[],[],s);
  const old=village.rebuilding?.worksite;
  sync(++clock,site);
  const entry=shop?village.buildings.get(id):city.buildingRuins.get(id);
  const mesh=entry.worksite,root=(entry.ruin||entry).root;
  check(!old||!old.parent,'discard old frame');
  check(mesh?.parent&&root.visible===(phase==='clear'),'stage on first snapshot or rejoin');
  sync(++clock,{...site});
  check(mesh===entry.worksite,'unchanged city plot reuses geometry');
  check(sync(clock-1,null)===false&&mesh===entry.worksite,'ignore stale worksite');
  setRuinVisible(entry,false);
  check(!root.visible&&!mesh.visible,'distance culls debris and frame');
  setRuinVisible(entry,true);
  check(root.visible===(phase==='clear')&&mesh.visible,'restore current worksite');
  const g=mesh.geometry;
  for(const a of Object.values(g.attributes))check(a.array.every(Number.isFinite),'finite vertices');
  const box=new THREE.Box3().setFromObject(mesh);
  check(box.min.x>=-w/2-.001&&box.max.x<=w/2+.001&&box.min.z>=-d/2-.001&&box.max.z<=d/2+.001,'keep apron clear');
  if(phase==='frame'||phase==='roof')check(Math.abs(box.max.y-.06-(phase==='frame'?Math.min(3,h):h))<.001,'match structural height');
  check(g.index.count<45000,'public site triangle budget');
  if(id==='hospital')check(city.traffic.medical.burnedBuildings.has(id),'hospital hidden');
  if(id==='fuel'||id==='workshop')check(city.traffic.service.burnedBuildings.has(id),'garage hidden');
  const dist=Math.max(6,w,h,d);
  camera.position.set(site.side*dist*1.14,dist*.87,dist*.85);camera.lookAt(0,h*.32,0);
  renderer.render(scene,camera);
  check(renderer.getContext().getError()===0,'public site WebGL');
  if(phase==='roof'){
   sync(++clock,null);
   check(!mesh.parent&&root.visible,'interruption restores ruin');
   sync(++clock,site);
   const finished=entry.worksite;
   if(shop)village.set([],[]);
   city.syncBuildingRuins([],++clock);
   check(!finished.parent&&!root.parent&&!village.rebuilding,'restored facility frees worksite');
   check(!city.traffic.medical.burnedBuildings?.size&&!city.traffic.service.burnedBuildings?.size,'services available again');
  }
  return g.index.count/3;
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
 await page.evaluate(()=>window.damageFacilities());
 let maximum=0;
 for(const site of [
  ['hospital','service',16.4,11.5,12],['police','station',10,3.95,18],['firehouse','station',11,5.44,19.6],
  ['fuel','service',18.65,4.6,11.29],['workshop','service',9.71,4.54,8.9],['market','shop',10,4.3,10],
  ['construction','construction',29,21,20],['cabin','construction',10,5,4],['block-1','blocks',2,2,2],
  ['block-2','blocks',36,24,32]
 ])for(const phase of ['clear','foundation','frame','roof']){
  maximum=Math.max(maximum,await page.evaluate(([s,p])=>window.publicSite(s,p),[site,phase]));
  if(process.env.GROWTH_PREVIEWS)await page.screenshot({path:resolve(process.env.GROWTH_PREVIEWS,site[0]+'-'+phase+'.jpg')});
 }
 console.log('Reconstructed facilities in Chromium, max triangles',maximum);
 assert.deepEqual(errors,[]);
 console.log('Town growth in Chromium, triangles per phase',triangles);
}finally{await browser.close();}
