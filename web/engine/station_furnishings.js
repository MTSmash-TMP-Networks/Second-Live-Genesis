import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Original static artwork. The console displays, key legends and labels
// occupy one atlas. Nothing here polls the simulation or redraws a canvas.
function deskAtlas(fire){
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=768;
 const ctx=canvas.getContext('2d');
 function rect(x,y,w,h,c){ctx.fillStyle=c;ctx.fillRect(x,y,w,h);}
 function text(value,x,y,size,color='#e7f2f6'){
  ctx.font='bold '+size+'px Arial, sans-serif';ctx.fillStyle=color;ctx.fillText(value,x,y);
 }
 const accent=fire?'#f3a348':'#51ceca';
 rect(0,0,1024,768,'#101d2a');
 for(const u of [0,512]){
  rect(u+9,9,494,38,'#274457');rect(u+21,19,7,18,accent);
  text(fire?'LEITSTELLE   /   112':'LEITSTELLE   /   110',u+41,35,18);
  text(u?'FUNKGRUPPEN':'STADTGEBIET',u+350,34,16,accent);
 }
 for(let i=0;i<9;i++)for(let j=0;j<5;j++){
  const u=11+i*55,v=54+j*45;
  rect(u,v,51,41,(i*7+j)%5?'#294459':'#2b615d');
  for(let k=0;k<3;k++)rect(u+4+15*k,v+5,9,11+(i*3+j*5+k*9)%21,'#45647b');
 }
 for(let i=0;i<120;i++){
  rect(11+i*4,170+Math.sin(i*.065)*50,13,16,'#3f95b7');
  rect(11+i*4,91+i*1.14,8,4,'#e1c174');
 }
 for(const [x,y] of [[137,122],[389,198],[243,153]]){
  rect(x-6,y-6,13,13,'#fff6d8');rect(x-4,y-4,9,9,'#fe773c');
 }
 const districts=['Mitte','Nord','West','Hafen','Flugplatz','Klinik'];
 for(const [i,district] of districts.entries()){
  const y=57+i*37;
  rect(524,y,476,32,i%2?'#253846':'#203446');rect(531,y+10,11,11,i===3?'#ffc270':accent);
  text('0'+(i+1),558,y+22,16,'#9bbed6');text(district,611,y+22,17);
  for(let j=0;j<9;j++)rect(759+j*13,y+8,9,16,j<5+i%4?accent:'#344f64');
  text(i===3?'BELEGT':'BEREIT',906,y+22,15);
 }
 rect(0,304,1024,336,'#131d26');
 const keys=['1234567890ß´','QWERTZUIOPÜ+','ASDFGHJKLÖÄ#','<YXCVBNM,.-'];
 for(const [i,row] of keys.entries()){
  for(const [j,key] of [...row].entries()){
   const x=22+i*12+j*56,y=314+i*64;
   rect(x,y,51,59,'#425364');rect(x+1,y+2,49,53,'#34414e');
   text(key,x+10,y+23,17);
  }
  for(let j=0;j<4;j++){
   const x=777+j*56,y=314+i*64;
   rect(x,y,51,57,'#364755');text(('789+456-123*0,=/')[i*4+j],x+16,y+35,20);
  }
 }
 for(const [x,w] of [[23,83],[112,77],[196,369],[571,83],[661,77],[777,109],[892,106]])rect(x,573,w,52,'#354554');
 for(let i=0;i<10;i++){
  const u=i*96;
  rect(u,652,94,56,'#e8e9df');text('0'+(i+1),u+26,694,37,'#263b4e');
 }
 rect(0,715,512,53,'#fffaed');text('AUFNAHME',12,738,17,'#162638');
 for(let i=0;i<4;i++)rect(157,720+i*12,319-i*15,3,'#9ba4aa');
 rect(530,715,480,53,'#284257');text('RUF',720,751,30,'#f8eed0');
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;return map;
}

