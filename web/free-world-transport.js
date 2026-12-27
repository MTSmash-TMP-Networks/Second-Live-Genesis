import {WorldSocketClient} from './world-socket.js';
import {fetchWorldEntry} from './world-preload.js';
// Rendering applies snapshots; the worker owns transport, decompression and
// acknowledged delta reconstruction. HTTP stays available on old hosts/proxies.
export async function requestWorld(data,headers={},keepalive=false){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
 try{
  const response=await fetch('/api/free-world',{method:'POST',cache:'no-store',credentials:'same-origin',
   keepalive,signal:controller.signal,headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(data)});
  const bytes=await response.text(),start=performance.now();
  const value=JSON.parse(bytes),decodeMs=performance.now()-start;
  if(!response.ok){const e=Error(value.error||'HTTP '+response.status);e.status=response.status;throw e;}
  const length=response.headers?.get?.('Content-Length');
  const encodedBytes=length!=null&&/^\d+$/.test(length)?Number(length):null;
  return {value,decodeMs,encodedBytes};
 }finally{clearTimeout(timer);}
}

export class WorldTransport{
 constructor(){
  this.worker=null;this.starting=null;this.pending=new Map();this.seq=0;
  this.direct=new WorldSocketClient();this.fastDirect=new WorldSocketClient();this.snapshotKind='full';
  this.mode='direkt';this.decodeMs=0;this.disabled=false;this.snapshotBytes=null;this.snapshotRate=0;this.snapshotAt=0;
  this.errors=0;this.timeouts=0;this.lastError='';this.lastErrorAt=-Infinity;
 }
 noteError(error){
  const message=String(error?.message||error||'Netzwerkfehler');
  this.errors++;this.lastError=message.slice(0,200);this.lastErrorAt=performance.now();
  if(/Zeitüberschreitung|ausgeblieben|ohne Antwort/i.test(message))this.timeouts++;
 }
 fail(reason){
  this.noteError(reason);
  this.disabled=true;this.mode='direkt';this.worker?.terminate();this.worker=null;
  // A slow/crashed snapshot worker must NOT tear down the independent fast
  // steering/walking/shot WebSocket. Disconnect it only on an explicit exit.
  this.direct.disconnect(reason);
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
    else{const error=Error(msg.error||'Netzwerkfehler');if(Number.isInteger(msg.status))error.status=msg.status;this.noteError(error);p.reject(error);}
   };
  });
  return this.starting;
 }
 async request(data,headers={},keepalive=false,{onProgress,signal}={}){
  try{
   let result;
   // Urgent confirmations bypass the snapshot worker entirely. Large world
   // JSON parsing in that worker must never delay driving, walking or shots.
   // The direct fast WebSocket handles only small authoritative packets.
   const urgent=!keepalive&&(data.action==='drive_input'||data.action==='walk_sync'||data.action==='pulse'&&data.fast===true);
   if(data.action==='enter'&&!keepalive){
    // Session transfer is a one-shot HTTP transaction, not a real-time
    // worker RPC. Its read-only follow-up can be large on a developed world.
    result={value:await fetchWorldEntry({lease:data.lease,headers,onProgress,signal}),decodeMs:0,encodedBytes:null};
    this.mode='HTTP · Weltbeitritt';
   }else if(urgent){
    result=await this.fastDirect.request(data,headers)||await requestWorld(data,headers,false);
    this.mode=result.transport?'Schnellkanal · '+result.transport:'Schnellkanal · HTTP';
   }else if(keepalive||!(await this.start())||!this.worker||this.disabled){
    if(keepalive){this.direct.disconnect();this.fastDirect.disconnect();this.worker?.postMessage({reset:true});}
    const urgent=data.action==='drive_input'||data.action==='walk_sync'||data.action==='pulse'&&data.fast===true;
    const client=urgent?this.fastDirect:this.direct;
    result=(!keepalive?await client.request(data,headers):null)||await requestWorld(data,headers,keepalive);
    // The renderer mutates its terrain height array after digging. A worker
    // postMessage normally detaches ownership; direct mode needs the same copy.
    if(result.transport)result={...result,value:structuredClone(result.value)};
    this.mode=result.transport||'direkt';
   }else{
    result=await new Promise((resolve,reject)=>{
     const id=++this.seq;
     const timer=setTimeout(()=>this.fail('Netzwerk-Worker Zeitüberschreitung'),8000);
     this.pending.set(id,{resolve,reject,timer});
     try{this.worker.postMessage({id,data,headers});}
     catch(error){clearTimeout(timer);this.pending.delete(id);reject(error);}
    });
    this.mode=result.transport?'Worker · '+result.transport:'Worker';
   }
   if(data.action==='update'||data.action==='observe'||data.action==='enter'){
    this.decodeMs=result.decodeMs;this.snapshotBytes=result.encodedBytes??null;
    this.snapshotKind=result.syncMode||'full';
    const now=performance.now();
    if(data.action==='enter'||now-this.snapshotAt>3000)this.snapshotRate=0;
    else if(this.snapshotAt&&this.snapshotBytes!==null){const dt=Math.max(.025,(now-this.snapshotAt)/1000);const rate=this.snapshotBytes/dt;this.snapshotRate=this.snapshotRate?this.snapshotRate+(rate-this.snapshotRate)*(1-Math.exp(-dt/2)):rate;}
    this.snapshotAt=now;
   }
    return result.value;
  }catch(error){this.noteError(error);throw error;}
 }
 close(){this.fail('Netzwerk-Worker beendet');this.fastDirect.disconnect('Spielsitzung beendet');}
}
