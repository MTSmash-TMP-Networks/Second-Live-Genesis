import * as THREE from 'three';

// Metric coordinates on the normalized, 1.95 m wide luxury-suv LOD0.
// Its panel gaps, door handles, headlight strips and side windows already
// exist. Fit the smaller fittings to this particular nose and tailgate.
function fittings(taxi){
 const satin=[],alloy=[],labels=[];
 const line=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n));
 function band(out,color,a,b){
  for(let i=1;i<a.length;i++){
   out.push([...a[i-1],color],[...a[i],color],[...b[i],color]);
   // A collapsed inner edge is a triangle fan (e.g. the convex lenses).
   if(b[i].some((v,j)=>v!==b[i-1][j]))out.push([...b[i],color],[...b[i-1],color],[...a[i-1],color]);
  }
 }
 // The center recess is curved both horizontally and at the top edge.
 const face=(x,y,d)=>[x,y,-2.112+.144*x*x+.009*Math.max(0,(y-.71)/.114)**2-d];
 const outline=[[0,.824],[.18,.823],[.346,.821],[.372,.794],[.346,.574],[.304,.547],[.16,.547],[0,.547]];
 const perimeter=outline.concat(outline.slice(0,-1).reverse().map(([x,y])=>[-x,y]));
 const ring=(scale,depth)=>perimeter.map(([x,y])=>face(x*scale,.687+(y-.687)*scale,depth));
 band(satin,0x141820,ring(1.075,.001),ring(1.052,.018));
 band(alloy,0xc0c6ca,ring(1.052,.018),ring(1.008,.021));
 band(alloy,0x56606a,ring(1.008,.021),ring(.99,.004));
 // Satin fins with a machined leading edge, over the two original crossbars.
 for(let i=-9;i<=9;i++){
  const x=i*.035;
  const edge=(dx,d)=>[face(x+dx,Math.abs(i)===9 ? .56 : .549,d),face(x+dx,.82,d)];
  band(satin,0x313942,edge(-.009,0),edge(-.004,.012));
  band(alloy,0x89969f,edge(-.004,.012),edge(.004,.012));
  band(satin,0x242931,edge(.004,.012),edge(.009,0));
 }
 // Lower intake, outer scoops and the rear sill follow the bumper radius.
 for(const y of [.35,.379,.408,.436]){
  const rail=h=>line(12,t=>{
   const x=(t-.5)*(y<.43?1.054:.984);
   return [x,h,-2.114+.13*x*x+(y<.36?.011:0)];
  });
  band(satin,0x383c42,rail(y),rail(y+.009));
 }
 for(const s of [-1,1]){
  const scoop=(x,y,d=0)=>[s*x,y,-2.125+.101*x*x-d];
  const edge=[[.496,.637],[.642,.687],[.701,.684],[.7,.454],[.663,.432],[.576,.429],[.496,.637]];
  const surround=(scale,d)=>edge.map(([x,y])=>scoop(.615+(x-.615)*scale,.553+(y-.553)*scale,d));
  band(satin,0x13181e,surround(1,-.001),surround(.93,.004));
  band(satin,0x101419,surround(.93,.004),surround(0,.007));
  for(let i=0;i<5;i++){
   const y=.475+.038*i;
   const ledge=h=>[scoop(.57-.014*i,h,.009),scoop(.683,h,.011)];
   band(alloy,i===4?0x9ea9b3:0x444c57,ledge(y),ledge(y+.009));
  }
  // Twin projector lenses inside each of the original black housings.
  for(const [x,y,z,angle] of [[.511,.804,2.079,.089],[.655,.812,2.063,.21]]){
   const lens=(w,h,depth)=>line(12,t=>{
    const dx=Math.cos(t*Math.PI*2)*w;
    return [s*(x+dx),y+Math.sin(t*Math.PI*2)*h,-z+dx*angle-depth];
   });
   band(satin,0x141a20,lens(.046,.021,.005),lens(0,0,.005));
   band(alloy,0xcad4dd,lens(.034,.019,.008),lens(.028,.014,.011));
   band(alloy,0x405874,lens(.028,.014,.011),lens(0,0,.015));
   band(alloy,0xb0cbdf,lens(.013,.007,.015),lens(0,0,.016));
  }
  // Brushed trapezoidal exhaust surrounds and clear reverse reflectors.
  const lip=[[.493,.35],[.483,.402],[.726,.402],[.70,.350],[.493,.35]];
  const exhaust=(scale,d)=>lip.map(([x,y])=>{
   const offset=.606+(x-.606)*scale;
   return [s*offset,.376+(y-.376)*scale,2.111-.026*(offset-.48)+d];
  });
  band(satin,0x141820,exhaust(1,-.024),exhaust(1,0));
  band(alloy,0xbec5ce,exhaust(1,0),exhaust(.82,.002));
  band(satin,0x10141a,exhaust(.82,.002),exhaust(0,-.004));
  const reverse=(a,b,h)=>[a,b].map(x=>[s*x,h,2.069-.055*(x-.48)-.205*(h-.93)]);
  band(satin,0x57121a,reverse(.491,.633,.928),reverse(.491,.633,.966));
  const lens=(a,b,h)=>reverse(a,b,h).map(([x,y,z])=>[x,y,z+.003]);
  for(let i=0;i<5;i++){
   const x=.497+.026*i;
   band(alloy,0xb9c6cb,lens(x,x+.024,.934),lens(x,x+.024,.960));
  }
  // Conceal the thin discontinuity between the pillar and the window seal.
  const inside=[[.596,1.049,.65],[.623,1.061,.614],[.638,1.081,.562],[.648,1.109,.488],[.64,1.163,.445],[.631,1.209,.399],[.622,1.255,.351],[.613,1.302,.30],[.602,1.344,.24],[.59,1.385,.172],[.578,1.421,.102]];
  const outside=[[.605,1.03,.682],[.634,1.04,.646],[.659,1.058,.552],[.665,1.09,.463],[.661,1.162,.395],[.654,1.213,.354],[.648,1.262,.309],[.64,1.303,.261],[.63,1.35,.199],[.621,1.394,.135],[.611,1.427,.068]];
  const pillar=points=>points.map(([x,y,z])=>[x*s,y,-z]);
  band(satin,0x181d22,pillar(inside),pillar(outside));
 }
 // Parked blades and their arms. The windshield is convex, not planar.
 for(const x0 of [-.305,.245]){
  const blade=(h,d)=>line(8,t=>{
   const x=x0+(t-.5)*.51,y=1.078+h-.024*(t-.5);
   return [x,y,-.661+(y-1.078)*1.35+.125*x*x+d];
  });
  band(satin,0x101319,blade(-.005,0),blade(.006,0));
  band(satin,0x3c4146,blade(.006,0),blade(.006,.009));
  const arm=h=>[[x0+.2,1.04+h,-.716+.118*(x0+.2)**2],[x0,1.078+h,-.669+.118*x0*x0]];
  band(satin,0x171b20,arm(-.005),arm(.005));
 }
 const rearBlade=h=>line(5,t=>[.19-.5*t,1.18+h+.005*t,2.026-.012*t]);
 band(satin,0x101419,rearBlade(0),rearBlade(.013));
 const sill=h=>line(12,t=>{const x=(t-.5)*.906;return [x,h,2.115-.048*x*x];});
 band(alloy,0x9fa7ad,sill(.363),sill(.379));
 const hatch=h=>line(14,t=>{const x=(t-.5)*.9;return [x,h,2.097-.089*x*x];});
 band(alloy,0xb9c0c6,hatch(.907),hatch(.923));
 const handle=(w,h)=>[[-w,h,2.103],[w,h,2.103]];
 band(satin,0x1d2126,handle(.09,.889),handle(.112,.909));
 // Front and rear plates share one small atlas with the taxi door marking.
 for(const s of [-1,1]){
  const y=s===-1 ? .539 : .808,z=s===-1 ? 2.135 : 2.121;
  const frame=(w,h,d)=>[[-w,-h],[w,-h],[w,h],[-w,h],[-w,-h]].map(([x,b])=>[s*x,y+b,s*(z+d)]);
  band(satin,0x161b23,frame(.237,.056,-.036),frame(.237,.056,-.002));
  band(satin,0x17191b,frame(.237,.056,-.002),frame(.223,.046,0));
  const plate=(h,v)=>[[s*-.224,y+h,s*z,0,v],[s*.224,y+h,s*z,1,v]];
  band(labels,0xffffff,plate(-.047,.5),plate(.047,1));
  if(taxi){
   const lettering=(y,v)=>line(6,t=>{
    const z=-.08-s*(t-.5)*.89;
    return [s*(.848+(y-.810)*.068+.01*(z-.08)**2),y,z,t,v];
   });
   // Leave a gutter between the plate and door for the smaller mip levels.
   band(labels,0xffffff,lettering(.724,0),lettering(.87,.45));
  }
 }
 function batch(vertices,uv=false){
  const g=new THREE.BufferGeometry(),position=[],rgb=[],tex=[],color=new THREE.Color();
  for(const v of vertices){
   position.push(v[0],v[1],v[2]);
   if(uv)tex.push(v[3],v[4]);else color.setHex(v[3]).toArray(rgb,rgb.length);
  }
  g.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  g.setAttribute(uv?'uv':'color',new THREE.Float32BufferAttribute(uv?tex:rgb,uv?2:3));
  g.computeVertexNormals();return g;
 }
 return [batch(satin),batch(alloy),batch(labels,true)];
}

