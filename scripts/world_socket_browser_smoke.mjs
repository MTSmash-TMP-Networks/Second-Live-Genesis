// Actual Python HTTP host + production browser network worker and socket client.
// This does not load GLBs or start a renderer; it checks the network boundary.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
function sameSnapshot(actual,expected){assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort());for(const key of Object.keys(expected))assert.ok(isDeepStrictEqual(actual[key],expected[key]),'Reconstructed server field differs: '+key);}
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {chromium,firefox} from 'playwright-core';
const useFirefox=process.env.SECOND_LIVE_BROWSER==='firefox',browserType=useFirefox?firefox:chromium;
const root=fileURLToPath(new URL('../',import.meta.url));
// Keep the game's network scheduling and correction functions unchanged.
// The fixture generates valid walking positions and stubs rendering, UI,
// focus and client scenery collision; the real host validates movement.
const gameSource=readFileSync(root+'/web/game.js','utf8');
const between=(a,b)=>{const start=gameSource.indexOf(a),end=gameSource.indexOf(b,start+a.length);assert.ok(start>=0&&end>start,'Actual game function section: '+a);return gameSource.slice(start,end);};
const walkingFunctions=[between('async function freeRequest(','async function loadFreeModel('),
 between('function applyFreeSnapshot(','async function prepareWorldSnapshot('),
 between('function freeDriveInput(){','async function freeVehicleAction('),
 between('function freeWalkPoll(','async function freeEdit('),
 between('function applyFreeRemoteShotEvents(','async function freePulse('),
 between('function freeControlInterval(','const framePacer=')].join('\n');
