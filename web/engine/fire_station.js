import * as THREE from 'three';
import {stationFurnishings} from './station_furnishings.js';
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
const FOAM=0xe6e5de,WHITE=0xf7f6ec,SAFETY=0xffd340;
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
 // The blank area next to the bay numbers fits a fixed assignment board.
 const rows=[
  ['TOR 01','Löschfahrzeug','LÖSCHEN  /  RETTEN'],
  ['TOR 02','Löschfahrzeug','WASSERVERSORGUNG'],
  ['HALLE','Geräteregal','ATEMSCHUTZ  /  TECHNIK'],
  ['UMKLEIDE','Spinde 01 – 10','EINSATZKLEIDUNG']
 ];
 const boardX=204,boardY=384,boardW=814,boardH=248;
 ctx.fillStyle='#182a37';ctx.fillRect(boardX,boardY,boardW,boardH);
 ctx.textAlign='left';ctx.font='bold 22px Arial, sans-serif';
 for(const [i,row] of [['BEREICH','AUSSTATTUNG','ZUORDNUNG'],...rows].entries()){
  const top=boardY+6+i*47;
  ctx.fillStyle=i===0?'#344d5c':i%2?'#203746':'#1c303f';
  ctx.fillRect(boardX+6,top,boardW-12,44);
  for(const [j,label] of row.entries()){
   ctx.fillStyle=i===0?'#c9e6ef':j===0?'#ffcd5c':'#f3f5ef';
   ctx.fillText(label,boardX+[23,224,486][j],top+22,[192,246,311][j]);
  }
 }
 for(let i=0;i<10;i++){
  const u=700+i%5*61,v=138+Math.floor(i/5)*53;
  ctx.fillStyle='#dde5e2';ctx.fillRect(u,v,56,47);
  ctx.fillStyle='#142130';ctx.font='bold 34px Arial, sans-serif';
  ctx.fillText(String(i+1).padStart(2,'0'),u+8,v+24,40);
 }
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 const panels=placements.map(([i,x,y,z,w,h,angle=0])=>{
  const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv;
  const id=i-9;
  const [u,v,a,b]=i===8?[boardX,boardY,boardW,boardH]:i>8?[700+id%5*61,138+Math.floor(id/5)*53,56,47]:[0,128*i,widths[i],128];
  for(let n=0;n<uv.count;n++)uv.setXY(n,(u+3+(a-6)*uv.getX(n))/1024,1-(v+3+(b-6)*(1-uv.getY(n)))/1024);
  return g.rotateY(angle).translate(x,y,z);
 });
 const joined=mergeGeometries(panels);
 for(const g of panels)g.dispose();
 return new THREE.Mesh(joined,new THREE.MeshBasicMaterial({map,toneMapped:false}));
}

// One template per repeated kit. Bake edge highlights and contact shading into
// its vertices once, then normalise to the unit bounds used by splitInstances.
function equipment(make,yaw=0){
 const parts=[];
 function add(g,color,steel=false){
  const {normal:n,position:p}=g.attributes,rgb=[],c=new THREE.Color();
  for(let i=0;i<p.count;i++){
   const x=n.getX(i),y=n.getY(i),z=n.getZ(i);
   const sheen=steel ? .58*Math.max(0,x*.58+y*.42+z*.70)**10 : 0;
   const shade=.68+.37*y+.19*z-.13*x+sheen;
   c.setHex(typeof color==='function'?color(p.getY(i)):color).multiplyScalar(shade);
   rgb.push(c.r,c.g,c.b);
  }
  g.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  parts.push(g);
 }
 const box=(x,y,z,w,h,d,c,tilt=0)=>add(new THREE.BoxGeometry(w,h,d).rotateZ(tilt).translate(x,y,z),c);
 const lathe=(rows,n=12)=>new THREE.LatheGeometry(rows.map(([r,y])=>new THREE.Vector2(r,y)),n);
 make(add,box,lathe);
 const geometry=mergeGeometries(parts).rotateY(yaw);
 geometry.computeBoundingBox();
 const bounds=geometry.boundingBox,size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
 geometry.translate(-center.x,-center.y,-center.z).scale(1/size.x,1/size.y,1/size.z);
 return {geometry,place:(list,x,y,z)=>list.push([x+center.x,y+center.y-size.y/2,z+center.z,...size.toArray(),WHITE])};
}

