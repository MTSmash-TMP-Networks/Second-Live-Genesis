import * as THREE from 'three';
import {tintStructure} from './structure_damage.js';
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import {snowSurface} from './street_finish.js';

const TAU=Math.PI*2;
const PINE=0xc99054, WOOD=0x9f653a, CUT=0xe6b477, BARK=0x60412b;
const STEEL=0x65727a, ZINC=0xc2cbca, INK=0x253339, MILK=0xfff8de, AMBER=0xfda626;
const BRICK=0xb45939, EARTH=0x593725, LEAF=0x538035;
const stages=['clear','road','foundation','frame','roof','garden','done'];

// Stamp a few reusable solids into one indexed, vertex-coloured mesh per lot.
// These templates are CPU-only. No individual boards, leaves or flowers enter
// the scene graph and no canvas or texture needs to be loaded during play.
const box=new THREE.BoxGeometry();
// Each bud, stone and tomato needs 12 shared vertices instead of 60 corners.
const round=mergeVertices(new THREE.IcosahedronGeometry(1,0).deleteAttribute('uv').deleteAttribute('normal'));
round.computeVertexNormals();
const tube=new THREE.CylinderGeometry(1,1,1,8);
const pot=new THREE.CylinderGeometry(1,.74,1,10);
const cone=new THREE.CylinderGeometry(.24,1,1,8);
const up=new THREE.Vector3(0,1,0);

function builder(seed){
 const positions=[],colors=[],normals=[],indices=[];
 const p=new THREE.Vector3(),scale=new THREE.Vector3(),direction=new THREE.Vector3();
 const q=new THREE.Quaternion(),angles=new THREE.Euler(),tint=new THREE.Color();
 const matrix=new THREE.Matrix4(),normal=new THREE.Matrix3();
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 function stamp(shape,x,y,z,w,h,d,color,rotation){
  matrix.compose(p.set(x,y,z),rotation,scale.set(w,h,d));
  normal.getNormalMatrix(matrix);
  const {position,normal:n}=shape.attributes,offset=positions.length/3;
  tint.set(color);
  for(let i=0;i<position.count;i++){
   p.fromBufferAttribute(position,i).applyMatrix4(matrix);
   positions.push(p.x,p.y,p.z);
   // Subtle ground occlusion and darker undersides even without shadow maps.
   const ao=(.78+.22*Math.min(1,Math.max(0,p.y*2)))*(.94+.06*position.getY(i));
   colors.push(tint.r*ao,tint.g*ao,tint.b*ao);
   p.fromBufferAttribute(n,i).applyNormalMatrix(normal);
   normals.push(p.x,p.y,p.z);
  }
  const source=shape.index.array;
  for(let i=0;i<source.length;i++)indices.push(offset+source[i]);
 }
 function solid(shape,x,y,z,w,h,d,color,rx=0,ry=0,rz=0){
  stamp(shape,x,y,z,w,h,d,color,q.setFromEuler(angles.set(rx,ry,rz)));
 }
 function beam(a,b,r,color,shape=tube){
  direction.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
  const length=direction.length();
  stamp(shape,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2,r,length,r,
        color,q.setFromUnitVectors(up,direction.normalize()));
 }
 function geometry(){
  const g=new THREE.BufferGeometry();
  for(const [key,data] of [['position',positions],['normal',normals],['color',colors]])
   g.setAttribute(key,new THREE.Float32BufferAttribute(data,3));
  g.setIndex(indices);g.computeBoundingSphere();
  return g;
 }
 return {beam,solid,random,geometry,
  block:(...a)=>solid(box,...a),bud:(...a)=>solid(round,...a)};
}

