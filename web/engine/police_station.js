import * as THREE from 'three';
import {restoreCuts,splitSolids,stopSections} from './structure_fracture.js';
import {syncStationDamage} from './structure_damage.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Station coordinates are metres relative to the lobby, with +Z pointing
// to the road. Keep the legacy browser fallback identical to police_solids.
export function policeStationSolids(station,locks=0,fractures={}){
 if(!station)return [];
 const [x,,z]=station.origin;
 const rows=station.parts.map(([name,u,y,v,w,h,d],i)=>{
  if(name==='cellGate'&&!(locks&(1<<station.cells.indexOf(i))))u+=Math.sign(u)*station.gateTravel;
  return {id:'police:'+name+':'+i,kind:'police-station',hp:100,
   bounds:[[x+v-d/2,y,z-u-w/2],[d,h,w]],...(name==='apron'?{vehicleSurface:true}:{})};
 });
 return splitSolids(rows,fractures,()=>'police');
}

const navy=0x102e4c,blue=0x115295,metal=0x304355,white=0xe6edf2,oak=0xba8655;
// Local coordinates, also used to position the existing interior light pool.
export const POLICE_CEILING_LIGHTS=[[0,3,1.35],[-4.25,3.1,2.1],[4.25,3.1,2.1]];

function surface(width,height){
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 return [map,canvas.getContext('2d')];
}

// A two metre running bond across the entire facade. Sample in station
// space so a wall panel and its fractured pieces keep the same brick courses.
function clinker(){
 const [map,ctx]=surface(512,512);
 map.wrapS=map.wrapT=THREE.RepeatWrapping;
 ctx.fillStyle='#938e86';ctx.fillRect(0,0,512,512);
 for(let row=0;row<32;row++)for(let col=-1;col<8;col++){
  const x=col*64+(row%2)*32,y=row*16;
  const grey=163+Math.round(Math.sin(row*81+col*186)*12+Math.cos(row*35-col*23)*7);
  ctx.fillStyle='rgb('+(grey+10)+','+(grey+5)+','+grey+')';ctx.fillRect(x,y,62,14);
  ctx.fillStyle='#ffffff38';ctx.fillRect(x,y,62,1);
  ctx.fillStyle='#41382e38';ctx.fillRect(x,y+13,62,1);
  ctx.fillStyle='#ffffff10';ctx.fillRect(x+6,y+(row+col+9)%9,42,3);
 }
 const material=new THREE.MeshStandardMaterial({roughness:.88,map,emissive:0xffdbac,emissiveIntensity:0});
 material.onBeforeCompile=shader=>{
  const coord='varying vec3 vBrickPoint;\n';
  shader.vertexShader=coord+shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
   vBrickPoint=position;
   #ifdef USE_INSTANCING
    vBrickPoint=(instanceMatrix*vec4(position,1.)).xyz;
    vMapUv=vec2(dot(vBrickPoint.xz,abs(normal.zx)),vBrickPoint.y)*.5;
   #endif`);
  // The sconces illuminate only their own facade, with no dynamic lights.
  shader.fragmentShader=coord+shader.fragmentShader.replace('#include <emissivemap_fragment>',`
   vec2 offset=vec2(abs(vBrickPoint.x)-8.54,vBrickPoint.y-1.86)*vec2(1.7,.76);
   float halo=1.-smoothstep(.0,1.42,length(offset));
   totalEmissiveRadiance*=diffuseColor.rgb*(.034+halo*halo*step(4.99,vBrickPoint.z));`);
 };
 material.customProgramCacheKey=()=> 'police-clinker';
 return material;
}

