// SECOND_LIVE_BROWSER_PATH=/path/to/chrome node scripts/aircraft_audio_smoke.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';

const browser=await chromium.launch(process.env.SECOND_LIVE_BROWSER_PATH?
 {executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'});
try{
 const page=await browser.newPage();
 await page.route('http://localhost/**',route=>route.request().url().endsWith('/audio.js')?
  route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../web/audio.js',import.meta.url))}):
  route.fulfill({contentType:'text/html',body:'<button>Flight</button>'}));
 await page.goto('http://localhost/');
 await page.click('button');
 const result=await page.evaluate(async()=>{
  const {GameAudio}=await import('/audio.js');
  const g=new GameAudio(),test=(b,label)=>{if(!b)throw Error(label);};
  g.configure(true,.72);g.recordingReady=Promise.resolve([]);
  test(await g.unlock(),'audio unlock');
  const c=g.ctx,eye=[0,1.6,0],split=c.createChannelSplitter(2);
  g.listener(eye,[0,0,-1]);
  // Capture real samples after master gain, independently of the OS mixer.
  const meters=[0,1].map(ch=>{
   const a=c.createAnalyser();a.fftSize=2048;split.connect(a,ch);return a;
  });
  g.master.connect(split);
  const buffer=new Float32Array(2048),rms=ch=>{
   meters[ch].getFloatTimeDomainData(buffer);
   return Math.sqrt(buffer.reduce((s,v)=>s+v*v,0)/buffer.length);
  };
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const pilot={position:[0,0,0],driverSlot:0,grounded:true,yaw:0,speed:0,climb:0,power:0};
  const heli={...pilot,id:'helicopter',kind:'helicopter'};
  const plane={...pilot,id:'plane',kind:'plane',power:.4};
  const step=(rows,own=null,first=false)=>g.aircraft(rows,eye,own,first);
  step([{...heli,driverSlot:null},{...plane,driverSlot:null}]);
  test(!g.aircraftNodes.size&&!g.flightBanks,'silent parked fleet');
  const start=performance.now();step([heli],heli.id,true);
  const buildMs=performance.now()-start,h=g.aircraftNodes.get(heli.id);
  test(h&&!h.spatial&&h.sources.length===2,'pilot voice without car samples');
  await wait(150);
  const startRms=rms(0);test(startRms>.001,'audible spin-up');
  heli.power=1;step([heli],heli.id,true);
  await wait(330);
  const idleRms=rms(0),idleGain=h.recordings[0].gain.gain.value;
  test(idleRms>startRms&&h.sources[0].playbackRate.value>.9,'rotor spooled to idle');
  Object.assign(heli,{grounded:false,speed:15,climb:5});
  step([heli],heli.id,false);
  await wait(210);
  const liftRms=rms(0);
  test(h.recordings[0].gain.gain.value>idleGain&&h.filter.frequency.value>3500,'lift and exterior');
  test(g.aircraftNodes.get(heli.id)===h,'camera change should not restart engine');
  const stop=voice=>Promise.all(voice.sources.map(src=>new Promise(resolve=>{
   src.addEventListener('ended',()=>resolve(true),{once:true});
   setTimeout(()=>resolve(false),1200);
  })));
  const ended=stop(h);step([{...heli,driverSlot:null}]);
  test((await ended).every(Boolean)&&!g.aircraftNodes.size,'disembark stops both layers');
  g.tyreRecording=c.createBuffer(1,500,16000);
  step([plane],plane.id,true);
  const p=g.aircraftNodes.get(plane.id);
  test(!p.tyre&&p.sources.length===2&&p.sources[0].buffer!==h.sources[0].buffer,'separate plane bank, no tyre layer');
  await wait(220);
  const propRms=rms(0),idleRate=p.sources[0].playbackRate.value;
  Object.assign(plane,{grounded:false,speed:23,climb:2,power:.975});
  step([plane],plane.id,true);
  await wait(250);
  const cruiseRms=rms(0);
  test(propRms>.001&&cruiseRms>propRms&&p.sources[0].playbackRate.value>2*idleRate,'propeller throttle');
  plane.position=[15,1,-1];plane.yaw=Math.PI/2;
  step([plane]);
  const fly=g.aircraftNodes.get(plane.id);
  test(p.stopped&&fly.spatial&&fly.sources[0].buffer===p.sources[0].buffer,'cached external bank');
  await wait(230);
  const right=rms(1),left=rms(0),approach=fly.sources[0].playbackRate.value;
  test(right>.002&&right>left*3&&approach>plane.power,'audible approach on listener right');
  plane.yaw=-Math.PI/2;step([plane]);
  await wait(240);
  const depart=fly.sources[0].playbackRate.value;
  test(depart<plane.power,'receding Doppler shift');
  plane.position=[100,1,-1];step([plane]);await wait(250);
  test(rms(1)<right*.6,'distance attenuation');
  plane.position=[160,1,-1];step([plane]);test(!g.aircraftNodes.size,'out of range');
  plane.position=[0,0,-5];
  for(let i=0;i<100;i++)step([heli,plane,heli,plane],heli.id,true);
  test(g.aircraftNodes.size===2&&g.flightBanks.size===2,'no duplicate voices');
  const both=[...g.aircraftNodes.values()];
  g.configure(false,.72);step([heli,plane]);await wait(180);
  test(!g.aircraftNodes.size&&both.every(v=>v.stopped)&&rms(0)<1e-6&&rms(1)<1e-6,'phone mute');
  g.configure(true,.4);step([plane]);g.configure(true,0);
  test(!g.aircraftNodes.size,'zero gain releases voices');
  g.configure(true,.4);step([plane]);g.stopTraffic(false);
  test(!g.aircraftNodes.size,'leave Free World');
  step([heli]);step([]);test(!g.aircraftNodes.size,'stale snapshot');
  step([plane]);g.stopAll();test(!g.aircraftNodes.size&&!g.audioError,'background shutdown');
  await c.close();
  return {buildMs,startRms,idleRms,liftRms,propRms,cruiseRms,right,left,approach,depart};
 });
 assert.ok(result.liftRms>.008);
 console.log('Chromium aircraft spin-up, rotor load, propeller, Doppler, stereo, mute and cleanup verified',result);
}finally{await browser.close();}