function roadworks(b,road,front,z0,side){
 if(!road)return;
 const {block,solid,bud,random}=b;
 // Leave the central lane open when a new segment joins the main road.
 // The first spur starts under the country road. Keep gravel and cones
 // outside its carriageway, in line with the crew's approach.
 const inset=road.joinZ==null?0:4.8;
 const d=road.d-inset,z=road.z-z0+(inset?Math.sign(road.z-road.joinZ)*inset/2:0);
 let lo=road.x-road.w/2,hi=road.x+road.w/2;
 if(road.z<9){
  if(road.x<-65)hi=Math.min(-68.7,hi);
  else lo=Math.max(-61.3,lo);
 }
 const w=hi-lo,x=((lo+hi)/2-front)*side;
 if(w<.65||d<.65)return;
 block(x,.012,z,w,.03,d,0x948a7b);
 for(let i=0;i<Math.min(190,w*d*4);i++){
  const r=.04+.08*random();
  bud(x+(random()-.5)*(w-.25),.025,z+(random()-.5)*(d-.25),r,.035,r*.7,
      [0x887665,0x6a6b63,0xb5ab9a][i%3],0,i);
 }
 for(const sx of [-1,1])for(const sz of [-1,1]){
  const cx=x+sx*(w/2-.28),cz=z+sz*(d/2-.28);
  block(cx,.065,cz,.42,.072,.42,INK);
  solid(cone,cx,.403,cz,.175,.61,.175,0xff571e);
  for(const y of [.35,.54]){
   const r=.18-(y-.1)*.216;
   solid(tube,cx,y,cz,r,.073,r,MILK);
  }
 }
}

// The board faces the street. The gable elevation and completed segments can
// be read from either side of the village, without mirrored text.
function projectBoard(b,z,phase){
 const {block,beam}=b;
 for(const dz of [-.65,.65])block(4.01,1.05,z+dz,.088,2.1,.088,WOOD);
 block(4.09,1.46,z,.085,1.25,1.85,INK);
 block(4.14,2,z,.028,.125,1.85,AMBER);
 block(4.14,1.405,z,.028,.42,.84,MILK);
 block(4.16,1.32,z-.19,.025,.26,.17,INK);
 block(4.16,1.43,z+.18,.025,.14,.21,INK);
 for(const sign of [-1,1])
  beam([4.16,1.56,z+sign*.53],[4.16,1.87,z],.085,MILK,box);
 for(let i=0;i<6;i++)block(4.14,1.005,z+(i-2.5)*.27,.024,.1,.23,
  i<=stages.indexOf(phase)?0xffc14b:STEEL);
}

function timber(b,z,wood){
 const {block,beam}=b;
 if(!wood)return;
 for(const x of [2.08,3.2])block(x,.079,z,.16,.15,1.4,WOOD);
 for(let i=0;i<Math.min(10,wood);i++){
  const tier=i<4?0:i<7?1:i<9?2:3;
  const dz=z+(i-[0,4,7,9][tier]-(3-tier)*.5)*.316,y=.31+tier*.27;
  const end=3.63-(i%3)*.07;
  beam([1.66,y,dz],[end,y,dz],.155,BARK);
  beam([end,y,dz],[end+.012,y,dz],.132,CUT);
  beam([end+.012,y,dz],[end+.015,y,dz],.061,PINE);
 }
}

