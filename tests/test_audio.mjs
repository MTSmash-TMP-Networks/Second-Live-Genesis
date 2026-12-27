import assert from 'node:assert/strict';
import { GameAudio,soundWave,engineSoundParameters,engineNoiseWave,recordedEngineMix,engineAudioCandidates } from '../web/audio.js';
for(const kind of ['shot','reload','click','impact','phone','sms','door','explosion','gearshift','crash-metal','crash-stone','crash-wood','crash-glass','crash-fence','crash-tire','crash-air','repair-hammer']){const a=soundWave(kind,48000);assert.ok(a.length>0);assert.ok(a.every(v=>Number.isFinite(v)&&Math.abs(v)<=.850001));assert.ok(a.some(v=>Math.abs(v)>.001));assert.ok(a[0]===0);}
const tone=soundWave('sms',48000);assert.ok(tone.length>30000);assert.ok(tone.slice(0,12000).some(v=>Math.abs(v)>.04));assert.ok(tone.slice(16800).some(v=>Math.abs(v)>.04));
const audio=new GameAudio();assert.equal(audio.play('shot'),false);assert.equal(await audio.unlock(),false);audio.configure(false,5);assert.equal(audio.volume,1);assert.equal(audio.enabled,false);console.log('Sound samples, volume clamp and unavailable audio fallback OK');

const idle=engineSoundParameters({rpm:850,speed:0,engineLoad:0,assetModel:'grand-tourer'}),rev=engineSoundParameters({rpm:6000,speed:20,engineLoad:1,assetModel:'grand-tourer'});
assert.ok(rev.frequency>idle.frequency*5&&rev.mainGain>idle.mainGain&&rev.roadGain>0);
const shifted=engineSoundParameters({rpm:3800,speed:20,engineLoad:.2,shiftLeft:.23,assetModel:'grand-tourer'});
assert.ok(shifted.frequency<rev.frequency&&shifted.mainGain<rev.mainGain);
assert.ok(engineSoundParameters({rpm:6000,speed:20,engineLoad:1,assetModel:'mid-engine-supercar'}).frequency!==rev.frequency);
assert.ok(engineSoundParameters({rpm:3500,speed:14,slip:.9}).skidGain>0);
assert.ok(engineNoiseWave(48000).every(v=>Number.isFinite(v)&&Math.abs(v)<=1));
console.log('RPM and load dependent engine voices, shift drop, road and skid audio verified');

const mixIdle=recordedEngineMix({rpm:850,engineLoad:0}),mixHigh=recordedEngineMix({rpm:6500,engineLoad:1});
assert.ok(mixIdle[0].gain>mixIdle[3].gain&&mixHigh[3].gain>mixHigh[0].gain);
assert.ok(mixHigh.every(v=>Number.isFinite(v.rate)&&v.rate>=.70&&v.rate<=1.48));
assert.ok(recordedEngineMix({rpm:6500,engineLoad:1,shiftLeft:.23})[3].gain<mixHigh[3].gain);
for(let rpm=850;rpm<=6500;rpm+=20)assert.ok(recordedEngineMix({rpm}).filter(v=>v.gain>.00001).length<=2);
assert.notEqual(recordedEngineMix({rpm:6000},[0],'muscle')[0].rate,recordedEngineMix({rpm:6000},[0],'truck')[0].rate);
const cars=Array.from({length:10},(_,i)=>({id:'car'+i,hp:100,rpm:900,position:[i*4,0,0]}));
assert.deepEqual(engineAudioCandidates(cars,[0,0,0],'car0',4).map(v=>v.row.id),['car1','car2','car3','car4']);
assert.equal(engineAudioCandidates([{id:'dead',rpm:0,position:[0,0,0]}],[0,0,0],null).length,0);
assert.deepEqual(engineAudioCandidates([{id:'passing',rpm:3000,position:[65,0,0]},{id:'out-of-range',rpm:2000,position:[76,0,0]}],[0,0,0],null).map(x=>x.row.id),['passing']);
assert.ok(soundWave('crash-metal',48000).length!==soundWave('crash-wood',48000).length);
// Test actual playback graph without a browser/GPU. No oscillator factory is
// supplied: recorded voices must never accidentally start the old synth.
let started=0,stopped=0,disconnected=0;
const param=()=>({value:0,setTargetAtTime(v){assert.ok(Number.isFinite(v));this.value=v;}});
const node=()=>({connect(other){return other;},disconnect(){disconnected++;}});
const mock=new GameAudio();
mock.ctx={state:'running',currentTime:1,
 createGain:()=>({...node(),gain:param()}),
 createBiquadFilter:()=>({...node(),frequency:param(),Q:param()}),
 createPanner:()=>({...node(),positionX:param(),positionY:param(),positionZ:param()}),
 createBufferSource:()=>({...node(),playbackRate:param(),start(){started++;},stop(){stopped++;this.onended?.();}})};
