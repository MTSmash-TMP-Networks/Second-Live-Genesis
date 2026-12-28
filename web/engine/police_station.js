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

const navy=0x143457,blue=0x0957ab,metal=0x354858,white=0xe6edf2,oak=0xba8655;
const titles=['POLIZEI','WACHE  01','EMPFANG','BÜRO  01','BÜRO  02','NOTRUF   110','WARTEBEREICH','LEITSTELLE','ZELLE  01','ZELLE  02'];
// One lit sign atlas for the facade, canopy, room signs and reception.
function signage(planes){
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=128*titles.length;
 const ctx=canvas.getContext('2d');
 for(const [i,title] of titles.entries()){
  ctx.save();ctx.translate(0,i*128);
  ctx.fillStyle=i===0?'#064ea5':'#133459';ctx.fillRect(0,0,1024,128);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#f6fbff';
  ctx.font=i===0?'900 112px Arial, sans-serif':'bold 74px Arial, sans-serif';
  if(i===0){
   // A simple custom compass star for the fictional district.
   ctx.save();ctx.translate(116,64);ctx.beginPath();
   for(let j=0;j<32;j++){
    const a=j*Math.PI/16,r=j%2?34:j%8?48:57;ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);
   }
   ctx.fill();ctx.fillStyle='#0a3577';ctx.beginPath();ctx.arc(0,0,26,0,Math.PI*2);ctx.fill();
   ctx.fillStyle='#ffcb59';ctx.font='bold 30px Arial, sans-serif';ctx.fillText('SL',0,2);ctx.restore();
   [...title].forEach((letter,j)=>ctx.fillText(letter,266+105*j,68));
  }else ctx.fillText(title,512,66,978);
  ctx.restore();
 }
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
 const geometry=mergeGeometries(planes.map(([index,x,y,z,w,h,angle=0])=>{
  const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setY(i,1-(index+.98-.96*uv.getY(i))/titles.length);
  return g.rotateY(angle).translate(x,y,z);
 }));
 return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
}

