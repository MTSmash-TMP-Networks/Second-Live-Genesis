import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const rows=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`import json
from tempfile import TemporaryDirectory
from free_world import FreeWorld
from residential_expansion import load_profiles
with TemporaryDirectory() as path:
    world=FreeWorld(path,native_buildings={'village':load_profiles('optional-residential')})
    print(json.dumps([r for r in world.village.rows.values() if r.get('fit',{}).get('expansion') or r.get('modelKey')=='football-field']))
`],{maxBuffer:16*1024*1024,timeout:120000}).toString().split('\n').filter(l=>l.startsWith('[')).at(-1));
assert.equal(rows.length,4);
// Execute the actual game HUD helpers, without loading the login UI.
const game=await readFile('web/game.js','utf8');
const helper=game.slice(game.indexOf('function footballMapSite('),game.indexOf('function hotelMarker('));
const edge=game.slice(game.indexOf('function minimapEdge('),game.indexOf('function minimapRoomShapes('));
const {footballMapSite,footballMinimapPoint,footballMarker}=new Function(edge+helper+';return {footballMapSite,footballMinimapPoint,footballMarker};')();
const pitch=rows.find(r=>r.modelKey==='football-field');
assert.equal(footballMapSite({terrain:{footballField:pitch}}),pitch);
assert.equal(footballMapSite({parkRows:[pitch]}),pitch);
assert.equal(footballMapSite({}),null);
assert.deepEqual(footballMinimapPoint(pitch,()=>[96,96]),[96,74]);
assert.deepEqual(footballMinimapPoint(pitch,()=>[96,696]),[96,155]);
let glyph=null;const ctx=new Proxy({}, {get:(_,key)=>key==='fillText'?(g)=>glyph=g:()=>{},set:()=>true});
footballMarker(ctx,96,74);assert.equal(glyph,'F');
const bundle=process.argv[2];if(!bundle)throw Error('Missing test bundle');
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/test.js'){res.setHeader('content-type','text/javascript');res.end(await readFile(bundle));return;}
  if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<script type="module" src="/test.js"></script>');return;}
  const path=req.url.split('?')[0];const match=/^\/assets\/polyhaven\/residential\/([a-z0-9.-]+)$/.exec(path);
  if(match){const bytes=await readFile('optional-residential/'+match[1]);res.setHeader('content-type',path.endsWith('.json')?'application/json':'model/gltf-binary');res.setHeader('Content-Length',bytes.length);res.end(bytes);return;}
 }catch(e){console.error(e.message);}
 res.statusCode=404;res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='warning')console.log(m.text().slice(0,200));if(m.text().includes('THREE.WebGLProgram'))errors.push(m.text());});
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.waitForFunction(()=>window.runResidential);
 console.log('Residential real-model WebGL:',JSON.stringify(await page.evaluate(rows=>window.runResidential(rows),rows)));
 assert.deepEqual(errors,[]);
 if(process.env.RESIDENTIAL_SCREEN_DIR){
  const screens=await page.evaluate(()=>window.residentialScreens);
  for(const [name,value] of Object.entries(screens))await writeFile(process.env.RESIDENTIAL_SCREEN_DIR+'/'+name+'.png',Buffer.from(value.split(',')[1],'base64'));
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));}
