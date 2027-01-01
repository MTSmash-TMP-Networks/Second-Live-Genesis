// Real HTTP/2 regression: the production preloader increases concurrent
// streams over one browser-managed connection, without changing file bytes.
// The certificate is temporary and trusted only by this test context.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createSecureServer} from 'node:http2';
import {chromium} from 'playwright-core';

const directory=await mkdtemp(join(tmpdir(),'sl-preload-h2-'));
let server,browser;
const sessions=new Set();
try{
 const key=join(directory,'key.pem'),cert=join(directory,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',key,'-out',cert],{stdio:'ignore'});
 const module=await readFile(new URL('../web/world-preload.js',import.meta.url));
 const chunk=Buffer.alloc(64*1024,73),chunks=12,bytes=chunk.length*chunks,count=48,requests=new Map();
 let active=0,peak=0;
 server=createSecureServer({key:await readFile(key),cert:await readFile(cert)});
 server.on('session',session=>{sessions.add(session);session.on('close',()=>sessions.delete(session));});
 server.on('stream',(stream,headers)=>{
  const path=headers[':path'];
  if(path==='/'){stream.respond({':status':200,'content-type':'text/html'});stream.end('<!doctype html><title>Adaptive HTTP/2</title>');return;}
  if(path==='/world-preload.js'){stream.respond({':status':200,'content-type':'text/javascript'});stream.end(module);return;}
  if(!/^\/assets\/polyhaven\/parallel-\d+\.glb$/.test(path)){stream.respond({':status':404});stream.end();return;}
  requests.set(path,(requests.get(path)||0)+1);active++;peak=Math.max(peak,active);
  stream.respond({':status':200,'content-length':bytes,'content-type':'model/gltf-binary','cache-control':'no-store'});
  let n=0,timer;
  const cleanup=()=>{clearInterval(timer);active--;};
  stream.once('close',cleanup);stream.on('error',()=>{});
  timer=setInterval(()=>{if(stream.destroyed)return;if(++n===chunks){stream.end(chunk);clearInterval(timer);}else stream.write(chunk);},250);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 browser=await chromium.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'},headless:true,args:['--disable-dev-shm-usage']});
 const page=await browser.newPage({ignoreHTTPSErrors:true});
 await page.goto('https://127.0.0.1:'+server.address().port);
 const result=await page.evaluate(async({bytes,count})=>{
  const {WorldPreloader}=await import('/world-preload.js'),loader=new WorldPreloader(),events=[];
  const files=Array.from({length:count},(_,i)=>({url:'/assets/polyhaven/parallel-'+i+'.glb',bytes,label:'Model '+i}));
  const start=performance.now();
  await loader.download(files,{completeWorld:true,onProgress:r=>events.push(r)});
  // The final response stream can finish one task before Chrome adds
  // its ResourceTiming record. Keep the download duration independent
  // of this wait, and still require one HTTP/2 record for every asset.
  const elapsed=performance.now()-start;
  const entries=()=>performance.getEntriesByType('resource').filter(e=>e.name.includes('/parallel-'));
  const until=performance.now()+2000;
  while(entries().length<count&&performance.now()<until)await new Promise(r=>setTimeout(r,20));
  return {elapsed,completed:loader.completed.size,bytes:[...loader.completed.values()].reduce((a,b)=>a+b,0),
   peak:Math.max(...events.map(e=>e.parallel||0)),last:events.at(-1),protocols:entries().map(e=>[new URL(e.name).pathname,e.nextHopProtocol])};
 },{bytes,count});
 assert.equal(result.completed,count);assert.equal(result.bytes,bytes*count);
 assert.equal(requests.size,count);assert.ok([...requests.values()].every(n=>n===1));
 assert.equal(result.last.ratio,1);assert.equal(result.last.completed,count);
 assert.ok(result.peak>12&&result.peak<=24,'Adaptive production loader must open >12 requests');
 assert.ok(peak>12&&peak<=24,'Actual HTTP/2 streams must exceed the old fixed limit');
 assert.equal(result.protocols.length,count);
 assert.deepEqual(new Set(result.protocols.map(([path])=>path)),new Set(requests.keys()));
 assert.ok(result.protocols.every(([,protocol])=>protocol==='h2'));
 console.log('Adaptive HTTP/2: '+JSON.stringify({peakStreams:peak,peakRequests:result.peak,bytes:result.bytes,files:count,elapsedMs:Math.round(result.elapsed)}));
}finally{
 try{await browser?.close();}finally{
  if(server){for(const session of sessions)session.destroy();await new Promise(resolve=>server.close(resolve));}
  await rm(directory,{recursive:true,force:true});
 }
}