function turnoutGear(add,box,lathe){
 // Local origin is the boot shelf. The jacket hangs between the two shelves.
 const shell=0x293848,tape=0xe7ef63,silver=0xdde4db,sole=0x13181c;
 const fabric=y=>{
  const dy=Math.min(Math.abs(y-.68),Math.abs(y-1.296));
  return dy<.017?silver:dy<.045?tape:shell;
 };
 box(0,1.622,-.011,.023,.153,.032,STEEL);
 const jacket=lathe([[.004,.51],[.207,.51],[.219,.54],[.218,.633],[.218,.638],[.218,.676],[.218,.68],[.218,.684],
  [.218,.722],[.218,.728],[.189,.967],[.207,1.15],[.19,1.248],[.19,1.256],[.19,1.294],[.19,1.298],
  [.19,1.337],[.19,1.343],[.164,1.417],[.095,1.481],[.087,1.554],[.061,1.554],[.05,1.435]],10);
 add(jacket.scale(1,1,.6),fabric);
 box(0,.995,.124,.027,.91,.016,0x1b2531);
 box(0,1.363,.135,.014,.078,.008,STEEL);
 for(const side of [-1,1]){
  const sleeve=lathe([[.015,-.367],[.066,-.365],[.068,-.301],[.069,-.277],[.07,-.24],[.07,-.216],
   [.075,-.021],[.079,.268],[.073,.347],[.026,.389]],8);
  add(sleeve.rotateZ(side*.116).translate(side*.219,1.061,-.008),y=>y>.776&&y<.833?tape:shell);
  box(side*.106,.849,.107,.116,.176,.027,0x202c38);
  box(side*.106,.925,.124,.126,.041,.016,0x415061);
  box(side*.096,1.191,.11,.102,.056,.021,0x181f27);
  box(side*.096,1.199,.122,.083,.013,.004,0xabb7bd);
  // Rubber boots with a broad foot, raised ankle and pull tabs.
  const x=side*.128;
  add(lathe([[.081,0],[.087,.018],[.081,.059],[.068,.104],[.054,.129],[.003,.131]],10)
   .scale(1,1,1.86).translate(x,0,.058),y=>y<.026?sole:0x31373b);
  add(lathe([[.062,.07],[.073,.172],[.074,.178],[.076,.204],[.076,.208],[.084,.367],[.089,.38],[.075,.38],[.069,.26]],8)
   .translate(x,0,-.013),y=>y>=.176&&y<=.205?SAFETY:0x242b2c);
  box(x+side*.073,.392,-.013,.018,.062,.047,SAFETY);
 }
 // Helmet with a low brim and a wraparound visor on two pivots.
 add(lathe([[.07,.009],[.179,.012],[.183,.029],[.162,.039],[.16,.128],[.141,.186],
  [.101,.227],[.047,.25],[.002,.252]],14).scale(1,1,1.14).translate(0,1.728,0),0xffe969,true);
 add(new THREE.SphereGeometry(.176,10,3,.34,2.46,.86,.61).scale(1,1,1.22).translate(0,1.77,.012),0x445661,true);
 for(const side of [-1,1]){
  add(new THREE.CylinderGeometry(.036,.036,.028,8).rotateZ(HALF_PI).translate(side*.169,1.816,.073),BEAM,true);
 }
}

function hoseReel(add,box,lathe){
 // Axle at the origin. Turned hose edges have a raised outer fold and
 // recessed seam, so the layers remain visible in profile.
 const layer=(path,c,metal=false)=>add(lathe(path,20).rotateX(HALF_PI),c,metal);
 layer([[.01,-.19],[.454,-.19],[.454,-.155],[.421,-.145],[.419,-.13],[.062,-.13]],STEEL,true);
 const folds=[];
 for(let i=0;i<6;i++){
  const r=.409-i*.053;
  folds.push([r,i===0?-.134:.079],[r-.006,.105],[r-.044,.104]);
 }
 layer(folds,0xde713a);
 layer([[.107,.018],[.11,.106],[.105,.136],[.084,.145],[.053,.145],[.053,.068]],0xadbabe,true);
 add(new THREE.CircleGeometry(.058,16).translate(0,0,.068),COAL);
 box(.326,-.19,.128,.077,.095,.044,BEAM);
 add(lathe([[.026,-.368],[.047,-.36],[.036,-.311],[.031,-.162],[.038,-.131],[.036,-.068],[.013,-.067]],10)
  .translate(.326,0,.171),y=>y<-.34||y>-.143?0xb3bfc6:COAL,true);
 box(.377,-.229,.171,.025,.146,.034,RED,.17);
}

