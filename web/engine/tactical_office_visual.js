import * as THREE from 'three';
import {WALLS,FURNITURE,SLABS,STAIRS,OPENINGS,AREAS,LIGHTS,ZONE} from './tactical_ops_math.js';

// Fabric and foliage use their existing material batches. The same geometry
// is reused across floors, with a different scale and pose per instance.
function officePad(){
 const g=new THREE.SphereGeometry(.5,12,8),p=g.attributes.position;
 const curve=t=>Math.sign(t)*Math.pow(Math.abs(2*t),.39)*.5;
 for(let i=0;i<p.count;i++)p.setXYZ(i,curve(p.getX(i)),curve(p.getY(i)),curve(p.getZ(i)));
 g.computeVertexNormals();
 return g;
}

function officePlant(){
 const vertices=[],colors=[],indices=[];
 for(let i=0;i<9;i++){
  const angle=i*2.4,x=Math.cos(angle),z=Math.sin(angle),height=.48+i*.061,spread=.44-i*.043;
  for(let j=0;j<=3;j++)for(let k=-1;k<=1;k++){
   const t=j/3,width=(.003+.083*Math.sin(t*Math.PI))*k;
   const r=t*spread,h=t*height+.13*Math.sin(t*Math.PI)-.038*Math.abs(k);
   const v=.46+.64*t+.15*Math.sin(i);
   vertices.push(x*r-z*width,h-.46,z*r+x*width);colors.push(v,v,v*.85);
   const a=vertices.length/3-1;
   if(j<3&&k<1)indices.push(a,a+1,a+3,a+1,a+4,a+3);
  }
 }
 const g=new THREE.BufferGeometry();
 g.setIndex(indices);g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
 g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.computeVertexNormals();
 return g;
}

