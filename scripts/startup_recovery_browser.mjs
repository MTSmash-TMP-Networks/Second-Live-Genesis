import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium,firefox} from 'playwright-core';

const engine=readFileSync(new URL('../node_modules/three/build/three.module.js',import.meta.url));
const recovery=readFileSync(new URL('../web/engine/startup_assets.js',import.meta.url));
const worker=readFileSync(new URL('../web/asset-cache-worker.js',import.meta.url));
// Real, decodable 1x1 PNG (not a mock TextureLoader).
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4r6DwHwAFoAI/bCDQEQAAAABJRU5ErkJggg==','base64');
const imagePath='/assets/polyhaven/textures/floor.png';
let health=0,images=0,broken=false;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const send=(status,type,body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);};
 if(path==='/')return send(200,'text/html','<!doctype html><canvas id="world"></canvas>');
 if(path==='/three.module.js')return send(200,'text/javascript',engine);
 if(path==='/startup_assets.js')return send(200,'text/javascript',recovery);
 if(path==='/asset-cache-worker.js')return send(200,'text/javascript',worker);
 if(path==='/api/health')return ++health===1?send(503,'text/plain','Restarting'):send(200,'application/json','{"ok":true,"graphics_assets":true}');
 if(path==='/assets/polyhaven/manifest.json')return send(200,'application/json','{"files":[]}');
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
 // A full browser process restart with the same on-disk profile, not just
 // a soft reload. Keep the previously registered worker and original cache.
 await browser.close();browser=await type.launchPersistentContext(profile,options);
 page=browser.pages()[0]||await browser.newPage();await page.goto(base);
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
 console.log(kind+': real browser Image loader, service worker, restart/reload recovery and useful permanent error passed');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(profile,{recursive:true,force:true});}
