import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const bundle=process.argv[2];if(!bundle)throw Error('Missing test bundle');
const assets=new Map([
 ['/assets/polyhaven/vehicles/school-bus.glb','optional-vehicles/school-bus/school-bus.glb'],
 ['/assets/polyhaven/beach/lounger.glb','optional-beach/lounger.glb'],
 ['/assets/polyhaven/beach/tiki-bar.glb','optional-beach/tiki-bar.glb'],
 ['/assets/polyhaven/beach/umbrella.glb','optional-beach/umbrella.glb']
]);
const server=createServer(async(req,res)=>{
 const file=assets.get(req.url.split('?')[0]);
 if(file){res.setHeader('content-type','model/gltf-binary');res.end(await readFile(file));return;}
 if(req.url==='/test.js'){res.setHeader('content-type','text/javascript');res.end(await readFile(bundle));return;}
 if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>');return;}
 res.statusCode=404;res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error'&&m.text().includes('THREE.WebGLProgram'))errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>window.runNightLighting);
 console.log('Night lighting WebGL and fallback:',await page.evaluate(()=>window.runNightLighting()));
 await page.route('**/*.glb*',route=>route.fulfill({status:404}));
 await page.reload();await page.waitForFunction(()=>window.runNightLighting);
 await page.evaluate(()=>window.runNightLighting(true));
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await new Promise(r=>server.close(r));}
