import {build} from 'esbuild';
import {chromium,firefox} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=await build({stdin:{contents:`export {createTitan} from './web/engine/titan.js'; export {TrafficView} from './web/engine/free_traffic.js'; export {FreeWorldView} from './web/engine/free_world.js'; export {Scene} from 'three';`,resolveDir:root},bundle:true,platform:'browser',format:'esm',target:'es2020',alias:{'@dimforge/rapier3d-compat':root+'node_modules/@dimforge/rapier3d-compat/rapier.es.js'},write:false});
const assets=[0,1].map(lod=>readFileSync(new URL('../optional-vehicles/titan/titan-lod'+lod+'.glb',import.meta.url)));
let mode='normal',requests=[];
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://fixture'),path=url.pathname;
 if(path==='/'){res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:"});res.end('<!doctype html><meta charset="utf-8"><canvas></canvas>');return;}
 if(path==='/titan.js'){res.writeHead(200,{'Content-Type':'text/javascript'});res.end(bundle.outputFiles[0].contents);return;}
 const m=path.match(/^\/assets\/polyhaven\/vehicles\/titan-lod([01])\.glb$/);
 if(m){
  const lod=+m[1],retry=url.searchParams.has('sl_retry');
  requests.push({lod,retry,boot:url.searchParams.has('sl_boot')||req.headers['x-secondlive-boot-asset']==='1',canonical:!url.searchParams.has('sl_boot')});
  if(mode==='missing'||(mode==='lod0missing'&&lod===0)){res.writeHead(404);res.end();return;}
  let bytes=assets[lod];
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
 const results=await page.evaluate(async()=>{
  const {createTitan}=await import('/titan.js'),results=[];
  for(const lod of [1,0]){
   const t=await createTitan(lod),meshes=[],tracks=[];
   t.root.traverse(n=>{if(n.isMesh)meshes.push(n.name);if(n.isInstancedMesh)tracks.push(n);});
   const old=tracks.map(n=>n.instanceMatrix.array.slice());t.update(.45,.25,.016);
   results.push({lod,actual:t.lod,meshes:meshes.length,tracks:tracks.map((n,i)=>({name:n.name,count:n.count,moved:n.instanceMatrix.array.some((v,j)=>v!==old[i][j])}))});t.dispose();
  }
  return results;
 });
 console.log(JSON.stringify(results));assert.ok(results.every(r=>r.actual===r.lod&&r.meshes>25&&r.tracks.length===5&&r.tracks.every(t=>t.moved)));
 mode='corrupt';requests=[];
 assert.equal(await page.evaluate(async()=>{const {createTitan}=await import('/titan.js');const t=await createTitan(1);const lod=t.lod;t.dispose();return lod;}),1);
 assert.deepEqual(requests,[{lod:1,retry:false,boot:true,canonical:true},{lod:1,retry:true,boot:true,canonical:false}]);
 console.log('Same-size corrupt GLB rejected; direct retry verified.');
 mode='lod0missing';requests=[];
 const fallback=await page.evaluate(async()=>{
  const {TrafficView,Scene}=await import('/titan.js');
  const view=new TrafficView(new Scene(),{streaming:true,originalOnly:true});
  // Use the authoritative snapshot format and real streaming attachment path.
  view.sync([{id:'titan-1',kind:'tank',assetModel:'titan-x01',position:[54,.085,122],yaw:0,hp:100,speed:0}]);
  const actor=view.cars.get('titan-1');actor.requestedLod=0;
  window.fixture={view,actor};
  view.load(actor,0,true);
  while(actor.pending)await new Promise(r=>setTimeout(r,25));
  return {lod:actor.lod,status:actor.loadStatus,assetKey:actor.assetKey,attached:actor.model.root.parent===actor.root,warning:actor.loadError,cooldown:actor.retryAt>performance.now()};
 });
 assert.equal(fallback.lod,1);assert.equal(fallback.status,'ready');assert.ok(fallback.attached&&fallback.cooldown&&fallback.warning.includes('titan-lod0.glb'));assert.equal(fallback.assetKey,'titan-x01:1');
 assert.deepEqual(requests.map(r=>r.lod),[0,0,1]);console.log('Real TrafficView: missing high LOD retains original low LOD.');
 mode='missing';requests=[];
 const retained=await page.evaluate(async()=>{
  const {view,actor}=window.fixture,old=actor.model.root;actor.retryAt=0;view.load(actor,0,true);
  while(actor.pending)await new Promise(r=>setTimeout(r,25));
  return {same:old===actor.model.root,status:actor.loadStatus,lod:actor.lod,error:actor.loadError};
 });
 assert.ok(retained.same&&retained.status==='ready'&&retained.lod===1&&retained.error.includes('titan-lod0.glb'));
 assert.deepEqual(requests.map(r=>r.lod),[0,0]);console.log('Failed upgrade does not remove original or reparse resident LOD.');
 const error=await page.evaluate(async()=>{const {createTitan}=await import('/titan.js');try{await createTitan(1);return '';}catch(e){return e.message;}});
 assert.match(error,/titan-lod1\.glb.*HTTP 404.*titan-lod0\.glb.*HTTP 404/);
 // Exercise the real world-entry loop with a failed tank even at the
 // saved player position. No optional TITAN request may gate entry.
 const prep=await page.evaluate(async()=>{
  const {FreeWorldView}=await import('/titan.js');
  const actor={row:{kind:'tank',assetModel:'titan-x01',position:[54,.085,122]},loadStatus:'fallback',wanted:'titan-x01:1',loadError:'TITAN unavailable',lod:-1};
  const traffic={cars:new Map([['titan-1',actor]]),load(){throw Error('World entry must not wait for TITAN');},step(){}};
  const fixture={traffic,nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},peers:new Map(),models:{entries:new Map()},village:{updateRange(){}},updateSky(){},step(){}};
  let detail='';
  await FreeWorldView.prototype.prepareSpawn.call(fixture,{position:actor.row.position,needs:{fullWorld:true,radius:55,publicRadius:430},onProgress:p=>detail=p.detail});
  return detail;
 });
 assert.equal(prep,'2 / 2 Komponenten in der Welt');
 console.log('Free World entry proceeds without waiting for failed TITAN, even at its location.');

 mode='normal';
 const recovered=await page.evaluate(async()=>{
  const {view,actor}=window.fixture,old=actor.model.root;actor.retryAt=0;view.load(actor,0,true);
  while(actor.pending)await new Promise(r=>setTimeout(r,25));
  const result={lod:actor.lod,status:actor.loadStatus,released:old.parent===null,attached:actor.model.root.parent===actor.root};view.remove(actor);return result;
 });
 assert.deepEqual(recovered,{lod:0,status:'ready',released:true,attached:true});
 console.log('TITAN streaming recovers high-detail model after network recovery.');
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