mock.master=node();mock.recordingReady=Promise.resolve([]);
const buffer={duration:2},bank={name:'outside',family:'passenger',centers:[0,.28,.62,1],buffers:[buffer,buffer,buffer,buffer]};
mock.engineBanks={inside:{...bank,name:'inside'},outside:bank,driving:{name:'driving',family:'driving',centers:[0],buffers:[buffer]}};
mock.tyreRecording=buffer;
mock.engine({id:'own',rpm:1300,engineLoad:.3},.3,true);assert.equal(started,5);
mock.engine({id:'own',rpm:1800,engineLoad:.7},.7,true);assert.equal(started,5);
mock.traffic(cars,[0,0,0],'car0',4);assert.equal(mock.trafficNodes.size,4);assert.equal(started,25);
mock.traffic(cars,[0,0,0],'car0',4);assert.equal(started,25);
mock.traffic(cars,[200,0,0],'car0',4);assert.equal(mock.trafficNodes.size,0);assert.equal(stopped,20);
mock.stopEngine();assert.equal(stopped,25);assert.ok(disconnected>25);
mock.engineBanks=null;mock.engine({id:'own',rpm:1800},.8);assert.equal(started,25,'no synthetic fallback');
console.log('Real recording crossfade, RPM/load response, voice limit, spatial lifecycle and no oscillator fallback verified');

{
 const originalFetch=globalThis.fetch;
 const testAudio=new GameAudio();testAudio.ctx={decodeAudioData:async()=>({duration:2,numberOfChannels:1})};
 let requests=0;
 try{
  globalThis.fetch=async()=>{requests++;return {ok:false,status:503};};
  await testAudio.loadEngineRecordings();
  assert.equal(testAudio.recordingReady,null);
  assert.equal(testAudio.engineBanks,null);
  await testAudio.loadEngineRecordings();assert.equal(requests,1,'failed fetch backs off');
  testAudio.recordingRetryAt=0;
  const assets=['driving','tyre'].map(name=>({name,file:name+'.wav',bytes:100,sha256:'a'.repeat(64)}));
  globalThis.fetch=async url=>{
   requests++;
   return {ok:true,json:async()=>({format:'vehicle-audio-v2',assets}),arrayBuffer:async()=>new ArrayBuffer(100)};
  };
  await testAudio.loadEngineRecordings();
  assert.equal(requests,4);
  assert.ok(testAudio.engineBanks.driving&&testAudio.tyreRecording);
  await testAudio.loadEngineRecordings();assert.equal(requests,4,'decoded buffers reused');
 }finally{globalThis.fetch=originalFetch;}
}
console.log('Audio loading failure, bounded retry and shared decode regression verified');

{
 const craft={id:'helicopter',kind:'helicopter',position:[5,9,0],power:.8,driverSlot:7,condition:'normal',speed:7,climb:0};
 mock.flightBanks=new Map([['helicopter',{...bank,centers:[0,1],buffers:[buffer,buffer]}]]);
 mock.aircraft([craft],[0,9,0]);
 const flightVoice=mock.aircraftNodes.get('helicopter');
 assert.ok(flightVoice);
 const piloted=flightVoice.level.gain.value;
 mock.aircraft([{...craft,driverSlot:null,power:.4,condition:'uncontrolled'}],[0,9,0]);
 assert.equal(mock.aircraftNodes.get('helicopter'),flightVoice,'unmanned aircraft fades the existing spatial voice');
 assert.ok(flightVoice.level.gain.value<piloted);
 mock.aircraft([{...craft,power:0,condition:'exploded'}],[0,9,0]);
 assert.equal(mock.aircraftNodes.size,0,'no engine audio on destroyed aircraft');
}
console.log('Aircraft engine fade after jump and silence on impact verified');
