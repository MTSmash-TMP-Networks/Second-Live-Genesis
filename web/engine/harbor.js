import * as THREE from 'three';
import {snowSurface} from './street_finish.js';
import {fracturedSolids,towerSolids} from './harbor_fracture.js';
import {recordPart,harborDamage} from './harbor_damage.js';
import layout from './harbor_layout.json' with { type: 'json' };
import profiles from './round_objects.json' with { type: 'json' };
import {detailRanges,harborDetails} from './harbor_details.js';
import {facadeOccluders} from './world_occlusion.js';
import {bakedTrimSheet,trimCube} from './baked_trim.js';

const lobbyHeight=3.9;
const floorCount=h=>Math.round((h-lobbyHeight)/3.18);
const hotel=layout.buildings.find(b=>b.role==='hotel');
// The front door faces the cross street. The central second-floor
// window on the opposite side overlooks the waterfront district.
export const HARBOR_HOTEL=Object.freeze({
 damageId:'harbor:'+layout.buildings.indexOf(hotel),
 x:hotel.x,doorZ:hotel.z-hotel.d/2,doorWidth:2.30,
 window:Object.freeze({x:hotel.x,z:hotel.z+hotel.d/2,
  y:lobbyHeight+1.5*(hotel.h-lobbyHeight)/floorCount(hotel.h)})
});

// The nine waterfront blocks use the server's footprints. Width and depth
// include the facade, but clearances for balconies are above pedestrian height.
export function harborSolids(layout,damage={},fractures={}){
 if(!layout)return [];
 const pieces=({parts,x,z},prefix)=>parts.map(([dx,y,dz,w,h,d],j)=>({
  id:j?prefix+':'+j:prefix,kind:'harbor',hp:100,bounds:[[x+dx,y,z+dz],[w,h,d]]}));
 const rows=[
  ...layout.buildings.flatMap((site,i)=>{
   const {x,z,w,d,h,parts,roundBands}=site,key='harbor:'+i;
   if(parts)return pieces({parts,x,z},key);
   return [{id:key,kind:'harbor',hp:100,bounds:roundBands?[[x-3.85,0,z-3.85],[7.7,h,7.7]]:[[x-w/2,0,z-d/2],[w,h,d]],
    ...(roundBands?{roundTower:true,pieces:towerSolids(site)}:{})}];
  }),
  ...(layout.furniture||[]).flatMap((item,i)=>{
   const rows=pieces(item,'harbor-street:'+i),profile=profiles.harbor[item.kind];
   if(profile){
    const bands=profile.map(([a,r,b,s])=>[.019+a,r,.019+b,s,false]);
    const radius=Math.max(...bands.flatMap(b=>[b[1],b[3]]));
    const bottom=Math.min(...bands.map(b=>b[0])),top=Math.max(...bands.map(b=>b[2]));
    for(const row of rows)Object.assign(row,{hitRound:[item.x,item.z,bands],
     hitBounds:[[item.x-radius,bottom,item.z-radius],[radius*2,top-bottom,radius*2]]});
   }
   return rows;
  }),
  ...(layout.trees||[]).map(({x,z},i)=>({id:'harbor-tree:'+i,kind:'harbor',hp:100,bounds:[[x-.18,0,z-.18],[.36,2.4,.36]]})),
  // Only the observation deck projects over the walkable plaza.
  ...layout.buildings.flatMap((site,i)=>site.style==='tower'?
   [{id:'harbor-deck:'+i,kind:'harbor',hp:100,bounds:[[site.x-8.75,41,site.z-8.75],[17.5,14.8,17.5]],
    ...(site.roundBands?{roundTower:true,pieces:towerSolids(site,true)}:{})}]:[])
 ].filter(p=>{
  const [type,i]=p.id.split(':');
  p.hp=damage[(type==='harbor-deck'?'harbor':type)+':'+i]??damage[p.id]??100;
  return p.hp>0;
 });
 return fracturedSolids(rows,fractures);
}

const styles={brick:0,sand:1,blue:2,loft:3,porcelain:4};
const paint=['#a66650','#d4bd94','#51687a','#774b3d','#deddd3'];
const concrete=0xc9c6bd,trim=0x323d46;
function random(seed){
 return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
}
function sheet(size){
 const c=document.createElement('canvas');
 c.width=c.height=size;
 return c.getContext('2d');
}
function texture(context){
 const t=new THREE.CanvasTexture(context.canvas);
 t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=2;
 return t;
}
function rect(c,color,x,y,w,h){c.fillStyle=color;c.fillRect(x,y,w,h);}

// Three independently addressable strips fit the whole marquee into the
// last tile. The projecting blade also uses the five top-row glyphs.
function hotelLetters(c,lamp){
 for(const ctx of [c,lamp]){
  ctx.save();
  rect(ctx,ctx===c?'#102f37':'#020806',0,0,128,128);
  ctx.fillStyle=ctx===c?'#ffedbd':'#ffd78a';
  ctx.textAlign='center';ctx.textBaseline='middle';
  ['HOTEL','HAFEN','BLICK'].forEach((word,row)=>{
   ctx.font=row?'bold 30px serif':'bold 27px sans-serif';
   for(let i=0;i<5;i++){
    const x=row===2?[16,41,61,82,107][i]:16+24*i;
    ctx.fillText(word[i],x,22+row*42,22);
   }
  });
  ctx.restore();
 }
}

