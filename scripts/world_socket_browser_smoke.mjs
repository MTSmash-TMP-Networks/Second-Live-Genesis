// Actual Python HTTP host + production browser network worker and socket client.
// This does not load GLBs or start a renderer; it checks the network boundary.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
function sameSnapshot(actual,expected){assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort());for(const key of Object.keys(expected))assert.ok(isDeepStrictEqual(actual[key],expected[key]),'Reconstructed server field differs: '+key);}
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium,firefox} from 'playwright-core';
const useFirefox=process.env.SECOND_LIVE_BROWSER==='firefox',browserType=useFirefox?firefox:chromium;
const root=fileURLToPath(new URL('../',import.meta.url));
const child=spawn(process.env.PYTHON||'python',['-B','scripts/world_socket_fixture.py'],{cwd:root,stdio:['pipe','pipe','pipe']});
let stderr='',nextId=0,browser,readyResolve,readyReject;
const pending=new Map(),ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
child.stderr.on('data',data=>{stderr=(stderr+data).slice(-20000);});
const lines=createInterface({input:child.stdout});
lines.on('line',line=>{
 try{
  const value=JSON.parse(line);
  if(value.ready){readyResolve(value);return;}
  const job=pending.get(value.id);if(!job)return;pending.delete(value.id);clearTimeout(job.timer);
  value.ok?job.resolve(value.result):job.reject(Error(value.error));
 }catch(error){readyReject(error);}
});
child.on('error',readyReject);
child.on('exit',code=>{
 const error=Error('World socket fixture stopped ('+code+')\n'+stderr);readyReject(error);
 for(const job of pending.values()){clearTimeout(job.timer);job.reject(error);}pending.clear();
});
const command=(op,data={})=>new Promise((resolve,reject)=>{
 const id=++nextId,timer=setTimeout(()=>{pending.delete(id);reject(Error('Fixture command timeout: '+op+'\n'+stderr));},10000);
 pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,op,...data})+'\n');
});
const timeout=new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Fixture startup timed out\n'+stderr)),20000);timer.unref();});
try{
 const config=await Promise.race([ready,timeout]);
 browser=await browserType.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:useFirefox?{}:{channel:'chrome'},headless:true,...!useFirefox?{args:['--disable-dev-shm-usage']}:{}});
 const context=await browser.newContext(),[cookieName,...cookieValue]=config.cookie.split('=');
 await context.addCookies([{name:cookieName,value:cookieValue.join('='),url:config.url,httpOnly:true,sameSite:'Strict'}]);
 const page=await context.newPage();
 await page.route(config.url+'/',async route=>{
  const response=await route.fetch(),headers=response.headers();delete headers['content-length'];
  // Retain the real host CSP while omitting its renderer/bootstrap assets.
  await route.fulfill({status:response.status(),headers,contentType:'text/html',body:'<!doctype html><title>World socket browser regression</title>'});
 });
 await page.goto(config.url+'/');
 const first=await page.evaluate(async config=>{
  const {WorldTransport}=await import('/free-world-transport.js');
  const transport=new WorldTransport();globalThis.fixtureTransport=transport;
  globalThis.fixtureHeaders={'X-SecondLive-Token':config.token};
  globalThis.fixtureInput={action:'update',lease:config.lease,position:config.position,yaw:0,life:config.life,stance:'walk',weapon:'pistol',view:'normal',revision:-1,sceneEpoch:-1};
  globalThis.fixtureUpdate=async()=>{
   const value=await transport.request(globalThis.fixtureInput,globalThis.fixtureHeaders);
   const sparse=['terrain','terrainVisual','sceneCollision','streetObjects','serviceStation','hospital','impacts','scenery','villageRoads','blocks'];
   const retained=Object.fromEntries(Object.entries(globalThis.fixtureSnapshot||{}).filter(([key])=>sparse.includes(key)));
   globalThis.fixtureIncoming=value;globalThis.fixtureSnapshot={...retained,...value};
   Object.assign(globalThis.fixtureInput,{position:value.position,yaw:value.yaw,life:value.life,revision:value.revision,sceneEpoch:value.sceneEpoch});
   return {mode:transport.mode,kind:transport.snapshotKind,bytes:transport.snapshotBytes};
  };
  return globalThis.fixtureUpdate();
 },config);
 assert.equal(first.mode,'Worker · WebSocket Δ');assert.equal(first.kind,'full');assert.ok(first.bytes>0);
 const deltas=await page.evaluate(async()=>{
  const result=[];
  for(let i=0;i<12;i++){await new Promise(resolve=>setTimeout(resolve,65));result.push(await globalThis.fixtureUpdate());}
  return result;
 });
 assert.ok(deltas.every(r=>r.mode==='Worker · WebSocket Δ'&&r.kind==='delta'));
 assert.equal(await page.evaluate(()=>Object.hasOwn(globalThis.fixtureIncoming,'terrain')),false,'unchanged terrain also stays out of worker-to-renderer messages');
 sameSnapshot(await page.evaluate(()=>globalThis.fixtureSnapshot),await command('expected'));
 let stats=await command('stats');assert.equal(stats.http,0,'steady world updates must not perform HTTP polling');
 assert.equal(stats.frames.filter(r=>r.kind==='full').length,1);assert.equal(stats.frames.filter(r=>r.kind==='delta').length,12);
 assert.ok(stats.frames.some(r=>r.kind==='full'&&r.opcode===2&&r.bytes<r.plainBytes),'actual host sends gzip binary, actual browser decodes it');
 const fullBytes=stats.frames.find(r=>r.kind==='full').bytes,deltaBytes=stats.frames.filter(r=>r.kind==='delta').map(r=>r.bytes);
 assert.ok(deltaBytes.every(bytes=>bytes<fullBytes),'small movement changes must not repeat the full world');
 const drive=await command('drive');
 const input=await page.evaluate(async drive=>{
  const transport=globalThis.fixtureTransport,headers=globalThis.fixtureHeaders;
  const data={...globalThis.fixtureInput,action:'drive_input',vehicleId:drive.id,driveSeq:10,drive:[.25,.1],handbrake:false};
  const applied=await transport.request(data,headers);
  const duplicate=await transport.request({...data,driveSeq:9,drive:[-1,-1]},headers);
  return {applied,duplicate};
 },drive);
 assert.deepEqual(input.applied,{applied:true,driveAck:10});assert.deepEqual(input.duplicate,{applied:false,driveAck:10});
 stats=await command('stats');assert.equal(stats.frames.filter(r=>r.kind==='control').length,2);assert.ok(stats.frames.filter(r=>r.kind==='control').every(r=>r.bytes<160),'steering acknowledgements contain no world snapshot');assert.equal(stats.http,0);
 await command('walk');await page.evaluate(()=>globalThis.fixtureUpdate());
 await command('drop',{action:'pulse'});
 const rejected=await page.evaluate(async()=>{
  try{await globalThis.fixtureTransport.request({...globalThis.fixtureInput,action:'pulse',weapon:'pistol',direction:[0,1,0]},globalThis.fixtureHeaders);return null;}
  catch(error){return error.message;}
 });
 assert.match(rejected,/nicht automatisch wiederholt|unterbrochen/);
 const changed=await command('damage');
 const fallback=await page.evaluate(()=>globalThis.fixtureUpdate());
 assert.equal(fallback.mode,'Worker','temporarily unavailable socket must fall back to ordinary HTTP');
 stats=await command('stats');assert.equal(stats.http,1);assert.equal(stats.dropped,1);assert.equal(stats.shots,1);
 assert.equal(stats.requests.filter(r=>r.action==='pulse').length,1,'committed mutation with lost reply must never be replayed over HTTP');
 // The fallback has consumed the latest revision. A fresh socket must still
 // send a full baseline including structures changed while disconnected.
 await page.waitForTimeout(1100);
 const reconnected=await page.evaluate(()=>globalThis.fixtureUpdate());
 assert.equal(reconnected.mode,'Worker · WebSocket Δ');assert.equal(reconnected.kind,'full');
 const rebuilt=await page.evaluate(()=>globalThis.fixtureSnapshot);
 sameSnapshot(rebuilt,await command('expected'));
 assert.equal(rebuilt.hospital.parts.find(p=>p.id===changed.hospital).hp,75);
 assert.equal(rebuilt.streetObjects.find(p=>p.id===changed.lamp).hp,75);
 assert.ok(rebuilt.blocks.some(b=>b.id===changed.block));
 assert.equal((await page.evaluate(()=>globalThis.fixtureUpdate())).kind,'delta');
 stats=await command('stats');assert.equal(stats.http,1);assert.equal(stats.shots,1);
 // Exercise actual driving with the scheduled host, production worker and
 // read-only snapshots. An acknowledged throttle alone does not prove that
 // a car moves, keeps moving between snapshots, or responds to its release.
 const scheduled=await command('drive',{safe:true});
 await command('simulation',{enabled:true});
 const driving=await page.evaluate(async car=>{
  const transport=globalThis.fixtureTransport,headers=globalThis.fixtureHeaders;
  let seq=30;
  const control=(drive,handbrake)=>transport.request({action:'drive_input',lease:globalThis.fixtureInput.lease,
   life:globalThis.fixtureInput.life,vehicleId:car.id,driveSeq:++seq,drive,handbrake},headers);
  const observe=()=>transport.request({action:'observe',lease:globalThis.fixtureInput.lease,
   life:globalThis.fixtureInput.life},headers);
  const samples=[];
  for(let i=0;i<12;i++){
   if(i%2===0)await control([1,0],false);
   const snapshot=await observe(),vehicle=snapshot.vehicles.find(v=>v.id===car.id);
   samples.push({position:vehicle.position,speed:vehicle.speed,ack:snapshot.driveAck,
    clock:snapshot.simulationTiming.clock});
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  const stop=await control([0,0],true);
  const stopped=[];
  for(let i=0;i<15;i++){
   const snapshot=await observe(),vehicle=snapshot.vehicles.find(v=>v.id===car.id);
   stopped.push({speed:vehicle.speed,ack:snapshot.driveAck});
   if(Math.abs(vehicle.speed)<.01)break;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  return {samples,stop,stopped};
 },scheduled);
 await command('simulation',{enabled:false});
 assert.ok(driving.samples.slice(3).every(s=>s.clock==='fixed'),'browser uses independently scheduled host physics after its first tick');
 assert.ok(driving.samples.at(-1).position[2]<driving.samples[0].position[2]-.5,'held throttle actually moves the car');
 assert.ok(driving.samples.slice(3).every(s=>s.speed>.1),'read-only snapshots do not stop the driver');
 assert.ok(driving.samples.every((s,i)=>i===0||s.position[2]<=driving.samples[i-1].position[2]+.001),'authoritative driving does not reverse between updates');
 assert.equal(driving.stop.applied,true);
 assert.ok(driving.stopped.every(s=>s.ack===driving.stop.driveAck),'read-only snapshots preserve the latest release');
 assert.ok(Math.abs(driving.stopped.at(-1).speed)<.01,'immediate brake stops the real simulated car');
 console.log('Scheduled host driving: sustained 200 ms throttle controls, 100 ms read-only snapshots, forward movement and confirmed braking passed.');
 // Native hospital state alone exceeded the previous 8 MiB logical cap.
 // Reproduce a large geometry baseline through the real host and worker,
 // including sparse deltas and a fresh connection after that baseline.
 await command('walk');
 const largeExpected=await command('large_snapshot');
 const beforeLarge=await command('stats');
 const large=await page.evaluate(async()=>{
  const {WorldTransport}=await import('/free-world-transport.js');
  globalThis.fixtureTransport.close();
  const transport=new WorldTransport();globalThis.fixtureTransport=transport;
  const full=await transport.request(globalThis.fixtureInput,globalThis.fixtureHeaders);
  const groups={hospital:full.hospital.parts,collision:full.sceneCollision.buildings};
  const geometry=Object.fromEntries(Object.entries(groups).map(([key,rows])=>[key,{count:rows.length,samples:[rows[0],rows[Math.floor(rows.length/2)],rows.at(-1)]}]));
  const baseline={mode:transport.mode,kind:transport.snapshotKind};
  const next=await transport.request({...globalThis.fixtureInput,action:'observe'},globalThis.fixtureHeaders);
  const delta={mode:transport.mode,kind:transport.snapshotKind,bytes:transport.snapshotBytes,
   repeatedGeometry:Object.hasOwn(next,'hospital')||Object.hasOwn(next,'sceneCollision')};
  transport.close();
  const replacement=new WorldTransport();globalThis.fixtureTransport=replacement;
  const recovered=await replacement.request({...globalThis.fixtureInput,action:'observe'},globalThis.fixtureHeaders);
  return {geometry,baseline,delta,reconnect:{mode:replacement.mode,kind:replacement.snapshotKind,
   hospital:recovered.hospital.parts.length,collision:recovered.sceneCollision.buildings.length}};
 });
 assert.deepEqual(large.geometry,largeExpected,'large native geometry survives host encoding and worker reconstruction');
 assert.equal(large.baseline.mode,'Worker · WebSocket Δ');assert.equal(large.baseline.kind,'full');
 assert.equal(large.delta.mode,'Worker · WebSocket Δ');assert.equal(large.delta.kind,'delta');
 assert.equal(large.delta.repeatedGeometry,false,'unchanged large geometry stays out of follow-up messages');
 assert.equal(large.reconnect.mode,'Worker · WebSocket Δ');assert.equal(large.reconnect.kind,'full');
 assert.equal(large.reconnect.hospital,largeExpected.hospital.count);assert.equal(large.reconnect.collision,largeExpected.collision.count);
 stats=await command('stats');
 const largeFrames=stats.frames.slice(beforeLarge.frames.length),largeFull=largeFrames.filter(row=>row.kind==='full');
 assert.equal(largeFull.length,2,'initial and replacement connection each receive exactly one baseline');
 assert.ok(largeFull.every(row=>row.opcode===2&&row.plainBytes>8*1024*1024&&row.plainBytes<64*1024*1024&&row.bytes<=8*1024*1024));
 assert.equal(stats.http,beforeLarge.http,'large snapshots do not enter a WebSocket-close/HTTP-fallback loop');
 assert.ok(large.delta.bytes<largeFull[0].bytes/10,'steady state still transfers small deltas');
 // A browser without DecompressionStream uses bounded plaintext JSON with
 // the same logical capacity, rather than a different hidden size limit.
 const plain=await page.evaluate(async()=>{
  const {WorldSocketClient}=await import('/world-socket.js');
  globalThis.fixtureTransport.close();
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'DecompressionStream');
  Object.defineProperty(globalThis,'DecompressionStream',{value:undefined,configurable:true});
  const socket=new WorldSocketClient();
  try{
   const result=await socket.request({...globalThis.fixtureInput,action:'observe'},globalThis.fixtureHeaders);
   return {transport:result.transport,mode:result.syncMode,bytes:result.encodedBytes,
    hospital:result.value.hospital.parts.length,collision:result.value.sceneCollision.buildings.length};
  }finally{socket.disconnect();if(descriptor)Object.defineProperty(globalThis,'DecompressionStream',descriptor);else delete globalThis.DecompressionStream;}
 });
 assert.equal(plain.transport,'WebSocket Δ');assert.equal(plain.mode,'full');
 assert.ok(plain.bytes>8*1024*1024&&plain.bytes<64*1024*1024);
 assert.equal(plain.hospital,largeExpected.hospital.count);assert.equal(plain.collision,largeExpected.collision.count);
 // Exercise the real browser decoder with invalid bounds too. Generate the
 // large compressed body in the page, so no oversized fixture crosses IPC.
 const bounds=await page.evaluate(async()=>{
  const {WorldSocketClient}=await import('/world-socket.js'),client=new WorldSocketClient();
  const rejected=async data=>{try{await client.decode(data);return null;}catch(error){return error.message;}};
  const wire=await rejected(new ArrayBuffer(8*1024*1024+1));
  const encoder=new TextEncoder(),chunk=new Uint8Array(64*1024).fill(120);let index=0;
  const source=new ReadableStream({pull(controller){
   if(index===0)controller.enqueue(encoder.encode('{"payload":"'));
   else if(index<=1024)controller.enqueue(chunk);
   else if(index===1025)controller.enqueue(encoder.encode('"}'));
   else controller.close();
   index++;
  }});
  const packed=await new Response(source.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  const originalCancel=ReadableStreamDefaultReader.prototype.cancel;let cancellations=0,decoded;
  ReadableStreamDefaultReader.prototype.cancel=function(...args){cancellations++;return originalCancel.apply(this,args);};
  try{decoded=await rejected(packed);}finally{ReadableStreamDefaultReader.prototype.cancel=originalCancel;}
  // UTF-8 bytes, not UTF-16 string length, determine the plaintext bound.
  const text=await rejected('{"payload":"'+'ä'.repeat(32*1024*1024)+'"}');
  const healthy=await client.decode('{"ok":true}');
  return {wire,decoded,text,cancellations,packedBytes:packed.byteLength,healthy:healthy.message};
 });
 assert.match(bounds.wire,/Komprimierte Weltantwort zu gross/,'compressed input remains limited to 8 MiB');
 assert.ok(bounds.packedBytes<8*1024*1024,'decoded overflow arrives within the compressed wire bound');
 assert.match(bounds.decoded,/Weltantwort zu gross/,'gzip expansion remains limited to 64 MiB');
 assert.ok(bounds.cancellations>=1,'an overflowing gzip reader is canceled');
 assert.match(bounds.text,/Weltantwort zu gross/,'multibyte plaintext is limited by UTF-8 bytes');
 assert.deepEqual(bounds.healthy,{ok:true},'rejected input does not poison subsequent bounded decoding');
 console.log('Browser response bounds: 8 MiB compressed input, 64 MiB gzip expansion and UTF-8 plaintext, streaming cancellation and subsequent decoding passed.');
 console.log('Large native world transport: '+largeFull[0].plainBytes+' decoded bytes / '+largeFull[0].bytes+' gzip bytes, exact geometry samples, small deltas, full reconnect and plaintext fallback passed.');
 console.log('Real Python host ↔ browser worker: full + 12 exact deltas, gzip binary, zero steady HTTP polls, small ordered controls, lost-reply no-replay, HTTP fallback and complete reconnect state passed ('+fullBytes+' full bytes; '+Math.round(deltaBytes.reduce((a,b)=>a+b,0)/deltaBytes.length)+' mean delta bytes).');
}catch(error){
 if(stderr)console.error(stderr);throw error;
}finally{
 try{await browser?.close();}finally{
  try{if(child.exitCode===null)await command('stop');}catch{}
  child.stdin.end();lines.close();
  if(child.exitCode===null){let timer;await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>{timer=setTimeout(()=>{child.kill('SIGTERM');resolve();},3000);})]);clearTimeout(timer);}
 }
}
