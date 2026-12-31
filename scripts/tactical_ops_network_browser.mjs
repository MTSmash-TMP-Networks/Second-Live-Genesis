import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
const python=spawn(process.env.PYTHON||'python',['-u','scripts/tactical_ops_http_fixture.py'],{stdio:['pipe','pipe','inherit']});
let browser;
try{
 const config=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('HTTP fixture startup timeout')),30000);
  python.once('exit',code=>{clearTimeout(timer);reject(Error('Fixture exited '+code));});
  createInterface({input:python.stdout}).on('line',line=>{if(line.startsWith('FIXTURE ')){clearTimeout(timer);resolve(JSON.parse(line.slice(8)));}});
 });
 const {outputFiles}=await build({stdin:{contents:`
 import {TacticalMatch} from './web/engine/tactical_ops_math.js';
 import {TacticalOnline} from './web/engine/tactical_online.js';
 const request=async(data,signal)=>{const r=await fetch('/api/tactical-ops',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal});const j=await r.json();if(!r.ok){const e=Error(j.error);e.status=r.status;throw e;}return j;};
 window.join=async(team,lease)=>{
  const match=new TacticalMatch(team),bots=new Map(match.actors.filter(a=>!a.player).map(a=>[a.id,{original:a.id}]));
  const arena={match,bots};
  const snapshot=await request({action:'join',team,lease});
  const online=new TacticalOnline(arena,snapshot,request);
  let forward=0,side=0,last=performance.now();
  const interval=setInterval(()=>{const now=performance.now();online.update(Math.min(.05,(now-last)/1000),{yaw:match.player.yaw,pitch:0,forward,side});last=now;},16);
  window.client={setForward:v=>forward=v,setSide:v=>side=v,state:()=>({id:online.id,humans:match.humans,match:online.matchId,round:match.round,actors:match.actors.map(x=>({id:x.id,x:x.x,z:x.z,human:x.human,hp:x.hp})),local:match.player.id,roots:[...bots.keys()],error:online.error,seq:online.seq}),leave:async()=>{clearInterval(interval);online.dispose();await request({action:'leave',lease:online.lease});}};
 };
 `,resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',write:false});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const pages=[],errors=[];
 for(let i=0;i<3;i++){
  const context=await browser.newContext();const [name,value]=config.clients[i].cookie.split('=');await context.addCookies([{name,value,url:config.base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();pages.push(page);page.on('pageerror',e=>errors.push(String(e)));
  await page.route(config.base+'/arena-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><script type=module src=/arena-fixture.js></script>'}));
  await page.route(config.base+'/arena-fixture.js',route=>route.fulfill({contentType:'text/javascript',body:outputFiles[0].text}));
  await page.goto(config.base+'/arena-fixture');await page.waitForFunction(()=>typeof window.join==='function');
  await page.evaluate(([team,lease])=>window.join(team,lease),[i===1?'blue':'red',config.clients[i].lease]);
 }
 for(const p of pages)await p.waitForFunction(()=>window.client.state().humans===3);
 const states=await Promise.all(pages.map(p=>p.evaluate(()=>window.client.state())));
 assert.equal(new Set(states.map(s=>s.match)).size,1);assert.deepEqual(states.map(s=>s.id),['red0','blue0','red1']);
 assert.equal(states[2].roots.length,9);assert.ok(states[2].roots.includes('red0')&&!states[2].roots.includes('red1'));
 const initial=states[0].actors.find(a=>a.id==='red0').x;
 await pages[0].evaluate(()=>window.client.setForward(1));await pages[1].waitForFunction(x=>window.client.state().actors.find(a=>a.id==='red0').x>x+1,initial,{timeout:5000});
 await pages[0].evaluate(()=>window.client.setForward(0));
 await pages[0].waitForTimeout(600);
 const [s0,s1]=await Promise.all(pages.slice(0,2).map(p=>p.evaluate(()=>window.client.state())));
 const a=s0.actors.find(a=>a.id==='red0'),b=s1.actors.find(a=>a.id==='red0');assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<.65,'local prediction and remote snapshot converge');
 await pages[2].evaluate(()=>window.client.leave());
 await pages[0].waitForFunction(()=>window.client.state().humans===2&&!window.client.state().actors.find(a=>a.id==='red1').human);
 assert.equal((await pages[0].evaluate(()=>window.client.state())).actors.length,10);
 assert.deepEqual(errors,[]);
 console.log('Three isolated Chromium sessions + actual authenticated Python server: shared match, cross-client movement, assigned slot rekey, reconciliation, NPC replacement passed.');
}finally{await browser?.close();python.stdin.end();await new Promise(r=>{if(python.exitCode!==null)r();else python.once('exit',r);});}
