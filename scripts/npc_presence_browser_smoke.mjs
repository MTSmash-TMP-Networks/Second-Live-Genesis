import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
const [dir,bundle,rocketbox]=process.argv.slice(2);
if(!dir||!bundle)throw Error('Usage: smoke.mjs staged-dir browser-bundle [rocketbox-dir]');
const server=createServer(async(req,res)=>{
 const name=basename(new URL(req.url,'http://localhost').pathname);
 try{
  if(name==='index.html'||name===''){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>');return;}
  if(name==='test.js'){res.setHeader('content-type','text/javascript');res.end(await readFile(bundle));return;}
  if(!/^(?:npc-overrides\.json|npc-\d\d-[0-9a-f]{12}\.glb|emma_casual\.glb)$/.test(name))throw Error('Unknown file');
  const path=name==='emma_casual.glb'&&rocketbox?resolve(rocketbox,name):resolve(dir,name);
  res.setHeader('content-type',name.endsWith('.json')?'application/json':'model/gltf-binary');
  res.end(await readFile(path));
 }catch{res.statusCode=503;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:480,height:480}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');
 await page.waitForFunction(()=>window.npcStatus&&window.npcStatus()[0].status==='ready'&&['ready','fallback'].includes(window.npcStatus()[1].status),{},{timeout:20000});
 const initial=await page.evaluate(()=>window.initial),status=await page.evaluate(()=>window.npcStatus());
 const pending=a=>a.originalOnly&&a.noSubstitute&&a.visible===0;
 assert.ok(initial.every(pending),'World NPCs must have no temporary meshes while loading');
 assert.equal(status[0].source,'licensed-custom');assert.ok(status[0].visible>0&&status.every(a=>a.originalOnly&&a.noSubstitute));
 assert.equal(status[1].status,rocketbox?'ready':'fallback');
 if(rocketbox)assert.equal(status[1].source,'Rocketbox');else assert.ok(pending(status[1]));
 const player=await page.evaluate(()=>window.startPlayer());
 assert.ok(pending(player)&&!player.npc&&player.addon===null,'Player keeps the selected identity while loading');
 await page.waitForFunction(()=>['ready','fallback'].includes(window.playerStatus().status),{},{timeout:20000});
 const settledPlayer=await page.evaluate(()=>window.playerStatus());
 assert.equal(settledPlayer.status,rocketbox?'ready':'fallback');
 if(rocketbox)assert.ok(settledPlayer.source==='Rocketbox'&&settledPlayer.visible>0);
 else assert.ok(pending(settledPlayer),'Failed player download must not display a substitute');
 const result=await page.evaluate(()=>window.npcFrame());
 assert.ok(result.moved>.05,'native walking clip did not articulate the knee');
 assert.ok(result.triangles>=23999);assert.ok(result.visible>0);assert.equal(result.other>0,!!rocketbox);
 assert.equal(result.error,0);assert.deepEqual(errors,[]);
 const retained=await page.evaluate(()=>window.npcRetention());
 assert.deepEqual(retained.changes,[[-3000,true]]);assert.ok(retained.culled&&retained.original&&retained.visible>0);assert.equal(retained.status,'ready');assert.equal(retained.error,0);
 console.log('Real WebGL avatar rendering, gait, hidden failures and retained originals',result,status);
 const transition=await page.evaluate(()=>window.npcTransition());
 for(const key of ['respawn','stillOriginal','noFallback','samePending','swapped','oldDisposed'])assert.ok(transition[key],key+': '+JSON.stringify(transition));
 assert.equal(transition.status,'ready');assert.ok(transition.visible>0);assert.equal(transition.error,0);assert.deepEqual(errors,[]);
 console.log('Decoded NPC survives respawn and atomically changes outfit without a procedural model:',transition);

 // Reproduce a dropped NPC transfer during initial world preparation.
 // The exact licensed GLB must be retryable without a page reload or
 // drawing a temporary character.
 const manifest=JSON.parse(await readFile(resolve(dir,'npc-overrides.json'),'utf8'));
 const original=manifest.models.find(m=>m.model===26);
 const other={...original,model:13,scope:'village',file:original.file.replace('npc-26-','npc-13-')};
 const flaky=await browser.newPage({viewport:{width:480,height:480}}),pattern='**/npc-26-*.glb*';
 const attempted=[];
 flaky.on('request',req=>{const file=basename(new URL(req.url()).pathname);if(file.endsWith('.glb'))attempted.push(file);});
 await flaky.route('**/npc-overrides.json',route=>route.fulfill({json:{...manifest,models:[original,other]}}));
 await flaky.route('**/'+other.file+'*',route=>route.fulfill({status:503}));
 await flaky.route(pattern,route=>route.abort('failed'));
 await flaky.goto('http://127.0.0.1:'+server.address().port+'/index.html');
 await flaky.waitForFunction(()=>window.npcStatus?.().every(a=>a.status==='fallback'),{},{timeout:20000});
 assert.ok((await flaky.evaluate(()=>window.npcStatus())).every(pending),'Failed NPC acquired a substitute');
 assert.deepEqual(new Set(attempted),new Set([original.file,other.file]),'No standard avatar request after a failed override');
 await flaky.unroute(pattern);
 // The original failed job has been removed from the queue by this point.
 await flaky.evaluate(()=>window.retryAddon());
 await flaky.waitForFunction(()=>window.npcStatus()[0].status==='ready',{},{timeout:20000});
 const recovered=(await flaky.evaluate(()=>window.npcStatus()))[0];
 assert.equal(recovered.source,'licensed-custom');assert.ok(recovered.visible>0&&recovered.noSubstitute);
 attempted.length=0;
 await flaky.route('**/npc-overrides.json',route=>route.fulfill({status:503}));
 await flaky.reload();
 await flaky.waitForFunction(()=>window.npcStatus?.().every(a=>a.status==='fallback'),{},{timeout:20000});
 assert.ok((await flaky.evaluate(()=>window.npcStatus())).every(pending));
 assert.deepEqual(attempted,[],'An unreadable NPC manifest must not select arbitrary standard models');
 await flaky.close();
 console.log('Aborted NPC transfer retried with the original model');
 // Two distinct licensed test fixtures, backed by the same real GLB bytes.
 // Holding one network response must not block a second NPC's decode/render.
 const concurrent=await browser.newPage({viewport:{width:480,height:480}});
 const bytes=await readFile(resolve(dir,original.file));
 let release;const gate=new Promise(r=>{release=r;});
 await concurrent.route('**/npc-overrides.json',route=>route.fulfill({json:{...manifest,models:[original,other]}}));
 await concurrent.route('**/'+other.file+'*',route=>route.fulfill({contentType:'model/gltf-binary',body:bytes}));
 await concurrent.route(pattern,async route=>{await gate;await route.fulfill({contentType:'model/gltf-binary',body:bytes});});
 try{
  await concurrent.goto('http://127.0.0.1:'+server.address().port+'/index.html');
  await concurrent.waitForFunction(()=>window.npcStatus?.()[1].status==='ready',{},{timeout:20000});
  const during=await concurrent.evaluate(()=>window.npcStatus());
  assert.equal(during[0].status,'loading');assert.ok(pending(during[0])&&during[1].visible>0);
  assert.equal(during[1].source,'licensed-custom');
  release();
  await concurrent.waitForFunction(()=>window.npcStatus?.()[0].status==='ready',{},{timeout:20000});
  assert.equal((await concurrent.evaluate(()=>window.npcFrame())).error,0);
 }finally{release();await concurrent.close();}
 console.log('Slow NPC network transfer no longer blocks another original NPC model.');
 // Hold the first three distinct transfers. The fourth must start before
 // any of them completes (the old three-request network pool blocks here).
 const many=await browser.newPage({viewport:{width:480,height:480}});
 const additional=[14,15].map(model=>({...original,model,scope:'village',file:original.file.replace('npc-26-',`npc-${model}-`)}));
 let unblock;const held=new Promise(r=>{unblock=r;});const requested=new Set();
 const all=[original,other,...additional];
 await many.route('**/npc-overrides.json',route=>route.fulfill({json:{...manifest,models:all}}));
 for(const entry of all)await many.route('**/'+entry.file+'*',async route=>{
  requested.add(entry.model);if(entry.model!==15)await held;
  await route.fulfill({contentType:'model/gltf-binary',body:bytes});
 });
 try{
  await many.goto('http://127.0.0.1:'+server.address().port+'/index.html');
  await many.evaluate(()=>window.npcMore());
  await many.waitForFunction(()=>window.extraNpcStatus?.()[1].status==='ready',{},{timeout:20000});
  assert.equal(requested.size,4);
  assert.equal((await many.evaluate(()=>window.npcStatus()))[0].status,'loading');
  unblock();
  await many.waitForFunction(()=>[...window.npcStatus(),...window.extraNpcStatus()].every(a=>a.status==='ready'),{},{timeout:25000});
 }finally{unblock();await many.close();}
 console.log('Four distinct original NPC downloads start concurrently; GPU preparation remains independent.');


}finally{await browser?.close();await new Promise(r=>server.close(r));}