// Warm reception glimpsed through reflected sky and the two glass leaves.
function hotelLobby(c,lamp){
 for(const ctx of [c,lamp]){
  const night=ctx===lamp;
  const wall=ctx.createLinearGradient(0,0,0,128);
  wall.addColorStop(0,'#1c2729');wall.addColorStop(.54,'#ae8050');wall.addColorStop(1,'#483225');
  rect(ctx,wall,0,0,128,128);
  for(let i=0;i<128;i+=4)rect(ctx,'#1d0d0966',i,19,1,71);
  rect(ctx,'#523c29',0,88,128,40);
  for(let i=0;i<128;i+=16)rect(ctx,'#32291d',i,88,1,40);
  rect(ctx,'#624127',22,69,84,25);
  rect(ctx,'#ffdea6',21,68,86,2);
  rect(ctx,'#ca9255',24,91,80,2);
  for(const x of [18,32,49,79,96,110]){
   const y=25+(x*7%21);
   rect(ctx,'#1e1a16',x,0,1,y);
   ctx.fillStyle='#ffedba';ctx.beginPath();ctx.arc(x,y,3,0,Math.PI*2);ctx.fill();
   rect(ctx,'#b28250',x-2,y-4,5,2);
  }
  if(night)continue;
  const sky=ctx.createLinearGradient(0,0,0,128);
  sky.addColorStop(0,'#7eafc4bb');sky.addColorStop(.53,'#28485991');sky.addColorStop(1,'#132b385c');
  rect(ctx,sky,0,0,128,128);
  for(const x of [15,74]){
   ctx.fillStyle='#d5efff24';ctx.beginPath();ctx.moveTo(x,0);
   ctx.lineTo(x+18,0);ctx.lineTo(x+38,128);ctx.lineTo(x+20,128);ctx.fill();
  }
 }
 // A constant sample here supplies the warm mast and canopy lights.
 rect(lamp,'#ffe0a2',0,0,7,7);
}

// Shelved displays on the fixed panes and pendant lamps behind the door.
// The same silhouettes mask the emission map after dark.
function shopfront(c,lamp,col,lit){
 const door=col%2;
 for(const ctx of lit?[c,lamp]:[c]){
  for(const x of [36,92]){
   rect(ctx,'#262425',x-1,31,2,27);
   rect(ctx,'#282124',x-6,58,12,4);
   rect(ctx,'#ffdea2',x-4,62,8,2);
  }
  if(door){
   rect(ctx,'#1d262b',7,90,114,2);
   rect(ctx,'#b9bcae',70,78,2,19);
   rect(ctx,'#b9bcae',56,78,2,19);
  }else if(col===0||col===4){
   // Cafe tables, chairs and plant pots in the end bays.
   for(const x of [32,91]){
    rect(ctx,'#392b23',x-17,92,34,4);
    rect(ctx,'#332621',x-2,96,4,22);
    rect(ctx,'#4d6345',x-3,84,6,6);
    rect(ctx,'#975537',x-4,88,8,4);
    for(const dir of [-1,1]){
     rect(ctx,'#281f1b',x+dir*20,87,3,33);
     rect(ctx,'#412f24',x+dir*15-4,102,11,3);
    }
   }
  }else{
   const base=78+col*2;
   for(const shelf of [base,base+16]){
    rect(ctx,'#221f1c',11,shelf,106,3);
    for(let i=0;i<18;i++){
     if((col+i)%7<2)continue;
     const h=7+(i*3+col)%6;
     const shade=['#614738','#93693d','#784543','#304d53','#ada280'][(i+col)%5];
     rect(ctx,shade,13+5.6*i,shelf-h,5,h);
    }
   }
   rect(ctx,'#262626',11,base+19,106,118-base-16);
  }
 }
 rect(c,'#7590a328',7,27,114,95);
}

// Nautical inlays for the pedestrian route, using three spare atlas cells.
function promenadeTile(c,lamp,col){
 const slate='#285261',brass='#c39a5d',stone='#ded3bc';
 if(col===6){
  rect(c,slate,0,0,128,128);
  rect(c,brass,52,0,24,128);
  rect(c,'#112934',14,58,100,12);
  rect(c,stone,26,61,76,6);
  rect(lamp,'#ffd08d',26,61,76,6);
  return;
 }
 rect(c,stone,0,0,128,128);
 for(let i=0;i<128;i+=32){
  rect(c,'#72634850',0,i,128,1);
  rect(c,'#72634850',i,0,1,128);
 }
 c.translate(64,64);
 for(const [radius,color] of [[54,slate],[51,brass],[49,slate],[45,stone]]){
  c.fillStyle=color;c.beginPath();c.arc(0,0,radius,0,Math.PI*2);c.fill();
 }
 if(col===4){
  for(let i=0;i<8;i++){
   for(const sign of [-1,1]){
    c.beginPath();c.moveTo(0,0);c.lineTo(0,i%2?-29:-45);c.lineTo(6*sign,-12);
    c.fillStyle=sign<0?slate:brass;c.fill();
   }
   c.rotate(Math.PI/4);
  }
 }else{
  for(const y of [-12,0,12]){
   c.beginPath();
   for(let x=-32;x<=32;x++)c.lineTo(x,y+4*Math.sin(x*Math.PI/16));
   c.strokeStyle=y===0?brass:slate;c.lineWidth=5;c.stroke();
  }
 }
}

