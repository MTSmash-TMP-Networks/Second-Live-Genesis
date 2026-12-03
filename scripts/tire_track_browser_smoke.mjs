import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const entry=fileURLToPath(new URL('./tire_track_webgl_fixture.mjs',import.meta.url));
const bundle=await build({entryPoints:[entry],bundle:true,platform:'browser',format:'esm',target:'es2020',write:false,
 alias:{'@dimforge/rapier3d-compat':fileURLToPath(new URL('../node_modules/@dimforge/rapier3d-compat/rapier.es.js',import.meta.url))}});
const server=createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><meta charset="utf-8"><title>Tire track regression</title><body><script type="module" src="/test.js"></script>');}
 else if(req.url==='/test.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(bundle.outputFiles[0].contents);}
 else {res.writeHead(404);res.end();}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
let browser;
try{
 browser=await chromium.launch({...process.env.SECOND_LIVE_BROWSER_PATH?{executablePath:process.env.SECOND_LIVE_BROWSER_PATH}:{channel:'chrome'},headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:320,height:240}});
 const errors=[];page.on('pageerror',error=>errors.push(String(error)));
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>globalThis.__tireTrackResult!==undefined,undefined,{timeout:60000});
 const result=await page.evaluate(()=>globalThis.__tireTrackResult);
 assert.ok(result.ok,result.error);assert.deepEqual(errors,[]);
 console.log('Real WebGL2 tire marks: '+JSON.stringify(result));
 console.log('Textured asphalt/dirt tracks render above the ground and expire without a GPU buffer rewrite.');
}finally{
 try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
}
