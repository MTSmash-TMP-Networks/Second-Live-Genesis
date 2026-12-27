import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
const [dir,bundle]=process.argv.slice(2);
if(!dir||!bundle)throw Error('Usage: smoke.mjs staged-dir browser-bundle');
let manifestRequests=0;
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost'),name=basename(url.pathname);
 try{
  if(url.pathname==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>');return;}
  if(name==='test.js'){res.setHeader('content-type','text/javascript');res.end(await readFile(bundle));return;}
  if(name==='manifest.json'){manifestRequests++;res.statusCode=503;res.end();return;}
  if(!/^(?:pistol|rifle|m16|shotgun|deagle|mini-uzi|ak47|g36)\.glb$/.test(name))throw Error('Unknown file');
  res.setHeader('content-type','model/gltf-binary');res.end(await readFile(resolve(dir,name)));
 }catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
try{
 const names=['chromium'];
 for(const name of names){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
   const page=await browser.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/pistol.glb?*',route=>route.abort('failed'));
   // Exercise the alternate real HTML image decoder in Chromium.
   await page.addInitScript(()=>{globalThis.createImageBitmap=async()=>{throw Error('Simulated ImageBitmap decoder failure');};});
   await page.goto('http://127.0.0.1:'+server.address().port);
   await page.waitForFunction(()=>window.loadPack);
   await page.evaluate(()=>window.loadPack());
   let status=await page.evaluate(()=>window.weaponStatus());
   assert.equal(Object.keys(status.paths).length,7);assert.equal(status.states.pistol,'failed');
   await page.unroute('**/pistol.glb?*');
   assert.equal(await page.evaluate(()=>window.loadOne('pistol')),true);
   status=await page.evaluate(()=>window.weaponStatus());
   assert.equal(Object.keys(status.paths).length,8);
   assert.ok(status.events.some(([id,s])=>id==='pistol'&&s==='failed'));
   const rows=await page.evaluate(()=>window.renderAll());
   assert.equal(rows.length,9);assert.ok(rows.every(r=>r.visible&&r.holder&&r.glError===0),JSON.stringify(rows));
   assert.ok(rows.filter(r=>r.id!=='launcher').every(r=>r.textured===1&&r.preview),JSON.stringify(rows));
   assert.deepEqual(errors,[]);console.log(name,'actual GLBs, retry, decoded textures, hand/preview and WebGL',rows);
  }finally{await browser.close();}
 }
 assert.equal(manifestRequests,0);
}finally{await new Promise(r=>server.close(r));}
