// Exercise the actual handset, bootstrap, game module and bundled renderer.
// The fixture uses small original-format test assets, not production artwork.
// No GPU is necessary to reach the login screen; Chromium additionally builds
// the real room/physics and enters the game after a deliberately held texture.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {TacticalMatch} from '../web/engine/tactical_ops_math.js';
import {chromium,firefox} from 'playwright-core';

const web=fileURLToPath(new URL('../web/',import.meta.url));
const bundle=readFileSync(process.env.STARTUP_RENDERER_BUNDLE||'/tmp/renderer.bundle.js');
const layout=JSON.parse(readFileSync(resolve(web,'engine/hotel_layout.json')));
const base='/assets/polyhaven/';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4r6DwHwAFoAI/bCDQEQAAAABJRU5ErkJggg==','base64');
const hdr=Buffer.concat([Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 64 +X 128\n'),Buffer.alloc(64*128*4,Buffer.from([128,128,128,129]))]);
// A tetrahedron with non-zero bounds on all axes, in a valid binary glTF.
const geometry=new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1]);
const indices=new Uint16Array([0,2,1,0,1,3,1,2,3,2,0,3]);
const bin=Buffer.concat([Buffer.from(geometry.buffer),Buffer.from(indices.buffer)]);
const json=Buffer.from(JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteOffset:0,byteLength:geometry.byteLength,target:34962},{buffer:0,byteOffset:geometry.byteLength,byteLength:indices.byteLength,target:34963}],accessors:[{bufferView:0,componentType:5126,count:4,type:'VEC3',min:[0,0,0],max:[1,1,1]},{bufferView:1,componentType:5123,count:12,type:'SCALAR',min:[0],max:[3]}]}));
const padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(padded);
const glb=Buffer.alloc(28+padded.length+bin.length);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(padded.length,12);glb.writeUInt32LE(0x4e4f534a,16);padded.copy(glb,20);glb.writeUInt32LE(bin.length,20+padded.length);glb.writeUInt32LE(0x004e4942,24+padded.length);bin.copy(glb,28+padded.length);
const models=['surface_radiator','tv_stand'].map(id=>({file:layout[id].asset+'-png.glb',provider:'Tevy',license:'CC0-1.0',bytes:glb.length,sha256:createHash('sha256').update(glb).digest('hex')}));
const textures=Object.fromEntries(['wooden_floor_01','white_plaster_02','oak_veneer_01','rough_linen'].map(id=>[id,Object.fromEntries(['color','normal','roughness','ao'].map(map=>[map,base+'fixture/'+id+'/'+map+'.png']))]));
const manifest={profiles:{'1k':{textures},'2k':{textures}},lighting:{lebombo:base+'fixture/light.hdr'}};
const profile={nickname:'ColdStartTester',slot:0,avatar:{}};
const tacticalFixture=process.env.TACTICAL_TRANSITION==='1';
const tacticalModel=tacticalFixture?readFileSync(resolve(web,'../bundled-npcs/npc-26.glb')):null;
const tacticalWorker=tacticalFixture?readFileSync(process.env.TACTICAL_GAIT_WORKER):null;
let hotelLease=null,hotelRequests=[],arenaRequests=[],fixtureMatch=null;
const state={objects:Object.fromEntries(Object.entries(layout).filter(([,o])=>typeof o.max==='number').map(([id,o])=>[id,o.max])),marks:[],walls:{},decor:{},placements:{},rotations:{},lights_on:true,curtains_closed:false,unlocked:false};
let assetRequests=0,heldTexture=null,releaseTexture=false,loginRequests=0,failTexture=false;
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://fixture'),path=url.pathname;
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
 const send=(status,type,body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);};
 const json=(status,data)=>send(status,'application/json',JSON.stringify(data));
 if(path==='/api/health')return json(200,{ok:true,graphics_assets:true,accounts:true,personal_world:true,hotel_lobby:tacticalFixture,free_world:false});
 if(path==='/api/account'){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const data=JSON.parse(Buffer.concat(chunks).toString()||'{}');
  if(data.action==='login'){loginRequests++;res.setHeader('Set-Cookie','session=fixture; Path=/; HttpOnly; SameSite=Strict');return json(200,profile);}
  if(data.action==='logout'){res.setHeader('Set-Cookie','session=; Path=/; Max-Age=0');return json(200,{});}
  return req.headers.cookie?.includes('session=fixture')?json(200,profile):json(401,{code:'session_required',error:'Persoenliche Sitzung fehlt'});
 }
 if(path==='/api/game')return json(200,state);
 if(tacticalFixture&&path==='/api/lobby'){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const data=JSON.parse(Buffer.concat(chunks).toString());hotelRequests.push(data);
  if(data.action==='enter'){hotelLease='fixture-lease-123';return json(200,{slot:0,lease:hotelLease,position:[0,0,64],yaw:Math.PI,online:1,capacity:24,rooms:[],peers:[]});}
  if(data.lease!==hotelLease)return json(409,{error:'Lease ended'});
  if(data.action==='leave'){hotelLease=null;return json(200,{left:true});}
  return json(200,{online:1,capacity:24,rooms:[],peers:[]});
 }
 if(tacticalFixture&&path==='/api/tactical-ops'){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const data=JSON.parse(Buffer.concat(chunks).toString());arenaRequests.push(data);
  if(data.action==='join'){if(data.lease!==hotelLease)return json(409,{error:'Lease ended'});hotelLease=null;fixtureMatch=new TacticalMatch(data.team);}
  if(data.action==='leave'){fixtureMatch=null;return json(200,{left:true});}
  if(!fixtureMatch)return json(409,{error:'Arena lease ended'});
  const m=fixtureMatch;
  return json(200,{match:'fixture-match',lease:'fixture-arena-lease',player:m.player.id,team:m.team,round:m.round,phase:m.phase,remaining:m.remaining,time:m.time,winner:m.winner,score:m.score,control:m.control,actors:m.actors.map(({id,team,x,y,z,yaw,vy,hp,crouch,weapon,ammo,reload,moving,player,hitTime})=>({id,team,x,y,z,yaw,vy,hp,crouch,weapon,ammo,reload,moving,player,hitTime:hitTime??null,human:player})),humans:1,ack:data.seq??-1,eventSeq:0,events:[]});
 }
 if(tacticalFixture&&path==='/assets/avatars/data/arena-fixture.glb')return send(200,'model/gltf-binary',tacticalModel);
 if(tacticalFixture&&path==='/engine/npc-gait-worker.bundle.js')return send(200,'text/javascript',tacticalWorker);
 if(tacticalFixture&&path==='/game.js')return send(200,'text/javascript',readFileSync(resolve(web,'game.js'),'utf8')+
  `\nwindow.__arenaTest={enterLobby,interact,leaveTactical,status:()=>({inHall:!!lobbyState,inArena:!!tacticalArena,loading:tacticalLoading,notice:document.getElementById('notice').textContent,phase:document.getElementById('world-loading-phase').textContent,detail:document.getElementById('world-loading-detail').textContent,loaded:tacticalArena?.readyCount,pos:[player.x,player.z],team:tacticalArena?.match.team}),fixtureWeapons:()=>{renderer.setLoop(null);renderer.propPaths.pistol=renderer.propPaths.m16="test";}};`);
 if(path.startsWith('/api/'))return json(404,{error:'Unneeded test API'});
 if(path==='/engine/renderer.bundle.js')return send(200,'text/javascript',bundle);
 if(path==='/assets/polyhaven/manifest.json'){assetRequests++;return json(200,manifest);}
 if(path===base+'world-models/manifest.json')return json(200,{format:'world-models-v1',files:models});
 if(models.some(m=>path===base+'world-models/'+m.file))return send(200,'model/gltf-binary',glb);
 if(path===base+'fixture/light.hdr')return send(200,'application/octet-stream',hdr);
 if(path.startsWith(base+'fixture/')&&path.endsWith('.png')){
  assetRequests++;
  if(failTexture&&path.includes('wooden_floor_01/color.png'))return send(404,'text/plain','Missing test texture');
  if(!releaseTexture&&path.includes('wooden_floor_01/color.png')){
   heldTexture=res;res.writeHead(200,{'Content-Type':'image/png','Content-Length':png.length,'Cache-Control':'no-store'});res.write(png.subarray(0,12));return;
  }
  return send(200,'image/png',png);
 }
 const file=resolve(web,'.'+(path==='/'?'/index.html':path));
 const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.webp':'image/webp','.webmanifest':'application/manifest+json'};
 if(file.startsWith(web)&&existsSync(file)){try{return send(200,types[extname(file)]||'application/octet-stream',readFileSync(file));}catch{}}
 return send(404,'text/plain','Not needed in this fixture');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const kind=process.env.STARTUP_BROWSER||'chromium',type=kind==='firefox'?firefox:chromium;
