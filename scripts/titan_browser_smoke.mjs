import {build} from 'esbuild';
import {chromium,firefox} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{contents:`export {createTitan} from './web/engine/titan.js'; export {TrafficView} from './web/engine/free_traffic.js'; export {FreeWorldView} from './web/engine/free_world.js'; export {Scene} from 'three';`,resolveDir:root},bundle:true,platform:'browser',format:'esm',target:'es2020',alias:{'@dimforge/rapier3d-compat':root+'node_modules/@dimforge/rapier3d-compat/rapier.es.js'},write:false});
const original=readFileSync(new URL('../optional-vehicles/titan/titan-lod0.glb',import.meta.url));
let mode='normal',requests=[];
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://fixture'),path=url.pathname;
 if(path==='/'){res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:"});res.end('<!doctype html><meta charset="utf-8"><canvas></canvas>');return;}
 if(path==='/titan.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents);return;}
 const m=path.match(/^\/assets\/polyhaven\/vehicles\/titan-lod([01])\.glb$/);
 if(m){
  const lod=+m[1],retry=url.searchParams.has('sl_retry');
  requests.push({lod,retry,boot:url.searchParams.has('sl_boot')||req.headers['x-secondlive-boot-asset']==='1',canonical:!url.searchParams.has('sl_boot')});
  if(mode==='missing'||lod!==0){res.writeHead(404);res.end();return;}
  let bytes=original;
  if(mode==='corrupt'&&!retry){bytes=Buffer.from(bytes);bytes[bytes.length-1]^=1;}
  res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':bytes.length,'Cache-Control':'no-store'});res.end(bytes);return;
 }
 res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 const useFirefox=process.env.TITAN_BROWSER==='firefox';
 browser=await (useFirefox?firefox:chromium).launch({...(process.env.CHROMIUM_PATH&&!useFirefox?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,...(!useFirefox?{args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']}: {})});
 const page=await browser.newPage({viewport:{width:320,height:240}});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const result=await page.evaluate(async()=>{
  const {createTitan}=await import('/titan.js');
  const t=await createTitan(),meshes=[],tracks=[];
  t.root.traverse(n=>{if(n.isMesh)meshes.push(n.name);if(n.isInstancedMesh)tracks.push(n);});
  const old=tracks.map(n=>n.instanceMatrix.array.slice());t.update(.45,.25,.016);
  const result={lod:t.lod,meshes:meshes.length,tracks:tracks.map((n,i)=>({name:n.name,count:n.count,moved:n.instanceMatrix.array.some((v,j)=>v!==old[i][j])}))};
  t.dispose();return result;
 });
 console.log(JSON.stringify(result));assert.ok(result.lod===0&&result.meshes>25&&result.tracks.length===5&&result.tracks.every(t=>t.moved));
 assert.deepEqual(requests.map(r=>r.lod),[0]);
 mode='corrupt';requests=[];
 // A legacy caller's distance argument must not change the selected file.
 assert.equal(await page.evaluate(async()=>{const {createTitan}=await import('/titan.js');const t=await createTitan(1);const lod=t.lod;t.dispose();return lod;}),0);
 assert.deepEqual(requests,[{lod:0,retry:false,boot:true,canonical:true},{lod:0,retry:true,boot:true,canonical:false}]);
 console.log('Same-size corrupt GLB rejected. Direct retry verified.');
 mode='missing';requests=[];
 const failed=await page.evaluate(async()=>{
  const {TrafficView,Scene}=await import('/titan.js');
  const view=new TrafficView(new Scene(),{streaming:true,originalOnly:true});
  // Use the authoritative snapshot format and real streaming attachment path.
  view.sync([{id:'titan-1',kind:'tank',assetModel:'titan-x01',position:[54,.085,122],yaw:0,hp:100,speed:0}]);
  const actor=view.cars.get('titan-1');
  window.fixture={view,actor};
  view.load(actor,1,true);
  while(actor.pending)await new Promise(r=>setTimeout(r,25));
  // A stale distance request must not bypass the failed original's cooldown.
  view.load(actor,2,true);
  let meshes=0;actor.model.root.traverse(n=>{if(n.isMesh)meshes++;});
  return {status:actor.loadStatus,originalKey:actor.originalKey,meshes,error:actor.loadError,cooldown:!actor.pending&&actor.retryAt>performance.now()};
 });
 assert.equal(failed.status,'error');assert.equal(failed.meshes,0);assert.ok(failed.cooldown);
 assert.equal(failed.originalKey,'titan-x01:0');assert.match(failed.error,/titan-lod0\.glb.*HTTP 404/);
 assert.deepEqual(requests.map(r=>r.lod),[0,0]);
 // Partial preparation skips the tank even at the saved player position.
 const prep=await page.evaluate(async()=>{
  const {FreeWorldView}=await import('/titan.js');
  const {actor}=window.fixture;
  const traffic={cars:new Map([['titan-1',actor]]),load(){throw Error('Partial preparation must not wait for TITAN');},step(){}};
  const fixture={traffic,nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},peers:new Map(),models:{entries:new Map()},village:{updateRange(){}},updateSky(){},step(){}};
  let detail='';
  await FreeWorldView.prototype.prepareSpawn.call(fixture,{position:actor.row.position,needs:{fullWorld:true,radius:55,publicRadius:430},onProgress:p=>detail=p.detail});
  return detail;
 });
 assert.equal(prep,'2 / 2 Komponenten in der Welt');
 console.log('Partial preparation skips the failed TITAN at its location.');
 mode='normal';requests=[];
 const recovered=await page.evaluate(async()=>{
  const {view,actor}=window.fixture,old=actor.model.root;actor.retryAt=0;view.load(actor,0,true);
  while(actor.pending)await new Promise(r=>setTimeout(r,25));
  const root=actor.model.root,original=actor.model.titan;
  view.performance={carRadius:120};
  const history=[];
  for(const [distance,own,scoped] of [[250,false,false],[80,false,false],[2,false,false],[0,true,false],[240,false,true],[400,false,false]]){
   view.step(.016,{x:actor.row.position[0]+distance,y:0,z:actor.row.position[2]},own?actor.row.id:null,false,0,performance.now()+400*history.length,scoped);
   view.load(actor,distance>100?2:1,true);
   history.push({lod:actor.lod,visible:actor.root.visible,same:actor.model.root===root&&actor.model.titan===original,pending:actor.pending});
  }
  const result={lod:actor.lod,status:actor.loadStatus,key:actor.assetKey,released:old.parent===null,attached:root.parent===actor.root,history};
  view.remove(actor);return result;
 });
 assert.ok(recovered.history.every(v=>v.same&&v.lod===0&&!v.pending));
 assert.deepEqual(recovered.history.map(v=>v.visible),[false,true,true,true,true,false]);
 assert.deepEqual(requests.map(r=>r.lod),[0]);
 assert.equal(recovered.key,'titan-x01:0');assert.equal(recovered.lod,0);
 assert.ok(recovered.status==='ready'&&recovered.released&&recovered.attached);
 console.log('Recovered TITAN keeps one original across distance, control and scope changes.');
 // Complete preparation includes offscreen vehicles. Entering after the
 // preparation pass must bind the same rig without another GLB transfer.
 requests=[];
 const complete=await page.evaluate(async()=>{
  const {TrafficView,FreeWorldView,Scene}=await import('/titan.js');
  const traffic=new TrafficView(new Scene(),{streaming:true,originalOnly:true});
  const profile=traffic.performance={driverRadius:24,carRadius:120};
  const fixture={traffic,performance:profile,trafficNight:0,peers:new Map(),models:{entries:new Map()},
   nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},
   village:{parks:{beachReady:Promise.resolve(),beachModels:new Map()}},updateSky(){},step(){}};
  const prepare=FreeWorldView.prototype.prepareSpawn.bind(fixture);
  const row=window.fixture.actor.row;
  traffic.sync([row]);
  const opts={position:[-130,0,-140],needs:{completeWorld:true,cars:[]},maxWaitMs:15000};
  await prepare(opts);
  const a=traffic.cars.get(row.id),rig=a.model.titan;
  traffic.sync([{...row}]);await prepare(opts);
  const result={ready:a.loadStatus==='ready',same:!!rig&&rig===traffic.cars.get(row.id).model.titan,visible:a.root.visible};
  traffic.clear();return result;
 });
 assert.deepEqual(complete,{ready:true,same:true,visible:false});
 assert.deepEqual(requests.map(r=>r.lod),[0]);
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
