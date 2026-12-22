// Fixed-camera workload, not an FPS estimate. Supply a built runtime web/
// directory. Only a temporary empty world and the original assets are read.
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const repo=fileURLToPath(new URL('../',import.meta.url));
const web=path.resolve(process.argv[2]||path.join(repo,'.sl-native/runtime/web'));
const bank=path.join(web,'assets/polyhaven');
assert.ok(fs.existsSync(path.join(bank,'native-buildings.json'))&&fs.existsSync(path.join(web,'engine/renderer.bundle.js')),
 'Build the browser bundle and original models before measuring');
const snapshot=execFileSync(process.env.PYTHON||'python3',['-c',`
import contextlib, json, sys, tempfile
from pathlib import Path
from free_world import FreeWorld, SPAWN
from village_structure import load_native_buildings
with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(sys.stderr):
    world=FreeWorld(tmp,lambda:100.,native_buildings=load_native_buildings(Path(sys.argv[1])))
    state=world.window_snapshot()
    state.update(spawn=SPAWN,yaw=0,dayPhase=.5,weatherTime=0)
    world.stop_simulation()
json.dump(state,sys.stdout,separators=(',',':'),allow_nan=False)
`,bank],{cwd:repo,maxBuffer:64*1024*1024});
const origin='http://127.0.0.1:8765';
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_CHROMIUM||undefined,
 headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage({viewport:{width:520,height:360},serviceWorkers:'block'});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url()),resource=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(resource==='/')return route.fulfill({contentType:'text/html',body:'<style>canvas{width:480px;height:304px}</style><canvas></canvas>'});
  if(resource==='/snapshot.json')return route.fulfill({contentType:'application/json',body:snapshot});
  if(!/^\/(assets|engine)\/[a-zA-Z0-9._/-]+$/.test(resource)||resource.includes('..'))return route.abort();
  const file=path.join(web,resource);
  if(!fs.existsSync(file))return route.fulfill({status:404});
  return route.fulfill({path:file});
 });
 await page.goto(origin);
 const measurement=await page.evaluate(async()=>{
  const {RoomRenderer,FreeWorldView,WORLD_PERFORMANCE_PROFILES}=await import('/engine/renderer.bundle.js');
  const t=performance.now(),sleep=n=>new Promise(r=>setTimeout(r,n)),snap=await (await fetch('/snapshot.json')).json();
  const canvas=document.querySelector('canvas'),room=new RoomRenderer(canvas,'1k','lebombo',()=>{}),gl=room.renderer;
  const v=new FreeWorldView({deferModels:true});v.setPerformance(WORLD_PERFORMANCE_PROFILES[0]);v.setTerrain(snap.terrain,snap.terrainVisual);
  v.village.set(snap.scenery,snap.villageRoads);v.setVegetationObstacles(snap.scenery.concat(snap.hospital,snap.serviceStation),snap.villageRoads);
  const models=v.village.loadModels();
  v.traffic.signals.sync(snap.trafficSignals);v.traffic.service.sync(snap.serviceStation,snap.towTruck,snap.trafficTime,performance.now());
  v.traffic.medical.sync(snap.hospital,snap.ambulance,snap.trafficTime,performance.now());
  v.traffic.sync(snap.vehicles,[],snap.trafficTime,performance.now());v.syncClock(.5,performance.now(),0);

  await Promise.all([models,v.nature.assetReady,v.nature.vegetation.assetReady]);
  while(v.traffic.loadPending||[...v.traffic.cars.values()].some(a=>!['ready','fallback'].includes(a.loadStatus))){
   if(performance.now()-t>60000)throw Error('load timeout');
   let a=[...v.traffic.cars.values()].find(a=>!['ready','fallback'].includes(a.loadStatus));v.traffic.nextLoadAt=0;if(a)v.traffic.load(a,1);await sleep(25);
  }
  if([...v.traffic.cars.values()].some(a=>a.loadStatus!=='ready'))throw Error('Missing original vehicle');
  const rows=[];
  for(const [x,z,yaw] of [[0,146,0],[-65,23,0],[-65,-25,-1.57],[0,30,-1.57],[0,30,1.57],[70,32,1.57],[70,32,-1.57],[0,146,3.14]]){
   const player={x,y:0,z};for(let k=0;k<50;k++){v.updateSky(performance.now(),player,false);if(!v.nature.vegetation.siteWork&&!v.nature.vegetation.refreshWork)break;}
   v.traffic.step(0,player,null,true,0,performance.now(),false);
   v.step(0,player,null,false);v.sunlight.shadow.needsUpdate=false;v.scene.userData.worldShadowPending=false;
   room.begin();room.render(canvas,[x,1.65,z],[x-Math.sin(yaw),1.6,z-Math.cos(yaw)],false,1/60,null,false,false,v.scene);
   rows.push({x,z,yaw,calls:room.worldStats.calls,triangles:room.worldStats.triangles});
   await sleep(60);
  }
  if(gl.getContext().isContextLost())throw Error('WebGL context lost');
  return rows;
 });
 assert.deepEqual(errors,[]);
 assert.ok(measurement.every(m=>m.calls>0&&m.triangles>0));
 console.table(measurement);
 console.log('Eight cameras',measurement.reduce((sum,row)=>({
  calls:sum.calls+row.calls,triangles:sum.triangles+row.triangles}),{calls:0,triangles:0}));
}finally{await browser.close();}
