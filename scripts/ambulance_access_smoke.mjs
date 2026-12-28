// Run from the repository root with esbuild and Playwright installed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';

const game=readFileSync('web/game.js','utf8');
function section(a,b){
 const start=game.indexOf(a),end=game.indexOf(b,start+1);
 assert.ok(start>=0&&end>start,a);
 return game.slice(start,end);
}
const handlers=game.split('\n').filter(line=>line.startsWith("window.addEventListener('keydown',e=>{if(e.code==='F3'")||line.startsWith("for(const [id,fn] of [['touchInteract'"));
assert.equal(handlers.length,2);
const source=`
 import {nearestVehicle,vehicleInReach} from './web/engine/free_traffic.js';
 import {WorldSyncDecoder} from './web/world-sync.js';
 const $=id=>document.getElementById(id),keys=new Set(),EXTRA_WEAPONS={},canPlay=()=>true;
 const player={x:2,y:0,z:0},freeState={life:1,lease:'test',revision:1,vehicles:[]},sync=new WorldSyncDecoder();
 let busy=false,lobbyTransition=false,freeHeld=null,held=null,mobile=true,touchSprint=false,equipped='',reloadId=null,freeHintUntil=0;
 const noop=()=>null,dir=noop,playerEye=noop,freeExitAt=noop,freeSecretDoorAt=noop,freeObstacles=noop,freeTarget=noop,freeOwn=noop;
 const freeGrab=noop,freeDoorTarget=noop,freeLightTarget=noop,freeWindowTarget=noop,freeRepairTarget=noop,updateFreeUI=noop;
 const toggleScope=noop,startReload=noop,changeView=noop,phone=noop,arsenal=noop,audio={play:noop},applyFreeSnapshot=noop;
 let freeLastNotice='',freeNoticeUntil=0;
 const freeFurnitureTarget=()=>freeState.item,furnitureHint=(_,item)=>item;
 const calls=[],freeMove=()=>({action:'update'}),freeRequest=async msg=>{if(msg.action!=='update')calls.push([msg.action,msg.id]);return {};};
 ${section('function rideTarget(','function freeTarget(')}
 ${section('async function interact(','function freeWalkingGround(')}
 ${section('async function freeVehicleAction(','function cabinCamera(')}
 ${section('async function freeEdit(','function applyFreeRemoteShotEvents(')}
 ${section('function vehicleHintVisible(','function changeView(')}
 ${section('function freeKey(','function clearVehicleHorn(')}
 ${section('function signalVehicle(','function toggleVehicleSignal(')}
 ${section('function updateFreeHint(',"$('free-model-select').onchange")}
 ${section('function repair(ray=',"$('mode').onclick")}
 ${handlers.join('\n')}
 window.sample=({envelope,point,item,vehicles,driving=false})=>{
  if(envelope){
   const {ambulance}=sync.apply(envelope);
   freeState.ambulance=ambulance;freeState.serviceVehicles=[ambulance];
  }
  freeState.vehicle=driving?'ambulance':null;freeState.vehicleRole=driving?'driver':null;
  freeState.vehicleHintUntil=performance.now()+4000;
  freeState.item=item;freeState.vehicles=vehicles||[];Object.assign(player,point);
  updateFreeHint();
  const button=$('touchInteract');
  return {disabled:button.disabled,text:button.textContent,label:$('interaction-actions').textContent,hidden:$('interaction-prompt').hidden};
 };
 window.take=()=>calls.splice(0);
`;
const bundle=buildSync({stdin:{contents:source,resolveDir:process.cwd()},bundle:true,platform:'browser',write:false}).outputFiles[0].text;
const browser=await chromium.launch(process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'});
try{
 const page=await browser.newPage({hasTouch:true}),errors=[];
 page.on('pageerror',err=>errors.push(String(err)));
 await page.setContent(readFileSync('web/index.html','utf8').replace(/<script\b[^>]*>.*?<\/script>/gs,''));
 await page.addScriptTag({content:bundle});
 const initial={id:'ambulance',kind:'ambulance',phase:'idle',position:[0,.085,0],yaw:0,speed:0,hp:100,collisionShape:{size:[2.3,2.8,5.5]}};
 let seq=0;
 const sample=(set,extra={})=>{
  const envelope=set==null?null:seq===0?{worldSync:1,base:0,seq:++seq,full:{ambulance:initial}}:
   {worldSync:1,base:seq,seq:++seq,delta:{objects:{ambulance:{set}}}};
  return page.evaluate(data=>sample(data),{envelope,...extra});
 };
 const take=()=>page.evaluate(()=>take());
 const enter=[['vehicle_enter','ambulance']];
 assert.equal((await sample({})).text,'Einsteigen'); // Older idle-only snapshot.
 await page.keyboard.press('e');assert.deepEqual(await take(),enter);
 const blocked=await sample({phase:'loading',canEnter:false,entryReason:'Patient wird eingeladen'});
 assert.ok(!blocked.hidden&&blocked.disabled);assert.equal(blocked.label,'Patient wird eingeladen');
 await page.keyboard.press('e');assert.deepEqual(await take(),[]);
 const taxi={id:'taxi',kind:'taxi',position:[3,0,0],taxiAvailable:true};
 assert.equal((await sample(null,{vehicles:[taxi]})).text,'Mitfahren');
 await page.keyboard.press('e');assert.deepEqual(await take(),[['vehicle_ride','taxi']]);
 const pickup=await sample({phase:'pickup',canEnter:true,entryReason:''},{item:{disabled:true,label:'Belegt'}});
 assert.ok(!pickup.disabled);assert.equal(pickup.text,'Einsteigen');
 await page.dispatchEvent('#touchInteract','pointerdown');assert.deepEqual(await take(),enter);
 assert.match((await sample({phase:'transport',target:0})).label,/Patient an Bord/);
 await page.keyboard.press('e');assert.deepEqual(await take(),enter);
 assert.ok((await sample({phase:'manual',canEnter:false,driverSlot:0,entryReason:'Besetzt'})).disabled);
 assert.match((await sample(null,{driving:true})).label,/Patient an Bord/);
 await page.keyboard.press('e');assert.deepEqual(await take(),[['vehicle_exit',undefined]]);
 const broken=await sample({phase:'idle',canEnter:false,driverSlot:null,hp:0,entryReason:'Krankenwagen zuerst reparieren'});
 assert.ok(!broken.hidden&&broken.disabled);assert.match(broken.label,/R · Krankenwagen reparieren/);
 await page.keyboard.press('r');assert.deepEqual(await take(),[['repair','ambulance']]);
 const damaged=await sample({phase:'idle',canEnter:true,driverSlot:null,hp:60,entryReason:'',yaw:Math.PI/2},{point:{x:4.24}});
 assert.ok(!damaged.disabled);await page.keyboard.press('r');assert.deepEqual(await take(),[['repair','ambulance']]);
 assert.ok((await sample(null,{point:{x:4.26}})).hidden);
 assert.ok((await sample(null,{point:{x:2,y:2.1}})).hidden);
 const pitch=.2,dist=4.2;
 assert.ok(!(await sample({bodyPhysics:true,pitch},{point:{x:dist*Math.cos(pitch),y:.085-dist*Math.sin(pitch)}})).disabled);
 assert.ok((await sample(null,{point:{x:4.26*Math.cos(pitch),y:.085-4.26*Math.sin(pitch)}})).hidden);
 assert.deepEqual(errors,[]);
 console.log('Ambulance keyboard and touch entry, availability deltas, patient, competing interactions, reach and repair passed.');
}finally{await browser.close();}