function construction(b,w,h,d,entry,phase,rebuild){
 const {block,beam}=b,floor=.22,eave=h*.63,peak=h-.23,half=d/2;
 const front=.12,back=w-.12;
 block(-w/2,.055,0,w,.115,d,0x827561);
 block(-w/2,.156,0,w-.12,.125,d-.12,0xb1b1aa);
 for(const sign of [-1,1]){
  const z=sign*(half-.13);
  block(-w/2,.28,z,w-.08,.12,.19,STEEL);
  for(let i=0;i<8;i++){
   const x=-front-i*(back-front)/7;
   if(phase==='foundation')beam([x,.32,z],[x,.9,z],.022,0x894627);
   else block(x,(eave+floor)/2,z,.14,eave-floor,.14,PINE);
  }
 }
 if(phase==='foundation'){
  for(const sign of [-1,1]){
   const z=sign*(half-.13);
   beam([-front,.59,z],[-back,.59,z],.018,0x894627);
   for(let i=0;i<9;i++){
    const x=-front-i*(back-front)/8;
    block(x,.31,z-sign*.18,.12,.19,.15,WOOD);
   }
   block(-w/2,.345,z-sign*.085,w-.11,.27,.055,PINE);
  }
  // Cross-stacked masonry blocks and a pallet of formwork.
  for(let i=0;i<5;i++){
   block(-w*.35,.27+i*.105,0,2.8,.093,.88,i%2?PINE:CUT);
   for(let j=0;j<4;j++)block(-w*.68,.33+i*.23,j*.31-half*.65,
    1.05,.21,.291,(i+j)%3?BRICK:0xcc8050);
  }
  return;
 }
 for(const x of [-front,-back]){
  for(const z of [-half+.13,half-.13,entry-1,entry+1])
   block(x,(floor+eave)/2,z,.15,eave-floor,.15,WOOD);
  block(x,eave,0,.2,.17,d,PINE);
  block(x,2.53,0,.15,.13,d-.1,WOOD);
 }
 block(-w/2,peak,0,w,.18,.16,WOOD);
 for(const sign of [-1,1]){
  const z=sign*(half-.13);
  for(const y of [2.53,eave])block(-w/2,y,z,w,.16,.2,WOOD);
  const walls=phase==='roof';
  // Different courses stop short of the end of each wall.
  for(let i=0;i<(walls?10:4);i++){
   const span=w*.84-i*.24;
   block(-w+span/2+.065,.35+i*.255,z,span,.245,.21,i%2?0xa65233:BRICK);
  }
  for(const x of [-w*.97,-w*.31])
   beam([x,.37,z-sign*.1],[x+w*.27,2.49,z-sign*.1],.12,CUT,box);
  for(let i=0;i<=7;i++){
   const x=-front-i*(back-front)/7;
   beam([x,eave,z],[x,peak,0],.145,PINE,box);
  }
  if(walls){
   // Weather membrane and overlapping courses of clay tile on one slope.
   const pitch=Math.atan2(peak-eave,half),run=Math.hypot(half,peak-eave);
   block(-w/2,(peak+eave)/2+.13,sign*half/2,w,.075,run,INK,sign*pitch);
   const count=sign===1?10:6;
   for(let i=0;i<count;i++){
    const t=(i+.5)/10;
    block(-w/2,peak+.22-(peak-eave)*t,z*t,w-.04,.09,run*.108,
     i%3?0xb35638:0xcb7048,sign*pitch);
   }
  }
 }
 // On a rebuild, put the trestle and ladder just inside the front wall.
 // The existing garden, approach and workers occupy the exterior.
 const dx=rebuild?-1.8:0;
 const worker=Math.min(2.5,d*.34);
 const low=entry>0?-worker+.56:-half+.12,high=entry>0?entry-1.1:-worker-.56;
 for(const x of [dx+.18,dx+.87]){
  for(const z of [low,high])beam([x,0,z],[x,3.55,z],.047,ZINC);
  for(const y of [.27,2.38,3.43])beam([x,y,low],[x,y,high],.038,STEEL);
 }
 for(const sign of [-1,1])beam([dx+.87,.28,sign>0?low:high],[dx+.87,2.38,sign>0?high:low],.037,ZINC);
 block(dx+.52,2.43,(low+high)/2,.89,.11,high-low,PINE);
 const ladderZ=entry>0?high-.48:low+.48;
 for(const z of [ladderZ-.24,ladderZ+.24])
  beam([dx+1.66,0,z],[dx+.85,2.85,z],.053,AMBER,box);
 for(let i=1;i<=9;i++){
  const y=i*.278,x=dx+1.66-y*.81/2.85;
  beam([x,y,ladderZ-.235],[x,y,ladderZ+.235],.027,ZINC);
 }
 block(dx+.47,2.625,(low+high)/2,.48,.27,.26,BRICK);
 block(dx+.47,2.752,(low+high)/2,.51,.052,.28,INK);
 block(dx+.47,2.829,(low+high)/2,.21,.067,.041,STEEL);
}