function markings(row){
 if(typeof document==='undefined'||!document.createElement)return null;
 const canvas=document.createElement('canvas'),c=canvas.getContext?.('2d');
 if(!c?.fillText||!c.arc)return null;
 canvas.width=384;canvas.height=160;
 const number=String(row.id||'').replace(/\D/g,'').slice(-3).padStart(3,'0');
 c.fillStyle='#f6f7f6';c.fillRect(0,0,384,80);
 c.fillStyle='#164484';c.fillRect(0,0,38,80);
 c.textAlign='center';c.font='bold 20px sans-serif';c.fillStyle='#fff';c.fillText('SL',19,65);
 c.fillStyle='#ffc53e';c.beginPath();c.arc(19,23,9,0,2*Math.PI);c.fill();
 const plate=row.police?'SL  P '+(row.patrol?'2':'1')+number.slice(-2):(row.kind==='taxi'?'SL  TX ':'SL  GS ')+number;
 c.fillStyle='#11151c';c.font='bold 66px sans-serif';c.fillText(plate,210,64,321);
 if(row.kind==='taxi'){
  c.font='italic 900 68px sans-serif';c.fillText('TAXI',192,144,171);
  for(const x0 of [0,294])for(let i=0;i<6;i++)c.fillRect(x0+i*15,104+(i%2)*15,15,15);
 }
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;return map;
}

