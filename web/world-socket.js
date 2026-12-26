import {WorldSyncDecoder} from './world-sync.js';

// Match world_socket.py: a complete native world is larger than its wire
// representation. Keep both decoded JSON and compressed input strictly bounded.
const MAX_BUFFER=65536,MAX_RESPONSE=64*1024*1024,MAX_COMPRESSED_RESPONSE=8*1024*1024;
const errorWithStatus=(message,status)=>Object.assign(Error(message),Number.isInteger(status)?{status}:{});

// Used inside the network worker (or directly when workers are unavailable).
// Exactly one snapshot request may be outstanding; small drive inputs can pass
// it. This bounds baseline history and prevents ack lag from causing full dumps.
export class WorldSocketClient{
 constructor(){
  this.socket=null;this.opening=null;this.pending=new Map();this.nextId=0;this.timeouts=0;
  this.decoder=new WorldSyncDecoder();this.snapshotQueue=Promise.resolve();
  this.queuedSnapshots=0;
  this.receiveQueue=Promise.resolve();this.retryAt=0;this.failures=0;
  this.lease=null;this.token=null;this.generation=0;
 }
 supported(){return typeof WebSocket!=='undefined'&&typeof location!=='undefined'&&/^https?:$/.test(location.protocol);}
 disconnect(reason='Weltverbindung beendet',retry=false){
  const socket=this.socket;this.socket=null;this.generation++;
  this.decoder.reset();this.opening=null;this.timeouts=0;
  if(retry){this.failures=Math.min(6,this.failures+1);this.retryAt=performance.now()+Math.min(30000,500*2**this.failures);}
  for(const entry of this.pending.values()){clearTimeout(entry.timer);entry.reject(reason instanceof Error?reason:errorWithStatus(reason));}
  this.pending.clear();
  if(socket){socket.onclose=socket.onerror=socket.onmessage=null;try{socket.close();}catch{}}
 }
 async open(headers){
  if(this.socket?.readyState===1&&!this.opening)return true;
  if(this.opening)return this.opening;
  if(!this.supported()||performance.now()<this.retryAt)return false;
  const generation=this.generation;
  this.opening=new Promise(resolve=>{
   let socket,settled=false,timer;
   const finish=ok=>{if(settled)return;settled=true;clearTimeout(timer);this.opening=null;resolve(ok);};
   const failed=reason=>{if(this.socket!==socket)return;this.disconnect(reason instanceof Error?reason:'Weltverbindung unterbrochen; Aktion nicht automatisch wiederholt',true);finish(false);};
   try{socket=new WebSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/api/free-world/socket');}
   catch{this.retryAt=performance.now()+30000;queueMicrotask(()=>finish(false));return;}
   this.socket=socket;socket.binaryType='arraybuffer';
   timer=setTimeout(()=>{if(!settled){failed();finish(false);}},1500);
   socket.onopen=()=>{
    if(this.socket!==socket||this.generation!==generation){finish(false);return;}
    try{socket.send(JSON.stringify({protocol:1,token:headers['X-SecondLive-Token']||'',trailDeltas:true,gzip:typeof DecompressionStream!=='undefined'}));}
    catch{failed();}
   };
   socket.onerror=failed;
   socket.onclose=event=>failed(Error('Weltverbindung geschlossen (Code '+event.code+'); Aktion nicht automatisch wiederholt'));
   socket.onmessage=event=>{
    this.receiveQueue=this.receiveQueue.then(async()=>{
     if(this.socket!==socket)return;
     const parsed=await this.decode(event.data);
     if(this.socket!==socket)return;
     const message=parsed.message;
     if(!settled){
      if(message.ready===true&&message.protocol===1){this.failures=0;finish(true);}
      else{failed();finish(false);}
      return;
     }
     const pending=this.pending.get(message.id);
     if(!pending)return;
     this.pending.delete(message.id);clearTimeout(pending.timer);this.timeouts=0;
     if(!message.ok){pending.reject(errorWithStatus(message.error||'Weltauftrag fehlgeschlagen',message.status));return;}
     try{
      const start=performance.now(),wire=message.result;
      const value=wire?.worldSync===1?this.decoder.apply(wire,pending.view):wire;
      if(value===null)throw Error('Veraltete Weltantwort');
      pending.resolve({value,decodeMs:parsed.decodeMs+performance.now()-start,encodedBytes:parsed.bytes,
       transport:'WebSocket Δ',syncMode:wire?.worldSync===1?(wire.full?'full':'delta'):null});
     }catch(error){pending.reject(error);failed(error);}
    }).catch(error=>{failed(error);finish(false);});
   };
  });
  return this.opening;
 }
 async decode(data){
  const start=performance.now();let raw,bytes;
  if(typeof data==='string'){
   if(data.length>MAX_RESPONSE)throw Error('Weltantwort zu gross');
   raw=data;bytes=new TextEncoder().encode(data).byteLength;
  }
  else{
   const buffer=data instanceof ArrayBuffer?data:await data.arrayBuffer();bytes=buffer.byteLength;
   if(bytes>MAX_COMPRESSED_RESPONSE||typeof DecompressionStream==='undefined')throw Error('Komprimierte Weltantwort zu gross oder unlesbar');
   // Read a bounded decompressed stream: a broken host must not allocate an
   // unbounded JSON string, even when the compressed input itself is small.
   const reader=new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
   const decoder=new TextDecoder('utf-8',{fatal:true});let length=0;const chunks=[];
   try{for(;;){const {value,done}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX_RESPONSE)throw Error('Weltantwort zu gross');chunks.push(decoder.decode(value,{stream:true}));}chunks.push(decoder.decode());}
   catch(error){await reader.cancel().catch(()=>{});throw error;}
   finally{reader.releaseLock();}
   raw=chunks.join('');
  }
  if(bytes>MAX_RESPONSE)throw Error('Weltantwort zu gross');
  const message=JSON.parse(raw);
  if(!message||typeof message!=='object'||Array.isArray(message))throw Error('Ungueltige Weltantwort');
  return {message,bytes,decodeMs:performance.now()-start};
 }
 async dispatch(data,headers){
  if(!(await this.open(headers)))return null; // No action has been sent yet.
  const socket=this.socket;
  if(!socket||socket.readyState!==1)return null;
  if(socket.bufferedAmount>MAX_BUFFER||this.pending.size>=32){this.disconnect('Weltverbindung ausgelastet',true);throw Error('Weltverbindung ausgelastet');}
  return new Promise((resolve,reject)=>{
   const id=++this.nextId;
   const timer=setTimeout(()=>{
    const entry=this.pending.get(id);
    if(!entry)return;
    // One slow response must not reject every other valid shot/drive command.
    // The server might already have applied this action: never retry it.
    this.pending.delete(id);
    entry.reject(errorWithStatus('Weltantwort ausgeblieben; Aktion nicht automatisch wiederholt',504));
    if(++this.timeouts>=3)this.disconnect('Weltverbindung mehrfach ohne Antwort',true);
   },data.action==='observe'||data.action==='update'?10000:6000);
   const view=data.viewUpdates===true&&Number.isSafeInteger(data.revision)&&Number.isSafeInteger(data.sceneEpoch)?
    {revision:data.revision,sceneEpoch:data.sceneEpoch}:null;
   this.pending.set(id,{resolve,reject,timer,view});
   try{socket.send(JSON.stringify({id,ack:this.decoder.sequence,data}));}
   catch(error){this.pending.delete(id);clearTimeout(timer);reject(error);this.disconnect('Weltverbindung unterbrochen',true);}
  });
 }
 request(data,headers={}){
  // Keep join/leave's existing transition locking and unload keepalive path.
  if(!data.lease||['enter','leave','abandon'].includes(data.action)){
   if(['enter','leave','abandon'].includes(data.action)){this.disconnect();this.lease=null;this.token=null;this.retryAt=0;}
   return Promise.resolve(null);
  }
  const token=headers['X-SecondLive-Token']||'';
  if(this.lease!==data.lease||this.token!==token){this.disconnect();this.lease=data.lease;this.token=token;this.retryAt=0;}
  // Input and compact shots bypass the full-world snapshot serialization.
  if(data.action==='drive_input'||data.action==='walk_sync'||data.action==='pulse'&&data.fast===true)return this.dispatch(data,headers);
  if(this.queuedSnapshots>=4)return Promise.reject(Error('Weltauftraege werden bereits verarbeitet'));
  this.queuedSnapshots++;
  const generation=this.generation;
  const request=this.snapshotQueue.catch(()=>{}).then(()=>{
   if(generation!==this.generation)throw Error('Weltverbindung wurde gewechselt');
   return this.dispatch(data,headers);
  });
  const completed=request.finally(()=>{this.queuedSnapshots--;});
  this.snapshotQueue=completed.catch(()=>{});
  return completed;
 }
}