// Public and commercial shells use a concrete frame and a flat roof.
// Cap bays and storeys independently of map size (including player plots).
function commercialShell(b,lot,w,h,d){
 const {block,beam}=b,{id,phase}=lot;
 const edge=.18,mid=-w/2,slab=0xbdb9b2,rebar=0x9b5938;
 const bays=n=>Math.min(7,Math.max(1,Math.round((n-2*edge)/4)));
 const nx=bays(w),nz=bays(d),dx=(w-2*edge)/nx,dz=(d-2*edge)/nz;
 const xs=Array.from({length:nx+1},(_,i)=>-edge-i*dx);
 const zs=Array.from({length:nz+1},(_,i)=>-d/2+edge+i*dz);
 const accent={hospital:0xef6c35,firehouse:0xcd3026,police:0x2863ae,fuel:0xf9b218,
               workshop:0xd98627,cabin:0x608197,construction:AMBER}[id]??0x358574;
 block(mid,.07,0,w,.14,d,0x897c70);
 block(mid,.22,0,w-.08,.16,d-.08,slab);
 if(phase==='foundation'){
  // Plywood formwork, starter bars and a strapped pack of steel sections.
  for(const sign of [-1,1]){
   block(mid,.26,sign*(d/2-.06),w-.04,.25,.08,PINE);
   block(mid+sign*(w/2-.06),.26,0,.08,.25,d-.15,PINE);
  }
  for(const x of xs)for(const z of zs){
   for(const t of [-.08,.08])block(x+t,.58,z+t,.035,.61,.035,rebar);
   block(x,.46,z,.23,.11,.23,STEEL);
  }
  for(const z of zs)block(mid,.394,z,w-.22,.028,.028,rebar);
  for(const x of xs)block(x,.394,0,.028,.028,d-.22,rebar);
  const span=Math.min(w*.55,3.8);
  for(let i=0;i<4;i++)block(mid,.36+i*.13,0,span,.115,Math.min(.8,d*.28),STEEL);
  for(const sign of [-1,1])block(mid+sign*span*.3,.56,0,.068,.53,Math.min(.82,d*.29),AMBER);
  return;
 }
 const roof=phase==='roof',height=roof?h:Math.min(3,h);
 const fuel=id==='fuel',garage=id==='workshop'||id==='firehouse',skeleton=id==='construction';
 const levels=garage||fuel?1:Math.min(6,Math.max(1,Math.round(height/3.5)));
 const pitch=(height-.3)/levels,entry=lot.entryZ-lot.bounds[0][2]-d/2;
 for(const x of xs)for(const z of zs){
  if(fuel&&(x===xs[0]||x===xs[nx]))continue;
  block(x,.3+levels*pitch/2,z,.24,levels*pitch,.24,slab);
  block(x,.58,z,.31,.56,.31,0x868681);
 }
 for(let floor=0;floor<levels;floor++){
  const y=.3+floor*pitch,top=y+pitch;
  for(const x of xs)block(x,top-.24,0,.24,.18,d-.18,STEEL);
  for(const z of zs)block(mid,top-.24,z,w-.18,.18,.24,STEEL);
  if(!roof){
   // The deck is laid a bay at a time on open joists.
   for(const z of zs)block(mid,top-.075,z,w,.15,.13,AMBER);
   for(const x of xs)block(x,top-.075,0,.13,.15,d,AMBER);
   for(let i=0;i<nz;i++){
    const span=(w-.28)*(i%2 ? .39 : .57);
    block(-w+.14+span/2,top-.09,zs[i]+dz/2,span,.13,dz-.11,PINE);
    block(mid,top-.17,zs[i]+dz/2,w-.31,.14,.12,STEEL);
   }
   break;
  }
  const membrane=floor===levels-1&&!skeleton;
  block(mid,top-(membrane ? .12 : .08),0,w,.16,d,membrane?STEEL:slab);
  // Leave the entrance, fire engine bays and the fuel forecourt open.
  // Glazing and doors belong to the completed imported model.
  if(!fuel&&!skeleton){
   for(const z of [zs[0],zs[nz]]){
    block(mid,y+pitch*.16,z,w-.29,pitch*.32,.16,0xd3cfc6);
    block(mid,top-.44,z,w-.29,.26,.16,0x9ca5a5);
    for(let i=0;i<nx;i++)block(xs[i]-dx/2,y+pitch*.5,z,.055,pitch*.65,.14,INK);
   }
   for(const x of [xs[0],xs[nx]])for(let j=0;j<nz;j++){
    const z=zs[j]+dz/2;
    if(floor===0&&x===xs[0]&&(garage||Math.abs(entry-z)<=dz/2))continue;
    block(x,y+pitch*.155,z,.16,pitch*.31,dz-.2,MILK);
    block(x,top-.48,z,.16,.32,dz-.2,STEEL);
    block(x,y+pitch*.5,z,.14,pitch*.64,.055,INK);
   }
  }
  for(const sign of [-1,1]){
   block(mid,top-.18,sign*(d/2-.035),w,.28,.07,accent);
   block(mid+sign*(w/2-.035),top-.18,0,.07,.28,d-.15,accent);
  }
 }
 if(roof&&!skeleton){
  // Membrane between coping strips, with low standing seams.
  for(const x of xs)block(x,height-.023,0,.067,.046,d-.08,ZINC);
  for(const sign of [-1,1])block(mid,height-.025,sign*(d/2-.078),w-.12,.05,.118,ZINC);
 }
 // Braced working platform inside the footprint, with guard rails.
 const len=Math.min(3.2,w-.45),z=d/2-.32;
 for(const sign of [-1,1]){
  const x=mid+sign*len/2;
  for(const v of [z,z-.52])block(x,height/2,v,.055,height,.055,ZINC);
  for(let i=0;i<levels;i++){
   const y=.3+i*pitch;
   beam([x,y,z],[mid-sign*len/2,y+pitch-.26,z],.05,ZINC,box);
  }
 }
 for(let i=1;i<=levels;i++){
  const y=.3+i*pitch;
  block(mid,y-.96,z-.26,len+.12,.09,.63,PINE);
  for(const drop of [.22,.53])block(mid,y-drop,z,len,.048,.048,AMBER);
 }
}

