// Real browser, real account cookie, real local assets and actual WebGL.
// Use the normal login and movement controls, not a debug teleport.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const origin=new URL(process.argv[2]||'http://127.0.0.1:8765').origin;
const output='test-results/hotel-window';
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:960,height:640},deviceScaleFactor:1});
page.setDefaultTimeout(180000);
const errors=[],security=[],external=[],clocks=[],previews=[];
let previewHeld=false,previewReleased=false,clockWhileHeld=0,releasePreview;
const gate=new Promise(resolve=>{releasePreview=resolve;});
const data=()=>page.locator('#world').evaluate(el=>({...el.dataset}));
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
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
 await page.addInitScript(()=>sessionStorage.setItem('sl_quality','1k'));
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
 await page.evaluate(()=>{document.exitPointerLock?.();if(!document.body.classList.contains('mobile'))document.getElementById('mode').click();});
 await page.waitForFunction(()=>!document.pointerLockElement);
 await page.mouse.move(350,300);await page.mouse.down();await page.mouse.move(493,300,{steps:8});await page.mouse.up();
 await page.waitForFunction(()=>{
  const d=document.getElementById('world').dataset;
  return d.windowStatus==='live'&&Number(d.windowFrames)>=2&&Number(d.windowDrawCalls)>0&&Number(d.windowTriangles)>0;
 },null,{timeout:180000});
 let d=await data();
 const validate=d=>{
  assert.equal(d.clockStatus,'ready');assert.equal(d.windowPreviewStatus,'ready');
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
 d=await data();validate(d);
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
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({d,sound,clocks:clocks.length,clockWhileHeld,previews,errors,security,external},null,2));
 await page.screenshot({path:output+'/live-window.png',timeout:30000});
 console.log('Authenticated Chromium live window, independent clock, real render target and movement verified:',JSON.stringify(d));
}catch(e){
 previewReleased=true;releasePreview();
 const diagnostic=await data().catch(()=>({}));
 console.error('Browser window diagnostics:',JSON.stringify({diagnostic,clocks:clocks.length,clockWhileHeld,previews,errors,security,external}),e);
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({diagnostic,clocks:clocks.length,clockWhileHeld,previews,errors,security,external,error:String(e)},null,2));
 await page.screenshot({path:output+'/failure.png',timeout:30000}).catch(()=>{});
 throw e;
}finally{previewReleased=true;releasePreview();await browser.close();}
