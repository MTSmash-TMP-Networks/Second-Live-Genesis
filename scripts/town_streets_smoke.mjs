// Run from the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {TownStreets,withTownStreets} from './web/engine/town_streets.js';
 import {PredictionSurfaces} from './web/engine/vehicle_prediction.js';
 import {VehiclePhysicsRuntime} from './web/engine/vehicle_physics_worker.js';
 import {WorldSyncDecoder} from './web/world-sync.js';
 import {roadGeometry} from './web/engine/free_nature.js';
 import {streetMaterial,roadPaint} from './web/engine/street_finish.js';
 const check=(v,why)=>{if(!v)throw Error(why);};
 const scene=new THREE.Scene(),town=new TownStreets(scene);
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 renderer.setSize(736,414);document.body.appendChild(renderer.domElement);
 scene.background=new THREE.Color(0x9cb8dc);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.MeshStandardMaterial({color:0x768955}));
 ground.position.x=-65;ground.rotation.x=-Math.PI/2;
 const sun=new THREE.DirectionalLight(0xfff0d7,2.4);
 sun.position.set(13,20,7);scene.add(ground,new THREE.HemisphereLight(0xfff9ee,0xabb377,1.3),sun);
 const camera=new THREE.PerspectiveCamera(54,736/414,.08,150);
 camera.position.set(-89,13,28);camera.lookAt(-70,0,9);
 const doc={half:150,step:2,heights:Array(151*151).fill(0),roads:[
  {id:'village-south',width:7,points:[[-65,-1.5],[-65,9],[-61,20],[-47,30]]}
 ]};
 const main=roadGeometry(doc);
 scene.add(new THREE.Mesh(main.asphalt,streetMaterial()),new THREE.Mesh(main.paint,roadPaint()),
  new THREE.Mesh(main.shoulder,new THREE.MeshStandardMaterial({color:0x786955})));
 const base=[{x:-65,z:-30,w:7,d:57,kind:'street'}];
 const paved=(x,z,w,d)=>({x,z,w,d,kind:'street'});
 const projects=[{id:'west',roadCount:1,roads:[paved(-69.8,6,9.6,5.2),paved(-72,16.3,5.2,15.4)]},
  {id:'east',roadCount:0,roads:[paved(-56,6,18,5.2),paved(-41.7,6,10.6,5.2),paved(-39,16.3,5.2,15.4)]}];
 town.setTerrain(doc);
 const bays=[
  {id:'old',bounds:[[-78,0,15],[3,.085,6]],yaw:Math.PI},
  {id:'new',bounds:[[-80,0,10],[5.4,.085,3]],yaw:Math.PI/2}
 ];
 const decoder=new WorldSyncDecoder();
 const snapshot=decoder.apply({worldSync:1,seq:1,base:0,full:{residentialParking:[bays[0]]}});
 const tick=decoder.apply({worldSync:1,seq:2,base:1,delta:{}});
 check(!Object.hasOwn(tick,'residentialParking'),'unchanged bays stay in the worker');
 const handover=decoder.apply({worldSync:1,seq:3,base:2,delta:{set:{residentialParking:bays}}});
 check(snapshot.residentialParking.length===1&&handover.residentialParking.length===2,'immutable parking update');
 const parking=new TownStreets(scene);parking.setTerrain(doc);parking.sync([],handover.residentialParking);
 const pads=parking.root;
 check(pads.children.length===3,'marked parking available before the first street is built');
 parking.sync([],structuredClone(bays));
 check(parking.root===pads,'no repeated pad rebuild on identical snapshots');
 const roads=withTownStreets(base,[],bays),worker=new VehiclePhysicsRuntime();
 worker.receive({type:'environment',terrain:doc,roads:structuredClone(roads)});
 for(const surface of [new PredictionSurfaces(doc,roads),worker.surfaces]){
  check(surface.at(-76,18)==='parking'&&surface.at(-79,12)==='parking','same parking traction on both prediction paths');
  check(surface.at(-74,18)==='grass'&&surface.at(-79,14)==='grass','parallel and perpendicular parking bounds');
 }
 const rotated=[bays[0],{...bays[1],yaw:-Math.PI/2}];
 parking.sync([],rotated);
 check(!pads.parent&&parking.root!==pads,'refresh the stencil when direction changes');
 parking.sync([],[]);check(!parking.root&&!parking.grades.length,'drop removed bays');
 parking.clear();
 town.sync([{...projects[0],roadCount:0}]);
 check(!town.root,'no road before paving');
 town.sync(projects);
 const first=town.root;
 const start=withTownStreets(base,projects);
 check(start.length===2&&base.length===1,'only completed segments');
 check(withTownStreets(base,JSON.parse(JSON.stringify(projects)))===start,'no repeated atlas rebuild');
 const tyres=new PredictionSurfaces(doc,start);
 check(tyres.at(-71,6)==='asphalt'&&tyres.at(-72,18)==='grass'&&tyres.at(-65,-25)==='street','authoritative tyre surfaces');
 projects[0].roadCount=2;projects[1].roadCount=3;
 town.sync(projects);
 check(!first.parent&&town.root.children.length===3,'replace three batched finishes');
 const root=town.root;
 town.sync(JSON.parse(JSON.stringify(projects)));
 check(root===town.root&&new PredictionSurfaces(doc,withTownStreets(base,projects)).at(-72,18)==='asphalt','published extension');
 const index=84*151+39;
 doc.heights[index]=-75;
 town.setTerrain(doc,new Set([index,index-1,index-151,index-152]));
 const pos=root.children[0].geometry.attributes.position;
 check(Array.from(pos.array).some((y,i)=>i%3===1&&y<-.55),'street deforms in crater');
 const restored=new TownStreets(scene);restored.setTerrain(doc);restored.sync(projects);
 const restoredPos=restored.root.children[0].geometry.attributes.position;
 check(restoredPos.getY(0)===pos.getY(0)&&Array.from(restoredPos.array).some((y,i)=>i%3===1&&y<-.55),
       'existing crater survives scene reload');
 restored.clear();
 doc.heights[index]=0;town.setTerrain(doc);
 check(Array.from(pos.array).every((y,i)=>i%3!==1||y>.08),'repaired pavement clears trails');
 town.sync(projects,bays);
 const pavedRoot=town.root;
 check(!root.parent&&pavedRoot.children.length===3,'parking shares finishes with growing town');
 const asphalt=pavedRoot.children[0].geometry.attributes.position;
 const pad=()=>Array.from(asphalt.array).filter((y,i,a)=>i%3===1&&Math.abs(a[i-1]+76)<.1&&Math.abs(a[i+1]-18)<.1);
 check(pad().length>0&&pad().every(y=>Math.abs(y-.085)<.001),'flush parking surface');
 const slot=84*151+37;
 doc.heights[slot]=-65;town.setTerrain(doc,new Set([slot,slot-1,slot-151,slot-152]));
 check(pad().every(y=>y<-.55),'parking sinks in crater');
 doc.heights[slot]=0;town.setTerrain(doc);
 check(pad().every(y=>y>.08),'repair restores pad');
 town.update({x:80,z:10},0,50);check(!pavedRoot.visible,'range culling');
 window.draw=cover=>{
  town.update({x:-72,z:8},10,85,{cover,wetness:.23});
  renderer.render(scene,camera);
  check(pavedRoot.visible&&renderer.getContext().getError()===0,'road rendering');
  return renderer.info.render.calls;
 };
 window.finish=()=>{town.clear();check(!pavedRoot.parent&&!town.grades.length,'remove grade and meshes');renderer.dispose();};
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:736,height:414}}),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.setContent('<style>body{margin:0}</style>');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 assert.deepEqual(errors,[]);
 for(const cover of [0,.9]){
  assert.equal(await page.evaluate(c=>window.draw(c),cover),7);
  if(process.env.TOWN_STREET_PREVIEW)await page.screenshot({path:process.env.TOWN_STREET_PREVIEW+'-'+cover+'.jpg'});
 }
 await page.evaluate(()=>window.finish());
 assert.deepEqual(errors,[]);
 console.log('Road staging, residential parking, prediction, crater and repair, range culling and weather passed in Chromium');
}finally{await browser.close();}
