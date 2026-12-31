import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,basename} from 'node:path';import {spawnSync} from 'node:child_process';import {tmpdir} from 'node:os';import {createServer} from 'node:http';
const dir=await mkdtemp(join(tmpdir(),'sl-tactical-browser-'));
// Official Rocketbox build assets are not committed. The browser test uses
// the game's bundled, licensed and rigged NPC as a catalog fixture; the
// production catalog and exact avatar selection are not modified.
const model=await readFile('bundled-npcs/npc-26.glb');
const manifest=JSON.parse(await readFile('bundled-npcs/manifest.json','utf8'));
const entry=manifest.models?.[0]||manifest;
const catalog=JSON.parse(await readFile('web/engine/rocketbox_manifest.json','utf8'));
for(const i of [1,2])catalog.models[i]={...catalog.models[i],file:'arena-fixture.glb',size:model.length,customNpc:true,sha256:entry.sha256};
const catalogPlugin={name:'fixture-catalog',setup(b){b.onLoad({filter:/rocketbox_manifest\.json$/},()=>({contents:JSON.stringify(catalog),loader:'json'}));}};
await build({entryPoints:['scripts/tactical_ops_browser_entry.mjs'],bundle:true,format:'esm',platform:'browser',outfile:join(dir,'entry.js'),plugins:[catalogPlugin]});
await build({entryPoints:['web/engine/npc_gait_worker.js'],bundle:true,format:'esm',platform:'browser',outfile:join(dir,'npc-gait-worker.bundle.js')});
if(process.argv.includes('--transition')){
 try{
  await build({entryPoints:['web/engine/renderer.js'],bundle:true,format:'esm',platform:'browser',outfile:join(dir,'renderer.js'),alias:{'@dimforge/rapier3d-compat':'./node_modules/@dimforge/rapier3d-compat/rapier.es.js'},plugins:[catalogPlugin]});
  const result=spawnSync(process.execPath,['scripts/startup_recovery_game_browser.mjs'],{stdio:'inherit',env:{...process.env,TACTICAL_TRANSITION:'1',TACTICAL_GAIT_WORKER:join(dir,'npc-gait-worker.bundle.js'),STARTUP_RENDERER_BUNDLE:join(dir,'renderer.js')}});
  assert.equal(result.status,0,'Hotel transition browser smoke');
 }finally{await rm(dir,{recursive:true,force:true});}
 process.exit(0);
}
const server=createServer(async(req,res)=>{const file=basename(new URL(req.url,'http://localhost').pathname);try{
 if(!file){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset=utf-8><script type=module src=/entry.js></script>');}
 else if(file==='arena-fixture.glb'){res.setHeader('content-type','model/gltf-binary');res.end(model);}
 else if(['entry.js','npc-gait-worker.bundle.js'].includes(file)){res.setHeader('content-type','text/javascript');res.end(await readFile(join(dir,file)));}
 else {res.statusCode=404;res.end();}
 }catch{res.statusCode=500;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:800,height:450}});const errors=[];page.on('pageerror',e=>{errors.push(String(e));console.error('pageerror',e)});page.on('console',m=>{if(m.type()==='error'&&/WebGL|shader|ReferenceError/.test(m.text()))errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>typeof window.runTactical==='function');
 for(const team of ['red','blue']){const result=await page.evaluate(t=>window.runTactical(t),team);console.log(JSON.stringify(result));
 assert.equal(result.actors,10);assert.equal(result.roots,9);assert.ok(result.status&&result.released&&result.spectator&&result.finiteCamera);assert.ok(result.firstPixels>200000);assert.equal(result.webgl,0);assert.ok(result.triangles>10000);assert.ok(result.places.every(p=>p.error===0&&p.drawCalls<350&&p.triangles>1000));assert.deepEqual(errors,[]);}
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
