// Fictional game sound design; no microphone or remote service.
// Original German "Hallo!" synthesized offline with eSpeak, encoded as 16 kHz MP3.
// No voice recording from the television series and no remote TTS request.
export const HELLO_MP3='SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYxLjcuMTAzAAAAAAAAAAAAAAD/8yjEAAw4noSzQRgABCCn//gAMYxjGMbL0REKgAAgIAgc8oGIIBh+X//BA5B8Hz/E7/1g+//6wfNfqBD4PgFl3xOP/8/+3jf/8yjECg9YnsDLgTAAtGc9RjELwFZTyhkMNCIUdqbv6Nd8nYh7SgeYuLlxKccgpzAZhAvTCISdNfxoulXKIbc5NWeIiM3HgFP/8yjEBw7I3wr52EgCvLa8E6KWPKpgZbEXnnFM5FKIBR7dqgquXF//DDPqMfr+My4b26h/0Ga4bFZSLbAC///4xCp4MOJiOJz/8yjEBg3o2tiqO9jgSrFQm0Fr0GHqTZZTnWfkfZQ7w7cmWNmicxrycnWnHf//4IhUHgCTM/2AAWA4mA5BSFVNquAgLhsHntr/8yjECQ7JmtoaCwoeg6zrJfkdAKFz7zBTKMv9rqqssH1xEW1LobGAZ5xX9Df////peWWzipn6WmXGjxo9Ow0quRgowMGjnHX/8yjECA6Izr1UE9AMBOiEnwtZLrl/JuCKnkm1AsDY7yrrv330m8sfXTjihYf///nRQCAbIa3lxrLblSE1ILfVmaGvYhu3UHz/8yjECA2pwswAYAVIrCcsH5eNSoO8CylJvix9g8WdA6ZwMW+ct8zMz++p3IQjs4hUBvZ4d5BZw8rmlULEBuugVKAMSk4cG83/8yjEDA1IjvW8CbBmlx8XgiDbEceXJmDvtUKkDcN1AQISNLpXcX///7biJsJnDAu4gwHmf/dVxJAEAOQGwAE3FfTHOruSbhz/8yjEEQ0YjuJ3TDAAFrFLyclWY3mD7EglxVWCUblm///+YLhVovlRRQhN/8q86JFqa1zLijEpUUpkS3m8LECeGKRKCElC+DD/8yjEFxMB0sABj2gAQK0JaSwW4lRxEIK0LSSqAfxklBYW4Sou//////6mT+Ykz1mpju5stHSe5eO81UtRkItAb+oB4ApZERD/8yjEBgyYhmwVyTAAqJkSJFlSlJEFgDACJVhUTTIQCgBACAlmkSJENVgq7K///WGhEDP5bBrLf4NVTEFNRTMuMTAwVVVVVVX/8yjEDgAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8yjESQAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8yjEhAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8yjEvwAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=';
const clamp=v=>Math.max(0,Math.min(1,Number.isFinite(+v)?+v:.55));
function rand(seed){return()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296*2-1;};}
export function rainLoopWave(rate){
  const count=Math.ceil(rate*4),fade=Math.max(1,Math.ceil(rate*.13)),raw=new Float32Array(count+fade),noise=rand(53941);
  let low=0,mid=0;const slow=1-Math.exp(-2*Math.PI*170/rate),fast=1-Math.exp(-2*Math.PI*2300/rate);
  for(let i=0;i<raw.length;i++){
    const n=noise();low+=(n-low)*slow;mid+=(n-mid)*fast;
    raw[i]=(.21*(n-mid)+.42*mid+.22*low)*(.88+.12*Math.sin(2*Math.PI*i/(rate*2.7)));
  }
  const wave=new Float32Array(count);
  for(let i=0;i<count;i++){
    const t=Math.max(0,(i-(count-fade))/fade);
    wave[i]=raw[i+fade]*(1-t)+(t>0?raw[i-count+fade]*t:0);
  }
  return wave;
}
export function soundWave(kind,rate,variant=0){
  const duration={shot:.32,click:.07,reload:.15,impact:.19,phone:.10,door:.44,thunder:3.2,explosion:1.75,gearshift:.19,'crash-metal':.92,'crash-stone':.76,'crash-wood':1.10,'crash-glass':.70,'repair-hammer':.23}[kind]||.1;
  const out=new Float32Array(Math.ceil(rate*duration)),noise=rand(7641+variant*7919+kind.length*71);let low=0,rumble=0,bass=0;
  for(let i=0;i<out.length;i++){
    const t=i/rate,n=noise();low=.86*low+.14*n;let v;
    if(kind==='shot')v=(.56*n*Math.exp(-t*72)+.61*low*Math.exp(-t*18)+.25*Math.sin(2*Math.PI*(85+variant*8)*t)*Math.exp(-t*32));
    else if(kind==='explosion'){
      rumble+=(n-rumble)*.025;bass+=(n-bass)*.004;
      v=.67*n*Math.exp(-t*48)+.82*low*Math.exp(-t*12)+1.6*rumble*Math.exp(-t*3.1)+1.8*bass*Math.exp(-t*1.9)+.36*Math.sin(2*Math.PI*46*t)*Math.exp(-t*8);
    }
    else if(kind==='thunder'){
      rumble+=(n-rumble)*(1-Math.exp(-2*Math.PI*110/rate));bass+=(n-bass)*(1-Math.exp(-2*Math.PI*34/rate));
      const attack=Math.min(1,t/.075),decay=Math.exp(-t*.95),roll=.65+.35*Math.sin(t*9+variant*.9)**2;
      v=attack*decay*(rumble*1.6+bass*1.8)*roll+.26*(n-low)*Math.exp(-Math.abs(t-.10)*18)+.10*low*Math.exp(-Math.abs(t-.67)*9);
    }
    else if(kind==='gearshift')v=(.36*low+.17*Math.sin(2*Math.PI*114*t))*Math.exp(-t*35)+.12*(n-low)*Math.exp(-Math.abs(t-.045)*75);
    else if(kind==='reload')v=(.48*(n-low)+.16*Math.sin(2*Math.PI*870*t))*Math.exp(-t*36)+.17*low*Math.exp(-Math.abs(t-.065)*110);
    else if(kind.startsWith('crash-')){
      rumble+=(n-rumble)*.035;bass+=(n-bass)*.009;
      const body=(.85*rumble+1.25*bass)*Math.exp(-t*12)+.25*Math.sin(2*Math.PI*(57+variant*9)*t)*Math.exp(-t*19);
      const rattle=.18*(n-low)*(Math.exp(-Math.abs(t-.09)*42)+.45*Math.exp(-Math.abs(t-.24)*28));
      if(kind==='crash-metal')v=body+.57*(n-low)*Math.exp(-t*24)+rattle+.19*Math.sin(2*Math.PI*(387+variant*61)*t)*Math.exp(-t*8)+.11*Math.sin(2*Math.PI*921*t)*Math.exp(-t*14);
      else if(kind==='crash-wood')v=body+.47*(n-low)*(Math.exp(-t*32)+.52*Math.exp(-Math.abs(t-.13)*58)+.35*Math.exp(-Math.abs(t-.35)*34))+.22*low*Math.exp(-t*4)*Math.sin(8*t)**2;
      else if(kind==='crash-glass')v=body*.6+.56*(n-low)*(Math.exp(-t*19)+.30*Math.exp(-Math.abs(t-.15)*24))+.17*Math.sin(2*Math.PI*(1740+variant*160)*t)*Math.exp(-t*10)+rattle;
      else v=body+.42*low*Math.exp(-t*9)+.32*(n-low)*Math.exp(-t*21)+rattle;
    }
    else if(kind==='repair-hammer')v=(.51*low+.26*Math.sin(2*Math.PI*(213+variant*29)*t)+.14*(n-low))*Math.exp(-t*35);
    else if(kind==='impact')v=(.45*low+.22*n)*Math.exp(-t*27);
    else if(kind==='door')v=(.24*low+.10*Math.sin(2*Math.PI*(118+30*t)*t))*Math.sin(Math.PI*t/duration)*Math.exp(-t*2);
    else if(kind==='phone')v=.19*Math.sin(2*Math.PI*(660+variant*90)*t)*Math.exp(-t*47);
    else v=(.37*n+.11*Math.sin(2*Math.PI*1200*t))*Math.exp(-t*86);
    const envelope=Math.min(1,t/.001,(duration-t)/.012);
    // Explicit positive zero at silent envelope boundaries: negative noise
    // multiplied by zero would otherwise store -0 in the Float32Array.
    out[i]=envelope===0?0:Math.max(-.85,Math.min(.85,v))*envelope;
  }return out;
}
// Original procedural engine timbres, not recordings or claimed specifications
// of the real cars. The server supplies gearbox RPM, load and tire slip.
const ENGINE_VOICES={
 'grand-tourer':{pulses:3,body:.68,edge:.42,idle:850,red:6500},
 'muscle-coupe':{pulses:4,body:1,edge:.26,idle:780,red:6200},
 'luxury-suv':{pulses:3,body:.82,edge:.22,idle:750,red:5700},
 'mid-engine-supercar':{pulses:5,body:.47,edge:.88,idle:950,red:7800},
 'boxy-off-roader':{pulses:2,body:.93,edge:.33,idle:800,red:5200}
};
export function engineSoundParameters(row={},throttle=0){
 const voice=ENGINE_VOICES[row.assetModel]||ENGINE_VOICES['grand-tourer'];
 const speed=Math.max(0,Math.min(32,Math.abs(Number(row.speed)||0)));
 const rpm=Math.max(voice.idle,Math.min(voice.red,Number(row.rpm)||voice.idle+speed*155));
 const rev=clamp((rpm-voice.idle)/(voice.red-voice.idle));
 const load=clamp(Number.isFinite(row.engineLoad)?row.engineLoad:Math.abs(throttle));
 const shift=clamp((row.shiftLeft||0)/.23),slip=clamp(row.slip||0);
 const hz=rpm*voice.pulses/60;
 return {frequency:hz,sub:hz*.5,cutoff:230+rev*1450+load*1100*voice.edge,
  mainGain:(.055+.125*load+.065*rev)*(1-.42*shift),
  subGain:(.055+.095*load)*voice.body*(1-.38*shift),
  roadGain:Math.min(.11,speed/30*.11),roadCutoff:260+speed*36,
  skidGain:slip*slip*Math.min(1,speed/5)*.11,skidFrequency:1450+speed*38,
  body:voice.body,edge:voice.edge};
}
// The CC0 recording layers share one source recording at different pitches.
 // These are tuning reference bands, not measured engine RPM.
