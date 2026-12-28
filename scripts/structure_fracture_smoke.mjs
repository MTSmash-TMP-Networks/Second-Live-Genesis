// Run from the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';
const fixtures=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import json
import police_station,fire_station,beach_bar
from harbor_fracture import breach
data={}
for key,site in [('police',police_station.station_at(85)),('firehouse',fire_station.station_at(132))]:
    base,size=site['building']
    point=[base[0],2.,site['origin'][2]+.35]
    data[key]=dict(site=site,record=dict(point=point,cuts=breach(site['building'],point,130,[])))
data['bar']=beach_bar.bar_parts(5.,.35,45.)
print(json.dumps(data))
`],{encoding:'utf8'}));
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {PoliceStationView,policeStationSolids} from './web/engine/police_station.js';
 import {FireStationView,fireStationSolids} from './web/engine/fire_station.js';
 import {PublicParks} from './web/engine/public_parks.js';
 import {createFrontierSites} from './web/engine/frontier_sites.js';
 import {frontierSolids} from './web/engine/flight.js';
 import {ConstructionWorkView} from './web/engine/construction_work.js';
 import {stepFractures,splitSolids} from './web/engine/structure_fracture.js';
 import sites from './web/engine/frontier_sites.json';
 window.run=async fixture=>{
  const check=(v,m)=>{if(!v)throw Error(m);};
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(54,1.66,.08,180);
  const renderer=new THREE.WebGLRenderer();renderer.setSize(300,180);
  scene.add(new THREE.HemisphereLight(0xfffcfb,0xd4e7ef,1.5));
  function depth(root,origin,direction){
   const o=new THREE.Vector3(...origin),d=new THREE.Vector3(...direction);
   camera.position.copy(o);camera.lookAt(o.clone().add(d));
   renderer.render(scene,camera);
   const objects=[];root.traverseVisible(n=>{if(n.isMesh)objects.push(n);});
   return new THREE.Raycaster(o,d).intersectObjects(objects,false)[0]?.distance??Infinity;
  }
  for(const [key,View] of [['police',PoliceStationView],['firehouse',FireStationView]]){
   const {site,record}=fixture[key],s=new View(scene),rows={[key]:record};
   s.set(site);s.setDamage({});
   const o=[record.point[0]-5,2,record.point[2]],d=[1,0,0];
   const before=depth(s.root,o,d),memory=renderer.info.memory.geometries;
   check(before<5.5,key+' intact wall');
   const original=s.model.exterior.instanceMatrix.array.slice();
   s.setDamage({[key]:70},rows);
   check(depth(s.root,o,d)>before+1,key+' through rear wall');
   const solids=key==='police'?policeStationSolids(site,0,rows):fireStationSolids(site,rows);
   check(solids.some(p=>p.id.includes(':piece:'))&&solids.filter(p=>p.vehicleSurface).length===1,key+' apron');
   const patch=s.root.getObjectByName('Wandreste');
   s.setDamage({[key]:70},structuredClone(rows));
   check(patch&&patch===s.root.getObjectByName(patch.name),key+' idempotence');
   const effect=scene.getObjectByName('Gelöste Bauteile '+key);
   check(effect?.count>0&&effect.count<=72,key+' moving pieces');
   for(let i=0;i<60;i++)stepFractures(scene,1/60);
   check(effect.instanceMatrix.array.every(Number.isFinite),key+' debris collision');
   s.setDamage({});check(!effect.parent&&depth(s.root,o,d)===before,key+' repair');
   check(original.every((v,i)=>v===s.model.exterior.instanceMatrix.array[i]),key+' exact repair');
   check(renderer.info.memory.geometries===memory,key+' leaked station geometry');
   s.setDamage({[key]:0});
   for(let j=0;j<12;j++)stepFractures(scene,.05);
   const skin=scene.getObjectByName('Falling cladding');
   check(skin&&skin.geometry.attributes.position.array.every(Number.isFinite),key+' falling wall');
   depth(s.root,o,d);
   stepFractures(scene,Infinity);
   check(!scene.getObjectByName('Falling cladding'),key+' cleared collapse');
   s.clear();
  }
  const coast=createFrontierSites(sites);
  scene.add(coast);coast.userData.setDamage({});
  for(const [key,point,cut] of [
   ['airport:hangar-back:0',[-42,2,-125.5],[-44.65,0,-127.55,5.3,4.1,4.7]],
   ['base:barracks:9',[49,1.5,109.9],[46.35,0,108.3,5.3,4.91,4.25]]
  ]){
   const o=[point[0],point[1],point[2]-2.1],d=[0,0,1],records={[key]:{point,cuts:[cut]}};
   const before=depth(coast,o,d),memory=renderer.info.memory.geometries;
   check(before<2.6,key+' intact');
   coast.userData.setDamage({[key]:59},records);
   check(depth(coast,o,d)>before+1,key+' cut surface');
   const rows=frontierSolids({sites,bridge:{parts:[]}},{[key]:59},records);
   check(rows.some(p=>p.id.includes(':piece:')),key+' carved solids');
   coast.userData.setDamage({});
   check(depth(coast,o,d)===before,key+' restore');
   check(renderer.info.memory.geometries===memory,key+' leaked site geometry');
   coast.userData.setDamage({[key]:0});
   for(let j=0;j<12;j++)stepFractures(scene,.05);
   check(scene.getObjectByName('Falling cladding'),key+' detached surface');
   coast.userData.setDamage({});
   check(!scene.getObjectByName('Falling cladding'),key+' cleared on repair');
  }
  coast.userData.clearDamage();coast.removeFromParent();
  const work=new ConstructionWorkView(scene);
  work.sync({stage:1,parts:[{kind:'wall',bounds:[[0,0,0],[8,3,.2]]}],equipment:[],bounds:[[0,0,0],[8,4,3]]});
  const tile={id:'frame',bounds:[[0,0,0],[8,3,2]],pieces:[{bounds:[[0,0,0],[8,3,.2]]}]};
  const cuts={construction:{point:[4,1,.2],cuts:[[3,0,-1,2,2,3]]}};
  check(depth(work.root,[4,1,3],[0,0,-1])<3,'worksite wall');
  work.setDamage({construction:71},cuts);
  check(depth(work.root,[4,1,3],[0,0,-1])>3,'worksite aperture');
  check(splitSolids([tile],cuts,()=>'construction')[0].pieces.length===3,'nested worksite pieces');
  work.clear();
  const group=new THREE.Group(),parks=new PublicParks(group,{value:0});
  scene.add(group);parks.set([{kind:'beach',paths:[],colliders:fixture.bar}]);
  const key='beach-east:bar',record={point:[5,.9,45],cuts:[[3.9,.35,44.4,2.1,1.8,1.2]]};
  parks.setDamage({[key]:38},{[key]:record});await parks.beachReady;
  const mesh=group.getObjectByName('beach-bar');
  check(mesh&&depth(group,[8,1.39,45],[-1,0,0])>4.5,'GLB resolves after hit');
  parks.setDamage({});
  check(depth(group,[8,1.39,45],[-1,0,0])<4,'bar repair');
  parks.setDamage({[key]:0});
  for(let i=0;i<30;i++)stepFractures(scene,.05);
  check(scene.getObjectByName('Falling cladding'),key+' animated collapse');
  parks.set([]);stepFractures(scene,Infinity);
  const gl=renderer.getContext();
  check(!gl.isContextLost()&&gl.getError()===gl.NO_ERROR,'WebGL');
  renderer.dispose();
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH||undefined,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage(),errors=[];
 await page.route('http://localhost/**',r=>new URL(r.request().url()).pathname==='/'?
  r.fulfill({contentType:'text/html',body:'<!doctype html>'}):r.fulfill({path:resolve('optional-beach/tiki-bar.glb')}));
 await page.goto('http://localhost/');
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.evaluate(fixture=>window.run(fixture),fixtures);
 assert.deepEqual(errors,[]);
 console.log('Structural cuts and repair verified for police, fire, airport, base, construction and beach bar');
}finally{await browser.close();}