function plot(b,lot,rebuild){
 const {bounds:[[x,,z],[w,h,d]],side,entryZ,phase}=lot;
 const front=side>0?x+w:x,center=z+d/2,entry=entryZ-center;
 if(phase==='done'||phase==='garden'){
  garden(b,d,entry,phase==='done');return;
 }
 const {block}=b;
 if(!rebuild){
  const left=entry>0?-1:1,storage=left*(d/2-1.08);
  projectBoard(b,storage,phase);
  if(phase==='clear'||phase==='road'||phase==='foundation')timber(b,storage,lot.wood);
 }
 if(phase==='road')roadworks(b,lot.roads[lot.roadCount]??lot.driveway,front,center,side);
 if(phase==='clear'||phase==='road'){
  // Two lengths of striped survey tape along the sides of the footprint.
  for(const z of [-d/2+.1,d/2-.1]){
   const length=(w-.2)/18;
   for(let i=0;i<18;i++)
    block(-.1-(i+.5)*length,.72,z,length,.108,.017,i%2?0xc92d21:MILK);
  }
  for(const x of [-w+.1,-.1])for(const z of [-d/2+.1,d/2-.1]){
   block(x,.47,z,.083,.94,.083,WOOD);
   block(x,.92,z,.095,.16,.095,AMBER);
  }
 }else if(rebuild&&lot.kind&&lot.kind!=='house')commercialShell(b,lot,w,h,d);
 else construction(b,w,h,d,entry,phase,rebuild);
}

function planter(b,x,z,w,d){
 const {block}=b;
 block(x,.103,z,w,.197,d,EARTH);
 for(const sign of [-1,1]){
  block(x+sign*(w-.07)/2,.138,z,.07,.27,d,WOOD);
  block(x,.138,z+sign*(d-.07)/2,w-.14,.27,.07,PINE);
  for(const s of [-1,1])
   block(x+s*(w/2-.066),.166,z+sign*(d/2-.066),.14,.33,.14,BARK);
 }
}

function cabbage(b,x,z){
 const {bud,random}=b;
 const t=random()*TAU,r=.145+random()*.04;
 bud(x,.36,z,r,r*.86,r,.5>random()?0xa4be49:0x9ebb64);
 for(let i=0;i<5;i++){
  const angle=t+i*TAU/5;
  bud(x+Math.sin(angle)*r*.78,.313,z+Math.cos(angle)*r*.78,.136,.128,.072,
      i%2?0x60954a:0x73a44e,-.5,angle);
 }
}

