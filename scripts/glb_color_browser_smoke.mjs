// No game assets or downloaded browser required: Ubuntu 24.04 CI includes Chrome.
// Bundle the actual production RoomModels source with the game's pinned Three.js.
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const entry=fileURLToPath(new URL('./glb_color_webgl_fixture.mjs',import.meta.url));
const bundle=await build({entryPoints:[entry],bundle:true,platform:'browser',format:'esm',target:'es2020',write:false});
const server=createServer((req,res)=>{
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><meta charset="utf-8"><title>GLB color regression</title><body><script type="module" src="/test.js"></script>');}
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
 await page.waitForFunction(()=>globalThis.__glbColorResult!==undefined,undefined,{timeout:60000});
 const result=await page.evaluate(()=>globalThis.__glbColorResult);
 assert.ok(result.ok,result.error);assert.deepEqual(errors,[]);
 for(const row of result.results)console.log(row.name+': rendered '+row.actual.join(',')+' / expected '+row.expected.join(','));
 console.log('Native GLB colors and material identity verified in real WebGL2; no recoloring on damage or refresh.');
}finally{
 try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}
}
