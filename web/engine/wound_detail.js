import * as THREE from 'three';
import {terrainWater} from './world_collision_math.js';

// A stable weave, uneven absorption and a small split across the grain.
// Generate these limited-size maps once, never during an animation frame.
const materials=new Map();
const clamp=x=>Math.min(1,Math.max(0,x));
function noiseField(rand){
 const grid=Float32Array.from({length:4096},()=>rand()-.5);
 const at=(x,y)=>grid[(x&63)+(y&63)*64];
 return (x,y)=>{
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  return (at(i,j)*(1-u)+at(i+1,j)*u)*(1-v)+(at(i,j+1)*(1-u)+at(i+1,j+1)*u)*v;
 };
}
export function impactStainMaterial(kind,variant=0){
 const key=kind+'-'+variant;
 if(materials.has(key))return materials.get(key);
 const n=96,pixels=new Uint8Array(n*n*4);
 let seed=8735+variant*1921;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const noise=noiseField(rand);
 const slant=[.38,-.72,.1][variant],lean=[-.21,.17,-.03][variant];
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const u=(i+.5)/n*2-1,v=(j+.5)/n*2-1,off=4*(j*n+i);
  const grain=rand()-.5,warp=noise(i*.093,j*.076),weft=noise(i*.28,j*.22);
  const thread=(i%3===0?1:0)+(j%3===0?1:0);
  const x=u+lean*v+.16*warp,y=v+.09+.09*weft;
  const r=Math.hypot(x*(variant===1?1.26:1),y*(variant===2?1.12:.9));
  const irregular=.24*warp+.17*weft+.072*grain;
  const density=clamp(1.13-r+.16*grain-.055*thread);
  let red,green,blue,alpha;
  if(kind==='bruise'){
   // Soft muted discolouration for blunt contact.
   alpha=clamp((.71+irregular-r)*1.7)*.57;
   red=149-72*density;green=91-55*density;blue=79-23*density;
  }else if(kind==='blast'){
   alpha=clamp((.62+irregular-r)*3.2)*(.72+grain*.35);
   red=98-75*density;green=86-69*density;blue=74-51*density;
  }else{
   // Liquid wicks further along individual threads. A thin diffuse fringe
   // lets the original jacket colour and shading remain visible.
   const wick=noise(i*.39,j*.038),cross=noise(i*.043,j*.37);
   const absorb=.4-r+irregular+.11*wick+.08*cross;
   const seep=clamp(.24+absorb*4.4);
   const veil=clamp(.27+absorb*1.6);
   alpha=.67*seep+.25*veil;
   const trail=Math.abs(u+lean*v*.46+.06*warp+.013*grain);
   if(v<-.16){
    const lower=[.82,.61,.71][variant];
    alpha=Math.max(alpha,clamp((.077+wick*.14-trail)*12)*clamp((lower+v+.09*weft)*6)*.66);
   }
   const shade=clamp(.38*seep+.46*veil+.1*grain+.22*weft-.045*thread);
   red=131-70*shade;green=45-34*shade;blue=36-21*shade;
   // Small recessed seam and a raised frayed edge with a local shadow.
   const split=v-slant*u-.037*weft+.021*grain;
   const rim=Math.hypot(u*1.25,split*2.35)+.052*warp+.035*grain;
   if(rim<.19){
    const inside=clamp((.124-rim)*54);
    const lit=split<0?105+82*weft+34*grain:43+39*grain;
    red=lit*(1-inside)+14*inside;green=red*.77;blue=red*.69;
    alpha=.84+.16*inside;
   }
   const fold=Math.abs(v-slant*u*.76-.045*warp);
   if(rim>.19&&fold<.13&&Math.abs(u)<.65){
    const weight=clamp((.65-Math.abs(u))*2.4)*clamp((.13-fold)*8);
    if(split<0){red+=42*weight;green+=25*weight;blue+=19*weight;}
    else{red*=1-.28*weight;alpha+=.16*weight;}
   }
  }
  pixels[off]=red;pixels[off+1]=green;pixels[off+2]=blue;
  pixels[off+3]=255*clamp(alpha)*clamp((.97-Math.max(Math.abs(u),Math.abs(v)))*22);
 }
 const map=new THREE.DataTexture(pixels,n,n);
 map.colorSpace=THREE.SRGBColorSpace;map.generateMipmaps=true;
 map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
 const material=new THREE.MeshLambertMaterial({map,transparent:true,depthWrite:false,alphaTest:.016,
  polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,side:THREE.DoubleSide});
 material.forceSinglePass=true;materials.set(key,material);return material;
}
export function woundAppearance(w){
 const kind=w.kind==='blast'?'blast':w.kind==='bruise'||w.zone==='head'?'bruise':'shot';
 const size=w.zone==='head'?.111:kind==='blast'?.36:kind==='bruise'?.18:w.weapon==='shotgun'?.14:.109;
 const variant=kind==='shot'?Math.abs(w.id-1)%3:0;
 return {kind,size,variant};
}
function region(label,zone){
 if(!label||!/^(Body|Hair|Outfit_|Skin_|Shoes|Top_|Trousers)/.test(label))return true;
 if(zone==='head')return label==='Body';
 if(zone==='left-leg'||zone==='right-leg')return /^(Outfit_|Shoes|Trousers)/.test(label);
 return /^(Outfit_|Top_)/.test(label);
}
// Rocketbox disables avatar raycasting for normal gameplay. Sample just the
// visible garment in actor coordinates. A missed capsule edge is projected
// onto the nearest facing triangle instead of painting a floating quad.
const pts=[],mapped=new Int32Array(4096);
function project(mesh,rootInverse,query,dir,radius){
 const source=mesh.geometry,attrs=source.attributes,count=attrs.position.count;
 if(!mesh.isSkinnedMesh||count>mapped.length||!attrs.normal||!attrs.skinWeight||!attrs.skinIndex)return null;
 mesh.updateMatrixWorld(true);
 const transform=new THREE.Matrix4().multiplyMatrices(rootInverse,mesh.matrixWorld);
 const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
 for(let i=0;i<count;i++)mesh.getVertexPosition(i,pts[i]??=new THREE.Vector3()).applyMatrix4(transform);
 const index=source.index?.array,n=index?.length??count,ray=new THREE.Ray(query.clone().addScaledVector(dir,-.48),dir);
 const tri=new THREE.Triangle(a,b,c),p=new THREE.Vector3(),normal=new THREE.Vector3(),origin=new THREE.Vector3();
 let best=Infinity,found=false;
 const selected=[];
 for(let i=0;i<n;i+=3){
  const ia=index?index[i]:i,ib=index?index[i+1]:i+1,ic=index?index[i+2]:i+2;
  tri.set(pts[ia],pts[ib],pts[ic]);
  if(Math.max(a.y,b.y,c.y)<query.y-.44||Math.min(a.y,b.y,c.y)>query.y+.44)continue;
  tri.getNormal(normal);
  if(normal.dot(dir)>-.01)continue;
  tri.closestPointToPoint(query,p);
  const distance=p.distanceToSquared(query);
  if(distance>.36)continue;
  selected.push(ia,ib,ic);
  const hit=ray.intersectTriangle(a,b,c,false,p);
  const score=hit?ray.origin.distanceToSquared(p):1+distance;
  if(score<best){
   if(!hit)tri.closestPointToPoint(query,p);
   origin.copy(p);best=score;found=true;
  }
 }
 if(!found||origin.distanceToSquared(query)>.16)return null;
 const x=dir.clone().cross(Math.abs(dir.y)>.9?new THREE.Vector3(0,0,1):new THREE.Vector3(0,1,0)).normalize();
 const y=x.clone().cross(dir).normalize();
 // Copy only the affected triangles, including authored skin weights. This
 // follows the shoulder, spine or knee across every subsequent animation.
 const positions=[],normals=[],bones=[],weights=[],uv=[],faces=[];
 mapped.fill(-1,0,count);
 for(let i=0;i<selected.length;i+=3){
  tri.set(pts[selected[i]],pts[selected[i+1]],pts[selected[i+2]]);
  tri.closestPointToPoint(origin,p);
  if(p.distanceToSquared(origin)>radius*radius*.5)continue;
  for(let k=i;k<i+3;k++){
   const j=selected[k];
   if(mapped[j]>=0){faces.push(mapped[j]);continue;}
   mapped[j]=positions.length/3;faces.push(mapped[j]);p.copy(pts[j]).sub(origin);
   uv.push(.5+p.dot(x)/radius,.5+p.dot(y)/radius);
   for(let d=0;d<3;d++){
    positions.push(attrs.position.getComponent(j,d));normals.push(attrs.normal.getComponent(j,d));
   }
   for(let d=0;d<4;d++){
    bones.push(attrs.skinIndex.getComponent(j,d));weights.push(attrs.skinWeight.getComponent(j,d));
   }
  }
 }
 if(!positions.length)return null;
 const geometry=new THREE.BufferGeometry();geometry.setIndex(faces);
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
 geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(bones,4));
 geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
 return {geometry,best};
}
export function skinnedWound(root,w,dir){
 const parts=root.userData.realistic?.parts;
 if(!parts)return null;
 const {size,kind,variant}=woundAppearance(w),point=new THREE.Vector3(...w.point);
 const inverse=root.matrixWorld.clone().invert();
 let mark=null,score=Infinity,source=null;
 for(const {mesh,label} of parts){
  if(!mesh.visible||!region(label,w.zone))continue;
  const patch=project(mesh,inverse,point,dir,size);
  if(!patch)continue;
  if(patch.best>=score){patch.geometry.dispose();continue;}
  mark?.dispose();mark=patch.geometry;score=patch.best;source=mesh;
 }
 if(!mark)return null;
 const result=new THREE.SkinnedMesh(mark,impactStainMaterial(kind,variant));
 result.frustumCulled=false;result.bindMode=source.bindMode;
 result.bind(source.skeleton,source.bindMatrix);
 result.userData.ownedGeometry=true;
 source.add(result);return result;
}

