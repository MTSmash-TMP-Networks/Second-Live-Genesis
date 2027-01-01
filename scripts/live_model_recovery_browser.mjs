import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {chromium,firefox} from 'playwright-core';

const bundle=readFileSync(process.env.LIVE_MODEL_BUNDLE||'/tmp/live-model-loader.js');
const worker=readFileSync(new URL('../web/asset-cache-worker.js',import.meta.url));
const dir='/assets/polyhaven/world-models/',name='house-a-png.glb',next='house-b-png.glb',traffic='traffic-light-png.glb';
const tree={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Original house triangle',mesh:0}],
 meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],
 bufferViews:[{buffer:0,byteLength:36,target:34962}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}]};
const jsonOriginal=Buffer.from(JSON.stringify(tree)),json=Buffer.alloc(Math.ceil(jsonOriginal.length/4)*4,32);jsonOriginal.copy(json);
const bin=Buffer.alloc(36);[0,0,0,1,0,0,0,1,0].forEach((n,i)=>bin.writeFloatLE(n,i*4));
const common=Buffer.alloc(12);common.writeUInt32LE(0x46546c67,0);common.writeUInt32LE(2,4);common.writeUInt32LE(12+8+json.length+8+bin.length,8);
const chunk=(type,bytes)=>{const h=Buffer.alloc(8);h.writeUInt32LE(bytes.length,0);h.writeUInt32LE(type,4);return Buffer.concat([h,bytes]);};
const glb=Buffer.concat([common,chunk(0x4e4f534a,json),chunk(0x004e4942,bin)]),hash=createHash('sha256').update(glb).digest('hex');
const records=[name,next].map(file=>({file,bytes:glb.length,sha256:hash}));
const requests=[],stalled=new Set();
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost'),path=url.pathname;
 const send=(type,body)=>{res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);};
 if(path==='/')return send('text/html','<!doctype html><title>Live model recovery</title>');
 if(path==='/model-loader.js')return send('text/javascript',bundle);
 if(path==='/asset-cache-worker.js')return send('text/javascript',worker);
 if(path===dir+'manifest.json')return send('application/json',JSON.stringify({format:'world-models-v1',files:records}));
 if(path===dir+name||path===dir+next||path===dir+traffic){
  requests.push({path,retry:url.searchParams.has('sl_retry')});
  res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':glb.length,'Cache-Control':path===dir+traffic?'public, max-age=31536000, immutable':'no-store','Vary':'Accept-Encoding'});
  if(path===dir+name&&!url.searchParams.has('sl_retry')){
   res.write(glb.subarray(0,20));stalled.add(res);res.on('close',()=>stalled.delete(res));return;
  }
  if(path===dir+traffic){
   let offset=0;const timer=setInterval(()=>{
    if(offset===glb.length){clearInterval(timer);res.end();return;}
    const end=Math.min(glb.length,offset+Math.ceil(glb.length/10));res.write(glb.subarray(offset,end));offset=end;
   },350);res.on('close',()=>clearInterval(timer));return;
  }
  res.end(glb);return;
 }
 res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const kind=process.env.STARTUP_BROWSER||'chromium',type=kind==='firefox'?firefox:chromium;
let browser;
try{
 browser=await type.launch({headless:true,...(process.env.CHROMIUM_PATH&&kind==='chromium'?{executablePath:process.env.CHROMIUM_PATH}:{}),...(kind==='chromium'?{args:['--no-sandbox','--disable-dev-shm-usage']}: {})});
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const status=await page.evaluate(async({records,dir})=>{
  const reg=await navigator.serviceWorker.register('/asset-cache-worker.js');
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('worker control unavailable')),5000);
   navigator.serviceWorker.addEventListener('controllerchange',()=>{clearTimeout(timer);resolve();},{once:true});
  });
  const {loadVerifiedModel}=await import('/model-loader.js');
  const results=await Promise.all(records.map(record=>loadVerifiedModel(dir,record,[],{timeout:1000,reliable:true})));
  return results.map(g=>({mesh:g.scene.getObjectByName('Original_house_triangle')?.isMesh||g.scene.children[0]?.isMesh,vertices:g.scene.children[0]?.geometry?.attributes.position.count,mode:g.scene.userData.textureMode}));
 },{records,dir});
 assert.ok(status.every(s=>s.mesh&&s.vertices===3&&s.mode==='PNG'),JSON.stringify(status));
 assert.deepEqual(requests.filter(r=>r.path===dir+name).map(r=>r.retry),[false,true]);
 assert.deepEqual(requests.filter(r=>r.path===dir+next).map(r=>r.retry),[false]);
 assert.deepEqual(errors,[]);
 // The browser's native HTTP cache must avoid a duplicate download even
 // when the optional service worker / persistent cache is unavailable.
 const native=await browser.newContext({serviceWorkers:'block'});
 const modelPage=await native.newPage();
 await modelPage.goto('http://127.0.0.1:'+server.address().port+'/');
 const nativeStatus=await modelPage.evaluate(async({dir,record})=>{
  const {loadVerifiedModel}=await import('/model-loader.js');
  const start=performance.now();
  // Actual slowly streamed GLB; the previous 3x timeout would fail.
  const g=await loadVerifiedModel(dir,record,[],{timeout:1000,reliable:true});
  const elapsed=performance.now()-start;
  // Simulate foreground preload and second preparation from identical URL.
  const response=await fetch(dir+record.file+'?v='+record.sha256.slice(0,12));
  if((await response.arrayBuffer()).byteLength!==record.bytes)throw Error('Incorrect native cache body');
  const again=await loadVerifiedModel(dir,record,[],{timeout:1000,reliable:true});
  return {elapsed,mode:g.scene.userData.textureMode,second:again.scene.userData.textureMode};
 },{dir,record:{file:traffic,bytes:glb.length,sha256:hash}});
 assert.ok(nativeStatus.elapsed>3000,JSON.stringify(nativeStatus));
 assert.equal(nativeStatus.mode,'PNG');assert.equal(nativeStatus.second,'PNG');
 assert.equal(requests.filter(r=>r.path===dir+traffic).length,1,'Original model must reuse the preloaded native cache URL');
 await native.close();
 console.log(kind+': stalled original GLB via active service worker recovered; concurrent healthy original decoded unchanged.');
}finally{
 await browser?.close();for(const res of stalled)res.destroy();server.closeAllConnections();await new Promise(r=>server.close(r));
}
