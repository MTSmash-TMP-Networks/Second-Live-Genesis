// Exercise the real service worker/CacheStorage, including browser reload and
// asset replacement. Tiny original-byte fixtures keep this under a few seconds.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {gzipSync} from 'node:zlib';
import {chromium,firefox} from 'playwright-core';
const useFirefox=process.env.SECOND_LIVE_BROWSER==='firefox',browserType=useFirefox?firefox:chromium;
const scripts=new Map(await Promise.all(['asset-cache.js','asset-cache-worker.js'].map(async name=>['/'+name,await readFile(new URL('../web/'+name,import.meta.url))])));
const path='/assets/polyhaven/vehicles/taxi-lod0-png.glb',manifest='/assets/polyhaven/vehicles/manifest.json';
let body=Buffer.alloc(64*1024,7),assetRequests=0,apiRequests=0;
const digest=()=>createHash('sha256').update(body).digest('hex');
const server=createServer((req,res)=>{
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'");
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Asset cache regression</title>');return;}
 if(scripts.has(req.url)){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(scripts.get(req.url));return;}
 if(req.url===manifest){res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({files:[{file:path.split('/').at(-1),bytes:body.length,sha256:digest()}]}));return;}
 if(req.url===path){assetRequests++;const wire=gzipSync(body);res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':wire.length,'Content-Encoding':'gzip','X-SecondLive-Decoded-Length':body.length,'Vary':'Accept-Encoding','Cache-Control':'public, max-age=3600'});res.end(wire);return;}
 if(req.url==='/api/free-world'){apiRequests++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({revision:apiRequests}));return;}
 res.writeHead(404);res.end();
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try{
 browser=await browserType.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:process.env.SECOND_LIVE_BROWSER?{}:{channel:'chrome'},headless:true,...!useFirefox?{args:['--disable-dev-shm-usage']}:{}});
 const page=await browser.newPage(),base='http://127.0.0.1:'+server.address().port;
 await page.goto(base);
 assert.equal(await page.evaluate(async()=>{const {prepareAssetCache}=await import('/asset-cache.js');return prepareAssetCache();}),true);
 const fetchAsset=()=>page.evaluate(async path=>{const r=await fetch(path),bytes=new Uint8Array(await r.arrayBuffer());return {cached:r.headers.get('X-SecondLive-Asset-Cache'),length:bytes.length,first:bytes[0]};},path);
 const first=await fetchAsset();assert.deepEqual(first,{cached:null,length:64*1024,first:7});
 const copies=await Promise.all([fetchAsset(),fetchAsset()]);assert.ok(copies.every(r=>r.cached==='hit'));assert.equal(assetRequests,1);
 await page.reload();const afterReload=await fetchAsset();assert.equal(afterReload.cached,'hit');assert.equal(assetRequests,1);
 body=Buffer.alloc(64*1024,9);
 await page.evaluate(async manifest=>{await(await fetch(manifest,{cache:'no-store'})).json();},manifest);
 const replaced=await fetchAsset();assert.equal(replaced.first,9);assert.equal(assetRequests,2);
 const newCached=await fetchAsset();assert.equal(newCached.cached,'hit');assert.equal(newCached.first,9);assert.equal(assetRequests,2);
 const state=await page.evaluate(async()=>Promise.all([fetch('/api/free-world').then(r=>r.json()),fetch('/api/free-world').then(r=>r.json())]));
 assert.deepEqual(state.map(s=>s.revision).sort(),[1,2]);assert.equal(apiRequests,2,'world state never enters the public asset cache');
 console.log('Real service worker: gzip decode, exact cache bytes, cache miss/hit, joined requests, reload persistence, manifest replacement and uncached world state passed');
}finally{
 try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
}
