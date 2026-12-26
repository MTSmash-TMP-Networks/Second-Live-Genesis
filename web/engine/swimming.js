import * as THREE from 'three';
import {frontierLine,terrainHeight,terrainWater} from './world_collision_math.js';

const TAU=Math.PI*2,limit=36;
const smooth=THREE.MathUtils.smoothstep;

// Match the three corners of the visible coastal triangle. The bed stays
// authoritative and level. Only the ripples and the pose follow the swell.
function swell(doc,x,z,time,storm){
 const c=doc.frontier,d=x-frontierLine(c.shore,z);
 const amount=smooth(c.level-terrainHeight(doc,x,z),.12,2.4)*smooth(d,-2,8);
 return amount*(.9+storm)*(.061*Math.sin(x*.74+z*.24+time*1.95)+.032*Math.sin(z*.58-x*.42-time*1.39));
}
function surface(doc,x,z,time,storm,plane){
 const level=terrainWater(doc,x,z);
 plane.dx=plane.dz=0;
 const h=doc.half,s=doc.step;
 // Storm troughs can dip below zero. Only the water mask marks a dry bank.
 if(!level)return null;
 if(!doc.frontier||x<130)return level;
 const step=x<h+s?s:2*s;
 const a=x<h+s?Math.floor(x/s)*s:h+s+Math.floor((x-h-s)/step)*step,b=Math.floor(z/s)*s;
 const upper=(x-a)/step+(z-b)/s>1;
 const X=upper?a+step:a,Z=upper?b+s:b;
 const y=swell(doc,X,Z,time,storm);
 const dx=upper?-step:step,dz=upper?-s:s;
 plane.dx=(swell(doc,X+dx,Z,time,storm)-y)/dx;
 plane.dz=(swell(doc,X,Z+dz,time,storm)-y)/dz;
 return level+y+plane.dx*(x-X)+plane.dz*(z-Z);
}

function foam(){
 const n=96,data=new Uint8Array(n*n*4);
 for(let i=0;i<n*n;i++){
  const x=(i%n+.5)*2/n-1,y=(Math.floor(i/n)+.5)*2/n-1,t=Math.atan2(y,x);
  const a=Math.sin(t*7)+.6*Math.cos(t*13);
  const r=Math.hypot(x,y)+.022*a;
  const crest=Math.exp(-((r-.78)**2)*720)+.54*Math.exp(-((r-.59)**2)*380);
  const bubbles=Math.max(0,.44+.29*Math.cos(21*t+6*a)+.26*Math.sin(5*t)+.21*Math.sin(37*t));
  data[i*4]=data[i*4+1]=data[i*4+2]=255;
  data[i*4+3]=255*Math.min(1,crest*bubbles);
 }
 const map=new THREE.DataTexture(data,n,n);
 map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;
 map.needsUpdate=true;
 return map;
}

// One lazy, fixed-size batch regardless of how many players share the lake.
// A wake stays at the stroke's contact point, not glued to the avatar.
export class SwimWater{
 constructor(scene){
  this.scene=scene;
  this.people=new WeakMap();
  this.rings=Array.from({length:limit},()=>({end:0}));this.cursor=0;
  this.matrix=new THREE.Matrix4();this.color=new THREE.Color();this.plane={};
 }
 add(x,z,now,size){
  const ring=this.rings[this.cursor++%limit];
  this.until=now+1.26;
  Object.assign(ring,{x,z,end:this.until,size});
 }
 sample(person,doc,point,yaw,fast,dt,time,storm,near=true){
  const {x,y,z}=point;
  let s=this.people.get(person);
  const fresh=!s||time-s.time>.25||Math.hypot(x-s.x,z-s.z)>1.5;
  if(fresh){
   s={time,x,z,phase:0,stroke:0,turn:0};this.people.set(person,s);
  }
  const moving=Math.hypot(x-s.x,z-s.z)>.15*dt;
  // Face the physical stroke even while strafing with the look camera.
  const goal=moving?Math.atan2(s.x-x,s.z-z)-yaw:0;
  const delta=goal-s.turn;
  s.turn+=Math.atan2(Math.sin(delta),Math.cos(delta))*(1-Math.exp(-dt*9));
  s.stroke+=((moving?1:0)-s.stroke)*(1-Math.exp(-dt*7));
  const rate=THREE.MathUtils.lerp(.47,fast?1.27:.85,s.stroke);
  const phase=s.phase+dt*TAU*rate;
  s.contact=phase>=TAU||fresh;
  s.x=x;s.z=z;s.time=time;s.phase=phase%TAU;
  s.depth=surface(doc,x,z,time,storm,this.plane)-y;
  if(near&&s.contact){
   yaw+=s.turn;
   this.add(x,z,time,fresh?1.08:.80);
   for(const side of [-.32,.32]){
    const reach=.22+s.stroke*.31;
    this.add(x+side*Math.cos(yaw)-reach*Math.sin(yaw),z-side*Math.sin(yaw)-reach*Math.cos(yaw),time,.57+.31*s.stroke);
   }
  }
  return s;
 }
 draw(doc,time,storm,night){
  if(!(time<this.until)){
   if(this.mesh){this.mesh.count=0;this.mesh.visible=false;}
   return;
  }
  if(!this.mesh){
   const mat=new THREE.MeshBasicMaterial({map:foam(),transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
   mat.forceSinglePass=true;
   const mesh=this.mesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(2,2),mat,limit);
   mesh.name='Swimming ripples';mesh.frustumCulled=false;mesh.raycast=()=>{};
   mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);this.scene.add(mesh);
  }
  const mesh=this.mesh,plane=this.plane;
  let i=0;
  for(const ring of this.rings){
   if(ring.end<=time)continue;
   const {x,z,size}=ring,t=1-(ring.end-time)/1.26;
   const y=surface(doc,x,z,time,storm,plane);
   if(y===null)continue;
   const r=size*(.18+t*.89);
   mesh.setMatrixAt(i,this.matrix.set(r,0,0,x, r*plane.dx,r*plane.dz,-1,y+.018, 0,r,0,z, 0,0,0,1));
   const light=(1-night*.99)**2*Math.min(1,t*18)*(1-t)**2*.28;
   mesh.setColorAt(i++,this.color.setRGB(.65*light,light,light));
  }
  mesh.count=i;mesh.visible=i>0;
  if(i)mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
 }
 dispose(){
  const m=this.mesh;
  if(!m)return;
  m.removeFromParent();m.dispose();m.geometry.dispose();m.material.map.dispose();m.material.dispose();
 }
}
