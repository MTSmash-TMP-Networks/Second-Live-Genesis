// A best-effort disk cache for content-verified public models, images and sound.
// First launch waits only briefly for control; unavailable storage/HTTP origins
// continue through the existing HTTP cache without a login or permission prompt.
let job;
export function prepareAssetCache({navigator=globalThis.navigator,secure=globalThis.isSecureContext,timeoutMs=1200}={}){
 if(job)return job;
 if(!secure)return Promise.resolve(false);
 let sw;try{sw=navigator?.serviceWorker;}catch{return Promise.resolve(false);}
 if(!sw)return Promise.resolve(false);
 job=(async()=>{
  let timer,changed;
  const ready=new Promise(resolve=>{
   changed=()=>{if(sw.controller?.scriptURL?.endsWith('/asset-cache-worker.js'))resolve(true);};
   sw.addEventListener('controllerchange',changed);timer=setTimeout(()=>resolve(false),timeoutMs);
  });
  try{
   // Register immediately, but do not hold boot open indefinitely on an update
   // check, private browsing restriction or broken intermediary.
   const registration=sw.register('/asset-cache-worker.js',{scope:'/',type:'classic',updateViaCache:'none'});
   registration.then(changed,()=>{});changed();
   return await Promise.race([ready,registration.then(()=>ready,()=>false)]);
  }catch{return false;}finally{clearTimeout(timer);sw.removeEventListener('controllerchange',changed);}
 })().catch(()=>false);return job;
}

// Storage settings are device-local. Browser permission is requested only
// by an explicit click, never during boot or a background cache write.
export async function assetStorageState(navigator=globalThis.navigator){
 try{return typeof navigator?.storage?.persisted==='function'?await navigator.storage.persisted():null;}catch{return null;}
}
export async function requestPersistentAssetStorage(navigator=globalThis.navigator){
 try{return typeof navigator?.storage?.persist==='function'?await navigator.storage.persist():null;}catch{return null;}
}
export function assetCacheMessage(action='status',gib,{navigator=globalThis.navigator,timeoutMs=8000,Channel=globalThis.MessageChannel}={}){
 const controller=navigator?.serviceWorker?.controller;
 if(!controller?.scriptURL?.endsWith('/asset-cache-worker.js')||!Channel)return Promise.resolve(null);
 return new Promise(resolve=>{
  const channel=new Channel();let timer;
  const done=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};
  channel.port1.onmessage=event=>done(event.data?.ok?event.data:null);
  timer=setTimeout(()=>done(null),timeoutMs);
  try{controller.postMessage({type:'second-live-asset-cache-'+action,gib},[channel.port2]);}catch{channel.port2.close();done(null);}
 });
}
