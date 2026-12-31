// Run from the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';

const fixture=spawnSync(process.env.PYTHON||'python3',['-c',`
import json
from free_terrain import build_terrain, coastal_district
from free_world import SOUTH
from flight import Airfield
from frontier import solids, harbor_solids
t = coastal_district(build_terrain(), SOUTH)
doc = t.doc
points = [[x,z,t.height(x,z),t.water(x,z)] for x in range(-150,271,3) for z in range(-150,SOUTH+1,5)]
print(json.dumps(dict(doc=doc,visual=t.visual_packet(),points=points,
    aircraft=Airfield(doc['frontier']).snapshot(),obstacles=list(solids(doc['frontier']))+list(harbor_solids(doc['harbor'])))))
`],{maxBuffer:4e6,encoding:'utf8'});
assert.equal(fixture.status,0,fixture.stderr);
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {FreeWorldView,freeExitAt} from './web/engine/free_world.js';
 import {BlastFires,HouseFires} from './web/engine/shotfx.js';
 import {RoomRenderer} from './web/engine/renderer.js';
 import {PredictionSurfaces} from './web/engine/vehicle_prediction.js';
 import {harborSolids} from './web/engine/harbor.js';
 import {frontierSolids,aircraftBlocks} from './web/engine/flight.js';
 import {terrainHeight,terrainWater} from './web/engine/world_collision_math.js';
 window.start=({doc,visual,points,aircraft,obstacles})=>{
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  for(const [x,z,height,water] of points){
   check(Math.abs(terrainHeight(doc,x,z)-height)<1e-5,'terrain '+x+' '+z);
   check(terrainWater(doc,x,z)===water,'water '+x+' '+z);
  }
  check(JSON.stringify([...frontierSolids(doc.frontier),...harborSolids(doc.harbor)])===JSON.stringify(obstacles),'collider mismatch');
  const pavement=new PredictionSurfaces(doc);
  const gate=doc.frontier.sites.base.parts.find(p=>p[0]==='gate-top');
  for(const dz of [-1.75,1.75])for(let x=0;x<=41;x+=.5){
   check(pavement.at(x,gate[3]+dz)==='asphalt','paved base approach');
  }
  check(pavement.at(51,122)==='yard','paved military apron');
  const view=new FreeWorldView({deferModels:true});
  view.setTerrain(doc,visual);
  const {coast}=view,airport=coast.sites.getObjectByName('Flugplatz').geometry;
  const hangar=coast.sites.getObjectByName('Flugplatz'),base=coast.sites.getObjectByName('Militärbasis');
  check(hangar.material.map?.isDataTexture && hangar.material.map===base.material.map,'shared facade tile');
  for(const [mesh,limit] of [[hangar,6800],[base,13500]]){
   const g=mesh.geometry;
   check(!Array.isArray(mesh.material)&&!g.groups.length&&(g.index?.count??g.attributes.position.count)<=limit*3,'one bounded batch per site');
   for(const name of ['position','normal','color','uv']){
    const attr=g.attributes[name];
    check(attr.count===g.attributes.position.count&&attr.array.every(Number.isFinite),'invalid '+name+' on '+mesh.name);
   }
  }
  coast.sites.updateWorldMatrix(true,true);
  for(const [mesh,x,z,dir,span,depth] of [[base,31,gate[3],1,4,8],[hangar,-30,-117,-1,6,12]]){
   for(const height of [.25,1.66,4.35])for(const offset of [-span,0,span]){
    const ray=new THREE.Raycaster(new THREE.Vector3(x,height,z+offset),new THREE.Vector3(dir,0,0),0,depth);
    check(!ray.intersectObject(mesh,false).length,'obstructed entrance '+mesh.name);
   }
  }
  const bridge=coast.water.getObjectByName('Airfield bridge');
  const radar=coast.sites.getObjectByName('Radar'),sock=coast.sites.getObjectByName('Windsack');
  const bridgeBefore=bridge.instanceMatrix.array.slice(),colorBefore=airport.attributes.color.array.slice();
  const damage={'airport:hangar-back:0':33,'airport:windsock:8':0,'base:radar:13':0,'bridge:bridge-rail:0':0};
  coast.setDamage(damage);
  const left=frontierSolids(doc.frontier,damage);
  check(left.length===frontierSolids(doc.frontier).length-3&&left[0].hp===33,'only broken parts lose collision');
  check(!radar.visible&&!sock.visible,'destroyed structures lose their moving details');
  check(coast.sites.getObjectByName('base rubble').visible&&coast.sites.getObjectByName('airport rubble').count>0,'both debris sets');
  check(airport.attributes.color.getX(0)<colorBefore[0],'partial damage marks the hangar');
  check(bridge.instanceMatrix.array.some((v,i)=>v!==bridgeBefore[i]),'broken rail falls');
  check(bridge.instanceMatrix.array.every((v,i)=>i>=80&&i<bridgeBefore.length/2||v===bridgeBefore[i]),'bridge deck and opposite rail remain intact');
  const version=airport.index.version;
  coast.setDamage({...damage});
  check(airport.index.version===version,'identical damage does not reupload geometry');
  coast.setDamage({});
  check(radar.visible&&sock.visible&&!coast.sites.getObjectByName('base rubble').visible,'repair restores animated parts');
  check(airport.attributes.color.array.every((v,i)=>v===colorBefore[i])&&airport.index.array.every((v,i)=>v===i),'repairs restore original airport buffers');
  check(bridge.instanceMatrix.array.every((v,i)=>v===bridgeBefore[i]),'rail repaired without drift');
  check(view.harbor?.parent===view.scene,'coastal district not mounted');
  const hotel=doc.harbor.buildings.find(b=>b.role==='hotel');
  check(hotel&&freeExitAt([hotel.x,1.65,hotel.z-hotel.d/2-2],[0,0,1]),'walk back through the lobby entrance');
  check(!freeExitAt([0,1.65,148],[0,0,1]),'no return portal under the road sign');
  const terrain=view.nature.ground.geometry.attributes.position;
  check(terrain.count===151*301&&terrain.getZ(terrain.count-1)===450,'southern row');
  check(pavement.at(48,310)==='asphalt','coastal avenue');
  const index=(310+150)/2*151+(48+150)/2;
  view.updateEarth([],{serial:1,marks:[[48,310,3.65,60,'asphalt']],vertices:[[index,0,-60]]});
  check(Math.abs(terrain.getY(index)+.6)<.001&&terrainHeight(doc,48,310)===-.6,'coastal crater');
  view.updateEarth([],{serial:2,marks:[],vertices:[]});
  check(terrain.getY(index)===0,'coastal street repaired');
  view.coast.sync(aircraft,100);
  view.syncClock(.48,100,100);
  const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(736,414);
  document.body.appendChild(renderer.domElement);
  const camera=new THREE.PerspectiveCamera(54,736/414,.08,360);
  window.drawHotelPreview=()=>{
   const room=Object.create(RoomRenderer.prototype),roomCamera=new THREE.PerspectiveCamera(54,736/414,.08,350);
   const eye=[0,1.7,-1];roomCamera.position.set(...eye);roomCamera.lookAt(-5,1.7,-1);roomCamera.updateMatrixWorld(true);
   Object.assign(room,{renderer,camera:roomCamera,scene:new THREE.Scene(),xrMode:{active:false},curtainControl:{progress:0}});
   // The actual hotel render path explicitly disables standard shadows.
   // Test it even before the first aircraft atlas render has initialized its depth texture.
   room.setWindowWorld(view,(now,observer,dt)=>view.updateSky(now,observer,false));
   room.drawWindowWorld(eye,false,performance.now());
   check(room.windowStats.status==='live','Hotel window: '+JSON.stringify(room.windowStats));
   check(room.windowStats.opaque>0&&room.worldWindow.visible,'hotel render target is not visible');
   const cam=room.windowCamera,facade=hotel.z+hotel.d/2;
   check(cam.position.z<facade&&cam.position.z+cam.near>facade,'clip the south facade from inside the room');
   check(view.harbor.visible&&room.windowStats.colors>1,'live district beyond hotel window');
   check(renderer.getContext().getError()===0,'Hotel preview WebGL error');
   room.setWindowWorld(null);room.windowTarget.dispose();room.worldWindow.geometry.dispose();room.worldWindow.material.dispose();
  };
  window.draw=([eye,look,blast])=>{
   const [x,y,z]=eye;
   camera.position.set(x,y,z);camera.lookAt(...look);
   view.updateSky(1200,{x,y,z},false,false);
   if(blast){
    view.effects.contact('launcher',{origin:eye,direction:[0,-.1,-1],distance:16,flight:.7,
      explosion:{point:[48,.1,288],radius:5},age:1.10});
    view.effects.update(0);
    check(view.effects.flightCount===1,'explosion in district');
   }
   view.scene.userData.renderAircraftShadows?.(renderer);
   renderer.render(view.scene,camera);
   check(renderer.getContext().getError()===0,'WebGL rendering');
  };
  window.finish=()=>{
   // The old upright sprites disappeared when looking down from a helicopter.
   // Use an empty background so the sky and buildings cannot pass the test.
   const gl=renderer.getContext(),pixels=new Uint8Array(4*gl.drawingBufferWidth*gl.drawingBufferHeight);
   for(const house of [false,true]){
    let ms=0;
    const scene=new THREE.Scene(),clock=()=>ms,point=[0,0,0];
    const fire=house?new HouseFires(scene,clock):new BlastFires(scene,()=>0,clock);
    if(house)fire.sync([{id:'building-0',point,age:0,stage:0,bounds:[[-5,0,-8],[10,6,8]],
     fronts:[[5,2,-4],[-5,2,-4],[0,2,0],[0,2,-8]]}],1,new Map());
    else fire.sync([{id:1,point,ground:true,age:0}],1);
    for(const eye of [[0,1.3,6],[0,6,.005]]){
     camera.position.set(...eye);camera.lookAt(0,.6,0);
     const mask=new Uint8Array(pixels.length/4);
     for(const t of [2000,2150]){
      ms=t;fire.step(camera.position);
      renderer.render(scene,camera);
      check(renderer.info.render.calls===1,'single fire batch');
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let hot=0,changed=0;
      for(let i=0;i<pixels.length;i+=4){
       const lit=pixels[i]>=160&&pixels[i+1]>=90&&pixels[i+2]<pixels[i+1]*.85?1:0;
       hot+=lit;
       if(mask[i/4]!==lit)changed++;
       mask[i/4]=lit;
      }
      check(hot>mask.length*.004,'visible flame from '+eye+' house='+house);
      if(t===2150)check(changed>hot*.05,'flame moves with time');
     }
    }
    fire.clear();fire.mesh.geometry.dispose();
   }
   for(const a of aircraft){
    const row={...a,driverSlot:7,grounded:false,power:.8,climb:2,speed:5,position:[a.position[0],8,a.position[2]]};
    check(aircraftBlocks(aircraft,...a.position,1.6),'walk collision');
    view.coast.sync([row],1000);
    const pose=view.coast.step(.05,1050,a.id);
    check(pose.y>8&&pose.id===a.id&&pose.aircraft,'moving craft');
    const entry=view.coast.aircraft.get(a.id);
    const abandoned={...row,driverSlot:null,condition:'uncontrolled',position:[row.position[0],7,row.position[2]],climb:-4,bank:.4};
    view.coast.sync([abandoned],1100);
    const before=entry.mesh.position.y;
    view.coast.step(.05,1150,null);
    check(entry.mesh.position.y<before&&entry.mesh.position.y>5,'unoccupied aircraft continues falling');
    const point=[row.position[0],6,row.position[2]];
    const wreck={...abandoned,condition:'exploded',position:[point[0],4,point[2]],explosionPosition:point,explosionAge:.1,explosionSeq:1,power:0,speed:0,climb:-3};
    view.coast.sync([wreck],1200);
    view.coast.step(.05,1250,null);
    check(entry.wrecked&&entry.mesh.children[0].material.color.r<.3,'charred aircraft mesh');
    check(view.traffic.aircraftEffects===view.coast.aircraft,'shared traffic effects source');
    view.traffic.ensureEffects();
    const fx=view.traffic.fireFX,player={x:point[0],y:4,z:point[2]};
    fx.step(new Map(),player,1.25,1250,{},view.traffic.aircraftEffects);
    check(fx.fire.count>0&&fx.smoke.count>0&&fx.light.intensity>0,'aircraft fire and smoke in shared buffers');
    check(fx.light.position.y>=point[1]+1,'flash stays at impact rather than falling wreck');
    camera.position.set(point[0]+12,point[1]+7,point[2]+12);camera.lookAt(...point);
    renderer.render(view.scene,camera);
    check(renderer.getContext().getError()===0,'aircraft explosion WebGL render');
    view.coast.sync([abandoned],1260);
    check(entry.row.condition==='exploded','late pre-impact snapshot cannot erase wreck');
    view.coast.sync([{...a,spawnSeq:1,explosionSeq:1}],1300);
    check(!entry.wrecked&&entry.mesh.children[0].material.color.r===1,'original livery restored on respawn');
    check(entry.mesh.position.distanceToSquared({x:a.position[0],y:a.position[1],z:a.position[2]})<.001,'respawn at pad');
    fx.step(new Map(),player,1.3,1300,{},view.traffic.aircraftEffects);
    check(fx.fire.count===0&&fx.smoke.count===0&&fx.light.intensity===0,'no leftover particles after respawn');
   }
   const coast=view.coast,harbor=view.harbor;
   view.clear();
   check(!view.harbor&&!harbor.parent&&!view.coast&&!coast.water.parent&&!coast.sites.parent&&!coast.aircraft.size,'released world');
   renderer.dispose();
  };
  return points.length;
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:736,height:414}}),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error'&&/shader|WebGL|ReferenceError/i.test(m.text()))errors.push(m.text());});
 await page.route('**/*',r=>r.request().url()==='http://localhost/'?
  r.fulfill({contentType:'text/html',body:'<style>body{margin:0}</style>'}):r.fulfill({status:404}));
 await page.goto('http://localhost/');
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const count=await page.evaluate(data=>window.start(data),JSON.parse(fixture.stdout));
 await page.evaluate(()=>window.drawHotelPreview());
 for(const [name,...args] of [
  ['airport',[8,18,-84],[-19,2,-120]],['helicopter',[4,3.8,-111],[12,1.1,-117]],
  ['plane',[-58,3.4,-130],[-66,1.4,-136]],['base',[23,4,121],[48,2,122]],
  ['hangar',[-17,4,-111],[-42,3,-117]],['barracks',[48,2,127],[55,2.4,113]],
  ['tower',[-19,6,-122],[-9,7,-110]],
  ['turnoff',[.3,2.1,136],[8,1.64,122]],
  ['waterfall',[-124,3,-80],[-148,11,-82]],['bridge',[-14,4,-78],[1,.35,-90]],
  ['estuary',[161,18,-31],[130,1,-65]],['sea',[184,2,25],[269,3,14]],
  ['skyline',[141,66,409],[12,17,311]],['approach',[-16,2,219],[0,20,299]],
  ['hotel',[1,1.67,245],[1,2.18,254]],['avenue',[48,1.8,304],[48,4,270]],['blast',[48,1.8,304],[48,4,270],true]
 ]){
  await page.evaluate(v=>window.draw(v),args);
  if(process.env.FRONTIER_PREVIEWS)await page.screenshot({path:resolve(process.env.FRONTIER_PREVIEWS,name+'.jpg')});
 }
 await page.evaluate(()=>window.drawHotelPreview());
 await page.evaluate(()=>window.finish());
 assert.deepEqual(errors,[]);
 console.log('FreeWorldView verified in Chromium. Matching surface samples',count,'/ 17 views / hotel window before and after the atlas / both pilots / cleanup');
}finally{await browser.close();}

