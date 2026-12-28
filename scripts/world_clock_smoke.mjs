import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import layout from '../web/engine/free_world_layout.json';
import cycle from '../web/engine/weather_cycle.json';
import {freeWeatherState,WeatherClock,WEATHER_SECONDS} from '../web/engine/free_weather.js';

assert.equal(layout.daySeconds,3600);
assert.equal(WEATHER_SECONDS,4800);

// Compare the actual renderer's interpolation with the Python simulation,
// including long-running servers, cycle seams and every weather type.
const times=[-4800.01,-1,0,390,515,820,1190,1450,1650,2055,3100,3700,4799.999,4800,9600,1798370000];
for(let t=0;t<=WEATHER_SECONDS;t+=7.25)times.push(t);
const expected=JSON.parse(execFileSync('python3',['-c',
 'import sys,json;from world_weather import weather_conditions;print(json.dumps([weather_conditions(t) for t in json.load(sys.stdin)]))'],
 {input:JSON.stringify(times),encoding:'utf8'}));
for(const [i,t] of times.entries()){
 const w=freeWeatherState(t);
 for(const field of cycle.fields){
  assert.ok(Math.abs(w[field]-expected[i][field])<1e-8,field+' mismatch at '+t);
 }
}

// A long storm has longer gaps between lightning events, but each flash
// and bolt retains its real-time duration and never becomes a long strobe.
assert.equal(freeWeatherState(270).strike,null);
for(const t of cycle.lightningSeconds){
 let first=null,last=null,flashStart=null,flashEnd=null;
 for(let j=-210;j<=610;j++){
  const at=t+j/100,w=freeWeatherState(at);
  if(w.strike){first??=at;last=at;assert.ok(w.storm>.28);}
  if(w.flash>0){flashStart??=at;flashEnd=at;}
 }
 assert.ok(first!==null&&last-first<=4.001&&last-first>=3.98);
 assert.ok(flashStart!==null&&flashEnd-flashStart<=.421);
 assert.ok(flashEnd-flashStart>=.40);
}

// Droplets, wind drift and the interpolation clock must stay in real seconds.
const clock=new WeatherClock();
clock.sync(1450,1000);
assert.equal(clock.time(2000),1451);
assert.ok(Math.abs(freeWeatherState(1451).drift-freeWeatherState(1450).drift-freeWeatherState(1450.5).wind)<1e-5);
clock.sync(1451,2000);
assert.equal(clock.time(3000),1452);
console.log('Server/render weather parity:',times.length,'samples; lightning, daylight and real-time drift passed');
