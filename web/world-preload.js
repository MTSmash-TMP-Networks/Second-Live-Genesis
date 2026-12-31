// Prepare public originals through the verified disk cache (when supported)
// and normal HTTP cache. Only the renderer owns decoded/GPU model resources.
const MiB=1024*1024;
export const WORLD_PRELOAD_LIMITS=Object.freeze({radius:55,backgroundBytes:32*MiB,backgroundFiles:12,foregroundConcurrency:2});
const PREFIX='/assets/polyhaven/';
const manifestPaths=Object.freeze({service:PREFIX+'service-models/manifest.json',world:PREFIX+'world-models/manifest.json',vehicles:PREFIX+'vehicles/manifest.json',premium:PREFIX+'premium-vehicles/manifest.json',nature:PREFIX+'nature/manifest.json'});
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
 if(typeof value!=='string'||!value.startsWith(PREFIX)||/[\\\u0000-\u0020]/.test(value)||value.includes('..')||value.includes('#'))return null;
 const url=new URL(value,'https://second-live.invalid');
 return url.origin==='https://second-live.invalid'&&url.pathname.startsWith(PREFIX)?url.pathname+url.search:null;
}
function modelRecord(manifest,file){return (manifest?.files||[]).find(e=>e.file===file);}
function stationNear(station,spawn,radius){return (station?.parts||[]).some(p=>boundsDistance(p.bounds,spawn)<=radius)||positionDistance(station?.origin,spawn)<=radius;}
// A Free World entry must not depend on every distant actor/model being
// decoded and uploaded. Always use the local start radius, regardless of
// device memory or GPU texture compression; the live scene streams originals
// using its existing distance budgets. Explicit full-map plans remain useful
// for diagnostics, not the normal hotel -> world transition.
export function foregroundPreloadOptions(){return {};}
export function worldAssetNeeds(snapshot,{fullWorld=false,radius=WORLD_PRELOAD_LIMITS.radius,publicRadius=fullWorld?430:radius}={}){
 const spawn=finitePosition(snapshot?.spawn)?snapshot.spawn:[0,0,146],service=new Set(),world=new Set(),cars=[];
 if(stationNear(snapshot?.serviceStation,spawn,publicRadius)){service.add('fuel');service.add('workshop');}
 if(stationNear(snapshot?.hospital,spawn,publicRadius))service.add('hospital');
 if(positionDistance(snapshot?.towTruck?.position,spawn)<=publicRadius)service.add('tow-truck');
 if(positionDistance(snapshot?.ambulance?.position,spawn)<=publicRadius)service.add('ambulance');
 for(const row of snapshot?.scenery||[])if(boundsDistance(row.bounds,spawn)<=publicRadius&&/^(house-[ab]|shop-[ab])$/.test(row.modelKey||''))world.add(row.modelKey);
 if((snapshot?.villageRoads||[]).length)world.add('street-lamp');
 if((snapshot?.trafficSignals||[]).some(r=>(r.arms||[]).some(a=>positionDistance(a.position,spawn)<=publicRadius)||positionDistance(r.position,spawn)<=publicRadius))world.add('traffic-light');
 for(const row of [...(snapshot?.vehicles||[])].sort((a,b)=>positionDistance(a.position,spawn)-positionDistance(b.position,spawn))){
  // The bus loads its own GLB over a local rig. It and the municipal trucks
  // have no premium car entry. Player-driven
  // service vehicles already use the towTruck and ambulance entries above.
  if(row.kind==='tank'||row.publicBus||row.serviceMachine||row.fireEngine||row.kind==='road-truck'||row.kind==='excavator')continue;
  if(positionDistance(row.position,spawn)>publicRadius)continue;
  const model=row.assetModel||row.kind;
  if(!/^[a-z][a-z-]+$/.test(model)||cars.some(r=>r.model===model))continue;
  cars.push({model,premium:!['sedan','hatchback','suv','taxi'].includes(model)});
  // Bounded plans stream the remaining cars after entry.
  if(!fullWorld&&cars.length>=3)break;
 }
 return {spawn,radius,publicRadius,fullWorld,service:[...service],world:[...world],cars};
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
 for(const [type,keys,folder] of [['service',needs.service,'service-models'],['world',needs.world,'world-models']])for(const key of keys){
  const local=key==='ambulance'&&type==='service'&&manifests.service?.medical?.silverado;
  const file=key+'-png.glb',e=local?.file==='silverado.glb'?local:modelRecord(manifests[type],file);
  if(!e)throw Error('Originalmodell fehlt im Build: '+key);
  addModel(folder,manifests[type],e,key,type==='service'?0:2);
 }
 for(const {model,premium} of needs.cars){
  const manifest=manifests[premium?'premium':'vehicles'];
  const e=modelRecord(manifest,model+'-lod1-png.glb')||modelRecord(manifest,model+'-lod0-png.glb');
  if(!e)throw Error('Fahrzeugmodell fehlt im Build: '+model);
  addModel(premium?'premium-vehicles':'vehicles',manifest,e,model,1);
 }
 const nature=manifests.nature;
 for(const key of ['grass','forest','rock','path','bark']){
  const entry=nature?.textures?.[key];if(!entry)continue;
  for(const path of [entry.color,...(key==='bark'?[entry.normal]:[])])if(path){const file=path.split('/').pop(),e=modelRecord(nature,file)||modelRecord(nature,path)||modelRecord(nature,path.replace(PREFIX,''));add(path,e?.bytes,'Gelände · '+key,3);}
 }
 for(const key of ['leaf','pine'])if(nature?.foliage?.[key]){const path=nature.foliage[key],e=modelRecord(nature,path.split('/').pop())||modelRecord(nature,path)||modelRecord(nature,path.replace(PREFIX,''));add(path,e?.bytes,'Vegetation · '+key,3);}
 return assets.sort((a,b)=>a.priority-b.priority);
}
export function backgroundAssetPlan(plan,{maxBytes=WORLD_PRELOAD_LIMITS.backgroundBytes,maxFiles=WORLD_PRELOAD_LIMITS.backgroundFiles}={}){
 let bytes=0;
 return plan.filter(asset=>{if(!asset.bytes||bytes+asset.bytes>maxBytes||maxFiles<=0)return false;bytes+=asset.bytes;maxFiles--;return true;});
}
export function backgroundAllowed({connection=globalThis.navigator?.connection,hidden=globalThis.document?.hidden}={}){
 return !hidden&&!connection?.saveData&&!['slow-2g','2g'].includes(connection?.effectiveType);
}
function activityWatch(signal,milliseconds,label){
 const controller=new AbortController();let timer,timedOut=false;
 const cancel=()=>controller.abort(),touch=()=>{clearTimeout(timer);timer=setTimeout(()=>{timedOut=true;controller.abort();},milliseconds);};
 signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();else touch();
 return {signal:controller.signal,touch,stop(){clearTimeout(timer);signal?.removeEventListener('abort',cancel);},error(error){return timedOut&&!signal?.aborted?Error(label+': Kein Ladefortschritt. Bitte erneut versuchen.'):error;}};
}
// Bound idle time and overall time separately so a healthy but slow
// initial transfer can complete without altering real-time game deadlines.
async function fetchWorldJSON(path,data,{headers={},signal,onProgress=()=>{},fetcher=(...args)=>fetch(...args),inactivityMs=45000,totalMs=120000,priority='high'}={}){
 const joining=path==='/api/free-world';
 const label=joining?'Weltbeitritt':path==='/api/hotel/preview'?'Fenstervorschau':'Weltvorbereitung';
 checkAbort(signal);
 const overall=new AbortController(),cancel=()=>overall.abort();
 let totalExpired=false,reader=null,receiving=false,complete=false;
 const deadline=setTimeout(()=>{totalExpired=true;overall.abort();},totalMs);
 signal?.addEventListener('abort',cancel,{once:true});
 const watch=activityWatch(overall.signal,inactivityMs,label);
 const stopReader=()=>{reader?.cancel().catch(()=>{});};
 try{
  const response=await fetcher(path,{method:'POST',credentials:'same-origin',cache:'no-store',signal:watch.signal,priority,
   headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)});
  checkAbort(watch.signal);watch.touch();receiving=true;
  let result;
  if(response.body?.getReader){
   reader=response.body.getReader();watch.signal.addEventListener('abort',stopReader,{once:true});
   const decoder=new TextDecoder();let text='',loaded=0,lastReport=-Infinity;
   while(true){
    checkAbort(watch.signal);
    const {done,value}=await reader.read();
    checkAbort(watch.signal);
    if(done){complete=true;break;}
    if(!value.byteLength)continue;
    watch.touch();loaded+=value.byteLength;text+=decoder.decode(value,{stream:true});
    const now=performance.now();
    // Content-Length is the compressed size; decoded bytes cannot give a
    // valid percentage. Limit DOM updates to four per second.
    if(response.ok&&now-lastReport>=250){lastReport=now;onProgress({phase:joining?'Spielsitzung wird synchronisiert':'Weltdaten werden übertragen',detail:formatBytes(loaded)+' empfangen'+(joining?'':' · Hotelsitzung bleibt verbunden.')});}
   }
   text+=decoder.decode();
   try{result=JSON.parse(text);}catch(error){if(response.ok)throw error;}
  }else{
   try{result=await response.json();}catch(error){if(response.ok)throw error;}
   checkAbort(watch.signal);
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
export async function fetchWorldPreparation({lease,...options}={}){
 const result=await fetchWorldJSON('/api/free-world/prepare',lease===undefined?{}:{lease},options);
 if(!finitePosition(result?.spawn)||!result.terrain||!Array.isArray(result.scenery)||!Array.isArray(result.blocks)||!Array.isArray(result.vehicles))throw Error('Ungültige Weltvorbereitung');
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
export class WorldPreloader{
 constructor({fetcher=(...args)=>fetch(...args),onBackground=()=>{},inactivityMs=30000,preferCompressed=()=>false}={}){this.preferCompressed=preferCompressed;this.fetcher=fetcher;this.onBackground=onBackground;this.inactivityMs=inactivityMs;this.completed=new Map();this.background=null;this.backgroundAt=-Infinity;}
 async plan(snapshot,{signal,fullWorld=false,publicRadius}={}){
  const selection={fullWorld,publicRadius};
  const needs=worldAssetNeeds(snapshot,selection),kinds=['nature'];
  if(needs.service.length)kinds.push('service');if(needs.world.length)kinds.push('world');
  if(needs.cars.some(c=>c.premium))kinds.push('premium');if(needs.cars.some(c=>!c.premium))kinds.push('vehicles');
  const manifests={};
  // Small manifests are revalidated for every preparation. Cache warming
  // uses exactly the URL later requested by the existing model loaders.
  for(const kind of kinds){
   checkAbort(signal);const watch=activityWatch(signal,this.inactivityMs,'Asset-Verzeichnis '+kind);
   try{const r=await this.fetcher(manifestPaths[kind],{credentials:'same-origin',cache:'no-store',signal:watch.signal});watch.touch();
    if(!r.ok)throw Error('Asset-Verzeichnis nicht erreichbar: '+kind+' (HTTP '+r.status+')');manifests[kind]=await r.json();checkAbort(watch.signal);
   }catch(error){throw watch.error(error);}finally{watch.stop();}
  }
  return buildWorldAssetPlan(snapshot,manifests,{...selection,preferCompressed:this.preferCompressed()});
 }
 async download(plan,{signal,onProgress=()=>{},background=false}={}){
  checkAbort(signal);
  const controller=new AbortController(),cancel=()=>controller.abort();signal?.addEventListener('abort',cancel,{once:true});
  // A shared asset may be referenced by several nearby objects. Download it
  // once per pass; the service worker also joins cross-loader cache misses.
  plan=[...new Map(plan.map(asset=>[asset.url,asset])).values()];
  const progress=plan.map(a=>({loaded:0,total:a.bytes,done:false,cached:false}));let cursor=0,lastReport=-Infinity;
  const report=(force=false)=>{
   const now=performance.now();if(background&&!force&&now-lastReport<250)return;lastReport=now;
   const known=progress.every(p=>Number.isFinite(p.total)&&p.total>0),done=progress.filter(p=>p.done).length;
   const loaded=progress.reduce((n,p)=>n+p.loaded,0),total=known?progress.reduce((n,p)=>n+p.total,0):null,cachedFiles=progress.filter(p=>p.done&&p.cached).length;
   onProgress({phase:'download',completed:done,files:plan.length,loaded,total,ratio:!plan.length?1:known?Math.min(1,loaded/total):done/plan.length,bytesKnown:known,cachedFiles});
  };
  const worker=async()=>{
   while(cursor<plan.length){
    checkAbort(controller.signal);const index=cursor++,p=progress[index];
    let asset=plan[index];
    // Optional compressed variants must never prevent loading a valid world.
    for(;;){
    if(background&&!backgroundAllowed())throw abortError();
    // Completed URLs are merely hints for this tab, never an in-memory copy
    // of the asset. A foreground read still verifies the normal HTTP cache.
    const watch=activityWatch(controller.signal,this.inactivityMs,asset.label);let reader=null;
    const stopReader=()=>{reader?.cancel().catch(()=>{});};
    try{
     const r=await this.fetcher(asset.url,{credentials:'same-origin',cache:'default',signal:watch.signal,priority:background?'low':'high',...(background?{headers:{'X-SecondLive-Preload':'background'}}:{})});watch.touch();
     if(!r.ok)throw Error(asset.label+' konnte nicht geladen werden (HTTP '+r.status+').');
     p.cached=r.headers?.get?.('X-SecondLive-Asset-Cache')==='hit';
     const header=Number(r.headers?.get?.('Content-Length'));if(!p.total&&header>0)p.total=header;
     if(r.body?.getReader){
      reader=r.body.getReader();watch.signal.addEventListener('abort',stopReader,{once:true});
      while(true){checkAbort(watch.signal);const {done,value}=await reader.read();checkAbort(watch.signal);if(done)break;watch.touch();p.loaded+=value.byteLength;report();}
     }else{const bytes=await r.arrayBuffer();checkAbort(watch.signal);p.loaded=bytes.byteLength;}
     if(asset.bytes&&p.loaded!==asset.bytes)throw Error(asset.label+': Dateigröße stimmt nicht mit dem Build überein.');
     p.total=p.loaded;p.done=true;this.completed.set(asset.url,p.loaded);report(true);
    }catch(error){
     stopReader();
     if(!asset.fallback||controller.signal.aborted)throw watch.error(error);
     if(background){p.done=true;p.total=p.loaded;p.cached=false;report(true);break;}
     asset=asset.fallback;p.loaded=0;p.total=asset.bytes;p.cached=false;
     continue;
    }finally{watch.stop();watch.signal.removeEventListener('abort',stopReader);reader?.releaseLock();}
    break;
    }
    // Bound bookkeeping as well as work; no model data is retained here.
    while(this.completed.size>96)this.completed.delete(this.completed.keys().next().value);
    if(background)await this.idle(controller.signal);
   }
  };
  report();
  try{
   const jobs=Array.from({length:Math.min(plan.length,background?1:WORLD_PRELOAD_LIMITS.foregroundConcurrency)},()=>worker());
   await Promise.all(jobs.map(p=>p.catch(e=>{controller.abort();throw e;})));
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
   // Completed files must not consume this pass's budget, otherwise the
   // first twelve cached files permanently starve every remaining asset.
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
 constructor(doc){this.doc=doc;this.node=id=>doc.getElementById(id);this.root=this.node('world-loading');this.previousFocus=null;this.cancelAction=null;this.retryAction=null;this.retryFinish=null;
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
 open(title,{cancel=null}={}){
  if(!this.root)return;
  if(this.root.hidden)this.previousFocus=this.doc.activeElement;
  this.root.hidden=false;this.root.setAttribute('aria-busy','true');this.node('world-loading-title').textContent=title;
  this.node('world-loading-error').hidden=true;this.node('world-loading-retry').hidden=true;this.retryAction=null;
  this.setCancel(cancel);this.update({phase:'Vorbereitung',detail:'',ratio:null});
  this.doc.exitPointerLock?.();(cancel?this.node('world-loading-cancel'):this.root).focus({preventScroll:true});
 }
 setCancel(action){this.cancelAction=action;const n=this.node('world-loading-cancel');if(n){const focused=this.doc.activeElement===n;n.hidden=!action;n.disabled=!action;if(!action&&focused&&!this.root.hidden)this.root.focus({preventScroll:true});}}
 update({phase,detail='',ratio=null}={}){
  if(!this.root)return;this.node('world-loading-phase').textContent=phase||'';this.node('world-loading-detail').textContent=detail;
  const progress=this.node('world-loading-progress');if(Number.isFinite(ratio)){progress.value=Math.max(0,Math.min(1,ratio));progress.setAttribute('aria-valuetext',Math.round(progress.value*100)+' Prozent');}else{progress.removeAttribute('value');progress.removeAttribute('aria-valuetext');}
 }
 download(progress){
  const {completed,files,loaded,total,bytesKnown,ratio,cachedFiles=0}=progress;
  const detail=bytesKnown?formatBytes(loaded)+' / '+formatBytes(total)+' · '+completed+' / '+files+' Dateien':completed+' / '+files+' Dateien · '+formatBytes(loaded);
  this.update({phase:'Startbereich wird vorbereitet',detail:detail+(cachedFiles?' · '+cachedFiles+' lokal gespeichert':''),ratio});
 }
 retry(error,{retryLabel='Erneut versuchen',cancelLabel='Im Hotel bleiben',signal=null}={}){
  if(!this.root)return Promise.resolve(false);
  this.retryFinish?.(false);
  this.root.setAttribute('aria-busy','false');const message=this.node('world-loading-error');message.textContent=error?.message||(typeof error==='string'?error:error?.type==='error'?'Browser konnte die Datei nicht laden oder dekodieren':'Unbekannter Ladefehler');message.hidden=false;
  const retry=this.node('world-loading-retry');retry.hidden=false;retry.textContent=retryLabel;const cancel=this.node('world-loading-cancel');cancel.textContent=cancelLabel;
  return new Promise(resolve=>{let settled=false;const cancel=()=>finish(false);const finish=value=>{if(settled)return;settled=true;signal?.removeEventListener('abort',cancel);this.retryFinish=null;this.retryAction=null;this.setCancel(null);resolve(value);};this.retryFinish=finish;this.retryAction=()=>finish(true);this.setCancel(cancelLabel===null?null:cancel);signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)finish(false);else retry.focus({preventScroll:true});});
 }
 close(){this.retryFinish?.(false);if(!this.root)return;this.root.hidden=true;this.root.setAttribute('aria-busy','false');this.setCancel(null);this.retryAction=null;const focus=this.previousFocus;this.previousFocus=null;if(focus?.isConnected&&!focus.hidden)focus.focus?.({preventScroll:true});}
}