function tomatoes(b,x,z){
 const {bud,beam,random}=b;
 beam([x,.21,z],[x+.065,1.56,z],.024,PINE);
 let last=[x,.22,z];
 for(let i=0;i<7;i++){
  const a=i*2.39,y=.35+i*.163,s=Math.sin(a),c=Math.cos(a);
  const ax=x+.05*y+s*.123,az=z+c*.123;
  const joint=[x+.05*y+s*.04,y,z+c*.04];
  beam(last,joint,.013,0x437438);
  last=joint;
  bud(ax,y,az,.121,.065,.185,i%2?LEAF:0x3e6e2d,-.31,a);
  if(i<5)bud(ax,y-.074,az,.086,.084,.085,
            random()<.72?0xeb4528:0xff9a22);
 }
}

function flowers(b,x,z,color){
 const {beam,bud,random}=b;
 const y=.42+random()*.32;
 beam([x,.21,z],[x,y,z],.015,LEAF);
 bud(x-.061,y-.105,z,.114,.05,.077,0x446a26,0,0,-.44);
 bud(x+.061,y-.13,z,.114,.05,.077,LEAF,0,0,.42);
 for(let i=0;i<5;i++){
  const a=TAU*i/5;
  bud(x+Math.sin(a)*.06,y,z+Math.cos(a)*.06,.062,.047,.063,color);
 }
 bud(x,y+.033,z,.054,.04,.054,AMBER);
}

function garden(b,d,entry,done){
 const {block,beam,solid,random}=b;
 const blooms=[0xfaab39,0xd95668,0xffeee0,0xb28ee2];
 // Two-metre clear route, offset for native models with recessed doors.
 for(let i=0;i<8;i++){
  for(const sign of [-1,1])
   block(.31+i*.625,.018,entry+sign*.397,.598,.045,.765,
     random()<.5?0xc0b29e:0xd9ccb5);
 }
 for(const sign of [-1,1]){
  const inner=entry+sign*1.14,outer=sign*(d/2-.15),span=(outer-inner)*sign;
  if(span<1.38)continue;
  const count=span>=3.3?2:1,depth=Math.min(1.38,span/count-.18);
  // A mulched border with small river stones between the raised beds.
  block(2.57,.004,(inner+outer)/2,4.52,.012,span,0x81633d);
  if(count===2)for(let k=0;k<6;k++){
   const x=.62+k*.531,z=(outer+inner)/2+.035*random();
   b.bud(x,.021,z,.282,.043,.19,k%2?0x918370:0xa7947d,0,random()*.44);
  }
  for(let i=0;i<count;i++){
   const z=inner+sign*(i+.5)*span/count;
   planter(b,2.1,z,3.06,depth);
   if(!done)continue;
   if(i===0){
    for(let j=0;j<5;j++)for(const dz of [-depth*.21,depth*.21])cabbage(b,.94+j*.578,z+dz);
   }else{
    for(let j=0;j<5;j++)tomatoes(b,.94+j*.578,z);
    beam([.95,1.45,z],[3.32,1.45,z],.023,PINE);
   }
  }
  // An outer flower border, finished with a pair of taller planters.
  planter(b,4.44,(inner+outer)/2,.59,span);
  if(done){
   for(let j=.24;j<span-.14;j+=.214)
    flowers(b,4.44+(random()-.5)*.24,inner+sign*j,blooms[Math.floor(random()*4)]);
   solid(pot,3.91,.123,inner+sign*.18,.126,.239,.126,BRICK);
   solid(tube,3.91,.244,inner+sign*.18,.14,.064,.14,0xd27553);
   flowers(b,3.91,inner+sign*.18,MILK);
  }
 }
}

function plotMaterial(snow){
 const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.83,metalness:.015});
 snowSurface(material,snow);
 return material;
}

