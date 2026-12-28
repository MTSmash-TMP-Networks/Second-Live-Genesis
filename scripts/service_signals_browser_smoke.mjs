// Playwright uses the game's own key/touch bindings, HUD, and Web Audio
// graph. A delayed snapshot stands in for the server tested in Python.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';

const web=name=>readFileSync(new URL('../web/'+name,import.meta.url),'utf8');
const game=web('game.js');
function section(a,b){
 const start=game.indexOf(a),end=game.indexOf(b,start+1);
 assert.ok(start>=0&&end>start,a);return game.slice(start,end);
}
const browser=await chromium.launch(process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/')return route.fulfill({contentType:'text/html',body:web('index.html').replace(/<script\b[^>]*>.*?<\/script>/gs,'')});
  if(path==='/audio.js')return route.fulfill({contentType:'text/javascript',body:web('audio.js')});
  if(path==='/game.css')return route.fulfill({contentType:'text/css',body:web('game.css')});
  return route.abort();
 });
 await page.goto('http://localhost/');
 await page.addScriptTag({content:`
 const $=id=>document.getElementById(id);
 document.body.className='mobile playing free-playing free-driving';
 $('touch').hidden=false;
 for(const id of ['phone','arsenal','phone-boot','updater','game-auth'])$(id).hidden=true;
 const freeState={vehicle:'ambulance',vehicleRole:'driver',vehicles:[],life:1,lease:'test',revision:1,
  ambulance:{id:'ambulance',phase:'manual',hp:100},towTruck:{id:'tow-service',phase:'manual',hp:100}};
 let freeLastNotice='',freeNoticeUntil=0;
 const mobile=true,noop=()=>{},canPlay=()=>true,updateFreeUI=noop,ridingTaxi=()=>false,
  lobbyTransition=false,freeHeld=null,held=null,audio={unlock:noop,setLocalHorn:row=>hornEvents.push(row?.id??null)},keys=new Set(),
  interact=noop,toggleScope=noop,startReload=noop,phone=noop,arsenal=noop,changeView=noop;
 const requests=[],hornEvents=[],driving=[],touchMove=[0,0],studioOpen=false,applyFreeRemoteShotEvents=noop;
 const freeView={traffic:{setDriveInput:noop}};
 async function freeRequest(command){
  if(command.action==='drive_input'){driving.push(command);return {driveAck:command.driveSeq};}
  await new Promise(resolve=>setTimeout(resolve,10));
  requests.push(command);return command;
 }
 function applyFreeSnapshot(s,reply){
  signalVehicle(s)[reply.signal]=reply.enabled;s.revision++;
 }
 ${section('function freeDriveInput(){','async function freeVehicleAction(')}
 ${section('function freeControlInterval(','const framePacer=')}
 ${section('function freeKey(','let freeTextureKey=')}
 ${section('function vehicleHintVisible(','function changeView(')}
 ${section('function updateFreeHint(',"$('free-model-select').onchange=")}
 ${section("window.addEventListener('keydown',e=>{if(e.code==='F3'","window.addEventListener('blur',()=>keys.clear()")}
 ${section("for(const [id,fn] of [['touchInteract'","const fireButton=")}
 updateFreeHint();
 `});
 const touch=page.locator('#touchBlueLight');
 assert.ok(await touch.isVisible(),errors.join('\n'));
 await touch.tap({timeout:3000});
 await page.locator('#touchSiren').tap({timeout:3000});
 const state=()=>page.evaluate(async()=>{await freeState.pending;updateFreeHint();return [freeState.ambulance,freeState.towTruck,requests];});
 const [vehicle,,pressed]=await state();
 assert.equal(pressed.length,2);
 assert.equal(pressed[0].action,'vehicle_signal');assert.equal(pressed[0].vehicle,'ambulance');
 assert.ok(vehicle.siren&&vehicle.blueLight);
 assert.equal(await touch.getAttribute('aria-pressed'),'true');
 await page.keyboard.down('b');await page.keyboard.down('b');await page.keyboard.up('b');
 await page.keyboard.press('n');
 const [off,,sent]=await state();
 assert.equal(sent.length,4);assert.ok(!off.siren&&!off.blueLight);
 await page.evaluate(()=>{freeState.vehicle='tow-service';updateFreeHint();});
 assert.equal(await touch.textContent(),'Warnlicht');
 assert.ok(await page.locator('#touchSiren').isHidden());
 assert.doesNotMatch(await page.locator('#interaction-actions').textContent(),/Blaulicht|Sirene/);
 await page.keyboard.press('n');
 assert.equal((await state())[2].length,4,'no tow siren command');
 await page.keyboard.press('b');
 const [,tow,towCommands]=await state();assert.ok(tow.amberLight&&!tow.siren&&!tow.blueLight);
 assert.equal(towCommands.at(-1).signal,'amberLight');
 assert.equal(await touch.getAttribute('aria-pressed'),'true');
 const horn=page.locator('#touchHorn');
 assert.ok(await horn.isVisible());
 await page.keyboard.down('x');await page.keyboard.down('x');
 assert.deepEqual(await page.evaluate(()=>hornEvents),['tow-service']);
 await page.keyboard.up('x');
 await page.waitForFunction(()=>hornEvents.at(-1)===null,null,{timeout:3000});
 assert.deepEqual(await page.evaluate(()=>driving.map(c=>[c.vehicleId,c.horn])),[['tow-service',true],['tow-service',false]]);
 assert.ok((await state())[1].amberLight,'ordinary horn is independent of beacon');
 await page.evaluate(()=>{freeState.vehicleRole='passenger';updateFreeHint();});
 await page.keyboard.press('b');assert.equal((await state())[2].length,5);
 assert.equal(await touch.isVisible(),false);
 assert.ok(await horn.isHidden());
 await page.keyboard.press('x');assert.equal(await page.evaluate(()=>hornEvents.length),2);
 await page.evaluate(()=>{
  freeState.vehicles=['police-station-1','police-patrol-2'].map(id=>({id,police:true,hp:100}));
  freeState.vehicle=freeState.vehicles[0].id;
  freeState.vehicleRole='driver';updateFreeHint();
 });
 await touch.tap({timeout:3000});
 await page.keyboard.press('n');await state();
 assert.deepEqual(await page.evaluate(()=>freeState.vehicles.map(c=>[!!c.blueLight,!!c.siren])),[[true,true],[false,false]]);
 await page.evaluate(()=>{freeState.vehicle=freeState.vehicles[1].id;updateFreeHint();});
 assert.equal(await touch.getAttribute('aria-pressed'),'false');
 await page.keyboard.press('b');await state();
 assert.deepEqual(await page.evaluate(()=>requests.slice(-3).map(c=>c.vehicle)),['police-station-1','police-station-1','police-patrol-2']);
 await page.evaluate(()=>{freeState.vehicles[1].condition='sinking';updateFreeHint();});
 assert.equal(await touch.isVisible(),false);
 await page.keyboard.press('n');assert.equal((await state())[2].length,8);
 await page.evaluate(()=>{freeState.vehicles[1].condition=null;freeState.vehicleRole='passenger';updateFreeHint();});
 await page.keyboard.press('b');assert.equal((await state())[2].length,8);
 const water=page.locator('#touchWater');
 assert.ok(await water.isHidden());
 await page.evaluate(()=>{
  freeState.vehicles=[{id:'fire-engine-2',fireEngine:true,hp:100}];
  freeState.vehicle='fire-engine-2';freeState.vehicleRole='driver';freeState.controlSentAt=-Infinity;
  freeState.vehicleHintUntil=performance.now()+4000;updateFreeHint();
 });
 assert.ok(await water.isVisible());assert.match(await page.locator('#interaction-actions').textContent(),/Wasserwerfer/);
 await page.keyboard.press('b');await state();
 await page.locator('#touchSiren').tap({timeout:3000});await state();
 assert.deepEqual(await page.evaluate(()=>requests.slice(-2).map(c=>[c.vehicle,c.signal])),
  [['fire-engine-2','blueLight'],['fire-engine-2','siren']]);
 await page.keyboard.down('f');
 await page.waitForFunction(()=>driving.at(-1)?.water&&!freeState.controlPending);
 await page.keyboard.up('f');
 await page.waitForFunction(()=>!driving.at(-1)?.water&&!freeState.controlPending);
 await page.evaluate(()=>{freeState.controlSentAt=-Infinity;});
 const box=await water.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await page.mouse.down();
 await page.waitForFunction(()=>driving.at(-1)?.water&&!freeState.controlPending);
 await page.mouse.move(3,3);await page.mouse.up();
 await page.waitForFunction(()=>!driving.at(-1)?.water&&!freeState.controlPending);
 assert.deepEqual(await page.evaluate(()=>driving.slice(-4).map(c=>!!c.water)),[true,false,true,false]);
 await page.evaluate(()=>{freeState.vehicleRole='passenger';updateFreeHint();});
 assert.ok(await water.isHidden());
 console.log('Keyboard, captured touch control, independent fire engine lights and siren passed');
 // The same ordered input lane carries signed lift for either aircraft.
 for(const kind of ['plane','helicopter']){
  await page.evaluate(id=>{
   freeState.vehicle=id;freeState.vehicleRole='pilot';freeState.controlSentAt=-Infinity;
   freeState.vehicleHintUntil=performance.now()+4000;updateFreeHint();
  },kind);
  const interact=page.locator('#touchInteract');
  assert.equal(await interact.textContent(),'Aussteigen');
  await page.evaluate(id=>{freeState.aircraft=[{id,grounded:false}];updateFreeHint();},kind);
  assert.equal(await interact.textContent(),'Abspringen');
  await page.evaluate(()=>{freeState.aircraft[0].grounded=true;updateFreeHint();});
  assert.equal(await interact.textContent(),'Aussteigen');
  assert.ok(await water.isHidden());
  assert.ok(await page.locator('#touchHorn').isHidden());
  for(const [button,sign] of [['#touchClimb',1],['#touchDescend',-1]]){
   const b=await page.locator(button).boundingBox();
   assert.ok(b,button);
   await page.evaluate(()=>{freeState.controlSentAt=-Infinity;});
   await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
   await page.mouse.down();
   await page.waitForFunction(v=>driving.at(-1)?.lift===v&&!freeState.controlPending,sign,{timeout:3000});
   await page.mouse.move(3,3);await page.mouse.up();
   await page.waitForFunction(()=>driving.at(-1)?.lift===0&&!freeState.controlPending,null,{timeout:3000});
  }
  await page.evaluate(()=>{freeState.controlSentAt=-Infinity;});
  await page.keyboard.down('r');
  await page.waitForFunction(()=>driving.at(-1)?.lift===1&&!freeState.controlPending,null,{timeout:3000});
  await page.keyboard.up('r');
  await page.waitForFunction(()=>driving.at(-1)?.lift===0&&!freeState.controlPending,null,{timeout:3000});
  assert.deepEqual(await page.evaluate(()=>driving.slice(-6).map(c=>c.lift)),[1,0,-1,0,1,0]);
 }
 console.log('Both aircraft support signed lift and release on touch and keyboard');
 // A tap works just like a brief key press, even on a taxi or excavator.
 for(const [id,kind] of [['car-1','sedan'],['car-11','taxi'],['construction-excavator','excavator'],
                        ['fire-engine-2','fire-engine'],['police-station-1','suv'],['ambulance','ambulance'],['tow-service','tow-service']]){
  await page.evaluate(({id,kind})=>{
   freeState.vehicle=id;freeState.vehicleRole='driver';freeState.controlSentAt=-Infinity;
   freeState.vehicles=[{id,kind,hp:100,fireEngine:kind==='fire-engine',police:id.startsWith('police-')}];updateFreeHint();
  },{id,kind});
  assert.ok(await horn.isVisible(),id);
  await horn.tap({timeout:3000});
  await page.waitForFunction(()=>!freeState.hornInput,null,{timeout:3000});
  assert.deepEqual(await page.evaluate(()=>hornEvents.slice(-2)),[id,null]);
  assert.deepEqual(await page.evaluate(()=>driving.slice(-2).map(c=>c.horn)),[true,false]);
  if(kind==='excavator')assert.deepEqual(await page.evaluate(()=>driving.at(-1).arm),[0,0,0]);
 }
 await page.keyboard.down('x');
 await page.evaluate(()=>{freeState.towTruck.hp=0;updateFreeHint();});
 assert.ok(await horn.isHidden());
 assert.equal(await page.evaluate(()=>hornEvents.at(-1)),null);
 await page.keyboard.up('x');
 console.log('Tow beacon only, horn tap, repeat suppression, driver permissions and vehicle shutdown passed');
 const sound=await page.evaluate(async()=>{
  const {GameAudio}=await import('/audio.js');
  const g=new GameAudio(),c=g.ctx=new OfflineAudioContext(2,48000,48000);
  g.master=c.createGain();g.master.connect(c.destination);
  const a={id:'ambulance',phase:'manual',siren:true,position:[0,0,0]};
  const b={id:'police-patrol-1',police:true,siren:true,position:[8,0,0]};
  const tow={id:'tow-service',phase:'manual',siren:true,position:[8,0,0]};
  const step=()=>g.serviceSirens([a,b,tow],[0,0,0],a.id);
  step();const own=g.sirenNodes.get(a.id),remote=g.sirenNodes.get(b.id);
  step();const reused=g.sirenNodes.get(a.id)===own&&g.sirenNodes.size===2;
  const buffer=await c.startRendering();
  const rms=i=>Math.sqrt(buffer.getChannelData(i).reduce((s,v)=>s+v*v,0)/buffer.length);
  a.siren=false;step();const one=g.sirenNodes.size===1&&own.stopped&&!remote.stopped;
  b.position[0]=200;step();
  return {left:rms(0),right:rms(1),reused,one,stopped:remote.stopped&&g.sirenNodes.size===0};
 });
 assert.ok(sound.left>.02&&sound.right>sound.left&&sound.reused&&sound.one&&sound.stopped,JSON.stringify(sound));
 const police=await page.evaluate(async()=>{
  const {GameAudio}=await import('/audio.js');
  const g=new GameAudio(),c=g.ctx=new OfflineAudioContext(2,48000,48000);
  g.master=c.createGain();g.master.connect(c.destination);
  const a={id:'police-station-1',police:true,siren:true,position:[0,0,0]};
  const b={...a,id:'police-patrol-2',position:[-6,0,0]};
  g.serviceSirens([a,b,{...b,id:'car-1',police:false}],[0,0,0],a.id);
  const own=g.sirenNodes.get(a.id),remote=g.sirenNodes.get(b.id);
  const shared=g.sirenNodes.size===2&&!own.spatial&&remote.spatial&&own.sources[0].buffer===remote.sources[0].buffer;
  const buffer=await c.startRendering();
  const rms=i=>Math.sqrt(buffer.getChannelData(i).reduce((s,v)=>s+v*v,0)/buffer.length);
  g.serviceSirens([b],[0,0,0],null);
  const independent=own.stopped&&!remote.stopped&&g.sirenNodes.size===1;
  g.stopTraffic(false);
  return {left:rms(0),right:rms(1),shared,independent,stopped:remote.stopped&&!g.sirenNodes.size};
 });
 assert.ok(police.left>police.right&&police.right>.02&&police.shared&&police.independent&&police.stopped,JSON.stringify(police));
 console.log('Individual police cars, touch, driver-only keyboard controls and spatial sirens passed',police);
 const horns=await page.evaluate(async()=>{
  const {GameAudio,hornLoopWave,sirenLoopWave}=await import('/audio.js');
  const g=new GameAudio(),c=g.ctx=new OfflineAudioContext(2,48000,48000);
  g.master=c.createGain();g.master.connect(c.destination);
  const a={id:'tow-service',phase:'manual',position:[0,0,0],horn:true,siren:true,police:true};
  const b={id:'ambulance',phase:'manual',horn:true,siren:true,position:[8,0,0]};
  const test=(cond,err)=>{if(!cond)throw Error(err);};
  test(sirenLoopWave(48000,false,false).length===0,'tow siren');
  g.setLocalHorn(a);
  test(g.hornNodes.size===1,'local onset');
  const first=g.hornNodes.get(a.id);
  g.setLocalHorn(a);
  g.vehicleHorns([a,b,a,b],[0,0,0],a.id);
  g.serviceSirens([a,b],[0,0,0],a.id);
  test(g.hornNodes.size===2&&g.hornNodes.get(a.id)===first&&!first.spatial,'local reused');
  test(g.sirenNodes.size===1&&g.sirenNodes.has(b.id),'legacy tow siren muted');
  const remote=g.hornNodes.get(b.id),buffer=remote.sources[0].buffer;
  test(remote.spatial,'remote stereo');
  const out=await c.startRendering();
  const rms=i=>Math.sqrt(out.getChannelData(i).reduce((s,v)=>s+v*v,0)/out.length);
  test(rms(0)>.02&&rms(1)>rms(0),'stereo rendering');
  g.setLocalHorn(null);
  g.vehicleHorns([a,b],[0,0,0],a.id);
  test(first.stopped&&g.hornNodes.size===1,'local echo suppressed');
  g.vehicleHorns([a,b],[0,0,0],a.id,false);
  test(g.hornNodes.size===2&&!g.hornNodes.get(a.id).spatial,'passenger horn');
  g.vehicleHorns([{...a,hp:0},{...b,position:[0,0,94]}],[0,0,0],null);
  test(!g.hornNodes.size&&remote.stopped,'destroyed or far');
  g.setLocalHorn(b);test(buffer===g.hornNodes.get(b.id).sources[0].buffer,'cached by type');
  g.stopTraffic(false);test(!g.hornNodes.size&&!g.sirenNodes.size,'no leftovers');
  g.setLocalHorn(a);g.vehicleHorns([],[0,0,0],a.id);test(g.hornNodes.size===1,'driver with no snapshot');
  g.vehicleHorns([],[0,0,0],null);test(g.hornNodes.size===0,'exit');
  g.setLocalHorn(b);g.configure(false,0);g.setLocalHorn(a);test(g.hornNodes.size===0,'muted');
  const profiles=[{fireEngine:true},{kind:'sedan'},{assetModel:'muscle-coupe'},{assetModel:'mid-engine-supercar'},{kind:'suv'},{kind:'taxi'},{kind:'excavator'},{police:true},a,b];
  const waves=profiles.map(r=>hornLoopWave(16000,r));
  test(new Set(waves.map(w=>w[2])).size===profiles.length,'all timbres distinct');
  for(const w of waves)test(w.length===4000&&w.every(x=>Number.isFinite(x)&&Math.abs(x)<.90),'wave bounds');
  return {left:rms(0),right:rms(1),profiles:waves.length};
 });
 console.log('Offline Chromium: paired vehicles, stale independent sirens, driver echo filtering, passenger, distance, mute and cleanup',horns);
 const live=await page.evaluate(async()=>{
  const {GameAudio}=await import('/audio.js');const g=new GameAudio();
  const a={id:'fire-engine-2',fireEngine:true,horn:true,position:[4,0,0],siren:true,waterTarget:[0,0,8]};
  g.configure(true,0.5);g.recordingReady=Promise.resolve([]);await g.unlock();g.traffic([a],[0,0,0],null,0);
  const active=g.hornNodes.size===1&&g.sirenNodes.size===1&&g.pumpNodes.size===1&&!g.trafficNodes?.size;
  const source=g.hornNodes.get(a.id).sources[0];
  const closed=new Promise(resolve=>source.addEventListener('ended',()=>resolve(true)));
  g.traffic([{...a,horn:false,waterTarget:null}],[0,0,0],null,0);
  const stopped=await Promise.race([closed,new Promise(r=>setTimeout(()=>r(false),1000))]);
  const independent=!g.hornNodes.size&&g.sirenNodes.size===1&&!g.pumpNodes.size;
  g.stopAll();await g.ctx.close();return {active,stopped,independent};
 });
 assert.ok(live.active&&live.stopped&&live.independent);
 console.log('Realtime Chromium, no engine samples',live);
 // Run the production map and destination handlers in the mobile layout.
 await page.addScriptTag({content:`
 (()=>{
  const player={x:-10,z:85,yaw:0},freeView={traffic:{cars:new Map()},peers:new Map()};
  const FREE_LAYOUT={half:150},freePhasePeak=noop,started=true,studioOpen=false,posture=null,scopeZoom=false,accountProfile=null;
  const clearControls=noop,ridingTaxi=()=>true,freeBounds=({bounds:[base,s]})=>({p:base.map((v,i)=>v+s[i]/2),s});
  const site={origin:[-20,0,85],entrance:[-15,.06,85],bounds:[[-30,0,75],[26.2,5,20]],building:[[-25,0,76],[10,3.95,18]],apron:[[-25,0,75],[21.2,.06,20]]};
  const HARBOR_HOTEL={x:1,doorZ:254,doorWidth:2};
  const freeState={vehicle:'car-11',vehicles:[{id:'car-11',position:[-10,0,85]},{id:'police-station-1',police:true,position:[-9,0,80]}],
   blocks:[],villageRoads:[],terrain:{lakes:[],paths:[],policeStation:site,fireStation:{...site,origin:[-20,0,132],bounds:[[-30,0,122],[26.2,5,20]],entrance:[-15,.06,126]}}};
  let active=true;
  const applyFreeSnapshot=noop;
  ${section('function minimapProject(','function minimapRoomShapes(')}
  ${section('let lastMinimap=','// Display pacing')}
  updateMinimap(1000);openTaxiMap();
 })();
 `});
 assert.equal(await page.locator('#minimap-location').textContent(),'Polizeiwache',errors.join(' '));
 assert.ok(await page.locator('#taxi-map-go').isDisabled());
 await page.locator('#taxi-map-police').tap({timeout:3000});
 assert.ok(await page.locator('#taxi-map-go').isEnabled());
 assert.equal(await page.evaluate(()=>requests.length),10);
 await page.locator('#taxi-map-fire').tap({timeout:3000});
 assert.match(await page.locator('#taxi-map-status').textContent(),/Feuerwache/);
 await page.locator('#taxi-map-go').tap({timeout:3000});
 await page.locator('#taxi-map').waitFor({state:'hidden',timeout:3000});
 assert.deepEqual(await page.evaluate(()=>requests.at(-1).destination),[-15,126]);
 console.log('Station marker, mobile taxi shortcut and confirmed destination passed');
 assert.deepEqual(errors,[]);
 console.log('Service switches, repeated key suppression, touch controls and two-channel siren playback passed',sound);
}finally{await browser.close();}
