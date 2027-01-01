// Real-browser regression for the production loader and its actual HTML/CSS.
// Small, deterministic GLB containers exercise byte streaming and HTTP caching;
// they contain no scene geometry. This is NOT a complete 3D-game/runtime test.
// The fixture substitutes only bootstrap/updater entry points, never fetch or
// the loader implementation. Playwright routing is deliberately avoided because
// it disables the browser HTTP cache that this test needs to verify.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const web=new URL('../web/',import.meta.url),prefix='/assets/polyhaven/';
const gpuBundle=await build({entryPoints:[fileURLToPath(new URL('./world_preload_webgl_fixture.mjs',import.meta.url))],bundle:true,platform:'browser',format:'esm',target:'es2020',write:false,
 alias:{'@dimforge/rapier3d-compat':fileURLToPath(new URL('../node_modules/@dimforge/rapier3d-compat/rapier.es.js',import.meta.url))}});
const staticNames=['index.html','game.css','world-preload.js','engine/startup_assets.js','manifest.webmanifest','favicon.ico','icon.svg',
 ...(await readdir(new URL('assets/brand/',web))).map(name=>'assets/brand/'+name)];
const staticFiles=new Map(await Promise.all(staticNames.map(async name=>['/'+name,await readFile(new URL(name,web))])));
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',png:'image/png',webp:'image/webp',ico:'image/x-icon',svg:'image/svg+xml',webmanifest:'application/manifest+json'};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function modelBytes(label,kib=64){
 const json=JSON.stringify({asset:{version:'2.0',generator:'Second Live preload transport fixture'},scene:0,scenes:[{nodes:[]}],extras:{label,padding:'x'.repeat(kib*1024)}});
 const raw=Buffer.from(json),chunk=Buffer.alloc(Math.ceil(raw.length/4)*4,32);raw.copy(chunk);
 const glb=Buffer.alloc(20+chunk.length);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(chunk.length,12);glb.writeUInt32LE(0x4e4f534a,16);chunk.copy(glb,20);return glb;
}
const files=new Map();
function asset(path,body,options={}){
 const file={path,body,sha256:digest(body),requests:0,revalidations:0,bytesSent:0,aborted:0,cookies:[],...options};files.set(path,file);return file;
}
const fuel=asset(prefix+'service-models/fuel-png.glb',modelBytes('fuel'));
const workshop=asset(prefix+'service-models/workshop-png.glb',modelBytes('workshop',72));
const taxi=asset(prefix+'vehicles/taxi-lod0-png.glb',modelBytes('taxi',48));
const grass=asset(prefix+'nature/grass-fixture.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
// Chromium may complete a cache fill after its last JS consumer aborts. This
// separate no-store stream checks cancellation of the actual transport; the
// ordinary assets above independently exercise production-style HTTP caching.
const cancellable=asset(prefix+'service-models/cancel-fixture-png.glb',modelBytes('cancel',80),{holdFirst:true,noStore:true});
const retryable=asset(prefix+'world-models/retry-fixture-png.glb',modelBytes('retry'),{failFirst:true});
const denied=asset(prefix+'world-models/denied-fixture-png.glb',modelBytes('denied'),{alwaysFail:true});
const record=file=>({file:file.path.split('/').at(-1),bytes:file.body.length,sha256:file.sha256});
const manifests=new Map([
 [prefix+'nature/manifest.json',{textures:{grass:{color:grass.path}},files:[record(grass)]}],
 [prefix+'service-models/manifest.json',{files:[record(fuel),record(workshop)]}],
 [prefix+'vehicles/manifest.json',{files:[record(taxi)]}],
]);
const missingManifests=[],retiredRequests=[],manifestHits=new Map(),normalAssets=[fuel,workshop,taxi,grass];
// The built-in bus must not request the absent premium manifest, even when closest.
const snapshot={spawn:[0,0,0],serviceStation:{origin:[4,0,0]},vehicles:[
 {id:'bus-1',kind:'suv',assetModel:'city-shuttle',publicBus:true,position:[2,0,0]},
 {kind:'taxi',position:[5,0,0]}]};
const requestPlan=file=>({url:file.path,bytes:file.body.length,label:file.path.split('/').at(-1)});
let active=0,peakActive=0;
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://fixture'),pathname=url.pathname;
 if(pathname.startsWith(prefix+'residential/'))retiredRequests.push(pathname);
 // Match the production renderer's WebAssembly allowance (Meshopt/Rapier).
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self' blob:");
 if(pathname==='/bootstrap.js'||pathname==='/updater.js'){
  res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});res.end('export {};');return;
 }
 if(pathname==='/world-preload-gpu.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'no-store'});res.end(gpuBundle.outputFiles[0].contents);return;}
 if(manifests.has(pathname)){
  manifestHits.set(pathname,(manifestHits.get(pathname)||0)+1);
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(manifests.get(pathname)));return;
 }
 const file=files.get(pathname);
 if(file){
  file.requests++;file.cookies.push(req.headers.cookie||'');
  if(file.alwaysFail||file.failFirst&&file.requests===1){res.writeHead(503,{'Cache-Control':'no-store'});res.end('Fixture retry');return;}
  const raw=file.gzip?gzipSync(file.body):file.body,etag='"'+digest(raw)+'"',cacheControl=file.noStore?'no-store':'public, max-age=3600';
  if(req.headers['if-none-match']===etag){file.revalidations++;res.writeHead(304,{'ETag':etag,'Cache-Control':cacheControl});res.end();return;}
  active++;peakActive=Math.max(peakActive,active);
  res.writeHead(200,{'Content-Type':pathname.endsWith('.png')?'image/png':'model/gltf-binary','Content-Length':raw.length,'ETag':etag,'Cache-Control':cacheControl,...file.gzip?{'Content-Encoding':'gzip','X-SecondLive-Decoded-Length':file.body.length,'Vary':'Accept-Encoding'}:{}});
  const middle=Math.ceil(raw.length/2),head=raw.subarray(0,middle),tail=raw.subarray(middle);
  file.bytesSent+=head.length;res.write(head);
  const timer=setTimeout(()=>{if(!res.destroyed){file.bytesSent+=tail.length;res.end(tail);}},file.holdFirst&&file.requests===1?5000:55);
  res.once('close',()=>{clearTimeout(timer);active--;if(!res.writableEnded)file.aborted++;});return;
 }
 const name=pathname==='/'?'/index.html':pathname,body=staticFiles.get(name);
 if(body){
  res.setHeader('Content-Type',types[name.split('.').at(-1)]||'application/octet-stream');
  res.setHeader('Cache-Control',name.startsWith('/assets/brand/')?'public, max-age=3600':'no-store');
  if(name==='/index.html')res.setHeader('Set-Cookie','session=preload-browser-fixture; Path=/; HttpOnly; SameSite=Strict');
  res.end(body);return;
 }
 if(pathname.endsWith('/manifest.json'))missingManifests.push(pathname);
 res.writeHead(404);res.end();
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try{
 // CI has Chrome. A pinned Playwright executable can be selected locally.
 browser=await chromium.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'},headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:390,height:844}}),pageErrors=[];
 page.on('pageerror',error=>pageErrors.push(String(error)));
 await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'networkidle'});
 // The real HTML starts with a visible handset boot screen. This fixture
 // deliberately substitutes the game bootstrap, so it must explicitly model
 // successful initialization before testing focus restoration on the Start button.
 assert.equal(await page.locator('#phone-boot').isVisible(),true);
 assert.equal(await page.locator('#start').isVisible(),false);
 await page.evaluate(async()=>{
  const module=await import('/world-preload.js');
  const {assetTransferMonitor}=await import('/engine/startup_assets.js');
  const modelStats=[{pendingCount:0,pending:[]}];
  globalThis.preloadTest={module,monitor:assetTransferMonitor,modelStats,overlay:new module.WorldLoadingOverlay(document,{monitor:assetTransferMonitor,modelStats:()=>modelStats})};
  const boot=document.getElementById('phone-boot');
  document.getElementById('phone-boot-progress').value=4;
  boot.setAttribute('aria-busy','false');boot.hidden=true;
  const start=document.getElementById('start');start.disabled=false;start.focus();
 });
 assert.equal(await page.locator('#phone-boot').isVisible(),false);
 assert.equal(await page.locator('#start').isVisible(),true);
 assert.equal(await page.evaluate(()=>document.activeElement?.id),'start');
 const visible=selector=>page.locator(selector).isVisible();
 const focused=()=>page.evaluate(()=>document.activeElement?.id);
 const metrics=()=>page.evaluate(()=>({progress:document.getElementById('world-loading-progress').position,busy:document.getElementById('world-loading').getAttribute('aria-busy')}));
 const waitResult=name=>page.waitForFunction(key=>globalThis.preloadTest[key]!=null,name,{timeout:10000});

 // Actual manifest parsing, streamed bytes, browser-managed parallelism and native cache.
 const cold=await page.evaluate(async snapshot=>{
  const h=globalThis.preloadTest,p=new h.module.WorldPreloader(),controller=new AbortController(),events=[];
  document.getElementById('start').focus();h.overlay.open('Free World vorbereiten',{cancel:()=>controller.abort()});
  const plan=await p.plan(snapshot,{signal:controller.signal});h.plan=plan;
  await p.download(plan,{signal:controller.signal,onProgress:row=>{h.overlay.download(row);events.push({...row,position:document.getElementById('world-loading-progress').position});}});
  const completed=[...p.completed.values()];h.overlay.close();return {plan,events,completed};
 },snapshot);
 assert.equal(cold.plan.length,normalAssets.length);
 assert.ok(cold.events.some(row=>row.loaded>0&&row.ratio>0&&row.ratio<1),'A real streamed partial body must produce intermediate progress');
 assert.ok(cold.events.every(row=>Math.abs(row.position-row.ratio)<1e-6),'The actual progress element must follow measured progress');
 assert.equal(cold.events.at(-1).completed,normalAssets.length);assert.equal(cold.events.at(-1).ratio,1);
 assert.ok(cold.completed.every(Number.isFinite),'Completed entries keep byte counts, never retained asset buffers');
 assert.ok(peakActive>2,'More than two foreground transfers must run concurrently');
 assert.equal(await visible('#world-loading'),false);assert.equal(await focused(),'start');
 for(const file of normalAssets){assert.equal(file.requests,1);assert.equal(file.bytesSent,file.body.length);}
 const warm=await page.evaluate(async snapshot=>{
  const h=globalThis.preloadTest,p=new h.module.WorldPreloader(),plan=await p.plan(snapshot);await p.download(plan);
  return {urls:plan.map(row=>row.url),completed:p.completed.size};
 },snapshot);
 assert.equal(warm.completed,normalAssets.length);assert.deepEqual(warm.urls,cold.plan.map(row=>row.url));
 for(const file of normalAssets)assert.equal(file.requests,1,'A second preloader must read '+file.path+' from the native HTTP cache');
 assert.ok([...manifestHits.values()].every(hits=>hits===2),'Manifests must still be refreshed for a new plan');
 // The new foreground profile must include map-wide originals and avatars,
 // and the subsequent pass should hit HTTP cache even when the map is larger.
 const distantHouse=asset(prefix+'world-models/house-b-png.glb',modelBytes('house'));
 const distantShop=asset(prefix+'world-models/shop-a-png.glb',modelBytes('shop'));
 const avatar=asset('/assets/avatars/data/ryan_smart.glb',modelBytes('avatar'));
 const bus=asset(prefix+'vehicles/school-bus.glb',modelBytes('bus'),{gzip:true});
 manifests.set(prefix+'world-models/manifest.json',{files:[record(distantHouse),record(distantShop)]});
 manifests.set(prefix+'vegetation/manifest.json',{models:{},files:[]});
 manifests.set('/engine/rocketbox_manifest.json',{models:[{file:'ryan_smart.glb',size:avatar.body.length}]});
 manifests.set('/engine/player_avatar_manifest.json',{models:[]});
 manifests.set('/assets/avatars/data/npc-overrides.json',{models:[]});
 // Match current Docker/Debian layout: only pinned bus/TITAN GLBs are
 // installed under vehicles/, and all regular cars use premium-vehicles/.
 const premiumCars=['luxury-suv','grand-tourer'].flatMap(model=>[0,1].map(lod=>
  asset(prefix+'premium-vehicles/'+model+'-lod'+lod+'-png.glb',modelBytes(model+'-'+lod),{gzip:true})));
 manifests.set(prefix+'premium-vehicles/manifest.json',{files:premiumCars.map(record)});
 const oldManifest=manifests.get(prefix+'vehicles/manifest.json');
 manifests.delete(prefix+'vehicles/manifest.json');
 // During an upgrade an old snapshot can still list all four retired rows.
 const stale=['residence-deck','residence-terrace','residence-concept','football-field'].map(modelKey=>({
  modelKey,kind:modelKey==='football-field'?'park':'house',bounds:[[0,0,0],[20,10,20]]}));
 const whole={...snapshot,vehicles:[snapshot.vehicles[0],{kind:'taxi',assetModel:'luxury-suv',position:[5,0,0]},
  {kind:'sedan',assetModel:'grand-tourer',position:[900,0,800]}],scenery:[...stale,
  {kind:'house',modelKey:'house-b',bounds:[[900,0,900],[20,10,20]]},
  {kind:'shop',modelKey:'shop-a',bounds:[[1200,0,1200],[12,8,12]]}]};
 const prepared=await page.evaluate(async snapshot=>{
  const h=globalThis.preloadTest,p=new h.module.WorldPreloader(),options=h.module.foregroundPreloadOptions();
  const plan=await p.plan(snapshot,options);await p.download(plan,options);await p.download(plan,options);
  return {urls:plan.map(x=>x.url),count:p.completed.size};
 },whole);
 assert.ok(!missingManifests.includes(prefix+'vehicles/manifest.json'),'Complete load must not attempt the removed vehicle manifest');
 assert.deepEqual(retiredRequests,[],'Old scenery must not request the retired manifest or GLBs');
 manifests.set(prefix+'vehicles/manifest.json',oldManifest);
 const originals=premiumCars.filter(file=>file.path.endsWith('-lod0-png.glb'));
 for(const file of premiumCars.filter(file=>file.path.endsWith('-lod1-png.glb'))){
  assert.ok(!prepared.urls.some(url=>url.startsWith(file.path)));
  assert.equal(file.requests,0,'Unused distance models must not be downloaded');
 }
 for(const file of [distantHouse,distantShop,avatar,bus,...originals]){
  assert.ok(prepared.urls.some(url=>url.startsWith(file.path+'?')),file.path);
  assert.equal(file.requests,1,'Full-world source must be in the browser cache');
 }
 assert.equal(prepared.urls.length,prepared.count);
 for(const file of [bus,...originals])assert.ok(file.bytesSent<file.body.length/5,'Gzip must reduce wire bytes without changing decoded sizes');
 // A longer real HTTP/1.1 queue must finish every file without launching
 // all requests at once. The browser, not the application, owns sockets.
 const many=Array.from({length:36},(_,i)=>asset(prefix+'world-models/adaptive-'+i+'.glb',modelBytes('parallel-'+i,256),{noStore:true}));
 peakActive=0;
 const parallel=await page.evaluate(async plan=>{
  const h=globalThis.preloadTest,p=new h.module.WorldPreloader(),events=[];let detail='';
  h.overlay.open('Paralleltest');
  await p.download(plan,{completeWorld:true,onProgress:r=>{events.push(r);h.overlay.download(r);if(r.parallel>0&&r.completed<r.files)detail=document.getElementById('world-loading-detail').textContent;}});
  h.overlay.close();
  return {count:p.completed.size,peak:Math.max(...events.map(r=>r.parallel||0)),detail};
 },many.map(requestPlan));
 assert.equal(parallel.count,many.length);assert.ok(parallel.peak>=6&&parallel.peak<=24);
 assert.ok(peakActive>=2&&peakActive<=12);assert.match(parallel.detail,/parallele Anfragen/);
 for(const file of many){assert.equal(file.requests,1);assert.equal(file.bytesSent,file.body.length);}
 const verified=await page.evaluate(async()=>Promise.all(globalThis.preloadTest.plan.map(async row=>{
  const r=await fetch(row.url,{cache:'no-cache'}),body=await r.arrayBuffer();
  return {ok:r.ok,bytes:body.byteLength,hash:[...new Uint8Array(await crypto.subtle.digest('SHA-256',body))].map(x=>x.toString(16).padStart(2,'0')).join('')};
 })));
 for(const [i,row] of verified.entries()){
  const file=files.get(new URL(cold.plan[i].url,'http://fixture').pathname);
  assert.ok(row.ok);assert.equal(row.bytes,file.body.length);assert.equal(row.hash,file.sha256);
  assert.equal(file.requests,2);assert.equal(file.revalidations,1,'A renderer revalidation must receive 304');assert.equal(file.bytesSent,file.body.length,'304 must not retransmit model bytes');
 }

 // The same monitor spans the preloader and model decoding phase, even
 // when the progress bar is stationary. Confirm cache and active reads.
 const monitored=asset(prefix+'world-models/monitor-fixture.glb',modelBytes('monitor'),{holdFirst:true,noStore:true});
 await page.evaluate(plan=>{
  const h=globalThis.preloadTest,p=new h.module.WorldPreloader({monitor:h.monitor}),controller=new AbortController();
  h.overlay.open('Live-Diagnose',{trackTransfers:true,cancel:()=>controller.abort()});
  h.monitored=p.download([plan],{signal:controller.signal,completeWorld:true,onProgress:r=>h.overlay.download(r)}).catch(()=>{});
  h.stopMonitored=()=>controller.abort();
 },requestPlan(monitored));
 await page.waitForFunction(()=>document.getElementById('world-loading-transfer-summary').textContent.includes('1 aktive Anfragen'));
 assert.match(await page.locator('#world-loading-transfer-files').textContent(),/monitor-fixture.glb/);
 assert.match(await page.locator('#world-loading-transfer-rate').textContent(),/inkl. Cache/);
 await page.evaluate(async()=>{
  const h=globalThis.preloadTest;h.stopMonitored();await h.monitored;
  h.modelStats[0]={pendingCount:1,pending:[{file:'prop-workbench-png.glb',stage:'GLB-Dekodierung'}]};
  h.overlay.update({phase:'Originalmodelle werden vorbereitet',ratio:.5});
 });
 await page.waitForFunction(()=>document.getElementById('world-loading-transfer-models').textContent.includes('GLB-Dekodierung')&&document.getElementById('world-loading-transfer-summary').textContent.includes('0 aktive Anfragen'));
 assert.equal(await visible('#world-loading-transfers'),true);
 await page.evaluate(()=>globalThis.preloadTest.overlay.close());
 assert.equal(await visible('#world-loading-transfers'),false);
 // Cancel via the actual overlay button while a real response body is pending.
 await page.evaluate(plan=>{
  const h=globalThis.preloadTest;h.cancelLoader=new h.module.WorldPreloader();h.cancelResult=null;h.cancelProgress=[];h.cancelClicks=0;
  const controller=new AbortController();document.getElementById('start').focus();
  h.overlay.open('Download abbrechen',{cancel:()=>{h.cancelClicks++;controller.abort();}});
  h.cancelTask=h.cancelLoader.download([plan],{signal:controller.signal,onProgress:row=>{h.cancelProgress.push(row);h.overlay.download(row);}})
   .then(()=>{h.cancelResult={state:'ready'};},error=>{h.cancelResult={state:'error',name:error.name};}).finally(()=>h.overlay.close());
 },requestPlan(cancellable));
 await page.waitForFunction(()=>globalThis.preloadTest.cancelProgress.some(row=>row.loaded>0&&row.completed===0));
 assert.equal(await focused(),'world-loading-cancel');
 await page.keyboard.press('Tab');assert.equal(await focused(),'world-loading-cancel');
 await page.keyboard.press('Shift+Tab');assert.equal(await focused(),'world-loading-cancel');
 assert.ok((await metrics()).progress>0&&(await metrics()).progress<1);
 await page.locator('#world-loading-cancel').click();await waitResult('cancelResult');
 const cancelled=await page.evaluate(async()=>{const h=globalThis.preloadTest;await h.cancelTask;return {...h.cancelResult,clicks:h.cancelClicks,completed:h.cancelLoader.completed.size};});
 assert.deepEqual(cancelled,{state:'error',name:'AbortError',clicks:1,completed:0});
 assert.equal(await visible('#world-loading'),false);assert.equal(await focused(),'start');
 await page.evaluate(async plan=>{
  const h=globalThis.preloadTest,controller=new AbortController();h.overlay.open('Download erneut starten',{cancel:()=>controller.abort()});
  await h.cancelLoader.download([plan],{signal:controller.signal,onProgress:row=>h.overlay.download(row)});h.overlay.close();
 },requestPlan(cancellable));
 assert.equal(cancellable.requests,2);assert.equal(cancellable.aborted,1,'The pending first HTTP response must actually be aborted');
 assert.equal(await page.evaluate(()=>globalThis.preloadTest.cancelLoader.completed.size),1,'A successful retry must replace the incomplete attempt');

 // Use the real retry Promise and button handlers, including both focus edges.
 await page.evaluate(()=>{
  const h=globalThis.preloadTest;
  h.runRetry=async plan=>{
   const loader=new h.module.WorldPreloader();let attempts=0;
   document.getElementById('start').focus();
   for(;;){
    attempts++;const controller=new AbortController();h.overlay.open('Free World erneut vorbereiten',{cancel:()=>controller.abort()});
    try{await loader.download([plan],{signal:controller.signal,onProgress:row=>h.overlay.download(row)});h.overlay.close();return {ready:true,attempts};}
    catch(error){if(!await h.overlay.retry(error)){h.overlay.close();return {ready:false,attempts};}}
   }
  };
 });
 await page.evaluate(plan=>{const h=globalThis.preloadTest;h.retryResult=null;h.retryTask=h.runRetry(plan).then(result=>{h.retryResult=result;});},requestPlan(retryable));
 await page.locator('#world-loading-error').waitFor({state:'visible'});
 assert.equal((await metrics()).busy,'false');assert.equal(await focused(),'world-loading-retry');
 for(const [key,expected] of [['Shift+Tab','world-loading-cancel'],['Tab','world-loading-retry'],['Tab','world-loading-cancel'],['Tab','world-loading-retry']]){
  await page.keyboard.press(key);assert.equal(await focused(),expected,'Modal keyboard focus must stay in the error actions');
 }
 const boxes=await page.locator('.world-loading-actions button').evaluateAll(nodes=>nodes.filter(node=>!node.hidden).map(node=>{const r=node.getBoundingClientRect();return {height:r.height,inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight};}));
 assert.ok(boxes.every(box=>box.height>=44&&box.inside),'Both recovery actions must fit the actual narrow viewport');
 await page.locator('#world-loading-retry').click();await waitResult('retryResult');
 assert.deepEqual(await page.evaluate(()=>globalThis.preloadTest.retryResult),{ready:true,attempts:2});assert.equal(retryable.requests,2);
 assert.equal(await visible('#world-loading'),false);assert.equal(await focused(),'start');
 for(const action of ['button','escape']){
  await page.evaluate(plan=>{const h=globalThis.preloadTest;h.dismissResult=null;h.dismissTask=h.runRetry(plan).then(result=>{h.dismissResult=result;});},requestPlan(denied));
  await page.locator('#world-loading-error').waitFor({state:'visible'});
  if(action==='button')await page.locator('#world-loading-cancel').click();else await page.keyboard.press('Escape');
  await waitResult('dismissResult');assert.deepEqual(await page.evaluate(()=>globalThis.preloadTest.dismissResult),{ready:false,attempts:1});
  assert.equal(await focused(),'start');assert.equal(await visible('#world-loading'),false);
 }
 assert.equal(denied.requests,2,'Dismissing an error must not silently retry');

 // Committing a transition can remove cancellation. Focus must remain modal.
 await page.evaluate(()=>{const h=globalThis.preloadTest;document.getElementById('start').focus();h.overlay.open('Welt wird betreten',{cancel:()=>{}});h.overlay.setCancel(null);});
 assert.equal(await focused(),'world-loading','Hiding the focused Cancel button must transfer focus to the dialog');
 await page.keyboard.press('Tab');assert.equal(await focused(),'world-loading','No-action phase must not let Tab reach the game behind it');
 await page.keyboard.press('Shift+Tab');assert.equal(await focused(),'world-loading');
 await page.evaluate(()=>globalThis.preloadTest.overlay.close());assert.equal(await focused(),'start');

 // Native indeterminate state and reduced motion, using the shipped CSS.
 await page.setViewportSize({width:844,height:390});await page.emulateMedia({reducedMotion:'reduce'});
 const motion=await page.evaluate(async()=>{
  const h=globalThis.preloadTest;h.overlay.open('Grafik vorbereiten',{cancel:()=>{}});h.overlay.update({phase:'Schatten vorbereiten',ratio:null});await h.module.nextPaint();
  const progress=document.getElementById('world-loading-progress'),button=document.getElementById('world-loading-cancel').getBoundingClientRect(),logo=document.querySelector('.world-loading-logo');
  return {animation:getComputedStyle(document.querySelector('.world-loading-progress-shell'),'::after').animationName,position:progress.position,hasValue:progress.hasAttribute('value'),buttonInside:button.top>=0&&button.bottom<=innerHeight&&button.height>=44,logoDecoded:logo.complete&&logo.naturalWidth===640};
 });
 assert.equal(motion.animation,'none');assert.equal(motion.position,-1);assert.equal(motion.hasValue,false);assert.ok(motion.buttonInside&&motion.logoDecoded);
 await page.emulateMedia({reducedMotion:'no-preference'});
 assert.notEqual(await page.locator('.world-loading-progress-shell').evaluate(node=>getComputedStyle(node,'::after').animationName),'none');
 await page.evaluate(()=>globalThis.preloadTest.overlay.close());
 const gpu=await page.evaluate(async()=>{const {verifyWorldPreparation}=await import('/world-preload-gpu.js');return verifyWorldPreparation();});
 assert.equal(gpu.three,'170');assert.ok(gpu.webgl2&&gpu.qualityUnchanged&&gpu.identityUnchanged&&gpu.targetRestored);
 // Replace the tiny byte-plan fixtures only after checking the HTTP cache.
 const slots={'luxury-suv':'alpina','boxy-off-roader':'silverado','grand-tourer':'malibu',
  'mid-engine-supercar':'corvette','muscle-coupe':'golf16','mustang-fastback':'golf92'};
 const fleet=[];
 for(const [model,slug] of Object.entries(slots)){
  const body=await readFile(new URL('../optional-vehicles/fleet/'+slug+'-lod0.glb',import.meta.url));
  const file=asset(prefix+'premium-vehicles/'+model+'-lod0-png.glb',body);
  fleet.push({...record(file),model,lod:0});
 }
 manifests.set(prefix+'premium-vehicles/manifest.json',{format:'second-live-premium-vehicles-v2',files:fleet});
 const carRequests=[];
 page.on('request',req=>{if(req.url().includes('/premium-vehicles/')&&req.url().includes('.glb'))carRequests.push(new URL(req.url()).pathname.split('/').pop());});
 const actual=await page.evaluate(async keys=>(await import('/world-preload-gpu.js')).verifyOriginalFleet(keys),Object.keys(slots));
 assert.deepEqual(actual,{originals:7,requests:0});
 assert.deepEqual(carRequests.sort(),fleet.map(f=>f.file).sort());
 console.log('Six fleet GLBs, seven stable instances, no further loads on approach, driving or exit',actual);
 assert.ok([...files.values()].flatMap(file=>file.cookies).every(cookie=>cookie.includes('session=preload-browser-fixture')),'Asset reads must carry the same-origin session');
 assert.deepEqual(pageErrors,[]);
 console.log('Production loader in Chromium: measured streaming, native cold/warm HTTP cache, ETag 304 without model retransmission, real abort and successful retry verified.');
 console.log('Production overlay: actual Cancel/Retry/Escape handlers, focus trap/restoration, no-action phase, 390px recovery controls and reduced-motion/indeterminate state verified.');
 console.log('Production RoomRenderer preparation in real WebGL2: '+JSON.stringify(gpu));
 console.log('Fixture boundary: original HTML/CSS/branding, loader and renderer methods; bootstrap/updater disabled, tiny local asset bytes and a small Three scene. No full-game asset bank or complete 3D-game test.');
}finally{
 try{await browser?.close();}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
