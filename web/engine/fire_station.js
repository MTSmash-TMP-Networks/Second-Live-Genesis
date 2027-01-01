import * as THREE from 'three';
import {restoreCuts,splitSolids,stopSections} from './structure_fracture.js';
import {syncStationDamage} from './structure_damage.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Same east-facing basis as fire_solids(). Used by clients that don't
// receive the host's precomputed scene collision packet.
export function fireStationSolids(station,fractures={}){
 if(!station)return [];
 const [x,,z]=station.origin,f=-(station.side??-1);
 const rows=station.parts.map(([name,u,y,v,w,h,d],i)=>({
  id:'firehouse:'+name+':'+i,kind:'fire-station',hp:100,
  bounds:[[x+f*v-d/2,y,z-f*u-w/2],[d,h,w]],...(name==='apron'?{vehicleSurface:true}:{})
 }));
 return splitSolids(rows,fractures,()=>'firehouse');
}

const RED=0xb91920,VERMILION=0xea3025,BEAM=0x303b44,COAL=0x192125,STEEL=0x82929a;
const FOAM=0xe6e5de,WHITE=0xf7f6ec,SAFETY=0xffd340,NAVY=0x1d2b37,WOOD=0xc58a57;
const HALF_PI=Math.PI/2;

// One emissive atlas and one draw for all wall-mounted lettering.
function signs(placements){
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=1024;
 const ctx=canvas.getContext('2d');
 const labels=['FEUERWEHR','NOTRUF   112','LEITSTELLE','01','02','WACHE  01','EINSATZBEREICH','ZENTRALE'];
 const widths=[1024,680,720,188,188,680,948,720];
 for(let i=0;i<labels.length;i++){
  const w=widths[i],y=i*128;
  ctx.fillStyle=i===0||i===1||i===3||i===4?'#b71920':'#202b34';
  ctx.fillRect(0,y,w,128);ctx.fillStyle='#fffcf4';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.font='900 '+(i===0?122:i===3||i===4?102:91)+'px Arial, sans-serif';
  ctx.fillText(labels[i],w/2,y+67,w-20);
 }
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 const panels=placements.map(([i,x,y,z,w,h,angle=0])=>{
  const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv;
  for(let n=0;n<uv.count;n++)uv.setXY(n,(3+(widths[i]-6)*uv.getX(n))/1024,1-(i+.98-.96*uv.getY(n))/8);
  return g.rotateY(angle).translate(x,y,z);
 });
 const joined=mergeGeometries(panels);
 for(const g of panels)g.dispose();
 return new THREE.Mesh(joined,new THREE.MeshBasicMaterial({map,toneMapped:false}));
}