// One program for both buildings. Surface finish and the local contact
// shading survive a cut in uv1 along with position, normal, UV and colour.
const paint=0,steel=1,timber=2,fabric=3,ink=4,display=5;
const graphite=0x293740,chrome=0xa7b5bc,walnut=0xbd8a56,ivory=0xe3e1d9,rubber=0x182028;
function furnishingMaterial(fire){
 const material=new THREE.MeshBasicMaterial({vertexColors:true,map:deskAtlas(fire)});
 material.defines={USE_UV1:1};material.customProgramCacheKey=()=>'station-furniture-v1';
 const varyings='varying vec3 vSurfaceNormal, vSurfaceEye, vSurfacePoint; varying vec2 vSurface;\n';
 material.onBeforeCompile=shader=>{
  shader.vertexShader=varyings+shader.vertexShader.replace('#include <begin_vertex>',`
   #include <begin_vertex>
   vSurface=uv1;vSurfaceNormal=normal;vSurfacePoint=position;
   vSurfaceEye=(cameraPosition-modelMatrix[3].xyz)*mat3(modelMatrix)-position;
  `);
  shader.fragmentShader=varyings+shader.fragmentShader
   .replace('#include <map_fragment>',`
    vec3 n=normalize(vSurfaceNormal),eye=normalize(vSurfaceEye),p=vSurfacePoint;
    float finish=vSurface.x;
    vec3 light=vec3(.46,.51,.57)+vec3(.58,.54,.48)*max(.0,dot(n,normalize(vec3(.32,.89,.41))));
    light+=vec3(.14,.126,.11)*max(0.,dot(n,normalize(vec3(-.6,.6,-.6))));
    vec3 reflected=reflect(-eye,n);
    float edge=pow(1.-clamp(dot(n,eye),0.,1.),4.);
    float strip=1.-smoothstep(.0,.21,abs(reflected.y-.52));
    vec2 coord=abs(n.y)>.6?p.xz:abs(n.z)>.6?p.xy:p.zy;
    float grain=coord.y*203.+1.72*sin(8.*coord.x+sin(28.*coord.y));
    float lowpass=1.-smoothstep(.45,3.,fwidth(grain));
    vec2 threads=coord*1750.;
    float weave=sin(threads.x)*sin(threads.y)*(1.-smoothstep(.6,3.,length(fwidth(threads))));
    vec3 label=texture2D(map,vMapUv).rgb;
    if(finish>3.5){
     light=label*(finish>4.5?1.13:light.r)+.023*strip;
    }else if(finish>2.5){
     light*=1.+weave*.25+edge*.38;
    }else if(finish>1.5){
     light*=1.+lowpass*(sin(grain)*.088+sin(grain*2.47)*.043)+.06*sin(grain*.21);
    }else if(finish>.5){
     light=light*.55+.34+.29*reflected.y+vec3(.43,.42,.4)*strip+edge*.31;
    }
    diffuseColor.rgb*=light*vSurface.y;
   `);
 };
 return material;
}