function equipmentRack(add,box,lathe){
 // Extinguisher and hard-shell case aligned with the two shelf tops.
 add(lathe([[.155,0],[.162,.019],[.162,.061],[.154,.066],[.154,.556],[.146,.619],
  [.12,.66],[.061,.696],[.04,.699],[.04,.758]],12),y=>y<.063||y>.698?BEAM:0xe32926,true);
 box(.06,.778,0,.245,.023,.049,COAL);
 box(.057,.812,0,.2,.018,.04,RED,.136);
 add(new THREE.CylinderGeometry(.041,.041,.055,12).rotateX(HALF_PI).translate(0,.742,.047),STEEL,true);
 add(new THREE.CircleGeometry(.032,12).translate(0,.742,.076),FOAM);
 box(0,.742,.078,.004,.046,.006,RED,.45);
 box(0,.417,.146,.139,.23,.023,FOAM);
 box(0,.489,.16,.123,.036,.007,RED);
 for(let i=0;i<5;i++)box(0,.437-i*.019,.16,.106-i*.006,.008,.008,BEAM);
 const hose=new THREE.CatmullRomCurve3([[-.011,.75,0],[-.131,.736,0],[-.204,.625,.014],[-.21,.338,.026]].map(p=>new THREE.Vector3(...p)));
 add(new THREE.TubeGeometry(hose,8,.014,6,false),COAL);
 add(new THREE.CylinderGeometry(.021,.043,.19,8).translate(-.21,.262,.026),BEAM);
 box(0,1.25,0,.516,.5,.617,0xebad30);
 box(0,1.366,0,.532,.035,.633,BEAM);
 for(const side of [-1,1]){
  box(side*.217,1.25,.305,.039,.48,.034,0xf6be3d);
  box(side*.142,1.361,.331,.064,.136,.035,COAL);
  box(side*.142,1.357,.35,.042,.076,.009,STEEL);
  box(side*.077,1.204,.327,.023,.071,.044,BEAM);
 }
 box(0,1.18,.353,.176,.027,.029,COAL);
}

// The hall and dispatch share one floor map. Paint fixed joints, apron
// tracks, ceiling pools and the equipment's contact shadows at construction.
function stationFloor(parts,interior){
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=512;
 const ctx=canvas.getContext('2d'),width=19.1,depth=10.59;
 const u=x=>512+x*1024/width,v=z=>256+z*512/depth;
 function rect(x,y,w,h,tint){
  ctx.fillStyle=tint;ctx.fillRect(x,y,w,h);
 }
 rect(0,0,1024,512,'#7c8586');
 const divider=u(2.30);
 for(const [x,end,cols,rows,base] of [[0,divider,6,6,143],[divider,1024,13,19,182]]){
  const w=(end-x)/cols,h=512/rows;
  for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){
   const k=base+Math.round(4*Math.sin(i*42+j*17));
   rect(x+i*w,j*h,w-.59,h-.51,'rgb('+k+','+(k+6)+','+(k+7)+')');
  }
 }
 for(const lane of [-6,0])for(const side of [-1,1]){
  const cx=u(lane+side*.97);
  for(let i=-6;i<=6;i++){
   const top=180+52*Math.cos(23*i);
   rect(cx+i,top,1,512-top,'#17202a0c');
  }
 }
 if(ctx.createRadialGradient){
  for(const z of [-3.6,-.62,2.85])for(const x of [-7,-3,1,6]){
   const cx=u(x),cy=v(z),light=ctx.createRadialGradient(cx,cy,0,cx,cy,149);
   light.addColorStop(0,'#fffae856');light.addColorStop(1,'#fffae800');
   rect(cx-149,cy-149,298,298,light);
  }
 }
 for(const [role,x,y,z,w,,d] of parts){
  if(y>.09||role==='apron')continue;
  const left=u(x-w/2),top=v(z-d/2);
  for(let i=1;i<=16;i++){
   const r=.094*i*i;
   rect(left-r,top-r,u(x+w/2)-left+2*r,v(z+d/2)-top+2*r,'#0f1b280a');
  }
 }
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 const material=new THREE.MeshBasicMaterial({map});material.color=interior.color;
 const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,depth,20,10).rotateX(-HALF_PI),material);
 mesh.position.y=.077;return mesh;
}