// One immutable set per body variant. Existing deferred damage logic makes
// private writable geometry only when a specific vehicle takes a hit.
const cache=new Map();
export function addSuvDetails(model,row,environment){
 const root=model.root,body=root.children[0];
 if(body?.userData.premium!=='luxury-suv'||Math.abs(body.scale.x-1.95/2.14)>.002)return null;
 const taxi=row.kind==='taxi';
 if(!cache.has(taxi))cache.set(taxi,fittings(taxi));
 const group=new THREE.Group();group.name='SUV exterior fittings';
 const map=markings(row);
 if(map)(root.userData.ownedTextures??=new Set()).add(map);
 const materials=[{roughness:.52,metalness:.1,vertexColors:true},{roughness:.25,metalness:.69,vertexColors:true},{map,roughness:.5,alphaTest:.5}];
 cache.get(taxi).forEach((geometry,i)=>{
  if(i===2&&!map)return;
  const material=new THREE.MeshStandardMaterial({...materials[i],side:THREE.DoubleSide,envMap:environment,envMapIntensity:.7});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name=['SUV inserts','SUV brightwork','SUV graphics'][i];mesh.receiveShadow=true;mesh.userData.noImpact=true;
  root.userData.ownedMaterials.add(material);group.add(mesh);
 });
 root.add(group);return group;
}