const walkingHarness=`import {WorldTransport} from '/free-world-transport.js';
export async function createHarness(config){
 const noop=()=>{},sendClientPerformance=noop,worldTransport=new WorldTransport(),events=[],errors=[],notices=[],remote=[];
 const request=worldTransport.request.bind(worldTransport);
 worldTransport.request=async(data,...args)=>{
  const record={at:performance.now(),action:data.action,position:data.position,trailFirst:data.walkTrail?.[0],hitAck:data.hitAck};events.push(record);
  try{const result=await request(data,...args);Object.assign(record,{end:performance.now(),mode:worldTransport.mode,corrected:result.corrected,reason:result.correctionReason,accepted:result.position,sync:result.positionSyncTime});return result;}
  catch(error){errors.push({at:performance.now(),message:error.message});throw error;}
 };
 const freeState={lease:config.lease,life:config.life,vehicle:null,vehicleRole:null,seat:null,revision:-1,blocks:[],scenery:[],peers:[],vehicles:[],lastOK:performance.now(),editing:false};
 const player={x:config.position[0],y:config.position[1],z:config.position[2],yaw:0,pitch:0,vy:0,stance:'walk',eyeHeight:1.65};
 const freeView={fireAvatar:noop,syncCabins:noop,syncConstructionWork:noop,syncTownGrowth:(lots,roads)=>roads,traffic:{sync:noop,signals:{sync:noop},medical:{sync:noop},service:{sync:noop},syncParking:noop,setPredictionObstacles:noop,setPrediction:noop,setDriveInput:noop},village:{set:noop,roads:{setDamage:noop,setStreetObjects:noop}},setBlocks:noop,setWeatherObstacles:noop,setVegetationObstacles:noop,setTerrain:noop,updateEarth(edits,blasts){if(blasts)this.ground=blasts;},syncImpactMarks:noop,sync:noop,syncClock:noop,syncRemotePlayers:noop};
 const document={hidden:false,hasFocus:()=>true,body:{classList:{toggle:noop}}},canPlay=()=>true,lobbyTransition=false,studioOpen=false,scopeZoom=false,worldPreparation=null;
 const FREE_LAYOUT={pollMilliseconds:250,leaseSeconds:20},freeTextureHeaders=()=>({'X-SecondLive-Token':config.token}),freeObstacles=s=>s.obstacles||[],rebuildFreeObstacles=s=>{s.obstacles=[];};
 let freeHeld=null,freeRequestMs=0,first=true,reloadId=null,reloadLeft=0,equipped=null,footCameraDistance=null,stickId=null;
 let clientSnapshotApplyMs=0,clientSnapshotApplyPeakMs=0,clientSnapshotApplyAt=-Infinity;
 const clearControls=noop,updateAmmo=noop,updateWorldStatus=noop,updateFreeUI=noop,freePhasePeak=noop,loadFreeTexture=noop,loadFreeModel=noop,audio={play:noop,stopEngine:noop},keys=new Set(),touchMove=[0,0];
 const weaponSoundVariant=noop,weaponIds=['pistol','launcher'],renderer={shot:(weapon,ray)=>remote.push({weapon,ray})};
 const notice={set textContent(value){notices.push({at:performance.now(),value});}},policeHud={};
 const $=id=>id.startsWith('police-')?(policeHud[id]??={dataset:{},hidden:true,textContent:''}):notice;
 const location={reload(){errors.push({at:performance.now(),message:'Unexpected session reload'});}};
 ${walkingFunctions}
 applyFreeSnapshot(freeState,await freeRequest({action:'observe',lease:config.lease,life:config.life,revision:-1}),true);
 return {
  async observe(reset=false){
   const snapshot=await freeRequest({action:'observe',lease:config.lease,life:freeState.life,revision:freeState.revision});
   applyFreeSnapshot(freeState,snapshot,reset,true);
   if(reset)remote.length=0;
   return {fires:snapshot.blastFires,ground:freeView.ground,bodies:freeState.corpses,life:freeState.life,hp:freeState.hp,localImpact:freeView.localImpact,
    ack:freeState.hitAck,position:[player.x,player.y,player.z],remote,parachute:freeState.parachute,first,
    swimming:snapshot.swimming,custody:freeState.policeCase,locks:freeState.cellLocks,
    carrier:freeState.vehicles.find(v=>v.custodySide),rear:freeState.transfer?.custodySide,
    peers:freeState.peers,hitWeapon:snapshot.hitWeapon,corrected:snapshot.corrected,
    seat:freeState.seat,houseActions:freeState.houseActions,resident:freeState.npcs.find(n=>n.slot===-100)};
  },
  async glide(exit){
   const command=exit?{action:'vehicle_exit',lease:config.lease,life:freeState.life,revision:freeState.revision}:freeMove(freeState);
   applyFreeSnapshot(freeState,await freeRequest(command));
   return {parachute:freeState.parachute,y:player.y,first};
  },
  async furniture(action,id,screen){
   const data={action,id,lease:config.lease,life:freeState.life,revision:freeState.revision};
   if(screen){
    const d=[screen[0]-player.x,screen[1]-player.y-freeState.seat.eye,screen[2]-player.z];
    data.direction=d.map(v=>v/Math.hypot(...d));
   }
   applyFreeSnapshot(freeState,await freeRequest(data));
   return worldTransport.mode;
  },
  async fireAt(weapon,position){
   const d=[position[0]-player.x,position[1]+1-(player.y+1.58),position[2]-player.z],length=Math.hypot(...d);
   const result=await freeRequest({...freeMove(freeState),action:'pulse',fast:true,syncMove:true,weapon,direction:d.map(v=>v/length)});
   return result.shot;
  },
  async walkOnce(path=[]){
   for(const [x,y,z] of path){Object.assign(player,{x,y,z});recordWalkPoint(freeState);}
   freeState.lastWalkAt=-Infinity;
   freeWalkPoll(freeState,performance.now());
   await freeState.walkPending;
   return {record:events.at(-1),ack:freeState.hitAck,position:[player.x,player.y,player.z],remote};
  },
  async run(milliseconds){
   const before={corrections:freeState.correctionCount||0,event:events.length,error:errors.length,notice:notices.length,z:player.z};let previous=performance.now(),distance=0;
   const move=setInterval(()=>{const now=performance.now(),dt=Math.min(.035,(now-previous)/1000);previous=now;recordWalkPoint(freeState);player.z-=3.4*dt;distance+=3.4*dt;recordWalkPoint(freeState);},16);
   const poll=setInterval(freePoll,25);freePoll();
   await new Promise(resolve=>setTimeout(resolve,milliseconds));clearInterval(move);clearInterval(poll);
   await Promise.all([freeState.pending,freeState.walkPending]);
   return {samples:freeState.walkSamples,distance,progress:before.z-player.z,corrections:(freeState.correctionCount||0)-before.corrections,reason:freeState.correctionReason,errors:errors.slice(before.error),notices:notices.slice(before.notice),events:events.slice(before.event),online:freeState.online,mode:worldTransport.mode};
  },close(){worldTransport.close();}
 };
}`;
const child=spawn(process.env.PYTHON||'python',['-B','scripts/world_socket_fixture.py'],{cwd:root,stdio:['pipe','pipe','pipe']});
let stderr='',nextId=0,browser,readyResolve,readyReject;
const browserDiagnostics=[];
async function monitorPage(page,label){
 page.on('console',message=>{if(['warning','error'].includes(message.type()))browserDiagnostics.push({page:label,type:message.type(),text:message.text(),location:message.location()});});
 page.on('pageerror',error=>browserDiagnostics.push({page:label,type:'pageerror',message:error.message}));
 page.on('requestfailed',request=>browserDiagnostics.push({page:label,type:'requestfailed',url:request.url(),error:request.failure()?.errorText}));
 await page.addInitScript(()=>{
  globalThis.fixturePolicyViolations=[];
  document.addEventListener('securitypolicyviolation',event=>{
   const detail={blockedURI:event.blockedURI,effectiveDirective:event.effectiveDirective,
    violatedDirective:event.violatedDirective,originalPolicy:event.originalPolicy,
    disposition:event.disposition,statusCode:event.statusCode,sourceFile:event.sourceFile,
    lineNumber:event.lineNumber,columnNumber:event.columnNumber};
   globalThis.fixturePolicyViolations.push(detail);
   console.error('Socket fixture securitypolicyviolation: '+JSON.stringify(detail));
  });
 });
}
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
 console.log('Socket regression browser:',browser.version());
 const context=await browser.newContext(),[cookieName,...cookieValue]=config.cookie.split('=');
 await context.addCookies([{name:cookieName,value:cookieValue.join('='),url:config.url,httpOnly:true,sameSite:'Strict'}]);
 const page=await context.newPage();
 await monitorPage(page,'primary');
 await page.goto(config.url+'/socket-fixture.html');
 const first=await page.evaluate(async config=>{
  const {WorldTransport}=await import('/free-world-transport.js');
  const transport=new WorldTransport();globalThis.fixtureTransport=transport;
  globalThis.fixtureHeaders={'X-SecondLive-Token':config.token};
  globalThis.fixtureInput={action:'update',lease:config.lease,position:config.position,yaw:0,life:config.life,stance:'walk',weapon:'pistol',view:'normal',revision:-1,sceneEpoch:-1};
  globalThis.fixtureUpdate=async()=>{
   const value=await transport.request(globalThis.fixtureInput,globalThis.fixtureHeaders);
   const sparse=['terrain','terrainVisual','groundBlasts','sceneCollision','streetObjects','serviceStation','hospital','impacts','scenery','villageRoads','blocks'];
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
 assert.deepEqual(input.applied,{applied:true,driveAck:10,shotEvents:[],shotCursor:0});assert.deepEqual(input.duplicate,{applied:false,driveAck:10,shotEvents:[],shotCursor:0});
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
  const control=(drive,handbrake)=>transport.request({action:'drive_input',queueDrive:true,lease:globalThis.fixtureInput.lease,
   life:globalThis.fixtureInput.life,vehicleId:car.id,driveSeq:++seq,drive,handbrake},headers);
  const observe=()=>transport.request({action:'observe',lease:globalThis.fixtureInput.lease,
   life:globalThis.fixtureInput.life},headers);
  // Roundtrips advance the independent simulation too. Reach an observed
  // speed instead of accelerating for a fixed number of network replies.
  const samples=[],driveDeadline=performance.now()+6000;let lastControl=-Infinity;
  while(performance.now()<driveDeadline){
   if(performance.now()-lastControl>=200){await control([1,0],false);lastControl=performance.now();}
   const snapshot=await observe(),vehicle=snapshot.vehicles.find(v=>v.id===car.id);
   samples.push({position:vehicle.position,speed:vehicle.speed,ack:snapshot.driveAck,
    clock:snapshot.simulationTiming.clock,time:snapshot.trafficTime});
   if(samples.length>=4&&vehicle.speed>=3&&snapshot.trafficTime-samples[0].time>=.4)break;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  if(!(samples.length>=4&&samples.at(-1).speed>=3&&samples.at(-1).time-samples[0].time>=.4))
   throw Error('Scheduled car did not complete the observed acceleration phase: '+JSON.stringify(samples));
  const stop=await control([0,0],true);
  const stopped=[],stopDeadline=performance.now()+6000;
  while(performance.now()<stopDeadline){
   const snapshot=await observe(),vehicle=snapshot.vehicles.find(v=>v.id===car.id);
   stopped.push({speed:vehicle.speed,ack:snapshot.driveAck,time:snapshot.trafficTime,
    input:snapshot.drivePrediction?.input,handbrake:snapshot.drivePrediction?.handbrake});
   if(Math.abs(vehicle.speed)<.01)break;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  return {samples,stop,stopped,stopSeq:seq};
 },scheduled);
 await command('simulation',{enabled:false});
 assert.ok(driving.samples.slice(3).every(s=>s.clock==='fixed'),'browser uses independently scheduled host physics after its first tick');
 assert.ok(driving.samples.at(-1).position[2]<driving.samples[0].position[2]-.5,'held throttle actually moves the car');
 assert.ok(driving.samples.slice(3).every(s=>s.speed>.1),'read-only snapshots do not stop the driver');
 assert.ok(driving.samples.every((s,i)=>i===0||s.position[2]<=driving.samples[i-1].position[2]+.001),'authoritative driving does not reverse between updates');
 if(driving.stop.queued){
  assert.equal(driving.stop.applied,false);
  assert.equal(driving.stop.driveAck,undefined);
  assert.equal(driving.stop.queuedSeq,driving.stopSeq);
 }else{
  assert.equal(driving.stop.applied,true);
  assert.equal(driving.stop.driveAck,driving.stopSeq);
 }
 assert.ok(driving.stopped.every(s=>s.ack===driving.stopSeq),'read-only snapshots preserve the latest release');
 assert.ok(driving.stopped.every(s=>s.handbrake===true&&s.input?.[0]===0&&s.input?.[1]===0),'the authoritative car retains zero throttle and the applied handbrake');
 assert.ok(driving.stopped.at(-1).time>driving.samples.at(-1).time,'scheduled physics advances after the release');
 assert.ok(driving.stopped.every((s,i)=>i===0||Math.abs(s.speed)<=Math.abs(driving.stopped[i-1].speed)+.02),'braking speed decreases across subsequent simulation steps: '+JSON.stringify(driving.stopped));
 assert.ok(Math.abs(driving.stopped.at(-1).speed)<.01,'acknowledged brake stops the real simulated car within the bounded phase: '+JSON.stringify(driving));
 console.log('Scheduled host driving: sustained 200 ms throttle controls, 100 ms read-only snapshots, forward movement and confirmed braking passed.');
 // Two authenticated browser clients walk at the game's normal speed. A
 // delayed observe reply must not make a late, small walking sample consume
 // the server's entire elapsed-time allowance before the next fresh sample.
 await command('walk');
 // Keep the direct-client handshake covered with a compact valid movement.
 const directPlain=await page.evaluate(async config=>{
  const {WorldSocketClient}=await import('/world-socket.js');
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'DecompressionStream');
  Object.defineProperty(globalThis,'DecompressionStream',{value:undefined,configurable:true});
  const socket=new WorldSocketClient(),events=[],disconnects=[],started=performance.now(),open=socket.open.bind(socket),disconnect=socket.disconnect.bind(socket);
  socket.disconnect=(reason,retry=false)=>{
   // The production handler can resolve open() before later event listeners
   // run. Capture its reason synchronously, without retrying the handshake.
   if(retry)disconnects.push({message:reason instanceof Error?reason.message:String(reason),ms:performance.now()-started});
   return disconnect(reason,retry);
  };
  socket.open=headers=>{
   const pending=open(headers),wire=socket.socket;
   if(wire){
    wire.addEventListener('open',()=>events.push({event:'open',ms:performance.now()-started}));
    wire.addEventListener('error',()=>events.push({event:'error',ms:performance.now()-started}));
    wire.addEventListener('close',event=>events.push({event:'close',code:event.code,ms:performance.now()-started}));
    wire.addEventListener('message',event=>{if(typeof event.data==='string'&&event.data.length<256)events.push({event:'handshake',data:event.data,ms:performance.now()-started});});
   }
   return pending;
  };
  try{
   const result=await socket.request({...globalThis.fixtureInput,action:'walk_sync',position:config.position},globalThis.fixtureHeaders);
   if(!result){
    const elapsed=performance.now()-started;
    // Let diagnostic event listeners finish; this does not retry the request.
    await new Promise(resolve=>setTimeout(resolve,0));
    return {connected:false,events,disconnects,failures:socket.failures,elapsed,
     securityPolicyViolations:globalThis.fixturePolicyViolations};
   }
   return {connected:true,transport:result.transport,bytes:result.encodedBytes,
    corrected:result.value.corrected,position:result.value.position,disconnects};
  }finally{socket.disconnect();if(descriptor)Object.defineProperty(globalThis,'DecompressionStream',descriptor);else delete globalThis.DecompressionStream;}
 },config);
 assert.equal(directPlain.connected,true,'plaintext WebSocket handshake must succeed without retry: '+JSON.stringify(directPlain));
 assert.equal(directPlain.transport,'WebSocket Δ');assert.equal(directPlain.corrected,false);
 assert.deepEqual(directPlain.position,config.position);assert.ok(directPlain.bytes<4096);
 await page.evaluate(()=>globalThis.fixtureTransport.close());
 const peer=await command('walk_peer'),peerContext=await browser.newContext();
 const [peerCookieName,...peerCookieValue]=peer.cookie.split('=');
 await peerContext.addCookies([{name:peerCookieName,value:peerCookieValue.join('='),url:config.url,httpOnly:true,sameSite:'Strict'}]);
 const peerPage=await peerContext.newPage();
 await monitorPage(peerPage,'peer');
 await peerPage.goto(config.url+'/socket-fixture.html');
 const walkers=[{page,account:config},{page:peerPage,account:peer}],walkingSockets=walkers.map(()=>({opened:0,closed:0}));
 for(const [index,walker] of walkers.entries()){
  walker.page.on('websocket',socket=>{walkingSockets[index].opened++;socket.on('close',()=>walkingSockets[index].closed++);});
  await walker.page.route(config.url+'/walk-fixture.js',route=>route.fulfill({status:200,contentType:'text/javascript',body:walkingHarness}));
  await walker.page.evaluate(async config=>{const {createHarness}=await import('/walk-fixture.js');globalThis.walkHarness=await createHarness(config);},{...walker.account,token:config.token});
 }
 await command('simulation',{enabled:true});
 const ordinaryWalk=await Promise.all(walkers.map(({page})=>page.evaluate(()=>globalThis.walkHarness.run(1800))));
 await command('delay_observe',{seconds:.4});
 const delayedWalk=await Promise.all(walkers.map(({page})=>page.evaluate(()=>globalThis.walkHarness.run(2400))));
 await command('delay_observe',{seconds:0});
 await command('simulation',{enabled:false});
 for(const [label,runs] of [['ordinary',ordinaryWalk],['delayed',delayedWalk]])for(const run of runs){
  assert.equal(run.online,2,label+' walk has two real members');
  // The last request can finish on either socket. Check both channels.
  assert.ok(run.samples>0,'Game processed the walk acknowledgements');
  assert.ok(run.events.some(e=>e.action==='walk_sync'&&e.mode==='Schnellkanal · WebSocket Δ'));
  assert.ok(run.events.some(e=>e.action==='observe'&&e.mode==='Worker · WebSocket Δ'));
  assert.deepEqual(run.errors,[],label+' walk has no transport errors');
  assert.equal(run.corrections,0,label+' physically valid walk has no false authoritative corrections: '+JSON.stringify(run.events.filter(row=>row.corrected)));
  assert.ok(run.distance>2,label+' browser actually moves');
  assert.ok(Math.abs(run.progress-run.distance)<.001,label+' authoritative replies do not undo valid local movement');
 }
 for(const run of delayedWalk){
  const slow=run.events.filter(e=>e.action==='observe'&&e.end-e.at>=300);
  assert.ok(slow.some(snapshot=>run.events.some(e=>e.action==='walk_sync'&&e.at>=snapshot.at&&e.end<snapshot.end)),
   'movement acknowledgements overtake a delayed world snapshot');
  assert.ok(run.events.filter(row=>row.action==='observe').length>=2,'multiple delayed snapshots exercise sustained walking');
 }
 assert.deepEqual(walkingSockets,[{opened:2,closed:0},{opened:2,closed:0}],'both players retain their snapshot and control sockets without reconnecting');
 const target=await command('impact_pair');
 const observeBoth=reset=>Promise.all(walkers.map(({page})=>page.evaluate(initial=>globalThis.walkHarness.observe(initial),reset)));
 const [,before]=await observeBoth(true);
 const pistol=await page.evaluate(position=>globalThis.walkHarness.fireAt('pistol',position),before.position);
 assert.equal(pistol.playerHit.slot,target.slot);assert.equal(pistol.playerHit.dead,false);
 const recoil=await peerPage.evaluate(()=>globalThis.walkHarness.walkOnce());
 assert.equal(recoil.record.reason,'hit-impulse');assert.equal(recoil.record.hitAck,0);
 assert.equal(recoil.ack,pistol.playerHit.hitSeq);assert.deepEqual(recoil.position,pistol.playerHit.position);
 assert.ok(recoil.position[0]>before.position[0]);
 const ack=await peerPage.evaluate(()=>globalThis.walkHarness.walkOnce());
 assert.equal(ack.record.hitAck,recoil.ack);assert.equal(ack.record.corrected,false);
 assert.deepEqual(ack.position,recoil.position,'a second walking packet cannot replay the displacement');
 const rocket=await page.evaluate(position=>globalThis.walkHarness.fireAt('launcher',position),ack.position);
 assert.ok(rocket.flight>.16&&rocket.flight<1.25);
 const inFlight=await peerPage.evaluate(()=>globalThis.walkHarness.walkOnce());
 // On a slow host a full flight can elapse before the peer reads the
 // event. The following snapshot also carries any missed launch events.
 await new Promise(resolve=>setTimeout(resolve,rocket.flight*1000+100));
 const [shooter,respawn]=await observeBoth(false);
 const flights=respawn.remote.filter(r=>r.weapon==='launcher');
 assert.equal(flights.length,1);assert.equal(flights[0].ray.flight,rocket.flight);
 assert.deepEqual(flights[0].ray.explosion.point,rocket.explosion.point);
 if(inFlight.remote.some(r=>r.weapon==='launcher'))assert.equal(inFlight.ack,recoil.ack);
 const body=s=>s.bodies.find(p=>p.slot===10000+target.slot&&p.life===before.life);
 const corpse=body(shooter);assert.equal(corpse.fatalHit,true);assert.equal(corpse.hitWeapon,'launcher');
 assert.ok(corpse.hitDisplacement[0]>1&&corpse.position[0]>recoil.position[0]);
 assert.deepEqual(body(respawn).position,corpse.position);
 assert.ok(shooter.ground.vertices.some(([,base,height])=>height<base),'actual impact deforms the fixture terrain');
 assert.deepEqual(respawn.ground,shooter.ground,'the shooter and the respawned client see the same crater');
 assert.equal(shooter.fires.length,1);
 for(const s of [shooter,respawn]){
  assert.equal(s.fires.length,1);
  const fire=s.fires[0];
  assert.equal(fire.id,shooter.fires[0].id);assert.deepEqual(fire.point,shooter.fires[0].point);
  assert.ok(fire.ground&&fire.age>=0&&fire.age<12,'both clients receive the active fire at ground level');
 }
 assert.equal(respawn.life,before.life+1);assert.equal(respawn.hp,100);
 assert.equal(respawn.ack,0);assert.equal(respawn.localImpact,null);
 console.log('Two-client combat: confirmed displacement, movement ACK, timed rocket, shared body and clean respawn passed.');
 const roadSite=await command('road_impact');
 assert.equal(roadSite.height,-.60);
 const [hole,otherHole]=await observeBoth(false);
 assert.deepEqual(hole.ground,otherHole.ground);
 assert.equal(hole.ground.marks.at(-1)[4],'asphalt');
 assert.equal(hole.ground.vertices.find(([i])=>i===128*151+75)[2],-60);
 assert.equal((await command('road_repair',{site:roadSite.id})).height,0);
 const [fixed,otherFixed]=await observeBoth(false);
 assert.deepEqual(fixed.ground,otherFixed.ground);
 assert.ok(fixed.ground.serial>hole.ground.serial);
 assert.deepEqual(fixed.ground.vertices,shooter.ground.vertices,'restore asphalt without touching the grass crater');
 assert.deepEqual(fixed.ground.marks,shooter.ground.marks);
 console.log('Both clients received the asphalt crater and selective repair over the original sockets.');
 const path=await command('fire_walk');
 const [,edge]=await observeBoth(true);
 assert.equal(edge.hp,100);
 const walkFire=trail=>peerPage.evaluate(points=>globalThis.walkHarness.walkOnce(points),trail);
 const entry=await walkFire(path);
 assert.equal(entry.record.corrected,false);
 await command('fire_step',{seconds:.05});
 const checkBurn=async(hp,seq)=>{
  const [viewer,walker]=await observeBoth(false),peer=viewer.peers.find(p=>p.slot===target.slot);
  assert.equal(walker.corrected,false);
  assert.equal(walker.hp,hp);assert.equal(walker.ack,seq);
  assert.equal(walker.hitWeapon,'fire');assert.equal(walker.localImpact?.zone,'fire');
  assert.equal(peer.hp,hp);assert.equal(peer.hitSeq,seq);assert.equal(peer.hitWeapon,'fire');
  assert.equal(viewer.hp,shooter.hp);
 };
 await checkBurn(92,1);
 assert.equal((await walkFire([])).record.corrected,false,'a burn must not trigger movement correction');
 await checkBurn(92,1); // More walking and snapshot requests at the same instant.
 await command('fire_step',{seconds:.5});
 await checkBurn(84,2);
 assert.equal((await walkFire(path.slice().reverse())).record.corrected,false);
 await command('fire_step',{seconds:.55});
 const [watching,clear]=await observeBoth(false);
 assert.equal(clear.hp,84);assert.equal(clear.ack,2);
 assert.equal(watching.peers.find(p=>p.slot===target.slot).hp,84);
 console.log('Two-client fire damage follows the active crater, movement and server cooldown without correction or request stacking.');
 const home=await command('sofa_pair');
 const standing=await observeBoth(true);
 const furniture=async(index,action,id,screen)=>{
  const mode=await walkers[index].page.evaluate(args=>globalThis.walkHarness.furniture(...args),[action,id,screen]);
  assert.match(mode,/WebSocket/);
 };
 await Promise.all([furniture(0,'sit',home.sofa),furniture(1,'sit',home.sofa)]);
 const seated=await observeBoth(false);
 for(const [index,s] of seated.entries()){
  assert.equal(s.seat.id,home.sofa);assert.equal(s.seat.kind,'sit');assert.equal(s.seat.type,'sofa');
  assert.equal(s.seat.slot,index);assert.equal(s.seat.capacity,2);
  assert.deepEqual(s.position,s.seat.position);
  assert.deepEqual(s.peers[0].seat,seated[1-index].seat);
 }
 for(const i of [0,1]){
  await furniture(i,'furniture',home.tv,home.screen);
  for(const s of await observeBoth(false)){
   assert.equal(s.seat.id,home.sofa);
   assert.equal(s.houseActions.some(p=>p.id===home.tv&&p.type==='media'),i===0);
  }
 }
 await Promise.all([furniture(0,'stand'),furniture(1,'stand')]);
 for(const [index,s] of (await observeBoth(false)).entries()){
  assert.equal(s.seat,null);assert.equal(s.peers[0].seat,null);
  assert.deepEqual(s.position,standing[index].position);
 }
 console.log('Two-client sofa reservations, shared TV on/off and safe stand through production sockets passed.');
 await furniture(1,'sit',home.sofa);
 const guest=await command('resident_sofa');
 for(const s of await observeBoth(false)){
  assert.equal(s.resident.slot,guest.slot);
  assert.equal(s.resident.activity,'watchingTV');
  assert.equal(s.resident.seat.id,home.sofa);
  assert.notEqual(s.resident.seat.slot,(s.seat||s.peers[0].seat).slot);
  assert.ok(s.houseActions.some(p=>p.id===home.tv));
 }
 await command('resident_leave');
 for(const s of await observeBoth(false)){
  assert.ok(!s.resident.seat);
  assert.ok(s.houseActions.some(p=>p.id===home.tv),'TV stays on for the seated player');
 }
 await command('fire_step',{seconds:.25});
 await furniture(1,'furniture',home.tv,home.screen);
 await furniture(1,'stand');
 console.log('Two clients saw the same seated resident, free sofa slot, shared TV and departure.');
 const pilot=await command('hover');
 const beforeJump=await observeBoth(true);
 const flyer=pair=>pair[1].peers.find(p=>p.slot===pilot.slot);
 assert.equal(flyer(beforeJump).vehicle,'helicopter');
 const jumped=await page.evaluate(()=>globalThis.walkHarness.glide(true));
 assert.equal(jumped.y,6);
 assert.equal(jumped.first,false);
 assert.equal(jumped.parachute.age,0);
 for(let i=0;i<14;i++){
  await command('fire_step',{seconds:.2});
  const sample=await page.evaluate(()=>globalThis.walkHarness.glide(false));
  if(i===3){
   const remote=flyer(await observeBoth(false));
   assert.ok(sample.parachute.age>.7&&sample.y<6);
   assert.equal(remote.parachute.age,sample.parachute.age);
   assert.equal(remote.vehicle,null);
  }
  if(!sample.parachute)break;
 }
 const landing=await observeBoth(false);
 assert.equal(landing[0].parachute,null);
 assert.equal(landing[0].first,true);
 assert.equal(flyer(landing).parachute,null);
 assert.ok(landing[0].position[1]<.2);
 console.log('Both clients saw the in-flight exit, automatic parachute, descent and landing.');
 await command('swim_pair');
 for(const s of await observeBoth(true)){
  assert.ok(s.swimming&&s.peers[0].swimming&&s.position[1]<0&&s.peers[0].position[1]<0);
 }
 for(const stage of ['wanted','escort','boarding','drive','intake','cell','released']){
  let observed;
  for(let i=0;i<8;i++){
   const current=await command('custody_pair',{stage,begin:stage==='wanted'&&!i});
   observed=current.stage||current.phase;
   if(observed===stage)break;
  }
  assert.equal(observed,stage,'station fixture must reach '+stage);
  const [subject,witness]=await observeBoth(false);
  assert.equal(subject.custody.stage||subject.custody.phase,stage);
  assert.equal(subject.custody.stars,stage==='wanted'?3:0);
  assert.ok(!witness.custody,'private charge');
  if(stage==='boarding'||stage==='drive'){
   assert.equal(subject.carrier.passengerSlot,pilot.slot);
   assert.equal(subject.carrier.custodySide,subject.rear);
   assert.equal(witness.carrier.passengerSlot,pilot.slot);
   assert.equal(witness.peers[0].vehicle,witness.carrier.id);
   assert.ok(witness.carrier.escortAvatar);
  }else if(stage==='intake'){
   assert.ok(subject.rear&&!witness.carrier&&!witness.peers[0].vehicle);
  }
  assert.equal(subject.locks,witness.locks);
  assert.equal(witness.locks,stage==='cell'?1:0);
 }
 console.log('Both clients saw swimming, the occupied patrol back seat and the cell locking and unlocking.');
 for(const walker of walkers)await walker.page.evaluate(()=>globalThis.walkHarness.close());
 await peerContext.close();await command('walk_peer_stop');
 console.log('Two-client walking: normal 3.4 m/s motion, delayed 400 ms observe replies, zero false corrections or disconnects and no lost local progress passed.');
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
 // An older browser can still run the network worker without supporting
 // DecompressionStream. Disable that capability in the actual worker realm,
 // keeping large parsing and reconstruction on the same production path.
 const beforePlain=await command('stats');
 // Load the capability-test worker from the real HTTP fixture as well. A
 // fulfilled response does not reproduce an ordinary network security context.
 await command('plain_worker',{enabled:true});
 let plain;
 try{
  plain=await page.evaluate(async()=>{
   const {WorldTransport}=await import('/free-world-transport.js');
   globalThis.fixtureTransport.close();
   const transport=new WorldTransport();globalThis.fixtureTransport=transport;
   try{
    const full=await transport.request({...globalThis.fixtureInput,action:'observe'},globalThis.fixtureHeaders);
    const baseline={mode:transport.mode,kind:transport.snapshotKind,bytes:transport.snapshotBytes};
    if(baseline.mode!=='Worker · WebSocket Δ'||baseline.kind!=='full'||!full.hospital?.parts||!full.sceneCollision?.buildings)
     throw Error('Large plaintext baseline did not use the full worker socket: '+JSON.stringify({baseline,fields:Object.keys(full)}));
    const groups={hospital:full.hospital.parts,collision:full.sceneCollision.buildings};
    const geometry=Object.fromEntries(Object.entries(groups).map(([key,rows])=>[key,{count:rows.length,samples:[rows[0],rows[Math.floor(rows.length/2)],rows.at(-1)]}]));
    const next=await transport.request({...globalThis.fixtureInput,action:'observe'},globalThis.fixtureHeaders);
    return {baseline,geometry,delta:{mode:transport.mode,kind:transport.snapshotKind,bytes:transport.snapshotBytes,
     repeatedGeometry:Object.hasOwn(next,'hospital')||Object.hasOwn(next,'sceneCollision')}};
   }finally{transport.close();}
  });
 }finally{await command('plain_worker',{enabled:false});}
 assert.equal(plain.baseline.mode,'Worker · WebSocket Δ','plaintext capability uses the actual network worker without retries or HTTP fallback');
 assert.equal(plain.baseline.kind,'full');
 assert.ok(plain.baseline.bytes>8*1024*1024&&plain.baseline.bytes<64*1024*1024);
 assert.deepEqual(plain.geometry,largeExpected,'large plaintext geometry reconstructs exactly in the production worker');
 assert.equal(plain.delta.mode,'Worker · WebSocket Δ');assert.equal(plain.delta.kind,'delta');
 assert.equal(plain.delta.repeatedGeometry,false);assert.ok(plain.delta.bytes<plain.baseline.bytes/10);
 stats=await command('stats');
 const plainFrames=stats.frames.slice(beforePlain.frames.length);
 assert.equal(stats.http,beforePlain.http,'missing decompression support never causes HTTP fallback');
 assert.equal(plainFrames.filter(row=>row.kind==='full').length,1);
 assert.equal(plainFrames.filter(row=>row.kind==='delta').length,1);
 assert.ok(plainFrames.every(row=>row.opcode===1),'the capability override actually negotiates text frames');
 assert.equal(plainFrames.find(row=>row.kind==='full').bytes,plain.baseline.bytes);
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
 if(browserDiagnostics.length)console.error('Browser diagnostics: '+JSON.stringify(browserDiagnostics));
 if(stderr)console.error(stderr);throw error;
}finally{
 try{await browser?.close();}finally{
  try{if(child.exitCode===null)await command('stop');}catch{}
  child.stdin.end();lines.close();
  if(child.exitCode===null){let timer;await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>{timer=setTimeout(()=>{child.kill('SIGTERM');resolve();},3000);})]);clearTimeout(timer);}
 }
}