// The garage's sectional doors are stored overhead, leaving both marked
// vehicle lanes accessible. Interior light is baked, with no new point lights.
function build(root,site){
 const shell=[],inside=[],panes=[],lights=[],drums=[],uniforms=[],shelves=[],placards=[],doors=[];
 const add=list=>(...args)=>list.push(args);
 const wall=add(shell),room=add(inside),glass=add(panes),light=add(lights),label=add(placards);
 const clothing=equipment(turnoutGear),spool=equipment(hoseReel),cases=equipment(equipmentRack,HALF_PI);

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
    // Match the inside of the outer walls to the lit partition after dark.
    if(role==='rear'){
     wall(x,y,z-d/2-.043,w,1.15,.09,BEAM);
     room(x,y,z+d/2+.001,w,h,.006,0xc5c9c7);
     room(x,y,z+d/2+.008,w,.193,.018,BEAM);
     room(x,1.21,z+d/2+.009,w,.111,.018,RED);
    }else{
     const side=Math.sign(x),face=x-side*w/2;
     room(face-side*.001,y,z,.006,h,d,0xc5c9c7);
     room(face-side*.008,y,z,.022,.193,d,BEAM);
     room(face-side*.009,1.21,z,.019,.111,d,RED);
     room(face-side*.008,1.333,z,.019,.029,d,STEEL);
    }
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
    else{
     room(x,y,z,w+.012,.27,d,BEAM);
     room(x,1.21,z,w+.012,.111,d,RED);
     room(x,1.333,z,w+.012,.029,d,STEEL);
    }
    break;
   case 'dispatch':
    label(1,x,.61,z+d/2+.05,2.49,.47);
    break;
   case 'board':
    block(BEAM);
    room(x,y+.045,z+d/2+.006,w-.10,h-.09,.019,STEEL);
    label(7,x,y+h+.35,z+.13,3.07,.59);
    label(8,x,y+h/2+.121,z+d/2+.018,w-.157,h-.4);
    room(x,y+.068,z+d/2+.019,w-.157,.21,.012,BEAM);
    for(let i=0;i<3;i++)light(x+.065*i,y+.152,z+d/2+.03,.031,.032,.012,i===2?0x61dfb3:0x527483);
    break;
   case 'lockers':{
    // Real open bays. All equipment stays behind the collision face.
    const spacing=(w-.023)/10,front=z+d/2;
    room(x,y,z,w,.083,d,BEAM);
    room(x,y+.08,z-d/2+.025,w,h-.08,.05,COAL);
    room(x,y+h-.035,z,w,.035,d,RED);
    for(let i=0;i<=10;i++)room(x-w/2+.0115+i*spacing,.14,z,.023,h-.08,d,0x961522);
    for(let i=0;i<10;i++){
     const u=x+(i-4.5)*spacing;
     if(i%3===0){
      room(u,.15,front-.029,spacing-.034,h-.14,.052,RED);
      for(let j=0;j<4;j++)room(u,1.874+j*.06,front,.29,.02,.014,COAL);
      room(u+.227,1.028,front-.002,.079,.215,.012,BEAM);
      room(u+.227,1.062,front+.011,.04,.15,.024,STEEL);
     }else{
      room(u,1.834,z,spacing-.023,.042,d,STEEL);
      clothing.place(uniforms,u,.143,z+.099);
     }
     room(u,1.696,front-.032,.136,.14,.056,RED);
     label(9+i,u,1.765,front,.096,.081);
    }
    break;
   }
   case 'reels':
    room(x,y,z-.19,w,h,.28,BEAM);
    for(const level of [.14,1.14,2.184])room(x,level,z-.034,w,.033,.048,STEEL);
    for(const offset of [-.5,.5])for(const level of [.638,1.681]){
     spool.place(drums,x+offset,level,z+.125);
    }
    break;
   case 'rack':
    for(const side of [-1,1])for(const end of [-1,1]){
     room(x+side*(w/2-.034),y,z+end*(d/2-.03),.068,h,.06,STEEL);
    }
    for(let i=0;i<3;i++)room(x,.11+i,z,w-.003,.071,d-.004,STEEL);
    for(let i=-3;i<=3;i++)cases.place(shelves,x,.181,z+i*.61);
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

 // Threshold mat and inset luminaires.
 room(6,.077,4.36,2.31,.014,1.83,BEAM);
 for(let i=-9;i<=9;i++)room(6,.091,4.36+i*.092,2.25,.003,.022,0x495861);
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
 for(let i=-11;i<=11;i++)room(9.542,1.38,2.35+i*.157,.032,1.36,.1,i%3?0xb88b60:0xce9967);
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
 const reels=batch(root,drums,spool.geometry,interior);
 const gear=batch(root,uniforms,clothing.geometry,interior);
 const rack=batch(root,shelves,cases.geometry,interior);
 const furnishings=stationFurnishings(site.parts,'fire');
 if(furnishings)root.add(furnishings);
 batch(root,panes,cube,windowFinish);batch(root,lights,cube,lamp);
 for(const {leaf,slats,clear} of doors){
  batch(leaf,slats,faced,interior);batch(leaf,clear,cube,windowFinish);
 }
 const floor=stationFloor(site.parts,interior);
 floor.name='Hallen- und Leitstellenboden';
 root.add(signs(placards),floor);
 return {exterior,apronCount,doors,interior,reels,gear,rack,furnishings,floor};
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
  this.model.furnishings?.material.color.setScalar(.96-.22*darkness);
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