// Both original SUV levels have a single paint_body primitive. Project
// one shared wrap in fitted vehicle coordinates, leaving the cut-outs,
// handles, windows and lamps to the original model. No floating decals.
let patrolAtlas;
function policeWrap(){
 if(patrolAtlas)return patrolAtlas;
 const canvas=typeof document!=='undefined'&&document.createElement?.('canvas'),c=canvas?.getContext?.('2d');
 if(!c?.fillText||!c.clip)return null;
 canvas.width=1024;canvas.height=512;
 const blue='#095bb5',lime='#e5ff36',white='#ffffff',ink='#153853';
 function polygon(color,...points){
  c.fillStyle=color;c.beginPath();for(const [x,y] of points)c.lineTo(x,y);c.closePath();c.fill();
 }
 function label(x,y,size,width){
  c.textAlign='center';c.fillStyle=white;c.font='italic 900 '+size+'px Arial, sans-serif';c.fillText('POLIZEI',x,y,width);
 }
 // Upper strip spans both flanks. Reflectors and spacing are identical
 // on both sides, while the lettering stays readable from either curb.
 c.fillStyle=blue;c.fillRect(0,27,1024,94);
 c.fillStyle=lime;c.fillRect(0,29,1024,8);c.fillRect(0,110,1024,8);
 c.fillStyle=ink;c.fillRect(0,160,1024,10);
 c.fillStyle=lime;c.fillRect(0,160,1024,4);
 label(512,98,67,301);
 for(const side of [-1,1]){
  const dir=x=>512+side*x;
  for(let i=0;i<7;i++){
   const x=201+i*45;
   polygon(lime,[dir(x),103],[dir(x+33),103],[dir(x+56),44],[dir(x+23),44]);
  }
 }
 // Lower left covers the bonnet, lower right the tailgate.
 polygon(lime,[27,503],[69,201],[443,201],[485,503]);
 polygon(blue,[34,503],[76,201],[436,201],[478,503]);
 label(256,416,84,345);
 c.save();c.beginPath();c.rect(517,207,502,298);c.clip();
 c.fillStyle=blue;c.fillRect(516,210,504,190);
 c.fillStyle=lime;c.fillRect(516,210,504,9);c.fillRect(516,393,504,111);
 for(const side of [-1,1])for(let i=0;i<4;i++){
  const x=768+side*94*i;
  polygon('#e34632',[x,400],[x+side*46,400],[x+side*130,504],[x+side*84,504]);
 }
 label(768,265,54,243);
 c.restore();
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 return patrolAtlas=map;
}
function wrapPaint(mesh,atlas){
 const paint=mesh.material,basis=mesh.matrixWorld.clone();
 paint.onBeforeCompile=shader=>{
  shader.uniforms.patrolBasis={value:basis};shader.uniforms.patrolWrap={value:atlas};
  shader.vertexShader='uniform mat4 patrolBasis; varying vec3 vPatrol;\n'+shader.vertexShader
   .replace('#include <begin_vertex>','#include <begin_vertex>\nvPatrol=(patrolBasis*vec4(position,1.)).xyz;');
  shader.fragmentShader='uniform sampler2D patrolWrap; varying vec3 vPatrol;\n'+shader.fragmentShader
   .replace('#include <map_fragment>',`#include <map_fragment>
    vec3 car=vPatrol;
    vec2 uvWrap=vec2(0.);
    if(abs(car.x)>.736 && car.y>.31 && car.y<1.06){
     float doorZ=car.z+.113*(1.-car.z*car.z*.225);
     uvWrap=vec2(.5-sign(car.x)*doorZ/4.30,1.-(1.06-car.y)*.5);
    }else if(car.z<-.75 && car.z>-2.09 && car.y>.87){
     uvWrap=vec2(.25-car.x/3.,(car.z+2.09)*.465);
    }else if(car.z>1.92 && car.y>.42 && car.y<1.12){
     uvWrap=vec2(.75+car.x/3.,(car.y-.42)*.89);
    }
    vec4 wrapColor=texture2D(patrolWrap,uvWrap);
    diffuseColor.rgb=mix(diffuseColor.rgb,wrapColor.rgb*diffuse*1.72,gl_FrontFacing?wrapColor.a:0.);`);
 };
 paint.customProgramCacheKey=()=> 'police-suv-wrap-v1';
}

