// Real browser, real account cookie, real local assets and actual WebGL.
// Use the normal login and movement controls, not a debug teleport.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const origin=new URL(process.argv[2]||'http://127.0.0.1:8765').origin;
const output='test-results/hotel-window';
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
// Native touch events avoid the asynchronous desktop pointer-lock race in
// headless Chromium. This still exercises the same public look controls,
// actual game camera, and real WebGL2 renderer.
const page=await browser.newPage({viewport:{width:960,height:640},deviceScaleFactor:1,hasTouch:true,isMobile:true});
const input=await page.context().newCDPSession(page);
page.setDefaultTimeout(180000);
const errors=[],security=[],external=[],clocks=[],previews=[];
let previewHeld=false,previewReleased=false,clockWhileHeld=0,releasePreview;
let captureAttempted=false,verifiedFrame=null,verifiedSound=null;
const deadline=async(label,ms,operation)=>{
 let timer;
 try{
  return await Promise.race([operation(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' exceeded '+ms+' ms')),ms);})]);
 }finally{clearTimeout(timer);}
};
// Capture the actual presented browser surface, not a canvas readback or
// fabricated image. SwiftShader can otherwise keep the compositor busy
// rendering millions of vertices while Playwright waits for a screenshot.
async function captureFrame(filename,requireLive=false){
 const held=await deadline('Freeze completed browser frame',45000,()=>page.evaluate(async()=>{
  if(typeof window.__slCiHoldFrame!=='function')return null;
  await window.__slCiHoldFrame();
  return {...document.getElementById('world')?.dataset};
 }));
 if(requireLive){
  assert.ok(held,'Screenshot must come from the verified live page');
  assert.equal(held.windowStatus,'live');
  assert.ok(Number(held.windowFrames)>=Number(verifiedFrame.windowFrames),'Screenshot cannot precede verified rendering');
 }
 const {data:encoded}=await deadline('Chromium compositor PNG capture',120000,()=>input.send('Page.captureScreenshot',{
  format:'png',fromSurface:true,captureBeyondViewport:false,optimizeForSpeed:true
 }));
 const bytes=Buffer.from(encoded,'base64');
 assert.ok(bytes.length>24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Missing valid Chromium PNG');
 const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
 assert.ok(width>0&&height>0,'Invalid Chromium screenshot dimensions');
 if(requireLive)assert.ok(width>=640&&height>=400&&bytes.length>1000,'Incomplete live screenshot');
 await fs.writeFile(output+'/'+filename,bytes);
 console.log('Chromium compositor screenshot verified:',filename,width+'x'+height,bytes.length,'bytes');
 return {file:filename,width,height,bytes:bytes.length,held};
}
const gate=new Promise(resolve=>{releasePreview=resolve;});
const data=()=>page.locator('#world').evaluate(el=>({...el.dataset}));
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const angles=dir=>[Math.atan2(-dir[0],-dir[2]),Math.atan2(-dir[1],Math.hypot(dir[0],dir[2]))];
async function aimAtActualWindow(){
 // Read renderer diagnostics only; never inject player state or skip culling.
 for(let attempt=0;attempt<10;attempt++){
  const d=await data(),eye=JSON.parse(d.windowViewEye||'[]'),forward=JSON.parse(d.windowViewDirection||'[]'),aperture=JSON.parse(d.windowApertureCenter||'[]');
  assert.ok([eye,forward,aperture].every(v=>v.length===3&&v.every(Number.isFinite)),'Missing actual room camera/aperture diagnostics');
  const [yaw,pitch]=angles(forward),[targetYaw,targetPitch]=angles(aperture.map((v,i)=>v-eye[i]));
  const yawError=wrap(yaw-targetYaw),pitchError=targetPitch-pitch;
  if(Math.hypot(yawError,pitchError)<.045){
   assert.equal(d.windowRoomSide,'true','Room camera is outside the aperture');
   assert.equal(d.windowInFrustum,'true','Aimed camera does not see aperture: '+JSON.stringify(d));
   console.log('Actual room camera aligned with window:',JSON.stringify({eye,forward,aperture,attempt}));
   return;
  }
  const sensitivity=.005;
  const dx=clamp(Math.round(yawError/sensitivity),-160,160),dy=clamp(Math.round(pitchError/sensitivity),-100,100);
  const start=await page.evaluate(({dx,dy})=>{
   const canvas=document.getElementById('world'),b=canvas.getBoundingClientRect();
   for(const yf of [.3,.4,.5,.2,.6])for(const xf of [.4,.3,.5,.2,.6,.7]){
    const x=Math.round(b.left+b.width*xf),y=Math.round(b.top+b.height*yf);
    if(x+dx>b.left+5&&x+dx<b.right-5&&y+dy>b.top+5&&y+dy<b.bottom-5&&document.elementFromPoint(x,y)===canvas)return {x,y};
   }
   return null;
  },{dx,dy});
  assert.ok(start,'No exposed canvas location for normal touch look');
  await input.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:0}]});
  try{
   for(let i=1;i<=4;i++)await input.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:Math.round(start.x+dx*i/4),y:Math.round(start.y+dy*i/4),id:0}]});
  }finally{await input.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
  // Chromium may coalesce touch moves or publish a newer camera sample
  // than the one used to compute this gesture. Wait for actual movement
  // or the actual target, then remeasure and correct in the outer loop.
  // Never require an intermediate predicted angle that may be skipped.
  await page.waitForFunction(({forward,eye,aperture})=>{
   const v=JSON.parse(document.getElementById('world').dataset.windowViewDirection||'[]');
   if(v.length!==3||!v.every(Number.isFinite))return false;
   const target=aperture.map((n,i)=>n-eye[i]),len=Math.hypot(...target);
   const aligned=len>0&&Math.hypot(...v.map((n,i)=>n-target[i]/len))<.04;
   const moved=Math.hypot(...v.map((n,i)=>n-forward[i]))>.008;
   return aligned||moved;
  },{forward,eye,aperture},{timeout:45000});
 }
 throw Error('Normal controls could not align the real camera: '+JSON.stringify(await data()));
}
const until=async(test,ms,label)=>{
 const stop=Date.now()+ms;
 while(Date.now()<stop){if(test())return;await new Promise(r=>setTimeout(r,120));}
 throw Error(label);
};
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{
 const s=m.text();
 if(/content.security.policy|refused to execute|unsafe.eval|WebGLProgram: Shader Error|GL_INVALID_FRAMEBUFFER_OPERATION|GL_INVALID_OPERATION|WebGL context lost/i.test(s))security.push(s);
 if(/Hotel Weltzeit|Hotel Free World snapshot|Free World window rendering/i.test(s))console.log(s);
});
page.on('request',req=>{
 const u=new URL(req.url());
 if(['http:','https:'].includes(u.protocol)&&u.origin!==origin)external.push(req.url());
});
page.on('response',async r=>{
 try{
  if(r.ok()&&r.url()===origin+'/api/hotel/world'){
   const body=r.request().postDataJSON(),j=await r.json();
   if(body.preview!==false||Object.hasOwn(j,'view'))errors.push('Clock request contained a world preview');
   clocks.push(j.dayPhase);if(previewHeld&&!previewReleased)clockWhileHeld++;
  }
  if(r.ok()&&r.url()===origin+'/api/hotel/preview'){
   const j=await r.json();previews.push({revision:j.revision,hasTerrain:!!j.terrain,hasScenery:Array.isArray(j.scenery),lease:Object.hasOwn(j,'lease')});
  }
 }catch(e){errors.push('Response diagnostic: '+e.message);}
});
await page.route('**/api/hotel/preview',async route=>{
 if(!previewHeld){previewHeld=true;await gate;}
 await route.continue().catch(()=>{});
});
try{
 const health=await page.request.get(origin+'/api/health');
 const h=await health.json();assert.ok(h.ok&&h.accounts&&h.free_world&&h.graphics_assets&&!h.requires_game_token);
 const anonymous=await page.request.post(origin+'/api/hotel/preview',{data:{revision:-1}});
 assert.equal(anonymous.status(),401);
 await page.addInitScript(()=>{
  sessionStorage.setItem('sl_quality','1k');
  // Test-page-only capture control. All real game rAF callbacks run
  // normally through login, rendering, movement and audio assertions.
  // Stop issuing new scene renders ONLY for the final evidence capture.
  const nativeRAF=window.requestAnimationFrame.bind(window);
  let hold=false;
  window.requestAnimationFrame=callback=>nativeRAF(time=>{if(!hold)callback(time);});
  Object.defineProperty(window,'__slCiHoldFrame',{value:async()=>{
   hold=true;
   // Two native presentation opportunities after the last scene render.
   // Keep the original WebGL context, camera, canvas and visible page.
   await new Promise(resolve=>nativeRAF(()=>nativeRAF(resolve)));
  }});
 });
 await page.goto(origin,{waitUntil:'domcontentloaded'});
 await page.locator('#auth-register').click();
 await page.locator('#account-nickname').fill('WindowTester');
 await page.locator('#account-email').fill('window@example.invalid');
 await page.locator('#account-password').fill('Window-test-12345');
 await page.locator('#account-submit').click();
 await page.locator('#character-save').waitFor({state:'visible'});
 await page.locator('#character-save').click();
 await page.waitForFunction(()=>document.body.classList.contains('playing'));
 const profile=await page.request.post(origin+'/api/account',{data:{action:'profile'}});
 assert.ok(profile.ok());assert.equal((await profile.json()).nickname,'WindowTester');
 // Hold only the heavier preview request. A later real server clock response
 // must still arrive while the browser is waiting for the preview.
 await until(()=>previewHeld&&clockWhileHeld>0,12000,'Clock blocked by delayed window preview');
 await page.waitForFunction(()=>document.getElementById('world').dataset.clockStatus==='ready');
 const before=await data();
 assert.equal(before.clockStatus,'ready');assert.equal(Number(before.windowFrames),0);
 assert.equal(before.windowBackground,'neutral-sky');
 previewReleased=true;releasePreview();
 if(!await page.locator('body').evaluate(el=>el.classList.contains('mobile')))await page.locator('#mode').click();
 await page.waitForFunction(()=>document.body.classList.contains('mobile')&&!document.pointerLockElement);
 await page.waitForFunction(()=>{
  const d=document.getElementById('world').dataset;
  return d.windowPreviewStatus==='ready'&&JSON.parse(d.windowViewEye||'[]').length===3&&JSON.parse(d.windowViewDirection||'[]').length===3&&JSON.parse(d.windowApertureCenter||'[]').length===3;
 },null,{timeout:180000});
 await aimAtActualWindow();
 await page.waitForFunction(()=>{
  const d=document.getElementById('world').dataset;
  return d.windowStatus==='live'&&Number(d.windowFrames)>=2&&Number(d.windowDrawCalls)>0&&Number(d.windowTriangles)>0;
 },null,{timeout:180000});
 // A transient timeout is not a permanent success or failure: require a
 // fresh successful server sample after the real renderer becomes live.
 const freshClock=()=>page.waitForFunction(()=>{const d=document.getElementById('world').dataset;return d.clockStatus==='ready'&&d.clockAgeMs!==''&&Number(d.clockAgeMs)<10000;},null,{timeout:45000});
 await freshClock();
 let d=await data();
 const validate=d=>{
  assert.equal(d.clockStatus,'ready');assert.equal(d.windowPreviewStatus,'ready');
  assert.equal(d.windowInFrustum,'true');assert.equal(d.windowRoomSide,'true');
  assert.equal(d.windowBackground,'neutral-sky');
  assert.ok(Number(d.windowBuildings)>=4&&Number(d.windowRevision)>=0);
  assert.ok(Number(d.windowTriangles)>0&&Number(d.windowDrawCalls)>0);
  assert.ok(Number(d.windowSampleOpaque)>0&&Number(d.windowSampleColors)>=2,'WebGL target lacks actual colour variation');
  assert.ok(d.worldPhase!==''&&d.windowPhase!=='');
  const delta=Math.abs(((Number(d.windowPhase)-Number(d.worldPhase)+1.5)%1)-.5);
  assert.ok(delta<.012,'shared room and window time mismatch: '+JSON.stringify(d));
 };
 validate(d);
 assert.ok(previews.some(p=>p.hasTerrain&&p.hasScenery&&!p.lease));
 const first=JSON.parse(d.windowEye),frames=Number(d.windowFrames);
 assert.equal(first.length,3);assert.ok(first.every(Number.isFinite));
 // Real movement must produce a frame from the changed eye.
 await page.keyboard.down('w');
 try{
  await page.waitForFunction(({first,frames})=>{
   const d=document.getElementById('world').dataset,eye=JSON.parse(d.windowEye||'[]');
   return d.windowStatus==='live'&&Number(d.windowFrames)>frames&&eye.length===3&&Math.hypot(...eye.map((v,i)=>v-first[i]))>.16;
  },{first,frames},{timeout:45000});
 }finally{await page.keyboard.up('w');}
 await freshClock();d=await data();validate(d);
 assert.ok(distance(first,JSON.parse(d.windowEye))>.16);
 const gpu=await page.locator('#world').evaluate(el=>{const gl=el.getContext('webgl2');return !!gl&&!gl.isContextLost();});
 assert.ok(gpu,'Real WebGL2 context required');
 // Decode the real served WAV files through Chromium and render the
 // original GameAudio voice graph to a real OfflineAudioContext.
 const sound=await page.evaluate(async()=>{
  const {GameAudio}=await import('/audio.js');
  const results=[];
  for(const inside of [true,false]){
   const game=new GameAudio();
   game.ctx=new OfflineAudioContext(1,48000,48000);
   game.master=game.ctx.createGain();game.master.gain.value=.5;game.master.connect(game.ctx.destination);
   const recordings=await game.loadEngineRecordings();
   const row={id:'ci-car',assetModel:'grand-tourer',rpm:3200,speed:14,engineLoad:.8,slip:.15};
   const bank=game.engineBank(row,inside);
   if(!bank||!recordings.length)throw Error('Browser engine bank silent: '+game.audioError);
   const voice=game.createEngineVoice(bank,false,inside);
   game.updateEngineVoice(voice,row,.8);
   const out=await game.ctx.startRendering(),samples=out.getChannelData(0).subarray(9600);
   let energy=0,peak=0;for(const sample of samples){energy+=sample*sample;peak=Math.max(peak,Math.abs(sample));}
   results.push({inside,bank:bank.name,recordings:recordings.length,rms:Math.sqrt(energy/samples.length),peak});
   game.disposeEngineVoice(voice,false);
  }
  return results;
 });
 for(const s of sound)assert.ok(s.recordings>=2&&s.rms>.002&&s.peak>.01,'Silent decoded engine: '+JSON.stringify(s));
 console.log('Actual Chromium recorded motor signal verified:',JSON.stringify(sound));
 assert.deepEqual(external,[],'All browser media must remain local');
 assert.deepEqual(errors,[],'Uncaught browser errors');assert.deepEqual(security,[],'CSP or WebGL errors');
 verifiedFrame=d;verifiedSound=sound;
 const report={d,sound,clocks:clocks.length,clockWhileHeld,previews,errors,security,external};
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({...report,screenshotStatus:'pending'},null,2));
 console.log('Authenticated Chromium live window, independent clock, real render target and movement verified:',JSON.stringify(d));
 captureAttempted=true;
 const screenshot=await captureFrame('live-window.png',true);
 validate(screenshot.held);
 assert.deepEqual(external,[],'All browser media must remain local');
 assert.deepEqual(errors,[],'Uncaught browser errors');assert.deepEqual(security,[],'CSP or WebGL errors');
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({...report,screenshotStatus:'verified',screenshot},null,2));
}catch(e){
 previewReleased=true;releasePreview();
 const diagnostic=await deadline('Failure diagnostics',15000,data).catch(()=>verifiedFrame||{});
 console.error('Browser window diagnostics:',JSON.stringify({diagnostic,clocks:clocks.length,clockWhileHeld,previews,errors,security,external}),e);
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({diagnostic,verifiedFrame,sound:verifiedSound,clocks:clocks.length,clockWhileHeld,previews,errors,security,external,screenshotStatus:captureAttempted?'failed':'not-attempted',error:String(e)},null,2));
 // A diagnostic capture must not hide the original error or issue another
 // screenshot into a compositor whose required capture already timed out.
 if(!captureAttempted)await captureFrame('failure.png').catch(()=>{});
 throw e;
}finally{previewReleased=true;releasePreview();await browser.close();}