// A pair of shared 1024px atlases. Every upper-storey bay has eight
// variants. The night layer follows individual panes, including unlit rooms.
function facadeAtlas(){
 const c=sheet(1024),lamp=sheet(1024),rng=random(3417);
 rect(lamp,'#000',0,0,1024,1024);
 const labels=['','KAFFEE','','WERFT','','BUCHLADEN','','MARKT'];
 for(let row=0;row<8;row++)for(let col=0;col<8;col++){
  c.setTransform(1,0,0,1,col*128,row*128);
  lamp.setTransform(1,0,0,1,col*128,row*128);
  c.save();c.beginPath();c.rect(0,0,128,128);c.clip();
  if(row===6&&col>=6){
   // The four beds around the tower leave the paths between them clear.
   rect(c,'#71874a',0,0,128,128);
   for(let i=0;i<640;i++){
    const color=i%11===0&&col===7?'#d8c477':i%2?'#38562e7d':'#92ab6f8f';
    rect(c,color,rng()*128,rng()*128,2,3);
   }
  }else if(row===6){
   // Roof surfaces, sawn stone pavers and metal decking.
   rect(c,col<3?'#c3c0b9':col===3?'#aa9681':'#828889',0,0,128,128);
   const step=col===4?8:32;
   for(let j=0;j<128;j+=step){
    rect(c,'#2224',0,j,128,1);
    for(let i=-(j/step%2)*32;i<128;i+=64){
     rect(c,'#34353540',i,j,1,step);
     rect(c,rng()<.5?'#2818040b':'#ffffff09',i+1,j+1,63,step-1);
    }
   }
   for(let i=0;i<500;i++)rect(c,'#44393314',rng()*128,rng()*128,1,1);
  }else if(row===7&&col===7){
   hotelLetters(c,lamp);
  }else if(row===7&&col===3){
   hotelLobby(c,lamp);
  }else if(row===7&&col>=4){
   promenadeTile(c,lamp,col);
  }else if(row===7){
   rect(c,col===1?'#365270':'#ffffff',0,0,128,128);
   if(col===0){
    // Two small goods atlases in the otherwise unused corners of the
    // plain trim tile; leave the central white/black lookup untouched.
    const colors=['#728a6c','#a57141','#b6383d','#446776','#d3c18d'];
    for(const start of [2,80]){
     rect(c,'#37302a',start,2,46,124);
     for(let j=0;j<3;j++){
      const y=8+j*40;
      for(let i=0;i<7;i++){
       const h=start===2?23+(i*7+j*3)%11:17+(i*3+j)%10;
       rect(c,colors[(i+j*2)%colors.length],start+2+i*6,y+33-h,5,h);
      }
      rect(c,'#b8a58d',start,y+34,46,3);
     }
    }
   }
   if(col===1)for(let i=0;i<128;i+=16){
    rect(c,'#8193a6',i,0,1,128);rect(c,'#8294a6',0,i,128,1);
   }
   if(col===2)rect(lamp,'#ff4017',0,0,128,128);
  }else{
   const shop=row===5,glazed=row===2;
   rect(c,paint[row]||'#414346',0,0,128,128);
   if(row===0||row===3){
    for(let j=0;j<128;j+=4){
     rect(c,'#fff2dc38',0,j,128,.7);
     for(let i=-(j/4%2)*6;i<128;i+=12){
      rect(c,'#fff2dc26',i,j,.6,4);
      rect(c,rng()<.6?'#30080018':'#ffe6c011',i+1,j+1,11,3);
     }
    }
   }
   const x=[20,22,4,14,13,7][row],y=[21,16,5,21,10,26][row],w=128-2*x,h=[81,84,108,87,94,96][row];
   rect(c,'#14171bc0',x-3,y-3,w+6,h+7);
   const glass=c.createLinearGradient(0,y,0,y+h);
   glass.addColorStop(0,glazed?'#abc7dc':'#718da5');
   glass.addColorStop(.52,glazed?'#51748f':'#3e5a6a');glass.addColorStop(1,'#283139');
   rect(c,glass,x,y,w,h);
   rect(c,'#1422343b',x,y,w,rng()*h*.33);
   // Blinds, reflected roofline and the pale frame around each recess.
   const lit=shop?col%3!==0:col===1||col===4||col===5;
   if(lit)rect(lamp,col===4?'#ffe9c2':col===5?'#eaac60':'#f9d59e',x+2,y+2,w-4,h-4);
   for(let a=0;a<3;a++){
    const dx=Math.round(a*w/3),dy=Math.round(h*(.5+rng()*.42));
    rect(c,'#1223334a',x+dx,y+dy,w/3,h-dy);
    if(lit)rect(lamp,'#15192155',x+dx,y+dy,w/3,h-dy);
   }
   if(!shop&&col%4===0){
    const shutter=col===0?37:16;
    rect(c,'#a4a8a6',x,y,w,shutter);
    for(let l=0;l<shutter;l+=3)rect(c,'#24252752',x,y+l,w,1);
    rect(lamp,'#111',x,y,w,shutter);
   }
   if(!glazed&&!shop&&col%3===2){
    rect(c,'#c7c1ad88',x,y,w*.2,h);rect(c,'#c7c1ad6b',x+w*.82,y,w*.18,h);
   }
   if(shop)shopfront(c,lamp,col,lit);
   const bars=row===3||glazed?3:2;
   for(const ctx of [c,lamp]){
    for(let n=1;n<bars;n++)rect(ctx,'#192127',x+w*n/bars-1.6,y,3.2,h);
    rect(ctx,'#202830',x,y+h*.28,w,3);
   }
   rect(c,'#fcefdc68',x-2,y+h+3,w+4,2);
   rect(c,'#29292935',0,0,128,6);
   if(shop){
    rect(c,['#252d30','#414d4c','#37545b','#924425'][col%4],3,3,122,19);
    if(labels[col])for(const ctx of [c,lamp]){
     ctx.font='bold 11px sans-serif';ctx.textAlign='center';ctx.fillStyle='#ffebc3';
     ctx.fillText(labels[col],64,16);
    }
   }
  }
  c.restore();
 }
 const emissiveMap=texture(lamp);
 emissiveMap.channel=1;
 return {map:texture(c),emissiveMap};
}

