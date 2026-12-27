import * as THREE from 'three';

// Generated once per browser, shared by every world (including the hotel
// window). No network requests, render targets or per-frame texture uploads.
let panorama, pavement;
const clamp=v=>Math.min(1,Math.max(0,v));
function random(seed){
 return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
}
function tile(data,w,h=w,srgb=true){
 const tex=new THREE.DataTexture(data,w,h);
 if(srgb)tex.colorSpace=THREE.SRGBColorSpace;
 tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
 tex.magFilter=THREE.LinearFilter;tex.minFilter=THREE.LinearMipmapLinearFilter;
 tex.generateMipmaps=true;tex.anisotropy=4;tex.needsUpdate=true;
 return tex;
}

// Low-frequency reflection probe, deliberately independent of the visible
// scene. Rooflines and bright gaps read as distinct highlights on curved paint.
export function streetReflection(){
 if(panorama)return panorama;
 const w=256,h=128,data=new Uint8Array(4*w*h),r=random(8214);
 for(let x=0;x<w;x++){
  const block=x>>4,side=x%16,roof=5+((block*37)%15);
  for(let y=0;y<h;y++){
   const k=4*(y*w+x),e=y-h/2,zenith=clamp(e/60),gap=block%4===0||side===15;
   let red=237-114*zenith,green=241-77*zenith,blue=246-35*zenith;
   if(e<0){
    const road=52+35*Math.exp(e*.24);
    red=road;green=road+1;blue=road+4;
   }else if(!gap&&e<roof){
    const window=side%4<2&&e%4!==0,skyFacing=block%3===0;
    const wall=skyFacing?166:75,shade=window?35+r()*74:wall+5*r();
    red=shade+(window?0:12);green=shade;blue=shade+(window?14:-9);
   }
   data[k]=red;data[k+1]=green;data[k+2]=blue;data[k+3]=255;
  }
 }
 panorama=tile(data,w,h);panorama.wrapT=THREE.ClampToEdgeWrapping;
 panorama.mapping=THREE.EquirectangularReflectionMapping;
 return panorama;
}

// Periodic value noise. Frequencies are integers, including on the last texel.
export function noiseField(size,frequencies,seed){
 const rand=random(seed),field=new Float32Array(size*size);
 for(const [cells,gain] of frequencies){
  const grid=Float32Array.from({length:cells*cells},()=>rand()-.5);
  for(let y=0;y<size;y++){
   const v=y*cells/size,iy=Math.floor(v),a=iy*cells,b=(iy+1)%cells*cells;
   const fy=v-iy,ty=fy*fy*(3-2*fy);
   for(let x=0;x<size;x++){
    const u=x*cells/size,ix=Math.floor(u),j=(ix+1)%cells;
    const fx=u-ix,tx=fx*fx*(3-2*fx);
    const top=grid[a+ix]+(grid[a+j]-grid[a+ix])*tx;
    const bottom=grid[b+ix]+(grid[b+j]-grid[b+ix])*tx;
    field[y*size+x]+=(top+(bottom-top)*ty)*gain;
   }
  }
 }
 return field;
}

