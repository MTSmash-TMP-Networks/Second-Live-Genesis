// Fixed-camera workload, not an FPS estimate. Supply a built runtime web/
// directory. Only a temporary empty world and the original assets are read.
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const repo=fileURLToPath(new URL('../',import.meta.url));
// --cockpit uses the occupied night view with live gauges and beams.
const cockpit=process.argv.includes('--cockpit');
const drive=cockpit||process.argv.includes('--drive');
const weather=process.argv.find(arg=>arg.startsWith('--weather='))?.slice(10)||'clear';
const weatherTime={clear:0,rain:200,snow:650}[weather];
assert.ok(Number.isFinite(weatherTime),'Choose --weather=clear, rain or snow');
const web=path.resolve(process.argv.slice(2).find(arg=>!arg.startsWith('--'))||path.join(repo,'.sl-native/runtime/web'));
const bank=path.join(web,'assets/polyhaven');
assert.ok(fs.existsSync(path.join(bank,'native-buildings.json'))&&fs.existsSync(path.join(web,'engine/renderer.bundle.js')),
 'Build the browser bundle and original models before measuring');
const snapshot=execFileSync(process.env.PYTHON||'python3',['-c',`
import contextlib, json, sys, tempfile
from pathlib import Path
from free_world import FreeWorld, SPAWN
from village_structure import load_native_buildings
with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(sys.stderr):
    world=FreeWorld(tmp,lambda:100.,native_buildings=load_native_buildings(Path(sys.argv[1])),wall=lambda:float(sys.argv[2]))
    state=world.window_snapshot()
    state['sceneCollision']=world.scene_packet()
    state.update(spawn=SPAWN,yaw=0,dayPhase=.5,weatherTime=world.day.wall())
    world.stop_simulation()
json.dump(state,sys.stdout,separators=(',',':'),allow_nan=False)
`,bank,String(weatherTime)],{cwd:repo,maxBuffer:64*1024*1024});
const origin='http://127.0.0.1:8765';
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_CHROMIUM||undefined,
 headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage({viewport:{width:520,height:360},serviceWorkers:'block'});
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('console',msg=>{if(/Shader Error|VALIDATE_STATUS|GL_INVALID|context lost/i.test(msg.text()))errors.push(msg.text());});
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
 const measurement=await page.evaluate(async({drive,cockpit})=>{
  const {RoomRenderer,FreeWorldView,WORLD_PERFORMANCE_PROFILES,vehicleOrbitPose,vehicleCameraPose}=await import('/engine/renderer.bundle.js');
  const t=performance.now(),sleep=n=>new Promise(r=>setTimeout(r,n)),snap=await (await fetch('/snapshot.json')).json();
  const canvas=document.querySelector('canvas'),room=new RoomRenderer(canvas,'1k','lebombo',()=>{}),gl=room.renderer;
  const v=new FreeWorldView({deferModels:true});v.setPerformance(WORLD_PERFORMANCE_PROFILES[0]);v.setTerrain(snap.terrain,snap.terrainVisual);
  const parking=snap.serviceStation?.taxiParking;
  if(!parking)throw Error('Missing workshop taxi bay in world snapshot');
  v.traffic.syncParking(parking);
  if(!v.traffic.parking)throw Error('Missing workshop taxi bay in renderer');
  v.village.set(snap.scenery,snap.villageRoads);v.setVegetationObstacles(snap.scenery.concat(snap.hospital,snap.serviceStation,parking),snap.villageRoads);
  const obstacles=snap.blocks.concat(snap.scenery.filter(r=>r.kind==='tree'),snap.sceneCollision.buildings);
  if(obstacles.length!==snap.sceneCollision.count)throw Error('Weather collision grid out of sync');
  obstacles.spatial=snap.sceneCollision;
  v.setWeatherObstacles(obstacles);
  const models=v.village.loadModels();
  v.traffic.signals.sync(snap.trafficSignals);v.traffic.service.sync(snap.serviceStation,snap.towTruck,snap.trafficTime,performance.now());
  v.traffic.medical.sync(snap.hospital,snap.ambulance,snap.trafficTime,performance.now());
  v.traffic.sync(snap.vehicles,[],snap.trafficTime,performance.now());v.syncClock(.5,performance.now(),snap.weatherTime);

  await Promise.all([models,v.nature.assetReady,v.nature.vegetation.assetReady]);
  while(v.traffic.loadPending||[...v.traffic.cars.values()].some(a=>!['ready','error'].includes(a.loadStatus))){
   if(performance.now()-t>60000)throw Error('load timeout');
   let a=[...v.traffic.cars.values()].find(a=>!['ready','error'].includes(a.loadStatus));v.traffic.nextLoadAt=0;if(a)v.traffic.load(a,a.requestedLod,true);await sleep(25);
  }
  if([...v.traffic.cars.values()].some(a=>a.loadStatus!=='ready'))throw Error('Missing original vehicle');
  if(drive){
   // Deterministic replay into the real TrafficView. One original car, two
   // nearby road users, two original pedestrians and native shop facades.
   const car=snap.vehicles.find(a=>a.assetModel==='mid-engine-supercar');
   if(!car)throw Error('Missing sports car');
   const others=snap.vehicles.filter(a=>a.id!==car.id&&!a.serviceMachine&&a.kind!=='excavator').slice(0,2);
   const crew=snap.npcs.filter(a=>!a.dead&&!a.seat).slice(0,2).map((a,i)=>({...a,
    position:[i?-60.43:-69.57,.075,-29-i*4],moving:false,stance:'walk'}));
   if(crew.length!==2||others.length!==2)throw Error('Incomplete crash fixture');
   // The join snapshot must contain the same occupied traffic lane as
   // the replay. A driver first spawned after loading has no warm-up.
   const approach=[{...car,position:[-63.3,.085,-17],yaw:0},...others.map((a,j)=>({...a,
    position:[j?-66.7:-63.3,.085,j?-37.55:-30.9],yaw:j?Math.PI:0}))];
   v.traffic.sync(approach,[],snap.trafficTime+20,performance.now());
   v.sync(crew);
   const actor=v.traffic.cars.get(car.id);
   await v.prepareSpawn({position:[-63.3,.085,-24],needs:{world:['house-a','house-b','shop-a','shop-b']}});
   if(actor.lod!==0||actor.pending||actor.assetKey!==actor.originalKey)throw Error('Missing resident original at entry');
   const original=actor.model;
   // Use the same six-direction WebGL preparation as the join flow.
   // Otherwise turning around the wreck also measures first-time building
   // shader compilation and buffer uploads for the opposite side of town.
   const phaseTime=cockpit?.10:.39;
   v.syncClock(phaseTime,performance.now(),snap.weatherTime);
   v.updateSky(performance.now(),{x:-63.3,y:.085,z:-17},false);
   await room.prepareWorld(v.scene,{position:[-63.3,1.7,-17],target:[-63.3,1.7,-18]});
   const frames=[],anchor=performance.now()+1000,ctx=gl.getContext();
   v.weather.clock.reset();v.syncClock(phaseTime,anchor,snap.weatherTime);
   for(let i=-5;i<37;i++){
    const now=anchor+i*50,hit=i>=14,burning=i>=20,blast=i>=27;
    const phase=blast?'blast':burning?'fire':hit?'hit':'drive';
    const z=-17-Math.min(14,Math.max(0,i))*.65;
    const player={x:-63.3,y:.085,z,yaw:0};
    const hero={...car,npc:false,yaw:0,position:[player.x,player.y,z],speed:hit?0:13,
     hp:blast?0:burning?14:hit?26:100,condition:blast?'exploded':burning?'burning':hit?'heavy-smoke':'normal',
     damage:blast?[100,100,100,100]:hit?[100,0,0,0]:[0,0,0,0],
     crash:hit?{x:-.42,z:-1,power:1,seq:1,coolant:1,oil:0}:undefined,
     explosionSeq:blast?1:0,explosionAge:blast?(i-27)*.19:null};
    // The two 4.8 m cars touch exactly at frame 14, then separate.
    const recoil=Math.max(0,i-14)*.05;
    const cars=[hero,...others.map((a,j)=>({...a,position:[j?-66.7:-63.3,.085,j?-36+i*.31:-30.9-.58*(1-Math.exp(-7*recoil))],
     yaw:j?Math.PI:0,speed:j?6.2:hit?4.06*Math.exp(-7*recoil):0}))];
    v.traffic.sync(cars,[],snap.trafficTime+30+i*.05,now);
    const start=performance.now();
    v.updateSky(now,player,false,cockpit);
    const pose=v.traffic.step(.05,player,car.id,cockpit,v.trafficNight,now,false);
    if(v.traffic.cars.get(car.id)?.model!==original||actor.pending)throw Error('Vehicle model replaced during replay');
    v.step(.05,player,null,false,null,null,null,[],null,true);
    const {eye,target}=cockpit?vehicleCameraPose(pose):vehicleOrbitPose({...player,speed:hero.speed},hit?Math.min(2.34,(i-14)*.23):0,.035);
    room.begin();room.render(canvas,eye,target,false,.05,null,false,false,v.scene,null,pose.dashboardActive);
    const submit=performance.now()-start;
    if(cockpit&&i>=0){
     if(pose.dashboardActive===blast)throw Error('Incorrect instrument power during '+phase);
     if(!v.traffic.headlights.lights.every(l=>l.visible&&(l.intensity>0)===!blast))
      throw Error('Incorrect headlight power during '+phase);
    }
    if(i===8&&snap.weatherTime){
     if(v.weather.state.rain>.5&&!v.weather.splashes.visible)throw Error('Missing ground contacts');
     const layer=v.weather.state.snow>0?v.weather.snow:v.weather.rain;
     if(!layer.visible||!layer.geometry.drawRange.count)throw Error('Missing precipitation');
     if(!v.traffic.brakeTrails.sprayPool.some(p=>p&&p.life>0))throw Error('Missing wheel plume');
    }
    if(i>=0)frames.push({i,phase,submit,programs:gl.info.programs.length,calls:room.worldStats.calls,triangles:room.worldStats.triangles});
    await new Promise(resolve=>requestAnimationFrame(resolve));
   }
   if(ctx.isContextLost()||ctx.getError()!==ctx.NO_ERROR)throw Error('Invalid WebGL frame');
   return frames;
  }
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
 },{drive,cockpit});
 assert.deepEqual(errors,[]);
 assert.ok(measurement.every(m=>m.calls>0&&m.triangles>0));
 if(drive){
  assert.equal(measurement.length,37);
  const groups=['drive','hit','fire','blast'].map(phase=>{
   const frames=measurement.filter(row=>row.phase===phase);
   const values=frames.map(row=>row.submit).sort((a,b)=>a-b);
   return {phase,frames:values.length,medianSubmitMs:((values[(values.length-1)>>1]+values[values.length>>1])/2).toFixed(2),
    maxSubmitMs:values.at(-1).toFixed(2),programs:Math.max(...frames.map(row=>row.programs)),peakCalls:Math.max(...frames.map(row=>row.calls)),
    peakTriangles:Math.max(...frames.map(row=>row.triangles))};
  });
  console.table(groups);
  console.log('CPU submission including sky and weather. Fixed replay steps, no FPS estimate.');
 }else{
 console.table(measurement);
 console.log('Eight cameras',measurement.reduce((sum,row)=>({
  calls:sum.calls+row.calls,triangles:sum.triangles+row.triangles}),{calls:0,triangles:0}));
 }
}finally{await browser.close();}