// A permanently mounted low-profile LED bar, with the grille repeaters
// and rear modules in the same two flashing groups. No extra scene lights.
let patrolHardware;
function policeHardware(){
 const panels=[[],[],[]];
 function part(index,color,x,y,z,w,h,d){
  const g=new THREE.BoxGeometry(w,h,d).toNonIndexed(),p=g.attributes.position;
  const rgb=new THREE.Color(color);
  for(let i=0;i<p.count;i++)panels[index].push(x+p.getX(i),y+p.getY(i),z+p.getZ(i),rgb.r,rgb.g,rgb.b);
 }
 const black=0x171f2b,metal=0xaac0d2;
 part(0,black,0,1.569,.29,1.17,.029,.21);
 part(0,metal,0,1.649,.29,1.15,.016,.205);
 part(0,metal,0,1.612,.29,.455,.059,.19);
 for(const sign of [-1,1]){
  part(0,black,sign*.418,1.530,.29,.096,.065,.167);
  const channel=sign<0?1:2;
  for(let i=0;i<4;i++)part(channel,0xffffff,sign*(.278+.086*i),1.612,.29,.082,.057,.193);
  part(channel,0xffffff,sign*.198,.720,-2.131,.109,.032,.024);
  part(channel,0xffffff,sign*.528,.908,2.090,.112,.033,.024);
 }
 return panels.map(values=>{
  const geometry=new THREE.BufferGeometry(),buffer=new THREE.InterleavedBuffer(new Float32Array(values),6);
  geometry.setAttribute('position',new THREE.InterleavedBufferAttribute(buffer,3,0));
  geometry.setAttribute('color',new THREE.InterleavedBufferAttribute(buffer,3,3));
  geometry.computeVertexNormals();return geometry;
 });
}
export function addPoliceKit(model){
 const root=model.root,atlas=policeWrap(),lights=[];
 if(atlas)root.traverse(o=>{if(o.isMesh&&o.material?.name==='paint_body')wrapPaint(o,atlas);});
 const bar=new THREE.Group();bar.name='Polizei · Lichtbalken';
 patrolHardware??=policeHardware();
 for(const [i,g] of patrolHardware.entries()){
  const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:i?.22:.39,metalness:i?.10:.35,color:i?0x0b469e:0xffffff});
  if(i){m.emissive.setHex(0x1862ff);m.emissiveIntensity=.04;lights.push(m);}
  root.userData.ownedMaterials.add(m);
  const mesh=new THREE.Mesh(g,m);mesh.name=i?'Police LED lights':'Police lightbar mount';mesh.userData.noImpact=true;bar.add(mesh);
 }
 root.add(bar);return lights;
}
export function updatePoliceLights(lights,row,time){
 const on=row.blueLight&&(row.hp??100)>0&&!row.towed&&row.condition!=='exploded';
 const phase=(time*1.65)%1;
 for(let i=0;i<2;i++){
  const t=phase-i*.5;
  lights[i].emissiveIntensity=on&&((t>=0&&t<.12)||(t>.19&&t<.31))?4.5:.04;
 }
}