function asphalt(){
 if(pavement)return pavement;
 const n=512,rand=random(0x516ad),grain=new Float32Array(n*n);
 const wear=noiseField(n,[[3,.85],[8,.42],[21,.28],[58,.17]],43817);
 const color=new Uint8Array(n*n*4),normal=new Uint8Array(n*n*4);
 // Fine broken seams, drawn into the same height and colour tile as the
 // aggregate. A fixed seed keeps damage and tyre marks stable across reloads.
 const seam=new Float32Array(n*n),wrap=(x,y)=>(y&511)*n+(x&511);
 function split(x,y,angle,length,branch){
  for(let t=0;t<length;t++){
   const a=angle+(rand()-.5)*1.25;
   x+=Math.cos(a);y+=Math.sin(a);angle+=(rand()-.5)*.24;
   const ix=Math.floor(x),iy=Math.floor(y);
   for(let j=iy;j<=iy+1;j++)for(let i=ix;i<=ix+1;i++){
    const k=wrap(i,j);
    seam[k]=Math.max(seam[k],clamp(1.2-Math.hypot(i-x,j-y))*(branch?.7:1));
   }
   if(!branch&&rand()<.024)split(x,y,angle+(rand()<.5?1:-1),12+rand()*35,true);
  }
 }
 split(21,120,.58,205,false);split(370,488,-1.23,97,false);
 for(let i=0;i<grain.length;i++){
  const stone=rand()-.5,chip=rand()<.056?rand()-.47:0;
  const c=Math.max(9,80+stone*41+wear[i]*35+chip*66-seam[i]*48);
  color[i*4]=c*.96;color[i*4+1]=c;color[i*4+2]=c*1.065;
  color[i*4+3]=255*clamp(.50+wear[i]*1.24+stone*.13);
  grain[i]=stone*.19+chip*.52-seam[i]*.56;
 }
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const k=4*(y*n+x);
  const a=grain[wrap(x-1,y)]-grain[wrap(x+1,y)],b=grain[wrap(x,y-1)]-grain[wrap(x,y+1)];
  const scale=127/Math.sqrt(1+a*a+b*b);
  normal[k]=128+a*scale;normal[k+1]=128+b*scale;normal[k+2]=128+scale;normal[k+3]=255;
 }
 pavement={map:tile(color,n),normalMap:tile(normal,n,n,false)};
 return pavement;
}

export function streetMaterial(){
 const m=new THREE.MeshStandardMaterial({...asphalt(),roughness:.92});
 // The albedo alpha carries wear. Reuse its existing sample for roughness
 // and thin wet patches. Never allocate a full-resolution mirror pass.
 m.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <map_fragment>',`#include <map_fragment>
    float roadWet = clamp((.92-roughness)*2.0,0.,1.);
    float film = roadWet*smoothstep(.22,.74,sampledDiffuseColor.a);
    diffuseColor.a = opacity;
    diffuseColor.rgb *= 1.0-.25*film;`)
   .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
    roughnessFactor = clamp(roughnessFactor+.09*(.5-sampledDiffuseColor.a)-film*.28,.14,1.);`)
   .replace('#include <opaque_fragment>',`
    float grazing = 1.0-clamp(dot(normal,normalize(vViewPosition)),0.,1.);
    outgoingLight += (0.008 + .18*film)*grazing*grazing*reflectedLight.indirectDiffuse*vec3(.86,1.,1.22)*6.;
    #include <opaque_fragment>`);
 };
 m.customProgramCacheKey=()=> 'asphalt-016';
 return m;
}
export function wetStreet(m,rain){
 const wet=clamp(rain||0);
 m.color.setScalar(1-.24*wet);m.roughness=.92-.50*wet;
 m.normalScale.setScalar(.78-wet*.51);
}

let markings;
export function roadPaint(){
 if(!markings){
  const n=128,r=random(6501),data=new Uint8Array(4*n*n);
  const wear=noiseField(n,[[5,.66],[29,.4]],7854);
  for(let i=0;i<n*n;i++){
   const c=r()<.04-wear[i]*.29?111:206+wear[i]*48+r()*25;
   data[4*i]=c;data[4*i+1]=c;data[4*i+2]=c*.955;data[4*i+3]=255;
  }
  markings=tile(data,n);
 }
 return new THREE.MeshStandardMaterial({map:markings,roughness:.83});
}

