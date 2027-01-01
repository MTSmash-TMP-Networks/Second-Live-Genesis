import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {basename,resolve} from 'node:path';

const [dir,bundleDir='/tmp/sl-crowd']=process.argv.slice(2);
if(!dir)throw Error('Usage: node scripts/npc_crowd_browser_smoke.mjs staged-npc-dir [bundle-dir]');
const files=[['scripts/npc_crowd_browser_entry.mjs','crowd.js'],['web/engine/npc_gait_worker.js','npc-gait-worker.bundle.js']];
for(const [entry,name] of files)await build({entryPoints:[entry],bundle:true,format:'esm',platform:'browser',outfile:resolve(bundleDir,name),
 alias:{'@dimforge/rapier3d-compat':'./node_modules/@dimforge/rapier3d-compat/rapier.es.js'}});
const server=createServer(async(req,res)=>{
 const name=basename(new URL(req.url,'http://localhost').pathname);
 try{
  if(!name||name==='index.html'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><script type="module" src="/crowd.js"></script>');return;}
  if(name.endsWith('.js')&&files.some(f=>f[1]===name)){res.setHeader('content-type','text/javascript');res.end(await readFile(resolve(bundleDir,name)));return;}
  if(!/^(?:npc-overrides\.json|npc-\d\d-[0-9a-f]{12}\.glb)$/.test(name))throw Error('Unknown file');
  res.setHeader('content-type',name.endsWith('.json')?'application/json':'model/gltf-binary');
  res.end(await readFile(resolve(dir,name)));
 }catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage',...(process.env.CROWD_HARDWARE_GPU?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});
 const page=await browser.newPage({viewport:{width:800,height:450}}),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error'&&/WebGL|shader|ReferenceError/.test(m.text()))errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port+'/index.html');
 await page.waitForFunction(()=>window.initialized);
 const residency=await page.evaluate(()=>window.verifyHiddenWorldMatrices());
 console.log('Preloaded building residency:',JSON.stringify(residency));
 assert.equal(residency.nativeVisits,2000);assert.equal(residency.optimizedVisits,0);
 assert.equal(residency.hiddenDifferences,0);assert.equal(residency.revealedDifferences,0);assert.equal(residency.webgl,0);

 for(const count of (process.env.CROWD_COUNTS||'1,8,16').split(',').map(Number)){
  const {originals,preparation}=await page.evaluate(n=>window.prepareCrowd(n),count);
  console.log(JSON.stringify({count,preparation}));
  assert.equal(preparation.skeletons,count);
  assert.equal(preparation.clips,3);
  assert.equal(preparation.allocatedBytes*count,preparation.logicalBytes);
  assert.equal(originals.length,count);assert.ok(originals.every(o=>o.gait&&o.file.startsWith('npc-26-')));
  assert.equal(new Set(originals.map(o=>o.uuid)).size,count);
  if(process.env.CROWD_GPU_CHECK&&count===Number(process.env.CROWD_GPU_CHECK)){
   const result=await page.evaluate(()=>window.verifyNpcGpu());console.log(JSON.stringify({gpuRegression:result}));
   assert.equal(result.nativeUploads,count);assert.equal(result.cachedUploads,0);
   assert.equal(result.changedUploads,1);assert.equal(result.differences,0);assert.equal(result.movingDifferences,0);
   assert.ok(result.bytesAvoided>0);assert.equal(result.baseline.triangles,result.cached.triangles);
   const v=result.visibility;
   assert.equal(v.hidden,1);assert.equal(v.fullColor,1);assert.equal(v.culledColor,0);
   assert.ok(v.fullShadow>0);assert.equal(v.fullShadow,v.culledShadow);
   assert.equal(v.shadowDifferences,0);assert.equal(v.viewDifferences,0);assert.equal(v.restored,true);
   assert.equal(result.error,0);assert.deepEqual(errors,[]);
   const lighting=await page.evaluate(()=>window.verifyNpcLighting());console.log(JSON.stringify({lightingRegression:lighting}));
   assert.ok(lighting.materials>0);assert.equal(lighting.lights,10);assert.ok(lighting.results.every(r=>r.different===0));
   assert.equal(lighting.error,0);assert.deepEqual(errors,[]);

  }
  for(const [weather,render] of [['rain',false],['snow',false],...(!process.env.CROWD_CPU_ONLY?[['rain',true],['snow',true]]:[])]){
   const result=await page.evaluate(opts=>window.measureCrowd(opts),{weather,render,frames:Number(render?(process.env.CROWD_RENDER_FRAMES||8):(process.env.CROWD_CPU_FRAMES||90)),warm:render?4:20});
   console.log(JSON.stringify(result));
   assert.ok(result.status.every(s=>s.ready&&s.retained&&s.visible));
   assert.equal(result.webgl,0);assert.equal(result.worker.error,null);assert.equal(result.worker.poseErrors,0);
   if(render)assert.ok(result.triangles>=count*23999);
   assert.deepEqual(errors,[]);
  }
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));}
