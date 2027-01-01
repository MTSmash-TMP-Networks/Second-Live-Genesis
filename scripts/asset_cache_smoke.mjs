import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {webcrypto,createHash} from 'node:crypto';
const read=name=>{
 for(const path of [new URL('../web/'+name,import.meta.url),new URL('./'+name,import.meta.url)])if(existsSync(path))return readFileSync(path,'utf8');
 throw Error('Missing fixture source '+name);
};
const moduleURL=name=>'data:text/javascript;base64,'+Buffer.from(read(name)).toString('base64');
// Production uses a classic service worker for Firefox ESR compatibility.
// Add exports only inside this Node fixture, leaving the served worker intact.
const workerModule=read('asset-cache-worker.js')+'\nexport {AssetCacheRuntime,ASSET_CACHE_LIMITS,assetManifestEntries};';
const {AssetCacheRuntime,ASSET_CACHE_LIMITS,assetManifestEntries}=await import('data:text/javascript;base64,'+Buffer.from(workerModule).toString('base64'));
const origin='https://game.second-live.test',folder='/assets/polyhaven/world-models/',url=folder+'house-a-png.glb';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const payload=Uint8Array.of(1,2,3,4),record=bytes=>({file:'house-a-png.glb',bytes:bytes.length,sha256:sha(bytes)});
class MemoryCache{
 constructor(){this.rows=new Map();this.keyCalls=0;this.matchCalls=0;}
 key(request){return typeof request==='string'?request:request.url;}
 async match(request){this.matchCalls++;const row=this.rows.get(this.key(request));return row?new Response(row.bytes,{status:row.status,headers:row.headers}):undefined;}
 async put(request,response){this.rows.set(this.key(request),{bytes:await response.arrayBuffer(),status:response.status,headers:[...response.headers]});}
 async keys(){this.keyCalls++;return [...this.rows.keys()].map(url=>new Request(url));}
 async delete(request){return this.rows.delete(this.key(request));}
}
function fixture({body=payload,manifest=record(payload),cache=new MemoryCache(),limits={},storage=null,status=200,responseHeaders={},cacheStorage={open:async()=>cache}}={}){
 const calls=[],jobs=[];let currentBody=body,currentManifest=manifest;
 const fetcher=async request=>{
  const path=new URL(request.url).pathname;calls.push({path,headers:request.headers,cache:request.cache});
  if(path===folder+'manifest.json')return new Response(JSON.stringify({files:[currentManifest]}),{headers:{'Content-Type':'application/json'}});
  return new Response(currentBody,{status,headers:{'Content-Type':'model/gltf-binary',...responseHeaders}});
 };
 const make=()=>new AssetCacheRuntime({origin,fetcher,cacheStorage,storage,subtle:webcrypto.subtle,limits:{...ASSET_CACHE_LIMITS,...limits}});
 const runtime=make(),request=(path=url,options={})=>new Request(origin+path,options),fetch=(r=runtime,p=url,options={})=>r.respond(request(p,options),job=>jobs.push(job));
 return {runtime,cache,calls,make,fetch,request,update(bytes){currentBody=bytes;currentManifest=record(bytes);},async drain(){await Promise.all(jobs.splice(0));}};
}
{
 const f=fixture();
 for(const path of ['/api/free-world','/api/account','/game.js','/index.html','/assets/polyhaven/manifest.json/','/assets/polyhaven/world-models/house.glb?token=secret','/assets/polyhaven/2k/textures/wooden_floor_01/color.jpg?sl_boot=0','/assets/polyhaven/world-models/house.glb?v=abc&sl_boot=1&sl_retry=1'])assert.equal(f.runtime.accepts(f.request(path)),false,path);
 assert.equal(f.runtime.accepts(new Request('https://outside.test'+url)),false);
 assert.equal(f.runtime.accepts(f.request(url,{method:'POST'})),false);
 assert.equal(f.runtime.accepts(f.request(url,{headers:{Range:'bytes=0-8'}})),false);
 assert.equal(f.runtime.accepts(f.request()),true);
 assert.equal(f.runtime.accepts(f.request(url+'?sl_boot=1')),true);
 assert.equal(f.runtime.accepts(f.request('/engine/player_avatar_manifest.json')),true);
 assert.equal(f.runtime.accepts(f.request(folder+'manifest.json')),true);
}
{
 const f=fixture();
 const first=await f.fetch();assert.deepEqual(new Uint8Array(await first.arrayBuffer()),payload);await f.drain();
 const second=await f.fetch();assert.equal(second.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.deepEqual(new Uint8Array(await second.arrayBuffer()),payload);
 assert.equal(f.calls.filter(r=>r.path===url).length,1,'unchanged original bytes must not touch the network twice');
 const restarted=f.make(),persisted=await f.fetch(restarted);assert.equal(persisted.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.equal(f.calls.filter(r=>r.path===url).length,1,'cache survives worker/browser restarts');
 const newer=Uint8Array.of(8,7,6,5);f.update(newer);
 const updated=await f.fetch(f.make());assert.deepEqual(new Uint8Array(await updated.arrayBuffer()),newer);await f.drain();
 assert.equal(f.calls.filter(r=>r.path===url).length,2,'manifest hash changes select fresh original bytes');
 const fresh=f.make();await f.fetch(fresh);assert.equal(f.calls.filter(r=>r.path===url).length,2);
 const unversionedManifests=f.calls.filter(r=>r.path===folder+'manifest.json');assert.equal(unversionedManifests.length,4,'each fresh runtime checks the small authoritative manifest');
}
{
 const f=fixture();
 const responses=await Promise.all([f.fetch(),f.fetch(),f.fetch()]);await Promise.all(responses.map(r=>r.arrayBuffer()));await f.drain();
 assert.equal(f.calls.filter(r=>r.path===url).length,1,'parallel renderer and preloader requests join one verified transfer');
 assert.equal(f.runtime.stats.hits,2);
}
{
 // Slow, advancing model response must stay joined beyond the optional
 // cache wait used for disk reads/writes. No duplicate network transfer.
 const f=fixture({limits:{cacheWaitMs:15,transferIdleMs:1000}});
 const fetch=f.runtime.fetcher;
 f.runtime.fetcher=async request=>{
  if(new URL(request.url).pathname!==url)return fetch(request);
  f.calls.push({path:url});
  let i=0;
  const stream=new ReadableStream({async pull(controller){
   await new Promise(resolve=>setTimeout(resolve,30));
   if(i===payload.length)controller.close();else controller.enqueue(payload.slice(i,++i));
  }});
  return new Response(stream,{headers:{'Content-Type':'model/gltf-binary'}});
 };
 const first=await f.fetch();
 const firstBody=first.arrayBuffer();
 const second=await f.fetch();
 assert.deepEqual(new Uint8Array(await second.arrayBuffer()),payload);
 assert.deepEqual(new Uint8Array(await firstBody),payload);
 await f.drain();
 assert.equal(f.calls.filter(r=>r.path===url).length,1,'healthy slow transfers stay deduplicated');
}
{
 const f=fixture({body:Uint8Array.of(9,9,9,9)});await(await f.fetch()).arrayBuffer();await f.drain();
 assert.equal(f.cache.rows.size,0,'equal-length corrupt bytes must never poison the content-addressed cache');
 await(await f.fetch()).arrayBuffer();await f.drain();assert.equal(f.calls.filter(r=>r.path===url).length,2);
 const incomplete=fixture({body:Uint8Array.of(1,2)});await(await incomplete.fetch()).arrayBuffer();await incomplete.drain();assert.equal(incomplete.cache.rows.size,0);
 const oversized=fixture({body:Uint8Array.of(1,2,3,4,5,6)});await(await oversized.fetch()).arrayBuffer();await oversized.drain();assert.equal(oversized.cache.rows.size,0);
 const failed=fixture({status:503});assert.equal((await failed.fetch()).status,503);await failed.drain();assert.equal(failed.cache.rows.size,0);
}
{
 // Fetch returns decoded bytes even when wire Content-Length is smaller.
 // Verify and persist the original content, not the compressed wire metadata.
 const bytes=new Uint8Array(1024).fill(13),version=sha(bytes).slice(0,12),encoded={body:bytes,manifest:record(bytes),
  responseHeaders:{'Content-Encoding':'gzip','Content-Length':'33','ETag':'"wire"','Vary':'Accept-Encoding'}};
 const f=fixture(encoded),versioned=url+'?v='+version;
 assert.deepEqual(new Uint8Array(await(await f.fetch(f.runtime,versioned)).arrayBuffer()),bytes);await f.drain();
 assert.equal(f.calls.find(row=>row.path===url).cache,'default','verified versioned URL uses fresh HTTP cache');
 const hit=await f.fetch(f.make(),versioned);
 assert.equal(hit.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.equal(hit.headers.get('Content-Encoding'),null);
 assert.equal(hit.headers.get('ETag'),null);assert.equal(hit.headers.get('Content-Length'),String(bytes.length));
 assert.deepEqual(new Uint8Array(await hit.arrayBuffer()),bytes);
 const unversioned=fixture(encoded);await(await unversioned.fetch()).arrayBuffer();await unversioned.drain();
 assert.equal(unversioned.calls.find(row=>row.path===url).cache,'no-cache','mutable URL is still revalidated');
 const corrupt=fixture({...encoded,body:new Uint8Array(bytes.length).fill(12)});
 await(await corrupt.fetch()).arrayBuffer();await corrupt.drain();
 assert.equal(corrupt.cache.rows.size,0,'never cache a corrupt decoded body');
}

{
 const f=fixture({limits:{bytes:7,files:1}});await(await f.fetch()).arrayBuffer();await f.drain();
 const previous=[...f.cache.rows.keys()][0];f.update(Uint8Array.of(4,3,2,1));await(await f.fetch(f.make())).arrayBuffer();await f.drain();
 assert.equal(f.cache.rows.size,1);assert.equal(f.cache.rows.has(previous),false,'bounded disk cache evicts old versions');
 const denied=fixture({cacheStorage:{open:async()=>{throw Error('Storage disabled');}}});assert.deepEqual(new Uint8Array(await(await denied.fetch()).arrayBuffer()),payload);await denied.drain();
 assert.equal(denied.cache.rows.size,0,'storage denial falls back to ordinary network/HTTP cache');
 const quota=fixture({storage:{estimate:async()=>({quota:20,usage:0})}});await(await quota.fetch()).arrayBuffer();await quota.drain();assert.equal(quota.cache.rows.size,0,'leave storage headroom instead of filling the origin quota');
}
{
 const f=fixture();await(await f.fetch(f.runtime,url,{headers:{'X-SecondLive-Preload':'background'}})).arrayBuffer();await f.drain();
 assert.equal(f.calls.find(r=>r.path===url).headers.get('X-SecondLive-Preload'),'background','cache misses preserve paced background transfers');
 await(await f.fetch(f.runtime,url,{cache:'reload'})).arrayBuffer();await f.drain();assert.equal(f.calls.filter(r=>r.path===url).length,1,'Firefox reload requests retain verified immutable bytes');
 await(await f.fetch(f.runtime,url,{cache:'no-store'})).arrayBuffer();await f.drain();assert.equal(f.calls.filter(r=>r.path===url).length,2,'no-store remains a transparent network request');
}
{
 const f=fixture();await(await f.fetch()).arrayBuffer();await f.drain();
 f.runtime.beginNavigation();const unchanged=await f.fetch(f.runtime,url,{cache:'reload'});
 assert.equal(unchanged.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.equal(f.calls.filter(r=>r.path===url).length,1);
 assert.equal(f.calls.filter(r=>r.path.endsWith('manifest.json')).length,2,'new document refreshes only the small manifest');
 f.update(Uint8Array.of(7,7,7,7));f.runtime.beginNavigation();
 assert.deepEqual(new Uint8Array(await(await f.fetch(f.runtime,url,{cache:'reload'})).arrayBuffer()),Uint8Array.of(7,7,7,7));await f.drain();
 assert.equal(f.calls.filter(r=>r.path===url).length,2,'a new release still replaces changed bytes after reload');
}
{
 const entries=assetManifestEntries('/assets/polyhaven/nature/manifest.json',{files:[{file:'nature/grass.jpg',bytes:4,sha256:sha(payload)},{file:'../../api/session',bytes:4,sha256:sha(payload)}]});
 assert.deepEqual([...entries.keys()],['/assets/polyhaven/nature/grass.jpg']);
 const header=Buffer.from('blob '+payload.length+'\0'),gitsha=createHash('sha1').update(header).update(payload).digest('hex');
 const avatars=assetManifestEntries('/engine/rocketbox_manifest.json',{models:[{file:'noah_smart.glb',size:4,sha:gitsha}]});
 const entry=avatars.get('/assets/avatars/data/noah_smart.glb');assert.equal(entry.algorithm,'git-sha1');assert.equal(await fixture().runtime.verify(payload.buffer,entry),true);
 assert.equal(await fixture().runtime.verify(Uint8Array.of(4,3,2,1).buffer,entry),false);
 // Rocketbox's Git-blob hash is also a content address. Keep the browser's
 // native cache usable even if the bounded verified-cache writer is busy.
 const avatarURL='/assets/avatars/data/noah_smart.glb?v='+gitsha.slice(0,16),calls=[];
 const cache=new MemoryCache(),jobs=[];
 const runtime=new AssetCacheRuntime({origin,cacheStorage:{open:async()=>cache},subtle:webcrypto.subtle,fetcher:async request=>{
  if(new URL(request.url).pathname==='/engine/rocketbox_manifest.json')return Response.json({models:[{file:'noah_smart.glb',size:4,sha:gitsha}]});
  calls.push(request.cache);return new Response(payload);
 }});
 const res=await runtime.respond(new Request(origin+avatarURL),job=>jobs.push(job));await res.arrayBuffer();await Promise.all(jobs);
 assert.deepEqual(calls,['default'],'matching Git hash uses native HTTP cache');
 const hit=await runtime.respond(new Request(origin+avatarURL));assert.equal(hit.headers.get('X-SecondLive-Asset-Cache'),'hit');

}
{
 // A cache-only manifest fetch/stream can stall independently from a valid
 // asset. Abort it, release the asset and back off rather than retry-spam.
 for(const bodyStall of [false,true]){
  let manifests=0,assets=0,aborted=0;const jobs=[];
  const runtime=new AssetCacheRuntime({origin,subtle:webcrypto.subtle,cacheStorage:{open:async()=>new MemoryCache()},
   limits:{...ASSET_CACHE_LIMITS,manifestMs:15},fetcher:async request=>{
    if(new URL(request.url).pathname.endsWith('manifest.json')){
     manifests++;
     if(!bodyStall)return new Promise((_,reject)=>request.signal.addEventListener('abort',()=>{aborted++;reject(new DOMException('Aborted','AbortError'));},{once:true}));
     return new Response(new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('{"files":['));request.signal.addEventListener('abort',()=>{aborted++;controller.error(new DOMException('Aborted','AbortError'));},{once:true});}}));
    }
    assets++;return new Response(payload);
   }});
  const request=new Request(origin+url);
  assert.deepEqual(new Uint8Array(await(await runtime.respond(request,job=>jobs.push(job))).arrayBuffer()),payload);
  assert.equal(aborted,1);assert.equal(runtime.manifestJobs.size,0);
  await runtime.respond(request);await runtime.respond(request);await Promise.all(jobs);
  assert.equal(manifests,1,'failed manifest stays in backoff while ordinary assets remain available');assert.equal(assets,3);
 }
}
{
 // Boot must remain available when workers are unsupported, rejected, or the
 // browser never hands over control. No modal permission or hanging ready().
 let counter=0;
 const fresh=()=>import(moduleURL('asset-cache.js')+'#'+counter++);
 assert.equal(await(await fresh()).prepareAssetCache({secure:false,navigator:{}}),false);
 const listeners=new Set(),sw={addEventListener:(_n,fn)=>listeners.add(fn),removeEventListener:(_n,fn)=>listeners.delete(fn),register:()=>Promise.reject(Error('Denied'))};
 assert.equal(await(await fresh()).prepareAssetCache({secure:true,navigator:{serviceWorker:sw},timeoutMs:10}),false);assert.equal(listeners.size,0);
 sw.register=()=>{throw Error('Storage disabled');};assert.equal(await(await fresh()).prepareAssetCache({secure:true,navigator:{serviceWorker:sw},timeoutMs:10}),false);assert.equal(listeners.size,0);
 sw.register=()=>new Promise(()=>{});assert.equal(await(await fresh()).prepareAssetCache({secure:true,navigator:{serviceWorker:sw},timeoutMs:10}),false);assert.equal(listeners.size,0);
 sw.controller={scriptURL:origin+'/asset-cache-worker.js'};sw.register=()=>Promise.resolve({});assert.equal(await(await fresh()).prepareAssetCache({secure:true,navigator:{serviceWorker:sw},timeoutMs:10}),true);assert.equal(listeners.size,0);
}
{
 // After a full restart the optional backing store may stall. A successful
 // original network download must not wait for Cache Storage indefinitely.
 for(const cacheStorage of [
  {open:()=>new Promise(()=>{})},
  {open:()=>{throw Error('Storage disabled');}},
  {open:async()=>({match:()=>new Promise(()=>{}),keys:async()=>[],put:async()=>{}})}
 ]){
  const f=fixture({cacheStorage,limits:{cacheWaitMs:15}});
  const r=await f.fetch();assert.deepEqual(new Uint8Array(await r.arrayBuffer()),payload);
  assert.equal(f.calls.filter(r=>r.path===url).length,1);
  await f.drain();
 }
}
{
 // A previous background write may get stuck during restart. Concurrent
 // callers fall back to the original network response after a short wait.
 let resume;
 const cache=new MemoryCache();cache.put=()=>new Promise(resolve=>resume=resolve);
 const f=fixture({cache,limits:{cacheWaitMs:15}});
 await(await f.fetch()).arrayBuffer();
 const r=await f.fetch();assert.deepEqual(new Uint8Array(await r.arrayBuffer()),payload);
 assert.equal(f.calls.filter(r=>r.path===url).length,2);
 resume();await f.drain();
}
{
 // Mandatory startup now reuses exact originals from disk, except a direct
 // retry. Corrupted cached data with apparently valid headers is rejected.
 const f=fixture(),boot=url+'?sl_boot=1';
 await(await f.fetch(f.runtime,boot)).arrayBuffer();await f.drain();
 const reused=await f.fetch(f.make(),boot,{cache:'reload'});
 assert.equal(reused.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.deepEqual(new Uint8Array(await reused.arrayBuffer()),payload);
 const key=f.runtime.key({hash:sha(payload),algorithm:'sha256'});
 await f.cache.put(key,new Response(new Uint8Array(payload.length),{headers:{'Content-Length':String(payload.length),'X-SecondLive-Asset-Hash':sha(payload)}}));
 const recovered=await f.fetch(f.make(),boot);
 assert.equal(recovered.headers.get('X-SecondLive-Asset-Cache'),null);assert.deepEqual(new Uint8Array(await recovered.arrayBuffer()),payload);await f.drain();
 assert.equal(f.calls.filter(r=>r.path===url).length,2);
}
{
 // A GLB preloaded under its canonical URL is also the mandatory boot URL.
 // The boot marker is a request header: the native cache key is unchanged.
 const f=fixture(),canonical=url+'?v='+sha(payload).slice(0,12);
 const boot={headers:{'X-SecondLive-Boot-Asset':'1'}};
 await(await f.fetch(f.runtime,canonical)).arrayBuffer();await f.drain();
 const reused=await f.fetch(f.make(),canonical,boot);
 assert.equal(reused.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.deepEqual(new Uint8Array(await reused.arrayBuffer()),payload);
 const key=f.runtime.key({hash:sha(payload),algorithm:'sha256'});
 await f.cache.put(key,new Response(new Uint8Array(payload.length),{headers:{'Content-Length':String(payload.length),'X-SecondLive-Asset-Hash':sha(payload)}}));
 assert.deepEqual(new Uint8Array(await(await f.fetch(f.make(),canonical,boot)).arrayBuffer()),payload);await f.drain();
 assert.equal(f.calls.filter(r=>r.path===url).length,2,'A corrupt disk entry must be replaced');
}
{
 const player=assetManifestEntries('/engine/player_avatar_manifest.json',{models:[{file:'player-jason.glb',size:4,sha256:sha(payload)}]});
 assert.deepEqual(player.get('/assets/avatars/data/player-jason.glb'),{bytes:4,hash:sha(payload),algorithm:'sha256'});
}
{
 const assets=new MemoryCache(),meta=new MemoryCache(),cacheStorage={open:async name=>name==='second-live-assets-v1'?assets:meta};
 const f=fixture({cache:assets,cacheStorage,storage:{estimate:async()=>({quota:10*1024**3,usage:0})}});
 await(await f.fetch()).arrayBuffer();await f.drain();
 let state=await f.runtime.configure(4);
 assert.equal(state.requestedBytes,4*1024**3);assert.equal(state.budgetBytes,Math.floor(10*1024**3*.15));assert.equal(state.cachedFiles,1);assert.equal(state.cachedBytes,4);
 assert.equal((await f.make().status()).requestedBytes,4*1024**3,'profile survives worker restart');
 assert.equal((await f.runtime.configure(1)).budgetBytes,1024**3);
 await assert.rejects(f.runtime.configure(99),/Ungültiges/);
 // Unrelated storage in the same origin and the chosen profile must survive.
 await assets.put(origin+'/unrelated',new Response('keep'));
 await meta.put(origin+'/other-setting',new Response('keep'));
 state=await f.runtime.clear();assert.equal(state.cachedFiles,0);assert.equal(state.cachedBytes,0);
 assert.ok(await assets.match(origin+'/unrelated'));assert.ok(await meta.match(origin+'/other-setting'));
 assert.equal((await f.make().status()).requestedBytes,1024**3);
}
{
 // More than the old 192 files, no per-insert scan or quadratic header work.
 const assets=new MemoryCache(),meta=new MemoryCache(),rows=new Map();
 for(let i=0;i<240;i++){const bytes=Uint8Array.of(i,255-i,0,1);rows.set(folder+'tile-'+i+'.glb',bytes);}
 const manifest={files:[...rows].map(([path,bytes])=>({file:path.split('/').pop(),bytes:bytes.length,sha256:sha(bytes)}))};
 const make=(limits={})=>new AssetCacheRuntime({origin,subtle:webcrypto.subtle,cacheStorage:{open:async n=>n==='second-live-assets-v1'?assets:meta},limits:{...ASSET_CACHE_LIMITS,...limits},fetcher:async req=>{
  const path=new URL(req.url).pathname;return path.endsWith('manifest.json')?Response.json(manifest):new Response(rows.get(path));
 }});
 const runtime=make();
 async function load(r,path){const jobs=[];await(await r.respond(new Request(origin+path),job=>jobs.push(job))).arrayBuffer();await Promise.all(jobs);}
 for(const path of rows.keys())await load(runtime,path);
 const info=await runtime.status();assert.equal(info.cachedFiles,240);assert.equal(info.cachedBytes,960);assert.equal(info.requestedBytes,2*1024**3);
 assert.equal(assets.keyCalls,1,'single index scan, not one full scan per file');
 assert.ok(assets.matchCalls<250,'no quadratic match() work');
 const previousMatches=assets.matchCalls,restarted=make();assert.equal((await restarted.status()).cachedFiles,240);
 assert.ok(assets.matchCalls-previousMatches<32,'checkpoint reconciles only the small uncheckpointed tail');
}
{
 const assets=new MemoryCache(),meta=new MemoryCache(),paths=['a.glb','b.glb','c.glb'],bytes=paths.map((_,i)=>Uint8Array.of(i,12,13,14));
 const runtime=new AssetCacheRuntime({origin,subtle:webcrypto.subtle,limits:{...ASSET_CACHE_LIMITS,bytes:8,files:2},cacheStorage:{open:async n=>n==='second-live-assets-v1'?assets:meta},
  fetcher:async req=>{const name=new URL(req.url).pathname.split('/').pop();return name==='manifest.json'?Response.json({files:paths.map((file,i)=>({file,bytes:4,sha256:sha(bytes[i])}))}):new Response(bytes[paths.indexOf(name)]);}
 });
 async function load(name){const jobs=[];await(await runtime.respond(new Request(origin+folder+name),job=>jobs.push(job))).arrayBuffer();await Promise.all(jobs);}
 await load('a.glb');await load('b.glb');await load('a.glb');await load('c.glb');
 assert.equal((await runtime.status()).cachedFiles,2);
 const key=i=>runtime.key({hash:sha(bytes[i]),algorithm:'sha256'});
 assert.ok(await assets.match(key(0)));assert.equal(await assets.match(key(1)),undefined);assert.ok(await assets.match(key(2)));
}
{
 // A denied new write must not shut off existing healthy cache hits.
 const assets=new MemoryCache(),meta=new MemoryCache();
 const f=fixture({cache:assets,cacheStorage:{open:async n=>n==='second-live-assets-v1'?assets:meta}});
 await(await f.fetch()).arrayBuffer();await f.drain();
 f.update(Uint8Array.of(7,6,5,4));f.runtime.beginNavigation();
 assets.put=async()=>{throw new DOMException('Full','QuotaExceededError');};
 await(await f.fetch()).arrayBuffer();await f.drain();
 f.update(payload);f.runtime.beginNavigation();
 const old=await f.fetch();assert.equal(old.headers.get('X-SecondLive-Asset-Cache'),'hit');assert.deepEqual(new Uint8Array(await old.arrayBuffer()),payload);
}
{
 const api=await import(moduleURL('asset-cache.js')+'#settings');
 let asked=0;
 const navigator={storage:{persisted:async()=>false,persist:async()=>{asked++;return true;}},serviceWorker:{controller:{scriptURL:origin+'/asset-cache-worker.js',postMessage:(data,ports)=>{assert.equal(data.type,'second-live-asset-cache-configure');assert.equal(data.gib,2);ports[0].postMessage({ok:true,available:true});ports[0].close();}}}};
 assert.equal(await api.assetStorageState(navigator),false);assert.equal(asked,0);
 assert.equal(await api.requestPersistentAssetStorage(navigator),true);assert.equal(asked,1);
 assert.equal((await api.assetCacheMessage('configure',2,{navigator})).available,true);
 assert.equal(await api.assetStorageState({}),null);assert.equal(await api.assetCacheMessage('status',undefined,{navigator:{}}),null);
}
console.log('Asset cache: exact byte/hash reuse, restart/update safety, configurable storage, LRU index, persistent settings, verified boot reuse, safe clearing, joined transfers, corruption/error/denial fallbacks passed');
