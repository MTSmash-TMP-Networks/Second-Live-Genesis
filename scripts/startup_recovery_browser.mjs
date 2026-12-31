import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {chromium,firefox} from 'playwright-core';

const engine=readFileSync(new URL('../node_modules/three/build/three.module.js',import.meta.url));
const recovery=readFileSync(new URL('../web/engine/startup_assets.js',import.meta.url));
const worker=readFileSync(new URL('../web/asset-cache-worker.js',import.meta.url));
const cacheClient=readFileSync(new URL('../web/asset-cache.js',import.meta.url));
// Real, decodable 1x1 PNG (not a mock TextureLoader).
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4r6DwHwAFoAI/bCDQEQAAAABJRU5ErkJggg==','base64');
const imagePath='/assets/polyhaven/textures/floor.png';
const cachedPath='/assets/polyhaven/textures/verified-floor.png',cachedHash=createHash('sha256').update(png).digest('hex');
let cachedRequests=0;
// Deterministic noisy RGB image: >2 MiB of real decodable data, matching
// the size and 4096×4096 dimensions of the user's failing floor textures.
function chunk(kind,data){
 const type=Buffer.from(kind),body=Buffer.concat([type,data]);
 let crc=0xffffffff;
 for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 const head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE((crc^0xffffffff)>>>0);
 return Buffer.concat([head,body,tail]);
}
const width=4096,height=4096,stride=width*3+1;
const raw=Buffer.alloc(stride*height);let seed=123456789;
for(let y=0;y<192;y++)for(let x=1;x<stride;x++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;raw[y*stride+x]=seed&255;}
const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
const large=Buffer.concat([png.subarray(0,8),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
assert.ok(large.length>2*1024*1024);
const largePath='/assets/polyhaven/2k/textures/wooden_floor_01/color.png';
const largeHash=createHash('sha256').update(large).digest('hex');
const largeRequests=[];let health=0,images=0,broken=false;
const server=createServer((req,res)=>{
 const parsed=new URL(req.url,'http://localhost'),path=parsed.pathname;
 const send=(status,type,body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);};
 if(path==='/'){
  res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:"});
  return res.end('<!doctype html><canvas id="world"></canvas>');
 }
 if(path==='/three.module.js')return send(200,'text/javascript',engine);
 if(path==='/startup_assets.js')return send(200,'text/javascript',recovery);
 if(path==='/asset-cache-worker.js')return send(200,'text/javascript',worker);
 if(path==='/asset-cache.js')return send(200,'text/javascript',cacheClient);
 if(path==='/api/health')return ++health===1?send(503,'text/plain','Restarting'):send(200,'application/json','{"ok":true,"graphics_assets":true}');
 if(path==='/assets/polyhaven/manifest.json')return send(200,'application/json',JSON.stringify({files:[{file:largePath.replace('/assets/polyhaven/',''),sha256:largeHash,bytes:large.length},{file:cachedPath.replace('/assets/polyhaven/',''),sha256:cachedHash,bytes:png.length}]}));
 if(path===cachedPath){cachedRequests++;res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length,'Cache-Control':'public,max-age=3600'});res.end(png);return;}
 if(path===largePath){
  largeRequests.push(parsed.search);
  res.writeHead(200,{'Content-Type':'image/png','Content-Length':large.length,'Cache-Control':'no-store'});
  if(largeRequests.length===1){res.write(large.subarray(0,65536));setTimeout(()=>res.destroy(),40);return;}
  // Every chunk makes progress; the complete transfer takes longer than the
  // inactivity limit. A hard wall-clock image timeout would fail this case.
  let offset=0;const timer=setInterval(()=>{
   const end=Math.min(large.length,offset+Math.ceil(large.length/10));
   res.write(large.subarray(offset,end));offset=end;
   if(offset===large.length){clearInterval(timer);res.end();}
  },120);res.on('close',()=>clearInterval(timer));return;
 }
 if(path===imagePath){images++;if(broken)return send(404,'text/plain','Missing');return images===1?send(200,'image/png','corrupt image'):send(200,'image/png',png);}
 return send(404,'text/plain','Not found');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const kind=process.env.STARTUP_BROWSER||'chromium',type=kind==='firefox'?firefox:chromium;
let browser;const profile=mkdtempSync(join(tmpdir(),'second-live-startup-'));
const options={headless:true,...(process.env.CHROMIUM_PATH&&kind==='chromium'?{executablePath:process.env.CHROMIUM_PATH}:{}),...(kind==='chromium'?{args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']}: {})};
try{
 browser=await type.launchPersistentContext(profile,options);
 let page=browser.pages()[0]||await browser.newPage();
 await page.goto(base);
 // The service worker must control subsequent cold/reloaded documents.
 await page.evaluate(async()=>{
  await navigator.serviceWorker.register('/asset-cache-worker.js');
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
 });
 await page.reload();
 const actual=await page.evaluate(async path=>{
  const THREE=await import('/three.module.js'),{startupAsset,startupHealth}=await import('/startup_assets.js');
  const health=await startupHealth({delayMs:5});
  const loader=new THREE.TextureLoader();let retries=0;
  const t=await startupAsset(loader,path,{timeoutMs:5000,onRetry:()=>retries++});
  const result={health:health.ok,retries,width:t.image.width,height:t.image.height,controlled:!!navigator.serviceWorker.controller};
  t.dispose();return result;
 },imagePath);
 assert.deepEqual(actual,{health:true,retries:1,width:1,height:1,controlled:true});
 assert.equal(health,2);assert.equal(images,2);
 // This healthy boot texture must become a persistent, validated cache hit.
 const chosen=await page.evaluate(async path=>{
  const {assetCacheMessage}=await import('/asset-cache.js');
  const response=await fetch(path+'?sl_boot=1');await response.arrayBuffer();
  const state=await assetCacheMessage('configure',1);return state;
 },cachedPath);
 assert.equal(chosen?.requestedBytes,1024**3);
 await page.waitForFunction(async hash=>{
  const cache=await caches.open('second-live-assets-v1');
  return !!await cache.match(location.origin+'/.__second_live_asset__/sha256-'+hash);
 },cachedHash);
 assert.equal(cachedRequests,1);
 // A full browser process restart with the same on-disk profile, not just
 // a soft reload. Keep the previously registered worker and original cache.
 await browser.close();browser=await type.launchPersistentContext(profile,options);
 page=browser.pages()[0]||await browser.newPage();await page.goto(base);
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const reused=await page.evaluate(async path=>{
  const {assetCacheMessage}=await import('/asset-cache.js');
  const response=await fetch(path+'?sl_boot=1',{cache:'reload'});const length=(await response.arrayBuffer()).byteLength;
  const state=await assetCacheMessage();return {cache:response.headers.get('X-SecondLive-Asset-Cache'),length,profile:state?.requestedBytes,files:state?.cachedFiles};
 },cachedPath);
 assert.equal(reused.cache,'hit');assert.equal(reused.length,png.length);assert.equal(reused.profile,1024**3);assert.ok(reused.files>=1);assert.equal(cachedRequests,1);

 const second=await page.evaluate(async path=>{
  const THREE=await import('/three.module.js'),{startupAsset}=await import('/startup_assets.js');let retries=0;
  const t=await startupAsset(new THREE.TextureLoader(),path,{onRetry:()=>retries++});
  t.dispose();return retries;
 },imagePath);
 assert.equal(second,0);assert.equal(images,3);
 broken=true;await page.reload();
 const error=await page.evaluate(async path=>{
  const THREE=await import('/three.module.js'),{startupAsset}=await import('/startup_assets.js');
  try{await startupAsset(new THREE.TextureLoader(),path,{timeoutMs:5000});return 'unexpected success';}catch(e){return e.message;}
 },imagePath);
 assert.match(error,/floor\.png\).*HTTP 404/);assert.ok(!error.includes('[object Event]'));
 const largeResult=await page.evaluate(async ({path,size,hash})=>{
  const THREE=await import('/three.module.js'),{startupAsset}=await import('/startup_assets.js');
  const storage=await caches.open('second-live-assets-v1');
  // Simulate an old persistent cache entry that looks valid by metadata but
  // whose bytes do not match the pinned hash. Startup must reject it.
  await storage.put(location.origin+'/.__second_live_asset__/sha256-'+hash,new Response(new Uint8Array(size),{headers:{'Content-Type':'image/png','Content-Length':String(size),'X-SecondLive-Asset-Hash':hash}}));
  let retries=0;const progress=[];
  const texture=await startupAsset(new THREE.TextureLoader(),path,{inactivityMs:600,totalMs:10000,delayMs:5,onRetry:()=>retries++,onProgress:p=>progress.push(p)});
  const result={width:texture.image.width,height:texture.image.height,retries,last:progress.at(-1),controlled:!!navigator.serviceWorker.controller};
  texture.dispose();return result;
 },{path:largePath,size:large.length,hash:largeHash});
 assert.deepEqual(largeResult,{width,height,retries:1,last:{loaded:large.length,total:large.length},controlled:true});
 assert.deepEqual(largeRequests,['?sl_boot=1','?sl_boot=1&sl_retry=1']);
 const cleared=await page.evaluate(async()=>{
  const {assetCacheMessage}=await import('/asset-cache.js');localStorage.setItem('test-account-state','keep');
  const state=await assetCacheMessage('clear');return {files:state?.cachedFiles,profile:state?.requestedBytes,account:localStorage.getItem('test-account-state')};
 });
 assert.deepEqual(cleared,{files:0,profile:1024**3,account:'keep'});
 console.log(kind+': verified boot cache and profile survive real browser restart, corruption bypass, asset-only clear, interrupted/progressive >2 MiB transfer and decode passed');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(profile,{recursive:true,force:true});}
