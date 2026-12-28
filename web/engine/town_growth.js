import * as THREE from 'three';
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
 const d=road.d,z=road.z-z0;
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
 if(phase==='road')roadworks(b,lot.roads[lot.roadCount],front,center,side);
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
 }else construction(b,w,h,d,entry,phase,rebuild);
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

function plotMesh(lot,material,rebuild=false){
 const {id,bounds:[[x,y,z],[w,,d]],phase,side}=lot;
 const b=builder(Math.round(x*713+z*1897));
 plot(b,lot,rebuild);
 const mesh=new THREE.Mesh(b.geometry(),material);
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
   mesh.userData.roadCount=roadCount;mesh.userData.logs=logs;
   this.lots.set(id,mesh);this.scene.add(mesh);
  }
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
  this.lots.clear();this.material?.dispose();this.material=null;this.snow.value=0;
 }
}