// The whole static station is instanced by finish. Interior surfaces use
// baked directional shading, keeping the town's shader light count fixed.
function architecture(root,station){
 const shell=[],inside=[],glass=[],lit=[],signs=[],doors=[],gates=[];
 const frame=(list,x,y,z,w,h,d,c)=>list.push([x,y,z,w,h,d,c]);
 const wall=(...args)=>frame(shell,...args),room=(...args)=>frame(inside,...args);
 const strip=(...args)=>frame(lit,...args),pane=(...args)=>frame(glass,...args);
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
  room(x,y,z,.37,.025,.21,metal);room(x,y,z,.06,.22,.05,metal);
  room(x,y+.13,z,.59,.35,.052,0x151f2a);room(x,y+.145,z-.027,.56,.317,.005,0x1b4776);
  room(x,y+.012,z-.29,.46,.025,.15,0x263344);
  for(let i=0;i<4;i++)room(x-.1,y+.22+.045*i,z-.032,.25+i*.03,.011,.003,0x5c99c5);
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
   case 'roof':case 'canopy':
    wall(x,y,z,w,h,d,0xced5db);
    wall(x,y+h-.04,z,w+.07,.08,d+.07,metal);
    if(role==='canopy'){
     strip(0,3.108,6.88,6.8,.014,.08,0xfff8d7);
     for(const side of [-1,1])strip(side*2.85,3.108,5.97,.1,.014,1.58,white);
    }
    break;
   case 'rear':case 'wall':case 'wing':case 'lintel':
    wall(x,y,z,w,h,d,0xe0ded8);break;
   case 'glass':
    pane(x,y,z,w,h,d,0x71afc8);
    for(let i=0;i<=4;i++)mullion(x-w/2+w*i/4,y,z,.084,h,.18);
    for(const level of [.06,.43,2.36,2.75])mullion(x,level,z,w,.06,.18);
    wall(x,.10,z,w,.33,.13,navy);
    room(x,1.17,z+.053,w,.075,.007,0xb7d4e4);
    break;
   case 'counter':
    piece(0x9e7756);
    for(let i=-21;i<=21;i++)room(i*.1,y,z+d/2,.065,h,.034,oak);
    room(x,y+h-.09,z,w+.1,.09,d+.09,white);
    room(x,y,z+d/2+.011,w,.1,.032,metal);
    room(x,.49,z+d/2+.02,2.45,.47,.045,navy);
    signs.push([2,0,.725,z+d/2+.044,2.36,.41]);
    for(const side of [-1,1])monitor(side*1.25,1.11,z);
    break;
   case 'office':
    piece(navy);
    signs.push([0,0,2.07,z+d/2+.004,3.54,.56]);
    for(const side of [-1,1]){
     room(side*4.5,2.46,.12,1.76,1.09,.12,navy);
     signs.push([side<0?3:4,side*4.5,2.63,.19,1.57,.28]);
    }
    break;
   case 'screen':case 'partition':
    room(x,y,z,w,1.07,d,0xc0cfd6);
    pane(x,1.13,z,w,2.42,d,0x7bbdd2);
    for(let i=-1;i<=1;i++)mullion(x+i*(w-.075)/2,1.13,z+i*(d-.075)/2,.12,2.42,.12);
    room(x,1.13,z,w+.01,.055,d+.01,metal);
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
    room(x,.46,z,w,.11,.58,metal);
    for(const s of [-1,1])room(x+1.25*s,y,z,.09,.4,.52,metal);
    for(let i=-2;i<=2;i++){
     room(x+i*.65,.56,z,.61,.09,.59,0x226398);
     room(x+i*.65,.59,z+.26,.61,.38,.09,0x226398);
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
    wall(x,y,z,w,h,d,metal);strip(x,.77,z,w+.005,.05,d+.005,white);break;
   case 'planter':
    wall(x,y,z,w,h,d,metal);
    for(let i=-3;i<=3;i++)wall(x+i*.184,y+h,z,.23,.36+.17*Math.cos(i*2),.62,i%2?0x52754d:0x38603d);
    break;
  }
 }
 // Curtain wall, ventilated cladding, blue lightbox and parapet.
 wall(0,2.825,5.06,18.14,.42,.18,blue);
 wall(0,2.813,5.157,18.14,.035,.02,0xffc247);
 wall(0,3.24,5.075,18.14,.125,.14,navy);
 wall(0,3.285,6.93,7.04,1.15,.36,navy);
 signs.push([0,0,3.86,7.12,6.88,1.07]);
 for(const side of [-1,1]){
  wall(side*9.028,2.825,0,.069,.43,10.11,blue);
  wall(side*9.028,2.81,0,.074,.042,10.11,0xffc247);
  wall(side*9.027,1.53,1.89,.06,.92,4.7,navy);
  signs.push([0,side*9.06,1.99,1.89,4.58,.82,side*Math.PI/2]);
  for(let i=0;i<11;i++)wall(side*(7.68+i*.124),.06,5.024,.075,2.74,.139,metal);
  room(side*.048+side*1.18,0,4.96,.11,2.8,.19,metal);
  // Lit transom above the sliding panels.
  room(side*.6,2.49,4.96,1.2,.31,.16,navy);
  signs.push([side<0?1:5,side*.6,2.65,5.045,1.14,.22]);
  const leaf=new THREE.Group(),slats=[],clear=[];
  for(const s of [-1,1])frame(slats,side*.6+s*.574,.06,5.028,.051,2.42,.065,metal);
  for(const level of [.06,1.09,2.42])frame(slats,side*.6,level,5.028,1.2,.057,.065,level===1.09?white:metal);
  frame(clear,side*.6,.06,5.028,1.2,2.42,.028,0x71afc8);
  doors.push({side,leaf,slats,clear});root.add(leaf);
 }
 room(0,.06,0,17.55,.006,9.72,0xbfc6c9);
 for(let i=-8;i<=8;i++)room(i,.066,0,.012,.002,9.72,0x98a3aa);
 for(let i=-4;i<=4;i++)room(0,.066,i,17.55,.002,.012,0x98a3aa);
 room(0,.069,4.07,2.25,.006,1.43,metal);
 room(0,3.53,0,17.56,.017,9.65,0xd3dce2);
 for(const x of [-6.4,-3.3,0,3.3,6.4])for(const z of [-2.4,2.3]){
  room(x,3.5,z,1.95,.028,.48,metal);strip(x,3.492,z,1.86,.014,.39,0xfffde9);
 }
 for(const side of [-1,1]){
  room(side*8.74,1.39,2.5,.04,.62,2.76,navy);
  signs.push([side<0?6:7,side*8.715,1.7,2.5,2.68,.56,-side*Math.PI/2]);
 }
 const solid=new THREE.MeshStandardMaterial({roughness:.72}),furniture=new THREE.MeshBasicMaterial({vertexColors:true});
 const lens=new THREE.MeshStandardMaterial({roughness:.18,transparent:true,opacity:.27,depthWrite:false});
 const lamp=new THREE.MeshBasicMaterial({toneMapped:false});
 const cube=new THREE.BoxGeometry(),baked=cube.clone(),shades=[];
 for(let i=0;i<baked.attributes.normal.count;i++){
  const n=baked.attributes.normal,shade=.81+.18*n.getY(i)+.08*n.getZ(i);
  shades.push(shade,shade,shade);
 }
 baked.setAttribute('color',new THREE.Float32BufferAttribute(shades,3));
 const transform=new THREE.Object3D(),color=new THREE.Color();
 function batch(parent,list,material){
  const mesh=new THREE.InstancedMesh(material===furniture?baked:cube,material,list.length);
  for(const [i,[x,y,z,w,h,d,c]] of list.entries()){
   transform.position.set(x,y+h/2,z);transform.scale.set(w,h,d);transform.updateMatrix();
   mesh.setMatrixAt(i,transform.matrix);mesh.setColorAt(i,color.setHex(c));
  }
  mesh.castShadow=mesh.receiveShadow=material===solid;
  parent.add(mesh);return mesh;
 }
 const exterior=batch(root,shell,solid);batch(root,inside,furniture);batch(root,glass,lens);
 const lights=batch(root,lit,lamp);
 for(const {leaf,slats,clear} of doors){batch(leaf,slats,furniture);batch(leaf,clear,lens);}
 for(const {leaf,slats} of gates)batch(leaf,slats,furniture);
 root.add(signage(signs));
 return {exterior,apronCount,doors,furniture,gates,lights};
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