// The floor has a single baked texture. Contact shadows and light pools
// follow the actual furniture footprint, independent of the sun shadow pass.
function lobbyFloor(parts,furniture){
 const [map,ctx]=surface(1024,512);
 const w=17.55,d=9.72;
 ctx.fillStyle='#70787c';ctx.fillRect(0,0,1024,512);
 for(let i=0;i<20;i++)for(let j=0;j<11;j++){
  const value=147+Math.round(4*Math.sin(i*71+j*5.2));
  ctx.fillStyle='rgb('+value+','+(value+3)+','+(value+4)+')';
  ctx.fillRect(i*51.2,j*512/11,50.7,512/11-.5);
 }
 if(ctx.createRadialGradient){
  for(const [x,,z] of POLICE_CEILING_LIGHTS){
   const u=512+x*1024/w,v=256+z*512/d,light=ctx.createRadialGradient(u,v,0,u,v,169);
   light.addColorStop(0,'#fff5da80');light.addColorStop(1,'#fff5da00');
   ctx.fillStyle=light;ctx.fillRect(0,0,1024,512);
  }
 }
 for(const [role,x,y,z,width,,depth] of parts){
  if(y>.08||role==='apron'||role==='cellGate')continue;
  const u=512+(x-width/2)*1024/w,v=256+(z-depth/2)*512/d;
  for(let i=1;i<=24;i++){
   const r=.037*i*i;
   ctx.fillStyle='#09192408';ctx.fillRect(u-r,v-r,width*1024/w+2*r,depth*512/d+2*r);
  }
 }
 const material=new THREE.MeshBasicMaterial({map});material.color=furniture.color;
 const floor=new THREE.Mesh(new THREE.PlaneGeometry(w,d,18,10).rotateX(-Math.PI/2),material);
 floor.position.y=.066;floor.name='Steinboden';return floor;
}

const titles=['POLIZEI','WACHE  01','Empfang','BÜRO  01','BÜRO  02','NOTRUF   110','WARTEBEREICH','LEITSTELLE','ZELLE  01','ZELLE  02'];
// One lit atlas for the exterior, room signs and reception panels.
function signage(planes){
 const [texture,ctx]=surface(1024,2048);
 function rect(x,y,w,h,c){ctx.fillStyle=c;ctx.fillRect(x,y,w,h);}
 function disk(x,y,r,c){ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
 function text(value,x,y,size,color='#f4f9ff'){
  ctx.fillStyle=color;ctx.font='bold '+size+'px Arial, sans-serif';ctx.fillText(value,x,y,960);
 }
 ctx.textAlign='center';ctx.textBaseline='middle';
 for(const [i,title] of titles.entries()){
  ctx.save();ctx.translate(0,i*128);
  if(i!==0&&i!==2)rect(0,0,1024,128,'#132f48');
  if(i===0){
   // A fictional compass rose with a blue enamel centre.
   ctx.fillStyle='#ffcf70';ctx.beginPath();
   for(let j=0;j<32;j++){
    const a=j*Math.PI/16,r=j%2?34:j%8?48:57;ctx.lineTo(115+Math.cos(a)*r,64+Math.sin(a)*r);
   }
   ctx.fill();disk(115,64,32,'#fff5d5');disk(115,64,28,'#0b2d53');text('SL',115,65,28);
   [...title].forEach((letter,j)=>text(letter,265+108*j,69,105));
  }else if(i===2){
   disk(224,64,45,'#123e69');text('i',224,67,78);text(title,578,66,100,'#143851');
  }else{
   rect(22,20,10,88,i===5?'#ffbf57':'#7fc5e4');
   text(title,512,67,76);
  }
  ctx.restore();
 }
 // Blue district map. A single static graphic also serves the visitor
 // information board and the two workstation displays.
 ctx.save();ctx.translate(0,1280);
 rect(0,0,1024,768,'#183b59');rect(0,0,1024,101,'#0f2a40');
 text('REVIER    /    01',190,53,42);text('STADTGEBIET',812,53,36,'#94d4ed');
 for(let i=0;i<12;i++)for(let j=0;j<8;j++){
  const a=26+i*82,b=128+j*77;
  rect(a,b,72,65,(i+2*j)%5?'#326183':'#427895');
  if((i+j)%3)rect(a+43,b,4,65,'#204662');
 }
 for(const i of [2,6,9])rect(20+i*82,121,5,619,'#85c4d2');
 for(const i of [2,5])rect(25,118+i*77,975,6,'#85c4d2');
 for(let i=0;i<30;i++)rect(22+32*i,428+Math.sin(.19*i)*83,41,26,'#58abd5');
 for(const [x,y] of [[188,270],[514,508],[759,268]]){
  disk(x,y,24,'#0b2d53');disk(x,y,17,'#ffcb59');disk(x,y,8,'#fff7d6');
 }
 ctx.restore();
 const geometry=mergeGeometries(planes.map(([index,x,y,z,w,h,angle=0])=>{
  const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++){
   const v=uv.getY(i);
   uv.setY(i,index===10?.005+.365*v:1-(index+.96-.92*v)/16);
  }
  return g.rotateY(angle).translate(x,y,z);
 }));
 return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:texture,alphaTest:.49,toneMapped:false}));
}

