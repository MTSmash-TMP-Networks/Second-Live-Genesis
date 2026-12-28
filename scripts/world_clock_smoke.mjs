import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import layout from '../web/engine/free_world_layout.json';
import cycle from '../web/engine/weather_cycle.json';
import {freeWeatherState,WeatherClock,WEATHER_SECONDS,weatherSchedule,seasonInfo,SEASON_SECONDS,YEAR_SECONDS} from '../web/engine/free_weather.js';

assert.equal(layout.daySeconds,3600);
assert.equal(WEATHER_SECONDS,4800);
const EPOCH=cycle.climate.epochSeconds;
assert.equal(SEASON_SECONDS,90*3600);
assert.equal(YEAR_SECONDS,360*3600);
const names=['winter','spring','summer','autumn'];
for(const year of [-1,0,1])for(const [i,name] of names.entries()){
 const start=EPOCH+year*YEAR_SECONDS+i*SEASON_SECONDS;
 assert.equal(seasonInfo(start).id,name);
 assert.equal(seasonInfo(start-1).id,names[(i+3)%4]);
 assert.ok(Math.abs(seasonInfo(start-.001).offset-seasonInfo(start+.001).offset)<1e-5);
}

// Compare actual renderer against Python over multiple years of clock
// indices, including negative values, all front types and cache eviction.
const blocks=[-60,-7,-1,...Array.from({length:48},(_,i)=>i),374660,374661,374662,374663,374664,374665,...Array.from({length:135},(_,i)=>EPOCH/WEATHER_SECONDS+i*2)];
const times=[-4800.01,-1,0,1798370000];
for(let i=-4;i<=8;i++)for(const d of [-.001,0,.001])times.push(EPOCH+i*SEASON_SECONDS+d);
for(const block of blocks){
 const start=block*WEATHER_SECONDS;
 times.push(start-.001,start,start+.001,start+WEATHER_SECONDS-.001);
 for(let t=0;t<WEATHER_SECONDS;t+=61.75)times.push(start+t);
 for(const frame of weatherSchedule(block).frames)times.push(start+frame[0]);
}
const expected=JSON.parse(execFileSync('python3',['-c',
 'import sys,json;from world_weather import weather_conditions,season_info;print(json.dumps([dict(weather=weather_conditions(t),season=season_info(t)) for t in json.load(sys.stdin)]))'],
 {input:JSON.stringify(times),encoding:'utf8',maxBuffer:16*1024*1024}));
for(const [i,t] of times.entries()){
 const w=freeWeatherState(t);
 assert.equal(w.season,expected[i].season.id);
 assert.equal(w.seasonLabel,expected[i].season.label);
 assert.ok(Math.abs(seasonInfo(t).offset-expected[i].season.offset)<1e-8);
 for(const field of cycle.fields){
  assert.ok(Math.abs(w[field]-expected[i].weather[field])<1e-8,field+' mismatch at '+t);
 }
}

// Inspect actual weather labels and continuous wind across many generated
// blocks, including the cold-front roulette and completely dry blocks.
let clear=0,dry=0,snow=0,rain=0,total=0;
const patterns=new Set(),snowBlocks=[];
const climates=Object.fromEntries(names.map(s=>[s,{snow:0,temp:0,n:0}]));
for(let block=EPOCH/WEATHER_SECONDS;block<(EPOCH+3*YEAR_SECONDS)/WEATHER_SECONDS;block++){
 const start=block*WEATHER_SECONDS,{frames,strikes,events,travel}=weatherSchedule(block);
 patterns.add(events.map(e=>e[0]).join(','));
 assert.deepEqual(frames.at(-1).slice(1),weatherSchedule(block+1).frames[0].slice(1));
 assert.ok(Math.abs(travel.at(-1)-WEATHER_SECONDS*cycle.meanWind)<1e-8);
 if(events.some(e=>e[0]==='snow'))snowBlocks.push(block);
 for(let t=0;t<WEATHER_SECONDS;t+=30){
  const w=freeWeatherState(start+t);
  const c=climates[w.season];c.snow+=w.snow>.035;c.temp+=w.temperature;c.n++;
  clear+=w.label==='Heiter';dry+=Math.max(w.rain,w.snow)<=.035;
  snow+=w.snow>.035;rain+=w.rain>.035;total++;
 }
 const seam=freeWeatherState(start),before=freeWeatherState(start-.001),after=freeWeatherState(start+.001);
 assert.ok(Math.abs(seam.drift-before.drift-.001*cycle.anchor[6])<1e-6);
 assert.ok(Math.abs(after.drift-seam.drift-.001*cycle.anchor[6])<1e-6);
 for(const t of strikes){
  let first=null,last=null,flashStart=null,flashEnd=null;
  for(let j=-210;j<=610;j++){
   const at=t+j/100,w=freeWeatherState(start+at);
   if(w.strike){first??=at;last=at;assert.ok(w.storm>.28);}
   if(w.flash>0){flashStart??=at;flashEnd=at;}
  }
  assert.ok(first!==null&&last-first<=4.001&&last-first>=3.98);
  assert.ok(flashStart!==null&&flashEnd-flashStart<=.421&&flashEnd-flashStart>=.40);
 }
}
assert.ok(snowBlocks.length>0);
assert.equal(climates.summer.snow,0);
assert.ok(climates.winter.snow>climates.spring.snow+climates.autumn.snow);
const averages=Object.fromEntries(names.map(s=>[s,climates[s].temp/climates[s].n]));
assert.ok(averages.summer>24&&averages.winter<8&&averages.summer-averages.winter>18);
for(const s of ['spring','autumn'])assert.ok(averages.winter<averages[s]&&averages[s]<averages.summer);
assert.ok(snowBlocks.every((b,i)=>!i||b-snowBlocks[i-1]>=3));
assert.ok(patterns.has('')&&patterns.has('rain,rain')&&patterns.has('snow')&&patterns.has('storm'));
assert.ok(clear/total>=.80&&dry/total>=.90&&snow/total>=.001&&snow/total<=.01&&rain/total>=.02);
console.log('Weather over 3 game years: clear %', (100*clear/total).toFixed(1), 'dry %', (100*dry/total).toFixed(1), 'snow %', (100*snow/total).toFixed(2), 'rain %', (100*rain/total).toFixed(1));

// Absolute time remains continuous for drops, thunder and wind drift.
for(const t of [-1,0,1890,4800,1798370000]){
 const a=freeWeatherState(t),b=freeWeatherState(t+1),mid=freeWeatherState(t+.5);
 assert.ok(Math.abs(b.drift-a.drift-mid.wind)<.0001);
}
const clock=new WeatherClock();
clock.sync(1890,1000);
assert.equal(clock.time(2000),1891);
clock.sync(1891,2000);
assert.equal(clock.time(3000),1892);
console.log('Seasonal mean temperatures:',averages);
console.log('Server/render weather parity:',times.length,'samples; varied schedules, rare snow, lightning and real-time drift passed');