// The garage's sectional doors are stored overhead, leaving both marked
// vehicle lanes accessible. Interior light is baked, with no new point lights.
function build(root,site){
 const shell=[],inside=[],panes=[],lights=[],drums=[],helmets=[],placards=[],doors=[];
 const add=list=>(...args)=>list.push(args);
 const wall=add(shell),room=add(inside),glass=add(panes),light=add(lights),label=add(placards);
 const rod=(x,y,z,diameter,length,c,rx=0)=>drums.push([x,y,z,diameter,length,diameter,c,rx]);
 const hoop=(x,y,z,w,h,d,c)=>helmets.push([x,y,z,w,h,d,c]);

 function monitor(x,y,z,side){
  room(x,y,z,.35,.024,.22,BEAM);room(x,y,z,.05,.22,.05,STEEL);
  room(x,y+.13,z,.59,.35,.055,COAL);room(x,y+.15,z+side*.029,.55,.31,.008,0x18445c);
  for(let j=0;j<4;j++)room(x-.06+.046*j,y+.19+j*.059,z+side*.034,.29-.04*j,.023,.004,j===1?SAFETY:0x68cddb);
  room(x,y+.005,z+side*.29,.43,.028,.14,BEAM);
 }

 let apronCount=0;
 for(const [role,x,y,z,w,h,d] of site.parts){
  const block=c=>room(x,y,z,w,h,d,c);
  switch(role){
   case 'apron':
    wall(x,y,z,w,h,d,0x525b60);
    wall(6,h,11.1,3.55,.012,11.2,0xb7bdbe);
    for(let i=0;i<11;i++)wall(6,h+.012,5.64+i,3.55,.003,.018,STEEL);
    for(const lane of [-6,0]){
     for(const side of [-1,1]){
      wall(lane+side*2.15,h,11,.10,.009,10.22,WHITE);
      wall(lane+side*1.72,h,6,.94,.009,.12,WHITE);
      for(let j=0;j<8;j++)wall(lane+side*1.98,h,6.41+j*1.26,.105,.009,.64,SAFETY);
     }
     wall(lane,h,16,4.32,.012,.16,WHITE);
    }
    apronCount=shell.length;
    break;
   case 'roof':
    wall(x,y,z,w,h,d,BEAM);
    wall(x,y+h,z,w+.07,.105,d+.07,STEEL);
    wall(-3.55,4.68,5.81,12.75,.74,.19,RED);
    light(-3.55,4.632,5.89,12.74,.026,.031,0xffc77a);
    label(0,-3.55,5.052,5.914,7,.74);
    for(const side of [-1,1]){
     wall(side*9.88,3.43,0,.18,1.42,11.18,RED);
     label(0,side*9.977,4.14,0,8.52,1.22,side*HALF_PI);
     for(let j=0;j<25;j++)wall(side*9.81,.06,j*.441-5.3,.09,3.36,.044,STEEL);
    }
    break;
   case 'wall':case 'rear':
    wall(x,y,z,w,h,d,0xc0c4c0);
    if(role==='rear')wall(x,y,z-d/2-.043,w,1.15,.09,BEAM);
    break;
   case 'canopy':
    wall(x,y,z,w,h,d,BEAM);wall(x,3.21,6.94,w+.04,.07,.07,RED);
    light(x,y-.025,6.83,w-.15,.025,.048,0xffefcf);
    break;
   case 'lintel':
    wall(x,y,z,w,h,d,RED);
    wall(6.32,3.28,5.545,7.36,2.1,.3,RED);
    for(let j=0;j<27;j++)wall(2.69+j*.274,3.32,5.705,.055,2.01,.07,0x881219);
    wall(6.3,3.62,5.77,5.89,1.19,.15,RED);
    label(1,6.3,4.21,5.85,5.8,1.09);
    room(6,2.53,5.43,2.45,.53,.17,BEAM);
    label(2,6,2.79,5.52,2.40,.43);
    break;
   case 'glass':
    glass(x,y,z,w,h,d,0x7aaac0);
    for(const u of [-1,0,1])room(x+u*(w/2-.04),y,z,.079,h,.16,BEAM);
    for(const level of [.07,.4,2.48,2.79])room(x,level,z,w,.06,.17,BEAM);
    wall(x,.06,z,w,.34,.12,BEAM);room(x,1.14,z+.053,w,.075,.013,WHITE);
    break;
   case 'partition':case 'transom':
    block(FOAM);
    if(role==='transom')label(6,x+w/2+.004,2.97,z,2.28,.34,HALF_PI);
    else room(x,y,z,w+.012,.27,d,BEAM);
    break;
   case 'dispatch':
    block(WOOD);
    room(x,y+h-.09,z,w+.08,.09,d+.08,FOAM);room(x,y,z+d/2,w,.14,.035,COAL);
    room(x,.29,z+d/2+.028,w,.63,.03,RED);label(1,x,.61,z+d/2+.05,2.49,.47);
    for(const offset of [-.56,.3])monitor(x+offset,y+h,z,-1);
    break;
   case 'chair':
    rod(x,.06,z,.09,.43,BEAM);room(x,y,z,w,.06,.08,BEAM);
    room(x,.47,z,w,.13,d,NAVY);room(x,.56,z-.26,w,.65,.1,NAVY);
    break;
   case 'bench':
    for(const side of [-1,1])room(x,y,z+side*1.48,.5,.4,.11,BEAM);
    room(x,.44,z,w,.11,d,STEEL);
    for(let i=-2;i<=2;i++){
     room(x,.55,z+i*.72,.64,.1,.69,RED);room(x+.27,.64,z+i*.72,.1,.32,.69,RED);
    }
    break;
   case 'board':
    block(BEAM);
    room(x,y+.1,z+.105,w-.24,h-.21,.018,0x1c3548);
    label(7,x,y+h+.35,z+.13,3.07,.59);
    for(let i=0;i<6;i++){
     const v=y+.24+i*.27;
     room(x-2.14,v,z+.12,.14,.14,.01,i===5?SAFETY:0x6feed1);
     for(let k=0;k<4;k++)room(x-1.42+k*1.04,v+.03,z+.12,.43+Math.cos(i+k)*.22,.058,.01,0x93c1cf);
    }
    break;
   case 'console':
    block(0x697980);room(x,y+h-.04,z,w+.05,.04,d+.04,WOOD);
    for(let i=-3;i<=3;i++){
     room(x+i*.7,.16,z+.38,.68,.67,.04,FOAM);room(x+i*.7,.72,z+.41,.24,.026,.035,BEAM);
    }
    for(const u of [-1.25,1.25])monitor(x+u,y+h,z,1);
    break;
   case 'lockers':
    block(BEAM);
    for(let i=0;i<10;i++){
     const u=x+(i-4.5)*.705,v=z+.392;
     room(u,.11,v,.69,2.1,.04,RED);
     if(i%3===0){
      for(let j=0;j<4;j++)room(u,1.89+j*.06,v+.024,.29,.02,.014,COAL);
      room(u+.22,1.04,v+.03,.04,.17,.05,STEEL);continue;
     }
     room(u,.24,v+.025,.59,1.56,.04,COAL);
     room(u,.57,v+.09,.49,.93,.12,NAVY);
     for(const level of [.69,1.17])room(u,level,v+.155,.48,.06,.01,SAFETY);
     room(u,1.81,v+.05,.67,.04,.21,STEEL);
     hoop(u,1.84,v+.065,.37,.31,.31,SAFETY);
     rod(u,1.86,v+.075,.43,.032,SAFETY);
     for(const s of [-1,1])room(u+s*.14,.25,v+.08,.2,.29,.15,BEAM);
    }
    break;
   case 'reels':
    block(BEAM);
    for(const offset of [-.5,.5])for(const level of [.25,1.23]){
     const u=x+offset;
     // Layered canvas hoses, metal couplings and the hanging nozzle.
     for(const [i,c] of [STEEL,0xbf5523,0xe68c47,0xcf6c32,0xdd8c51,STEEL,COAL].entries()){
      rod(u,level+.414,z+.4+.012*i,.9-i*.124,.072,c,HALF_PI);
     }
     rod(u+.34,level+.08,z+.51,.073,.45,BEAM);
     rod(u+.34,level+.31,z+.51,.097,.068,STEEL);
    }
    break;
   case 'rack':
    for(const side of [-1,1])room(x,y,z+side*(d/2-.03),w,h,.06,STEEL);
    for(let i=0;i<3;i++)room(x,.11+i,z,w,.071,d,STEEL);
    for(let i=-3;i<=3;i++){
     rod(x,.19,z+i*.61,.35,.79,RED);rod(x,.97,z+i*.61,.16,.12,BEAM);
     room(x,1.2,z+i*.61,.67,.57,.53,SAFETY);room(x,1.64,z+i*.61,.68,.05,.54,BEAM);
    }
    break;
   case 'jamb':case 'pier':
    wall(x,y,z,w,h,d,BEAM);
    for(let i=0;i<5;i++)room(x,.22+i*.37,z+d/2+.008,w,.135,.04,SAFETY);
    light(x,3.54,z+d/2+.016,Math.min(w,.55),.064,.042,WHITE);
    break;
   case 'bay':
    wall(x,y,z,w,h,d,BEAM);
    label(x<0?3:4,x,4.42,5.52,.62,.44);
    light(x,4.133,5.397,4.58,.036,.106,0xffefda);
    for(const side of [-1,1]){
     room(x+side*2.28,.06,5.37,.11,4.12,.15,VERMILION);
     room(x+side*2.28,4.12,3,.12,.13,4.55,STEEL);
     room(x+side*2.15,.079,.13,.09,.009,9.95,SAFETY);
    }
    for(let j=0;j<9;j++)room(x,4.22,5.01-j*.49,4.52,.084,.47,0x88969c);
    break;
  }
 }

 // Floor, ceiling, and high-visibility line around the engine hall.
 room(0,.06,0,19.1,.016,10.59,0x949c9c);
 room(5.96,.076,0,7.29,.008,10.59,0xc1c6c5);
 room(6,.085,4.36,2.31,.014,1.83,BEAM);
 room(0,4.85,0,19.1,.03,10.52,FOAM);
 for(const z of [-3.6,-.62,2.85])for(const x of [-7,-3,1,6]){
  const y=z>0&&x<2?4.07:4.71;
  room(x,y,z,2.26,.12,.39,BEAM);light(x,y-.01,z,2.16,.028,.32,0xfff9e8);
 }
 room(-3.43,2.92,-5.216,11.02,.63,.12,RED);label(0,-3.43,3.23,-5.15,5.18,.59);
 // Secured extension ladder on the wall over the equipment rack.
 for(const h of [2.77,3.25])room(-9.44,h,0,.088,.07,8.35,STEEL);
 for(let j=-12;j<=12;j++)room(-9.44,2.84,.32*j,.081,.41,.057,j%6?FOAM:VERMILION);
 // Reception wall plaques and an illuminated safety strip above the bench.
 room(9.49,1.53,2.35,.105,1.01,3.48,BEAM);
 label(5,9.43,2.04,2.35,3.32,.68,-HALF_PI);
 light(9.421,1.64,2.35,.025,.026,3.32,0xffdda7);
 for(const side of [-1,1]){
  const leaf=new THREE.Group(),slats=[],clear=[];
  for(const s of [-1,1])slats.push([6+side*.6+s*.572,.06,5.52,.055,2.46,.06,BEAM]);
  for(const level of [.06,1.14,2.47])slats.push([6+side*.6,level,5.52,1.2,.06,.07,level===1.14?WHITE:BEAM]);
  clear.push([6+side*.6,.06,5.52,1.2,2.46,.026,0x7aaac0]);
  doors.push({side,leaf,slats,clear});root.add(leaf);
 }

 const shellFinish=new THREE.MeshStandardMaterial({roughness:.71});
 const interior=new THREE.MeshBasicMaterial({vertexColors:true});
 const windowFinish=new THREE.MeshStandardMaterial({roughness:.18,transparent:true,opacity:.31,depthWrite:false});
 const lamp=new THREE.MeshBasicMaterial({toneMapped:false});
 const cube=new THREE.BoxGeometry(),faced=cube.clone();
 const m=new THREE.Object3D(),color=new THREE.Color();
 function bake(g){
  const n=g.attributes.normal,shades=[];
  for(let i=0;i<n.count;i++){
   const shade=.8+.18*n.getY(i)+.08*n.getZ(i)+.045*n.getX(i);
   shades.push(shade,shade,shade);
  }
  g.setAttribute('color',new THREE.Float32BufferAttribute(shades,3));
  return g;
 }
 function batch(parent,list,geometry,material){
  const mesh=new THREE.InstancedMesh(geometry,material,list.length);
  for(const [i,[x,y,z,w,h,d,c,rx=0]] of list.entries()){
   m.rotation.set(rx,0,0);m.position.set(x,y+h/2,z);m.scale.set(w,h,d);m.updateMatrix();
   mesh.setMatrixAt(i,m.matrix);mesh.setColorAt(i,color.setHex(c));
  }
  mesh.castShadow=mesh.receiveShadow=material===shellFinish;
  parent.add(mesh);
  return mesh;
 }
 const exterior=batch(root,shell,cube,shellFinish);
 batch(root,inside,bake(faced),interior);
 const reels=batch(root,drums,bake(new THREE.CylinderGeometry(.5,.5,1,14)),interior);
 const gear=batch(root,helmets,bake(new THREE.SphereGeometry(.5,12,8)),interior);
 batch(root,panes,cube,windowFinish);batch(root,lights,cube,lamp);
 for(const {leaf,slats,clear} of doors){
  batch(leaf,slats,faced,interior);batch(leaf,clear,cube,windowFinish);
 }
 root.add(signs(placards));
 return {exterior,apronCount,doors,interior,reels,gear};
}

