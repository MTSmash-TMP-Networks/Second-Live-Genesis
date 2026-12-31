// Public original asset bytes only. Game state, credentials, scripts and HTML
// never enter this cache. Renderers keep ownership of decoded/GPU resources.
const MiB=1024*1024;
const ASSET_CACHE_LIMITS=Object.freeze({name:'second-live-assets-v1',bytes:384*MiB,files:192,fileBytes:64*MiB,writers:2,manifestMs:2000,manifestBackoffMs:30000,cacheWaitMs:1500});
const POLY='/assets/polyhaven/',AVATARS='/assets/avatars/data/',AUDIO='/assets/vehicle-audio/';
const AVATAR_MANIFEST='/engine/rocketbox_manifest.json';
const POLY_FOLDERS=new Set(['vehicles','premium-vehicles','nature','vegetation','service-models','world-models']);
const EXT=/\.(?:glb|gltf|bin|obj|hdr|jpg|jpeg|png|webp|wav)$/i;
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
// Cache Storage can be slow or unavailable immediately after a browser restart.
// Bound optional cache waits, never the network download itself.
async function cacheWithin(job,ms){
 let timer;
 try{return await Promise.race([job,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),ms);})]);}
 catch{return null;}finally{clearTimeout(timer);}
}
function cleanPath(path){return typeof path==='string'&&/^[A-Za-z0-9_./-]+$/.test(path)&&!path.split('/').slice(1).some(x=>!x||x==='.'||x==='..');}
function manifestPath(path){
 if(path===AVATAR_MANIFEST||path===AVATARS+'npc-overrides.json'||path===AUDIO+'manifest.json')return true;
 if(path===POLY+'manifest.json')return true;
 return [...POLY_FOLDERS].some(folder=>path===POLY+folder+'/manifest.json');
}
function assetManifest(path){
 if(path.startsWith(AVATARS))return /\/npc-\d\d-[a-f0-9]{12}\.glb$/.test(path)?AVATARS+'npc-overrides.json':AVATAR_MANIFEST;
 if(path.startsWith(AUDIO))return AUDIO+'manifest.json';
 const first=path.slice(POLY.length).split('/')[0];return POLY+(POLY_FOLDERS.has(first)?first+'/':'')+'manifest.json';
}
function assetManifestEntries(path,doc){
 let records=Array.isArray(doc?.files)?[...doc.files,...(Array.isArray(doc.compressed_files)?doc.compressed_files:[])]:doc?.files,base=path.slice(0,path.lastIndexOf('/')+1),git=false;
 if(path===AVATAR_MANIFEST){records=[...(doc?.models||[]),doc?.lighting];base=AVATARS;git=true;}
 else if(path===AVATARS+'npc-overrides.json')records=doc?.models;
 else if(path===AUDIO+'manifest.json')records=Object.values(doc?.assets||{});
 if(!Array.isArray(records))return new Map();
 const entries=new Map();
 for(const row of records.slice(0,8192)){
  if(!row||typeof row.file!=='string')continue;
  const bytes=row.bytes??row.size,hash=git?row.sha:row.sha256,algorithm=git?'git-sha1':'sha256';
  if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>ASSET_CACHE_LIMITS.fileBytes||!(git?/^[a-f0-9]{40}$/:/^[a-f0-9]{64}$/).test(hash||''))continue;
  const folder=base.startsWith(POLY)?base.slice(POLY.length):'';
  const file=row.file.startsWith('/')?row.file:folder&&row.file.startsWith(folder)?POLY+row.file:base+row.file;
  if(!cleanPath(file)||!EXT.test(file)||!(file.startsWith(POLY)||file.startsWith(AVATARS)||file.startsWith(AUDIO)))continue;
  entries.set(file,{bytes,hash,algorithm});
 }
 return entries;
}
class AssetCacheRuntime{
 constructor({origin,fetcher=(...args)=>fetch(...args),cacheStorage=globalThis.caches,storage=globalThis.navigator?.storage,subtle=globalThis.crypto?.subtle,limits=ASSET_CACHE_LIMITS}={}){
  this.origin=origin;this.fetcher=fetcher;this.cacheStorage=cacheStorage;this.storage=storage;this.subtle=subtle;this.limits=limits;
  this.manifestGeneration=0;this.manifests=new Map();this.manifestJobs=new Map();this.manifestFailures=new Map();this.pending=new Map();this.cacheJob=null;this.cacheRetryAt=0;this.writeQueue=Promise.resolve();this.writers=0;this.budget=limits.bytes;this.budgetAt=-Infinity;
  this.stats={hits:0,misses:0,stored:0,evicted:0,savedBytes:0};
 }
 accepts(request){
  if(request.method!=='GET'||request.headers.has('Range'))return false;
  const url=new URL(request.url);if(url.origin!==this.origin||!cleanPath(url.pathname))return false;
  if(manifestPath(url.pathname))return true;
  return EXT.test(url.pathname)&&(url.pathname.startsWith(POLY)||url.pathname.startsWith(AVATARS)||url.pathname.startsWith(AUDIO))&&[...url.searchParams.keys()].every(k=>k==='v');
 }
 beginNavigation(){this.manifestGeneration++;this.manifests.clear();this.manifestJobs.clear();this.manifestFailures.clear();}
 async noteManifest(path,response,signal,generation=this.manifestGeneration){
  if(generation!==this.manifestGeneration||!response.ok||Number(response.headers.get('Content-Length'))>2*MiB||signal?.aborted)return false;
  let reader,timer,cancel;
  try{
   const copy=response.clone();reader=copy.body?.getReader?.();
   const stopped=new Promise((_,reject)=>{
    cancel=()=>{reader?.cancel().catch(()=>{});reject(Error('Asset manifest timed out'));};
    timer=setTimeout(cancel,this.limits.manifestMs);signal?.addEventListener('abort',cancel,{once:true});
   });
   const read=(async()=>{
    if(!reader){const text=await copy.text();if(text.length>2*MiB)throw Error('Asset manifest too large');return text;}
    const decoder=new TextDecoder(),chunks=[];let bytes=0;
    for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2*MiB)throw Error('Asset manifest too large');chunks.push(decoder.decode(value,{stream:true}));}
    chunks.push(decoder.decode());return chunks.join('');
   })();
   const doc=JSON.parse(await Promise.race([read,stopped]));if(signal?.aborted||generation!==this.manifestGeneration)return false;
   this.manifests.set(path,{entries:assetManifestEntries(path,doc),at:Date.now()});this.manifestFailures.delete(path);return true;
  }catch{reader?.cancel().catch(()=>{});return false;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);try{reader?.releaseLock();}catch{}}
 }
 async manifest(path){
  const found=this.manifests.get(path);if(found&&Date.now()-found.at<30000)return found.entries;
  if((this.manifestFailures.get(path)||0)>Date.now())return new Map();
  if(this.manifestJobs.has(path))return this.manifestJobs.get(path);
  const generation=this.manifestGeneration;
  const job=(async()=>{
   const controller=new AbortController();let timer;
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Asset manifest timed out'));},this.limits.manifestMs);});
   const load=(async()=>{
    const response=await this.fetcher(new Request(this.origin+path,{credentials:'same-origin',cache:'no-store',signal:controller.signal}));
    return this.noteManifest(path,response,controller.signal,generation);
   })();
   try{await Promise.race([load,deadline]);}catch{}finally{clearTimeout(timer);}
   if(generation!==this.manifestGeneration)return new Map();
   const current=this.manifests.get(path);
   // A hung/missing optional cache manifest must not block asset requests or
   // start another metadata fetch for every model. Ordinary loading continues.
   if(current&&Date.now()-current.at<30000)return current.entries;
   this.manifestFailures.set(path,Date.now()+this.limits.manifestBackoffMs);return new Map();
  })().finally(()=>{if(this.manifestJobs.get(path)===job)this.manifestJobs.delete(path);});
  this.manifestJobs.set(path,job);return job;
 }
 async cache(){
  if(!this.cacheStorage||Date.now()<this.cacheRetryAt)return null;
  if(!this.cacheJob)this.cacheJob=cacheWithin(Promise.resolve().then(()=>this.cacheStorage.open(this.limits.name)),this.limits.cacheWaitMs).then(cache=>{if(!cache){this.cacheJob=null;this.cacheRetryAt=Date.now()+60000;}return cache;});
  return this.cacheJob;
 }
 key(entry){return this.origin+'/.__second_live_asset__/'+entry.algorithm+'-'+entry.hash;}
 async cached(cache,key,entry){
  if(!cache)return null;
  try{
   const response=await cacheWithin(Promise.resolve().then(()=>cache.match(key)),this.limits.cacheWaitMs);
   if(!response||response.headers.get('X-SecondLive-Asset-Hash')!==entry.hash||Number(response.headers.get('Content-Length'))!==entry.bytes)return null;
   const headers=new Headers(response.headers);headers.set('X-SecondLive-Asset-Cache','hit');
   this.stats.hits++;this.stats.savedBytes+=entry.bytes;
   return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
  }catch{return null;}
 }
 async verify(bytes,entry){
  if(!this.subtle||bytes.byteLength!==entry.bytes)return false;
  if(entry.algorithm==='sha256')return hex(await this.subtle.digest('SHA-256',bytes))===entry.hash;
  const header=new TextEncoder().encode('blob '+bytes.byteLength+'\0'),blob=new Uint8Array(header.length+bytes.byteLength);blob.set(header);blob.set(new Uint8Array(bytes),header.length);
  return hex(await this.subtle.digest('SHA-1',blob))===entry.hash;
 }
 async storageBudget(){
  if(Date.now()-this.budgetAt<60000)return this.budget;
  this.budgetAt=Date.now();this.budget=this.limits.bytes;
  try{
   const estimate=await this.storage?.estimate?.();
   if(Number.isFinite(estimate?.quota)&&estimate.quota>0){
    this.budget=Math.min(this.budget,Math.floor(estimate.quota*.15));
    if(Number.isFinite(estimate.usage)&&estimate.usage>estimate.quota*.9)this.budget=0;
   }
  }catch{}
  return this.budget;
 }
 async store(cache,key,response,entry){
  // Read into one bounded allocation, including when a proxy omits or lies
  // about Content-Length. Never retain an arbitrarily large streamed body.
  const data=new Uint8Array(entry.bytes);let length=0;
  if(response.body?.getReader){
   const reader=response.body.getReader();
   try{while(true){const {done,value}=await reader.read();if(done)break;if(length+value.byteLength>data.length){reader.cancel().catch(()=>{});return;}data.set(value,length);length+=value.byteLength;}}finally{reader.releaseLock();}
  }else{const body=await response.arrayBuffer();if(body.byteLength>data.length)return;data.set(new Uint8Array(body));length=body.byteLength;}
  if(length!==entry.bytes||!await this.verify(data.buffer,entry))return;const bytes=data.buffer;
  // Serialize eviction with writes across concurrent model and texture loads.
  const write=async()=>{
   const budget=await this.storageBudget();if(entry.bytes>budget)return;
   const keys=await cache.keys(),rows=[];let total=0;
   for(const request of keys){const r=await cache.match(request);const size=Number(r?.headers.get('Content-Length'))||0;rows.push({request,size});total+=size;}
   let remaining=rows.length;
   for(const row of rows){
    if(total+entry.bytes<=budget&&remaining<this.limits.files)break;
    await cache.delete(row.request);total-=row.size;remaining--;this.stats.evicted++;
   }
   const headers=new Headers(response.headers);headers.set('Content-Length',String(bytes.byteLength));headers.set('X-SecondLive-Asset-Hash',entry.hash);
   headers.delete('Content-Encoding');headers.delete('Vary');headers.delete('Set-Cookie');
   await cache.put(key,new Response(bytes,{status:200,headers}));this.stats.stored++;
  };
  const job=this.writeQueue.then(write);this.writeQueue=job.catch(()=>{});await job;
 }
 async respond(request,keepAlive=()=>{}){
  const path=new URL(request.url).pathname;
  if(manifestPath(path)){
   const generation=this.manifestGeneration,response=await this.fetcher(request);await this.noteManifest(path,response,undefined,generation);return response;
  }
  if(!this.subtle||request.cache==='no-store')return this.fetcher(request);
  let entries;try{entries=await this.manifest(assetManifest(path));}catch{return this.fetcher(request);}
  const entry=entries.get(path),version=new URL(request.url).searchParams.get('v');
  if(!entry||entry.bytes>this.limits.fileBytes||entry.algorithm==='sha256'&&/^[a-f0-9]{12,64}$/.test(version||'')&&!entry.hash.startsWith(version))return this.fetcher(request);
  const cache=await this.cache();if(!cache)return this.fetcher(request);
  const key=this.key(entry);
  // Firefox propagates reload to subresource requests. A refreshed manifest
  // already proves these bytes are unchanged; keep the verified hash hit.
  const hit=await this.cached(cache,key,entry);if(hit)return hit;
  const pending=this.pending.get(key);
  if(pending){await cacheWithin(pending,this.limits.cacheWaitMs);const shared=await this.cached(cache,key,entry);return shared||this.fetcher(request);}
  let finish;const done=new Promise(resolve=>finish=resolve);this.pending.set(key,done);this.stats.misses++;
  let response;
  try{response=await this.fetcher(new Request(request,{cache:'no-cache'}));}catch(error){finish();this.pending.delete(key);throw error;}
  if(!response.ok||response.status!==200||response.type==='opaque'||response.headers.has('Content-Range')||/\b(?:private|no-store)\b/i.test(response.headers.get('Cache-Control')||'')||this.writers>=this.limits.writers){finish();this.pending.delete(key);return response;}
  const advertised=Number(response.headers.get('Content-Length'));
  if(advertised&&advertised!==entry.bytes){finish();this.pending.delete(key);return response;}
  let copy;try{copy=response.clone();}catch{finish();this.pending.delete(key);return response;}
  this.writers++;
  const job=this.store(cache,key,copy,entry).catch(()=>{
   // Storage denial/quota errors are optional-cache failures, never game errors.
   this.cacheRetryAt=Date.now()+60000;
  }).finally(()=>{this.writers--;finish();this.pending.delete(key);});
  keepAlive(job);return response;
 }
}
if(typeof ServiceWorkerGlobalScope!=='undefined'&&globalThis instanceof ServiceWorkerGlobalScope){
 const runtime=new AssetCacheRuntime({origin:location.origin});
 addEventListener('install',event=>event.waitUntil(skipWaiting()));
 addEventListener('activate',event=>event.waitUntil(clients.claim()));
 addEventListener('fetch',event=>{
  // A new document must check current release metadata once per asset bank,
  // while unchanged original bytes remain reusable across page reloads.
  if(event.request.mode==='navigate'&&new URL(event.request.url).origin===location.origin){
   runtime.beginNavigation();
   // Explicit network passthrough keeps Firefox's reloaded document under
   // worker control. HTML is fetched normally and is never stored here.
   event.respondWith(fetch(event.request));return;
  }
  if(runtime.accepts(event.request))event.respondWith(runtime.respond(event.request,job=>event.waitUntil(job)));
 });
 addEventListener('message',event=>{if(event.data?.type==='second-live-asset-cache-status')event.ports?.[0]?.postMessage({...runtime.stats,budgetBytes:runtime.budget,maxFiles:runtime.limits.files});});
}
