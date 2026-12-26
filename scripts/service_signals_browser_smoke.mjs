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
 const noop=()=>{},canPlay=()=>true,updateFreeUI=noop,ridingTaxi=()=>false,
  lobbyTransition=false,freeHeld=null,held=null,audio={unlock:noop},keys=new Set(),
  interact=noop,toggleScope=noop,startReload=noop,phone=noop,arsenal=noop,changeView=noop;
 const requests=[];
 async function freeRequest(command){
  await new Promise(resolve=>setTimeout(resolve,10));
  requests.push(command);return command;
 }
 function applyFreeSnapshot(s,reply){
  signalVehicle(s)[reply.signal]=reply.enabled;s.revision++;
 }
 ${section('function freeKey(','let freeTextureKey=')}
 ${section('function vehicleHintVisible(','function changeView(')}
 ${section('function updateFreeHint(',"$('free-model-select').onchange=")}
 ${section("window.addEventListener('keydown',e=>{if(e.code==='F3'","window.addEventListener('keyup'")}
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
 await page.keyboard.press('n');
 const [,tow]=await state();assert.ok(tow.siren&&!tow.blueLight);
 await page.evaluate(()=>{freeState.vehicleRole='passenger';updateFreeHint();});
 await page.keyboard.press('b');assert.equal((await state())[2].length,5);
 assert.equal(await touch.isVisible(),false);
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
 const sound=await page.evaluate(async()=>{
  const {GameAudio}=await import('/audio.js');
  const g=new GameAudio(),c=g.ctx=new OfflineAudioContext(2,48000,48000);
  g.master=c.createGain();g.master.connect(c.destination);
  const a={id:'ambulance',phase:'manual',siren:true,position:[0,0,0]};
  const b={id:'tow-service',phase:'manual',siren:true,position:[8,0,0]};
  const step=()=>g.serviceSirens([a,b],[0,0,0],a.id);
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
 // Run the production map and destination handlers in the mobile layout.
 await page.addScriptTag({content:`
 (()=>{
  const player={x:-10,z:85,yaw:0},freeView={traffic:{cars:new Map()},peers:new Map()};
  const FREE_LAYOUT={half:150},freePhasePeak=noop,started=true,studioOpen=false,posture=null,scopeZoom=false,accountProfile=null;
  const clearControls=noop,ridingTaxi=()=>true,freeBounds=({bounds:[base,s]})=>({p:base.map((v,i)=>v+s[i]/2),s});
  const site={origin:[-20,0,85],entrance:[-15,.06,85],bounds:[[-30,0,75],[26.2,5,20]],building:[[-25,0,76],[10,3.95,18]],apron:[[-25,0,75],[21.2,.06,20]]};
  const freeState={vehicle:'car-11',vehicles:[{id:'car-11',position:[-10,0,85]},{id:'police-station-1',police:true,position:[-9,0,80]}],
   blocks:[],villageRoads:[],terrain:{lakes:[],paths:[],policeStation:site}};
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
 assert.equal(await page.evaluate(()=>requests.length),8);
 await page.locator('#taxi-map-go').tap({timeout:3000});
 await page.locator('#taxi-map').waitFor({state:'hidden',timeout:3000});
 assert.deepEqual(await page.evaluate(()=>requests.at(-1).destination),[-15,85]);
 console.log('Station marker, mobile taxi shortcut and confirmed destination passed');
 assert.deepEqual(errors,[]);
 console.log('Service switches, repeated key suppression, touch controls and two-channel horn playback passed',sound);
}finally{await browser.close();}
