// Public original asset bytes only. Game state, credentials, scripts and HTML
// never enter this cache. Renderers keep ownership of decoded/GPU resources.
const MiB=1024*1024,GiB=1024*MiB;
const CACHE_PROFILES=new Set([1,2,4]),META_CACHE='second-live-asset-settings-v1';
const ASSET_KEY='/.__second_live_asset__/';
const ASSET_CACHE_LIMITS=Object.freeze({name:'second-live-assets-v1',bytes:2*GiB,files:4096,fileBytes:64*MiB,writers:2,manifestMs:2000,manifestBackoffMs:30000,cacheWaitMs:1500,transferIdleMs:30000});
const POLY='/assets/polyhaven/',AVATARS='/assets/avatars/data/',AUDIO='/assets/vehicle-audio/';
const AVATAR_MANIFEST='/engine/rocketbox_manifest.json',PLAYER_MANIFEST='/engine/player_avatar_manifest.json';
const POLY_FOLDERS=new Set(['vehicles','premium-vehicles','nature','vegetation','service-models','world-models','residential']);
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
 if(path===AVATAR_MANIFEST||path===PLAYER_MANIFEST||path===AVATARS+'npc-overrides.json'||path===AUDIO+'manifest.json')return true;
 if(path===POLY+'manifest.json')return true;
 return [...POLY_FOLDERS].some(folder=>path===POLY+folder+'/manifest.json');
}
function assetManifest(path){
 if(path.startsWith(AVATARS))return /^player-[a-z0-9-]+\.glb$/.test(path.slice(AVATARS.length))?PLAYER_MANIFEST:/\/npc-\d\d-[a-f0-9]{12}\.glb$/.test(path)?AVATARS+'npc-overrides.json':AVATAR_MANIFEST;
 if(path.startsWith(AUDIO))return AUDIO+'manifest.json';
 const first=path.slice(POLY.length).split('/')[0];return POLY+(POLY_FOLDERS.has(first)?first+'/':'')+'manifest.json';
}
function assetManifestEntries(path,doc){
 let records=Array.isArray(doc?.files)?[...doc.files,...(Array.isArray(doc.compressed_files)?doc.compressed_files:[])]:doc?.files,base=path.slice(0,path.lastIndexOf('/')+1),git=false;
 if(path===AVATAR_MANIFEST){records=[...(doc?.models||[]),doc?.lighting];base=AVATARS;git=true;}
 else if(path===PLAYER_MANIFEST){records=doc?.models;base=AVATARS;}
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
  this.manifestGeneration=0;this.manifests=new Map();this.manifestJobs=new Map();this.manifestFailures=new Map();this.pending=new Map();this.cacheJob=null;this.cacheRetryAt=0;this.writeRetryAt=0;this.writeQueue=Promise.resolve();this.writers=0;this.budget=limits.bytes;this.budgetAt=-Infinity;
  this.requestedBytes=limits.bytes;this.settingsSaved=true;this.settingsJob=null;this.metaJob=null;
  this.index=null;this.indexJob=null;this.recent=new Map();this.indexDirty=0;this.epoch=0;
  this.stats={hits:0,misses:0,stored:0,evicted:0,savedBytes:0};
 }
 accepts(request){
  if(request.method!=='GET'||request.headers.has('Range'))return false;
  const url=new URL(request.url);if(url.origin!==this.origin||!cleanPath(url.pathname))return false;
  if(manifestPath(url.pathname))return true;
  return EXT.test(url.pathname)&&(url.pathname.startsWith(POLY)||url.pathname.startsWith(AVATARS)||url.pathname.startsWith(AUDIO))&&[...url.searchParams.keys()].every(k=>k==='v'||k==='sl_boot'&&url.searchParams.get(k)==='1');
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
 key(entry){return this.origin+ASSET_KEY+entry.algorithm+'-'+entry.hash;}
 async cached(cache,key,entry,verifyRead=false){
  if(!cache)return null;
  const epoch=this.epoch;
  try{
   const response=await cacheWithin(Promise.resolve().then(()=>cache.match(key)),this.limits.cacheWaitMs);
   if(!response||response.headers.get('X-SecondLive-Asset-Hash')!==entry.hash||Number(response.headers.get('Content-Length'))!==entry.bytes)return null;
   let body=response.body;
   // Mandatory startup can reuse a proven on-disk original, but never trust
   // just a header from a damaged older cache. A bounded slow disk read falls
   // through to the direct network, and sl_retry remains completely bypassed.
   if(verifyRead){
    const checked=await cacheWithin((async()=>{const bytes=await response.arrayBuffer();return {bytes,valid:await this.verify(bytes,entry)};})(),this.limits.cacheWaitMs);
    if(!checked||epoch!==this.epoch)return null;
    if(!checked.valid){
     if(await cacheWithin(Promise.resolve().then(()=>cache.delete(key)),this.limits.cacheWaitMs))this.forget(key);
     return null;
    }
    body=checked.bytes;
   }
   if(epoch!==this.epoch)return null;
   const headers=new Headers(response.headers);headers.set('X-SecondLive-Asset-Cache','hit');
   this.touch(key,entry.bytes);this.stats.hits++;this.stats.savedBytes+=entry.bytes;
   return new Response(body,{status:response.status,statusText:response.statusText,headers});
  }catch{return null;}
 }
 async verify(bytes,entry){
  if(!this.subtle||bytes.byteLength!==entry.bytes)return false;
  if(entry.algorithm==='sha256')return hex(await this.subtle.digest('SHA-256',bytes))===entry.hash;
  const header=new TextEncoder().encode('blob '+bytes.byteLength+'\0'),blob=new Uint8Array(header.length+bytes.byteLength);blob.set(header);blob.set(new Uint8Array(bytes),header.length);
  return hex(await this.subtle.digest('SHA-1',blob))===entry.hash;
 }
 async meta(){
  if(!this.cacheStorage)return null;
  if(!this.metaJob)this.metaJob=cacheWithin(Promise.resolve().then(()=>this.cacheStorage.open(META_CACHE)),this.limits.cacheWaitMs);
  return this.metaJob;
 }
 metaKey(kind){return this.origin+'/.__second_live_cache_'+kind+'__';}
 async readMeta(kind){
  const meta=await this.meta();if(!meta)return null;
  return cacheWithin(Promise.resolve().then(async()=>{
   const response=await meta.match(this.metaKey(kind));
   return response?response.json():null;
  }),this.limits.cacheWaitMs);
 }
 async writeMeta(kind,value){
  const meta=await this.meta();if(!meta)return false;
  return !!await cacheWithin(Promise.resolve().then(async()=>{await meta.put(this.metaKey(kind),new Response(JSON.stringify(value)));return true;}),this.limits.cacheWaitMs);
 }
 async settings(){
  if(!this.settingsJob)this.settingsJob=(async()=>{
   const data=await this.readMeta('settings');
   if(CACHE_PROFILES.has(data?.gib))this.requestedBytes=data.gib*GiB;
   this.budget=this.requestedBytes;
  })();
  return this.settingsJob;
 }
 async storageBudget(){
  await this.settings();
  if(Date.now()-this.budgetAt<60000)return this.budget;
  this.budgetAt=Date.now();this.budget=this.requestedBytes;
  const estimate=await cacheWithin(Promise.resolve().then(()=>this.storage?.estimate?.()),this.limits.cacheWaitMs);
  if(Number.isFinite(estimate?.quota)&&estimate.quota>0){
   this.budget=Math.min(this.budget,Math.floor(estimate.quota*.15));
   // Leave origin headroom for the normal HTTP cache and other site data.
   if(Number.isFinite(estimate.usage)&&estimate.usage>estimate.quota*.9)this.budget=0;
  }
  return Math.max(0,this.budget);
 }
 validKey(key){return typeof key==='string'&&key.startsWith(this.origin+ASSET_KEY)&&/^(?:git-sha1-[a-f0-9]{40}|sha256-[a-f0-9]{64})$/.test(key.slice((this.origin+ASSET_KEY).length));}
 touch(key,bytes){
  if(this.index){
   const old=this.index.rows.get(key);
   if(old===undefined)this.index.bytes+=bytes;else this.index.bytes+=bytes-old;
   this.index.rows.delete(key);this.index.rows.set(key,bytes);
  }else{
   this.recent.delete(key);this.recent.set(key,bytes);
   if(this.recent.size>this.limits.files)this.recent.delete(this.recent.keys().next().value);
  }
  this.indexDirty++;
 }
 forget(key){
  this.recent.delete(key);
  if(this.index&&this.index.rows.has(key)){this.index.bytes-=this.index.rows.get(key);this.index.rows.delete(key);this.indexDirty++;}
 }
 async cacheIndex(cache){
  if(this.index)return this.index;
  if(!this.indexJob)this.indexJob=(async()=>{
   const epoch=this.epoch;
   // Reconcile actual keys once per worker lifetime. A small periodically
   // persisted index avoids thousands of match() calls on every asset write.
   const [keys,saved]=await Promise.all([
    cacheWithin(Promise.resolve().then(()=>cache.keys()),this.limits.cacheWaitMs),
    this.readMeta('index')
   ]);
   if(!keys)return null;
   const actual=new Set(keys.map(k=>k.url).filter(k=>this.validKey(k))),rows=new Map();
   if(Array.isArray(saved))for(const row of saved.slice(0,this.limits.files)){
    if(Array.isArray(row)&&actual.has(row[0])&&Number.isSafeInteger(row[1])&&row[1]>0&&row[1]<=this.limits.fileBytes){rows.set(row[0],row[1]);actual.delete(row[0]);}
   }
   const unknown=[...actual];
   for(let i=0;i<unknown.length;i+=16){
    const batch=unknown.slice(i,i+16);
    const matches=await Promise.all(batch.map(key=>cacheWithin(Promise.resolve().then(()=>cache.match(key)),this.limits.cacheWaitMs)));
    if(matches.some(r=>r===null))return null;
    for(let j=0;j<batch.length;j++){
     const response=matches[j];if(!response)continue;
     const size=Number(response.headers.get('Content-Length'));
     response.body?.cancel().catch(()=>{});
     if(!Number.isSafeInteger(size)||size<=0||size>this.limits.fileBytes){
      const removed=await cacheWithin(Promise.resolve().then(()=>cache.delete(batch[j])),this.limits.cacheWaitMs);
      if(!removed)return null;
     }else rows.set(batch[j],size);
    }
   }
   if(epoch!==this.epoch)return this.index;
   for(const [key,bytes] of this.recent)if(rows.has(key)){rows.delete(key);rows.set(key,bytes);}
   this.recent.clear();this.index={rows,bytes:[...rows.values()].reduce((a,b)=>a+b,0)};
   return this.index;
  })().finally(()=>{this.indexJob=null;});
  return this.indexJob;
 }
 async saveIndex(force=false){
  if(!this.index||(!force&&this.indexDirty<32))return;
  const count=this.indexDirty;
  if(await this.writeMeta('index',[...this.index.rows]))this.indexDirty=Math.max(0,this.indexDirty-count);
 }
 async trim(cache,index,budget,extraBytes=0,extraFiles=0){
  // LRU within the worker and checkpointed periodically across restarts.
  for(const [key] of index.rows){
   if(index.bytes+extraBytes<=budget&&index.rows.size+extraFiles<=this.limits.files)break;
   const deleted=await cacheWithin(Promise.resolve().then(()=>cache.delete(key)),this.limits.cacheWaitMs);
   if(deleted===null)return false;
   this.forget(key);if(deleted)this.stats.evicted++;
  }
  return index.bytes+extraBytes<=budget&&index.rows.size+extraFiles<=this.limits.files;
 }
 enqueue(task){const job=this.writeQueue.then(task);this.writeQueue=job.catch(()=>{});return job;}
 async status(){
  await this.settings();const cache=await this.cache(),index=cache&&await this.cacheIndex(cache),budgetBytes=await this.storageBudget();
  return {...this.stats,available:!!index,settingsSaved:this.settingsSaved,requestedBytes:this.requestedBytes,budgetBytes,maxFiles:this.limits.files,cachedFiles:index?.rows.size??0,cachedBytes:index?.bytes??0};
 }
 async configure(gib){
  if(!CACHE_PROFILES.has(gib))throw Error('Ungültiges Cache-Limit');
  await this.settings();
  await this.enqueue(async()=>{
   this.requestedBytes=gib*GiB;this.budgetAt=-Infinity;this.writeRetryAt=0;
   this.settingsSaved=await this.writeMeta('settings',{gib});
   const cache=await this.cache(),index=cache&&await this.cacheIndex(cache);
   if(!index)return;
   await this.trim(cache,index,await this.storageBudget());await this.saveIndex(true);
  });
  return this.status();
 }
 async clear(){
  this.epoch++;
  await this.enqueue(async()=>{
   const cache=await this.cache();if(!cache)throw Error('Lokaler Cache nicht verfügbar');
   const keys=await cacheWithin(Promise.resolve().then(()=>cache.keys()),this.limits.cacheWaitMs);
   if(!keys)throw Error('Lokaler Cache antwortet nicht');
   // Never clear accounts, room data, app settings or other origin storage.
   const assets=keys.filter(k=>this.validKey(k.url));
   for(let i=0;i<assets.length;i+=16){
    const removed=await Promise.all(assets.slice(i,i+16).map(k=>cacheWithin(Promise.resolve().then(()=>cache.delete(k)),this.limits.cacheWaitMs)));
    if(removed.some(r=>r===null)){this.index=null;throw Error('Cache konnte nicht vollständig geleert werden');}
   }
   this.index={rows:new Map(),bytes:0};this.writeRetryAt=0;this.recent.clear();this.indexDirty++;await this.saveIndex(true);
  });
  return this.status();
 }
 async store(cache,key,response,entry,epoch=this.epoch,transfer=null){
  // At most two verified writes, never unbounded buffering of asset streams.
  const data=new Uint8Array(entry.bytes);let length=0;
  if(response.body?.getReader){
   const reader=response.body.getReader();
   try{while(true){const {done,value}=await reader.read();if(done)break;if(length+value.byteLength>data.length){reader.cancel().catch(()=>{});return;}data.set(value,length);length+=value.byteLength;if(transfer)transfer.at=Date.now();}}finally{reader.releaseLock();}
  }else{const body=await response.arrayBuffer();if(body.byteLength>data.length)return;data.set(new Uint8Array(body));length=body.byteLength;}
  if(transfer)transfer.reading=false;
  if(length!==entry.bytes||epoch!==this.epoch||!await this.verify(data.buffer,entry))return;const bytes=data.buffer;
  await this.enqueue(async()=>{
   const budget=await this.storageBudget();if(epoch!==this.epoch||entry.bytes>budget)return;
   const index=await this.cacheIndex(cache);if(!index||epoch!==this.epoch)return;
   if(index.rows.has(key)){
    // A verified fresh response repairs a corrupted/mismatched cached key.
    const deleted=await cacheWithin(Promise.resolve().then(()=>cache.delete(key)),this.limits.cacheWaitMs);
    if(deleted===null)return;this.forget(key);
   }
   if(!await this.trim(cache,index,budget,entry.bytes,1)||epoch!==this.epoch)return;
   const headers=new Headers(response.headers);headers.set('Content-Length',String(bytes.byteLength));headers.set('X-SecondLive-Asset-Hash',entry.hash);
   if(headers.has('Content-Encoding'))headers.delete('ETag');
   headers.delete('Content-Encoding');headers.delete('Vary');headers.delete('Set-Cookie');
   await cache.put(key,new Response(bytes,{status:200,headers}));this.touch(key,entry.bytes);this.stats.stored++;
   await this.saveIndex();
  });
 }
 async respond(request,keepAlive=()=>{}){
  const parsed=new URL(request.url),path=parsed.pathname,boot=parsed.searchParams.get('sl_boot')==='1'||request.headers.get('X-SecondLive-Boot-Asset')==='1';
  if(manifestPath(path)){
   const generation=this.manifestGeneration,response=await this.fetcher(request);await this.noteManifest(path,response,undefined,generation);return response;
  }
  if(!this.subtle||request.cache==='no-store')return this.fetcher(request);
  let entries;try{entries=await this.manifest(assetManifest(path));}catch{return this.fetcher(request);}
  const entry=entries.get(path),version=new URL(request.url).searchParams.get('v');
  if(!entry||entry.bytes>this.limits.fileBytes||/^[a-f0-9]{12,64}$/.test(version||'')&&!entry.hash.startsWith(version))return this.fetcher(request);
  const cache=await this.cache();if(!cache)return this.fetcher(request);
  const key=this.key(entry);
  // Firefox propagates reload to subresource requests. A refreshed manifest
  // already proves these bytes are unchanged; keep the verified hash hit.
  const hit=await this.cached(cache,key,entry,boot);if(hit)return hit;
  const pending=this.pending.get(key);
  if(pending){
   // Slow but advancing network data is different from stalled disk I/O.
   // Join the verified transfer instead of restarting the same model every
   // 1.5 seconds. Once the stream ends, retain the bounded disk wait.
   while(!pending.completed&&pending.reading&&Date.now()-pending.at<this.limits.transferIdleMs&&!request.signal.aborted){
    await cacheWithin(pending.done,this.limits.cacheWaitMs);
   }
   if(request.signal.aborted)throw new DOMException('Aborted','AbortError');
   if(!pending.completed&&!pending.reading)await cacheWithin(pending.done,this.limits.cacheWaitMs);
   const shared=await this.cached(cache,key,entry,boot);return shared||this.fetcher(request);
  }
  const epoch=this.epoch;let resolve;
  const transfer={at:Date.now(),reading:true,completed:false,done:new Promise(r=>resolve=r)};
  const finish=()=>{transfer.completed=true;resolve();};
  this.pending.set(key,transfer);this.stats.misses++;
  let response;
  // A SHA-256 or Git-blob SHA-addressed request checked against the current manifest may use
  // the fresh native HTTP cache even when a persistent-cache write was busy.
  const immutable=/^[a-f0-9]{12,64}$/.test(version||'')&&entry.hash.startsWith(version);
  const cacheMode=immutable&&request.cache==='default'?'default':'no-cache';
  try{response=await this.fetcher(new Request(request,{cache:cacheMode}));}catch(error){finish();this.pending.delete(key);throw error;}
  if(!response.ok||response.status!==200||response.type==='opaque'||response.headers.has('Content-Range')||/\b(?:private|no-store)\b/i.test(response.headers.get('Cache-Control')||'')||this.writers>=this.limits.writers||Date.now()<this.writeRetryAt){finish();this.pending.delete(key);return response;}
  const advertised=Number(response.headers.get('Content-Length'));
  if(!response.headers.get('Content-Encoding')&&advertised&&advertised!==entry.bytes){finish();this.pending.delete(key);return response;}
  let copy;try{copy=response.clone();}catch{finish();this.pending.delete(key);return response;}
  this.writers++;transfer.at=Date.now();
  const job=this.store(cache,key,copy,entry,epoch,transfer).catch(()=>{
   // Storage denial/quota errors are optional-cache failures, never game errors.
   this.writeRetryAt=Date.now()+60000;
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
 addEventListener('message',event=>{
  const port=event.ports?.[0];if(!port||!event.source?.url||new URL(event.source.url).origin!==location.origin)return;
  const type=event.data?.type;
  const task=type==='second-live-asset-cache-status'?()=>runtime.status():
   type==='second-live-asset-cache-configure'?()=>runtime.configure(event.data.gib):
   type==='second-live-asset-cache-clear'?()=>runtime.clear():null;
  if(task)event.waitUntil(Promise.resolve().then(task).then(result=>port.postMessage({ok:true,...result}),error=>port.postMessage({ok:false,error:String(error.message||error)})));
 });
}