// The whole static station is instanced by finish. Interior surfaces use
// baked directional shading, keeping the town's shader light count fixed.
function architecture(root,station){
 const shell=[],brick=[],inside=[],hedges=[],glass=[],lit=[],signs=[],doors=[],gates=[];
 const frame=(list,x,y,z,w,h,d,c)=>list.push([x,y,z,w,h,d,c]);
 const wall=(...args)=>frame(shell,...args),room=(...args)=>frame(inside,...args);
 const strip=(...args)=>frame(lit,...args),pane=(...args)=>frame(glass,...args);
 const masonry=(...args)=>frame(brick,...args,0xffffff);
 const mullion=(x,y,z,w,h,d)=>room(x,y,z,w,h,d,metal);
 function grille(list,x,y,z,w,h,d){
  const gaps=Math.ceil(w/.135);
  for(let i=0;i<=gaps;i++){
   const post=i===0||i===gaps;
   frame(list,x+(i/gaps-.5)*(w-.055),y,z,post?.055:.027,h,post?d:.034,post?0x243447:metal);
  }
  for(const height of [0,.83,1.96,h-.06])frame(list,x,y+height,z,w,.06,d*.88,0x26374a);
 }
 function monitor(x,y,z){
  room(x,y,z,.29,.021,.19,metal);room(x,y+.021,z,.063,.20,.058,metal);
  room(x,y+.13,z,.59,.35,.043,0x263344);
  signs.push([10,x,y+.31,z-.022,.565,.32,Math.PI]);
  // The visitor sees the enclosure and stand, not the operator's display.
  room(x,y+.209,z+.026,.16,.069,.015,0x536372);
  for(let i=0;i<3;i++)room(x,y+.38+.018*i,z+.023,.38,.008,.004,0x121f2b);
  room(x,y+.005,z-.22,.43,.018,.128,0x344452);
 }
 let apronCount=0;
 for(const [role,x,y,z,w,h,d] of station.parts){
  const piece=(c)=>room(x,y,z,w,h,d,c);
  switch(role){
   case 'apron':
    wall(x,y,z,w,h,d,0x535960);
    for(const side of [-1,1]){
     for(const edge of [3.2,6.8])wall(side*edge,h,11,.09,.006,6,white);
     wall(side*5,h,8,3.69,.006,.09,white);
     for(const end of [-1,1])wall(side*5+end*.62,h,8.52,.8,.008,.075,0xffd854);
    }
    // A continuous pedestrian route separates the patrol bays.
    wall(0,h,10.6,2.88,.008,11.2,0xaab3b8);
    for(let i=0;i<10;i++)wall(0,h+.008,5.15+i*1.12,2.88,.002,.013,0x667178);
    apronCount=shell.length;
    break;
   case 'roof':
    wall(x,y+.09,z,w,h-.09,d,0x56626a);
    wall(x,y+h-.04,z,w+.07,.08,d+.07,metal);
    wall(x,y,z,w+.015,.09,d+.015,0x1d303d);
    break;
   case 'canopy':
    // A projecting glass and steel canopy with a timber soffit over the door.
    for(const side of [-1,1])wall(x+side*(w/2-.055),y,z,.11,h,d,metal);
    pane(x,y+.06,z,w-.09,.14,d-.06,0x9dd8ea);
    for(let i=-3;i<=3;i++)wall(i*1.14,y,z,.072,.235,d,metal);
    for(let i=-12;i<=12;i++)wall(i*.117,y+.014,z,.097,.038,d-.1,oak);
    for(const side of [-1,1])strip(side*1.62,3.126,6,.067,.028,1.9,0xfff2d6);
    break;
   case 'rear':case 'wall':case 'wing':case 'lintel':
    wall(x,y,z,w,h,d,0xdfdcd6);
    if(role==='wall'){
     const side=Math.sign(x);
     masonry(side*9.04,y,0,.08,3.79,10.06);
     room(side*8.752,y,0,.022,h,d,0xd3d7d2);
     room(side*8.725,y,0,.045,.12,d,metal);
    }else if(role==='wing')masonry(x,y,5.08,w+.12,h,.16);
    else if(role==='rear'){
     masonry(x,y,-5.04,w+.16,3.79,.08);
     room(x,y,-4.755,w,.99*h,.012,0xcacfcf);
    }
    else masonry(0,2.8,5.08,18.16,1.05,.16);
    break;
   case 'glass':{
    const side=Math.sign(x);
    pane(x,y,z,w,h,d,0x6698af);
    for(let i=0;i<=4;i++)wall(x-w/2+w*i/4,y,z,.079,h,.18,0x273b4a);
    for(const level of [.06,.43,2.36,2.75])wall(x,level,z,w,.06,.18,metal);
    wall(x,.10,z,w,.33,.13,navy);
    // Graduated privacy bands break up reflections at seating height.
    for(const [level,height] of [[.52,.42],[.99,.052],[1.09,.025]]){
     room(x-side*1.6,level,z+.053,w/2,height,.007,0x98b4bd);
    }
    // Frost the outer bays facing the cells. Leave the central entry clear.
    room(side*6,.52,z+.069,3.18,1.12,.014,0x97b1bc);
    for(let i=0;i<5;i++)room(side*6,1.683+i*.063,z+.069,3.18,.047-i*.008,.012,0xabc7cf);
    masonry(side*4.4,.06,5.055,.44,2.74,.19);
    for(let i=0;i<3;i++)wall(side*(4.67+i*.13),.08,5.123,.059,2.67,.268,metal);
    for(const edge of [2.83,6.03])wall(side*edge,.06,5,.078,2.74,.24,metal);
    break;
   }
   case 'counter':{
    const front=z+d/2,top=y+h;
    room(x,y,z,w-.17,.13,d-.1,metal);
    room(x,y+.13,z,w,.736,d,0x162e46);
    room(x,top-.184,z,w-.035,.095,d-.025,0x273443);
    room(x,top-.089,z,w+.055,.089,d+.075,0xe6e1d8);
    strip(x,top-.129,front+.008,w-.06,.021,.045,0xffd69a);
    // Stone centre panel and recessed oak ends, all below the countertop.
    room(x,.195,front+.012,2.38,.726,.034,0xe1e4e3);
    signs.push([2,0,.57,front+.031,2.09,.29]);
    for(const side of [-1,1]){
     for(let i=0;i<12;i++)room(side*(1.243+i*.081),.2,front+.01,.065,.713,.053,
      [0xc38f5b,0xbc8453,0xd19b63][i%3]);
     monitor(side*1.31,top,z);
    }
    // Document tray, forms, pen block and a visitor-facing district map.
    room(-.69,top,z+.17,.31,.026,.23,metal);
    room(-.69,top+.026,z+.17,.285,.016,.205,white);
    room(-.49,top,z+.18,.061,.084,.061,navy);
    for(let i=0;i<3;i++)room(-.51+i*.018,top+.084,z+.18,.011,.078+i*.014,.011,i===1?white:blue);
    room(.69,top,z+.12,.29,.024,.17,navy);
    room(.69,top+.024,z+.12,.29,.225,.025,metal);
    signs.push([10,.69,top+.136,z+.134,.269,.20]);
    break;
   }
   case 'office':{
    piece(0x513b30);
    const front=z+d/2;
    for(let i=-21;i<=21;i++)room(i*.1,y,front+.013,.083,h-.01,.047,[0xc89055,0xd19a62,oak][(i+21)%3]);
    // Lift the insignia above the standing officer's head.
    room(x,1.96,front+.052,3.82,.964,.067,0x122334);
    strip(x,2.0,front+.095,3.74,.88,.036,0x103b68);
    signs.push([0,0,2.44,front+.114,3.63,.515]);
    strip(x,1.969,front+.09,3.7,.015,.006,0xffcd83);
    for(const side of [-1,1]){
     strip(side*2.087,.14,front+.042,.032,3.31,.014,0xffe6b7);
     room(side*4.5,2.46,.12,1.61,1.07,.12,0xd2d4d0);
     room(side*4.5,2.48,.19,1.606,.39,.027,navy);
     signs.push([side<0?3:4,side*4.5,2.675,.205,1.57,.255]);
    }
    break;
   }
   case 'screen':case 'partition':
    room(x,y,z,w,1.07,d,0xc0cfd6);
    pane(x,1.13,z,w,2.42,d,0x7bbdd2);
    for(let i=-1;i<=1;i++)mullion(x+i*(w-.075)/2,1.13,z+i*(d-.075)/2,.12,2.42,.12);
    room(x,1.13,z,w+.01,.055,d+.01,metal);
    room(x,.06,z,w+.025,.117,d+.025,metal);
    for(const level of [1.32,1.39])room(x,level,z,w+.005,.03,d+.005,0xa7c8ce);
    break;
   case 'cellWall':
    piece(0xd0d5d3);
    room(x,y,z,w+.014,.16,d+.008,metal);room(x,1.22,z,w+.012,.14,d+.008,blue);
    break;
   case 'cellHeader':{
    piece(navy);
    room(x,y,z,w,.12,d+.12,metal);
    room(x,y+.13,z,w,.034,d+.04,0xf3bd45);
    for(const side of [-1,1])signs.push([x<0?8:9,x,2.97,z+side*.104,2.52,.39,side<0?Math.PI:0]);
    // Inside the cell, a steel air grille and wall-mounted reading light
    // sit above a continuous painted dado and a scuff-resistant kick plate.
    const side=Math.sign(x),outer=side*8.75,back=-4.747;
    for(const [level,height,color] of [[.06,.16,metal],[1.22,.14,blue]]){
     room(x,level,back,w,height,.025,color);
     room(outer,level,-2.3,.025,height,4.9,color);
    }
    room(x,2.77,back,1.31,.38,.07,metal);
    for(let i=0;i<6;i++)room(x,2.81+i*.052,back+.04,1.23,.021,.028,0x899daa);
    room(outer,1.72,-3.04,.18,.27,1.08,metal);
    strip(outer-side*.097,1.76,-3.04,.025,.18,1.,0xfff6cf);
    for(let i=-2;i<=2;i++)room(outer-side*.12,1.74,-3.04+i*.19,.027,.23,.016,metal);
    room(side*5.45,1.05,-.62,.08,.42,.24,metal);
    for(let i=0;i<5;i++)room(side*5.493,1.29+i*.028,-.62,.01,.01,.15,0x0d1d2c);
    room(side*5.505,1.13,-.62,.04,.083,.09,0xe29d3f);
    break;
   }
   case 'cellBars':
    grille(inside,x,y,z,w,h,d);
    break;
   case 'cellGate':{
    const side=Math.sign(x),leaf=new THREE.Group(),slats=[];
    grille(slats,x,y,z,w,h,d);
    const latch=x-side*(w/2-.105);
    frame(slats,latch,1,z,.21,.31,.145,0x26374a);
    frame(slats,latch,1.06,z+.075,.16,.13,.025,0x8c989d);
    frame(slats,latch,1.096,z+.089,.025,.053,.012,0x172638);
    frame(slats,x+side*.26,1.04,z+.04,.05,.32,.052,0xb7c4c9);
    leaf.name=x<0?'Zellentür 01':'Zellentür 02';
    gates.push({leaf,slats,side,lamp:lit.length,open:1});
    strip(latch,2.89,.23,.22,.11,.08,0x56f0b2);
    leaf.position.x=side*station.gateTravel;
    root.add(leaf);
    break;
   }
   case 'cellBunk':
    room(x,.069,z,w+.14,.003,d+.14,0xaab3b7);
    room(x,.073,z,w,.003,d,0x97a4ab);
    for(const end of [-1,1])room(x,y,z+.88*end,.81,.31,.09,metal);
    room(x,y+.29,z,w,.08,d,metal);
    room(x,y+.37,z,w-.06,.16,d-.06,0xe5e4d7);
    room(x,y+.53,z-.78,.69,.10,.39,white);
    room(x,y+.44,z+.32,w-.02,.11,1.34,0x58788e);
    room(x,y+.53,z-.32,w,.04,.18,0x7797a7);
    for(let i=0;i<3;i++)room(x,y+.55,z+.61+i*.075,w-.02,.008,.03,0xb6cbd2);
    break;
   case 'cellToilet':
    room(x,.069,z,w,.003,d+.05,0x9caab0);
    room(x,y,z-.32,w,h,.25,0xbbc5c6);
    room(x,y,z+.09,.38,.32,.48,white);
    room(x,y+.29,z+.12,.49,.12,.62,white);
    room(x,y+.41,z+.12,.32,.008,.43,0x566976);
    room(x,y+h,z-.32,.11,.02,.055,metal);
    break;
   case 'cellBasin':
    room(x,y,z-.06,.13,.74,.15,metal);
    room(x,y+.73,z,w,.105,d,0xcacfcf);
    room(x,y+.835,z+.035,.45,.008,.31,0x77919a);
    room(x,y+.835,z-.185,.056,.17,.052,metal);
    room(x,y+.975,z-.106,.056,.043,.19,metal);
    room(x,1.28,z-.22,.5,.68,.054,metal);
    room(x,1.31,z-.188,.44,.62,.014,0x93afbb);
    break;
   case 'bench':
    room(x,.416,z,w,.08,.54,metal);
    for(const s of [-1,1])room(x+1.25*s,y,z,.075,.36,.48,metal);
    for(let i=-2;i<=2;i++){
     room(x+i*.65,.495,z,.61,.082,.55,0x205c7e);
     room(x+i*.65,.575,z+.245,.61,.38,.08,0x226283);
     room(x+i*.65,.95,z+.245,.60,.031,.081,metal);
    }
    for(const offset of [-1.6,-.65,.65,1.6]){
     room(x+offset,.496,z+.12,.039,.232,.053,metal);
     room(x+offset,.728,z,.058,.033,.41,oak);
    }
    break;
   case 'desk':
    room(x,y+h-.062,z,w,.062,d,oak);
    for(const side of [-1,1])room(x+side*(w/2-.12),y,z,.17,h-.06,d-.06,metal);
    monitor(x-.31,y+h,z);monitor(x+.31,y+h,z);
    break;
   case 'chair':
    room(x,y,z,.1,.45,.1,metal);room(x,y,z,.64,.06,.12,metal);
    room(x,y+.45,z,w,.14,.56,navy);room(x,y+.58,z-.24,w,.56,.12,navy);
    break;
   case 'files':case 'lockers':{
    piece(0x697f92);
    const count=Math.round(w/.58);
    for(let j=0;j<count;j++){
     const cx=x+w*((j+.5)/count-.5);
     room(cx,.13,z+d/2,w/count-.025,h-.13,.035,role==='files'?0xc1cccd:0x36678e);
     if(role==='files'){
      for(let shelf=0;shelf<4;shelf++)room(cx,.5+shelf*.43,z+d/2+.03,.18,.036,.035,metal);
     }else{
      room(cx+.17,1.02,z+d/2+.03,.054,.148,.055,metal);
      for(let l=0;l<3;l++)room(cx,1.74+.05*l,z+d/2+.026,.27,.014,.01,navy);
     }
    }
    break;
   }
   case 'bollard':
    wall(x,y,z,w,h,d,metal);
    for(const level of [.12,.76,.82])strip(x,level,z,w+.006,.036,d+.006,white);
    break;
   case 'planter':
    wall(x,y,z,w,h,d,0x687683);wall(x,y+h-.064,z,w+.045,.064,d+.044,metal);
    wall(x,y+h,z,w-.08,.012,d-.08,0x513f33);
    // Low, irregular clumps remain inside the reserved planting beds.
    for(let i=-4;i<=4;i++)for(let j=-2;j<=2;j++){
     const a=i*53+j*19;
     hedges.push([x+i*.157,y+h-.035,z+j*.133,.37,.45+.16*Math.sin(a),.349,
      [0x385936,0x69874a,0x517735][(i+j+6)%3],a,.28*Math.cos(a)]);
    }
    break;
  }
 }
 // Recessed entrance, zinc coping, tall masonry piers and a steel lightbox.

 wall(0,2.753,5.083,18.1,.053,.27,metal);
 wall(0,3.105,7.016,7.12,.84,.127,0x1a3249);
 strip(0,3.158,7.093,6.96,.736,.033,0x103b68);
 signs.push([0,0,3.53,7.112,5.31,.71]);
 strip(0,3.104,7.085,7.03,.024,.036,0xffedd2);
 for(const side of [-1,1]){
  wall(side*9.087,.06,0,.055,.21,10.13,metal);
  wall(side*9.097,1.47,1.85,.075,.98,4.7,navy);
  signs.push([0,side*9.137,1.96,1.85,4.58,.72,side*Math.PI/2]);
  for(let i=0;i<4;i++)wall(side*9.106,.36,-1.92-i*.67,.11,3.25,.071,metal);
  for(let i=0;i<6;i++)wall(side*(7.67+i*.097),.28,5.221,.056,2.4,.119,metal);
  // Wall washers above the planting beds, address and the public call point.
  wall(side*8.54,1.55,5.193,.226,.62,.086,metal);
  strip(side*8.54,1.58,5.24,.152,.56,.018,0xffedd0);
  wall(side*1.234,.06,5.023,.133,2.74,.20,metal);
  wall(side*1.434,.06,5.084,.238,2.74,.124,navy);
  strip(side*1.418,.2,5.15,.036,2.40,.015,white);
  room(side*.6,2.49,4.96,1.2,.31,.16,navy);
  signs.push([side<0?1:5,side*.6,2.65,5.045,1.14,.20]);
  const leaf=new THREE.Group(),slats=[],clear=[];
  for(const s of [-1,1])frame(slats,side*.6+s*.574,.06,5.028,.051,2.42,.065,metal);
  for(const level of [.06,1.09,2.42])frame(slats,side*.6,level,5.028,1.2,.057,.065,level===1.09?white:metal);
  frame(clear,side*.6,.06,5.028,1.2,2.42,.028,0x71afc8);
  doors.push({side,leaf,slats,clear});root.add(leaf);
 }
 room(1.43,1.08,5.169,.197,.366,.069,metal);
 for(let i=0;i<4;i++)room(1.43,1.297+.028*i,5.205,.129,.009,.006,navy);
 strip(1.43,1.134,5.206,.072,.069,.01,0xffc465);
 room(0,.069,4.09,2.26,.006,1.42,metal);
 for(let i=-6;i<=6;i++)room(0,.075,4.09+i*.099,2.20,.002,.033,0x485864);
 room(0,3.53,0,17.56,.017,9.65,0xd3dce2);
 // Oak ceiling raft and suspended luminaires over reception and the aisles.
 room(0,3.46,1.16,5.09,.061,5.30,metal);
 for(let i=-16;i<=16;i++)room(i*.152,3.402,1.16,.114,.065,5.27,i%3===0?0xc9976b:oak);
 for(const [x,y,z] of POLICE_CEILING_LIGHTS){
  const w=x===0?3.56:2.1;
  for(const side of [-1,1])room(x+side*(w/2-.23),y+.08,z,.013,3.45-y,.013,metal);
  room(x,y+.006,z,w,.074,.201,metal);
  strip(x,y,z,w-.05,.027,.169,0xfff5df);
 }
 for(const x of [-6.4,-3.3,0,3.3,6.4]){
  room(x,3.5,-2.8,1.95,.028,.48,metal);strip(x,3.492,-2.8,1.86,.014,.39,0xfffde9);
 }
 for(const side of [-1,1]){
  room(side*8.74,2.23,2.5,.04,.48,2.76,navy);
  signs.push([side<0?6:7,side*8.715,2.47,2.5,2.68,.414,-side*Math.PI/2]);
  room(side*8.725,1.02,2.5,.054,1.12,1.6,metal);
  signs.push([10,side*8.695,1.58,2.5,1.46,1.02,-side*Math.PI/2]);
 }
 const solid=new THREE.MeshStandardMaterial({roughness:.72}),furniture=new THREE.MeshBasicMaterial({vertexColors:true});
 const lens=new THREE.MeshStandardMaterial({roughness:.21,transparent:true,opacity:.31,depthWrite:false});
 const lamp=new THREE.MeshBasicMaterial({toneMapped:false});
 const cube=new THREE.BoxGeometry(),baked=cube.clone(),shades=[];
 for(let i=0;i<baked.attributes.normal.count;i++){
  const n=baked.attributes.normal,shade=.81+.18*n.getY(i)+.08*n.getZ(i);
  shades.push(shade,shade,shade);
 }
 baked.setAttribute('color',new THREE.Float32BufferAttribute(shades,3));
 const transform=new THREE.Object3D(),color=new THREE.Color();
 function batch(parent,list,material){
  const mesh=new THREE.InstancedMesh(list===hedges?new THREE.IcosahedronGeometry(.55):material===furniture?baked:cube,material,list.length);
  for(const [i,[x,y,z,w,h,d,c,yaw=0,tilt=0]] of list.entries()){
   transform.rotation.set(0,yaw,tilt);
   transform.position.set(x,y+h/2,z);transform.scale.set(w,h,d);transform.updateMatrix();
   mesh.setMatrixAt(i,transform.matrix);mesh.setColorAt(i,color.setHex(c));
  }
  mesh.castShadow=mesh.receiveShadow=material===solid||list===brick;
  parent.add(mesh);return mesh;
 }
 const exterior=batch(root,shell,solid);batch(root,inside,furniture);batch(root,glass,lens);
 const facade=brick.length?batch(root,brick,clinker()):null;
 if(hedges.length)batch(root,hedges,solid);
 root.add(lobbyFloor(station.parts,furniture));
 const lights=batch(root,lit,lamp);
 for(const {leaf,slats,clear} of doors){batch(leaf,slats,furniture);batch(leaf,clear,lens);}
 for(const {leaf,slats} of gates)batch(leaf,slats,furniture);
 root.add(signage(signs));
 return {exterior,apronCount,doors,furniture,gates,lights,facade};
}

