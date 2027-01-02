// Prepare public originals through the verified disk cache (when supported)
// and normal HTTP cache. Only the renderer owns decoded/GPU model resources.
const MiB=1024*1024;
export const WORLD_PRELOAD_LIMITS=Object.freeze({radius:55});
const PREFIX='/assets/polyhaven/',AVATARS='/assets/avatars/data/';
const manifestPaths=Object.freeze({service:PREFIX+'service-models/manifest.json',world:PREFIX+'world-models/manifest.json',vehicles:PREFIX+'vehicles/manifest.json',premium:PREFIX+'premium-vehicles/manifest.json',nature:PREFIX+'nature/manifest.json',vegetation:PREFIX+'vegetation/manifest.json',avatars:'/engine/rocketbox_manifest.json',playerAvatars:'/engine/player_avatar_manifest.json',npcOverrides:'/assets/avatars/data/npc-overrides.json'});
export function abortError(){return new DOMException('Laden abgebrochen','AbortError');}
export function checkAbort(signal){if(signal?.aborted)throw signal.reason?.name==='AbortError'?signal.reason:abortError();}
export function nextPaint(signal){
 checkAbort(signal);
 return new Promise((resolve,reject)=>{
  let id,timer;const stop=()=>{globalThis.cancelAnimationFrame?.(id);clearTimeout(timer);signal?.removeEventListener('abort',cancel);globalThis.document?.removeEventListener('visibilitychange',hidden);};
  const finish=()=>{stop();resolve();},cancel=()=>{stop();reject(abortError());};
  const hidden=()=>{if(globalThis.document?.hidden){globalThis.cancelAnimationFrame?.(id);clearTimeout(timer);timer=setTimeout(finish,0);}};
  signal?.addEventListener('abort',cancel,{once:true});
  globalThis.document?.addEventListener('visibilitychange',hidden);
  if(typeof requestAnimationFrame==='function'&&!globalThis.document?.hidden){
   id=requestAnimationFrame(()=>{id=requestAnimationFrame(finish);});
   // rAF can also be suppressed in a visible but occluded/throttled tab.
   timer=setTimeout(finish,150);
  }
  // Background tabs can suspend rAF. This is a scheduling fallback, not
  // an artificial minimum duration or a source of loading progress.
  else timer=setTimeout(finish,0);
 });
}
function finitePosition(p){return Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);}
export function boundsDistance(bounds,position){
 if(!Array.isArray(bounds)||bounds.length!==2||!finitePosition(bounds[0])||!finitePosition(bounds[1]))return Infinity;
 const [p,s]=bounds;
 return Math.hypot(Math.max(p[0]-position[0],0,position[0]-p[0]-s[0]),Math.max(p[2]-position[2],0,position[2]-p[2]-s[2]));
}
const positionDistance=(p,q)=>finitePosition(p)?Math.hypot(p[0]-q[0],p[2]-q[2]):Infinity;
export function localAssetURL(value){
 if(typeof value!=='string'||!(value.startsWith(PREFIX)||value.startsWith(AVATARS))||/[\\\u0000-\u0020]/.test(value)||value.includes('..')||value.includes('#'))return null;
 const url=new URL(value,'https://second-live.invalid');
 return url.origin==='https://second-live.invalid'&&(url.pathname.startsWith(PREFIX)||url.pathname.startsWith(AVATARS))?url.pathname+url.search:null;
}
function modelRecord(manifest,file){return (manifest?.files||[]).find(e=>e.file===file);}
function stationNear(station,spawn,radius){return (station?.parts||[]).some(p=>boundsDistance(p.bounds,spawn)<=radius)||positionDistance(station?.origin,spawn)<=radius;}
// Prepare public originals before play. Private uploads retain their local budget.
export function foregroundPreloadOptions(){return {completeWorld:true,radius:125};}
// Partial previews and local streaming still have a bounded look-ahead.
export const WORLD_GRAPHICS_LEAD=35;
export function foregroundGraphicsOptions(){const options=foregroundPreloadOptions();return {...options,publicRadius:options.radius+WORLD_GRAPHICS_LEAD,serviceRadius:Infinity};}

