import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
const allowed=new Map(await Promise.all(['free-world-transport.js','free-world-worker.js','world-socket.js','world-sync.js'].map(async name=>['/'+name,await readFile(new URL('../web/'+name,import.meta.url))])));
const seen=[];
let slowSeenResolve;
const slowSeen=new Promise(resolve=>{slowSeenResolve=resolve;});
const server=createServer(async(req,res)=>{
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'");
 if(req.url==='/'){res.setHeader('Set-Cookie','session=transport-test; Path=/; HttpOnly; SameSite=Strict');res.end('<!doctype html><title>World worker regression</title>');return;}
 if(allowed.has(req.url)){res.setHeader('Content-Type','text/javascript; charset=utf-8');res.end(allowed.get(req.url));return;}
 if(req.url==='/api/free-world'&&req.method==='POST'){
  let raw='';for await(const chunk of req)raw+=chunk;
  const data=JSON.parse(raw);
  seen.push({data,token:req.headers['x-secondlive-token'],cookie:req.headers.cookie});
  if(data.action==='slow'){slowSeenResolve();await new Promise(resolve=>setTimeout(resolve,1500));}
  res.writeHead(data.action==='denied'?409:200,{'Content-Type':'application/json'});
  res.end(JSON.stringify(data.action==='denied'?{error:'conflict'}:{echo:data,rows:Array.from({length:100},(_,i)=>({i,position:[i,0,-i]}))}));return;
 }
 res.writeHead(404);res.end();
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try{
 browser=await chromium.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'},headless:true,args:['--disable-dev-shm-usage']});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const result=await page.evaluate(async()=>{
  const {WorldTransport}=await import('/free-world-transport.js');
  const t=new WorldTransport(),headers={'X-SecondLive-Token':'test-key'};
  const a=await t.request({action:'enter',lease:'lease'},headers);
  const workerMode=t.mode,decode=t.decodeMs;
  let conflict;
  try{await t.request({action:'denied'},headers);}catch(e){conflict=[e.status,e.message];}
  const unload=await t.request({action:'abandon'},headers,true);
  globalThis.testTransport=t;globalThis.testHeaders=headers;
  globalThis.testSlow=t.request({action:'slow'},headers).then(()=>false,()=>true);
  return {a,workerMode,decode,conflict,unload};
 });
 await Promise.race([slowSeen,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error('Worker did not send request')),5000);t.unref();})]);
 const fallback=await page.evaluate(async()=>{
  const t=globalThis.testTransport;t.close();
  const rejected=await globalThis.testSlow;
  const direct=await t.request({action:'update'},globalThis.testHeaders);
  return {rejected,direct,mode:t.mode};
 });
 assert.equal(result.workerMode,'Worker');assert.ok(result.decode>=0);
 assert.equal(result.a.echo.lease,'lease');assert.equal(result.a.rows.length,100);
 assert.deepEqual(result.conflict,[409,'conflict']);
 assert.equal(result.unload.echo.action,'abandon');assert.equal(fallback.rejected,true);
 assert.equal(fallback.direct.echo.action,'update');assert.equal(fallback.mode,'direkt');
 assert.deepEqual(seen.map(r=>r.data.action),['enter','denied','abandon','slow','update']);
 assert.ok(seen.every(r=>r.token==='test-key'&&r.cookie?.includes('session=transport-test')));
 console.log('Real Web Worker, same-origin session/token, status propagation, direct keepalive, no replay after failure and fallback verified.');
}finally{
 try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
}
