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
// A low pump note under the rushing jet. Crossfade the noise over the
// loop seam so a long press doesn't sound like a repeating short burst.
export function waterJetWave(rate){
 const n=2*rate,fade=Math.round(.12*rate),samples=new Float32Array(n+fade);
 const noise=rand(140112);
 let body=0,air=0;
 for(let i=0;i<samples.length;i++){
  const t=i/rate,n=noise();
  body+=(n-body)*.095;air+=(n-air)*.69;
  samples[i]=.53*body+.32*air+.13*Math.sin(2*Math.PI*114*t+.24*Math.sin(4*Math.PI*t));
 }
 for(let i=0;i<fade;i++)samples[n+i]+=(samples[i]-samples[n+i])*i/fade;
 return samples.subarray(fade);
}
// Two alternating emergency tones, reserved for emergency vehicles.
export function sirenLoopWave(rate,medical,police=false,fire=false){
 if(!medical&&!police&&!fire)return new Float32Array(0);
 const half=Math.round(rate*(fire?.53:police?.38:.48)),wave=new Float32Array(2*half);
 const low=fire?392:police?495:435;
 for(let i=0;i<wave.length;i++){
  const t=(i%half)/rate,f=i<half?low:low*4/3;
  const envelope=Math.min(1,t/.016,(half-1-i%half)/(rate*.032));
  const phase=2*Math.PI*f*t;
  wave[i]=envelope*(.56*Math.sin(phase)+.25*Math.sin(2*phase)+.12*Math.sin(3*phase)+.05*Math.sin(5*phase));
 }
 return wave;
}
// A pair of vibrating diaphragms sounds together for as long as the
// driver presses the horn. Frequencies are multiples of 4 Hz for a
// seamless quarter-second loop. Larger trumpets have a stronger rasp.
const HORNS={
 fire:[244,312,1.05],
 car:[412,512,.38],taxi:[452,560,.55],suv:[364,452,.47],
 sport:[440,544,.31],muscle:[344,428,.64],police:[400,492,.49],
 ambulance:[328,416,.58],truck:[268,340,.92],excavator:[312,320,.82]
};
function hornType(row){
 if(row.assetModel==='road-truck'||row.id==='tow-service'||row.kind==='tow-service'||row.assetModel==='tow-truck')return 'truck';
 if(row.id==='ambulance'||row.kind==='ambulance')return 'ambulance';
 if(row.fireEngine)return 'fire';
 if(row.police)return 'police';
 if(row.kind==='taxi')return 'taxi';
 if(row.kind==='tank'||row.kind==='excavator'||row.assetModel==='construction-excavator')return 'excavator';
 if(row.kind==='suv'||row.assetModel==='boxy-off-roader'||row.assetModel==='luxury-suv')return 'suv';
 if(row.assetModel==='mid-engine-supercar')return 'sport';
 if(['muscle-coupe','mustang-fastback'].includes(row.assetModel))return 'muscle';
 return 'car';
}
export function hornLoopWave(rate,row={}){
 const [a,b,edge]=HORNS[hornType(row)],n=Math.round(rate/4),wave=new Float32Array(n);
 // Tabulate the harmonics once, so the first press stays inexpensive.
 const noise=rand(a*31+b),table=new Float32Array(257);
 for(let i=0;i<=256;i++){
  const p=2*Math.PI*i/256;
  table[i]=.34*Math.sin(p)+.20*Math.sin(2*p+.3)+edge*(.22*Math.sin(3*p-.6)+
   .13*Math.sin(4*p)+.09*Math.sin(5*p+.5)+.055*Math.sin(7*p));
 }
 function reed(phase){
  const j=Math.floor(phase),k=j&255;
  return table[k]+(table[k+1]-table[k])*(phase-j);
 }
 for(let i=0;i<n;i++){
  const t=i/n,wobble=1.6*Math.sin(2*Math.PI*t);
  const v=reed(t*64*a+wobble)+.86*reed(t*64*b-wobble+21);
  wave[i]=.87*Math.tanh(v*1.35)+edge*.018*noise()*Math.sin(Math.PI*t);
 }
 return wave;
}
function hornPowered(row){
 return row?.id&&(row.hp??100)>0&&!row.towed&&row.fireRemaining==null&&
  !['burning','sinking','submerged','flooded','exploded'].includes(row.condition);
}
export function soundWave(kind,rate,variant=0){
  const duration={swim:.62,shot:variant===4?.54:.32,swing:variant?.38:.21,'body-hit':.24,click:.07,reload:.15,impact:.19,phone:.10,sms:.74,door:.44,thunder:3.2,explosion:1.75,gearshift:.19,'crash-metal':.92,'crash-stone':.76,'crash-wood':1.10,'crash-glass':.70,'crash-fence':.72,'crash-tire':.55,'crash-air':1.25,'repair-hammer':.23}[kind]||.1;
  const out=new Float32Array(Math.ceil(rate*duration)),noise=rand(7641+variant*7919+kind.length*71);let low=0,rumble=0,bass=0;
  for(let i=0;i<out.length;i++){
    const t=i/rate,n=noise();low=.86*low+.14*n;let v;
    if(kind==='swim'){
      // Hand entry, airy pull and a short low wash on the recovery.
      rumble+=(low-rumble)*.043;
      const pull=.14+.018*variant;
      v=.61*low*Math.exp(-t*18)+(.62*rumble+.35*low+.04*n)*Math.exp(-((t-pull)**2)*44)
        +.28*rumble*Math.exp(-((t-.36)**2)*71);
    }else if(kind==='swing'){
      const peak=variant?.255:.105,swish=(t-peak)/(variant?.075:.047);
      rumble+=(low-rumble)*.032;
      v=.56*(low-rumble)*Math.exp(-swish*swish);
    }else if(kind==='body-hit'){
      const body=variant?72:105;
      v=.54*low*Math.exp(-t*26)+.44*Math.sin(2*Math.PI*(body-95*t)*t)*Math.exp(-t*28)+.26*n*Math.exp(-t*146);
    }else if(kind==='shot'&&variant===3){
      v=.67*n*Math.exp(-t*49)+.84*low*Math.exp(-t*15)+.37*Math.sin(2*Math.PI*(92-105*t)*t)*Math.exp(-t*24);
    }else if(kind==='shot'&&variant===4){
      rumble+=(n-rumble)*.038;
      v=.4*n*Math.exp(-t*93)+1.2*rumble*Math.exp(-t*5)+.52*(low-rumble)*Math.exp(-Math.abs(t-.09)*11);
    }else if(kind==='shot')v=(.56*n*Math.exp(-t*72)+.61*low*Math.exp(-t*18)+.25*Math.sin(2*Math.PI*(85+variant*8)*t)*Math.exp(-t*32));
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
      if(kind==='crash-air')v=.31*(n-low)*Math.exp(-t*3.4);
      else if(kind==='crash-tire')v=.65*(n-low)*Math.exp(-t*48)+.28*n*Math.exp(-t*6);
      else if(kind==='crash-fence')v=body*.35+rattle*2+.34*(n-low)*Math.exp(-t*16)+.28*Math.sin(2*Math.PI*630*t)*Math.exp(-t*11);
      else if(kind==='crash-metal')v=body+.57*(n-low)*Math.exp(-t*24)+rattle+.19*Math.sin(2*Math.PI*(387+variant*61)*t)*Math.exp(-t*8)+.11*Math.sin(2*Math.PI*921*t)*Math.exp(-t*14);
      else if(kind==='crash-wood')v=body+.47*(n-low)*(Math.exp(-t*32)+.52*Math.exp(-Math.abs(t-.13)*58)+.35*Math.exp(-Math.abs(t-.35)*34))+.22*low*Math.exp(-t*4)*Math.sin(8*t)**2;
      else if(kind==='crash-glass')v=body*.6+.56*(n-low)*(Math.exp(-t*19)+.30*Math.exp(-Math.abs(t-.15)*24))+.17*Math.sin(2*Math.PI*(1740+variant*160)*t)*Math.exp(-t*10)+rattle;
      else v=body+.42*low*Math.exp(-t*9)+.32*(n-low)*Math.exp(-t*21)+rattle;
    }
    else if(kind==='repair-hammer')v=(.51*low+.26*Math.sin(2*Math.PI*(213+variant*29)*t)+.14*(n-low))*Math.exp(-t*35);
    else if(kind==='impact')v=(.45*low+.22*n)*Math.exp(-t*27);
    else if(kind==='door')v=(.24*low+.10*Math.sin(2*Math.PI*(118+30*t)*t))*Math.sin(Math.PI*t/duration)*Math.exp(-t*2);
    else if(kind==='sms'){
      const a=t<.30?t:t-.35,frequency=t<.30?880:1174.66;
      v=a>=0&&a<.27?.24*(Math.sin(2*Math.PI*frequency*a)+.24*Math.sin(4*Math.PI*frequency*a))*Math.min(1,a/.018)*Math.exp(-a*9):0;
    }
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
 'road-truck':{pulses:3,body:1,edge:.18,idle:700,red:2900},
 'titan-x01':{pulses:4,body:1,edge:.14,idle:800,red:2500},
 'construction-excavator':{pulses:2,body:1,edge:.18,idle:800,red:2500},
 'grand-tourer':{pulses:3,body:.68,edge:.42,idle:850,red:6500},
 'muscle-coupe':{pulses:4,body:1,edge:.26,idle:780,red:6200},
 'mustang-fastback':{pulses:4,body:1,edge:.26,idle:780,red:6200},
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
// Four real recordings at distinct speed ranges when a full bank is
// available. Reference centres are game tuning, not measured source RPM.
export const ENGINE_BANDS=[0,.28,.62,1];
export function recordedEngineMix(row={},centers=ENGINE_BANDS,family='passenger',throttle=0){
 const voice=ENGINE_VOICES[row.assetModel]||ENGINE_VOICES['grand-tourer'];
 const speed=Math.max(0,Math.abs(Number(row.speed)||0));
 const rpm=Math.max(voice.idle,Math.min(voice.red,Number(row.rpm)||voice.idle+speed*155));
 const rev=clamp((rpm-voice.idle)/(voice.red-voice.idle));
 const load=clamp(Number.isFinite(row.engineLoad)?row.engineLoad:Math.abs(throttle));
 const shift=clamp((row.shiftLeft||0)/.23),gain=(.40+.39*load+.15*rev)*(1-.48*shift);
 if(centers.length===1){
  const rate=family==='truck'?1+rev*.75:family==='muscle'?1+rev*1.35:.68+rev*1.12;
  return [{rate,gain}];
 }
 let left=0;
 while(left<centers.length-2&&rev>centers[left+1])left++;
 const t=clamp((rev-centers[left])/(centers[left+1]-centers[left]));
 // Constant-power crossfade between adjacent samples only. Keep the
 // samples close to their original pitch instead of revving one loop 8x.
 return centers.map((center,i)=>({
  rate:Math.max(.70,Math.min(1.48,1+(rev-center)*1.25)),
  gain:gain*(i===left?Math.cos(t*Math.PI/2):i===left+1?Math.sin(t*Math.PI/2):0)
 }));
}
export function engineAudioCandidates(rows,eye,own,limit=4,retained=new Set()){
 if(!Array.isArray(eye)||!eye.every(Number.isFinite))return [];
 return rows.filter(r=>r&&r.id!==own&&r.rpm!==0&&(r.hp??100)>0&&!r.towed&&
  Array.isArray(r.position)&&r.position.length===3&&r.position.every(Number.isFinite))
  .map(row=>({row,distance:Math.hypot(...row.position.map((v,i)=>v-eye[i]))}))
  .filter(a=>a.distance<75).sort((a,b)=>(a.distance-(retained.has(a.row.id)?3:0))-(b.distance-(retained.has(b.row.id)?3:0)))
  .slice(0,limit);
}
export function engineNoiseWave(rate){
 const n=Math.max(2,Math.floor(rate*2)),wave=new Float32Array(n),noise=rand(47191);let slow=0;
 for(let i=0;i<n;i++){const v=noise();slow+=(v-slow)*.16;wave[i]=.46*v+.54*slow;}
 const fade=Math.min(Math.floor(n/4),Math.ceil(rate*.025));
 for(let i=0;i<fade;i++){const t=i/fade,v=wave[i]*t+wave[n-fade+i]*(1-t);wave[i]=v;wave[n-fade+i]=v;}
 return wave;
}
// Aircraft are independent of the optional road recordings. Synthesize one
// full-speed loop pair per airframe on first use, then vary playback in the
// audio graph. Match the three main blades, two tail blades at 4x shaft speed
// and two propeller blades at 3.8x from frontier_sites.js.
function flightBank(c,heli){
 const rate=12000,turns=heli?3:12,tau=2*Math.PI;
 const n=Math.round(rate*tau*turns/(28*(heli?1:3.8))),fade=270;
 const blades=new Float32Array(n+fade),engine=new Float32Array(n+fade);
 const noise=rand(heli?7407:5961),sin=Math.sin;
 let wash=0,air=0,exhaust=0;
 for(let i=0;i<blades.length;i++){
  const t=tau*i/n,shaft=t*turns,pass=shaft*(heli?3:2);
  const a=noise(),b=noise();
  wash+=(a-wash)*.105;air+=(a-air)*.39;exhaust+=(b-exhaust)*.23;
  // Pressure rises sharply under the leading edge and decays between
  // passes. Slightly different weights make each blade identifiable.
  const x=(i*turns*(heli?3:2)%n)/n*11,pulse=x*Math.exp(1-x)*(1+.11*sin(shaft+.42));
  if(heli){
   const tail=shaft*8,flutter=.09*sin(t*2)+.034*sin(t*8);
   blades[i]=(.29+.71*pulse)*(.32*sin(4*pass)+.21*sin(7*pass+.4)+.38*wash+.13*air)
     +.055*sin(3*tail+.3)+.069*sin(2*pass);
   engine[i]=.16*exhaust+.065*(b-exhaust)+.087*sin(86*t+flutter)
     +.043*sin(494*t+4*flutter)+.021*sin(934*t+7*flutter);
  }else{
   blades[i]=(.56+.44*pulse)*(.24*sin(pass)+.19*sin(2*pass+.7)+.42*wash+.18*air);
   // Piston firing pulses, intake rasp and a quieter gearbox harmonic.
   const crank=pass*2+.065*sin(shaft)+.04*sin(3*t);
   engine[i]=.265*sin(crank)+.151*sin(2*crank+.4)+.09*sin(3*crank+1.4)
     +.052*sin(5*crank)+.028*sin(11*crank)+(.22+.39*pulse)*exhaust;
  }
 }
 const buffers=[blades,engine].map(wave=>{
  for(let i=0;i<fade;i++)wave[n+i]+=(wave[i]-wave[n+i])*i/fade;
  const buffer=c.createBuffer(1,n,rate);buffer.copyToChannel(wave.subarray(fade),0);return buffer;
 });
 return {flight:true,buffers};
}

export class GameAudio {
  constructor(){this.ctx=null;this.buffers=new Map();this.sources=new Set();this.enabled=true;this.volume=.55;this.variant=0;try{const saved=JSON.parse(localStorage.getItem('sl_audio_v1')||'null');if(saved){this.enabled=saved.enabled!==false;if(Number.isFinite(saved.volume))this.volume=clamp(saved.volume);}}catch{}}
  configure(enabled,volume){this.enabled=!!enabled;this.volume=clamp(volume);try{localStorage.setItem('sl_audio_v1',JSON.stringify({enabled:this.enabled,volume:this.volume}));}catch{}this.applyVolume();if(!this.enabled)this.stopAll();else if(!this.volume)this.stopAircraft(false);}
  applyVolume(){if(this.master)this.master.gain.setTargetAtTime(this.enabled?this.volume*.55:0,this.ctx.currentTime,.02);}
  async unlock(){try{if(!this.ctx){const C=globalThis.AudioContext||globalThis.webkitAudioContext;if(!C)return false;this.ctx=new C();const c=this.ctx;this.master=c.createGain();this.master.gain.value=this.enabled?this.volume*.55:0;const limiter=c.createDynamicsCompressor();limiter.threshold.value=-19;limiter.knee.value=14;limiter.ratio.value=12;limiter.attack.value=.003;limiter.release.value=.18;this.master.connect(limiter).connect(c.destination);this.reverb=c.createConvolver();const ir=c.createBuffer(2,Math.ceil(c.sampleRate*.37),c.sampleRate);for(let ch=0;ch<2;ch++){const a=ir.getChannelData(ch),r=rand(1105+ch*71);for(let i=0;i<a.length;i++)a[i]=r()*Math.pow(1-i/a.length,3)*.21;}this.reverb.buffer=ir;const wet=c.createGain();wet.gain.value=.18;this.reverb.connect(wet).connect(this.master);
      const bytes=Uint8Array.from(atob(HELLO_MP3),v=>v.charCodeAt(0));
      this.greetingReady=c.decodeAudioData(bytes.buffer).then(buffer=>{this.buffers.set('greeting:0',buffer);return true;}).catch(()=>false);
    }if(this.ctx.state!=='running')await this.ctx.resume();if(this.ctx.state==='running'&&this.enabled&&!this.recordingReady)void this.loadEngineRecordings();return this.ctx.state==='running';}catch(error){this.audioError=String(error?.message||error).slice(0,120);return false;}}
  listener(eye,dir){const l=this.ctx?.listener;if(!l)return;try{if(l.positionX){l.positionX.value=eye[0];l.positionY.value=eye[1];l.positionZ.value=eye[2];l.forwardX.value=dir[0];l.forwardY.value=dir[1];l.forwardZ.value=dir[2];l.upX.value=0;l.upY.value=1;l.upZ.value=0;}else{l.setPosition(...eye);l.setOrientation(...dir,0,1,0);}}catch{}}
  play(kind,position=null,variant=null,gain=1){const c=this.ctx;if(!this.enabled||!c||c.state!=='running'||this.sources.size>=28)return false;try{const v=kind==='greeting'?0:(variant??this.variant++%4),key=kind+':'+v;let buffer=(kind==='crash-metal'&&gain>.65?this.impactRecordings?.get('crash-metal-heavy'):null)||this.impactRecordings?.get(kind)||this.buffers.get(key);if(kind==='greeting'&&!buffer)return false;if(!buffer){const wave=soundWave(kind,c.sampleRate,v);buffer=c.createBuffer(1,wave.length,c.sampleRate);buffer.copyToChannel(wave,0);this.buffers.set(key,buffer);}const source=c.createBufferSource(),level=c.createGain();source.buffer=buffer;if(kind.startsWith('crash-'))source.playbackRate.value=.88+.08*v+.07*(1-clamp(gain));level.gain.value=(kind==='greeting'?1.5:kind==='shot'?.82:kind==='impact'?.48:kind==='thunder'?.82:kind==='explosion'?1.1:.55)*clamp(gain);source.connect(level);let node=level,panner=null;if(position&&position.every(Number.isFinite)&&c.createPanner){panner=c.createPanner();panner.panningModel='HRTF';panner.distanceModel='inverse';panner.refDistance=kind==='shot'?8:kind==='explosion'?7:kind.startsWith('crash-')?4:1.2;panner.maxDistance=kind==='shot'?150:kind==='explosion'?100:kind.startsWith('crash-')?85:20;panner.rolloffFactor=.8;if(panner.positionX){panner.positionX.value=position[0];panner.positionY.value=position[1];panner.positionZ.value=position[2];}else panner.setPosition(...position);level.connect(panner);node=panner;}node.connect(this.master);if(kind==='shot'||kind==='impact'||kind==='door'||kind==='explosion'||kind.startsWith('crash-'))node.connect(this.reverb);this.sources.add(source);source.onended=()=>{this.sources.delete(source);source.disconnect();level.disconnect();panner?.disconnect();};source.start();return true;}catch{return false;}}
  weather(rain,sheltered=false,thunder=false,snow=0,wind=0){
    const c=this.ctx;if(!this.enabled||!c||c.state!=='running'){this.stopWeather();return;}
    // Use the existing noise loop for soft wind. Blend the filter through
    // sleet without starting a second audio source or replaying thunder.
    const breeze=clamp(snow)*(.18+.34*clamp(wind));
    const intensity=clamp(rain+breeze),cutoff=sheltered?520:5800-4950*breeze/Math.max(.001,rain+breeze);
    if(thunder)this.play('thunder',null,null,sheltered?.46:.85);
    if(intensity<.008){this.stopWeather();return;}
    try{
      if(!this.rainNodes){
        const key='weather:rain';let buffer=this.buffers.get(key);
        if(!buffer){const wave=rainLoopWave(c.sampleRate);buffer=c.createBuffer(1,wave.length,c.sampleRate);buffer.copyToChannel(wave,0);this.buffers.set(key,buffer);}
        const source=c.createBufferSource(),filter=c.createBiquadFilter(),level=c.createGain();
        source.buffer=buffer;source.loop=true;filter.type='lowpass';filter.frequency.value=cutoff;level.gain.value=0;
        source.connect(filter);filter.connect(level);level.connect(this.master);
        this.rainNodes={source,filter,level};source.start();
      }
      const {filter,level}=this.rainNodes;
      level.gain.setTargetAtTime(intensity*(sheltered?.16:.68),c.currentTime,.25);
      filter.frequency.setTargetAtTime(cutoff,c.currentTime,.25);
    }catch{this.stopWeather();}
  }
  stopWeather(){const nodes=this.rainNodes;if(!nodes)return;this.rainNodes=null;try{nodes.source.stop();}catch{}for(const node of Object.values(nodes))try{node.disconnect();}catch{}}
  loadEngineRecordings(){
    if(this.recordingReady)return this.recordingReady;
    const c=this.ctx;if(!c||typeof fetch!=='function'||Date.now()<(this.recordingRetryAt||0))return Promise.resolve([]);
    this.recordingStatus='lädt';
    const expected=new Set(['driving','tyre','muscle','truck','crash-metal','crash-metal-heavy','crash-stone','crash-wood','crash-glass','crash-fence','crash-tire','crash-air',...['inside','outside'].flatMap(p=>['idle','low','mid','high'].map(b=>p+'-'+b))]);
    this.recordingReady=(async()=>{
      const request=async(url,options)=>{
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
        try{
          const response=await fetch(url,{...options,signal:controller.signal});
          if(!response.ok)throw Error('Audio HTTP '+response.status);
          return url.endsWith('.json')?await response.json():await response.arrayBuffer();
        }finally{clearTimeout(timer);}
      };
      const manifest=await request('/assets/vehicle-audio/manifest.json',{cache:'no-store'});
      if(manifest.format!=='vehicle-audio-v2'||!Array.isArray(manifest.assets)||manifest.assets.length>expected.size)throw Error('Invalid audio manifest');
      const rows=await Promise.all(manifest.assets.map(async entry=>{
        try{
          if(!expected.has(entry.name)||entry.file!==entry.name+'.wav'||!/^[a-f0-9]{64}$/.test(entry.sha256)||!Number.isInteger(entry.bytes)||entry.bytes<44||entry.bytes>1500000)return null;
          const bytes=await request('/assets/vehicle-audio/'+entry.file+'?v='+entry.sha256.slice(0,16),{cache:'force-cache'});
          if(bytes.byteLength!==entry.bytes)return null;
          const buffer=await c.decodeAudioData(bytes);
          if(buffer.numberOfChannels!==1||buffer.duration<.25||buffer.duration>6)return null;
          return {name:entry.name,buffer};
        }catch{return null;}
      }));
      this.engineRecordings=rows.filter(Boolean);
      const samples=new Map(this.engineRecordings.map(a=>[a.name,a.buffer]));
      this.impactRecordings=new Map([...samples].filter(([name])=>name.startsWith('crash-')));
      const banks={};
      for(const p of ['inside','outside']){
        const buffers=['idle','low','mid','high'].map(b=>samples.get(p+'-'+b));
        if(buffers.every(Boolean))banks[p]={name:p,buffers,centers:ENGINE_BANDS,family:'passenger'};
      }
      for(const name of ['driving','muscle','truck']){
        if(samples.has(name))banks[name]={name,buffers:[samples.get(name)],centers:[0],family:name};
      }
      if(!Object.keys(banks).length)throw Error('No recorded engine audio decoded');
      this.engineBanks=banks;this.tyreRecording=samples.get('tyre');this.audioError='';
      this.recordingStatus=['innen '+(banks.inside?'4/4':'Ersatzaufnahme'),'außen '+(banks.outside?'4/4':'Ersatzaufnahme'),banks.muscle?'Muscle':'',banks.truck?'LKW':''].filter(Boolean).join(' | ');
      return this.engineRecordings;
    })().catch(error=>{
      this.recordingStatus='Aufnahmen fehlen – erneuter Versuch';this.engineBanks=null;this.engineRecordings=[];this.tyreRecording=null;
      this.recordingRetryAt=Date.now()+15000;this.recordingReady=null;
      this.audioError=String(error?.message||error).slice(0,120);console.warn('Vehicle recordings:',this.audioError);return [];
    });
    return this.recordingReady;
  }
  engineBank(row,inside){
    const banks=this.engineBanks;if(!banks)return null;
    if((row.kind==='tank'||row.fireEngine||row.assetModel==='fire-engine'||row.assetModel==='service-truck'||row.assetModel==='road-truck'||row.assetModel==='boxy-off-roader'||row.assetModel==='construction-excavator')&&banks.truck)return banks.truck;
    if(['muscle-coupe','mustang-fastback'].includes(row.assetModel)&&banks.muscle)return banks.muscle;
    return (inside?(banks.inside||banks.outside||banks.driving):(banks.outside||banks.inside||banks.driving))||banks.muscle||banks.truck;
  }
  createEngineVoice(bank,spatial,inside){
    const c=this.ctx,filter=c.createBiquadFilter(),level=c.createGain(),panner=spatial&&c.createPanner?c.createPanner():null;
    filter.type='lowpass';filter.frequency.value=inside?2900:8500;filter.Q.value=.4;level.gain.value=0;
    filter.connect(level);
    if(panner){
      if(bank.flight){panner.panningModel='equalpower';panner.rolloffFactor=0;}
      else{panner.panningModel='HRTF';panner.distanceModel='inverse';panner.refDistance=5;panner.maxDistance=75;panner.rolloffFactor=.8;}
      level.connect(panner);panner.connect(this.master);
    }else level.connect(this.master);
    const voice={bank,spatial,inside,filter,level,panner,nodes:[filter,level,...(panner?[panner]:[])],recordings:[],sources:[],last:-Infinity};
    const loop=(buffer,output)=>{
      const source=c.createBufferSource(),gain=c.createGain();source.buffer=buffer;source.loop=true;gain.gain.value=0;
      source.connect(gain);gain.connect(output);voice.nodes.push(source,gain);voice.sources.push(source);
      // Different phase for neighbouring cars sharing the decoded buffer.
      source.start(0,spatial&&!bank.flight?(buffer.duration*.17*(this.variant++%5))%buffer.duration:0);return {source,gain};
    };
    try{
      voice.recordings=bank.buffers.map(buffer=>loop(buffer,filter));
      if(this.tyreRecording&&!bank.flight)voice.tyre=loop(this.tyreRecording,filter);
      return voice;
    }catch(error){this.disposeEngineVoice(voice,false);throw error;}
  }
  disposeEngineVoice(voice,fade=true){
    if(!voice||voice.stopped)return;voice.stopped=true;
    const c=this.ctx,now=c?.currentTime||0;
    const disconnect=()=>{for(const node of voice.nodes)try{node.disconnect();}catch{}};
    // Fade distant cars and camera transitions without a loop cut click.
    if(fade&&voice.sources.length&&c?.state==='running'){
      try{voice.level.gain.setTargetAtTime(0,now,.025);}catch{}
      let remaining=voice.sources.length;
      for(const source of voice.sources){
        source.onended=()=>{if(--remaining===0)disconnect();};
        try{source.stop(now+.12);}catch{if(--remaining===0)disconnect();}
      }
    }else{
      for(const source of voice.sources)try{source.stop();}catch{}
      disconnect();
    }
  }
  updateEngineVoice(voice,row,throttle,position=null,distance=0){
    const now=this.ctx.currentTime;
    if(position&&voice.panner){
      const p=voice.panner;
      if(p.positionX){p.positionX.value=position[0];p.positionY.value=position[1]+.65;p.positionZ.value=position[2];}
      else p.setPosition(position[0],position[1]+.65,position[2]);
    }
    if(now-voice.last<.035)return;voice.last=now;
    const mix=recordedEngineMix(row,voice.bank.centers,voice.bank.family,throttle),smooth=(p,v,t=.065)=>p.setTargetAtTime(v,now,t);
    const elapsed=voice.lastDistanceAt===undefined?0:now-voice.lastDistanceAt;
    const radial=voice.spatial&&elapsed>.01&&elapsed<.5?Math.max(-55,Math.min(55,(distance-voice.lastDistance)/elapsed)):0;
    const doppler=343/(343+radial);voice.lastDistance=distance;voice.lastDistanceAt=now;
    for(let i=0;i<voice.recordings.length;i++){
      const n=voice.recordings[i];smooth(n.source.playbackRate,mix[i].rate*doppler,.045);smooth(n.gain.gain,mix[i].gain,.055);
    }
    const load=clamp(Number.isFinite(row.engineLoad)?row.engineLoad:Math.abs(throttle));
    smooth(voice.filter.frequency,voice.inside?2200+load*1300:5400+load*3400,.12);
    smooth(voice.level.gain,voice.spatial?.85*clamp((75-distance)/20):1,.08);
    if(voice.tyre){
      const speed=Math.abs(Number(row.speed)||0);
      // The recording is rubber on hard pavement, not grass or gravel.
      let slip=clamp(row.slip||0),spin=0;
      if(row.wheelSurface&&row.wheelSkid){
       slip=0;
       for(let i=0;i<4;i++)if(['asphalt','street','paving','yard','parking'].includes(row.wheelSurface[i])){
        slip=Math.max(slip,clamp(row.wheelSkid[i]||0));spin=Math.max(spin,clamp(row.wheelSpin?.[i]||0));
       }
      }
      const skid=Math.max(slip,spin*.85);
      smooth(voice.tyre.gain.gain,skid*skid*Math.max(clamp(speed/4),spin)*.46,.05);
      smooth(voice.tyre.source.playbackRate,.90+clamp(Math.max(speed,spin*12)/24)*.22,.10);
    }
  }
  engine(row,throttle=0,inside=true){
    const c=this.ctx;
    if(!this.enabled||!c||c.state!=='running'||!row||row.rpm===0||row.condition==='sinking'||row.condition==='submerged'||row.condition==='flooded'){this.stopEngine();return;}
    if(typeof row==='number')row={speed:row};
    if(!this.recordingReady)this.loadEngineRecordings();
    const bank=this.engineBank(row,inside);
    if(!bank){this.stopEngine();return;} // Never fall back to an artificial motor.
    try{
      const identity=String(row.id||'own')+':'+bank.name+':'+inside;
      if(this.engineNodes?.identity!==identity)this.stopEngine();
      if(!this.engineNodes){this.engineNodes=this.createEngineVoice(bank,false,inside);this.engineNodes.identity=identity;}
      this.updateEngineVoice(this.engineNodes,row,throttle);
    }catch(error){this.audioError=String(error?.message||error).slice(0,120);this.stopEngine();}
  }
  // Aircraft carry their own two-layer voices. Car LOD, tyre recordings
  // and a busy intersection must never silence the pilot or a fly-by.
  aircraft(rows,eye,own=null,first=false){
    const c=this.ctx;
    if(!this.enabled||!this.volume||!c||c.state!=='running'){this.stopAircraft(false);return;}
    if(!rows?.length||!eye?.every(Number.isFinite)){this.stopAircraft();return;}
    const voices=this.aircraftNodes??=new Map();
    for(const kind of ['helicopter','plane']){
      const row=rows.find(v=>v?.kind===kind&&v.condition!=='exploded'&&
        (v.driverSlot!=null||v.condition==='uncontrolled'&&v.power>.03)&&v.position?.length===3&&
        v.position.every(Number.isFinite)&&Number.isFinite(v.power));
      const heli=kind==='helicopter',range=heli?155:130,local=row?.id===own;
      const p=row?.position,dx=p?p[0]-eye[0]:0,dy=p?p[1]+(heli?2.7:1.2)-eye[1]:0,dz=p?p[2]-eye[2]:0;
      const distance=local?0:Math.hypot(dx,dy,dz);
      let voice=voices.get(kind);
      const audible=row&&distance<range+(voice?5:0);
      if(voice&&(!audible||voice.spatial===local)){
        this.disposeEngineVoice(voice,!audible);voices.delete(kind);voice=null;
      }
      if(!audible)continue;
      try{
        if(!voice){
          const banks=this.flightBanks??=new Map();
          if(!banks.has(kind))banks.set(kind,flightBank(c,heli));
          voice=this.createEngineVoice(banks.get(kind),!local,local&&first);
          voices.set(kind,voice);
        }
        const now=c.currentTime,dt=now-voice.last,inside=local&&first;
        const smooth=(param,value,time=.07)=>param.setTargetAtTime(value,now,time);
        const speed=row.speed||0,climb=row.climb||0,power=clamp(row.power);
        const load=heli?clamp(.14+(!row.grounded?.33:0)+Math.abs(speed)/55+climb/17):
          clamp((power-.39)/.59+climb/24);
        let doppler=1;
        if(!local){
          const pan=voice.panner,y=eye[1]+dy;
          if(pan?.positionX){
            if(voice.last===-Infinity){pan.positionX.value=p[0];pan.positionY.value=y;pan.positionZ.value=p[2];}
            else{smooth(pan.positionX,p[0],.035);smooth(pan.positionY,y,.035);smooth(pan.positionZ,p[2],.035);}
          }else pan?.setPosition(p[0],y,p[2]);
          // Project server velocity onto the listener ray to avoid pitch
          // wobble when position snapshots arrive at uneven intervals.
          const yaw=row.yaw||0;
          let radial=climb*dy-speed*(Math.sin(yaw)*dx+Math.cos(yaw)*dz);
          if(dt>.02&&dt<.5){
            const vx=eye[0]-voice.x,vy=eye[1]-voice.y,vz=eye[2]-voice.z;
            if(Math.hypot(vx,vy,vz)<55*dt)radial-=(vx*dx+vy*dy+vz*dz)/dt;
          }
          voice.x=eye[0];voice.y=eye[1];voice.z=eye[2];
          doppler=343/(343+Math.max(-55,Math.min(55,radial/Math.max(1,distance))));
        }
        const [rotor,motor]=voice.recordings;
        const rpm=Math.max(.16,power),drive=heli?.41+.48*power+.12*load:rpm;
        if(voice.last===-Infinity){
          rotor.source.playbackRate.value=rpm*doppler;
          motor.source.playbackRate.value=drive*doppler;
        }else{
          smooth(rotor.source.playbackRate,rpm*doppler,.085);
          smooth(motor.source.playbackRate,drive*doppler,.085);
        }
        smooth(rotor.gain.gain,(.11+.69*power)*(.61+.51*load));
        smooth(motor.gain.gain,heli?.43+.39*load:.32+.47*load);
        smooth(voice.filter.frequency,inside?1360+load*950:6100-4200*clamp(distance/range),.11);
        const gain=local?(inside?.82:1):1.24*clamp((range-distance)/30)/(1+distance/26);
        smooth(voice.level.gain,gain*(row.condition==='uncontrolled'?power:1),.042);
        voice.last=now;
      }catch(error){
        this.disposeEngineVoice(voice,false);voices.delete(kind);
        this.audioError=String(error?.message||error).slice(0,120);
      }
    }
  }
  stopAircraft(fade=true){
    if(!this.aircraftNodes?.size)return;
    for(const voice of this.aircraftNodes.values())this.disposeEngineVoice(voice,fade);
    this.aircraftNodes.clear();
  }
  // Sirens and ordinary horns have independent sources. Both stay
  // audible when a car is outside the engine mixing budget.
  updateSignal(voices,row,eye,spatial,kind){
    const siren=kind==='siren',pump=kind==='pump';
    const c=this.ctx,id=row.id,p=row.position;
    let voice=voices.get(id);
    const range=siren?120:pump?45:82,distance=spatial?Math.hypot(p[0]-eye[0],p[1]-eye[1],p[2]-eye[2]):0;
    const audible=distance<range+(voice?5:0);
    if(voice&&(!audible||voice.spatial!==spatial)){
      this.disposeEngineVoice(voice);voices.delete(id);voice=null;
    }
    if(!audible)return;
    try{
      if(!voice){
        const key=pump?'water-jet':siren?'siren:'+(row.fireEngine?'fire':row.police?'police':id):'horn:'+hornType(row);
        let buffer=this.buffers.get(key);
        if(!buffer){
          // All horn partials are below 4 kHz. Keep a small reusable
          // 16 kHz sample per vehicle type, even on high-rate devices.
          const rate=siren?c.sampleRate:16000;
          const samples=pump?waterJetWave(rate):siren?sirenLoopWave(rate,id==='ambulance',row.police,row.fireEngine):hornLoopWave(rate,row);
          buffer=c.createBuffer(1,samples.length,rate);
          buffer.copyToChannel(samples,0);this.buffers.set(key,buffer);
        }
        const source=c.createBufferSource(),level=c.createGain(),panner=spatial&&c.createPanner?c.createPanner():null;
        voice={spatial,level,panner,sources:[source],nodes:[source,level,...(panner?[panner]:[])]};
        source.buffer=buffer;source.loop=true;level.gain.value=0;
        source.connect(level);
        if(panner){
          panner.panningModel='equalpower';panner.rolloffFactor=0;
          level.connect(panner);panner.connect(this.master);
        }else level.connect(this.master);
        if(kind==='horn'){
          // Brief pressure build-up when the horn relay closes.
          source.playbackRate.value=.945;
          source.playbackRate.setTargetAtTime(1,c.currentTime,.009);
        }
        source.start();voices.set(id,voice);
      }
      const {panner,level}=voice;
      if(panner){
        const y=p[1]+(pump?2.95:siren?1.6:.8);
        if(!panner.positionX)panner.setPosition(p[0],y,p[2]);
        else if(!voice.positioned){
          // Start short taps at the current vehicle position immediately.
          panner.positionX.value=p[0];panner.positionY.value=y;panner.positionZ.value=p[2];
          voice.positioned=true;
        }else{
          panner.positionX.setTargetAtTime(p[0],c.currentTime,.04);
          panner.positionY.setTargetAtTime(y,c.currentTime,.04);
          panner.positionZ.setTargetAtTime(p[2],c.currentTime,.04);
        }
      }
      const gain=spatial?.48*clamp((range-distance)/24)/(1+distance/16):.29;
      level.gain.setTargetAtTime(gain,c.currentTime,pump?.075:siren?.035:.008);
    }catch(error){
      this.disposeEngineVoice(voice,false);voices.delete(id);
      this.audioError=String(error?.message||error).slice(0,120);
    }
  }
  serviceSirens(rows,eye,own){
    const voices=this.sirenNodes??=new Map(),active=new Map();
    for(const v of rows){
      if(!v.siren||!hornPowered(v)||!v.position||hornType(v)==='truck')continue;
      if(v.fireEngine||v.police||v.phase==='manual'&&v.id==='ambulance')active.set(v.id,v);
    }
    for(const [id,voice] of voices){
      if(!active.has(id)){this.disposeEngineVoice(voice);voices.delete(id);}
    }
    for(const row of active.values())this.updateSignal(voices,row,eye,row.id!==own,'siren');
  }
  waterJets(rows,eye,own){
    // No audio work or loop allocation while the monitors are idle.
    const voices=this.pumpNodes;
    if(voices)for(const [id,voice] of voices){
      if(!rows.some(v=>v.id===id&&v.fireEngine&&v.waterTarget&&v.position&&hornPowered(v))){
        this.disposeEngineVoice(voice);voices.delete(id);
      }
    }
    for(const v of rows)if(v.fireEngine&&v.waterTarget&&v.position&&hornPowered(v))
      this.updateSignal(this.pumpNodes??=new Map(),v,eye,v.id!==own,'pump');
  }
  setLocalHorn(row){
    const id=this.enabled&&hornPowered(row)?row.id:null;
    if(this.localHornId===id)return;
    const voices=this.hornNodes??=new Map();
    if(this.localHornId!=null){
      this.disposeEngineVoice(voices.get(this.localHornId));voices.delete(this.localHornId);
    }
    this.localHornId=id;
    if(id==null)return;
    // May run on the key edge before the first sound or traffic snapshot.
    // Scheduling on a suspended context also handles the unlock gesture.
    if(!this.ctx)void this.unlock();
    if(this.ctx)this.updateSignal(voices,row,null,false,'horn');
  }
  vehicleHorns(rows,eye,own,isDriver=true){
    const voices=this.hornNodes??=new Map(),driver=isDriver?own:null;
    if(this.localHornId!=null&&this.localHornId!==driver)this.setLocalHorn(null);
    const active=new Map();
    for(const v of rows){
      if(v.id===driver){
        // Driver input is immediate. Suppress stale echoes of a released
        // horn, but keep the same vehicle audible to a passenger.
        if(!hornPowered(v))this.setLocalHorn(null);
      }else if(v.horn&&v.position&&hornPowered(v))active.set(v.id,v);
    }
    for(const [id,voice] of voices){
      if(id!==this.localHornId&&!active.has(id)){this.disposeEngineVoice(voice);voices.delete(id);}
    }
    for(const row of active.values())this.updateSignal(voices,row,eye,row.id!==own,'horn');
  }
  traffic(rows,eye,own=null,limit=4,isDriver=true){
    const c=this.ctx;
    // A user gesture can start a horn while resume() is still settling.
    // The queued source plays when the context resumes, unless released.
    if(this.enabled&&c?.state==='suspended'&&isDriver&&own!=null&&own===this.localHornId)return;
    if(!this.enabled||!c||c.state!=='running'){this.stopTraffic();return;}
    if(!this.recordingReady)this.loadEngineRecordings();
    this.serviceSirens(rows,eye,own);
    this.waterJets(rows,eye,own);
    this.vehicleHorns(rows,eye,own,isDriver);
    if(!this.engineBanks){this.stopTrafficEngines();return;}
    const voices=this.trafficNodes??=new Map();
    const candidates=engineAudioCandidates(rows,eye,own,limit,new Set(voices.keys()));
    const wanted=new Set(candidates.map(a=>a.row.id));
    for(const [id,voice] of voices)if(!wanted.has(id)){this.disposeEngineVoice(voice);voices.delete(id);}
    for(const {row,distance} of candidates){
      try{
        const bank=this.engineBank(row,false);if(!bank)continue;
        let voice=voices.get(row.id);
        if(voice&&voice.bank!==bank){this.disposeEngineVoice(voice);voices.delete(row.id);voice=null;}
        if(!voice){voice=this.createEngineVoice(bank,true,false);voices.set(row.id,voice);}
        this.updateEngineVoice(voice,row,0,row.position,distance);
      }catch{const voice=voices.get(row.id);this.disposeEngineVoice(voice,false);voices.delete(row.id);}
    }
  }
  stopEngine(fade=true){const voice=this.engineNodes;this.engineNodes=null;this.disposeEngineVoice(voice,fade);}
  stopTraffic(fade=true){
    this.stopAircraft(fade);this.stopTrafficEngines(fade);
    for(const voice of this.sirenNodes?.values()||[])this.disposeEngineVoice(voice,fade);
    this.sirenNodes?.clear();
    for(const voice of this.pumpNodes?.values()||[])this.disposeEngineVoice(voice,fade);
    this.pumpNodes?.clear();
    for(const voice of this.hornNodes?.values()||[])this.disposeEngineVoice(voice,fade);
    this.hornNodes?.clear();this.localHornId=null;
  }
  stopTrafficEngines(fade=true){for(const voice of this.trafficNodes?.values()||[])this.disposeEngineVoice(voice,fade);this.trafficNodes?.clear();}
  stopAll(){this.stopWeather();this.stopEngine(false);this.stopTraffic(false);for(const s of [...this.sources]){try{s.stop();}catch{}}}
}