export function worldAssetNeeds(snapshot,{fullWorld=false,completeWorld=false,radius=WORLD_PRELOAD_LIMITS.radius,publicRadius=completeWorld?Infinity:fullWorld?430:radius,serviceRadius=publicRadius}={}){
 const spawn=finitePosition(snapshot?.spawn)?snapshot.spawn:[0,0,146],service=new Set(),world=new Set(),cars=[];
 if(snapshot?.serviceStation&&stationNear(snapshot.serviceStation,spawn,serviceRadius)){service.add('fuel');service.add('workshop');}
 if(snapshot?.hospital&&stationNear(snapshot.hospital,spawn,serviceRadius))service.add('hospital');
 if(finitePosition(snapshot?.towTruck?.position)&&positionDistance(snapshot.towTruck.position,spawn)<=serviceRadius)service.add('tow-truck');
 if(finitePosition(snapshot?.ambulance?.position)&&positionDistance(snapshot.ambulance.position,spawn)<=serviceRadius)service.add('ambulance');
 for(const row of snapshot?.scenery||[])if(/^(house|shop)-[ab]$/.test(row.modelKey||'')&&(completeWorld||boundsDistance(row.bounds,spawn)<=publicRadius))world.add(row.modelKey);
 if((snapshot?.villageRoads||[]).length)world.add('street-lamp');
 if((snapshot?.trafficSignals||[]).some(r=>(r.arms||[]).some(a=>completeWorld||positionDistance(a.position,spawn)<=publicRadius)||(!completeWorld&&positionDistance(r.position,spawn)<=publicRadius)))world.add('traffic-light');
 for(const row of [...(snapshot?.vehicles||[])].sort((a,b)=>positionDistance(a.position,spawn)-positionDistance(b.position,spawn))){
  // The bus loads its own GLB over a local rig. It and the municipal trucks
  // have no premium car entry. Player-driven
  // service vehicles already use the towTruck and ambulance entries above.
  if(row.kind==='tank'||row.publicBus||row.serviceMachine||row.fireEngine||row.kind==='road-truck'||row.kind==='excavator')continue;
  if(positionDistance(row.position,spawn)>publicRadius)continue;
  const model=row.assetModel||row.kind;
  if(!/^[a-z][a-z-]+$/.test(model)||cars.some(r=>r.model===model))continue;
  cars.push({model,premium:!['sedan','hatchback','suv','taxi'].includes(model)});
 }
 return {spawn,radius,publicRadius,fullWorld,completeWorld,service:[...service],world:[...world],cars};
}
export function buildWorldAssetPlan(snapshot,manifests,options={}){
 const needs=worldAssetNeeds(snapshot,options),assets=[],seen=new Set();
 const add=(url,bytes,label,priority=1)=>{
  url=localAssetURL(url);if(!url||seen.has(url))return;
  seen.add(url);assets.push({url,bytes:Number.isSafeInteger(bytes)&&bytes>0?bytes:null,label,priority});
 };
 const addModel=(folder,manifest,e,label,priority)=>{
  const base=PREFIX+folder+'/',urlFor=row=>base+row.file+(row.sha256?'?v='+encodeURIComponent(row.sha256.slice(0,12)):'');
  const variant=options.preferCompressed&&(manifest?.compressed_files||[]).find(v=>v.fallback===e.file&&v.file===e.file.replace(/-png\.glb$/,'-ktx2.glb')&&v.sha256===e.source_sha256&&/^[a-f0-9]{64}$/.test(v.sha256)&&Number.isSafeInteger(v.bytes)&&v.bytes>=20&&v.bytes<=80*MiB);
  if(variant){
   const before=assets.length;add(urlFor(variant),variant.bytes,label,priority);
   if(assets.length>before)assets.at(-1).fallback={url:urlFor(e),bytes:e.bytes,label,priority};
  }else add(urlFor(e),e.bytes,label,priority);
 };
 // The village loader only owns buildings and road fixtures. Parks,
 // shelters and the plant provide their own readiness promises.
 const selected=new Set(needs.world);
 if(needs.completeWorld){
  // Use only the selected parcels. A saved build may rule out a landmark.
  for(const row of snapshot?.siteScenery??snapshot?.scenery??[]){
   if(row.kind==='transit-stop'&&row.platform?.shelter)selected.add('glass-bus-shelter');
   if(row.kind!=='park')continue;
   if(row.id==='park-west'||row.id==='park-country')selected.add('park-lavender-clump');
   if(row.id==='park-central')selected.add('park-blue-hydrangea');
   if(row.id==='park-east')selected.add('park-tulip-cluster');
   for(const p of row.colliders||[]){
    if(p.model==='park-bench')selected.add(p.model);
    if(p.type==='picnic-table'||p.type==='rowan')selected.add('park-'+p.type);
   }
  }
  if(snapshot?.powerSite||snapshot?.terrain?.frontier?.sites?.power)
   for(const key of ['power-cooling-tower','power-factory-hall','power-substation'])selected.add(key);
 }
 for(const [type,keys,folder] of [['service',needs.service,'service-models'],['world',selected,'world-models']])for(const key of keys){
  const local=key==='ambulance'&&type==='service'&&manifests.service?.medical?.silverado;
  const manifest=manifests[type];
  const file=key+'-png.glb',e=local?.file==='silverado.glb'?local:modelRecord(manifest,file);
  if(!e)throw Error('Originalmodell fehlt im Build: '+key);
  addModel(folder,manifest,e,key,type==='service'?0:2);
 }
 for(const {model,premium} of needs.cars){
  const manifest=manifests[premium?'premium':'vehicles'];
  // Both vehicle catalogs use one original mesh at every distance.
  const e=modelRecord(manifest,model+'-lod0-png.glb');
  if(!e)throw Error('Fahrzeugmodell fehlt im Build: '+model);
  addModel(premium?'premium-vehicles':'vehicles',manifest,e,model,1);
 }
 if(needs.completeWorld){
  // Furniture, construction parts and hospital modules share the world
  // manifest. Download their originals once, before the first movement.
  for(const record of manifests.world?.files||[])if(/^(prop-|hospital-|construction-|annex-).*?-png\.glb$/.test(record.file))addModel('world-models',manifests.world,record,record.file,2);
  if(snapshot.scenery?.some(r=>r.kind==='beach'))for(const file of ['tiki-bar.glb?v=bae1973c678a','lounger.glb?v=38c3f339f1e7','umbrella.glb?v=a6e0fb69f0b3'])add(PREFIX+'beach/'+file,null,'Strand · '+file.split('?')[0],2);
  if(snapshot.vehicles?.some(r=>r.publicBus))add(PREFIX+'vehicles/school-bus.glb?v=59f9c1f65806',null,'Schulbus',1);
  // The original tank is a standalone file outside the vehicle manifest.
  if(snapshot.vehicles?.some(r=>r.kind==='tank'))add(PREFIX+'vehicles/titan-lod0.glb?v=60eea077963e',3716704,'TITAN',1);
  for(const [kind,version] of Object.entries({pizzeria:'a51cd6e71c61',tree:'9bf432c8aea5',props:'38e4e41077bb'}))
   if(snapshot.terrain?.harbor?.models?.includes(kind))add(PREFIX+'harbor/'+kind+'.glb?v='+version,null,'Hafen · '+kind,2);
  const vegetation=manifests.vegetation;
  for(const path of Object.values(vegetation?.models||{})){
   const record=(vegetation.files||[]).find(f=>PREFIX+'vegetation/'+f.file===path);
   if(record)addModel('vegetation',vegetation,record,'Vegetation · '+record.file,3);
   else add(path,null,'Vegetationsmodell',3);
  }
  for(const record of [...(manifests.avatars?.models||[]),...(manifests.playerAvatars?.models||[]),...(manifests.npcOverrides?.models||[])]){
   if(!/^[a-zA-Z0-9_-]+\.glb$/.test(record.file||'')||!Number.isSafeInteger(record.size)||record.size<=0)continue;
   add(AVATARS+record.file+'?v='+((record.sha256||record.sha)?.slice(0,16)||'0.12.0'),record.size,'Person · '+record.file,1);
  }
 }
 const nature=manifests.nature,field=nature?.grassField;
 if(field?.file==='grass-field.bin'&&/^[a-f0-9]{64}$/.test(field.sha256))
  add(PREFIX+'nature/grass-field.bin?v='+field.sha256.slice(0,12),field.bytes,'Grasflächen',3);
 for(const key of ['grass','forest','rock','path','bark']){
  if(field&&key==='grass')continue;
  const entry=nature?.textures?.[key];if(!entry)continue;
  for(const path of [entry.color,...(key==='bark'?[entry.normal]:[])])if(path){const file=path.split('/').pop(),e=modelRecord(nature,file)||modelRecord(nature,path)||modelRecord(nature,path.replace(PREFIX,''));add(path,e?.bytes,'Gelände · '+key,3);}
 }
 for(const key of ['leaf','pine'])if(nature?.foliage?.[key]){const path=nature.foliage[key],e=modelRecord(nature,path.split('/').pop())||modelRecord(nature,path)||modelRecord(nature,path.replace(PREFIX,''));add(path,e?.bytes,'Vegetation · '+key,3);}
 return assets.sort((a,b)=>a.priority-b.priority);
}
export function backgroundAssetPlan(plan){
 // All selected public originals can be warmed; the browser controls its
 // own connection pool and storage quota. No artificial byte/file ceiling.
 return plan;
}
export function backgroundAllowed({connection=globalThis.navigator?.connection,hidden=globalThis.document?.hidden}={}){
 return !hidden&&!connection?.saveData&&!['slow-2g','2g'].includes(connection?.effectiveType);
}
function activityWatch(signal,milliseconds,label,waitingForTransfer=null){
 const controller=new AbortController();let timer,timedOut=false;
 const cancel=()=>controller.abort(),touch=()=>{clearTimeout(timer);timer=setTimeout(expire,milliseconds);};
 function expire(){
  if(!controller.signal.aborted&&waitingForTransfer?.()){touch();return;}
  timedOut=true;controller.abort();
 }
 signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();else touch();
 return {signal:controller.signal,touch,stop(){clearTimeout(timer);signal?.removeEventListener('abort',cancel);},error(error){return timedOut&&!signal?.aborted?Error(label+': Kein Ladefortschritt. Bitte erneut versuchen.'):error;}};
}
// The read-only preparation can run while hotel models are still streaming.
// Limit its decoded size and idle time. Entry and preview keep their deadlines.
async function fetchWorldJSON(path,data,{headers={},signal,onProgress=()=>{},fetcher=(...args)=>fetch(...args),inactivityMs=45000,totalMs=120000,priority='high',maxBytes=Infinity}={}){
 const joining=path==='/api/free-world';
 const label=joining?'Weltbeitritt':path==='/api/hotel/preview'?'Fenstervorschau':'Weltvorbereitung';
 checkAbort(signal);
 const overall=new AbortController(),cancel=()=>overall.abort();
 let totalExpired=false,reader=null,receiving=false,complete=false;
 const deadline=Number.isFinite(totalMs)?setTimeout(()=>{totalExpired=true;overall.abort();},totalMs):null;
 signal?.addEventListener('abort',cancel,{once:true});
 const watch=activityWatch(overall.signal,inactivityMs,label);
 const stopReader=()=>{reader?.cancel().catch(()=>{});};
 try{
  const response=await fetcher(path,{method:'POST',credentials:'same-origin',cache:'no-store',signal:watch.signal,priority,
   headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)});
  checkAbort(watch.signal);watch.touch();receiving=true;
  let result;
  const checkSize=bytes=>{
   if(bytes<=maxBytes)return;
   const error=Error(label+': Antwort zu groß.');
   if(!response.ok)error.status=response.status;
   throw error;
  };
  if(response.body?.getReader){
   reader=response.body.getReader();watch.signal.addEventListener('abort',stopReader,{once:true});
   const decoder=new TextDecoder();let text='',loaded=0,lastReport=-Infinity;
   while(true){
    checkAbort(watch.signal);
    const {done,value}=await reader.read();
    checkAbort(watch.signal);
    if(done){complete=true;break;}
    if(!value.byteLength)continue;
    loaded+=value.byteLength;
    checkSize(loaded);
    watch.touch();text+=decoder.decode(value,{stream:true});
    const now=performance.now();
    // Content-Length is the compressed size; decoded bytes cannot give a
    // valid percentage. Limit DOM updates to four per second.
    if(response.ok&&now-lastReport>=250){lastReport=now;onProgress({phase:joining?'Spielsitzung wird synchronisiert':'Weltdaten werden übertragen',detail:formatBytes(loaded)+' empfangen'+(joining?'':' · Hotelsitzung bleibt verbunden.')});}
   }
   text+=decoder.decode();
   try{result=JSON.parse(text);}catch(error){if(response.ok)throw error;}
  }else{
   if(Number.isFinite(maxBytes)&&response.arrayBuffer){
    const body=await response.arrayBuffer();checkAbort(watch.signal);checkSize(body.byteLength);
    try{result=JSON.parse(new TextDecoder().decode(body));}catch(error){if(response.ok)throw error;}
   }else{
    try{result=await response.json();}catch(error){if(response.ok)throw error;}
    checkAbort(watch.signal);
   }
  }
  if(!response.ok){const e=Error(result?.error||label+' nicht erreichbar (HTTP '+response.status+')');e.status=response.status;throw e;}
  return result;
 }catch(error){
  if(signal?.aborted)throw abortError();
  if(totalExpired)throw Error(label+': Zeitlimit erreicht. Bitte erneut versuchen.');
  const mapped=watch.error(error);
  if(mapped!==error)throw Error(receiving?'Übertragung der Weltdaten steht still. Bitte erneut versuchen.':'Der Server liefert noch keine Weltdaten. Bitte erneut versuchen.');
  throw error;
 }finally{
  clearTimeout(deadline);signal?.removeEventListener('abort',cancel);watch.stop();
  watch.signal.removeEventListener('abort',stopReader);
  if(!complete)stopReader();reader?.releaseLock();
 }
}
export async function fetchWorldPreparation({lease,assetPlan=false,...options}={}){
 const data=lease===undefined?{}:{lease};
 if(assetPlan)data.assetPlan=true;
 const result=await fetchWorldJSON('/api/free-world/prepare',data,{totalMs:null,maxBytes:32*MiB,...options});
 // Older hosts return a full snapshot for either request. A plan must never
 // be used to construct the scene, even if a proxy returns the wrong body.
 if(!finitePosition(result?.spawn)||!result.terrain||!Array.isArray(result.scenery)||!Array.isArray(result.vehicles)||
    (result.assetPlan===true?!assetPlan:!Array.isArray(result.blocks)))throw Error('Ungültige Weltvorbereitung');
 return result;
}
export async function fetchWorldEntry({lease,...options}={}){
 // Do not retry the mutating request: the old corridor lease may have
 // already been consumed even when a proxy disconnects before the ACK.
 const entry=await fetchWorldJSON('/api/free-world',{action:'enter',lease,entryProtocol:'deferred-v1'},options);
 try{
  if(typeof entry?.lease!=='string'||!entry.lease)throw Error('Ungültige Spielsitzung');
  const snapshot=entry.entryProtocol==='deferred-v1'
   ?await (async()=>{
    options.onProgress?.({phase:'Spielsitzung bestätigt · Weltabgleich',detail:'Aktuelle Weltdaten werden übertragen.'});
    return fetchWorldJSON('/api/free-world',{action:'observe',lease:entry.lease,revision:-1,sceneEpoch:-1,initialEntry:true},options);
   })():entry; // Compatibility with a server that still replies with a full entry.
  if(!finitePosition(snapshot?.position)||!Number.isInteger(snapshot.revision)||!snapshot.terrain||
     !snapshot.sceneCollision||!Array.isArray(snapshot.scenery)||!Array.isArray(snapshot.blocks)||!Array.isArray(snapshot.vehicles))
   throw Error('Ungültiger initialer Weltzustand');
  return {...snapshot,lease:entry.lease};
 }catch(error){error.entryCommitted=true;throw error;}
}
export function fetchHotelPreview({revision=-1,...options}={}){
 return fetchWorldJSON('/api/hotel/preview',{revision},{priority:'low',...options});
}
// The browser owns TCP/HTTP2/HTTP3 connection pools. Tune *outstanding
// requests*, not socket counts. Probe only while real data is being read:
// HTTP/1.1 queues and slow service workers must not accumulate idle timers.
export class DownloadConcurrency{
 constructor(connection=globalThis.navigator?.connection){
  const constrained=connection?.saveData||['slow-2g','2g','3g'].includes(connection?.effectiveType);
  this.target=constrained?6:12;this.maximum=constrained?12:24;this.step=constrained?2:4;
  this.last=null;this.probe=null;this.cooldown=0;this.minimum=2;this.slowSamples=0;
 }
 observe(now,bytes,active,receiving,remaining){
  if(!this.last){this.last={now,bytes};return this.target;}
  const elapsed=now-this.last.now;if(elapsed<1000)return this.target;
  const rate=Math.max(0,bytes-this.last.bytes)*1000/elapsed;this.last={now,bytes};
  const saturated=active>=this.target&&receiving>=Math.ceil(this.target*.75)&&remaining>=this.step;
  // Once a probe has been accepted the connection can still deteriorate.
  // Drain outstanding requests without cancelling their received bytes.
  // Three seconds of severe congestion are enough to halve the next window.
  if(active>=this.target&&remaining>0&&rate<128*1024)this.slowSamples++;
  else this.slowSamples=0;
  if(this.slowSamples>=3&&this.target>this.minimum){
   this.target=Math.max(this.minimum,Math.floor(this.target/2));
   this.probe=null;this.slowSamples=0;this.cooldown=now+8000;
   return this.target;
  }
  if(this.probe){
   // Wait briefly for new requests to start receiving. If the browser
   // queues them or a larger window gives no gain, return to its old size.
   if(now-this.probe.started<2000)return this.target;
   if(saturated&&rate>=this.probe.rate*1.08){this.probe=null;}
   else if(saturated||now-this.probe.started>=4000||remaining<this.step){
    this.target=this.probe.previous;this.probe=null;this.cooldown=now+8000;
   }
   return this.target;
  }
  if(saturated&&now>=this.cooldown&&rate>=128*1024&&this.target<this.maximum){
   this.probe={previous:this.target,rate,started:now};
   this.target=Math.min(this.maximum,this.target+this.step);
  }
  return this.target;
 }
}
// Retry small directories and the installed grass pack. Keep the existing inactivity
// deadline and let leaving the loading screen interrupt the backoff.
async function assetResponse(fetcher,url,{signal,cache='no-store',...options}){
 const retry=url.endsWith('.json')||url.startsWith(PREFIX+'nature/grass-field.bin?v=');
 for(let attempt=0;;attempt++){
  checkAbort(signal);
  const response=await fetcher(url,{credentials:'same-origin',cache:attempt?'no-store':cache,signal,...options});
  if(!retry||attempt>=2||![502,503,504].includes(response.status))return response;
  response.body?.cancel().catch(()=>{});
  checkAbort(signal);
  await new Promise((resolve,reject)=>{
   const cancel=()=>{clearTimeout(timer);reject(abortError());};
   const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},650*(attempt+1));
   signal.addEventListener('abort',cancel,{once:true});
  });
 }
}
export class WorldPreloader{
 constructor({fetcher=(...args)=>fetch(...args),onBackground=()=>{},inactivityMs=30000,preferCompressed=()=>false,monitor=null}={}){this.monitor=monitor;this.preferCompressed=preferCompressed;this.fetcher=fetcher;this.onBackground=onBackground;this.directories={};this.inactivityMs=inactivityMs;this.completed=new Map();this.background=null;this.backgroundAt=-Infinity;}
 async plan(snapshot,{signal,fullWorld=false,completeWorld=false,publicRadius,radius}={}){
  const selection={fullWorld,completeWorld,publicRadius,radius};
  const needs=worldAssetNeeds(snapshot,selection),kinds=['nature'];
  if(needs.service.length)kinds.push('service');if(needs.world.length)kinds.push('world');
  if(needs.cars.some(c=>c.premium))kinds.push('premium');if(needs.cars.some(c=>!c.premium))kinds.push('vehicles');
  // The retired vehicle catalog is absent in current builds. School bus and
  // TITAN have pinned standalone URLs; only actual legacy cars need its manifest.
  if(completeWorld)for(const kind of ['world','vegetation','avatars','playerAvatars','npcOverrides'])if(!kinds.includes(kind))kinds.push(kind);
  const manifests={};
  // Small manifests are revalidated for every preparation. Cache warming
  // uses exactly the URL later requested by the existing model loaders.
  await Promise.all(kinds.map(async kind=>{
   checkAbort(signal);const watch=activityWatch(signal,this.inactivityMs,'Asset-Verzeichnis '+kind);
   try{const r=await assetResponse(this.fetcher,manifestPaths[kind],{signal:watch.signal});watch.touch();
    if(kind==='npcOverrides'&&r.status===404)return;
    if(!r.ok)throw Error('Asset-Verzeichnis nicht erreichbar: '+kind+' (HTTP '+r.status+')');manifests[kind]=await r.json();checkAbort(watch.signal);
   }catch(error){throw watch.error(error);}finally{watch.stop();}
  }));
  const plan=buildWorldAssetPlan(snapshot,manifests,{...selection,preferCompressed:this.preferCompressed()});
  checkAbort(signal);
  this.directories={world:manifests.world,nature:manifests.nature};
  return plan;
 }
 async download(plan,{signal,onProgress=()=>{},background=false,completeWorld=false}={}){
  checkAbort(signal);
  const controller=new AbortController(),cancel=()=>controller.abort();signal?.addEventListener('abort',cancel,{once:true});
  // A shared asset may be referenced by several nearby objects. Download it
  // once per pass; the service worker also joins cross-loader cache misses.
  plan=[...new Map(plan.map(asset=>[asset.url,asset])).values()];
  const progress=plan.map(a=>({loaded:0,total:a.bytes,done:false,cached:false}));
  let lastReport=-Infinity,reportedBytes=false,networkRead=0;
  const adaptive=completeWorld&&!background?new DownloadConcurrency():null,active=new Map();
  let cursor=0;
  const report=(force=false)=>{
   const now=performance.now();const firstBytes=!reportedBytes&&progress.some(p=>p.loaded>0);if(completeWorld&&!force&&!firstBytes&&now-lastReport<250)return;lastReport=now;reportedBytes||=firstBytes;
   const known=progress.every(p=>Number.isFinite(p.total)&&p.total>0),done=progress.filter(p=>p.done).length;
   const loaded=progress.reduce((n,p)=>n+p.loaded,0),total=known?progress.reduce((n,p)=>n+p.total,0):null,cachedFiles=progress.filter(p=>p.done&&p.cached).length;
   onProgress({phase:'download',completeWorld,completed:done,files:plan.length,loaded,total,ratio:!plan.length?1:known?Math.min(1,loaded/total):done/plan.length,bytesKnown:known,cachedFiles,parallel:adaptive?active.size:undefined,parallelTarget:adaptive?.target});
  };
  const worker=async(index,state)=>{
    checkAbort(controller.signal);const p=progress[index];
    let asset=plan[index];
    // Optional compressed variants must never prevent loading a valid world.
    for(;;){
    if(background&&!backgroundAllowed())throw abortError();
    // Completed URLs are merely hints for this tab, never an in-memory copy
    // of the asset. A foreground read still verifies the normal HTTP cache.
    const transfer=this.monitor?.begin(asset.url);
    let reader=null,waiting=true,lastBytes=networkRead;
    // A browser can queue this request behind other originals. While
    // awaiting headers, allow another interval on real batch progress or
    // a shared read of this URL. A stalled body always uses its own clock.
    const watch=activityWatch(controller.signal,this.inactivityMs,asset.label,()=>{
     if(!waiting)return false;
     const moving=state&&networkRead>lastBytes;
     lastBytes=networkRead;
     return transfer?.sharedProgress?.()||moving;
    });
    const stopReader=()=>{reader?.cancel().catch(()=>{});};
    try{
     const r=await assetResponse(this.fetcher,asset.url,{cache:'default',signal:watch.signal,priority:background?'low':'high',...(background?{headers:{'X-SecondLive-Preload':'background'}}:{})});
     waiting=false;checkAbort(watch.signal);watch.touch();
     if(!r.ok)throw Error(asset.label+' konnte nicht geladen werden (HTTP '+r.status+').');
     transfer?.response(r);p.cached=r.headers?.get?.('X-SecondLive-Asset-Cache')==='hit';if(state)state.receiving=!p.cached;
     // Fetch yields decoded bytes; Content-Length can describe compressed wire bytes.
     const header=Number(r.headers?.get?.(r.headers?.get?.('Content-Encoding')?'X-SecondLive-Decoded-Length':'Content-Length'));
     if(!p.total&&header>0)p.total=header;
     if(r.body?.getReader){
      reader=r.body.getReader();watch.signal.addEventListener('abort',stopReader,{once:true});
      while(true){checkAbort(watch.signal);const {done,value}=await reader.read();checkAbort(watch.signal);if(done)break;if(!value.byteLength)continue;watch.touch();p.loaded+=value.byteLength;transfer?.receive(value.byteLength);if(!p.cached)networkRead+=value.byteLength;report();}
     }else{const bytes=await r.arrayBuffer();checkAbort(watch.signal);p.loaded=bytes.byteLength;transfer?.receive(bytes.byteLength);if(!p.cached)networkRead+=bytes.byteLength;}
     if(asset.bytes&&p.loaded!==asset.bytes)throw Error(asset.label+': Dateigröße stimmt nicht mit dem Build überein.');
     transfer?.end(true);p.total=p.loaded;p.done=true;this.completed.set(asset.url,p.loaded);report(true);
    }catch(error){
     stopReader();
     if(!asset.fallback||controller.signal.aborted)throw watch.error(error);
     if(background){p.done=true;p.total=p.loaded;p.cached=false;report(true);break;}
     asset=asset.fallback;p.loaded=0;p.total=asset.bytes;p.cached=false;if(state)state.receiving=false;
     continue;
    }finally{transfer?.end();watch.stop();watch.signal.removeEventListener('abort',stopReader);reader?.releaseLock();}
    break;
    }
  };
  report();
  try{
   if(!adaptive){
    // Hotel preview and ordinary background warming must never compete
    // with an interactive scene using dozens of simultaneous requests.
    const count=background?Math.min(plan.length,2):plan.length;
    await Promise.all(Array.from({length:count},async()=>{
     while(cursor<plan.length){const index=cursor++;try{await worker(index);}catch(e){controller.abort();throw e;}}
    }));
   }else if(plan.length){
    await new Promise((resolve,reject)=>{
     let stopped=false,timer;
     const finish=error=>{if(stopped)return;stopped=true;clearInterval(timer);controller.signal.removeEventListener('abort',aborted);if(error)reject(error);else resolve();};
     const aborted=()=>finish(abortError());
     const pump=()=>{
      if(stopped)return;
      if(controller.signal.aborted){aborted();return;}
      if(cursor===plan.length&&!active.size){finish();return;}
      while(cursor<plan.length&&active.size<adaptive.target){
       const index=cursor++,state={receiving:false};active.set(index,state);
       worker(index,state).then(()=>{active.delete(index);pump();},error=>{
        // Fail once with the specific error, then cancel every in-flight
        // stream. No new requests may start after abort or failure.
        active.delete(index);finish(error);controller.abort();
       });
      }
     };
     controller.signal.addEventListener('abort',aborted,{once:true});
     timer=setInterval(()=>{
      adaptive.observe(performance.now(),networkRead,active.size,[...active.values()].filter(s=>s.receiving).length,plan.length-cursor);
      pump();report();
     },500);
     adaptive.observe(performance.now(),networkRead,0,0,plan.length);pump();
    });
   }
  }finally{signal?.removeEventListener('abort',cancel);}
 }
 idle(signal){
  checkAbort(signal);
  return new Promise((resolve,reject)=>{
   let id,timer;const stop=()=>{globalThis.cancelIdleCallback?.(id);clearTimeout(timer);signal?.removeEventListener('abort',cancel);};
   const cancel=()=>{stop();reject(abortError());},done=()=>{stop();backgroundAllowed()?resolve():reject(abortError());};
   signal?.addEventListener('abort',cancel,{once:true});
   if(typeof requestIdleCallback==='function')id=requestIdleCallback(done,{timeout:2500});else timer=setTimeout(done,250);
  });
 }
 warmBackground(snapshot){
  if(this.background||!backgroundAllowed()||performance.now()-this.backgroundAt<30000)return;
  const controller=new AbortController();this.background=controller;this.backgroundAt=performance.now();
  const hidden=()=>{if(!backgroundAllowed())controller.abort();};
  globalThis.document?.addEventListener('visibilitychange',hidden);globalThis.navigator?.connection?.addEventListener?.('change',hidden);
  const job=(async()=>{
   await this.idle(controller.signal);
   // Do not repeatedly warm already downloaded files within this tab.
   const remaining=(await this.plan(snapshot,{signal:controller.signal})).filter(a=>!this.completed.has(a.url));
   const plan=backgroundAssetPlan(remaining);
   if(plan.length)await this.download(plan,{signal:controller.signal,background:true,onProgress:this.onBackground});
   this.onBackground({phase:'ready',files:plan.length,completed:plan.length});
  })().catch(e=>{this.onBackground({phase:e.name==='AbortError'?'paused':'error'});}).finally(()=>{
   globalThis.document?.removeEventListener('visibilitychange',hidden);globalThis.navigator?.connection?.removeEventListener?.('change',hidden);
   if(this.background===controller)this.background=null;
  });
  controller.job=job;return job;
 }
 async stopBackground(){const job=this.background?.job;this.background?.abort();if(job)await job;}
}
const formatBytes=bytes=>new Intl.NumberFormat('de-DE',{maximumFractionDigits:1}).format(bytes/MiB)+' MB';
export class WorldLoadingOverlay{
 constructor(doc,{monitor=null,modelStats=()=>[]}={}){this.monitor=monitor;this.modelStats=modelStats;this.transferTimer=null;this.doc=doc;this.node=id=>doc.getElementById(id);this.root=this.node('world-loading');this.previousFocus=null;this.cancelAction=null;this.retryAction=null;this.retryFinish=null;
  this.node('world-loading-cancel')?.addEventListener('click',()=>this.cancelAction?.());this.node('world-loading-retry')?.addEventListener('click',()=>this.retryAction?.());
  this.root?.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&this.cancelAction){e.preventDefault();e.stopPropagation();this.cancelAction();}
   if(e.key!=='Tab')return;
   const buttons=[...this.root.querySelectorAll('button')].filter(n=>!n.hidden&&!n.disabled);
   if(!buttons.length){e.preventDefault();return;}const first=buttons[0],last=buttons.at(-1);
   if(!buttons.includes(this.doc.activeElement)){e.preventDefault();(e.shiftKey?last:first).focus();}
   else if(e.shiftKey&&this.doc.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&this.doc.activeElement===last){e.preventDefault();first.focus();}
  });
 }
 open(title,{cancel=null,trackTransfers=false}={}){
  if(!this.root)return;
  if(this.root.hidden)this.previousFocus=this.doc.activeElement;
  this.root.hidden=false;this.root.setAttribute('aria-busy','true');this.node('world-loading-title').textContent=title;
  this.node('world-loading-error').hidden=true;this.node('world-loading-retry').hidden=true;this.retryAction=null;
  this.setCancel(cancel);this.update({phase:'Vorbereitung',detail:'',ratio:null});
  this.stopTransfers();
  if(trackTransfers&&this.monitor&&this.node('world-loading-transfers')){this.monitor.start();this.node('world-loading-transfers').hidden=false;this.showTransfers();this.transferTimer=setInterval(()=>this.showTransfers(),500);}
  this.doc.exitPointerLock?.();(cancel?this.node('world-loading-cancel'):this.root).focus({preventScroll:true});
 }
 stopTransfers(){
  if(this.transferTimer!==null){clearInterval(this.transferTimer);this.transferTimer=null;this.monitor?.stop();}
  const node=this.node('world-loading-transfers');if(node)node.hidden=true;
 }
 showTransfers(){
  const stats=this.monitor.snapshot(),models=this.modelStats(),count=models.reduce((n,m)=>n+(m.pendingCount??m.pending?.length??0),0);
  const items=models.flatMap(m=>m.pending||[]),processing=items.filter(m=>m.stage!=='Download');
  this.node('world-loading-transfer-summary').textContent='Dateidownloads · '+stats.active+' aktive Anfragen · '+stats.receiving+' im Empfang';
  this.node('world-loading-transfer-rate').textContent=formatBytes(stats.rate)+'/s · '+formatBytes(stats.received)+' empfangen (inkl. Cache) · '+stats.cached+' bestätigte Cache-Treffer';
  const active=this.node('world-loading-transfer-files');
  active.textContent=stats.files.length?'Dateien: '+stats.files.join(', '):'';active.hidden=!stats.files.length;
  const model=this.node('world-loading-transfer-models');
  model.textContent=count?count+' Modelle in Vorbereitung'+(processing.length?': '+processing.slice(0,2).map(m=>m.file+' · '+m.stage).join('; '):''):'';
  model.hidden=!count;
 }
 setCancel(action){this.cancelAction=action;const n=this.node('world-loading-cancel');if(n){const focused=this.doc.activeElement===n;n.hidden=!action;n.disabled=!action;if(!action&&focused&&!this.root.hidden)this.root.focus({preventScroll:true});}}
 update({phase,detail='',ratio=null}={}){
  if(!this.root)return;this.node('world-loading-phase').textContent=phase||'';this.node('world-loading-detail').textContent=detail;
  const progress=this.node('world-loading-progress');if(Number.isFinite(ratio)){progress.value=Math.max(0,Math.min(1,ratio));progress.setAttribute('aria-valuetext',Math.round(progress.value*100)+' Prozent');}else{progress.removeAttribute('value');progress.removeAttribute('aria-valuetext');}
 }
 download(progress){
  const {completed,files,loaded,total,bytesKnown,ratio,cachedFiles=0,completeWorld=false,parallel}=progress;
  const detail=bytesKnown?formatBytes(loaded)+' / '+formatBytes(total)+' · '+completed+' / '+files+' Dateien':completed+' / '+files+' Dateien · '+formatBytes(loaded);
  this.update({phase:completeWorld?'Gesamte Free World wird heruntergeladen':'Startbereich wird vorbereitet',detail:detail+(cachedFiles?' · '+cachedFiles+' lokal gespeichert':'')+(this.transferTimer===null&&parallel>0&&completed<files?' · '+parallel+' parallele Anfragen':''),ratio});
 }
 retry(error,{retryLabel='Erneut versuchen',cancelLabel='Im Hotel bleiben',signal=null}={}){
  if(!this.root)return Promise.resolve(false);
  this.retryFinish?.(false);
  this.root.setAttribute('aria-busy','false');const message=this.node('world-loading-error');message.textContent=error?.message||(typeof error==='string'?error:error?.type==='error'?'Browser konnte die Datei nicht laden oder dekodieren':'Unbekannter Ladefehler');message.hidden=false;
  const retry=this.node('world-loading-retry');retry.hidden=false;retry.textContent=retryLabel;const cancel=this.node('world-loading-cancel');cancel.textContent=cancelLabel;
  return new Promise(resolve=>{let settled=false;const cancel=()=>finish(false);const finish=value=>{if(settled)return;settled=true;signal?.removeEventListener('abort',cancel);this.retryFinish=null;this.retryAction=null;this.setCancel(null);resolve(value);};this.retryFinish=finish;this.retryAction=()=>finish(true);this.setCancel(cancelLabel===null?null:cancel);signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)finish(false);else retry.focus({preventScroll:true});});
 }
 close(){this.stopTransfers();this.retryFinish?.(false);if(!this.root)return;this.root.hidden=true;this.root.setAttribute('aria-busy','false');this.setCancel(null);this.retryAction=null;const focus=this.previousFocus;this.previousFocus=null;if(focus?.isConnected&&!focus.hidden)focus.focus?.({preventScroll:true});}
}