// The station's local +Z faces the street. Measurements below are in metres.
// Keep an indexed surface per station with no material groups or LOD swaps.
export function stationFurnishings(parts,service){
 const fire=service==='fire',floor=fire?.084:.066;
 const pieces=[],accent=fire?0xb82729:0x19547a,vector=new THREE.Vector3(),tint=new THREE.Color();
 function add(g,color,finish=paint,ao=1){
  const pos=g.attributes.position,count=pos.count;
  const colors=new THREE.BufferAttribute(new Float32Array(count*3),3);
  const surface=new THREE.BufferAttribute(new Float32Array(count*2),2);
  tint.setHex(color);
  for(let i=0;i<count;i++){
   colors.setXYZ(i,tint.r,tint.g,tint.b);
   surface.setXY(i,finish,ao*(.67+.33*Math.min(1,Math.max(0,(pos.getY(i)-floor)*5))));
  }
  g.setAttribute('color',colors);g.setAttribute('uv1',surface);pieces.push(g);
 }
 function block(x,y,z,w,h,d,c,finish=paint,r=0,tilt=0,ao=1){
  const steps=r?3:1,g=new THREE.BoxGeometry(w,h,d,steps,steps,steps);
  if(r){
   // Move the inner two rings to the bevel, then round the outside ring.
   const p=g.attributes.position,n=g.attributes.normal;
   const clamp=(v,s)=>Math.sign(v)*(s/2-r);
   for(let i=0;i<p.count;i++){
    const u=p.getX(i),v=p.getY(i),t=p.getZ(i);
    vector.set(Math.abs(u)>w*.3?Math.sign(u):0,Math.abs(v)>h*.3?Math.sign(v):0,Math.abs(t)>d*.3?Math.sign(t):0).normalize();
    p.setXYZ(i,clamp(u,w)+r*vector.x,clamp(v,h)+r*vector.y,clamp(t,d)+r*vector.z);
    n.setXYZ(i,vector.x,vector.y,vector.z);
   }
  }
  add(g.rotateX(tilt).translate(x,y,z),c,finish,ao);
 }
 function bar(a,b,r,c,finish=steel,steps=8){
  const delta=new THREE.Vector3().subVectors(b,a),center=a.clone().add(b).multiplyScalar(.5);
  const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),delta.clone().normalize());
  add(new THREE.CylinderGeometry(r,r,delta.length(),steps).applyQuaternion(q).translate(...center),c,finish);
 }
 function decal(x,y,z,w,h,rect,rx=0,ry=0,kind=ink){
  const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv,[u,v,a,b]=rect;
  for(let i=0;i<4;i++)uv.setXY(i,(u+a*uv.getX(i))/1024,1-(v+b*(1-uv.getY(i)))/768);
  add(g.rotateX(rx).rotateY(ry).translate(x,y,z),0xffffff,kind);
 }
 function place(yaw,x,z,draw){
  const start=pieces.length;draw();
  for(let i=start;i<pieces.length;i++)pieces[i].rotateY(yaw).translate(x,0,z);
 }
 const point=(...args)=>new THREE.Vector3(...args);
 function terminal(x,y,z,direction,index){
  place(direction>0?0:Math.PI,x,z,()=>{
   block(0,y+.012,0,.25,.024,.16,graphite,paint,.011);
   block(0,y+.114,-.026,.061,.192,.048,chrome,steel,.01);
   block(0,y+.293,-.032,.29,.21,.057,graphite,paint,.018);
   block(0,y+.303,0,.562,.338,.036,0x1e272d,paint,.013);
   decal(0,y+.308,.0185,.529,.298,[2+index*512,2,507,285],0,0,display);
   for(let j=0;j<5;j++)block(0,y+.337+j*.009,-.061,.193,.004,.002,rubber);
   block(0,y+.142,-.018,.073,.006,.003,chrome,steel);
   block(.237,y+.146,.0184,.008,.003,.001,0x67e9bf);
   block(-.015,y+.012,.228,.413,.024,.148,0x232e36,paint,.009);
   decal(-.015,y+.0245,.228,.406,.139,[5,306,1012,327],-Math.PI/2);
   add(new THREE.SphereGeometry(1,10,6).scale(.032,.023,.052).translate(.259,y+.01,.219),graphite);
   block(.259,y+.032,.209,.006,.005,.021,chrome,steel);
  });
 }
 function chair(x,z){
  const level=floor+.455;
  // Five-spoke base and twinned castors sit within the fixed chair bounds.
  for(let i=0;i<5;i++){
   const a=2*Math.PI*i/5,dx=.263*Math.cos(a),dz=.263*Math.sin(a);
   bar(point(x,floor+.118,z),point(x+dx,floor+.078,z+dz),.022,graphite);
   const p=point(x+dx,floor+.036,z+dz);
   for(const s of [-1,1])bar(p.clone().setX(p.x+s*.007),p.clone().setX(p.x+s*.027),.036,rubber,paint,10);
   bar(point(p.x-.028,p.y,p.z),point(p.x+.028,p.y,p.z),.012,chrome);
  }
  bar(point(x,floor+.097,z),point(x,level-.045,z),.039,chrome);
  bar(point(x,floor+.091,z),point(x,level-.185,z),.053,graphite);
  block(x,level-.065,z,.417,.05,.402,graphite,paint,.021);
  block(x,level,z,.534,.102,.492,0x334c61,fabric,.049);
  block(x,level+.306,z-.259,.489,.59,.056,graphite,paint,.026,-.112);
  block(x,level+.319,z-.23,.443,.552,.065,0x415e75,fabric,.032,-.112);
  block(x,level+.159,z-.193,.423,.127,.066,0x314858,fabric,.031,-.112);
  for(const s of [-1,1]){
   bar(point(x+s*.203,level-.072,z),point(x+s*.285,level+.199,z-.031),.018,chrome);
   block(x+s*.286,level+.219,z-.03,.069,.043,.249,graphite,paint,.021);
  }
 }
 function waiting(length){
  const step=(length-.1)/5,seat=floor+.404;
  block(0,seat-.096,0,length-.19,.083,.086,graphite,steel);
  for(const sign of [-1,1]){
   const u=sign*step*1.93;
   block(u,floor+.034,0,.086,.049,.595,chrome,steel,.021);
   for(const s of [-1,1]){
    block(u,floor+.009,s*.243,.079,.018,.095,rubber);
    bar(point(u,seat-.118,0),point(u,floor+.048,s*.205),.033,chrome);
   }
  }
  for(let i=-2;i<=2;i++){
   const u=i*step;
   block(u,seat-.045,0,step-.07,.05,.52,graphite,paint,.022);
   block(u,seat,.007,step-.08,.093,.494,accent,fabric,.045,.055);
   block(u,seat+.205,.262,step-.063,.425,.069,graphite,paint,.031,.13);
   block(u,seat+.216,.221,step-.086,.407,.084,accent,fabric,.041,.13);
   block(u,seat+.33,.189,step-.15,.008,.009,fire?0xd16054:0x5086a2,fabric,0,.13);
   for(const s of [-1,1]){
    const a=point(u+s*(step/2-.078),seat-.076,.078);
    bar(a,point(a.x,seat+.325,.29),.014,chrome);
   }
  }
  for(const i of [-2.5,-.5,.5,2.5]){
   const u=i*step;
   bar(point(u,seat-.1,0),point(u,seat+.191,-.139),.019,chrome);
   bar(point(u,seat-.1,0),point(u,seat+.191,.145),.019,chrome);
   block(u,seat+.205,0,.064,.043,.381,graphite,paint,.02);
  }
 }
 function callStation(){
  // Door-jamb intercom. The mounting plate is flush with the entrance trim.
  const x=1.43,y=1.264,z=5.17;
  block(x,y,z,.218,.441,.061,graphite,paint,.017);
  block(x,y,z+.03,.198,.421,.016,chrome,steel,.007);
  for(const i of [-1,1])for(const j of [-1,1]){
   const u=x+i*.084,v=y+j*.19;
   bar(point(u,v,z+.037),point(u,v,z+.041),.005,graphite);
  }
  for(let i=-4;i<=4;i++)block(x,y+.094+i*.013,z+.039,.147-i*i*.0028,.006,.003,rubber);
  decal(x,y-.009,z+.039,.151,.03,[533,716,472,48]);
  for(const [r,len,c] of [[.055,.046,rubber],[.05,.05,chrome],[.042,.054,graphite],[.037,.057,0xf6b53a]])
   bar(point(x,y-.096,z+.036),point(x,y-.096,z+len),r,c,steel,16);
 }
 function serviceDesk(x,z,w,d,top){
  const front=z+d/2,base=floor+.116;
  block(x,floor+.058,z,w-.182,.116,d-.1,rubber);
  block(x,(top+base-.112)/2,z,w-.044,top-base-.112,d,0x20394c,paint,.018);
  block(x,top-.091,z,w-.045,.053,d-.018,chrome,steel);
  block(x,top-.036,z,w+.052,.072,d+.075,ivory,paint,.023);
  if(fire){
   block(x,.61,front+.011,w-.12,.62,.055,accent,paint,.026);
  }else{
   callStation();
   block(x,.559,front+.01,2.38,.726,.034,ivory,paint,.016);
   for(const s of [-1,1])for(let i=0;i<12;i++)
    block(x+s*(1.243+i*.079),.555,front+.01,.064,.708,.051,[walnut,0xcf9d69,0xb67e50][i%3],timber);
  }
  for(const s of [-1,1]){
   const u=x+s*(fire?.932:1.306);
   terminal(u,top,z+.077,-1,s>0?1:0);
   // Staff-facing storage and cable channel under the counter.
   const v=z-d/2-.008;
   block(u,.572,v,.62,.698,.016,0x466176);
   for(const height of [.33,.56,.79]){
    block(u,height,v-.014,.599,.216,.021,0x93a4ad);
    block(u,height+.034,v-.037,.194,.026,.037,graphite,steel);
   }
  }
  const left=x-.473;
  block(left,top+.011,z+.054,.251,.022,.337,graphite,paint,.009);
  block(left,top+.024,z+.054,.213,.008,.295,ivory);
  decal(left,top+.029,z+.132,.19,.026,[2,716,509,49],-Math.PI/2,Math.PI);
  for(let i=0;i<7;i++)block(left,top+.029,z+.081-i*.022,.18,.001,.002,0xb2b9bc);
  bar(point(x-.224,top,z+.132),point(x-.224,top+.109,z+.132),.039,graphite,steel,14);
  for(let i=0;i<4;i++)bar(point(x-.23,top+.064,z+.132),point(x-.26+.021*i,top+.183+.011*i,z+.129),.006,i?0x215086:0xd49734,paint);
  block(x+.386,top+.013,z+.104,.329,.026,.183,graphite,paint,.011);
  block(x+.386,top+.139,z+.105,.324,.224,.022,graphite,paint,.01);
  decal(x+.386,top+.14,z+.117,.3,.189,[4,4,498,278],0,0,display);
 }
 function desk(x,z,w,d,top,consoleDesk){
  block(x,top-.027,z,w,.054,d,walnut,timber,.016);
  if(consoleDesk){
   block(x,(floor+top-.054)/2,z,w-.035,top-floor-.054,d-.06,graphite);
   for(let i=-3;i<=3;i++){
    const u=x+i*w/7,v=z+d/2-.018;
    block(u,.548,v,w/7-.022,.728,.024,ivory);
    block(u,.799,v+.021,.213,.029,.035,chrome,steel);
   }
   for(const s of [-1,1])terminal(x+s*1.21,top,z-.095,1,s>0?1:0);
  }else{
   for(const s of [-1,1]){
    const u=x+s*(w/2-.097);
    block(u,floor+.025,z,.085,.05,d-.069,graphite,paint,.022);
    bar(point(u,floor+.047,z),point(u,top-.05,z),.038,chrome);
    terminal(x+s*.326,top,z+.088,-1,s>0?1:0);
   }
   block(x,top-.222,z+.257,w-.17,.362,.024,graphite);
   block(x,top+.015,z-.112,.114,.03,.176,0x18202d,paint,.012);
   decal(x,top+.031,z-.112,.101,.153,[524,53,465,224],-Math.PI/2,Math.PI,display);
  }
 }
 function cabinets(x,z,w,d,top,files){
  const count=Math.round(w/.58),pitch=w/count,v=z+d/2-.022;
  block(x,floor+.043,z,w-.058,.086,d-.064,graphite);
  block(x,(floor+.086+top)/2,z-.018,w,top-floor-.086,d-.036,0x3f515e,steel);
  block(x,top-.014,z,w,.028,d,0x788890,steel);
  for(let i=0;i<count;i++){
   const u=x+w*((i+.5)/count-.5);
   if(files){
    const step=(top-.179)/4;
    for(let j=0;j<4;j++){
     const y=.157+step*(j+.5);
     block(u,y,v,pitch-.012,step-.012,.028,0xb7c5c6);
     block(u,y+.071,v+.017,.268,.078,.01,graphite);
     block(u,y+.071,v+.026,.196,.033,.014,chrome,steel);
     block(u,y-.036,v+.016,.105,.047,.006,0x6a767b);
     decal(u,y-.036,v+.02,.091,.032,[i*96+3,655,87,50]);
    }
   }else{
    block(u,(top+.14)/2,v,pitch-.018,top-.21,.032,0x36688a,paint,.012);
    const handle=u+pitch*.341;
    block(handle,1.097,v+.02,.068,.216,.012,rubber);
    block(handle,1.119,v+.039,.031,.127,.039,chrome,steel,.013);
    bar(point(handle,1.026,v+.025),point(handle,1.026,v+.041),.015,chrome,steel);
    decal(u,1.59,v+.017,.091,.055,[i*96+3,655,87,50]);
    for(let k=0;k<4;k++){
     const a=top-.185-k*.045;
     block(u,a,v+.018,.25,.016,.005,0x152535);
     block(u,a+.011,v+.018,.255,.012,.014,0x6086a0,steel,0,-.28);
    }
    for(const a of [.39,1.79])block(u-pitch*.474,a,v+.016,.019,.098,.018,chrome,steel);
   }
  }
 }
 for(const [role,x,y,z,w,h,d] of parts){
  switch(role){
   case 'bench':place(fire?Math.PI/2:0,x,z,()=>waiting(fire?d:w));break;
   case 'chair':chair(x,z);break;
   case 'dispatch':case 'counter':serviceDesk(x,z,w,d,y+h);break;
   case 'console':case 'desk':desk(x,z,w,d,y+h,role==='console');break;
   case 'lockers':case 'files':if(!fire)cabinets(x,z,w,d,y+h,role==='files');break;
   case 'bollard':
    bar(point(x,y,z),point(x,y+h,z),w*.5,graphite,steel,16);
    for(const a of [.013,.78,.847])bar(point(x,y+a,z),point(x,y+a+.041,z),w*.515,a<.02?chrome:ivory,steel,16);
    break;
  }
 }
 if(!pieces.length)return null;
 const mesh=new THREE.Mesh(mergeGeometries(pieces),furnishingMaterial(fire));
 mesh.name=fire?'Leitstelle und Wartebereich':'Empfang und Dienstzimmer';
 return mesh;
}