// The foliage silhouette is drawn once, then reused on intersecting,
// double-sided planes. Alpha test avoids transparency sorting between trees.
function leafTexture(){
 const c=sheet(256),r=random(774),swatches=['#253b21','#2c4522','#365021','#405b2a','#4c692d','#588035','#729140','#829e4a'];
 for(let i=0;i<130;i++){
  const a=r()*Math.PI*2,f=Math.sqrt(r()),x=128+93*Math.cos(a)*f,y=128+90*Math.sin(a)*f;
  for(let j=0;j<25;j++){
   const k=r()*6.28,d=Math.sqrt(r())*26;
   c.fillStyle=swatches[Math.floor((256-y)/55+r()*3)];
   c.beginPath();c.ellipse(x+d*Math.cos(k),y+d*Math.sin(k),2+r()*4,2+r()*3,k,0,Math.PI*2);c.fill();
  }
 }
 return texture(c);
}

// A block owns one indexed facade/pavement mesh, one box batch for relief
// and one batch for trees. The city never creates per-window scene nodes.
class Block{
 constructor(){
  this.pos=[];this.uv=[];this.uv1=[];this.colors=[];this.indices=[];
  this.trim=[];this.canopy=[];this.parts=[];
 }
 face(a,b,c,d,tile,tint=0xffffff,shade=1,patch=null){
  const n=this.pos.length/3,ink=new THREE.Color(tint).multiplyScalar(shade);
  this.pos.push(...a,...b,...c,...d);
  for(let i=0;i<4;i++)this.colors.push(ink.r,ink.g,ink.b);
  const x=tile%8,y=7-Math.floor(tile/8),l=(x+.02)/8,r=(x+.98)/8,t=(y+.98)/8,f=(y+.02)/8;
  this.indices.push(n,n+1,n+2,n,n+2,n+3);
  if(patch){
   const [u,v,x1,y1]=patch,uv=[u,128-y1,x1,128-y1,x1,128-v,u,128-v];
   for(let i=0;i<8;i+=2){
    const U=(x+uv[i]/128)/8,V=(y+uv[i+1]/128)/8;
    this.uv.push(U,V);this.uv1.push(U,V);
   }
   return;
  }
  if(tile===56||tile===58||tile===59)this.uv.push(.0625,.0625,.0625,.0625,.0625,.0625,.0625,.0625);
  else this.uv.push(l,f,r,f,r,t,l,t);
  // Never sample the illuminated row beside the paving, even under
  // extreme minification at a low camera angle.
  if(tile===59)for(let i=0;i<4;i++)this.uv1.push((x*128+3)/1024,(y*128+125)/1024);
  else if(tile>=48&&tile!==58&&tile!==62)this.uv1.push(.0625,.1875,.0625,.1875,.0625,.1875,.0625,.1875);
  else this.uv1.push(l,f,r,f,r,t,l,t);
 }
 floor(x,y,z,w,d,tile,shade=1){
  const l=x-w/2,r=x+w/2,t=z-d/2,b=z+d/2;
  this.face([l,y,b],[r,y,b],[r,y,t],[l,y,t],tile,0xffffff,shade);
 }
 box(x,y,z,w,h,d,color){this.trim.push([x,y,z,w,h,d,color]);}
 tree(x,z){
  const r=random(71*x+31*z),h=4.8+1.1*r(),spread=3.6+1.6*r();
  this.box(x,h*.45,z,.32,h*.9,.32,0x524336);
  this.box(x,.044,z,1.15,.048,1.15,0x45473c);
  // Offset the crown layers so the snowy treetops also have volume from above.
  for(let j=0;j<7;j++){
   const yaw=j*2.4+x,offset=(j%3)*.10*spread;
   this.canopy.push([x+offset*Math.sin(yaw),h-.15+r()*.4,z+offset*Math.cos(yaw),
    spread*.83,h-1,1,0xffffff,yaw,-.22-r()*.8]);
  }
 }
 promenade(top){
  // Flat strip between the east road shoulder (116.65) and dunes. Low
  // groundcover is decorative; both the path and approaches remain open.
  // Close the exposed step from the .022 m pavers to the .074 m shoulder
  // in the existing trim batch. A slight overlap keeps the soil hidden.
  this.box(116.66,.047,top+22,.04,.054,44,concrete);
  const dz=44/15,r=random(top*113);
  for(let i=0;i<15;i++){
   const z=top+(i+.5)*dz;
   this.floor(119.4,.022,z,3.04,dz,i===7?60:i===2||i===12?61:48+i%3,1.08);
   for(const side of [-1,1]){
    const width=side<0?1.05:.9,x=119.4+side*(1.7+width/2),bed=Math.abs(i-(side>0?4:10))<=1;
    this.floor(119.4+side*1.61,.022,z,.18,dz,62);
    this.floor(x,.022,z,width,dz,bed?55:51);
    if(bed)for(let k=0;k<8;k++){
     const px=x+(r()-.5)*.24,pz=z+dz*((k+.5)/8-.5),h=.22+.20*r();
     for(const yaw of [-.8,.8])this.canopy.push([px,h/2,pz,.72,h,1,0xffe6a8,yaw,-.45]);
    }
   }
  }
 }
 pavement(left,right,top,bottom,buildings,trees){
  const w=right-left,d=bottom-top,nx=Math.round(w/3),nz=Math.round(d/3);
  const dx=w/nx,dz=d/nz,r=random(Math.abs(left*bottom)|0),plaza=buildings.find(b=>b.style==='tower');
  for(let i=0;i<nx;i++)for(let j=0;j<nz;j++){
   const x=left+(i+.5)*dx,z=top+(j+.5)*dz;
   let near=Infinity;
   for(const a of buildings)near=Math.min(near,Math.max(Math.abs(x-a.x)-a.w/2,Math.abs(z-a.z)-a.d/2));
   if(near<-1.65)continue;
   for(const t of trees)near=Math.min(near,Math.hypot(x-t.x,z-t.z)-.65);
   const lawn=plaza&&Math.abs(x-plaza.x)>9&&Math.abs(z-plaza.z)>3&&i>=2&&i<nx-2&&j>=2&&j<nz-2;
   const accent=i===1||j===1||i===nx-2||j===nz-2;
   const tile=lawn?54+Math.floor(r()*2):accent?51:48+Math.floor(r()*3);
   this.floor(x,.015,z,dx,dz,tile,.64+.28*Math.min(1,Math.max(0,near/2)));
  }
  for(const z of [top+.11,bottom-.11])this.box((left+right)/2,.03,z,w,.06,.22,concrete);
  for(const x of [left+.11,right-.11])this.box(x,.03,(top+bottom)/2,.22,.06,d-.44,concrete);
 }
 hotelFront(point,box,w,h,dy,levels){
  const teal=0x143540,brass=0xc39a5d,oak=0x744a33;
  const panel=(u,y,v,width,height,tile,patch=null)=>{
   const a=u-width/2,b=u+width/2,t=y+height/2,f=y-height/2;
   this.face(point(a,f,v),point(b,f,v),point(b,t,v),point(a,t,v),tile,0xffffff,1,patch);
  };
  // The brass jambs terminate at the edges of the 2.30 m entrance.
  box(0,1.94,.035,3,3.88,.07,teal);
  panel(0,1.34,.08,HARBOR_HOTEL.doorWidth,2.62,59,[8,8,124,124]);
  box(0,2.70,.11,2.46,.11,.14,brass);
  box(0,1.34,.10,.045,2.62,.06,brass);
  box(0,.11,.10,2.30,.16,.06,brass);
  box(0,.026,1.05,2.44,.022,2.08,teal);
  for(const s of [-1,1]){
   box(1.11*s,.039,1.05,.034,.006,2.08,brass);
   box(1.19*s,1.34,.11,.08,2.62,.14,brass);
   box(.13*s,1.14,.20,.034,.76,.045,brass);
   for(const y of [.83,1.45])box(.13*s,y,.15,.035,.035,.1,brass);
   box(1.49*s,1.78,.24,.31,1.28,.19,teal);
   box(1.49*s,1.78,.34,.25,1.18,.03,brass);
   panel(1.49*s,1.78,.36,.19,1.10,59);
  }
  // A deep, column-free portico with oak soffit and recessed downlights.
  box(0,3.38,1.18,9.7,.86,2.36,teal);
  for(let i=-16;i<=16;i++)box(i*.29,2.925,1.22,.25,.055,2.24,oak);
  for(const y of [2.98,3.78])box(0,y,1.20,9.78,.045,2.39,brass);
  for(const s of [-1,1]){
   panel(s*4.29,3.38,2.366,.53,.53,60);
   for(const z of [.71,1.94]){
    const a=1.48*s;
    this.face(point(a-.13,2.89,z-.12),point(a+.13,2.89,z-.12),
     point(a+.13,2.89,z+.12),point(a-.13,2.89,z+.12),59);
   }
  }
  panel(-2.78,3.38,2.366,2.06,.65,63,[4,4,124,40]);
  box(-1.46,3.38,2.37,.028,.37,.025,brass);
  panel(.03,3.38,2.366,2.53,.74,63,[4,46,124,82]);
  panel(2.56,3.38,2.366,2.53,.74,63,[4,88,124,124]);
  // The vertical sign reads from either approach along the cross street.
  const end=w/2-.4;
  for(const y of [5.4,10.2])box(end,y,.94,.13,.13,1.88,brass);
  box(end,7.8,1.19,.28,4.67,1.17,teal);
  for(const s of [-1,1]){
   box(end,7.8,1.19+s*.57,.32,4.7,.04,brass);
   for(let i=0;i<5;i++){
    const y=9.50-.85*i;
    const at=(u,v)=>point(end+s*.144,y+v,1.19-s*u);
    this.face(at(-.35,-.4),at(.35,-.4),at(.35,.4),at(-.35,.4),63,0xffffff,1,[4+24*i,4,28+24*i,40]);
   }
  }
  // Dark piers and brass inlays flank the central stack of suites.
  for(const side of [-1,1]){
   box(1.50*side,(h+4)/2,.18,.38,h-4,.28,teal);
   box(1.50*side,(h+4)/2,.33,.06,h-4,.04,brass);
   box((w/2-.17)*side,(h+4)/2,.08,.32,h-4,.22,teal);
  }
  for(let floor=0;floor<levels;floor++){
   const y=lobbyHeight+floor*dy;
   box(0,y+.15,.3,2.79,.22,.59,teal);
   box(0,y+.9,.53,2.78,.045,.05,brass);
   for(let i=-6;i<=6;i++)box(.213*i,y+.57,.53,.033,.65,.033,teal);
  }
  box(0,h-.23,.22,w+.4,.36,.5,teal);
  box(0,h-.09,.25,w+.54,.07,.53,brass);
 }
 shopInterior({x,z,w,d,role,parts}){
  // Use the authoritative ground-floor collision boxes for the actual
  // walls, shelving and checkout. Keep them in the block's existing batch.
  const market=role==='market',wall=market?0xe7e6db:0xe1d6be,wood=market?0x64786b:0x805a40;
  for(let i=1;i<parts.length;i++){
   const [dx,y,dz,a,b,c]=parts[i];
   this.box(x+dx+a/2,y+b/2,z+dz+c/2,a,b,c,i>=8?wood:wall);
  }
  this.floor(x,.025,z-4,w-.48,11.5,market?49:53);
  // Varied books and produce packages, sharing one relief batch. The real
  // walking aisle and cash desk remain open.
  for(const [dx,y,dz,a,b,c] of parts.slice(8,12)){
   const l=x+dx-.012,r=x+dx+a+.012,f=z+dz,t=f+c;
   const patch=market?[80,2,126,126]:[2,2,48,126];
   // A textured shelf on either side costs four triangles, not a box
   // for every item. The original shared material/texture count stays fixed.
   this.face([l,y,f],[l,y,t],[l,y+b,t],[l,y+b,f],56,0xffffff,1,patch);
   this.face([r,y,t],[r,y,f],[r,y+b,f],[r,y+b,t],56,0xffffff,1,patch);
  }
  this.box(x+1.02,1.19,z+.47,.52,.28,.45,0x2d3539);
  // Real open doorway between the textured display windows. Add the
  // business sign above the opening using the same atlas as the city.
  const front=z-d/2-.025,tile=market?47:45;
  for(const [a,b] of [[-w/2,-1.2],[1.2,w/2]])
   this.face([x+b,0,front],[x+a,0,front],[x+a,2.7,front],[x+b,2.7,front],tile);
  this.face([x+3.8,2.86,front-.035],[x-3.8,2.86,front-.035],[x-3.8,3.62,front-.035],[x+3.8,3.62,front-.035],tile,0xffffff,1,[3,3,125,22]);
  for(const dx of [-1.2,1.2])this.box(x+dx,1.38,front,.10,2.76,.10,0x25383d);
  this.box(x,2.74,front,2.5,.10,.10,0x25383d);
 }
 building(site){
  const {x,z,w,d,h,style,role,shop:store}=site;
  if(style==='tower'){this.tower(x,z,h);return;}
  const row=styles[style],r=random(x*733+z*341),glazed=style==='blue';
  const base=lobbyHeight,levels=floorCount(h),dy=(h-base)/levels;
  const edge=glazed?0x557080:style==='loft'?0x494848:concrete;
  for(const [nx,nz] of [[0,1],[1,0],[0,-1],[-1,0]]){
   const length=nz?w:d,bays=Math.round(length/(glazed?3.9:3.27)),step=length/bays;
   const point=(u,y,v=0)=>[x+nx*(w/2+v)+nz*u,y,z+nz*(d/2+v)-nx*u];
   const box=(u,y,v,width,height,depth,color)=>this.box(...point(u,y,v),nz?width:depth,height,nz?depth:width,color);
   const hotel=role==='hotel',front=hotel&&nz===-1;
   const door=1+2*Math.floor(r()*4);
   for(let i=0;i<bays;i++){
    const a=step*i-length/2,b=a+step;
    const center=i===Math.floor(bays/2);
    const shop=hotel?(i%2?0:4):center?door:(door===1||door===7?0:2)+(r()<.5?0:4);
    if(!store&&(!front||!center))this.face(point(a,0),point(b,0),point(b,base),point(a,base),40+shop);
    for(let j=0;j<levels;j++){
     const y=base+j*dy;
     this.face(point(a,y),point(b,y),point(b,y+dy),point(a,y+dy),row*8+Math.floor(r()*8),
      0xffffff,(.7+.3*Math.min(1,j/6))*(.84+.16*r()));
     if((style==='sand'||style==='brick')&&nz&&i%3===1){
      box((a+b)/2,y,.48,step*.96,.17,1.06,concrete);
      box((a+b)/2,y+.54,.92,step*.94,.84,.09,0x52636c);
      box((a+b)/2,y+1,.92,step,.07,.11,trim);
      for(const end of [a+.14,b-.14])box(end,y+.54,.47,.09,.9,.95,trim);
     }
    }
    if(i>0&&(style==='porcelain'||style==='loft'))box(a,h/2,.095,.34,h,.24,edge);
   }
   box(0,base,.22,length+.36,.26,.56,edge);
   box(0,h-.1,.04,length+.16,.2,.26,edge);
   if(glazed||style==='sand')for(let j=1;j<levels;j++)
    box(0,base+j*dy,.08,length+.19,.14,.24,edge);
   // A shadowed canopy above the shop entrance and trim around the roof.
   if(front)this.hotelFront(point,box,w,h,dy,levels);
   if(!hotel)box(bays%2?0:step/2,3.05,.51,step+.4,.12,1.16,trim);
   box(0,h+.19,-.12,length,.38,.22,edge);
  }
  if(store)this.shopInterior(site);
  this.floor(x,h,z,w,d,53);
  // Rooftop service core, ventilation grilles and paired solar arrays.
  this.box(x-w*.23,h+.8,z-d*.17,w*.27,1.6,d*.32,0x8c9495);
  this.box(x-w*.23,h+1.62,z-d*.17,w*.27+.15,.12,d*.32+.15,trim);
  for(let j=0;j<3;j++){
   const u=x+w*.06+j*1.6;
   this.box(u,h+.32,z-d*.17,1.32,.68,2.1,0xb0b4b1);
   this.floor(u,h+.67,z-d*.17,1.2,1.8,52);
  }
  for(const side of [-1,1]){
   const u=x+w*.18*side;
   this.box(u,h+.13,z+d*.24,w*.33,.26,d*.23,trim);
   this.floor(u,h+.27,z+d*.24,w*.33-.12,d*.23-.12,57);
  }
 }
 tower(x,z,height){
  // A tapered concrete mast, double-deck glazed lookout and aviation bands.
  const band=(y1,r1,y2,r2,tint,tile=56,steps=32)=>{
   const p=(j,y,r)=>[x+r*Math.sin(2*Math.PI*j/steps),y,z+r*Math.cos(2*Math.PI*j/steps)];
   for(let j=0;j<steps;j++)this.face(p(j,y1,r1),p(j+1,y1,r1),p(j+1,y2,r2),p(j,y2,r2),
    tile===16?16+j%8:tile,tint);
  };
  band(0,3.45,3.7,3.45,0xffffff,16,14);
  band(.025,7.88,.025,7.34,trim);
  band(.025,7.16,.025,6.99,0xb8894f);
  band(3.7,3.35,3.7,3.85,trim);
  band(3.7,3.85,4,3.85,trim);
  band(4,3.85,4.55,3.1,concrete);
  band(4.55,3.1,41,1.93,0xd4cfc0);
  band(41,1.93,44,7.9,0x8b908c);
  band(44,7.9,44.5,8.2,0xffffff,59);
  band(44.5,8.2,45.2,8.25,trim);
  band(45.2,8.25,48.5,8.75,0xffffff,16);
  band(48.5,8.75,49.2,8.75,concrete);
  band(49.2,8.75,51.8,7.5,0xffffff,16);
  band(51.8,7.5,52.4,7.6,trim);
  band(52.4,7.6,55.8,2.1,concrete);
  band(55.8,2.1,62,1.18,trim);
  for(const y of [56.4,58.4,60.4]){
   band(y,1.3,y,3.24,trim);
   band(y,3.24,y+.28,3.24,concrete);
   band(y+.28,3.24,y+.28,1.3,trim);
  }
  band(62,1.18,62,.74,trim);
  for(let j=0;j<9;j++){
   const y=62+j*(height-62)/9;
   band(y,.74-.065*j,y+(height-62)/9,.675-.065*j,j%2?0xfff6df:0xe54632,56,12);
  }
  band(height-.64,.24,height,.24,0xff532a,58,8);
  band(height,.24,height,0,0xff532a,58,8);
 }
 attach(root,materials,cube,plane){
  const g=new THREE.BufferGeometry();
  g.setIndex(this.indices);
  for(const [name,array,size] of [['position',this.pos,3],['uv',this.uv,2],['uv1',this.uv1,2],['color',this.colors,3]])
   g.setAttribute(name,new THREE.Float32BufferAttribute(array,size));
  g.computeVertexNormals();g.computeBoundingSphere();g.computeBoundingBox();
  const skin=new THREE.Mesh(g,materials.skin);
  skin.castShadow=skin.receiveShadow=true;
  root.add(skin);
  for(const [rows,geometry,mat] of [[this.trim,cube,materials.detail],[this.canopy,plane,materials.leaves]]){
   if(!rows.length)continue;
   const mesh=new THREE.InstancedMesh(geometry,mat,rows.length),o=new THREE.Object3D(),ink=new THREE.Color();
   rows.forEach(([x,y,z,w,h,d,color,yaw=0,tilt=0],i)=>{
    o.position.set(x,y,z);o.scale.set(w,h,d);o.rotation.set(tilt,yaw,0,'YXZ');
    o.updateMatrix();mesh.setMatrixAt(i,o.matrix);mesh.setColorAt(i,ink.setHex(color));
   });
   mesh.castShadow=mesh.receiveShadow=true;
   mesh.computeBoundingSphere();mesh.computeBoundingBox();
   root.add(mesh);
  }
 }
}

