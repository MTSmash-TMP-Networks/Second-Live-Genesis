import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium,firefox} from 'playwright-core';

const web=name=>readFileSync(new URL('../web/'+name,import.meta.url),'utf8');
const markup=web('index.html').match(/<aside id="free-hud".*?<\/aside>/s)?.[0];
assert.ok(markup,'real shipped Free World HUD');
const browserKind=process.env.HUD_BROWSER==='firefox'?firefox:chromium;
const browser=await browserKind.launch({headless:true,...(process.env.CHROMIUM_PATH&&browserKind===chromium?{executablePath:process.env.CHROMIUM_PATH}:{}),...(browserKind===chromium?{args:['--no-sandbox']}: {})});
try{
 const page=await browser.newPage();
 await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+web('game.css')+'</style>'+markup);
 const cases=[
  [1440,900,false],[1024,768,false],[540,720,false],
  [390,844,true],[320,568,true],[844,390,true],[667,375,true]
 ];
 for(const [width,height,mobile] of cases){
  await page.setViewportSize({width,height});
  for(const dashboard of [false,true]){
   for(const forecast of ['Heiter · 5 °C · Bus 2 · Hotel Hafenblick','Schneeregen · −12 °C · Bus 2 · Hafenblick / Dorfzentrum','Bewölkt · 19 °C · '+('Hafenmarkt'.repeat(7))]){
    const result=await page.evaluate(({mobile,dashboard,forecast})=>{
     document.body.className='playing free-playing'+(mobile?' mobile':'')+(dashboard?' free-driving':'');
     const card=document.getElementById('free-hud');card.hidden=false;card.classList.toggle('has-dashboard',dashboard);
     const $=id=>document.getElementById(id);
     $('free-online').textContent='12 Spieler';$('free-time').textContent='Mo · Frühling · 09:42';
     $('free-weather').textContent=forecast;$('free-hud-detail').textContent='100 HP · 0 Punkte';
     $('free-hud-size').textContent='Unbewaffnet';
     const bounds=card.getBoundingClientRect(),outside=[];
     for(const id of ['free-online','free-time','free-weather','free-hud-detail','free-hud-size']){
      const el=$(id);if(!el.getClientRects().length)continue;
      const range=document.createRange();range.selectNodeContents(el);
      for(const r of range.getClientRects())if(r.left<bounds.left-1||r.right>bounds.right+1||r.top<bounds.top-1||r.bottom>bounds.bottom+1)outside.push({id,left:r.left,right:r.right});
     }
     return {outside,scroll:card.scrollWidth,client:card.clientWidth,within:bounds.left>=0&&bounds.right<=innerWidth&&bounds.bottom<=innerHeight,forecast:$('free-weather').textContent};
    },{mobile,dashboard,forecast});
    assert.deepEqual(result.outside,[],[width,height,dashboard,forecast].join(' · '));
    assert.ok(result.scroll<=result.client+1&&result.within,JSON.stringify(result));assert.equal(result.forecast,forecast);
   }
  }
 }
 console.log('Free World HUD: all desktop, mobile, landscape and cockpit cases fit without clipped text (42 layouts).');
}finally{await browser.close();}
