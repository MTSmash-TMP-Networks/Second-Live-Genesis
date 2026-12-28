import {DebrisContacts} from './debris_physics.js';
import * as THREE from 'three';
import {clip,carve} from './harbor_fracture.js';
import {noiseField} from './street_finish.js';

// Short-lived local presentation. Blocks and their glass share transforms;
// the simulation remains authoritative for all walking and collision.
const gravity=9.81;
const clamp=t=>Math.max(0,Math.min(1,t));
const ease=t=>t*t*(3-2*t);
function generator(key){
 let state=71;
 for(const ch of key)state=Math.imul(state,31)+ch.charCodeAt(0);
 return ()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)>>>8)/16777216;
}

// Cut the restaurant's textured shell into storeys and bays. Work on
// convex polygons and interpolate UVs on both sides of each broken edge.
// Cache only immutable model-space polygons, never the material or scene.
const templates=new WeakMap();
export function prepareShell(g){
 if(templates.has(g))return templates.get(g);
 const {position:p,uv}=g.attributes,index=g.index;
 const vertices=Array.from({length:p.count},(_,i)=>[p.getX(i),p.getY(i),p.getZ(i),uv.getX(i),uv.getY(i)]);
 const faces=[];
 const planes=[[1,3.55],[1,7.39],[0,-2.62],[0,.05],[0,2.38],[2,-7],[2,-3.3],[2,.8],[2,4.1],[2,7.5]];
 function split(poly,level){
  while(level<planes.length){
   const [axis,k]=planes[level++];
   let lo=Infinity,hi=-Infinity;
   for(const v of poly){lo=Math.min(lo,v[axis]);hi=Math.max(hi,v[axis]);}
   if(lo>=k-.001||hi<=k+.001)continue;
   const a=[],b=[];
   let u=poly[poly.length-1];
   for(const v of poly){
    const from=u[axis]-k,to=v[axis]-k;
    if(from*to<0){
     const f=from/(from-to);
     const hit=u.map((x,i)=>x+(v[i]-x)*f);
     a.push(hit);b.push(hit);
    }
    if(to<=0)a.push(v);
    if(to>=0)b.push(v);
    u=v;
   }
   split(a,level);split(b,level);
   return;
  }
  faces.push(poly);
 }
 for(let i=0;i<(index?.count??p.count);i+=3){
  split([0,1,2].map(j=>vertices[index?index.getX(i+j):i+j]),0);
 }
 templates.set(g,faces);return faces;
}

// Distinct chunks detach later as the failure front reaches their support.
// Each has an analytic initial fall, dissipative rebound and settling phase.
// The client can catch up after a long frame without running missed substeps.
function trajectory(x,y,z,site,point,rand,small,partial){
 const dx=x-point[0],dz=z-point[2],distance=Math.hypot(dx,dz);
 const influence=1/(1+.08*(distance*distance+(y-point[1])**2));
 const delay=.016*distance+.016*y+.12*rand();
 // Overhanging panels peel outwards. A whole shell falls inwards.
 const pull=partial?-.16:.065;
 const vx=(site.x-x)*pull+dx*influence*1.17+(rand()-.5)*(small?5:1.75);
 const vz=(site.z-z)*pull+dz*influence*1.17+(rand()-.5)*(small?5:1.75);
 const vy=small?1.7+rand()*4.6:influence*1.95;
 const floor=small?.06:.17;
 const speed=Math.sqrt(vy*vy+2*gravity*Math.max(.01,y-floor));
 const fall=(vy+speed)/gravity;
 const up=Math.min(small?2.8:1.8,speed*(small?.29:.12));
 const bounce=2*up/gravity;
 const spin=(small?11:.95)*(.45+rand());
 const axis=new THREE.Vector3(rand()-.5,(rand()-.5)*.51,rand()-.5).normalize();
 const rot=new THREE.Quaternion(),offset=new THREE.Vector3(),scale=new THREE.Vector3();
 const transform=new THREE.Matrix4();
 return {transform,delay,end:delay+fall+bounce+.42,update(age){
  const t=Math.max(0,age-delay),land=Math.min(t,fall),after=Math.max(0,t-fall);
  const hop=Math.min(after,bounce),settle=ease(clamp((after-bounce)/.42));
  const move=land+.29*hop;
  const h=t<fall?y+vy*t-.5*gravity*t*t:floor+up*hop-.5*gravity*hop*hop;
  offset.set(x+vx*move,h-.26*settle,z+vz*move);
  rot.setFromAxisAngle(axis,spin*(land+.31*hop));
  // Debris settles into the persistent rubble beneath it.
  scale.setScalar(1-.999*settle);
  transform.compose(offset,rot,scale);
 }};
}