// Original office architecture: reusable surface textures and bounded static
// batches, not one draw call / material / light for every piece of furniture.
export function createOffice(scene){
 const pad=officePad(),plant=officePlant(),geometry=new THREE.BoxGeometry(1,1,1),dummy=new THREE.Object3D(),materials={},textures=[],batches=new Map(),parts=new Map(),objects=[];
 let seed=217;const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 function surface(color,pattern){
  const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,256,256);
  for(let i=0;i<18000;i++){ctx.fillStyle=random()>.5?'rgba(255,255,255,.035)':'rgba(0,0,0,.045)';ctx.fillRect(random()*256,random()*256,1+random()*3,pattern==='wood'?2+random()*23:1+random()*2);}
  if(['brick','tile','paving','facade','ceiling','wood'].includes(pattern)){
   const h=pattern==='brick'?32:pattern==='wood'?32:128,w=pattern==='brick'?96:pattern==='wood'?256:128;
   ctx.strokeStyle=pattern==='brick'?'rgba(220,210,195,.6)':'rgba(45,48,50,.32)';ctx.lineWidth=pattern==='wood'?1:2;
   for(let y=0;y<256;y+=h){ctx.beginPath();ctx.moveTo(0,y+.5);ctx.lineTo(256,y+.5);ctx.stroke();for(let x=(y/h%2)*w/2;x<256;x+=w){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x,y+h);ctx.stroke();}}
  }
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;textures.push(t);return t;
 }
 function mat(key,color,roughness=.8,metalness=0,pattern=null){
  const m=new THREE.MeshStandardMaterial({color:pattern?0xffffff:color,roughness,metalness,map:pattern?surface(color,pattern):null});
  if(pattern){
   m.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 officeUV;').replace('#include <uv_vertex>',`#include <uv_vertex>
     vec3 wp=(instanceMatrix*vec4(position,1.0)).xyz;
     vec3 n=normalize(mat3(instanceMatrix)*normal);
     officeUV=(abs(n.y)>.5?wp.xz:abs(n.x)>.5?wp.zy:wp.xy)*${pattern==='brick'?'0.8':'0.65'};`);
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 officeUV;').replace('#include <map_fragment>',THREE.ShaderChunk.map_fragment.replaceAll('vMapUv','officeUV'));
   };m.customProgramCacheKey=()=> 'office-surface-'+pattern;
  }
  materials[key]=m;return m;
 }
 mat('plaster','#d7d4ca',.85,0,'paint');mat('facade','#aaa9a1',.88,0,'facade');mat('concrete','#929b98',.92,0,'concrete');
 mat('brick','#987564',.87,0,'brick');mat('carpet','#777e82',1,0,'carpet');mat('tile','#c3c4bd',.62,0,'tile');
 mat('paving','#a4a7a5',.84,0,'paving');mat('asphalt','#575d60',.96,0,'asphalt');mat('service','#7c8585',.92,0,'concrete');
 mat('grass','#718064',1,0,'grass');mat('ceiling','#dddcd5',.9,0,'ceiling');mat('wood','#a5825d',.62,0,'wood');
 mat('oak','#b69a72',.57);mat('trim','#343f43',.49,.38);mat('aluminium','#8e9da2',.4,.65);mat('dark','#212c33',.56);
 mat('fabric','#53636b',.92);mat('cushion','#6c8088',.9);mat('paper','#edece5',.94);mat('soil','#514b3d',.99);
 mat('leaves','#4f7547',.96);mat('trunk','#79614a',.9);mat('yellow','#d7ad55',.66);mat('screen','#1e3947',.35);
 materials.leaves.side=THREE.DoubleSide;materials.leaves.vertexColors=true;
 materials.glass=new THREE.MeshStandardMaterial({color:0x8dbbc9,roughness:.18,metalness:.1,transparent:true,opacity:.32,depthWrite:false});
 materials.light=new THREE.MeshBasicMaterial({color:0xfff5dc});
 function box(key,x,y,z,w,h,d,id=null,ry=0){
  if(Math.min(w,h,d)<=0)return;
  // Large continuous slabs remain a single mesh; smaller details are spatially batched.
  const k=key+':'+Math.floor(x/24)+':'+Math.floor(z/24);
  if(!batches.has(k))batches.set(k,{key,rows:[]});
  batches.get(k).rows.push({x,y,z,w,h,d,id,ry});
 }
 for(const s of SLABS){box(s.kind==='ground'?'grass':s.kind==='roof'?'concrete':'ceiling',s.x,s.y,s.z,s.w,s.h,s.d);}
 // Ceiling undersides, architectural coping and paved plazas.
 box('ceiling',0,3.305,-18.5,59.7,.03,18.7);box('ceiling',0,6.885,-18.5,59.7,.03,18.7);
 for(const a of AREAS)box(a.kind,a.x,a.y+.006,a.z,a.w,.008,a.d);
 for(const z of [-28,-9])box('trim',0,7.23,z,60.6,.18,.23);
 for(const x of [-30,30])box('trim',x,7.23,-18.5,.23,.18,19.5);
 for(const b of WALLS){
  const id=b.id||null;
  if(b.kind==='glass'){box('glass',b.x,b.y,b.z,b.w,b.h,b.d,id);continue;}
  if(b.kind==='rail'){box('glass',b.x,b.y,b.z,b.w,b.h*.78,b.d);box('trim',b.x,b.y+b.h*.47,b.z,b.w+.06,.055,b.d+.015);continue;}
  box(b.kind==='door'?'wood':b.finish||'plaster',b.x,b.y,b.z,b.w,b.h,b.d,id);
  if(b.kind==='door'){const axis=b.w>b.d;box('aluminium',b.x+(axis?b.w*.34:0),b.y-.05,b.z+(axis?0:b.d*.34),axis?.17:.16,.05,axis?.16:.17,id);continue;}
  if(b.h>2.7&&b.kind!=='column'){box('trim',b.x,b.y-b.h/2+.065,b.z,b.w+.025,.13,b.d+.025);box('trim',b.x,b.y+b.h/2-.035,b.z,b.w+.02,.07,b.d+.02);}
 }
 for(const o of OPENINGS){
  const horizontal=o.axis==='x',h=o.top-o.bottom;
  const frame=(u,y,l,ht,depth=.235)=>horizontal?box('trim',u,y,o.at,l,ht,depth):box('trim',o.at,y,u,depth,ht,l);
  for(const s of [-1,1])frame(o.center+s*(o.width/2-.035),(o.bottom+o.top)/2,.07,h);
  frame(o.center,o.top-.035,o.width,.07);
  if(o.kind==='window'){frame(o.center,o.bottom+.035,o.width,.07,.29);for(let u=o.center-o.width/2+1;u<o.center+o.width/2-.25;u+=1)frame(u,(o.bottom+o.top)/2,.047,h,.14);}
 }
 for(const s of STAIRS){
  const run=(s.z1-s.z0)/s.steps;
  for(let i=0;i<s.steps;i++){const top=s.height*(i+1)/s.steps,z=s.z0+run*(i+.5);box('concrete',s.x,top/2,z,s.w,top,Math.abs(run));box('aluminium',s.x,top-.014,z+Math.sign(-run)*(Math.abs(run)/2-.025),s.w,.028,.05);}
 }
 for(const b of FURNITURE){
  const {x,z,w,d,h,id,kind}=b,y=b.y-h/2,add=(k,dx,dy,dz,ww,hh,dd,ry=0)=>box(k,x+dx,y+dy,z+dz,ww,hh,dd,id,ry);
  if(['desk','conference','reception'].includes(kind)){
   const reception=kind==='reception',top=.738,clearance=reception?0:.108;
   // The chair back stays clear of the leading edge even on shallow desks.
   add('oak',0,top-.028,-clearance*.5,w,.056,d-clearance);
   for(const s of [-1,1]){
    for(const t of [-1,1])add('trim',s*(w/2-.10),.341,t*((d-clearance)/2-.1)-clearance*.5,.065,.682,.065);
    add('trim',s*(w/2-.10),.03,0,.085,.06,d-.13);
   }
   if(reception){
    add('wood',0,.578,d*.36,w,1.156,d*.27);
    add('trim',0,.092,d*.39,w,.136,d*.22);
    add('oak',0,h-.032,d*.31,w,.064,d*.38);
    for(let i=-21;i<=21;i++)add('oak',i*.123,.642,d*.493,.087,.974,.012);
   }
   for(const side of [-1,1]){
    const u=w*.25*side;
    if(kind!=='conference'){
     // Orient the reception display away from visitors.
     const face=reception?-1:1,monitor=reception?.01:-d*.24;
     add('trim',u,top+.011,monitor,.275,.022,.147);
     add('trim',u,top+.054,monitor,.054,.091,.052);
     add('dark',u,top+.208,monitor,.505,.294,.046);
     add('screen',u,top+.21,monitor+face*.024,.479,.259,.004);
     for(let i=0;i<3;i++)add('aluminium',u-.05,top+.275-i*.046,monitor+face*.027,.279-.06*i,.01,.003);
     add('dark',u,top+.012,monitor+face*.277,.4,.024,.126);
     for(let i=-1;i<=1;i++)add('trim',u,top+.027,monitor+face*.277+i*.034,.372,.007,.026);
    }
    if(!reception){
     const depth=d/2-.23;
     add('trim',u,.206,depth,.065,.411,.065);
     for(const t of [-1,1])add('trim',u,.026,depth,.43,.052,.044,t*.76);
     add('fabric',u,.444,depth,.481,.106,.424);
     add('cushion',u,.673,depth+.178,.451,.466,.082);
    }
    add('paper',u+.385,top+.008,0,.184,.016,.248);
   }
  }else if(kind==='cabinet'){
   add('trim',0,h/2,0,w-.02,h,d-.098);
   add('oak',0,h-.03,0,w,.06,d);
   const n=Math.ceil(w/.65),width=w/n;
   for(let i=0;i<n;i++){
    const u=(i+.5)*width-w/2;
    add('wood',u,h*.505,d/2-.054,width-.014,h-.159,.036);
    add('aluminium',u+(i%2?-1:1)*(width*.5-.062),h*.53,d/2-.019,.023,.20,.034);
   }
  }else if(kind==='crate'){
   add('wood',0,h/2,0,w-.12,h,d-.12);
   for(const side of [-1,1]){
    for(let j=-2;j<=2;j++)add('oak',w*.23*j,h/2,side*(d/2-.035),.108,h,.07);
    for(const level of [.094,h-.094])add('trim',0,level,side*(d/2-.029),w,.075,.058);
   }
  }else if(kind==='sofa'||kind==='bench'){
   for(const s of [-1,1])add('trim',s*(w/2-.19),.20,0,.082,.40,d*.75);
   if(kind==='sofa'){
    add('fabric',0,.296,0,w,.244,d*.94);
    for(let i=-1;i<=1;i++){
     add('cushion',i*.733,.469,.074,.729,.167,.68);
     add('fabric',i*.733,.693,-.329,.729,.51,.223);
    }
    for(const s of [-1,1])add('fabric',s*(w/2-.1),.529,0,.20,.324,d);
   }else{
    for(let i=0;i<5;i++)add('wood',0,.426,(i-2)*.10,w,.071,.089);
    for(const s of [-1,1])add('trim',s*(w/2-.19),.55,-.266,.057,.52,.06);
    for(let i=0;i<3;i++)add('wood',0,.537+i*.112,-.21,w,.103,.057);
   }
  }else if(kind==='planter'){
   add('concrete',0,.2,0,w,.40,d);add('soil',0,.404,0,w-.113,.022,d-.113);
   for(const s of [-1,1]){
    add('concrete',s*(w/2-.035),.423,0,.07,.053,d);
    add('concrete',0,.423,s*(d/2-.035),w-.14,.053,.07);
   }
   const cols=Math.round(w/.63),rows=Math.round(d/.69);
   for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){
    const size=(h-.414)*(.76+.20*random());
    add('leaves',((i+.5)/cols-.5)*w,.411+size*.5,((j+.5)/rows-.5)*d,.48,size,.48,random()*Math.PI);
   }
  }
 }
 for(const l of LIGHTS){box('trim',l.x,l.y,l.z,1.52,.07,.61);box('light',l.x,l.y-.043,l.z,1.42,.022,.52);}
 for(const [k,{key,rows}] of batches){
  const shape=key==='leaves'?plant:key==='fabric'||key==='cushion'?pad:geometry;
  const mesh=new THREE.InstancedMesh(shape,materials[key],rows.length);mesh.name='Office '+k;
  rows.forEach((r,i)=>{dummy.position.set(r.x,r.y,r.z);dummy.scale.set(r.w,r.h,r.d);dummy.rotation.set(0,r.ry,0);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
   if(r.id){if(!parts.has(r.id))parts.set(r.id,[]);parts.get(r.id).push({mesh,i,matrix:dummy.matrix.clone()});}});
  mesh.computeBoundingSphere();scene.add(mesh);objects.push(mesh);
 }
 const ring=new THREE.Mesh(new THREE.RingGeometry(ZONE.r-.045,ZONE.r,64),new THREE.MeshBasicMaterial({color:0xcfa74f,side:THREE.DoubleSide}));ring.rotation.x=-Math.PI/2;ring.position.set(ZONE.x,ZONE.y+.021,ZONE.z);scene.add(ring);
 // One shared texture for contact shading; no per-light shadow map.
 const canvas=document.createElement('canvas');canvas.width=canvas.height=64;const c=canvas.getContext('2d'),g=c.createRadialGradient(32,32,3,32,32,32);g.addColorStop(0,'rgba(24,32,35,.30)');g.addColorStop(1,'rgba(24,32,35,0)');c.fillStyle=g;c.fillRect(0,0,64,64);
 const t=new THREE.CanvasTexture(canvas),sg=new THREE.PlaneGeometry(1,1),sm=new THREE.MeshBasicMaterial({map:t,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
 const shadows=new THREE.InstancedMesh(sg,sm,FURNITURE.length);FURNITURE.forEach((b,i)=>{dummy.position.set(b.x,b.y-b.h/2+.019,b.z);dummy.rotation.set(-Math.PI/2,0,0);dummy.scale.set(b.w+.65,b.d+.65,1);dummy.updateMatrix();shadows.setMatrixAt(i,dummy.matrix);
  if(b.id&&parts.has(b.id))parts.get(b.id).push({mesh:shadows,i,matrix:dummy.matrix.clone()});});shadows.computeBoundingSphere();scene.add(shadows);
 scene.add(new THREE.HemisphereLight(0xfff6e5,0xa0b2bd,1.65));const sun=new THREE.DirectionalLight(0xfff2d9,1.65);sun.position.set(-35,55,20);scene.add(sun);const fill=new THREE.DirectionalLight(0xdce9ff,.5);fill.position.set(6,5,-4);scene.add(fill);
 let previous=new Set();const zero=new THREE.Matrix4().makeScale(0,0,0);
 return {syncDamage(destroyed){if(!destroyed)return;for(const id of new Set([...previous,...destroyed])){if(previous.has(id)===destroyed.has(id))continue;for(const {mesh,i,matrix} of parts.get(id)||[]){mesh.setMatrixAt(i,destroyed.has(id)?zero:matrix);mesh.instanceMatrix.needsUpdate=true;}}previous=new Set(destroyed);},
  dispose(){for(const o of objects)o.dispose();shadows.dispose();geometry.dispose();pad.dispose();plant.dispose();ring.geometry.dispose();ring.material.dispose();sg.dispose();sm.dispose();t.dispose();for(const t of textures)t.dispose();for(const m of Object.values(materials))m.dispose();}};
}