function plotGeometry(lot,rebuild,collapsed){
 const {bounds:[[x,,z],[w,,d]]}=lot,b=builder(Math.round(x*713+z*1897));
 if(collapsed){
  // Keep debris in the old footprint. The road and other lots survive.
  const {block,random}=b;
  block(-w/2,.016,0,w-.06,.04,d-.06,0x64574a);
  for(let i=0;i<64;i++){
   const beam=i%6===0;
   block(-.9-random()*(w-1.8),.07+random()*.085,(random()-.5)*(d-1.8),
    beam?1.87:.24+random()*.55,.11+random()*.1,beam?.18:.25+random()*.31,
    beam?0x523d2f:i%3?0x8a7668:0x8a4734,.22*random(),random()*3,.33*random()-.165);
  }
 }else plot(b,lot,rebuild);
 return b.geometry();
}

function plotMesh(lot,material,rebuild=false){
 const {id,bounds:[[x,y,z],[w,,d]],phase,side}=lot;
 const mesh=new THREE.Mesh(plotGeometry(lot,rebuild,false),material);
 mesh.name=(rebuild?'Rebuild – ':'Village – ')+id+' / '+phase;
 mesh.position.set(side>0?x+w:x,y,z+d/2);
 mesh.scale.x=side;
 mesh.userData.phase=phase;
 mesh.castShadow=mesh.receiveShadow=true;
 mesh.updateMatrix();mesh.matrixAutoUpdate=false;
 return mesh;
}

// A destroyed home can still own its completed TownGrowth garden. Its
// temporary worksite therefore owns its own geometry and material.
export function rebuildPlot(site,snow){
 return plotMesh(site,plotMaterial(snow),true);
}

export class TownGrowthView{
 constructor(scene){
  this.scene=scene;
  this.lots=new Map();
  this.material=null;this.snow={value:0};
 }
 setDamage(damage={}){
  this.damage=damage;
  for(const [id,mesh] of this.lots){
   const {worksite,collapsed=false}=mesh.userData;
   if(!worksite)continue;
   const hp=damage['worksite:'+id]??100;
   if(collapsed!==(hp===0)){
    mesh.geometry.dispose();
    mesh.geometry=plotGeometry(worksite,false,!hp);
    mesh.userData.collapsed=!hp;
    delete mesh.userData.structuralHp;
   }
   tintStructure(mesh,hp||100);
  }
 }
 sync(townGrowth){
  if(!townGrowth)return;
  for(const [id,mesh] of this.lots){
   if(!townGrowth.some(lot=>lot.id===id)){
    mesh.removeFromParent();mesh.geometry.dispose();this.lots.delete(id);
   }
  }
  for(const lot of townGrowth){
   const {id,phase,wood,roadCount}=lot;
   // Lots have immutable positions. Work timers change far more often than
   // construction stages, so skip geometry work for all intermediate ticks.
   const old=this.lots.get(id);
   const logs=phase==='clear'||phase==='road'||phase==='foundation'?Math.min(10,wood||0):0;
   if(old&&old.userData.phase===phase&&old.userData.roadCount===roadCount&&old.userData.logs===logs)continue;
   if(old){old.removeFromParent();old.geometry.dispose();}
   this.material??=plotMaterial(this.snow);
   const mesh=plotMesh(lot,this.material);
   if(['foundation','frame','roof'].includes(phase))mesh.userData.worksite=lot;
   mesh.userData.roadCount=roadCount;mesh.userData.logs=logs;
   this.lots.set(id,mesh);this.scene.add(mesh);
  }
  if(this.damage)this.setDamage(this.damage);
 }
 update(player,now,radius=140,weather){
  if(!player||!this.material)return;
  this.snow.value=weather?.cover||0;
  this.material.roughness=.83-.28*(weather?.wetness||0);
  for(const mesh of this.lots.values()){
   const sphere=mesh.geometry.boundingSphere;
   const x=player.x-mesh.position.x-sphere.center.x*mesh.scale.x;
   const z=player.z-mesh.position.z-sphere.center.z;
   const distance=x*x+z*z;
   mesh.visible=distance<(radius+sphere.radius)**2;
   mesh.castShadow=mesh.visible&&distance<(32+sphere.radius)**2;
  }
 }
 clear(){
  for(const mesh of this.lots.values()){mesh.removeFromParent();mesh.geometry.dispose();}
  this.damage=undefined;this.lots.clear();this.material?.dispose();this.material=null;this.snow.value=0;
 }
}
