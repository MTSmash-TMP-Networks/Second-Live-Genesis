import assert from 'node:assert/strict';
import {startupAsset,startupFetch,startupHealth,startupError} from '../web/engine/startup_assets.js';

const path='/assets/polyhaven/textures/floor.jpg';
const bytes=new Uint8Array([1,2,3]);
const network=()=>new Response(bytes,{headers:{'Content-Type':'image/jpeg'}});
{
 let loads=0,fetches=0;
 const texture={};
 assert.equal(await startupAsset({loadAsync:async()=>{loads++;return texture;}},path,{fetcher:()=>{fetches++;return network();}}),texture);
 assert.equal(loads,1);assert.equal(fetches,0,'Healthy boot does not duplicate downloads');
}
{
 const urls=[],requests=[];const texture={};
 const loader={loadAsync:async url=>{urls.push(url);if(url===path)throw new Event('error');return texture;}};
 assert.equal(await startupAsset(loader,path,{fetcher:(url,options)=>{requests.push([url,options.cache]);return network();}}),texture);
 assert.equal(urls[0],path);assert.match(urls[1],/^blob:/);
 assert.deepEqual(requests,[[path,'no-store']]);
 await assert.rejects(fetch(urls[1]),'Recovery blob URL must be revoked');
}
{
 await assert.rejects(startupAsset({loadAsync:async()=>{throw new Event('error');}},path,{fetcher:()=>new Response('',{status:404})}),e=>e.message.includes(path)&&e.message.includes('HTTP 404')&&!e.message.includes('[object Event]'));
 await assert.rejects(startupAsset({loadAsync:async()=>{throw new Event('error');}},path,{fetcher:()=>network()}),e=>e.message.includes(path)&&e.message.includes('dekodieren'));
}
{
 let lateResolve,disposed=0;
 const result=await startupAsset({loadAsync:url=>url===path?new Promise(resolve=>lateResolve=resolve):Promise.resolve('recovered')},path,{timeoutMs:15,fetcher:network});
 assert.equal(result,'recovered');lateResolve({dispose(){disposed++;}});await new Promise(r=>setTimeout(r,0));assert.equal(disposed,1);
}
{
 let requests=0,updates=0;
 const health=await startupHealth({delayMs:0,fetcher:async()=>{requests++;if(requests===1)throw new TypeError('NetworkError');if(requests===2)return new Response('unavailable',{status:503});if(requests===3)return Response.json({ok:true,graphics_assets:false});return Response.json({ok:true,graphics_assets:true,revision:'test'});},onRetry:()=>updates++});
 assert.equal(health.revision,'test');assert.equal(requests,4);assert.equal(updates,3);
 await assert.rejects(startupHealth({attempts:2,delayMs:0,fetcher:()=>Response.json({ok:true,graphics_assets:false})}),/Lokale Grafikdateien fehlen/);
}
{
 const modes=[];let calls=0;
 const data=await startupFetch('/assets/polyhaven/world-models/table.glb',async r=>{const b=await r.arrayBuffer();if(b.byteLength!==3)throw Error('Ungültige GLB-Größe');return b;},{firstCache:'default',delayMs:0,fetcher:(_,options)=>{modes.push(options.cache);calls++;return new Response(calls===1?bytes.slice(0,1):bytes);}});
 assert.equal(data.byteLength,3);assert.deepEqual(modes,['default','no-store']);
 let cancelled=false;
 await assert.rejects(startupFetch('/api/health',r=>r.json(),{attempts:1,timeoutMs:15,fetcher:(_,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{cancelled=true;reject(Error('aborted'));},{once:true}))}),/Zeitlimit/);
 assert.equal(cancelled,true);
}
assert.equal(startupError(new Event('error')),'Browser konnte die Datei nicht laden oder dekodieren');
assert.equal(startupError(new Error('WebGL context creation failed')),'WebGL context creation failed');
console.log('Startup recovery: successful cache path, native Event, HTTP failure, bounded timeout, server restart, GLB retry and error detail passed');