let dustField;
export function dust(site,point,rand,onlyCuts){
 const size=64;
 if(!dustField){
  const grain=noiseField(size,[[4,.72],[8,.37],[16,.24],[32,.14]],627);
  dustField=Uint8Array.from(grain,v=>Math.round(clamp(.5+v)*255));
 }
 const map=new THREE.DataTexture(dustField,size,size,THREE.RedFormat);
 map.magFilter=map.minFilter=THREE.LinearFilter;
 map.wrapS=map.wrapT=THREE.RepeatWrapping;map.needsUpdate=true;
 const origins=[],flows=[],g=new THREE.InstancedBufferGeometry();
 const base=new THREE.PlaneGeometry(1,1);
 g.setAttribute('position',base.attributes.position);g.setIndex(base.index);
 let duration=0;
 for(let i=0;i<(onlyCuts?24:62);i++){
  // A fast local plume, a pressure front venting from failed floors,
  // then a second, wider ground cloud as the floors hit the rubble.
  const cut=onlyCuts?.[i%onlyCuts.length];
  const burst=i<7,wave=(i%2===1||i>=48)&&!burst,y=burst?point[1]:cut?cut[1]+rand()*cut[4]:rand()*site.h;
  const theta=i*2.39996,u=Math.sin(theta),v=Math.cos(theta);
  const l=.49/Math.max(Math.abs(u),Math.abs(v));
  const x=burst?point[0]+u:cut?cut[0]+cut[3]*(.5+l*u):site.x+site.w*l*u;
  const z=burst?point[2]+v:cut?cut[2]+cut[5]*(.5+l*v):site.z+site.d*l*v;
  const delay=burst?.09*rand():.016*(Math.hypot(x-point[0],z-point[2])+y)+.1*rand()+
   (wave?Math.sqrt(2*y/gravity):0);
  const ttl=1.5+rand()*.84+(wave?.45:0);
  duration=Math.max(duration,delay+ttl);
  origins.push(x,wave?.32:y,z,delay);
  flows.push(u,v,ttl,rand());
 }
 for(const [name,values] of [['originTime',origins],['flow',flows]])
  g.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(values),4));
 g.instanceCount=origins.length/4;
 const mat=new THREE.ShaderMaterial({
  uniforms:{age:{value:0},grain:{value:map},...THREE.UniformsUtils.clone(THREE.UniformsLib.fog)},
  fog:true,transparent:true,depthWrite:false,
  vertexShader:`
   #include <fog_pars_vertex>
   attribute vec4 originTime, flow;
   uniform float age;
   varying vec2 corner;
   varying vec3 plume;
   void main(){
    float t=clamp((age-originTime.w)/flow.z,0.,1.);
    float spread=t*(2.-t);
    vec3 travel=vec3(flow.x,.5+flow.w,flow.y)*(2.+flow.w)*spread;
    vec4 mvPosition=modelViewMatrix*vec4(originTime.xyz+travel,1.);
    float radius=(3.9+3.4*flow.w)*spread*step(t,.999);
    corner=position.xy;
    mvPosition.xy+=corner*radius;
    plume=vec3(t,flow.w,smoothstep(0.,2.8,-mvPosition.z));
    gl_Position=projectionMatrix*mvPosition;
    #include <fog_vertex>
   }`,
  fragmentShader:`
   #include <fog_pars_fragment>
   uniform sampler2D grain;
   varying vec2 corner;
   varying vec3 plume;
   void main(){
    float t=plume.x;
    vec2 uv=corner*.91+plume.y;
    float n=texture2D(grain,uv-vec2(.01,t*.17)).r;
    n=.69*n+.31*texture2D(grain,uv*2.6+vec2(.18*t,.1*t)).r;
    float cloud=1.-smoothstep(.085,.49,length(corner)+(.5-n)*.32);
    float alpha=cloud*(.57+n*.42)*(1.-smoothstep(.34,1.,t))*plume.z;
    vec3 tint=vec3(.69,.58,.47)*(.34+.68*n+.31*corner.y);
    #ifdef USE_FOG
     tint*=.14+.86*smoothstep(.01,.38,dot(fogColor,vec3(.33)));
    #endif
    gl_FragColor=vec4(tint,alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`
 });
 const mesh=new THREE.Mesh(g,mat);
 mesh.name='Collapse dust';mesh.frustumCulled=false;
 return {mesh,duration,setAge(t){mat.uniforms.age.value=t;},dispose(){map.dispose();}};
}


