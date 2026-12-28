// Test the shipped HTML, CSS, case transitions and arrest heartbeat in Chromium.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';

const web=name=>readFileSync(new URL('../web/'+name,import.meta.url),'utf8'),game=web('game.js');
function section(a,b){
 const start=game.indexOf(a),end=game.indexOf(b,start+1);
 assert.ok(start>=0&&end>start,a);return game.slice(start,end);
}
const browser=await chromium.launch(process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'});
try{
 const page=await browser.newPage({hasTouch:true}),errors=[];
 page.on('pageerror',err=>errors.push(String(err)));
 await page.route('**/*',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/')return route.fulfill({contentType:'text/html',body:web('index.html').replace(/<script\b[^>]*>.*?<\/script>/gs,'')});
  if(path==='/game.css')return route.fulfill({contentType:'text/css',body:web('game.css')});
  return route.abort();
 });
 await page.goto('http://localhost/');
 await page.addScriptTag({content:`
 const $=id=>document.getElementById(id);
 document.body.className='playing free-playing';
 for(const id of ['phone','arsenal','phone-boot','updater','game-auth'])$(id).hidden=true;
 $('free-hud').hidden=false;
 const freeState={life:1,lease:'test',revision:42},player={vy:1,jumpTime:2};
 const started=true,active=true,lobbyTransition=false,studioOpen=false,renderer=null;
 const keys=new Set(['KeyW']),noop=()=>{},clearVehicleHorn=noop,updateAmmo=noop,setScopeZoom=noop;
 let touchSprint=true,touchCrouch=true,touchMove=[1,1],look={},stickId=4,triggerHeld=true;
 let equipped='pistol',reloadId='pistol',reloadLeft=4,freeHeld={},triggerPointer=5;
 const calls=[],FREE_LAYOUT={pollMilliseconds:250},applyFreeSnapshot=noop;
 const freeRequest=async data=>calls.push(data.action);
 ${section('function clearControls()','function setMode(')}
 ${section('function releaseTrigger()','function pressTrigger(')}
 ${section('function canPlay(','function fire(')}
 ${section('function syncPoliceCase(','// All three paths')}
 ${section('function freeControlPoll(','async function freeVehicleAction(')}
 ${section('function freePoll(){','async function freeEdit(')}
 ${section('function freeControlInterval(','const framePacer=')}
 window.sample=(policeCase,stamp)=>syncPoliceCase(freeState,{policeCase,positionSyncTime:stamp});
 `});
 const panel=page.locator('#police-case');
 assert.ok(await panel.isHidden());
 const speed={phase:'stop',stars:1,speed:76,limit:50,reason:'Geschwindigkeitsüberschreitung',vehicle:true};
 const stars=page.locator('#police-stars');
 async function checkStars(level){
  if(!level){assert.ok(await stars.isHidden());return;}
  assert.ok(await stars.isVisible());
  assert.equal(await stars.getAttribute('aria-label'),'Fahndungsstufe '+level+' von 5');
  const active=await stars.evaluate(el=>[...el.children].filter(i=>getComputedStyle(i).backgroundColor==='rgb(255, 203, 107)').length);
  assert.equal(active,level);
 }
 await page.evaluate(row=>sample(row,1),speed);
 await checkStars(1);
 assert.match(await panel.innerText(),/76 statt 50 km\/h/);
 async function checkLayout(){
  for(const [width,height] of [[1440,900],[1024,768],[844,390],[667,375],[390,844],[320,568]]){
   await page.setViewportSize({width,height});
   const result=await page.evaluate(()=>{
    document.body.classList.toggle('mobile',innerWidth<950);
    const panel=$('police-case'),p=panel.getBoundingClientRect();
    const overlap=id=>{
     const b=$(id).getBoundingClientRect();
     return p.left<b.right&&p.right>b.left&&p.top<b.bottom&&p.bottom>b.top;
    };
    return [p.width>95,p.left>=0,p.right<=innerWidth,p.bottom<innerHeight*.5,!overlap('free-hud'),!overlap('mode'),
            panel.scrollWidth<=panel.clientWidth];
   });
   assert.ok(result.every(Boolean),width+' x '+height+' '+result);
  }
 }
 await checkLayout();
 await page.evaluate(row=>sample({...row,phase:'checking',remaining:3.1},2),speed);
 assert.equal(await page.locator('#police-time').textContent(),'4 s');
 const wanted={phase:'wanted',stars:3,serious:true,reason:'Körperverletzung',vehicle:true};
 await page.evaluate(row=>sample(row,3),wanted);
 assert.match(await panel.innerText(),/aussteigen/);
 await checkStars(3);
 const title=page.locator('#police-title');
 await page.evaluate(row=>sample({...row,patrolCount:2},3.01),wanted);
 assert.equal(await title.textContent(),'2 Streifen verfolgen dich');
 await checkStars(3);
 await checkLayout();
 await page.evaluate(row=>sample({...row,patrolCount:2,reinforcements:1},3.011),wanted);
 assert.match(await panel.innerText(),/Verstärkung rückt aus/);
 assert.equal(await title.textContent(),'2 Streifen verfolgen dich');
 await checkLayout();
 await page.evaluate(row=>sample({...row,patrolCount:2,reinforcements:2},3.012),wanted);
 assert.match(await panel.innerText(),/2 Streifen rücken aus/);
 await checkLayout();
 await page.evaluate(row=>sample({...row,patrolCount:2},3.013),wanted);
 assert.equal(await page.locator('#police-speed').textContent(),'');
 await page.evaluate(row=>sample({...row,patrolCount:4},3.014),wanted);
 assert.equal(await title.textContent(),'4 Streifen verfolgen dich');
 assert.ok(await page.evaluate(()=>keys.has('KeyW')&&triggerHeld));
 await page.evaluate(row=>sample({...row,patrolCount:1},3.02),wanted);
 assert.equal(await title.textContent(),'Verfolgung aktiv');
 await page.evaluate(row=>sample({...row,patrolCount:2,searching:true,remaining:44.2},3.03),wanted);
 assert.equal(await title.textContent(),'2 Streifen suchen dich');
 assert.equal(await page.locator('#police-time').textContent(),'45 s');
 await checkStars(3);
 await checkLayout();
 await page.evaluate(row=>sample({...row,searching:true,remaining:44.2},3.04),wanted);
 assert.equal(await title.textContent(),'Polizei sucht dich');
 assert.equal(await page.locator('#police-time').textContent(),'45 s');
 for(const level of [4,5,4,3,2,1]){
  await page.evaluate(({row,level})=>sample({...row,stars:level,searching:true,remaining:level*15},3.1),{row:wanted,level});
  await checkStars(level);
  assert.match(await panel.innerText(),/Polizei sucht dich/);
  assert.equal(await page.locator('#police-time').textContent(),level*15+' s');
  assert.ok(await page.evaluate(()=>keys.has('KeyW')&&triggerHeld));
 }
 await page.evaluate(row=>sample({...row,stars:1},3.2),wanted);
 assert.match(await panel.innerText(),/Verfolgung aktiv/);
 assert.equal(await page.locator('#police-time').textContent(),'');
 await page.evaluate(()=>sample({phase:'released',stars:0,escaped:true},3.3));
 await checkStars(0);
 assert.match(await panel.innerText(),/Fahndung beendet/);
 await page.evaluate(row=>{sample(null,3.4);sample(null,3.6);sample(row,3.5);},wanted);
 assert.ok(await panel.isHidden(),'stale update revived pursuit');
 await page.evaluate(()=>sample({phase:'arrest',serious:true,reason:'Körperverletzung',remaining:11.2},4));
 await checkStars(0);
 assert.equal(await page.locator('#police-time').textContent(),'12 s');
 assert.ok(await page.evaluate(()=>canPlay(true)&&!canPlay()&&!triggerHeld&&!keys.size&&!equipped&&!reloadId&&!player.vy&&!touchMove.some(Boolean)&&stickId===null));
 assert.ok(await page.locator('#touch').isHidden());
 assert.deepEqual(await page.evaluate(async()=>{freePoll();await freeState.pending;return calls;}),['observe']);
 await page.evaluate(()=>sample(null,3.8));
 assert.ok(await panel.isVisible(),'discard late observations');
 for(const [stage,text] of [['pickup','abzuholen'],['escort','Streifenwagen'],['boarding','Rückbank'],['drive','Polizeitransport'],['arrival','Polizeiwache'],['intake','aus'],['booking','Zelle'],['cell','Zelle 2']]){
  await page.evaluate(stage=>sample({phase:'arrest',stage,cell:2,...(stage==='cell'?{remaining:11.2}:{})},4.5),stage);
  assert.ok((await panel.innerText()).toLowerCase().includes(text.toLowerCase()),stage);
  assert.equal(await page.locator('#police-time').textContent(),stage==='cell'?'12 s':'');
  assert.ok(await page.evaluate(()=>!canPlay()));
 }
 await page.evaluate(()=>sample({phase:'released'},5));
 assert.ok(await page.evaluate(()=>canPlay()));
 assert.match(await panel.innerText(),/Freigegeben/);
 await page.evaluate(()=>$('phone').hidden=false);
 assert.ok(await panel.isHidden());
 await page.evaluate(()=>{$('phone').hidden=true;sample(null,6);});
 assert.ok(await panel.isHidden());assert.deepEqual(errors,[]);
 console.log('Police HUD, six viewport sizes, five levels, patrol counts, search, pursuit, arrest controls, observation and release passed');
}finally{await browser.close();}
