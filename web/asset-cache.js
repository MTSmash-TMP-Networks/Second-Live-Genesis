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
