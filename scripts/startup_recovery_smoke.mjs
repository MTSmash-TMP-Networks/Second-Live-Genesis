import assert from 'node:assert/strict';
import {startupAsset,startupFetch,startupHealth,startupError,startupAssetURL,startupProgress,avatarDownloadBudget,AssetTransferMonitor,assetTransferMonitor} from '../web/engine/startup_assets.js';

const path='/assets/polyhaven/textures/floor.jpg',original='/assets/polyhaven/1k/textures/floor.jpg';
const bytes=new Uint8Array([1,2,3]);
const network=()=>new Response(bytes,{headers:{'Content-Type':'image/jpeg','Content-Length':'3'}});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
{
 let loads=0,fetches=0;
 const texture={};
 assert.equal(await startupAsset({loadAsync:async url=>{loads++;assert.match(url,/^blob:/);assert.deepEqual(new Uint8Array(await(await fetch(url)).arrayBuffer()),bytes);return texture;}},path,{fetcher:(url,o)=>{fetches++;assert.equal(url,path+'?sl_boot=1');assert.equal(o.cache,'default');return network();}}),texture);
 assert.equal(loads,1);assert.equal(fetches,1,'Healthy boot does not duplicate downloads');
}
{
 const urls=[],requests=[];const texture={};
 const loader={loadAsync:async url=>{urls.push(url);if(urls.length===1)throw new Event('error');return texture;}};
 assert.equal(await startupAsset(loader,path,{delayMs:0,fetcher:(url,options)=>{requests.push([url,options.cache]);return network();}}),texture);
 assert.match(urls[0],/^blob:/);assert.match(urls[1],/^blob:/);
 assert.deepEqual(requests,[[path+'?sl_boot=1','default'],[path+'?sl_boot=1&sl_retry=1','no-store']]);
 for(const url of urls)await assert.rejects(fetch(url),'Recovery blob URL must be revoked');
}
{
 await assert.rejects(startupAsset({loadAsync:async()=>{throw new Event('error');}},path,{delayMs:0,fetcher:()=>new Response('',{status:404})}),e=>e.message.includes(path)&&e.message.includes('HTTP 404')&&!e.message.includes('[object Event]'));
 await assert.rejects(startupAsset({loadAsync:async()=>{throw new Event('error');}},path,{delayMs:0,fetcher:network}),e=>e.message.includes(path)&&e.message.includes('dekodieren'));
}
{
 let lateResolve,disposed=0,loads=0;
 const result=await startupAsset({loadAsync:()=>++loads===1?new Promise(resolve=>lateResolve=resolve):Promise.resolve('recovered')},path,{decodeMs:20,delayMs:0,fetcher:network});
 assert.equal(result,'recovered');lateResolve({dispose(){disposed++;}});await pause(0);assert.equal(disposed,1);
}
{
 let requests=0,updates=0;
 const health=await startupHealth({delayMs:0,fetcher:async()=>{requests++;if(requests===1)throw new TypeError('NetworkError');if(requests===2)return new Response('unavailable',{status:503});if(requests===3)return Response.json({ok:true,graphics_assets:false});return Response.json({ok:true,graphics_assets:true,revision:'test'});},onRetry:()=>updates++});
 assert.equal(health.revision,'test');assert.equal(requests,4);assert.equal(updates,3);
 await assert.rejects(startupHealth({attempts:2,delayMs:0,fetcher:()=>Response.json({ok:true,graphics_assets:false})}),/Lokale Grafikdateien fehlen/);
}
{
 const modes=[];let calls=0;
 const data=await startupFetch('/assets/polyhaven/world-models/table.glb?v=abc',async r=>{const b=await r.arrayBuffer();if(b.byteLength!==3)throw Error('Ungültige GLB-Größe');return b;},{firstCache:'default',bootAsset:true,delayMs:0,fetcher:(url,options)=>{modes.push([url,options.cache]);calls++;return new Response(calls===1?bytes.slice(0,1):bytes);}});
 assert.equal(data.byteLength,3);assert.deepEqual(modes,[['/assets/polyhaven/world-models/table.glb?v=abc&sl_boot=1','default'],['/assets/polyhaven/world-models/table.glb?v=abc&sl_boot=1&sl_retry=1','no-store']]);
 let cancelled=false;
 await assert.rejects(startupFetch('/api/health',r=>r.json(),{attempts:1,timeoutMs:20,fetcher:(_,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{cancelled=true;reject(Error('aborted'));},{once:true}))}),e=>/Kein Ladefortschritt|Gesamtes Ladezeitlimit/.test(e.message)&&!e.message.includes('aborted'));
 assert.equal(cancelled,true);
}
{
 // Model the user's 2 MB transfer: total duration exceeds the idle deadline,
 // but every chunk advances. Do not retain an opaque image request.
 const size=2*1024*1024,block=new Uint8Array(size/8);
 let fetches=0,loads=0,retries=0;const progress=[];
 const result=await startupAsset({loadAsync:async url=>{loads++;return (await(await fetch(url)).arrayBuffer()).byteLength;}},path,{
  inactivityMs:100,totalMs:2000,delayMs:0,onProgress:p=>progress.push(p),onRetry:()=>retries++,
  fetcher:()=>{fetches++;let sent=0;return new Response(new ReadableStream({async pull(c){await pause(35);c.enqueue(block);if(++sent===8)c.close();}}),{headers:{'Content-Type':'image/jpeg','Content-Length':String(size)}});}
 });
 assert.equal(result,size);assert.equal(fetches,1);assert.equal(loads,1);assert.equal(retries,0);
 assert.equal(progress[0].loaded,0);assert.deepEqual(progress.at(-1),{loaded:size,total:size});
}
{
 // Stalled partial body must be cancelled before the fresh retry begins.
 let calls=0,cancels=0,aborts=0,retries=0;
 const result=await startupAsset({loadAsync:async url=>(await(await fetch(url)).arrayBuffer()).byteLength},path,{
  inactivityMs:40,totalMs:1000,delayMs:0,onRetry:(_,error)=>{retries++;assert.match(error,/Kein Ladefortschritt/);},
  fetcher:(_,options)=>{calls++;if(calls===1){options.signal.addEventListener('abort',()=>aborts++,{once:true});return new Response(new ReadableStream({start(c){c.enqueue(bytes.slice(0,1));},cancel(){cancels++;}}),{headers:{'Content-Length':'3'}});}assert.equal(cancels,1);assert.equal(aborts,1);return network();}
 });
 assert.equal(result,3);assert.equal(calls,2);assert.equal(retries,1);
}
{
 // A trickle of bytes cannot extend the overall limit forever.
 let cancelled=false;
 await assert.rejects(startupFetch('/api/health',r=>r.arrayBuffer(),{attempts:1,inactivityMs:150,totalMs:100,
  fetcher:()=>new Response(new ReadableStream({async pull(c){await pause(15);try{c.enqueue(Uint8Array.of(1));}catch{}},cancel(){cancelled=true;}}))
 }),/Gesamtes Ladezeitlimit/);
 assert.equal(cancelled,true);
}
{
 // Truncated bytes never reach the decoder; only a complete fresh asset is used.
 let calls=0,loads=0;
 await startupAsset({loadAsync:async()=>{loads++;return {}; }},path,{delayMs:0,fetcher:()=>++calls===1?new Response(bytes.slice(0,1),{headers:{'Content-Length':'3'}}):network()});
 assert.equal(calls,2);assert.equal(loads,1);
}
{
 // The same material's 1K map is permitted only after two failed 2K transfers.
 let falls=0;const calls=[];
 const result=await startupAsset({loadAsync:async url=>(await(await fetch(url)).arrayBuffer()).byteLength},path,{delayMs:0,fallbackURL:original,onFallback:()=>falls++,fetcher:url=>{calls.push(url);return url.startsWith(original)?network():new Response('',{status:503});}});
 assert.equal(result,3);assert.equal(falls,1);
 assert.deepEqual(calls,[path+'?sl_boot=1',path+'?sl_boot=1&sl_retry=1',original+'?sl_boot=1']);
}
{
 // Compression makes the wire Content-Length unsuitable for progress or validation.
 const progress=[];
 await startupFetch('/api/health',r=>r.arrayBuffer(),{attempts:1,onProgress:p=>progress.push(p),fetcher:()=>new Response(bytes,{headers:{'Content-Encoding':'gzip','Content-Length':'100'}})});
 assert.deepEqual(progress.at(-1),{loaded:3,total:null});
}
{
 // Ryan, the Standardfigur, is 13,017,120 bytes in the original manifest.
 // Reproduce a transfer slower than the previous 120-second deadline using
 // a scaled clock: 1 MiB per 45ms represents ~76 KiB/s at 300x speed.
 const size=13017120, budget=avatarDownloadBudget(size),scale=300;
 assert.equal(avatarDownloadBudget(744628).totalMs,120000,'Small avatars retain the current deadline');
 assert.equal(budget.inactivityMs,30000);assert.ok(budget.totalMs>165000&&budget.totalMs<=900000);
 assert.ok(avatarDownloadBudget(100*1024*1024).totalMs<=900000);
 let sent=0,attempts=0,retries=0;const progress=[];
 const begin=performance.now();
 const result=await startupFetch('/assets/avatars/data/ryan_smart.glb',r=>r.arrayBuffer(),{
  attempts:2,...budget,totalMs:budget.totalMs/scale,inactivityMs:budget.inactivityMs/scale,delayMs:0,maxBytes:size,
  onRetry:()=>retries++,onProgress:p=>progress.push(p),
  fetcher:()=>{attempts++;return new Response(new ReadableStream({async pull(c){
   await pause(45);const count=Math.min(size-sent,1024*1024);c.enqueue(new Uint8Array(count));sent+=count;if(sent===size)c.close();
  }}),{headers:{'Content-Length':String(size)}});}
 });
 assert.ok(performance.now()-begin>120000/scale,'Fixture must exceed the old total deadline');
 assert.equal(result.byteLength,size);assert.equal(attempts,1);assert.equal(retries,0);
 assert.deepEqual(progress.at(-1),{loaded:size,total:size});
}
assert.equal(startupError(new Event('error')),'Browser konnte die Datei nicht laden oder dekodieren');
assert.equal(startupError(new Error('WebGL context creation failed')),'WebGL context creation failed');
assert.equal(startupAssetURL(path+'?v=abc'),path+'?v=abc&sl_boot=1');
assert.match(startupProgress('Material',{loaded:1048576,total:2097152}),/1,0 MB \/ 2,0 MB/);
console.log('Startup recovery: progressive 2 MB and slow full-size Standardfigur streams, cancel-before-retry, byte validation, service worker bypass, temporary 1K fallback, native Event and server restart passed');