function overlaps(face,box){
 for(let j=0;j<3;j++){
  let low=true,high=true;
  for(const v of face){
   low=low&&v[j]<box[j];high=high&&v[j]>box[j]+box[j+3];
  }
  if(low||high)return false;
 }
 return true;
}

// Subdivide roof plates and the tapered shaft before allowing
// them to rotate. Interpolated corners keep the atlas continuous at t=0.
function subdivide([a,b,c,d],emit){
 const count=(u,v)=>Math.max(1,Math.ceil(Math.hypot(u[0]-v[0],u[1]-v[1],u[2]-v[2])/4.9));
 const nx=count(a,b),ny=count(a,d);
 if(nx===1&&ny===1){emit([a,b,c,d],0);return;}
 const vertex=(x,y)=>a.map((v,k)=>(v+(b[k]-v)*x)*(1-y)+(d[k]+(c[k]-d[k])*x)*y);
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
  const u=i/nx,v=(i+1)/nx,s=j/ny,t=(j+1)/ny;
  emit([vertex(u,s),vertex(v,s),vertex(v,t),vertex(u,t)],i+nx*j);
 }
}

export function startCollapse({group,site,point,key,start,end,detail,instances,cuts=[],onlyCuts}){
 if(!onlyCuts?.length)onlyCuts=null;
 const rand=generator(key),root=new THREE.Group(),source=group.children[0];
 root.name='Collapse '+key;
 const {x,z,w,h,d}=site;
 const focus=onlyCuts?.[0];
 point=point||(focus?focus.slice(0,3).map((v,i)=>v+.5*focus[i+3]):[x,1.5,z-d/2]);
 const cloud=dust(site,point,rand,onlyCuts);
 let lifetime=cloud.duration,age=0,dead=false;
 const contacts=new DebrisContacts(),bodies=[],solids=[],color=new THREE.Color();
 function chunk(a,b,c,small){
  const body=trajectory(a,b,c,site,point,rand,small,!!onlyCuts);
  body.radius=small?.105:.58;
  lifetime=Math.max(lifetime,body.end);bodies.push(body);
  return body;
 }
 function box(a,b,c,W,H,D,ink,small=false){
  if(b<.05)return;
  if(small){solids.push({body:chunk(a,b,c,true),scale:new THREE.Matrix4().makeScale(W,H,D),ink});return;}
  const lo=[a-W/2,b-H/2,c-D/2],size=[W,H,D];
  const add=([p,s])=>{
   const [nx,ny,nz]=s.map(v=>Math.max(1,Math.ceil(v/5.2)));
   const dx=s[0]/nx,dy=s[1]/ny,dz=s[2]/nz;
   const scale=new THREE.Matrix4().makeScale(dx,dy,dz);
   for(let i=0;i<nx;i++)for(let j=0;j<ny;j++)for(let k=0;k<nz;k++){
    const body=chunk(p[0]+(i+.5)*dx,p[1]+(j+.5)*dy,p[2]+(k+.5)*dz);
    body.radius=Math.min(.87,.24*Math.hypot(dx,dy,dz));
    solids.push({body,scale,ink});
   }
  };
  if(!onlyCuts){
   for(const piece of carve([lo,size],cuts))add(piece);
  }else for(const cut of onlyCuts){
   const p=lo.map((v,j)=>Math.max(v,cut[j]));
   const s=size.map((v,j)=>Math.min(lo[j]+v,cut[j]+cut[j+3])-p[j]);
   if(s.every(v=>v>.001))for(const piece of carve([p,s],cuts))add(piece);
  }
 }
 // Dynamic faces are contiguous per body in a single draw. The source
 // textures belong to the district and are never cloned or disposed here.
 const regions=new Map(),shell=detail?.getObjectByName('shell');
 const [ox,oy,oz]=shell?[x,.027,z]:[0,0,0];
 const local=box=>[box[0]-ox,box[1]-oy,box[2]-oz,...box.slice(3)];
 const prior=cuts.map(local),now=onlyCuts?.map(local);
 function panel(face,id,shade){
  if(!prior.length&&!now){emit(face,id,shade);return;}
  // Reject most triangles without generating temporary cut polygons.
  let parts;
  if(now){
   parts=[];
   for(const box of now)if(overlaps(face,box))parts.push(...clip(face,box,true));
   if(!parts.length)return;
  }
  for(const cut of prior)if(overlaps(face,cut)){
   parts=parts?parts.flatMap(piece=>clip(piece,cut)):clip(face,cut);
   if(!parts.length)return;
  }
  if(parts)for(const piece of parts)emit(piece,id,shade);
  else emit(face,id,shade);
 }
 function emit(face,id,shade){
  let a=0,b=0,c=0;
  for(const p of face){a+=p[0];b+=p[1];c+=p[2];}
  a=a/face.length+ox;b=b/face.length+oy;c=c/face.length+oz;
  if(b<.04)return;
  let region=regions.get(id);
  if(!region){region={face:[],a:0,b:0,c:0};regions.set(id,region);}
  region.a+=a;region.b+=b;region.c+=c;
  region.face.push({face,shade});
 }
 let texture=source.material.map;
 if(shell){
  texture=shell.material.map;
  for(const face of prepareShell(shell.geometry)){
   let u=0,v=0,t=0;
   for(const p of face){u+=p[0];v+=p[1];t+=p[2];}
   u/=face.length;v/=face.length;t/=face.length;
   const bay=(u< -2.62?0:u<.05?1:u<2.38?2:3),floor=v<3.55?0:v<7.39?1:2;
   const row=t< -7?0:t< -3.3?1:t<.8?2:t<4.1?3:t<7.5?4:5;
   panel(face,bay+4*row+24*floor,.94);
  }
 }else{
  const {position:p,uv,color:ink}=source.geometry.attributes;
  for(let i=start;i<end;i+=4){
   const face=[];
   for(let j=i;j<i+4;j++)face.push([p.getX(j),p.getY(j),p.getZ(j),uv.getX(j),uv.getY(j)]);
   const id=site.style==='tower'?Math.floor((i-start)/16):i;
   const tint=[ink.getX(i),ink.getY(i),ink.getZ(i)];
   subdivide(face,(piece,j)=>{
    const part=id*100+j*2;
    // Some nearby panels rupture diagonally across the pane itself.
    const [a,b,c,d]=piece;
    if(Math.hypot(a[0]-point[0],a[1]-point[1],a[2]-point[2])<8&&rand()<.64){
     if(rand()<.5){
      panel([a,b,c],part,tint);panel([a,c,d],part+1,tint);
     }else{
      panel([a,b,d],part,tint);panel([b,c,d],part+1,tint);
     }
    }else panel(piece,part,tint);
   });
  }
 }
 const positions=[],coords=[],colors=[],indices=[],slices=[];
 for(const region of regions.values()){
  const n=region.face.length,a=region.a/n,b=region.b/n,c=region.c/n;
  const body=chunk(a,b,c),begin=positions.length;
  for(const {face,shade} of region.face){
   const i=positions.length/3;
   for(const [X,Y,Z,U,V] of face){
    positions.push(X+ox-a,Y+oy-b,Z+oz-c);coords.push(U,V);
    if(Array.isArray(shade))colors.push(...shade);
    else colors.push(shade,shade,shade);
   }
   for(let j=2;j<face.length;j++)indices.push(i,i+j-1,i+j);
  }
  slices.push({body,begin,stop:positions.length});
 }
 let animated;
 if(indices.length){
  const g=new THREE.BufferGeometry();
  animated=new THREE.Float32BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position',animated);g.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(indices);
  const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({map:texture,vertexColors:true,
   roughness:.93,flatShading:true,side:THREE.DoubleSide}));
  mesh.name='Fractured facade';root.add(mesh);
 }
 if(!shell&&instances){
  const [a,b]=instances[0],trim=group.children[1];
  for(let i=a;i<b;i++){
   const j=i*16,m=trim.instanceMatrix.array;
   trim.getColorAt(i,color);
   box(m[j+12],m[j+13],m[j+14],m[j],m[j+5],m[j+10],color.getHex());
  }
 }
 // Fractured floor plates, beams and spalled masonry. The mast is round
 // and has no occupied floors below its observation deck.
 const tower=site.style==='tower',levels=tower?0:Math.min(14,Math.max(1,Math.round(h/3.5)));
 for(let j=1;j<=levels;j++){
  box(x,h*j/levels-.14,z,w*.95,.18,d*.95,0x67625c);
 }
 for(let i=0;i<52;i++){
  const theta=rand()*6.28,r=rand()*1.7,s=.05+rand()**2*.28;
  box(point[0]+Math.cos(theta)*r,point[1]+rand()*1.7,point[2]+Math.sin(theta)*r,s,s*.8,s*1.48,
   [0x62544b,0x504539,0x7d6554,0x9b8270][i%4],true);
 }
 const blocks=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({roughness:1}),solids.length);
 solids.forEach(({ink},i)=>blocks.setColorAt(i,color.setHex(ink)));
 blocks.name='Broken slabs';root.add(blocks,cloud.mesh);
 for(const child of root.children){child.frustumCulled=false;child.userData.noImpact=true;}
 const matrix=new THREE.Matrix4(),v=new THREE.Vector3();
 function step(dt){
  if(dead)return false;
  age+=Math.max(0,dt);
  if(age>=lifetime){root.visible=false;return false;}
  cloud.setAge(age);
  contacts.begin(dt);
  for(let i=0;i<bodies.length;i++){
   const b=bodies[i];b.update(age);
   if(age>b.delay&&age<b.end-.17){
    contacts.add(i,b.transform,b.radius,1/(.035+b.radius**3));
   }
  }
  contacts.solve(group);
  for(const {body,begin,stop} of slices){
   for(let j=begin;j<stop;j+=3){
    v.fromArray(positions,j).applyMatrix4(body.transform).toArray(animated.array,j);
   }
  }
  if(animated)animated.needsUpdate=true;
  for(let i=0;i<solids.length;i++){
   const s=solids[i];blocks.setMatrixAt(i,matrix.multiplyMatrices(s.body.transform,s.scale));
  }
  blocks.instanceMatrix.needsUpdate=true;
  return true;
 }
 function dispose(){
  if(dead)return;
  dead=true;root.removeFromParent();cloud.dispose();
  for(const mesh of root.children){
   mesh.geometry.dispose();mesh.material.dispose();
   if(mesh.isInstancedMesh)mesh.dispose();
  }
 }
 step(0);group.add(root);
 return {step,dispose};
}
