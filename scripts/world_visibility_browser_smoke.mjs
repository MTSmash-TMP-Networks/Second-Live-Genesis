import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import './grass_tracks_smoke.mjs';
const bundle=process.argv[2];if(!bundle)throw Error('Missing test bundle');
const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`import json
from tempfile import TemporaryDirectory
from free_world import FreeWorld
from police_station import station_at
from fire_station import station_at as fire_at
from house_furnishings import FURNISHINGS
with TemporaryDirectory() as path:
    world=FreeWorld(path,lambda:100.,wall=lambda:0.)
    rows=[row for row in world.window_snapshot()['scenery'] if row['kind']=='tree']
    print(json.dumps(dict(rows=rows,station=station_at(85.),fire=fire_at(132.),homes=FURNISHINGS)))
`],{maxBuffer:16*1024*1024,timeout:120000}).toString());
const server=createServer(async(req,res)=>{
 if(req.url==='/test.js'){res.setHeader('content-type','text/javascript');res.end(await readFile(bundle));return;}
 if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/test.js"></script>');return;}
 res.statusCode=404;res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&m.text().includes('THREE.WebGLProgram'))errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>window.runWorldVisibility);
 console.log('Clear visibility and original forest WebGL:',JSON.stringify(await page.evaluate(data=>window.runWorldVisibility(data),fixture)));
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await new Promise(r=>server.close(r));}