export function buildHarbor(layout,snowCover={value:0}){
 const root=new THREE.Group(),blocks=[];
 root.name='Hafenviertel';
 const textures=!!globalThis.document?.createElement;
 const materials={
  skin:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.72,
    emissive:textures?0xffffff:0,emissiveIntensity:0,...(textures?facadeAtlas():{})}),
  detail:new THREE.MeshStandardMaterial({roughness:.79,map:bakedTrimSheet()}),
  leaves:new THREE.MeshStandardMaterial({map:textures?leafTexture():null,color:textures?0xffffff:0x68844b,
    alphaTest:.44,side:THREE.DoubleSide,roughness:.9})
 };
 for(const [name,mat] of Object.entries(materials))snowSurface(mat,snowCover,name==='leaves'?'leaf':'ground');
 const cube=trimCube(),plane=new THREE.PlaneGeometry();
 for(const [left,right] of [[-78,-16],[-16,48],[48,112]])for(const top of [244,288,332]){
  const bottom=top+44,inside=({x,z})=>x>left&&x<right&&z>top&&z<bottom;
  const buildings=layout.buildings.filter(inside),trees=(layout.trees||[]).filter(inside);
  const batch=new Block(),group=new THREE.Group();
  batch.pavement(left+4.65,right-4.65,top+4.65,bottom-4.65,buildings,trees);
  if(right===112)batch.promenade(top);
  const pizza=buildings.find(b=>b.role==='pizzeria');
  for(const a of buildings)if(a!==pizza)recordPart(batch,'harbor:'+layout.buildings.indexOf(a),a,()=>batch.building(a));
  for(const t of trees)if(!t.detailed)recordPart(batch,'harbor-tree:'+layout.trees.indexOf(t),t,()=>batch.tree(t.x,t.z));
  const slots=pizza&&detailRanges(batch,layout,pizza);
  batch.attach(group,materials,cube,plane);
  if(slots&&layout.models?.length)root.userData.details=harborDetails(group,slots,layout.models,snowCover);
  group.name='Kaiblock '+(blocks.length+1);
  root.add(group);
  for(const part of batch.parts)part.group=group;
  blocks.push({group,parts:batch.parts,x:(left+right)/2,z:top+22,radius:right===112?48:38});
 }
 root.userData.occlusionWalls=blocks.flatMap(b=>b.parts.flatMap(facadeOccluders));
 root.userData.occlusionMeshes=blocks.flatMap(b=>b.group.children.filter(m=>m.isMesh));
 const animate=harborDamage(root,blocks,cube,materials.detail);
 root.userData.update=(day=1,player,view)=>{
  animate(player);
  materials.skin.emissiveIntensity=.83*(1-day)**2;
  const range=Math.max(view?.fogFar??0,view?.radius??125);
  for(const {group,x,z,radius} of blocks)group.visible=(player.x-x)**2+(player.z-z)**2<(range+radius)**2;
  root.visible=blocks.some(b=>b.group.visible);
  root.userData.details?.update(day,player);
 };
 root.userData.dispose=()=>{
  root.userData.clearDamage();
  root.userData.details?.dispose();delete root.userData.details;
  root.removeFromParent();
  for(const {group} of blocks){
   group.children[0].geometry.dispose();
   for(const node of group.children)if(node.isInstancedMesh)node.dispose();
  }
  cube.dispose();plane.dispose();
  for(const m of Object.values(materials)){m.map?.dispose();m.emissiveMap?.dispose();m.dispose();}
  root.clear();blocks.length=0;root.userData.occlusionWalls.length=0;root.userData.occlusionMeshes.length=0;
 };
 return root;
}