// R stores the local arrival time of the spreading liquid, G the smaller
// detached drops. They stay at fixed locations as the main patch grows.
let groundPattern;
function poolPattern(){
 if(groundPattern)return groundPattern;
 const n=192,data=new Uint8Array(n*n*4);
 let seed=34161;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const noise=noiseField(rand);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const u=(i+.5)*2/n-1,v=(j+.5)*2/n-1,k=4*(i+n*j);
  const patch=noise(i*.052,j*.052),wick=noise(i*.162,j*.162),grain=rand()-.5;
  const x=u+.21*noise(i*.026,j*.031),y=v+.24*noise(j*.025,i*.022+12);
  const r=Math.min(Math.hypot(x,y*1.12),.34+.84*Math.hypot(x-.45,y+.22),
   .41+.98*Math.hypot(x+.38,y-.36),.45+1.23*Math.hypot(x+.52,y+.23));
  data[k]=255*clamp(r+.075*patch+.045*wick+.021*grain);
  data[k+2]=255*clamp(.5+.75*patch+.35*wick+.23*grain);
  data[k+3]=255*clamp((.98-Math.max(Math.abs(u),Math.abs(v)))*22);
 }
 for(let d=0;d<32;d++){
  const a=rand()*Math.PI*2,c=Math.cos(a),s=Math.sin(a),r=.62+.29*rand();
  const x=(1+c*r)*n/2,y=(1+s*r)*n/2,w=.84+2.55*rand()**3,len=w*(1+rand()*.78);
  for(let j=Math.floor(y)-7;j<=y+7;j++)for(let i=Math.floor(x)-7;i<=x+7;i++){
   const dx=i-x,dy=j-y,k=4*(i+n*j)+1;
   const distance=Math.hypot((c*dx+s*dy)/len,(s*dx-c*dy)/w);
   data[k]=Math.max(data[k],255*clamp((1.1-distance)*3.2));
  }
 }
 const map=new THREE.DataTexture(data,n,n);
 map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;
 map.needsUpdate=true;return groundPattern=map;
}
const POOL_TIME=55;
function poolMaterial(clock){
 const material=new THREE.MeshStandardMaterial({map:poolPattern(),transparent:true,flatShading:true,
  depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,envMapIntensity:.5});
 material.onBeforeCompile=shader=>{
  shader.uniforms.poolClock=clock;
  shader.vertexShader='uniform float poolClock; attribute float poolBirth; varying float poolAge;\n'+
   shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\npoolAge=max(0.,poolClock-poolBirth);');
  shader.fragmentShader='varying float poolAge;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
   vec4 field=texture2D(map,vMapUv);
   float depth=.68-.55*exp(-.65*poolAge)-field.r;
   float front=smoothstep(-.046,.028,depth);
   float body=smoothstep(.006,.078,depth);
   float dry=smoothstep(5.,33.,poolAge);
   float wet=max(body,field.g*.8)*(1.-dry);
   float rim=smoothstep(-.01,.018,depth)*(1.-smoothstep(.018,.049,depth));
   vec3 tint=mix(vec3(.086,.004,.006),vec3(.195,.006,.009),max(body,field.g));
   tint=mix(tint,vec3(.058,.008,.005),dry)*(.67+field.b*.52);
   diffuseColor.rgb=tint;
   diffuseColor.a=max(front*(.67+.29*body),field.g*.89)*field.a*smoothstep(0.,.26,poolAge)*
    (1.-smoothstep(36.,${POOL_TIME}.,poolAge));
   if(diffuseColor.a<.012)discard;`)
   .replace('#include <roughnessmap_fragment>','float roughnessFactor=mix(.93,.21+.12*field.b,wet);')
   .replace('#include <normal_fragment_maps>',`
    // A small raised meniscus catches directional light on the wet edge.
    float height=(body*.0016+rim*.001+field.g*.001+field.b*.0005)*(1.-dry);
    vec3 dp=-dFdx(vViewPosition),dq=-dFdy(vViewPosition);
    vec3 p=cross(dq,normal),q=cross(normal,dp);
    normal=normalize(normal-(p*dFdx(height)+q*dFdy(height))/max(dot(dp,p),1.e-10));`);
 };
 return material;
}

// Keep one indexed, reusable draw for all victims. Project once per life,
// sampling the same walkable floor as the player, never the roof above it.
const GRID=6,ROW=GRID+1,VERTICES=ROW*ROW,CENTER=VERTICES>>1,INDICES=GRID*GRID*6;
const bleedingWeapons=new Set(['pistol','rifle','m16','shotgun','launcher']);
export class GroundBloodPools{
 constructor(scene,surfaceHeight,capacity=24){
  this.surfaceHeight=surfaceHeight;this.capacity=capacity;this.clock={value:0};
  this.seen=new Set();this.axis=new THREE.Vector3();this.valid=new Uint8Array(VERTICES);
  this.floorY=new Float64Array(capacity);
  const geometry=this.geometry=new THREE.BufferGeometry(),n=capacity*VERTICES;
  this.position=new THREE.BufferAttribute(new Float32Array(n*3),3).setUsage(THREE.DynamicDrawUsage);
  this.birth=new THREE.BufferAttribute(new Float32Array(n),1).setUsage(THREE.DynamicDrawUsage);
  this.indices=new THREE.BufferAttribute(new Uint16Array(capacity*INDICES),1).setUsage(THREE.DynamicDrawUsage);
  const uv=new THREE.BufferAttribute(new Float32Array(n*2),2);
  for(let i=0;i<n;i++)uv.setXY(i,i%ROW/GRID,Math.floor(i/ROW)%ROW/GRID);
  geometry.setAttribute('uv',uv);geometry.setAttribute('position',this.position);
  geometry.setAttribute('poolBirth',this.birth);geometry.setIndex(this.indices);
  const mesh=this.mesh=new THREE.Mesh(geometry,poolMaterial(this.clock));
  mesh.name='Ground blood pools';mesh.frustumCulled=false;mesh.renderOrder=4;mesh.receiveShadow=true;
  mesh.userData.noImpact=true;mesh.userData.prepareWeather=true;
  scene.add(mesh);this.clear();
 }
 clear(){
  this.clock.value=0;this.terrain=null;this.seen.clear();this.count=this.cursor=this.projected=0;
  this.checkIndex=this.nextCheck=0;
  this.geometry.setDrawRange(0,0);this.mesh.visible=false;
 }
 step(dt,terrain){
  this.terrain=terrain;this.clock.value+=dt;this.projected=0;
  if(this.count&&this.clock.value-this.latest>=POOL_TIME){
   this.count=this.cursor=0;this.geometry.setDrawRange(0,0);this.mesh.visible=false;
  }
  // Floors can be destroyed or excavated. Recheck one support at a time,
  // without reprojecting every patch in a crowd.
  if(this.count&&this.clock.value>=this.nextCheck){
   this.nextCheck=this.clock.value+.05;
   const slot=this.checkIndex++%this.count,i=slot*VERTICES+CENTER;
   if(!Number.isFinite(this.floorY[slot])||this.clock.value-this.birth.getX(i)>=POOL_TIME)return;
   const x=this.position.getX(i),z=this.position.getZ(i),y=this.floorY[slot];
   const h=this.surfaceHeight(x,y+.3,z);
   if(!this.supported(x,z,h,y)||Math.abs(h+.005-this.position.getY(i))>.035){
    this.indices.array.fill(0,slot*INDICES,(slot+1)*INDICES);
    this.indices.needsUpdate=true;
    this.floorY[slot]=NaN;
   }
  }
 }
 observe(p,age,g){
  if(!p.dead||p.fatalHit!==true||!bleedingWeapons.has(p.hitWeapon)||!Number.isFinite(age)||age>=POOL_TIME)return;
  const key=p.slot+'|'+p.life+'|'+p.hitSeq;
  if(this.seen.has(key)||this.projected>=2)return;
  this.projected++;
  if(this.seen.size>=256)this.seen.delete(this.seen.values().next().value);
  this.seen.add(key);
  // The actual settled root may point away from the original facing after
  // knockback. Its local up-axis runs from feet towards the fallen shoulders.
  const axis=this.axis.set(0,1,0).applyQuaternion(g.quaternion);
  axis.y=0;axis.normalize();
  const seed=Math.imul(p.slot^Math.imul(p.life||0,371)^Math.imul(p.hitSeq||0,149),0x9e3779b1)>>>0;
  const side=(seed&1?1:-1)*(.13+.07*((seed>>1)&255)/255);
  const x=g.position.x+1.22*axis.x+side*axis.z,z=g.position.z+1.22*axis.z-side*axis.x;
  const y=p.position[1],center=this.surfaceHeight(x,y+.3,z);
  if(!this.supported(x,z,center,y))return;
  const angle=seed/4294967296*2*Math.PI,c=Math.cos(angle),s=Math.sin(angle);
  const size=.61+.12*clamp(p.hitStrength??.5)+.055*((seed>>9)&255)/255;
  const base=this.cursor*VERTICES,birth=this.clock.value-Math.max(.09,age-.55);
  for(let i=0;i<VERTICES;i++){
   const u=(i%ROW*2/GRID-1)*size,v=(Math.floor(i/ROW)*2/GRID-1)*size*.87;
   const X=x+c*u-s*v,Z=z+s*u+c*v,Y=i===CENTER?center:this.surfaceHeight(X,y+.3,Z);
   this.valid[i]=this.supported(X,Z,Y,y);
   this.position.setXYZ(base+i,X,(this.valid[i]?Y:center)+.005,Z);
   this.birth.setX(base+i,birth);
  }
  // Discard triangles straddling a high step or a water edge instead of
  // bridging across unsupported air. Unused triangles are degenerate.
  let k=this.cursor*INDICES;
  const triangle=(a,b,c)=>{
   if(!this.valid[a]||!this.valid[b]||!this.valid[c])return;
   const A=this.position.getY(base+a),B=this.position.getY(base+b),C=this.position.getY(base+c);
   if(Math.max(A,B,C)-Math.min(A,B,C)>.115)return;
   this.indices.array[k++]=base+a;this.indices.array[k++]=base+b;this.indices.array[k++]=base+c;
  };
  for(let j=0;j<GRID;j++)for(let i=0;i<GRID;i++){
   const a=j*ROW+i;
   triangle(a,a+ROW,a+1);triangle(a+ROW,a+ROW+1,a+1);
  }
  this.indices.array.fill(base,k,(this.cursor+1)*INDICES);
  this.floorY[this.cursor]=y;
  this.position.needsUpdate=this.birth.needsUpdate=this.indices.needsUpdate=true;
  this.cursor=(this.cursor+1)%this.capacity;this.count=Math.min(this.count+1,this.capacity);
  this.latest=this.count===1?birth:Math.max(this.latest,birth);
  this.geometry.setDrawRange(0,this.count*INDICES);this.mesh.visible=true;
 }
 supported(x,z,h,y){
  if(!Number.isFinite(h)||Math.abs(h-y)>.3)return false;
  const water=terrainWater(this.terrain,x,z);
  return !water||h>water+.015;
 }
}