export function recordedEngineMix(row={}){
 const voice=ENGINE_VOICES[row.assetModel]||ENGINE_VOICES['grand-tourer'];
 const rpm=Math.max(voice.idle,Math.min(voice.red,Number(row.rpm)||voice.idle));
 const rev=clamp((rpm-voice.idle)/(voice.red-voice.idle)),load=clamp(row.engineLoad||0),shift=clamp((row.shiftLeft||0)/.23);
 const centers=[0,.48,1],shape=centers.map(c=>Math.max(0,1-Math.abs(rev-c)/.52));
 const sum=shape.reduce((a,b)=>a+b,0)||1,character=voice.body*.15+voice.edge*.1;
 return centers.map((c,i)=>({rate:Math.max(.60,Math.min(2.30,(.82+rev*1.55)/(1+c*.85)*(1+character))),
  gain:shape[i]/sum*(.18+.16*load+.06*rev)*(1-.48*shift)}));
}
export function engineNoiseWave(rate){
 const n=Math.max(2,Math.floor(rate*2)),wave=new Float32Array(n),noise=rand(47191);let slow=0;
 for(let i=0;i<n;i++){const v=noise();slow+=(v-slow)*.16;wave[i]=.46*v+.54*slow;}
 const fade=Math.min(Math.floor(n/4),Math.ceil(rate*.025));
 for(let i=0;i<fade;i++){const t=i/fade,v=wave[i]*t+wave[n-fade+i]*(1-t);wave[i]=v;wave[n-fade+i]=v;}
 return wave;
}
export class GameAudio {
  constructor(){this.ctx=null;this.buffers=new Map();this.sources=new Set();this.enabled=true;this.volume=.55;this.variant=0;try{const saved=JSON.parse(localStorage.getItem('sl_audio_v1')||'null');if(saved){this.enabled=saved.enabled!==false;this.volume=clamp(saved.volume);}}catch{}}
  configure(enabled,volume){this.enabled=!!enabled;this.volume=clamp(volume);try{localStorage.setItem('sl_audio_v1',JSON.stringify({enabled:this.enabled,volume:this.volume}));}catch{}this.applyVolume();if(!this.enabled)this.stopAll();}
  applyVolume(){if(this.master)this.master.gain.setTargetAtTime(this.enabled?this.volume*.55:0,this.ctx.currentTime,.02);}
  async unlock(){try{if(!this.ctx){const C=globalThis.AudioContext||globalThis.webkitAudioContext;if(!C)return false;this.ctx=new C();const c=this.ctx;this.master=c.createGain();this.master.gain.value=this.enabled?this.volume*.55:0;const limiter=c.createDynamicsCompressor();limiter.threshold.value=-19;limiter.knee.value=14;limiter.ratio.value=12;limiter.attack.value=.003;limiter.release.value=.18;this.master.connect(limiter).connect(c.destination);this.reverb=c.createConvolver();const ir=c.createBuffer(2,Math.ceil(c.sampleRate*.37),c.sampleRate);for(let ch=0;ch<2;ch++){const a=ir.getChannelData(ch),r=rand(1105+ch*71);for(let i=0;i<a.length;i++)a[i]=r()*Math.pow(1-i/a.length,3)*.21;}this.reverb.buffer=ir;const wet=c.createGain();wet.gain.value=.18;this.reverb.connect(wet).connect(this.master);
      const bytes=Uint8Array.from(atob(HELLO_MP3),v=>v.charCodeAt(0));
      this.greetingReady=c.decodeAudioData(bytes.buffer).then(buffer=>{this.buffers.set('greeting:0',buffer);return true;}).catch(()=>false);
    }if(this.ctx.state!=='running')await this.ctx.resume();return this.ctx.state==='running';}catch{return false;}}
  listener(eye,dir){const l=this.ctx?.listener;if(!l)return;try{if(l.positionX){l.positionX.value=eye[0];l.positionY.value=eye[1];l.positionZ.value=eye[2];l.forwardX.value=dir[0];l.forwardY.value=dir[1];l.forwardZ.value=dir[2];l.upX.value=0;l.upY.value=1;l.upZ.value=0;}else{l.setPosition(...eye);l.setOrientation(...dir,0,1,0);}}catch{}}
  play(kind,position=null,variant=null,gain=1){const c=this.ctx;if(!this.enabled||!c||c.state!=='running'||this.sources.size>=28)return false;try{const v=kind==='greeting'?0:(variant??this.variant++%4),key=kind+':'+v;let buffer=this.buffers.get(key);if(kind==='greeting'&&!buffer)return false;if(!buffer){const wave=soundWave(kind,c.sampleRate,v);buffer=c.createBuffer(1,wave.length,c.sampleRate);buffer.copyToChannel(wave,0);this.buffers.set(key,buffer);}const source=c.createBufferSource(),level=c.createGain();source.buffer=buffer;level.gain.value=(kind==='greeting'?1.5:kind==='shot'?.82:kind==='impact'?.48:kind==='thunder'?.82:kind==='explosion'?1.1:.55)*clamp(gain);source.connect(level);let node=level,panner=null;if(position&&position.every(Number.isFinite)&&c.createPanner){panner=c.createPanner();panner.panningModel='HRTF';panner.distanceModel='inverse';panner.refDistance=kind==='explosion'?7:kind.startsWith('crash-')?4:1.2;panner.maxDistance=kind==='explosion'?100:kind.startsWith('crash-')?85:20;panner.rolloffFactor=.8;if(panner.positionX){panner.positionX.value=position[0];panner.positionY.value=position[1];panner.positionZ.value=position[2];}else panner.setPosition(...position);level.connect(panner);node=panner;}node.connect(this.master);if(kind==='shot'||kind==='impact'||kind==='door'||kind==='explosion'||kind.startsWith('crash-'))node.connect(this.reverb);this.sources.add(source);source.onended=()=>{this.sources.delete(source);source.disconnect();level.disconnect();panner?.disconnect();};source.start();return true;}catch{return false;}}
  weather(rain,sheltered=false,thunder=false){
    const c=this.ctx;if(!this.enabled||!c||c.state!=='running'){this.stopWeather();return;}
    const intensity=clamp(rain);if(thunder)this.play('thunder',null,null,sheltered?.46:.85);
    if(intensity<.008){this.stopWeather();return;}
    try{
      if(!this.rainNodes){
        const key='weather:rain';let buffer=this.buffers.get(key);
        if(!buffer){const wave=rainLoopWave(c.sampleRate);buffer=c.createBuffer(1,wave.length,c.sampleRate);buffer.copyToChannel(wave,0);this.buffers.set(key,buffer);}
        const source=c.createBufferSource(),filter=c.createBiquadFilter(),level=c.createGain();
        source.buffer=buffer;source.loop=true;filter.type='lowpass';filter.frequency.value=sheltered?720:5800;level.gain.value=0;
        source.connect(filter);filter.connect(level);level.connect(this.master);
        this.rainNodes={source,filter,level};source.start();
      }
      const {filter,level}=this.rainNodes;
      level.gain.setTargetAtTime(intensity*(sheltered?.16:.68),c.currentTime,.25);
      filter.frequency.setTargetAtTime(sheltered?720:5800,c.currentTime,.25);
    }catch{this.stopWeather();}
  }
  stopWeather(){const nodes=this.rainNodes;if(!nodes)return;this.rainNodes=null;try{nodes.source.stop();}catch{}for(const node of Object.values(nodes))try{node.disconnect();}catch{}}
  loadEngineRecordings(){
    if(this.recordingReady)return this.recordingReady;
    const c=this.ctx;if(!c||typeof fetch!=='function')return Promise.resolve([]);
    this.recordingReady=Promise.all(['low','mid','high'].map(async name=>{
      try{
        const r=await fetch('/assets/vehicle-audio/engine-'+name+'.wav',{cache:'force-cache'});
        if(!r.ok)return null;const bytes=await r.arrayBuffer();if(bytes.byteLength>1500000)return null;
        const buffer=await c.decodeAudioData(bytes);
        if(buffer.duration<.10||buffer.duration>12)return null;
        return {name,buffer};
      }catch{return null;}
    })).then(rows=>{this.engineRecordings=rows;return rows;});
    return this.recordingReady;
  }
  engine(row,throttle=0){
    const c=this.ctx;if(!this.enabled||!c||c.state!=='running'){this.stopEngine();return;}
    if(typeof row==='number')row={speed:row};
    if(!row||row.rpm===0){this.stopEngine();return;}
    try{
      const tone=engineSoundParameters(row,throttle);
      if(!this.recordingReady)this.loadEngineRecordings();
      if(this.engineNodes&&this.engineNodes.identity!==String(row.id||'own')+':'+String(row.assetModel||''))this.stopEngine();
      if(!this.engineNodes){
        const main=c.createOscillator(),sub=c.createOscillator(),noise=c.createBufferSource(),filter=c.createBiquadFilter(),low=c.createBiquadFilter(),road=c.createBiquadFilter(),skid=c.createBiquadFilter();
        const level=c.createGain(),bass=c.createGain(),roadLevel=c.createGain(),skidLevel=c.createGain();
        // Pulse harmonics create an exhaust note rather than a single sawtooth.
        const real=new Float32Array(13),imag=new Float32Array(13);
        for(let i=1;i<13;i++)imag[i]=Math.sin(i*Math.PI*.31)/i*(1+tone.edge*(i%2?.5:0));
        main.setPeriodicWave(c.createPeriodicWave(real,imag));sub.type='triangle';
        main.frequency.value=tone.frequency;sub.frequency.value=tone.sub;
        filter.type='lowpass';filter.frequency.value=tone.cutoff;filter.Q.value=.75;
        low.type='lowpass';low.frequency.value=240;road.type='lowpass';road.frequency.value=tone.roadCutoff;
        skid.type='bandpass';skid.frequency.value=tone.skidFrequency;skid.Q.value=1.1;
        for(const g of [level,bass,roadLevel,skidLevel])g.gain.value=0;
        const key='engine:noise';let buffer=this.buffers.get(key);
        if(!buffer){const wave=engineNoiseWave(c.sampleRate);buffer=c.createBuffer(1,wave.length,c.sampleRate);buffer.copyToChannel(wave,0);this.buffers.set(key,buffer);}
        noise.buffer=buffer;noise.loop=true;
        main.connect(filter).connect(level).connect(this.master);sub.connect(low).connect(bass).connect(this.master);
        noise.connect(road).connect(roadLevel).connect(this.master);noise.connect(skid).connect(skidLevel).connect(this.master);
        const nodes=[main,sub,noise,filter,low,road,skid,level,bass,roadLevel,skidLevel];
        this.engineNodes={main,sub,noise,filter,low,road,skid,level,bass,roadLevel,skidLevel,nodes,
          identity:String(row.id||'own')+':'+String(row.assetModel||''),last:-Infinity,shiftSeq:row.shiftSeq??0,recordings:[]};
        main.start();sub.start();noise.start();
      }
      const n=this.engineNodes,now=c.currentTime;
      if(this.engineRecordings?.some(Boolean)&&!n.recordings.length){
        this.engineRecordings.forEach((entry,index)=>{if(!entry)return;
          const source=c.createBufferSource(),gain=c.createGain();source.buffer=entry.buffer;source.loop=true;gain.gain.value=0;
          source.connect(gain).connect(this.master);source.start();n.nodes.push(source,gain);n.recordings.push({source,gain,index});
        });
      }
      if(row.shiftSeq!=null&&row.shiftSeq!==n.shiftSeq){if(row.shiftSeq>n.shiftSeq)this.play('gearshift',null,0,.60);n.shiftSeq=row.shiftSeq;}
      if(now-n.last<.035)return;n.last=now;
      const smooth=(param,value,time=.075)=>param.setTargetAtTime(value,now,time);
      smooth(n.main.frequency,tone.frequency,.045);smooth(n.sub.frequency,tone.sub,.055);
      smooth(n.filter.frequency,tone.cutoff);smooth(n.low.frequency,180+tone.frequency*.8,.12);
      const mix=recordedEngineMix(row),desired=mix.reduce((a,b)=>a+b.gain,0),weights=n.recordings.map(r=>mix[r.index].gain),total=weights.reduce((a,b)=>a+b,0);
      const available=!!n.recordings.length;
      for(const r of n.recordings){const v=mix[r.index];smooth(r.source.playbackRate,v.rate,.055);smooth(r.gain.gain,total>.001?v.gain/total*desired:desired/n.recordings.length,.095);}
      smooth(n.level.gain,tone.mainGain*(available?.28:1));smooth(n.bass.gain,tone.subGain*(available?.48:1));
      smooth(n.road.frequency,tone.roadCutoff,.13);smooth(n.roadLevel.gain,tone.roadGain,.13);
      smooth(n.skid.frequency,tone.skidFrequency,.10);smooth(n.skidLevel.gain,tone.skidGain,.10);
    }catch{this.stopEngine();}
  }
  stopEngine(){const n=this.engineNodes;if(!n)return;this.engineNodes=null;for(const source of [n.main,n.sub,n.noise,...(n.recordings||[]).map(r=>r.source)])try{source.stop();}catch{}for(const node of n.nodes)try{node.disconnect();}catch{}}
  stopAll(){this.stopWeather();this.stopEngine();for(const s of [...this.sources]){try{s.stop();}catch{}}}
}