function near(p,x,z){
 return p&&Math.abs(p.x-x)<3.15&&Math.abs(p.z-z)<2.05&&p.y<2.8;
}

export class FireStationView{
 constructor(scene){this.scene=scene;}
 setDamage(damage={},fractures={}){this.fracture=fractures.firehouse;this.hp=damage.firehouse??100;syncStationDamage(this);}
 setRuined(ruined){this.ruined=ruined;syncStationDamage(this);}
 set(station){
  if(this.station===station)return;
  this.clear();
  if(!station)return;
  this.station=station;
  const root=this.root=new THREE.Group();
  root.name=root.worldRenderClass='Feuerwache';
  root.position.set(...station.origin);root.rotation.y=station.yaw??HALF_PI;
  this.structureKey='firehouse';
  this.model=build(root,station);
  syncStationDamage(this);
  this.scene.add(root);
  this.open=0;this.hold=0;this.last=null;
 }
 update(now,player,actors,radius,darkness){
  if(!this.root)return;
  const dx=player.x-this.root.position.x,dz=player.z-this.root.position.z;
  const dist2=dx*dx+dz*dz;
  this.root.visible=dist2<(radius+18)**2;
  if(!this.root.visible||this.model.collapsed)return;
  this.model.interior.color.setScalar(.96-.22*darkness);
  this.model.reels.visible=this.model.gear.visible=dist2<55**2;
  const [x,,z]=this.station.entrance;
  let active=near(player,x,z);
  if(!active&&dist2<60**2&&actors)for(const peer of actors.values()){
   if(!peer.target?.dead&&near(peer.g?.position,x,z)){active=true;break;}
  }
  if(active)this.hold=now+1000;
  const dt=this.last===null?1:Math.max(0,now-this.last)/1000;
  this.last=now;
  this.open=now<this.hold?Math.min(1,this.open+dt*4):Math.max(0,this.open-dt*1.7);
  for(const {side,leaf} of this.model.doors)leaf.position.x=side*1.21*this.open;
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
