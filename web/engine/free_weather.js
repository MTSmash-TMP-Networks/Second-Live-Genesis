import * as THREE from 'three';
import {noiseField} from './street_finish.js';
import {terrainHeight,terrainWater} from './free_terrain.js';
import {sameCollisionCell} from './world_collision_math.js';
import cycleData from './weather_cycle.json';
import layout from './free_world_layout.json';
export const WEATHER_SECONDS=cycleData.blockSeconds;
const climate=cycleData.climate;
export const SEASON_SECONDS=climate.daysPerSeason*layout.daySeconds,YEAR_SECONDS=SEASON_SECONDS*climate.seasons.length;
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const mod=(x,n)=>((x%n)+n)%n;
function hash(n){let x=Math.imul((n|0)^0x716b9,0x45d9f3b);x=Math.imul(x^(x>>>16),0x45d9f3b);return ((x^(x>>>16))>>>0)/4294967296;}
function weatherRandom(block,salt){
 let x=(block|0)^cycleData.seed^Math.imul(salt,0x9e3779b9);
 x=Math.imul(x^(x>>>16),0x7feb352d);
 x=Math.imul(x^(x>>>15),0x846ca68b);
 return ((x^(x>>>16))>>>0)/4294967296;
}
export function seasonInfo(seconds){
 const time=Number.isFinite(seconds)?seconds:0,yearPhase=mod(time-climate.epochSeconds,YEAR_SECONDS)/YEAR_SECONDS;
 const position=yearPhase*climate.seasons.length,index=Math.min(Math.floor(position),climate.seasons.length-1),season=climate.seasons[index];
 return {id:season.id,label:season.label,progress:position-index,offset:-climate.temperatureAmplitude*Math.cos(2*Math.PI*(yearPhase-.125))};
}
function frontTypes(block){
 const {id:name,progress}=seasonInfo((block+.5)*WEATHER_SECONDS);
 const count=cycleData.snowEveryBlocks,group=Math.floor(block/count);
 if(mod(block,count)===1+Math.floor(weatherRandom(group,1)*(count-2))){
  const shoulder=climate.shoulderSnowFraction,coldShoulder=(name==='spring'&&progress<shoulder)||(name==='autumn'&&progress>1-shoulder);
  if(name==='winter'||(coldShoulder&&weatherRandom(block,4)<climate.shoulderSnowChance))return ['snow'];
 }
 const weights=climate.seasons.find(s=>s.id===name).weights;
 let roll=weatherRandom(block,2)*weights.reduce((sum,w)=>sum+w,0);
 for(const [i,weight] of weights.entries()){
  roll-=weight;
  if(roll<0){const types=cycleData.patterns[i].slice();return weatherRandom(block,3)<.5?types.reverse():types;}
 }
 throw Error('Invalid seasonal weather pattern weights');
}
// Keep this generator in step with world_weather.py. The shared seed and
// wall-clock index make reconnects, restarts and different clients agree.
const windIndex=1+cycleData.fields.indexOf('wind'),anchor=cycleData.anchor,scheduleCache=new Map();
export function weatherSchedule(block){
 let cached=scheduleCache.get(block);if(cached)return cached;
 const absolute=block*WEATHER_SECONDS,climateOffset=at=>seasonInfo(absolute+at).offset;
 const anchorAt=at=>[at,...anchor.slice(0,-1),anchor[anchor.length-1]+climateOffset(at)];
 const types=frontTypes(block),frames=[anchorAt(0)],strikes=[],events=[];
 let cursor=0;
 function dryGap(start,end,gap){
  const count=Math.max(1,Math.floor((end-start)/900));
  for(let j=0;j<count;j++){
   const key=100+gap*32+j*3,f=weatherRandom(block,key);
   const at=start+(end-start)*(j+1)/(count+1);
   frames.push([at,.08+.30*f,0,0,0,0,0,
               .14+.10*weatherRandom(block,key+1),13+9*weatherRandom(block,key+2)+climateOffset(at)]);
  }
  frames.push(anchorAt(end));
 }
 for(const [i,kind] of types.entries()){
  const spec=cycleData.fronts[kind],low=i*WEATHER_SECONDS/types.length,high=(i+1)*WEATHER_SECONDS/types.length,key=20+i*8;
  const [lo,hi]=spec.duration,duration=lo+(hi-lo)*weatherRandom(block,key);
  const start=low+240+(high-low-480-duration)*weatherRandom(block,key+1),end=start+duration;
  dryGap(cursor,start,i);
  const strength=.70+.30*weatherRandom(block,key+2);
  for(const [f,...values] of spec.frames){
   values[0]=anchor[0]+(values[0]-anchor[0])*strength;
   for(let k=1;k<6;k++)values[k]*=strength;
   const at=start+f*duration,shift=climateOffset(at),last=values.length-1;
   if(kind==='snow'){
    const ambient=anchor[anchor.length-1]+shift;
    values[last]=f<.65?Math.min(values[last],ambient+1):Math.max(0,Math.min(values[last],ambient+4));
   }else{
    values[last]+=shift;
    if(kind==='rain'||kind==='storm')values[last]=Math.max(1,values[last]);
   }
   frames.push([at,...values]);
  }
  frames.push(anchorAt(end));
  for(const f of spec.lightning||[])strikes.push(start+f*duration);
  events.push([kind,start,duration]);cursor=end;
 }
 dryGap(cursor,WEATHER_SECONDS,types.length);
 // Equal integrated wind across blocks preserves continuous precipitation
 // motion, even though the timing and severity of each front are different.
 let area=0;
 for(let i=1;i<frames.length;i++){
  const a=frames[i-1],b=frames[i];area+=(b[0]-a[0])*(a[windIndex]+b[windIndex])*.5;
 }
 const edge=anchor[windIndex-1]*(frames[1][0]+WEATHER_SECONDS-frames[frames.length-2][0])*.5;
 const scale=(cycleData.meanWind*WEATHER_SECONDS-edge)/(area-edge);
 for(let i=1;i<frames.length-1;i++)frames[i][windIndex]*=scale;
 const travel=[0];
 for(let i=1;i<frames.length;i++){
  const a=frames[i-1],b=frames[i];
  travel.push(travel[i-1]+(b[0]-a[0])*(a[windIndex]+b[windIndex])*.5);
 }
 cached={frames,strikes,events,travel};
 if(scheduleCache.size>=16)scheduleCache.delete(scheduleCache.keys().next().value);
 scheduleCache.set(block,cached);
 return cached;
}
export function freeWeatherState(seconds){
 const time=Number.isFinite(seconds)?seconds:0,cycle=Math.floor(time/WEATHER_SECONDS),phase=mod(time,WEATHER_SECONDS);
 const {frames:weatherKeys,strikes:strikeTimes,travel}=weatherSchedule(cycle);
 let i=1;
 while(i<weatherKeys.length-1&&phase>weatherKeys[i][0])i++;
 const a=weatherKeys[i-1],b=weatherKeys[i],f=(phase-a[0])/(b[0]-a[0]),t=smooth(f);
 const w={};
 for(let k=0;k<cycleData.fields.length;k++)w[cycleData.fields[k]]=mix(a[k+1],b[k+1],t);
 const {rain,storm,snow,cover,cloud,temperature}=w;
 const drift=cycle*WEATHER_SECONDS*cycleData.meanWind+travel[i-1]+(phase-a[0])*mix(a[windIndex],b[windIndex],f*f*(1-.5*f));
 let strike=null,flash=0;
 for(let i=0;i<strikeTimes.length;i++){
  const seed=(cycle*31+i)|0,when=strikeTimes[i]+(hash(seed)-.5)*4,age=phase-when;
  if(age<0||age>4)continue;
  strike={id:cycle+':'+i,age,seed,x:mix(-134,134,hash(seed+77)),z:mix(-layout.half+16,layout.south-16,hash(seed+151))};
  // One short, softly decaying light pulse; never a repeating strobe.
  flash=age<.42?Math.sin(Math.PI*clamp(age/.42))*.78:0;
 }
 const label=storm>.28?'Gewitter':snow>.035&&rain>.035?'Schneeregen':snow>.78?'Starker Schneefall':
  snow>.035?'Schneefall':rain>.035?'Regen':cover>.04&&temperature>0?'Tauwetter':cloud>.50?'Bewölkt':'Heiter';
 const season=seasonInfo(time);
 return {...w,flash,strike,label,drift,season:season.id,seasonLabel:season.label};
}
export class WeatherClock{
 constructor(){this.reset();}
 reset(){this.epoch=null;this.received=0;this.last=-Infinity;}
 sync(seconds,now){
  if(!Number.isFinite(seconds)||!Number.isFinite(now))return;
  const predicted=this.epoch===null?seconds:this.epoch+Math.max(0,now-this.received)/1000;
  const error=seconds-predicted;
  this.epoch=Math.abs(error)>2?seconds:predicted+clamp(error*.2,-.06,.06);
  this.received=now;
 }
 time(now){if(this.epoch===null)return 0;const seconds=this.epoch+Math.max(0,now-this.received)/1000;this.last=Math.max(this.last,seconds);return this.last;}
}
// Vertical specialization of villagePrismRay. A drop needs just a height,
// never an allocated ray, candidate list, impact point or face normal.
// Clip against the same planes, including the tolerance for parallel edges.
const SHELTER_CEILING=128; // Above the tallest waterfront roofs.
function shelterTop(row,x,z){
 if(row.pieces){
  let top=0;
  for(const piece of row.pieces)top=Math.max(top,shelterTop(piece,x,z));
  return top;
 }
 const b=row.bounds[0],s=row.bounds[1];
 if(!row.poly){
  const top=b[1]+s[1];
  return top<=SHELTER_CEILING&&top>=0&&x>=b[0]&&x<=b[0]+s[0]&&z>=b[2]&&z<=b[2]+s[2]?SHELTER_CEILING-(SHELTER_CEILING-top):0;
 }
 const [u,v,axis]=row.axes,poly=row.poly;
 let lo=0,hi=SHELTER_CEILING,entered=false;
 if(axis===1){
  const t=SHELTER_CEILING-(b[1]+s[1]);
  if(t>=0){lo=t;entered=true;}
  hi=Math.min(hi,SHELTER_CEILING-b[1]);
  if(lo>hi+1e-9)return 0;
 }else{
  const c=axis===0?x:z;
  if(c-b[axis]<-1e-8||b[axis]+s[axis]-c< -1e-8)return 0;
 }
 const a=u===0?x:u===1?SHELTER_CEILING:z,d=v===0?x:v===1?SHELTER_CEILING:z;
 for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],dx=q[0]-p[0],dy=q[1]-p[1];
  if(Math.abs(dx)+Math.abs(dy)<2e-10&&Math.hypot(dx,dy)<1e-10)continue;
  const value=dx*(d-p[1])-dy*(a-p[0]),slope=u===1?dy:v===1?-dx:0;
  if(Math.abs(slope)<1e-10){if(value< -1e-8)return 0;continue;}
  const t=-value/slope;
  if(slope>0){if(t>=lo){lo=t;entered=true;}}else hi=Math.min(hi,t);
  if(lo>hi+1e-9)return 0;
 }
 return entered&&lo<=SHELTER_CEILING?SHELTER_CEILING-lo:0;
}
// Spatially indexed vertical shelter tests use the same solid prisms as the
// rest of the world, including repaired/destroyed roofs and custom blocks.
export class RainShelter{
 constructor(bounds,ray,half=150){
  this.bounds=bounds;this.ray=ray;this.half=half;this.south=half;this.bins=new Map();
  this.origin=[0,SHELTER_CEILING,0];this.down=[0,-1,0];
  // A 64 m rolling grid covers the whole rain volume. Tags distinguish
  // distant half-metre cells without flushing the whole cache while driving.
  this.tags=new Int32Array(128*128);this.heights=new Float32Array(128*128);
 }
 invalidate(){this.tags.fill(0);}
 set(rows){
  const previous=this.indexed;
  // bindSceneIndex already checked the packet against this exact row order.
  // Door movement changes only a few rows. Build shelter columns on demand
  // instead of re-binning the whole map on every new scene epoch.
  this.indexed=rows?.spatial?.cellSize===8&&rows.spatial.count===rows.length&&rows.spatial.cells?rows:null;
  if(previous&&previous!==rows&&this.indexed&&rows.spatial.version===1&&previous.spatial.version===1){
   for(const [key,column] of this.bins){
    const {ix,iz}=column;
    if(sameCollisionCell(previous,rows,ix+':'+iz))continue;
    this.bins.delete(key);
    // Each 8 m column owns 16 x 16 half-metre samples. Aliases in the
    // rolling cache may be evicted too, never mistaken for a valid hit.
    const start=((ix*16)&127)*128+((iz*16)&127);
    for(let i=start;i<start+16*128;i+=128)this.tags.fill(0,i,i+16);
   }
   return;
  }
  this.bins.clear();this.invalidate();
  if(this.indexed)return;
  for(const row of rows||[]){
   // Fixed tree slots can be reactivated after regrowth. The ray test
   // itself skips inactive slots and always reads the current health.
   if((row.hp??100)<=0&&row.kind!=='tree')continue;
   const [p,s]=this.bounds(row);if(p[1]+s[1]<.20)continue;
   for(let ix=Math.floor(p[0]/6);ix<=Math.floor((p[0]+s[0])/6);ix++)for(let iz=Math.floor(p[2]/6);iz<=Math.floor((p[2]+s[2])/6);iz++){
    const k=ix*1024+iz;if(!this.bins.has(k))this.bins.set(k,[]);this.bins.get(k).push(row);
   }
  }
 }
 columnHeight(x,z){
  const ix=Math.floor(x/8),iz=Math.floor(z/8),key=ix*1024+iz;
  let column=this.bins.get(key);
  if(!column){
   column=[];
   for(const index of this.indexed.spatial.cells[ix+':'+iz]||[]){
    const row=this.indexed[index],[p,s]=this.bounds(row),top=p[1]+s[1];
    if(top>=.20)column.push({index,top,x0:p[0],x1:p[0]+s[0],z0:p[2],z1:p[2]+s[2]});
   }
   column.sort((a,b)=>b.top-a.top);
   column.ix=ix;column.iz=iz;
   this.bins.set(key,column);
  }
  // Once a roof has been hit, lower floors cannot change the result.
  // A bounding box is only a rejection test for measured/rotated shapes.
  let height=0;
  for(const {index,top,x0,x1,z0,z1} of column){
   if(top+.001<height)break;
   const row=this.indexed[index];
   if(row.collisionInactive||(row.hp??100)<=0||x<x0-.001||x>x1+.001||z<z0-.001||z>z1+.001)continue;
   if(!row.poly&&!row.pieces){
    if(top<=SHELTER_CEILING&&x>=x0&&x<=x1&&z>=z0&&z<=z1)height=Math.max(height,SHELTER_CEILING-(SHELTER_CEILING-top));
   }else height=Math.max(height,shelterTop(row,x,z));
  }
  return height;
 }
 height(x,z,exact=false){
  const ix=Math.floor(x*2),iz=Math.floor(z*2);
  const slot=(ix&127)*128+(iz&127),key=(ix+512)*2048+iz+512;
  if(!exact){x=ix/2+.25;z=iz/2+.25;}
  if(Math.abs(x)>this.half||z<-this.half||z>this.south)return 0;
  if(!exact&&this.tags[slot]===key)return this.heights[slot];
  const rows=!this.indexed&&this.bins.get(Math.floor(x/6)*1024+Math.floor(z/6));
  if(rows?.length){this.origin[0]=x;this.origin[2]=z;}
  const hit=rows?.length?this.ray(this.origin,this.down,rows,this.origin[1]):null;
  const h=this.indexed?this.columnHeight(x,z):hit?Math.max(0,this.origin[1]-hit.dist):0;
  if(!exact){this.tags[slot]=key;this.heights[slot]=h;}
  return h;
 }
}
const cloudVertex='varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}';
const cloudFragment=`
varying vec3 vDir;
uniform float clock;
uniform float cover;
uniform float storm;
uniform float daylight;
uniform float twilight;
uniform float flash;
uniform sampler2D cloudField;
void main(){
 vec3 d=normalize(vDir);
 if(d.y<0.10)discard;
 vec2 p=d.xz/(d.y+0.22)*2.4+vec2(clock*0.006,-clock*0.0025);
 // Two filtered reads replace forty sine hashes per visible fragment.
 vec2 q=p*(1./12.);
 float n=texture2D(cloudField,q).r;
 float detail=texture2D(cloudField,vec2(q.y,-q.x)*2.2+vec2(.31,.67)).r;
 float threshold=mix(0.69,0.25,cover);
 float alpha=smoothstep(threshold-0.075,threshold+0.085,n+0.07*detail);
 alpha*=smoothstep(.10,.34,d.y);
 float shade=clamp(0.54+0.65*(n-detail*0.45),0.0,1.0);
 vec3 night=mix(vec3(0.045,0.061,0.09),vec3(0.17,0.22,0.30),shade);
 vec3 day=mix(vec3(0.59,0.67,0.75),vec3(0.98,0.97,0.94),shade);
 day=mix(day,mix(vec3(0.20,0.25,0.32),vec3(0.49,0.54,0.59),shade),storm);
 vec3 color=mix(night,day,daylight);
 color=mix(color,vec3(0.92,0.57,0.38),twilight*daylight*0.26*(1.0-storm));
 color+=vec3(0.24,0.30,0.38)*flash;
 gl_FragColor=vec4(color,alpha*mix(0.88,0.99,cover));
}`;
let cloudTile;
export function cloudDensity(){
 if(cloudTile)return cloudTile;
 const n=256,field=noiseField(n,[[12,.53],[25,.27],[51,.13],[103,.066],[207,.031]],18421);
 const pixels=Uint8Array.from(field,x=>Math.round(clamp(.51+x)*255));
 cloudTile=new THREE.DataTexture(pixels,n,n,THREE.RedFormat);
 cloudTile.wrapS=cloudTile.wrapT=THREE.RepeatWrapping;
 cloudTile.magFilter=THREE.LinearFilter;cloudTile.minFilter=THREE.LinearMipmapLinearFilter;
 cloudTile.generateMipmaps=true;cloudTile.needsUpdate=true;
 return cloudTile;
}
// One streaming point buffer. A soft edge and distance fade avoid square,
// equally sized dots on the windshield, including at a reduced render scale.
const snowVertex=`
 varying float opacity;
 uniform float daylight;
 void main(){
  vec4 p=modelViewMatrix*vec4(position,1.);
  float depth=max(.1,-p.z);
  float size=.72+.28*sin(float(gl_VertexID)*3.73);
  gl_PointSize=clamp(size*(1.9+13./depth),1.,7.);
  opacity=(.43+.46*daylight)*smoothstep(.85,2.1,depth)*(1.-smoothstep(10.,20.,depth));
  gl_Position=projectionMatrix*p;
 }`;
