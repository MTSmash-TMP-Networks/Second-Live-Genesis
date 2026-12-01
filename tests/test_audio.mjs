import assert from 'node:assert/strict';
import { GameAudio,soundWave,engineSoundParameters,engineNoiseWave,recordedEngineMix } from '../web/audio.js';
for(const kind of ['shot','reload','click','impact','phone','door','explosion','gearshift','crash-metal','crash-stone','crash-wood','crash-glass','repair-hammer']){const a=soundWave(kind,48000);assert.ok(a.length>0);assert.ok(a.every(v=>Number.isFinite(v)&&Math.abs(v)<=.850001));assert.ok(a.some(v=>Math.abs(v)>.001));assert.ok(a[0]===0);}
const audio=new GameAudio();assert.equal(audio.play('shot'),false);assert.equal(await audio.unlock(),false);audio.configure(false,5);assert.equal(audio.volume,1);assert.equal(audio.enabled,false);console.log('Sound samples, volume clamp and unavailable audio fallback OK');

const idle=engineSoundParameters({rpm:850,speed:0,engineLoad:0,assetModel:'grand-tourer'}),rev=engineSoundParameters({rpm:6000,speed:20,engineLoad:1,assetModel:'grand-tourer'});
assert.ok(rev.frequency>idle.frequency*5&&rev.mainGain>idle.mainGain&&rev.roadGain>0);
const shifted=engineSoundParameters({rpm:3800,speed:20,engineLoad:.2,shiftLeft:.23,assetModel:'grand-tourer'});
assert.ok(shifted.frequency<rev.frequency&&shifted.mainGain<rev.mainGain);
assert.ok(engineSoundParameters({rpm:6000,speed:20,engineLoad:1,assetModel:'mid-engine-supercar'}).frequency!==rev.frequency);
assert.ok(engineSoundParameters({rpm:3500,speed:14,slip:.9}).skidGain>0);
assert.ok(engineNoiseWave(48000).every(v=>Number.isFinite(v)&&Math.abs(v)<=1));
console.log('RPM and load dependent engine voices, shift drop, road and skid audio verified');

const mixIdle=recordedEngineMix({rpm:850,engineLoad:0}),mixHigh=recordedEngineMix({rpm:6300,engineLoad:1});
assert.ok(mixIdle[0].gain>mixIdle[2].gain&&mixHigh[2].gain>mixHigh[0].gain);
assert.ok(mixHigh.every(v=>Number.isFinite(v.rate)&&v.rate>=.6&&v.rate<=2.3));
assert.ok(recordedEngineMix({rpm:6300,engineLoad:1,shiftLeft:.23})[2].gain<mixHigh[2].gain);
assert.ok(soundWave('crash-metal',48000).length!==soundWave('crash-wood',48000).length);
console.log('Recorded engine crossfade and material-dependent crash effects verified');
