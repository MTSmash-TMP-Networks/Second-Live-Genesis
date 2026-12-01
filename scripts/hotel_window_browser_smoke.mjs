
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url=process.argv[2]||'http://127.0.0.1:8765';
const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1100,height:700}});
page.setDefaultTimeout(180000);
const errors=[],samples=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{if(/Hotel Weltzeit|Hotel Free World snapshot|Free World window rendering/i.test(m.text()))console.log(m.text());});
page.on('response',async r=>{
 if(r.url().endsWith('/api/hotel/world')&&r.ok()){
  try{const j=await r.json();samples.push(j.dayPhase);}catch{}
 }
});
try{
 await page.addInitScript(()=>sessionStorage.setItem('sl_quality','1k'));
 await page.goto(url,{waitUntil:'domcontentloaded'});
 const account=await page.request.post(url+'/api/account',{data:{action:'register',nickname:'WindowTester',email:'window@example.invalid',password:'Window-test-12345'}});
 assert.ok(account.ok(),await account.text());
 await page.reload({waitUntil:'domcontentloaded'});
 await page.locator('#account-continue').waitFor({state:'visible'});
 await page.locator('#account-continue').click();
 await page.locator('#character-save').click();
 await page.waitForFunction(()=>document.body.classList.contains('playing'));
 // Touch-look path avoids headless pointer-lock differences.
 await page.evaluate(()=>{document.exitPointerLock?.();document.getElementById('mode').click();});
 await page.mouse.move(450,300);await page.mouse.down();await page.mouse.move(589,300,{steps:10});await page.mouse.up();
 await page.waitForFunction(()=>Number(document.getElementById('world').dataset.windowFrames)>=2,{},{timeout:180000});
 const d=await page.locator('#world').evaluate(el=>({...el.dataset}));
 assert.equal(d.windowStatus,'live');
 assert.equal(d.clockStatus,'ready');
 assert.ok(Number(d.windowBuildings)>=4);
 assert.ok(Number(d.windowRevision)>=0);
 assert.ok(samples.length>=1);
 const delta=Math.abs(((Number(d.windowPhase)-samples.at(-1)+1.5)%1)-.5);
 assert.ok(delta<.025,'window uses shared clock: '+JSON.stringify({d,latest:samples.at(-1)}));
 assert.deepEqual(errors,[]);
 console.log('Authenticated browser live window:',JSON.stringify(d),'clock samples',samples.length);
}catch(e){
 console.log('Browser window diagnostic:',await page.locator('#world').evaluate(el=>({...el.dataset})),errors);
 throw e;
}finally{await browser.close();}
