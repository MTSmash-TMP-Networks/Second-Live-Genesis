import * as THREE from 'three';
import {noiseField} from './street_finish.js';
import {terrainHeight,terrainWater} from './free_terrain.js';
import {sameCollisionCell} from './world_collision_math.js';
import cycleData from './weather_cycle.json';
const weatherKeys=cycleData.frames;
export const WEATHER_SECONDS=weatherKeys[weatherKeys.length-1][0];
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const mod=(x,n)=>((x%n)+n)%n;
function hash(n){let x=Math.imul((n|0)^0x716b9,0x45d9f3b);x=Math.imul(x^(x>>>16),0x45d9f3b);return ((x^(x>>>16))>>>0)/4294967296;}
// The average of smoothstep over a whole interval is 1/2. Store the
// integrated wind so gusts change the velocity without teleporting flakes.
const windIndex=1+cycleData.fields.indexOf('wind'),travel=[0];
for(let i=1;i<weatherKeys.length;i++){
 const a=weatherKeys[i-1],b=weatherKeys[i];
 travel.push(travel[i-1]+(b[0]-a[0])*(a[windIndex]+b[windIndex])*.5);
}
const strikeTimes=[270,284,301,316,334];
export function freeWeatherState(seconds){
 const time=Number.isFinite(seconds)?seconds:0,cycle=Math.floor(time/WEATHER_SECONDS),phase=mod(time,WEATHER_SECONDS);
 let i=1;
 while(i<weatherKeys.length-1&&phase>weatherKeys[i][0])i++;
 const a=weatherKeys[i-1],b=weatherKeys[i],f=(phase-a[0])/(b[0]-a[0]),t=smooth(f);
 const w={};
 for(let k=0;k<cycleData.fields.length;k++)w[cycleData.fields[k]]=mix(a[k+1],b[k+1],t);
 const strength=.91+.09*Math.cos(cycle*2.4);
 w.snow*=strength;w.cover*=strength;
 const {rain,storm,snow,cover,cloud,temperature}=w;
 const drift=cycle*travel[travel.length-1]+travel[i-1]+(phase-a[0])*mix(a[windIndex],b[windIndex],f*f*(1-.5*f));
 let strike=null,flash=0;
 for(let i=0;i<strikeTimes.length;i++){
  const seed=(cycle*31+i)|0,when=strikeTimes[i]+(hash(seed)-.5)*4,age=phase-when;
  if(age<0||age>4)continue;
  strike={id:cycle+':'+i,age,seed,x:mix(-134,134,hash(seed+77)),z:mix(-134,134,hash(seed+151))};
  // One short, softly decaying light pulse; never a repeating strobe.
  flash=age<.42?Math.sin(Math.PI*clamp(age/.42))*.78:0;
 }
 const label=storm>.28?'Gewitter':snow>.035&&rain>.035?'Schneeregen':snow>.78?'Starker Schneefall':
  snow>.035?'Schneefall':rain>.035?'Regen':cover>.04&&temperature>0?'Tauwetter':cloud>.50?'Bewölkt':'Heiter';
 return {...w,flash,strike,label,drift};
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
function shelterTop(row,x,z){
 if(row.pieces){
  let top=0;
  for(const piece of row.pieces)top=Math.max(top,shelterTop(piece,x,z));
  return top;
 }
 const b=row.bounds[0],s=row.bounds[1];
 if(!row.poly){
  const top=b[1]+s[1];
  return top<=36&&top>=0&&x>=b[0]&&x<=b[0]+s[0]&&z>=b[2]&&z<=b[2]+s[2]?36-(36-top):0;
 }
 const [u,v,axis]=row.axes,poly=row.poly;
 let lo=0,hi=36,entered=false;
 if(axis===1){
  const t=36-(b[1]+s[1]);
  if(t>=0){lo=t;entered=true;}
  hi=Math.min(hi,36-b[1]);
  if(lo>hi+1e-9)return 0;
 }else{
  const c=axis===0?x:z;
  if(c-b[axis]<-1e-8||b[axis]+s[axis]-c< -1e-8)return 0;
 }
 const a=u===0?x:u===1?36:z,d=v===0?x:v===1?36:z;
 for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],dx=q[0]-p[0],dy=q[1]-p[1];
  if(Math.abs(dx)+Math.abs(dy)<2e-10&&Math.hypot(dx,dy)<1e-10)continue;
  const value=dx*(d-p[1])-dy*(a-p[0]),slope=u===1?dy:v===1?-dx:0;
  if(Math.abs(slope)<1e-10){if(value< -1e-8)return 0;continue;}
  const t=-value/slope;
  if(slope>0){if(t>=lo){lo=t;entered=true;}}else hi=Math.min(hi,t);
  if(lo>hi+1e-9)return 0;
 }
 return entered&&lo<=36?36-lo:0;
}
// Spatially indexed vertical shelter tests use the same solid prisms as the
// rest of the world, including repaired/destroyed roofs and custom blocks.
export class RainShelter{
 constructor(bounds,ray,half=150){
  this.bounds=bounds;this.ray=ray;this.half=half;this.bins=new Map();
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
    if(top<=36&&x>=x0&&x<=x1&&z>=z0&&z<=z1)height=Math.max(height,36-(36-top));
   }else height=Math.max(height,shelterTop(row,x,z));
  }
  return height;
 }
 height(x,z,exact=false){
  const ix=Math.floor(x*2),iz=Math.floor(z*2);
  const slot=(ix&127)*128+(iz&127),key=(ix+512)*1024+iz+512;
  if(!exact){x=ix/2+.25;z=iz/2+.25;}
  if(Math.abs(x)>this.half||Math.abs(z)>this.half)return 0;
  if(!exact&&this.tags[slot]===key)return this.heights[slot];
  const rows=!this.indexed&&this.bins.get(Math.floor(x/6)*1024+Math.floor(z/6));
  const hit=rows?.length?this.ray([x,36,z],[0,-1,0],rows,36):null;
  const h=this.indexed?this.columnHeight(x,z):hit?Math.max(0,36-hit.dist):0;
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
export class FreeWeather{
 constructor(scene,sky,bounds,ray){
  this.clock=new WeatherClock();this.shelter=new RainShelter(bounds,ray);this.state=freeWeatherState(0);
  const uniforms={cloudField:{value:cloudDensity()},clock:{value:0},cover:{value:.19},storm:{value:0},daylight:{value:1},twilight:{value:0},flash:{value:0}};
  this.clouds=new THREE.Mesh(new THREE.SphereGeometry(380,32,24),new THREE.ShaderMaterial({side:THREE.BackSide,transparent:true,depthWrite:false,toneMapped:false,uniforms,vertexShader:cloudVertex,fragmentShader:cloudFragment}));
  this.clouds.name='Procedural cloud layer';this.clouds.renderOrder=-8;sky.add(this.clouds);
  this.count=1400;this.drops=Array.from({length:this.count},(_,i)=>[hash(i*7+1),hash(i*7+2),hash(i*7+3),hash(i*7+4)]);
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
  for(const layer of [this.snow,this.rain,this.bolt])layer.userData.prepareWeather=true;
  this.boltId=null;this.thunderId=null;
 }
 setObstacles(rows){this.shelter.set(rows);}
 footing(stance,weather=this.state.sheltered?null:this.state){
  return weather?1-weather.cover*(stance==='sprint'?.24:.16)-weather.wetness*.045:1;
 }
 sync(seconds,now){this.clock.sync(seconds,now);}
 clear(){this.clock.reset();this.shelter.set([]);this.state=freeWeatherState(0);uploadPrecipitation(this.snow,0);this.rain.visible=false;this.bolt.visible=false;this.boltId=null;this.thunderId=null;this.rainGeometry.setDrawRange(0,0);this.boltGeometry.setDrawRange(0,0);}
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
   if(Math.abs(x)>150||Math.abs(z)>150)continue;
   const y=player.y-2+mod(c*high-time*speed-player.y+2,high);
   if(cockpit&&y<player.y+1.95&&(x-player.x)**2+(z-player.z)**2<2.56)continue;
   if(y<.035||y<this.shelter.height(x,z)+.035||y<terrainHeight(this.terrain,x,z)+.035||y<terrainWater(this.terrain,x,z)+.035)continue;
   const out=snow?this.snowPositions:this.positions,j=snow?ns++*3:nr++*6;
   out[j]=x;out[j+1]=y;out[j+2]=z;
   if(!snow){
    const length=.23+.32*d;
    out[j+3]=x-wind/speed*length;out[j+4]=y+length;out[j+5]=z+.55/speed*length;
   }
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
