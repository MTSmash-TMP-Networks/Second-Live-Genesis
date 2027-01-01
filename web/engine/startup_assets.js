// Startup-only transfers: complete local bytes before decoding. The normal
// HTTP cache is still available. Current workers may reuse verified boot
// assets by content hash; direct retries (and older workers) bypass that cache.
export function startupError(error){
 if(typeof error?.message==='string'&&error.message.trim())return error.message;
 if(typeof error==='string'&&error.trim())return error;
 if(error?.type==='error')return 'Browser konnte die Datei nicht laden oder dekodieren';
 return 'Unbekannter Startfehler';
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const explain=(label,error)=>new Error(label+': '+startupError(error),{cause:error});
const MiB=1024*1024;
// One shared monitor for preloading and renderer reads. These are Fetch
// requests, not TCP sockets; body bytes are decoded bytes (including cache).
// Only explicit cache evidence is counted, never infer network bandwidth
// from bytes delivered by a service worker.
export class AssetTransferMonitor{
 constructor(now=()=>performance.now()){
  this.now=now;this.active=new Set();this.running=false;this.received=0;this.cached=0;this.serial=0;
 }
 start(){this.running=true;this.received=0;this.cached=0;this.rate=0;this.sampleBytes=0;this.sampleAt=this.now();}
 stop(){this.running=false;}
 begin(url){
  if(typeof url!=='string'||!/^\/assets\/(?:polyhaven|avatars\/data)\//.test(url))return null;
  const entry={url,file:url.split('?')[0].split('/').at(-1),at:-Infinity,cache:false,closed:false};
  this.active.add(entry);
  let checkedAt=this.now();
  return {
   // A service worker may hold response headers until another loader has
   // received and verified this exact version of the same original.
   sharedProgress:()=>{
    const since=checkedAt;checkedAt=this.now();
    for(const other of this.active)if(other!==entry&&other.url===url&&other.at>since)return true;
    return false;
   },
   response:r=>{if(!entry.closed){entry.cache=r.headers?.get?.('X-SecondLive-Asset-Cache')==='hit';}},
   receive:n=>{if(entry.closed||!(n>0))return;entry.at=this.now();this.serial++;if(this.running)this.received+=n;},
   end:(success=false)=>{if(entry.closed)return;entry.closed=true;this.active.delete(entry);if(success&&this.running&&entry.cache)this.cached++;}
  };
 }
 snapshot(){
  const now=this.now(),elapsed=now-this.sampleAt;
  if(this.running&&elapsed>=500){this.rate=(this.received-this.sampleBytes)*1000/elapsed;this.sampleAt=now;this.sampleBytes=this.received;}
  const entries=[...this.active];
  return {active:entries.length,receiving:entries.filter(e=>now-e.at<1000).length,
   received:this.received,rate:this.rate||0,cached:this.cached,files:entries.slice(0,3).map(e=>e.file)};
 }
}
export const assetTransferMonitor=new AssetTransferMonitor();
const publicGLB=url=>typeof url==='string'&&/^\/assets\/(?:polyhaven|avatars\/data)\/[^?#]+\.glb(?:\?|$)/i.test(url);
export function startupAssetURL(url,retry=false){
 if(typeof url!=='string'||!url.startsWith('/assets/polyhaven/')||url.includes('#'))throw Error('Ungültiger lokaler Start-Asset-Pfad');
 return url+(url.includes('?')?'&':'?')+'sl_boot=1'+(retry?'&sl_retry=1':'');
}
// Rocketbox originals contain several textured outfits and animation clips.
// Allow a 24 KiB/s transfer plus connection/response overhead, but keep both
// the idle deadline and an absolute bound for a pathological trickle.
export function avatarDownloadBudget(size){
 return {inactivityMs:30000,totalMs:Math.max(120000,Math.min(900000,30000+Math.ceil(size/(24*1024))*1000))};
}
export function startupProgress(label,{loaded,total}){
 const size=n=>(n/MiB).toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1})+' MB';
 return label+' · '+size(loaded)+(total!==null?' / '+size(total):'');
}
// A slow but advancing response is healthy. Bound inactivity and the total
// transfer independently, and cancel the original stream before retrying.
async function fetchDecoded(url,decode,{fetcher,cache,inactivityMs,totalMs,onProgress,maxBytes=96*MiB,headers}){
 const controller=new AbortController(),transfer=assetTransferMonitor.begin(url);
 let idleTimer,totalTimer,reader=null,loaded=0,total=null,finished=false,lastReport=-Infinity;
 let fail;
 const deadline=new Promise((_,reject)=>{fail=message=>{
  // Reject with our own precise diagnostic before AbortController causes the
  // browser to propagate a generic "operation was aborted" DOMException.
  reject(Error(message+' ('+Math.round(loaded/1024)+' KiB empfangen)'));
  controller.abort();
  reader?.cancel().catch(()=>{});
 };});
 const touch=()=>{clearTimeout(idleTimer);idleTimer=setTimeout(()=>fail('Kein Ladefortschritt seit '+Math.round(inactivityMs/1000)+' s'),inactivityMs);};
 const report=(force=false)=>{const now=performance.now();if(force||now-lastReport>=250){lastReport=now;onProgress({loaded,total});}};
 touch();if(Number.isFinite(totalMs))totalTimer=setTimeout(()=>fail('Gesamtes Ladezeitlimit erreicht'),totalMs);
 const consume=(async()=>{
  const response=await fetcher(url,{cache,credentials:'same-origin',signal:controller.signal,...(headers?{headers}:{})});
  if(controller.signal.aborted)throw Error('Laden abgebrochen');
  if(!response.ok)throw Error('HTTP '+response.status);
  transfer?.response(response);
  const advertised=response.headers.get('Content-Length');
  if(advertised!==null&&!response.headers.get('Content-Encoding')){
   const n=Number(advertised);if(Number.isSafeInteger(n)&&n>=0)total=n;
  }
  if(total!==null&&total>maxBytes)throw Error('Datei ist zu groß');
  touch();report(true);
  const chunks=[];
  if(response.body?.getReader){
   reader=response.body.getReader();
   while(true){
    const {done,value}=await reader.read();
    if(controller.signal.aborted)throw Error('Laden abgebrochen');
    if(done){finished=true;break;}
    if(!value.byteLength)continue;
    loaded+=value.byteLength;transfer?.receive(value.byteLength);if(loaded>maxBytes)throw Error('Datei ist zu groß');
    chunks.push(value);touch();report();
   }
   reader.releaseLock();reader=null;
  }else{
   const bytes=new Uint8Array(await response.arrayBuffer());
   if(controller.signal.aborted)throw Error('Laden abgebrochen');
   loaded=bytes.byteLength;transfer?.receive(bytes.byteLength);if(loaded>maxBytes)throw Error('Datei ist zu groß');
   chunks.push(bytes);finished=true;
  }
  if(total!==null&&loaded!==total)throw Error('Unvollständige Datei: '+loaded+' / '+total+' Bytes');
  transfer?.end(true);report(true);clearTimeout(idleTimer);clearTimeout(totalTimer);
  // No network access from the decoder. Preserve MIME type; the response
  // body is already decoded by Fetch, so do not copy Content-Encoding.
  const blob=new Blob(chunks,{type:response.headers.get('Content-Type')||''});
  return decode(blob);
 })();
 try{return await Promise.race([deadline,consume]);}
 catch(error){
  if(error?.name==='AbortError'||error?.name==='TypeError'){
   const received=loaded.toLocaleString('de-DE')+(total!==null?' / '+total.toLocaleString('de-DE'):'')+' Bytes';
   throw Error('Netzwerktransfer abgebrochen ('+received+' empfangen): '+startupError(error),{cause:error});
  }
  throw error;
 }
 finally{
  transfer?.end();clearTimeout(idleTimer);clearTimeout(totalTimer);
  if(!finished){controller.abort();reader?.cancel().catch(()=>{});}
 }
}
export async function startupFetch(url,decode,{label=url,attempts=2,timeoutMs,inactivityMs=timeoutMs??30000,totalMs=timeoutMs??(publicGLB(url)?null:180000),delayMs=650,firstCache='no-store',bootAsset=false,canonicalBoot=false,fetcher=(...args)=>fetch(...args),onRetry=()=>{},onProgress=()=>{},maxBytes}={}){
 for(let attempt=0;;attempt++){
  // Keep the preloaded content-versioned URL on the first attempt so the
  // native HTTP cache also works without a worker or when its writes are busy.
  const canonical=bootAsset&&canonicalBoot&&attempt===0;
  try{return await fetchDecoded(bootAsset&&!canonical?startupAssetURL(url,attempt>0):url,blob=>decode(new Response(blob)),{fetcher,cache:attempt===0?firstCache:'no-store',inactivityMs,totalMs,onProgress,maxBytes,headers:canonical?{'X-SecondLive-Boot-Asset':'1'}:undefined});}
  catch(error){
   if(attempt+1>=attempts)throw explain(label,error);
   onRetry(attempt+1,startupError(error));await sleep(delayMs);
  }
 }
}
export function startupHealth(options={}){
 return startupFetch('/api/health',async response=>{
  const data=await response.json();
  if(data?.ok!==true)throw Error('Spielserver noch nicht bereit');
  if(data.graphics_assets===false)throw Error('Lokale Grafikdateien fehlen im Server-Build');
  return data;
 },{label:'Spielserver /api/health',attempts:5,timeoutMs:5000,delayMs:1000,maxBytes:MiB,...options});
}
async function boundedLoad(loader,url,timeoutMs){
 let timer,expired=false;
 const load=Promise.resolve().then(()=>loader.loadAsync(url)).then(value=>{
  if(expired){value?.dispose?.();throw Error('Zeitlimit beim Dekodieren erreicht');}
  return value;
 });
 try{return await Promise.race([load,new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('Zeitlimit beim Dekodieren erreicht'));},timeoutMs);})]);}
 finally{clearTimeout(timer);}
}
export async function startupAsset(loader,url,{label='Grafikdatei',timeoutMs,inactivityMs=timeoutMs??30000,totalMs=timeoutMs??(publicGLB(url)?null:180000),decodeMs=timeoutMs??30000,delayMs=650,fetcher=(...args)=>fetch(...args),onRetry=()=>{},onProgress=()=>{},fallbackURL=null,onFallback=()=>{}}={}){
 const load=async path=>{
  for(let attempt=0;attempt<2;attempt++){
   try{
    const blob=await fetchDecoded(startupAssetURL(path,attempt>0),b=>b,{fetcher,cache:attempt?'no-store':'default',inactivityMs,totalMs,onProgress});
    const local=URL.createObjectURL(blob);
    try{return await boundedLoad(loader,local,decodeMs);}
    finally{URL.revokeObjectURL(local);}
   }catch(error){
    if(attempt===1)throw explain(label+' ('+path+')',error);
    onRetry(1,startupError(error));await sleep(delayMs);
   }
  }
 };
 try{return await load(url);}
 catch(error){
  if(!fallbackURL||fallbackURL===url)throw error;
  onFallback(startupError(error));
  return load(fallbackURL);
 }
}