function nearDoor(p,x,z){
 return p&&Math.abs(p.x-x)<3.15&&Math.abs(p.z-z)<2.1&&p.y<2.8;
}
export class PoliceStationView{
 constructor(scene){this.scene=scene;}
 setDamage(damage={},fractures={}){this.fracture=fractures.police;this.hp=damage.police??100;syncStationDamage(this);}
 setRuined(ruined){this.ruined=ruined;syncStationDamage(this);}
 set(station){
  if(this.station===station)return;
  this.clear();
  if(!station)return;
  this.station=station;
  const root=this.root=new THREE.Group();
  root.name='Polizeiwache';root.worldRenderClass='Polizeiwache';
  root.position.set(...station.origin);root.rotation.y=Math.PI/2;
  this.structureKey='police';
  this.model=architecture(root,station);
  syncStationDamage(this);
  this.scene.add(root);this.open=0;this.hold=0;this.last=null;this.locks=0;
 }
 syncLocks(mask=0){
  if(!this.model||mask===this.locks)return;
  this.locks=mask;
  const {lights,gates}=this.model;
  for(const [index,gate] of gates.entries()){
   gate.locked=!!(mask&(1<<index));
   lights.setColorAt(gate.lamp,new THREE.Color(gate.locked?0xff5338:0x56f0b2));
   lights.instanceColor.needsUpdate=true;
  }
 }
 update(now,player,actors,radius,darkness){
  if(!this.root)return;
  const dx=player.x-this.root.position.x,dz=player.z-this.root.position.z;
  this.root.visible=dx*dx+dz*dz<(radius+18)**2;
  if(!this.root.visible||this.model.collapsed)return;
  this.model.furniture.color.setScalar(.96-.27*darkness);
  if(this.model.facade)this.model.facade.material.emissiveIntensity=.9*darkness;
  const [x,,z]=this.station.entrance;
  let active=nearDoor(player,x,z);
  if(!active&&dx*dx+dz*dz<60*60&&actors)for(const a of actors.values()){
   if(!a.target?.dead&&nearDoor(a.g?.position,x,z)){active=true;break;}
  }
  if(active)this.hold=now+1050;
  const dt=this.last===null?1:Math.max(0,now-this.last)/1000;
  this.last=now;
  // Open before the leading edge of a sprinting player reaches the sill.
  this.open=now<this.hold?Math.min(1,this.open+dt*3.9):Math.max(0,this.open-dt*1.75);
  for(const {side,leaf} of this.model.doors)leaf.position.x=side*1.21*this.open;
  for(const gate of this.model.gates){
   gate.open=gate.locked?Math.max(0,gate.open-dt*2.35):Math.min(1,gate.open+dt*2.35);
   const ease=gate.open*gate.open*(3-2*gate.open);
   gate.leaf.position.x=gate.side*this.station.gateTravel*ease;
  }
 }
 clear(){
  if(!this.root)return;
  restoreCuts(this.root);stopSections(this.root,this.structureKey);
  const resources=new Set();
  this.root.traverse(o=>{
   if(!o.isMesh)return;
   if(o.isInstancedMesh)o.dispose();
   resources.add(o.geometry);resources.add(o.material);
   if(o.material.map)resources.add(o.material.map);
  });
  for(const item of resources)item.dispose();
  this.root.removeFromParent();this.station=this.model=this.root=null;
 }
}
