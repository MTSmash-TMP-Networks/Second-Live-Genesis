// The rendering thread retains authority over application of snapshots.
// A dedicated worker performs HTTP, serialization and JSON parsing only.
export async function requestWorld(data,headers={},keepalive=false){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
 try{
  const response=await fetch('/api/free-world',{method:'POST',cache:'no-store',credentials:'same-origin',
   keepalive,signal:controller.signal,headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)});
  const bytes=await response.text(),start=performance.now();
  const value=JSON.parse(bytes),decodeMs=performance.now()-start;
  if(!response.ok){const e=Error(value.error||'HTTP '+response.status);e.status=response.status;throw e;}
  return {value,decodeMs};
 }finally{clearTimeout(timer);}
}

export class WorldTransport{
 constructor(){
  this.worker=null;this.starting=null;this.pending=new Map();this.seq=0;
  this.mode='direkt';this.decodeMs=0;this.disabled=false;
 }
 fail(reason){
  this.disabled=true;this.mode='direkt';this.worker?.terminate();this.worker=null;
  for(const entry of this.pending.values()){
   clearTimeout(entry.timer);entry.reject(Error(reason));
  }
  this.pending.clear();
 }
 start(){
  if(this.disabled||typeof Worker==='undefined')return Promise.resolve(false);
  if(this.starting)return this.starting;
  this.starting=new Promise(resolve=>{
   let worker,ready=false,timer;
   const startupFailed=()=>{
    clearTimeout(timer);
    this.fail('Netzwerk-Worker nicht verfügbar');resolve(false);
   };
   try{worker=new Worker(new URL('./free-world-worker.js',import.meta.url),{type:'module',name:'Second Live network'});}
   catch{startupFailed();return;}
   this.worker=worker;
   timer=setTimeout(()=>{if(!ready)startupFailed();},1500);
   worker.onerror=event=>{
    event.preventDefault?.();
    if(!ready){startupFailed();return;}
    this.fail('Netzwerk-Worker unterbrochen; Aktion nicht automatisch wiederholt');
   };
   worker.onmessageerror=()=>{
    if(!ready)startupFailed();
    else this.fail('Netzwerk-Worker Antwort ungültig');
   };
   worker.onmessage=event=>{
    const msg=event.data;
    if(msg?.ready===true&&!this.disabled){
     ready=true;clearTimeout(timer);this.mode='Worker';resolve(true);return;
    }
    const p=this.pending.get(msg?.id);
    if(!p)return;
    this.pending.delete(msg.id);clearTimeout(p.timer);
    if(msg.ok){p.resolve(msg.result);}
    else{const error=Error(msg.error||'Netzwerkfehler');if(Number.isInteger(msg.status))error.status=msg.status;p.reject(error);}
   };
  });
  return this.starting;
 }
 async request(data,headers={},keepalive=false){
  let result;
  // A page-unload keepalive must not wait for worker delivery. Use the
  // original fetch path. A crashed worker may have submitted a mutation;
  // do not retry any already dispatched request on the main thread.
  if(keepalive||!(await this.start())||!this.worker||this.disabled){
   result=await requestWorld(data,headers,keepalive);
  }else{
   result=await new Promise((resolve,reject)=>{
    const id=++this.seq;
    const timer=setTimeout(()=>this.fail('Netzwerk-Worker Zeitüberschreitung'),8000);
    this.pending.set(id,{resolve,reject,timer});
    try{this.worker.postMessage({id,data,headers});}
    catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}
   });
  }
  this.decodeMs=result.decodeMs;return result.value;
 }
 close(){this.fail('Netzwerk-Worker beendet');}
}
