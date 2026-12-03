import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({entryPoints:[fileURLToPath(new URL('./service_damage_webgl_fixture.mjs',import.meta.url))],bundle:true,platform:'browser',format:'esm',target:'es2020',write:false,
 alias:{'@dimforge/rapier3d-compat':fileURLToPath(new URL('../node_modules/@dimforge/rapier3d-compat/rapier.es.js',import.meta.url))}});
const server=createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><meta charset="utf-8"><title>Hospital damage regression</title><body><script type="module" src="/test.js"></script>');}
 else if(req.url==='/test.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(bundle.outputFiles[0].contents);}
 else{res.writeHead(404);res.end();}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try{
 browser=await chromium.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'},headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:420,height:420}}),errors=[];
 page.on('pageerror',error=>errors.push(String(error)));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>globalThis.__serviceDamageResult!==undefined,undefined,{timeout:60000});
 const result=await page.evaluate(()=>globalThis.__serviceDamageResult);
 assert.ok(result.ok,result.error);assert.deepEqual(errors,[]);
 console.log('Original hospital damage and repair in real WebGL:',JSON.stringify(result));
}finally{
 try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
}