let browser;
let page;
try{
 browser=await type.launch({headless:true,...(process.env.CHROMIUM_PATH&&kind==='chromium'?{executablePath:process.env.CHROMIUM_PATH}:{}),...(kind==='chromium'?{args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']}: {})});
 const context=await browser.newContext({viewport:{width:1000,height:800}});
 page=await context.newPage();const errors=[];
 page.on('pageerror',e=>{errors.push(String(e));console.error('Page error:',e.message);});
 if(process.env.STARTUP_DEBUG)page.on('console',m=>{if(m.type()!=='warning'||m.text().includes('Startfehler'))console.log('Browser:',m.type(),m.text().slice(0,200));});
 await page.addInitScript(()=>sessionStorage.setItem('sl_quality','1k'));
 const origin='http://127.0.0.1:'+server.address().port;
 await page.goto(origin,{waitUntil:'domcontentloaded'});
 await page.locator('#account-submit').waitFor({state:'visible',timeout:20000});
 await page.waitForFunction(()=>!document.getElementById('account-submit').disabled);
 assert.equal(assetRequests,0,'Cold login must not fetch hotel assets');
 assert.equal(await page.locator('#phone-boot').isVisible(),false);
 // Resume with an existing valid cookie, also without a WebGL context.
 await context.addCookies([{name:'session',value:'fixture',url:origin}]);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#account-continue').waitFor({state:'visible',timeout:20000});
 assert.equal(assetRequests,0,'Session resume must not fetch hotel assets');
 await page.locator('#account-switch').click();
 await page.locator('#account-submit').waitFor({state:'visible'});
 assert.equal(assetRequests,0);
 if(kind==='chromium'){
  await page.locator('#account-email').fill('test@example.invalid');
  await page.locator('#account-password').fill('Valid-test-password');
  // Simulate the visible tab whose rAF scheduling is suspended (the timer
  // fallback must still start WebGL). Keep continuous rendering suppressed
  // because this tests initialization, not software-GPU frame rates.
  await page.evaluate(()=>{window.__fixtureRaf=window.requestAnimationFrame;window.requestAnimationFrame=()=>0;});
  await page.locator('#account-submit').click();
  console.log('Login submitted; awaiting held texture');
  await page.waitForFunction(()=>document.getElementById('phone-boot-status').textContent.includes('wooden_floor_01 / color'),null,{timeout:30000,polling:100});
  assert.equal(loginRequests,1);
  assert.equal(await page.locator('#phone-boot-status').isVisible(),true);
  assert.equal(await page.locator('#phone-boot').isVisible(),true);
  assert.ok(heldTexture,'The real texture request should be waiting');
  releaseTexture=true;heldTexture.end(png.subarray(12));heldTexture=null;
  await page.locator('#character-save').waitFor({state:'visible',timeout:90000});
  assert.equal(await page.locator('#phone-boot').isVisible(),false);
  assert.ok(assetRequests>=17,'Original-format texture pipeline ran');
  console.log('Room and physics initialized; entering game');
  // The headless software GPU is not a gameplay benchmark. Keep the
  // test's deliberately suspended presentation until entry is complete.
  await page.locator('#character-save').evaluate(button=>button.click());
  await page.waitForFunction(()=>document.body.classList.contains('playing'),null,{timeout:30000,polling:100});
  assert.equal(await page.locator('#phone').isVisible(),false);
  if(tacticalFixture){
   await page.evaluate(async()=>{window.requestAnimationFrame=window.__fixtureRaf;window.__arenaTest.fixtureWeapons();await window.__arenaTest.enterLobby();});
   assert.equal(await page.evaluate(()=>window.__arenaTest.status().inHall),true);console.log('Hotel lease entered');
   await page.evaluate(()=>window.__arenaTest.interact({origin:[0,1.65,64],direction:[0,0,1]}));
   await page.locator('#tactical-select').waitFor({state:'visible'});
   await page.locator('#tactical-cancel').click();assert.equal(await page.evaluate(()=>window.__arenaTest.status().inHall),true);
   await page.evaluate(()=>window.__arenaTest.interact({origin:[0,1.65,64],direction:[0,0,1]}));
   await page.locator('#tactical-blue').click();console.log('Blue selected; preparing arena');
   await page.waitForFunction(()=>{const s=window.__arenaTest.status();return s.inArena||!s.loading;},null,{timeout:120000,polling:150});
   const entry=await page.evaluate(()=>window.__arenaTest.status());console.log('Arena active',JSON.stringify(entry));assert.ok(entry.inArena,JSON.stringify(entry));assert.equal(entry.team,'blue');assert.equal(entry.loaded,9);assert.equal(entry.inHall,false);assert.equal(hotelLease,null);
   const requestCount=hotelRequests.length;await page.waitForTimeout(1000);assert.equal(hotelRequests.length,requestCount,'arena does not publish coordinates into the hotel');
   await page.locator('#tactical-return').click();await page.waitForFunction(()=>window.__arenaTest.status().inHall,null,{timeout:30000,polling:150});
   assert.equal(await page.evaluate(()=>window.__arenaTest.status().inArena),false);assert.equal(hotelLease,'fixture-lease-123');
   assert.ok(arenaRequests.some(r=>r.action==='join'));assert.ok(arenaRequests.some(r=>r.action==='update'));assert.ok(arenaRequests.some(r=>r.action==='leave'));console.log('Real hotel entry, portal, cancellation, team selection, original avatar loading, isolated lease and return passed');
   assert.deepEqual(errors,[]);
  }else{
  // Open the actual settings UI; the fixture has no cacheable originals.
  // Cache configuration still works through the real service worker.
  await page.locator('#phone-app-settings').evaluate(button=>button.click());
  await page.locator('#asset-cache-size').waitFor({state:'visible'});
  await page.waitForFunction(()=>!document.getElementById('asset-cache-size').disabled,null,{timeout:20000,polling:100});
  await page.locator('#asset-cache-size').selectOption('1');
  await page.waitForFunction(()=>!document.getElementById('asset-cache-size').disabled&&document.getElementById('asset-cache-size').value==='1',null,{timeout:20000,polling:100});
  assert.match(await page.locator('#asset-cache-status').textContent(),/Dateien/);
  // A genuinely missing mandatory asset is not silently treated as success.
  // The account remains signed in, and the error identifies the exact map.
  failTexture=true;
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#account-continue').waitFor({state:'visible',timeout:20000});
  await page.locator('#account-continue').click();
  await page.locator('#world-loading-error').waitFor({state:'visible',timeout:30000});
  assert.match(await page.locator('#world-loading-error').textContent(),/wooden_floor_01.*color.*HTTP 404/);
  assert.equal(await page.locator('#phone-boot').isVisible(),false);
  await page.locator('#world-loading-cancel').click();
  assert.equal(await page.locator('#account-continue').isVisible(),true);
  }
 }
 assert.deepEqual(errors,[]);
 console.log(kind+': real handset login and resume independent of graphics'+(kind==='chromium'?', suspended rAF recovery, visible texture status, real WebGL room and Rapier entry, '+(tacticalFixture?'Tactical Ops transition passed':'explicit missing-texture recovery passed'):' passed'));
}catch(e){if(page)console.error('Browser startup state:',await page.evaluate(()=>({status:document.getElementById('phone-boot-status')?.textContent,error:document.getElementById('error')?.textContent,login:document.getElementById('loginerror')?.textContent,notice:document.getElementById('notice')?.textContent,phase:document.getElementById('world-loading-phase')?.textContent,detail:document.getElementById('world-loading-detail')?.textContent,arena:window.__arenaTest?.status(),character:document.getElementById('character-error')?.textContent})).catch(()=>null));throw e;}finally{heldTexture?.destroy();await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
