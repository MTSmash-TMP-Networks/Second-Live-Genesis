// Startup-only recovery. Do not retry gameplay requests or create a second
// renderer/context. Normal asset loads reuse the verified browser cache.
export function startupError(error){
 if(typeof error?.message==='string'&&error.message.trim())return error.message;
 if(typeof error==='string'&&error.trim())return error;
 if(error?.type==='error')return 'Browser konnte die Datei nicht laden oder dekodieren';
 return 'Unbekannter Startfehler';
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const explain=(label,error)=>new Error(label+': '+startupError(error),{cause:error});
async function fetchDecoded(url,decode,{fetcher,cache,timeoutMs}){
 const controller=new AbortController();
 let timer;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Zeitlimit beim Laden erreicht'));},timeoutMs);});
 try{
  return await Promise.race([deadline,(async()=>{
   const response=await fetcher(url,{cache,credentials:'same-origin',signal:controller.signal});
   if(!response.ok)throw Error('HTTP '+response.status);
   return await decode(response);
  })()]);
 }finally{clearTimeout(timer);}
}
export async function startupFetch(url,decode,{label=url,attempts=2,timeoutMs=45000,delayMs=650,firstCache='no-store',fetcher=(...args)=>fetch(...args),onRetry=()=>{}}={}){
 for(let attempt=0;;attempt++){
  try{return await fetchDecoded(url,decode,{fetcher,cache:attempt===0?firstCache:'no-store',timeoutMs});}
  catch(error){
   if(attempt+1>=attempts)throw explain(label,error);
   onRetry(attempt+1);await sleep(delayMs);
  }
 }
}
export function startupHealth(options={}){
 return startupFetch('/api/health',async response=>{
  const data=await response.json();
  if(data?.ok!==true)throw Error('Spielserver noch nicht bereit');
  // Older builds don't expose the flag. Honor an explicit false, without
  // confusing a missing build with an unsupported graphics card.
  if(data.graphics_assets===false)throw Error('Lokale Grafikdateien fehlen im Server-Build');
  return data;
 },{label:'Spielserver /api/health',attempts:5,timeoutMs:5000,delayMs:1000,...options});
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
export async function startupAsset(loader,url,{label='Grafikdatei',timeoutMs=45000,fetcher=(...args)=>fetch(...args),onRetry=()=>{}}={}){
 try{return await boundedLoad(loader,url,timeoutMs);}
 catch(first){
  onRetry(); // Only this failed resource is reloaded, not the whole scene.
  try{
   const blob=await fetchDecoded(url,r=>r.blob(),{fetcher,cache:'no-store',timeoutMs});
   const fresh=URL.createObjectURL(blob);
   try{return await boundedLoad(loader,fresh,timeoutMs);}
   finally{URL.revokeObjectURL(fresh);}
  }catch(error){throw explain(label+' ('+url+')',error);}
 }
}