{
 // Shared diagnostics use actual decoded chunks and confirmed cache hits.
 let now=0;const m=new AssetTransferMonitor(()=>now);
 const a=m.begin('/assets/polyhaven/world-models/prop-workbench-png.glb');
 m.start();const b=m.begin('/assets/avatars/data/ryan_smart.glb');
 assert.equal(m.snapshot().active,2);
 a.response(new Response());b.response(new Response(null,{headers:{'X-SecondLive-Asset-Cache':'hit'}}));
 a.receive(1024);b.receive(2048);now=500;
 assert.deepEqual(m.snapshot(),{active:2,receiving:2,received:3072,rate:6144,cached:0,files:['prop-workbench-png.glb','ryan_smart.glb']});
 b.end(true);a.end();a.receive(1);b.end(true);now=1000;
 assert.equal(m.snapshot().received,3072);assert.equal(m.snapshot().cached,1);assert.equal(m.snapshot().active,0);assert.equal(m.snapshot().rate,0);
 m.stop();m.start();assert.equal(m.snapshot().received,0);assert.equal(m.snapshot().cached,0);
 assert.equal(m.begin('/api/health'),null);m.stop();
}
{
 assetTransferMonitor.start();let release,decodeStarted=false;
 const delayed=startupFetch('/assets/polyhaven/world-models/prop-workbench-png.glb',async r=>{assert.equal((await r.arrayBuffer()).byteLength,3);decodeStarted=true;await new Promise(r=>release=r);},{
  fetcher:()=>new Response(bytes,{headers:{'X-SecondLive-Asset-Cache':'hit'}}),firstCache:'default',attempts:1});
 await pause(5);assert.ok(decodeStarted);assert.equal(assetTransferMonitor.snapshot().active,0,'Body is complete before model decode');
 assert.equal(assetTransferMonitor.snapshot().received,3);assert.equal(assetTransferMonitor.snapshot().cached,1);release();await delayed;
 await assert.rejects(startupFetch('/assets/polyhaven/world-models/prop-workbench-png.glb',r=>r.arrayBuffer(),{attempts:1,inactivityMs:15,fetcher:()=>new Response(new ReadableStream({start(){}}))}),/Kein Ladefortschritt/);
 assert.equal(assetTransferMonitor.snapshot().active,0);assetTransferMonitor.stop();
}
console.log('Live asset transfer diagnostics and independent body/decode lifecycle passed');