const snowFragment=`
 varying float opacity;
 void main(){
  vec2 q=gl_PointCoord*2.-1.;
  gl_FragColor=vec4(.89,.94,1.,opacity*(1.-smoothstep(.05,1.,dot(q,q))));
 }`;
function uploadPrecipitation(mesh,n){
 const geometry=mesh.geometry,position=geometry.attributes.position;
 mesh.visible=n>0;geometry.setDrawRange(0,n);
 if(n){position.clearUpdateRanges();position.addUpdateRange(0,n*3);position.needsUpdate=true;}
}
// Fixed storage, one transparent draw. Each instance contains a ripple that
// lies on the contact plane and four small droplets following short arcs.
const splashLimit=144;
function makeSplashes(){
 const g=new THREE.InstancedBufferGeometry(),vertices=[],faces=[];
 for(let i=0;i<5;i++){
  const n=4*i;
  vertices.push(-1,-1,i,1,-1,i,1,1,i,-1,1,i);
  faces.push(n,n+1,n+2,n,n+2,n+3);
 }
 g.setIndex(faces);g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
 for(const name of ['hit','surface'])g.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(4*splashLimit),4).setUsage(THREE.DynamicDrawUsage));
 g.instanceCount=0;
 const material=new THREE.ShaderMaterial({
  uniforms:{daylight:{value:1}},transparent:true,depthWrite:false,toneMapped:false,side:THREE.DoubleSide,
  vertexShader:`
   attribute vec4 hit;
   attribute vec4 surface;
   varying vec2 uvLocal;
   varying float opacity;
   varying float ring;
   void main(){
    float age=hit.w, seed=surface.w;
    vec3 p=hit.xyz;
    uvLocal=position.xy;
    ring=step(position.z,.5);
    if(ring>.5){
     vec2 offset=position.xy*surface.z*(.16+.84*sqrt(age));
     p.xz+=offset;
     p.y+=dot(offset,surface.xy);
     opacity=(1.-age)*(.48+.22*seed);
     gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }else{
     float n=fract(seed*7.52+position.z*.382);
     float t=min(1.,age*(2.15+1.5*n));
     float a=position.z*2.39+seed*6.28;
     vec2 offset=vec2(cos(a),sin(a))*surface.z*(.12+t*(.34+.42*n));
     p.xz+=offset;
     p.y+=dot(offset,surface.xy)+4.*t*(1.-t)*(.023+.073*n);
     vec4 mv=modelViewMatrix*vec4(p,1.);
     mv.xy+=position.xy*vec2(.007,.015)*(.78+.46*n);
     gl_Position=projectionMatrix*mv;
     opacity=.91*(1.-t*t);
    }
   }`,
  fragmentShader:`
   uniform float daylight;
   varying vec2 uvLocal;
   varying float opacity;
   varying float ring;
   void main(){
    float d=length(uvLocal);
    float aa=clamp(fwidth(d),.025,.25);
    float alpha=ring>.5?1.-smoothstep(.043,.08+aa,abs(d-.74)):1.-smoothstep(.22,1.,d);
    gl_FragColor=vec4(.76,.87,.94,alpha*opacity*(.39+.61*daylight));
   }`
 });
 material.forceSinglePass=true;
 const mesh=new THREE.Mesh(g,material);mesh.name='Rain surface contacts';mesh.renderOrder=4;
 mesh.frustumCulled=false;mesh.visible=false;
 return mesh;
}
export class FreeWeather{
 constructor(scene,sky,bounds,ray){
  this.clock=new WeatherClock();this.shelter=new RainShelter(bounds,ray);this.state=freeWeatherState(0);
  const uniforms={cloudField:{value:cloudDensity()},clock:{value:0},cover:{value:.19},storm:{value:0},daylight:{value:1},twilight:{value:0},flash:{value:0}};
  this.clouds=new THREE.Mesh(new THREE.SphereGeometry(380,32,24),new THREE.ShaderMaterial({side:THREE.BackSide,transparent:true,depthWrite:false,toneMapped:false,uniforms,vertexShader:cloudVertex,fragmentShader:cloudFragment}));
  this.clouds.name='Procedural cloud layer';this.clouds.renderOrder=-8;sky.add(this.clouds);
  this.count=1400;this.drops=Array.from({length:this.count},(_,i)=>[hash(i*7+1),hash(i*7+2),hash(i*7+3),hash(i*7+4)]);
  this.splashes=makeSplashes();scene.add(this.splashes);
  this.roadBins=new Map();this.clearance=new Float32Array(this.count);this.resetSplashes();
  this.positions=new Float32Array(this.count*6);
  this.rainGeometry=new THREE.BufferGeometry();this.rainGeometry.setAttribute('position',new THREE.BufferAttribute(this.positions,3).setUsage(THREE.DynamicDrawUsage));
  this.rainGeometry.setDrawRange(0,0);
  this.rain=new THREE.LineSegments(this.rainGeometry,new THREE.LineBasicMaterial({color:0xbdd8eb,transparent:true,opacity:.32,depthWrite:false}));
  this.rain.name='Local rain streaks';this.rain.frustumCulled=false;this.rain.visible=false;this.rain.renderOrder=5;scene.add(this.rain);
  this.snowPositions=new Float32Array(this.count*3);
  this.snowGeometry=new THREE.BufferGeometry();
  this.snowGeometry.setAttribute('position',new THREE.BufferAttribute(this.snowPositions,3).setUsage(THREE.DynamicDrawUsage));
  this.snowGeometry.setDrawRange(0,0);
  this.snow=new THREE.Points(this.snowGeometry,new THREE.ShaderMaterial({uniforms:{daylight:{value:1}},
   vertexShader:snowVertex,fragmentShader:snowFragment,transparent:true,depthWrite:false,toneMapped:false}));
  this.snow.name='Windblown snow';this.snow.frustumCulled=false;this.snow.visible=false;this.snow.renderOrder=5;scene.add(this.snow);
  this.boltPositions=new Float32Array(22*6);this.boltGeometry=new THREE.BufferGeometry();
  this.boltGeometry.setAttribute('position',new THREE.BufferAttribute(this.boltPositions,3).setUsage(THREE.DynamicDrawUsage));
  this.boltGeometry.setDrawRange(0,0);this.bolt=new THREE.LineSegments(this.boltGeometry,new THREE.LineBasicMaterial({color:0xd7e9ff,transparent:true,opacity:0,depthWrite:false,toneMapped:false}));
  this.bolt.name='Distant cloud lightning';this.bolt.frustumCulled=false;this.bolt.visible=false;this.bolt.renderOrder=2;scene.add(this.bolt);
  for(const layer of [this.snow,this.rain,this.splashes,this.bolt])layer.userData.prepareWeather=true;
  this.boltId=null;this.thunderId=null;
 }
 setObstacles(rows){this.shelter.set(rows);this.checkShelter=true;}
 set terrain(doc){
  if(this._terrain===doc)return;
  this._terrain=doc;this.shelter.south=doc?.south??this.shelter.half;this.setRoads(this.roads);
 }
 get terrain(){return this._terrain;}
 setRoads(rows){
  if(rows===this.roads&&this.roadTerrain===this.terrain)return;
  this.roads=rows;this.roadTerrain=this.terrain;this.roadBins.clear();this.resetSplashes();
  const south=this.terrain?.south??layout.half;
  const add=(r,x0,z0,x1,z1)=>{
   for(let i=Math.floor(Math.max(-150,x0)/8);i<=Math.floor(Math.min(150,x1)/8);i++)
    for(let j=Math.floor(Math.max(-150,z0)/8);j<=Math.floor(Math.min(south,z1)/8);j++){
     const key=i*1024+j;
     if(!this.roadBins.has(key))this.roadBins.set(key,[]);
     this.roadBins.get(key).push(r);
    }
  };
  // Match the surfaces in VillageRoads, including sidewalks above
  // asphalt. Only near-ground drops need to consult these short lists.
  for(const row of rows||[]){
   const {x,z,w,d,kind}=row;
   if(![x,z,w,d].every(Number.isFinite)||w<=0||d<=0)continue;
   const level=kind==='parking'?.085:kind==='walk'?.075:kind==='street'?.014:kind==='path'?.009:kind==='crosswalk'?.0265:0;
   if(!level)continue;
   const r={x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2,level,graded:kind==='street'||kind==='crosswalk'||kind==='parking'};
   add(r,r.x0,r.z0,r.x1,r.z1);
  }
  // Rural roads and trails follow the heightfield. Use the same centreline
  // and shoulder width as the wheel surfaces, with the road mesh's lifts.
  const path=(points,width,id)=>{
   const radius=width?width+.65:.85;
   for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1],[u,v]=points[i],dx=u-x,dz=v-z,ll=dx*dx+dz*dz;
    if(ll<1e-8)continue;
    const taper=id==='village-south'&&i===1?1:id==='village-north'&&i===points.length-1?-1:0;
    add({x,z,dx,dz,ll,taper,edge:radius*radius,lane:width*width},
     Math.min(x,u)-radius,Math.min(z,v)-radius,Math.max(x,u)+radius,Math.max(z,v)+radius);
   }
  };
  for(const r of this.terrain?.roads||[])path(r.points,r.width/2,r.id);
  for(const apron of [this.terrain?.policeStation?.apron,this.terrain?.fireStation?.apron]){
   if(!apron)continue;
   const [[x,y,z],[w,h,d]]=apron;
   const r={x0:x,x1:x+w,z0:z,z1:z+d,level:y+h};
   add(r,r.x0,r.z0,r.x1,r.z1);
  }
  for(const points of this.terrain?.paths||[])path(points,0);
 }
 roadHeight(x,z,ground=terrainHeight(this.terrain,x,z)){
  const rows=this.roadBins.get(Math.floor(x/8)*1024+Math.floor(z/8));
  let h=-Infinity;
  if(rows)for(let i=0;i<rows.length;i++){
   const r=rows[i];
   if(r.level){
    if(x>=r.x0&&x<=r.x1&&z>=r.z0&&z<=r.z1)h=Math.max(h,r.level+(r.graded?ground:0));
   }else{
    const dx=x-r.x,dz=z-r.z,t=clamp((dx*r.dx+dz*r.dz)/r.ll);
    const d=(dx-t*r.dx)**2+(dz-t*r.dz)**2;
    if(d>r.edge)continue;
    const taper=r.taper?.06*clamp(1-(r.taper>0?t:1-t)*Math.sqrt(r.ll)/2):0;
    h=Math.max(h,ground+(r.lane===0?.065:d<=r.lane?.085:.074)-taper);
   }
  }
  return h===-Infinity?null:h;
 }
 surfaceHeight(x,z){
  const ground=terrainHeight(this.terrain,x,z);
  return Math.max(ground,terrainWater(this.terrain,x,z)||ground,this.roadHeight(x,z,ground)??ground);
 }
 resetSplashes(){
  this.splashes.visible=false;this.splashes.geometry.instanceCount=0;
  this.rainAt=null;this.priorRain=0;
 }
 ageSplashes(dt,player,cockpit,limit){
  const g=this.splashes.geometry,h=g.attributes.hit.array,s=g.attributes.surface.array;
  let kept=0;
  for(let i=0;i<g.instanceCount&&kept<limit;i++){
   const k=i*4,x=h[k],z=h[k+2],age=h[k+3]+dt/(.28+.12*s[k+3]);
   if(age>=1)continue;
   const d=(x-player.x)**2+(z-player.z)**2;
   if(d>256||cockpit&&d<2.56)continue;
   if(this.checkShelter&&this.shelter.height(x,z,true)>h[k+1])continue;
   const j=kept++*4;
   if(j!==k){h.copyWithin(j,k,k+4);s.copyWithin(j,k,k+4);}
   h[j+3]=age;
  }
  this.checkShelter=false;g.instanceCount=kept;
 }
 splashAt(x,z,seed,elapsed){
  const y=this.surfaceHeight(x,z);
  if(this.shelter.height(x,z,true)>y+.01)return;
  const dx=this.surfaceHeight(x+.08,z)-this.surfaceHeight(x-.08,z);
  const dz=this.surfaceHeight(x,z+.08)-this.surfaceHeight(x,z-.08);
  if(Math.abs(dx)>.12||Math.abs(dz)>.12)return;
  const g=this.splashes.geometry,k=g.instanceCount++;
  const wet=terrainWater(this.terrain,x,z)>0||this.roadHeight(x,z)!==null;
  g.attributes.hit.setXYZW(k,x,y+.009,z,elapsed/(.28+.12*seed));
  g.attributes.surface.setXYZW(k,dx/.16,dz/.16,(wet?.118:.074)+.066*seed,seed);
 }
 footing(stance,weather=this.state.sheltered?null:this.state){
  return weather?1-weather.cover*(stance==='sprint'?.24:.16)-weather.wetness*.045:1;
 }
 sync(seconds,now){this.clock.sync(seconds,now);}
 clear(){this.resetSplashes();this.roads=null;this.roadTerrain=null;this.rainTerrain=null;this.roadBins.clear();this.clock.reset();this.shelter.set([]);this.state=freeWeatherState(0);uploadPrecipitation(this.snow,0);this.rain.visible=false;this.bolt.visible=false;this.boltId=null;this.thunderId=null;this.rainGeometry.setDrawRange(0,0);this.boltGeometry.setDrawRange(0,0);}
 makeBolt(strike){
  const points=[],seed=strike.seed,start=[strike.x,137,strike.z];let last=start;
  for(let i=1;i<=14;i++){
   const next=[strike.x+(hash(seed+201+i*3)-.5)*17,137-i*6.2,strike.z+(hash(seed+202+i*3)-.5)*12];
   points.push(...last,...next);
   if(i===4||i===8){let p=next;for(let j=1;j<=4;j++){const q=[next[0]+j*(i===4?3.4:-3.1)+(hash(seed+i*9+j)-.5)*3,next[1]-j*4.2,next[2]+j*1.8];points.push(...p,...q);p=q;}}
   last=next;
  }
  this.boltPositions.set(points);this.boltGeometry.attributes.position.needsUpdate=true;this.boltGeometry.setDrawRange(0,points.length/3);this.boltId=strike.id;
 }
 update(now,player,sky,cockpit=false){
  const time=this.clock.time(now),w=freeWeatherState(time),u=this.clouds.material.uniforms;
  u.clock.value=mod(time,86400);u.cover.value=w.cloud;u.storm.value=w.storm;u.daylight.value=sky.day;u.twilight.value=sky.twilight;u.flash.value=w.flash;
  // Rain and snow share the same bounded budget, even in sleet.
  const budget=this.count*clamp(this.performance?.rain??1),rain=Math.round(budget*w.rain);
  const flakes=Math.min(this.count-rain,Math.round(budget*w.snow));
  const wind=.65+3.1*w.wind,flow=.65*time+3.1*w.drift;
  const dt=this.rainAt===null?0:time-this.rainAt;
  const quality=budget/this.count,limit=Math.round(splashLimit*quality);
  if(!rain||dt<0||dt>.16||this.rainTerrain!==this.terrain)this.resetSplashes();
  if(this.splashes.geometry.instanceCount)this.ageSplashes(dt,player,cockpit,limit);
  this.rainTerrain=this.terrain;
  let nr=0,ns=0;
  for(let i=0;i<rain+flakes;i++){
   // Stable seeds when the rain count changes during mixed precipitation.
   const snow=i>=rain,seed=this.drops[snow?this.count-1-(i-rain):i];
   const a=seed[0],b=seed[1],c=seed[2],d=seed[3];
   const range=snow?28:34,high=snow?13.5:21,speed=snow?.89+1.12*d:11+6*d;
   const sway=snow?time*(.8+.65*d)+b*23:0;
   const tx=snow?flow*(.46+.22*d)+Math.sin(sway)*.46:flow;
   const tz=snow?time*.23+Math.cos(sway*.72)*.32:time*.55;
   const x=player.x+mod(a*range+tx-player.x,range)-range/2,z=player.z+mod(b*range-tz-player.z,range)-range/2;
   const previous=snow||i>=this.priorRain?0:this.clearance[i];
   if(!snow)this.clearance[i]=0;
   if(x< -150||x>(this.terrain?.frontier?.east??150)||z< -150||z>(this.terrain?.south??150))continue;
   const y=player.y-2+mod(c*high-time*speed-player.y+2,high);
   if(cockpit&&y<player.y+1.95&&(x-player.x)**2+(z-player.z)**2<2.56)continue;
   if(y<.035&&!previous)continue;
   const land=terrainHeight(this.terrain,x,z);
   const floor=Math.max(land,terrainWater(this.terrain,x,z)||land,y<land+.14?this.roadHeight(x,z,land)??land:land);
   const gap=y-floor-.035;
   if(gap<0){
    // Crossing of the actual streak tip, not random marks near the player.
    // Rewind the wind drift to its time of contact within this frame.
    if(!snow&&previous>0&&dt>0&&previous-gap<dt*(speed+wind)+.21&&
       this.splashes.geometry.instanceCount<limit&&(x-player.x)**2+(z-player.z)**2<(9+5*quality)**2){
     const age=Math.min(dt,-gap/speed);
     this.splashAt(x-wind*age,z+.55*age,d,age);
    }
    continue;
   }
   if(y<this.shelter.height(x,z)+.035)continue;
   if(!snow)this.clearance[i]=gap;
   const out=snow?this.snowPositions:this.positions,j=snow?ns++*3:nr++*6;
   out[j]=x;out[j+1]=y;out[j+2]=z;
   if(!snow){
    const length=.23+.32*d;
    out[j+3]=x-wind/speed*length;out[j+4]=y+length;out[j+5]=z+.55/speed*length;
   }
  }
  this.rainAt=time;this.priorRain=rain;
  const splash=this.splashes;
  splash.visible=splash.geometry.instanceCount>0;
  if(splash.visible){
   splash.material.uniforms.daylight.value=sky.day;
   splash.geometry.attributes.hit.needsUpdate=true;splash.geometry.attributes.surface.needsUpdate=true;
  }
  uploadPrecipitation(this.rain,nr*2);uploadPrecipitation(this.snow,ns);
  this.snow.material.uniforms.daylight.value=sky.day;
  this.rain.material.opacity=(.20+.29*w.rain)*(0.62+.38*sky.day);
  this.bolt.visible=!!w.strike&&w.strike.age<.42;
  if(this.bolt.visible){
   if(this.boltId!==w.strike.id)this.makeBolt(w.strike);
   // Project the distant bolt into the sky dome inside the rain far plane.
   this.bolt.scale.setScalar(.10);
   this.bolt.position.set(player.x*.90,player.y*.90,player.z*.90);
   this.bolt.material.opacity=clamp(w.flash*1.25);
  }
  const sheltered=this.shelter.height(player.x,player.z,true)>player.y+1.65+.08;
  let thunder=false;
  if(w.strike){const delay=.7+Math.min(1.25,Math.hypot(player.x-w.strike.x,player.z-w.strike.z)/150);
   if(w.strike.id!==this.thunderId&&w.strike.age>=delay&&w.strike.age<delay+.55){this.thunderId=w.strike.id;thunder=true;}
  }
  this.state={...w,sheltered,thunder};return this.state;
 }
}
