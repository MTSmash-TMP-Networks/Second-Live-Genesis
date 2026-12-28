import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import layout from '../web/engine/free_world_layout.json';
import cycle from '../web/engine/weather_cycle.json';
import {freeWeatherState,WeatherClock,WEATHER_SECONDS,weatherSchedule} from '../web/engine/free_weather.js';

assert.equal(layout.daySeconds,3600);
assert.equal(WEATHER_SECONDS,4800);

// Compare actual renderer against Python over multiple years of clock
// indices, including negative values, all front types and cache eviction.
const blocks=[-60,-7,-1,...Array.from({length:48},(_,i)=>i),374660,374661,374662,374663,374664,374665];
const times=[-4800.01,-1,0,1798370000];
for(const block of blocks){
 const start=block*WEATHER_SECONDS;
 times.push(start-.001,start,start+.001,start+WEATHER_SECONDS-.001);
 for(let t=0;t<WEATHER_SECONDS;t+=61.75)times.push(start+t);
 for(const frame of weatherSchedule(block).frames)times.push(start+frame[0]);
}
const expected=JSON.parse(execFileSync('python3',['-c',
 'import sys,json;from world_weather import weather_conditions;print(json.dumps([weather_conditions(t) for t in json.load(sys.stdin)]))'],
 {input:JSON.stringify(times),encoding:'utf8',maxBuffer:16*1024*1024}));
for(const [i,t] of times.entries()){
 const w=freeWeatherState(t);
 for(const field of cycle.fields){
  assert.ok(Math.abs(w[field]-expected[i][field])<1e-8,field+' mismatch at '+t);
 }
}

// Inspect actual weather labels and continuous wind across many generated
// blocks, including the cold-front roulette and completely dry blocks.
let clear=0,dry=0,snow=0,rain=0,total=0;
const patterns=new Set(),snowBlocks=[];
for(let block=0;block<120;block++){
 const start=block*WEATHER_SECONDS,{frames,strikes,events,travel}=weatherSchedule(block);
 patterns.add(events.map(e=>e[0]).join(','));
 assert.deepEqual(frames[0].slice(1),frames.at(-1).slice(1));
 assert.ok(Math.abs(travel.at(-1)-WEATHER_SECONDS*cycle.meanWind)<1e-8);
 if(events.some(e=>e[0]==='snow'))snowBlocks.push(block);
 for(let t=0;t<WEATHER_SECONDS;t+=15){
  const w=freeWeatherState(start+t);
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
assert.equal(snowBlocks.length,20);
assert.ok(snowBlocks.every((b,i)=>!i||b-snowBlocks[i-1]>=3));
assert.ok(patterns.has('')&&patterns.has('rain,rain')&&patterns.has('snow')&&patterns.has('storm'));
assert.ok(clear/total>=.80&&dry/total>=.90&&snow/total>=.005&&snow/total<=.02&&rain/total>=.02);
console.log('Weather over 120 blocks: clear %', (100*clear/total).toFixed(1), 'dry %', (100*dry/total).toFixed(1), 'snow %', (100*snow/total).toFixed(2), 'rain %', (100*rain/total).toFixed(1));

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
console.log('Server/render weather parity:',times.length,'samples; varied schedules, rare snow, lightning and real-time drift passed');