// Keep the existing map, shadows, damage masks and draw batches. Snow is
// part of the lit albedo, never a second transparent plane above the road.
export function snowSurface(material,cover,kind='ground'){
 const before=material.onBeforeCompile,key=material.customProgramCacheKey();
 const distribution=kind==='street'?`
   float tirePack=.72+.25*(sampledDiffuseColor.a-.5);
   #ifdef USE_COLOR
    tirePack*=.57+.43*smoothstep(.84,1.,vColor.g);
   #endif
   snowLayer*=tirePack;`:kind==='leaf'?`
   snowLayer*=.34+.42*abs(snowUp);`:`
   snowLayer*=smoothstep(.15,.83,snowUp);`;
 material.onBeforeCompile=function(shader,renderer){
  before.call(this,shader,renderer);
  shader.uniforms.surfaceSnow=cover;
  shader.fragmentShader='uniform float surfaceSnow;\n'+shader.fragmentShader
   .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
   if(surfaceSnow>.001){
    float snowUp=dot(normal,viewMatrix[1].xyz);
    float grain=clamp(dot(diffuseColor.rgb,vec3(.75,1.5,.75)),0.,1.);
    float snowLayer=smoothstep(.0,.97,surfaceSnow*(.87+.28*grain));
    ${distribution}
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.75,.83,.91)*(.82+.18*grain),snowLayer);
    roughnessFactor=mix(roughnessFactor,.88,snowLayer);
   }`);
 };
 material.customProgramCacheKey=()=>key+'-snow-'+kind;
}

// A small, terrain-following additive light footprint. All distant sources
// share ONE draw call; no extra Three.js lights, shadow maps or per-source
// textures. Depth testing keeps the glow behind opaque walls and vehicles.
export class GroundLightBatch{
 constructor(root,capacity){
  this.capacity=capacity;this.count=0;this.side=7;const n=this.side,vertices=n*n;
  this.geometry=new THREE.BufferGeometry();
  this.positions=new Float32Array(capacity*vertices*3);this.colors=new Float32Array(capacity*vertices*4);
  this.geometry.setAttribute('position',new THREE.BufferAttribute(this.positions,3).setUsage(THREE.DynamicDrawUsage));
  this.geometry.setAttribute('color',new THREE.BufferAttribute(this.colors,4).setUsage(THREE.DynamicDrawUsage));
  const indices=[];
  for(let k=0;k<capacity;k++)for(let j=0;j<n-1;j++)for(let i=0;i<n-1;i++){
   const a=k*vertices+j*n+i;indices.push(a,a+n,a+1,a+1,a+n,a+n+1);
  }
  this.geometry.setIndex(indices);this.geometry.setDrawRange(0,0);
  this.material=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false,side:THREE.DoubleSide});
  // Attenuate alpha, not the emitted colour, in atmospheric fog.
  this.material.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <fog_fragment>',
   '#ifdef USE_FOG\n#ifdef FOG_EXP2\nfloat lightFog = 1.0-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);\n#else\nfloat lightFog = smoothstep(fogNear,fogFar,vFogDepth);\n#endif\ngl_FragColor.a *= 1.0-lightFog;\n#endif');};
  this.mesh=new THREE.Mesh(this.geometry,this.material);this.mesh.name='Batched distant ground light';this.mesh.frustumCulled=false;this.mesh.visible=false;
  this.mesh.userData.noImpact=true;this.mesh.renderOrder=3;root.add(this.mesh);
 }
 begin(){this.count=0;}
 add(x,z,yaw,width,length,colour,strength,height){
  if(this.count>=this.capacity||strength<=0)return;
  const n=this.side,vertices=n*n,c=Math.cos(yaw),s=Math.sin(yaw);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
   const u=2*i/(n-1)-1,v=2*j/(n-1)-1,k=this.count*vertices+j*n+i;
   const px=x+c*u*width+s*v*length,pz=z-s*u*width+c*v*length;
   const h=height(px,pz);
   const alpha=Math.max(0,1-u*u-v*v)**2*strength;
   this.positions[3*k]=px;this.positions[3*k+1]=Number.isFinite(h)?h:0;this.positions[3*k+2]=pz;
   this.colors[4*k]=colour.r;this.colors[4*k+1]=colour.g;this.colors[4*k+2]=colour.b;this.colors[4*k+3]=Number.isFinite(h)?alpha:0;
  }
  this.count++;
 }
 end(){
  this.geometry.setDrawRange(0,this.count*(this.side-1)**2*6);
  this.geometry.attributes.position.needsUpdate=this.geometry.attributes.color.needsUpdate=true;
  this.mesh.visible=this.count>0&&this.material.opacity>.005;
 }
 setLevel(level){this.material.opacity=Math.max(0,Math.min(1,level));this.mesh.visible=this.count>0&&level>.005;}
 dispose(){this.mesh.removeFromParent();this.geometry.dispose();this.material.dispose();}
}
