// Truck-local coordinates in metres, +Z towards the rear. The server owns
// the work site and progress. Only the articulated implement is solved here.
import * as THREE from 'three';
import {vehicleBatch} from './vehicle_batch.js';

const {PI,cos,sin,atan2,hypot}=Math;
const amber=0xffac20,orange=0xe66a0c,dark=0x29323a,iron=0x46525c,
      bright=0xc4cdd1,black=0x151a1e,white=0xf9eedc;
const pivotZ=2.12,pin=1.63,boomLength=2.38,retracted=1.44;
const parkR=boomLength*cos(.411)+retracted*cos(-2.727);
const parkY=pin+boomLength*sin(.411)+retracted*sin(-2.727);
const clamp=t=>Math.max(0,Math.min(1,t));
const ease=t=>clamp(t)**2*(3-2*clamp(t));
const mix=(a,b,t)=>a+(b-a)*t;

// One payload per moving link. Pins, lugs, wear strips and all the painted
// surfaces share the same material; no geometry is generated while working.
function fabrication(material){
 const {part,finish}=vehicleBatch();
 const cube=new THREE.BoxGeometry(),cylinder=new THREE.CylinderGeometry(1,1,1,12),stone=new THREE.DodecahedronGeometry(.133);
 let group=new THREE.Group();
 const box=(c,x,y,z,w,h,d,rx=0)=>part(group,material,cube,c,[x,y,z],[w,h,d],[rx,0,0]);
 const cyl=(c,x,y,z,r,h,axle=false)=>part(group,material,cylinder,c,[x,y,z],[r,h,r],[0,0,axle?PI/2:0]);
 const rock=(c,x,y,z)=>part(group,material,stone,c,[x,y,z],[1,1,1]);
 function plate(c,x,width,points){
  const shape=new THREE.Shape(points.map(([z,y])=>new THREE.Vector2(z,y)));
  const g=new THREE.ExtrudeGeometry(shape,{depth:width,bevelEnabled:false});
  part(group,material,g,c,[x+width/2,0,0],[1,1,1],[0,-PI/2,0]);
 }
 function build(parent,name){
  const link=group;group=new THREE.Group();
  link.name='backhoe-'+name;parent.add(link);return link;
 }
 return {box,cyl,rock,plate,build,finish};
}

export function createRepairBackhoe(root){
 const rig=new THREE.Group(),turret=new THREE.Group(),links=new THREE.Group();
 rig.name='repair-backhoe';root.add(rig);rig.add(links);links.add(turret);turret.position.z=pivotZ;
 const paint=new THREE.MeshStandardMaterial({vertexColors:true,metalness:.22,roughness:.54});
 const {box,cyl,rock,plate,build,finish}=fabrication(paint);
 const jacks=[];
 box(dark,0,1.235,2.27,1.94,.165,.29);
 cyl(black,0,1.245,pivotZ,.375,.19);
 cyl(bright,0,1.346,pivotZ,.35,.026);
 build(links,'base');
 for(const s of [-1,1]){
  box(iron,-s*.439,1.231,0,.91,.118,.218);
  box(amber,0,.968,0,.204,.838,.214);
  for(let i=0;i<3;i++)box(black,0,.738+i*.19,-.003,.207,.086,.222,.29);
  cyl(dark,0,.531,0,.11,.092);
  const sleeve=build(links,'support');
  cyl(bright,0,.337,0,.066,.614);
  cyl(iron,0,.052,0,.093,.057);
  box(dark,0,.025,0,.296,.05,.30);
  const foot=build(sleeve,'foot');
  jacks.push({s,sleeve,foot});
 }
 cyl(iron,0,1.395,0,.346,.081);
 for(const s of [-1,1]){
  plate(orange,s*.236,.056,[[-.267,1.43],[.225,1.43],[.088,1.706],[-.103,1.706]]);
  cyl(dark,s*.26,1.459,.195,.057,.105,true);
 }
 cyl(bright,0,pin,0,.079,.55,true);
 build(turret,'turntable');

 // Twin cheeks leave a slot for the stick to nest inside for transport.
 for(const s of [-1,1]){
  const x=s*.168;
  plate(amber,x,.084,[[-.082,.06],[.02,.134],[.67,.192],[1.32,.17],[2.385,.106],
    [2.474,.034],[2.455,-.089],[1.20,-.111],[.95,-.167],[.79,-.117],[-.043,-.092]]);
  box(dark,s*.211,.03,1.50,.006,.10,1.14);
  box(white,s*.215,.03,1.60,.005,.046,.83);
  for(const z of [.08,.95,boomLength])cyl(iron,x,z===.95?-.087:0,z,.072,.118,true);
  cyl(bright,x,-.087,.95,.038,.24,true);
 }
 box(orange,0,.081,.334,.27,.12,.527);
 cyl(iron,0,.204,.674,.054,.36,true);
 cyl(bright,0,0,boomLength,.052,.47,true);
 const boom=build(turret,'boom');boom.position.y=pin;

 plate(orange,0,.199,[[-.089,-.079],[.099,-.187],[.355,-.114],[1.293,-.115],
   [1.293,.115],[.513,.133],[.388,.221],[.265,.221],[.174,.122],[-.067,.095]]);
 box(iron,0,0,1.236,.222,.269,.171);
 box(amber,0,0,.808,.209,.204,.583);
 cyl(iron,0,-.116,.107,.051,.23,true);
 cyl(bright,0,.173,.341,.036,.235,true);
 const stick=build(turret,'stick');
 box(iron,0,0,-.647,.161,.181,1.29);
 box(bright,0,.094,-.683,.079,.008,1.22);
 cyl(black,0,0,0,.081,.232,true);
 const slide=build(turret,'slide');

 // Open curved bucket with steel cutting edge, five teeth and side plates.
 const lip=[[-.36,-.38],[.04,-.52],[.24,-.44],[.31,-.27],[.25,-.04],[.04,.02]];
 for(let i=1;i<lip.length;i++){
  const [z,y]=lip[i-1],[u,v]=lip[i];
  box(i===1?iron:dark,0,(y+v)/2,(z+u)/2,.554,.044,hypot(v-y,u-z)+.025,-atan2(v-y,u-z));
 }
 for(const s of [-1,1]){
  plate(iron,s*.284,.029,lip);
  plate(dark,s*.127,.046,[[-.057,.05],[-.076,-.084],[.247,-.115],[.241,.106],[.166,.126]]);
 }
 for(let i=-2;i<=2;i++)box(bright,i*.122,-.379,-.383,.064,.043,.157,-.025);
 cyl(bright,0,0,0,.047,.357,true);
 cyl(bright,0,.076,.199,.034,.349,true);
 const bucket=build(turret,'bucket');
 for(let i=0;i<8;i++)rock(i%2?0x645c54:0x81786b,
   (i%3-1)*.15,-.249-.045*(i%2),-.14+.148*Math.floor(i/3));
 const load=build(bucket,'load');
 // A folded silhouette in a single draw for distant vehicles. Never hide
 // the moving arm or leave an invisible bucket over an active road site.
 box(dark,0,1.235,2.27,1.94,.165,.29);
 for(const side of [-1,1])box(amber,side*.916,.933,2.27,.204,.878,.214);
 cyl(iron,0,1.37,pivotZ,.375,.43);
 box(amber,0,2.106,1.03,.423,.271,2.46,.411);
 box(orange,0,2.274,.596,.221,.247,1.501,.415);
 box(iron,0,1.782,1.273,.574,.425,.701,.472);
 const distant=build(rig,'distant');distant.visible=false;
 finish();

 // Every moving ram shares one cylinder draw. The barrel keeps its length
 // while the chromed rod follows the other attachment point at each joint.
 const rams=new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,10),new THREE.MeshStandardMaterial({
  metalness:.39,roughness:.39}),12);
 const stream=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(.045),rams.material,22);
 for(const mesh of [rams,stream]){
  mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);turret.add(mesh);
 }
 const temp=new THREE.Object3D(),color=new THREE.Color();
 for(let i=0;i<rams.count;i++)rams.setColorAt(i,color.setHex([bright,dark,iron][i%3]));
 for(let i=0;i<stream.count;i++)stream.setColorAt(i,color.setHex([0x6a6561,0x94897c,0x544d42][i%3]));
 function ram(i,x,y,z,ey,ez,length,r){
  const dy=ey-y,dz=ez-z,h=hypot(dy,dz);
  temp.rotation.set(atan2(dz,dy),0,0);
  for(let j=0;j<3;j++){
   const k=j===0?.5:j===1?length/(2*h):length/h;
   const radius=j===0?r*.59:j===1?r:r*1.14;
   temp.position.set(x,y+dy*k,z+dz*k);temp.scale.set(radius,j===0?h:j===1?length:.054,radius);
   temp.updateMatrix();rams.setMatrixAt(i+j,temp.matrix);
  }
 }

 // Solve the two rigid links to the bucket pin in the slewing plane. Only
 // telescope when the reach calls for it, never beyond the nested sections.
 function pose(r,y,curl,angle,fill,support){
  const dy=y-pin,d=hypot(r,dy),l=retracted+1.03*ease((d-2.6)/1.94);
  const a=atan2(dy,r)+Math.acos(THREE.MathUtils.clamp((boomLength**2+d*d-l*l)/(2*boomLength*d),-1,1));
  const ca=cos(a),sa=sin(a),ey=pin+boomLength*sa,ez=boomLength*ca,b=atan2(y-ey,r-ez);
  const cb=cos(b),sb=sin(b);
  turret.rotation.y=angle;boom.rotation.x=-a;stick.position.set(0,ey,ez);
  stick.rotation.x=slide.rotation.x=-b;slide.position.set(0,y,r);
  bucket.position.copy(slide.position);bucket.rotation.x=curl;
  load.visible=fill>.001;load.scale.setScalar(fill);
  for(const {s,sleeve,foot} of jacks){
   sleeve.position.set(s*mix(.916,1.494,ease(support*2)),0,2.27);
   foot.position.y=mix(.295,-.085,ease(support*2-1));
  }
  for(const s of [-1,1])ram(s<0?0:3,s*.264,1.459,.195,
   pin+.95*sa-.087*ca,.95*ca+.087*sa,.472,.047);
  ram(6,0,pin+.674*sa+.204*ca,.674*ca-.204*sa,ey+.107*sb-.116*cb,ez+.107*cb+.116*sb,1.01,.055);
  ram(9,0,ey+.341*sb+.173*cb,ez+.341*cb-.173*sb,
   y+.076*cos(curl)-.199*sin(curl),r+.076*sin(curl)+.199*cos(curl),.789,.04);
  rams.instanceMatrix.needsUpdate=true;
 }
 function stow(){
  pose(parkR,parkY,.78,PI,0,0);stream.visible=false;
 }
 // Keyframes specify wrist reach, height, curl, slew fraction and payload.
 // Fold high and close before slewing, so the load clears both sides of the bed.
 const frames=[
  [0,parkR,parkY,.78,0,0],[.09,2.26,1.995,-.665,0,0],[.155,1.76,1.89,.81,0,1],
  [.243,.86,2.769,.81,0,1],[.411,.86,2.769,.81,1,1],
  [.547,0,0,.81,1,1],[.633,0,0,-.79,1,0],[.681,0,0,-.79,1,0],
  [.744,0,0,.208,1,0],[.843,.86,2.769,.75,1,0],[.963,.86,2.769,.78,0,0],
  [1,parkR,parkY,.78,0,0]
 ];
 function work(dig,p){
  const dz=dig.z-pivotZ,target=hypot(dig.x,dz),azimuth=atan2(dig.x,dz);
  const t=(clamp((p-.067)/.866)*2)%1;
  frames[5][1]=frames[6][1]=target+.097;frames[5][2]=frames[6][2]=dig.y+1.119;
  frames[7][1]=target+.055;frames[7][2]=dig.y+.596;
  frames[8][1]=target-.31;frames[8][2]=dig.y+.721;
  let i=1;
  while(t>frames[i][0])i++;
  const a=frames[i-1],b=frames[i],k=ease((t-a[0])/(b[0]-a[0]));
  const r=mix(a[1],b[1],k),y=mix(a[2],b[2],k),curl=mix(a[3],b[3],k);
  pose(r,y,curl,mix(PI,azimuth,mix(a[4],b[4],k)),mix(a[5],b[5],k),Math.min(p,1-p)/.067);
  stream.visible=t>.578&&t<.679;
  if(stream.visible){
   for(let j=0;j<stream.count;j++){
    const f=clamp((t-.578-j*.002)/.059),size=f>0&&f<1?.85+j%4*.11:0;
    temp.position.set(sin(9*j)*(.133+f*.08),dig.y+.73*(1-f*f),target-.19+.18*f+cos(j)*.087);
    temp.scale.setScalar(size);temp.rotation.set(j,f*7,j+f);temp.updateMatrix();stream.setMatrixAt(j,temp.matrix);
   }
   stream.instanceMatrix.needsUpdate=true;
  }
 }
 stow();
 let progress=null;
 return {
  update(dig,dt,visible=true){
   const active=!!dig&&Number.isFinite(dig.progress+dig.x+dig.y+dig.z);
   links.visible=visible||active;distant.visible=!links.visible;
   if(!active){
    if(progress!==null)stow();
    progress=null;return;
   }
   const p=clamp(dig.progress);
   if(p===progress)return;
   // Smooth network steps, but seek directly on a new job or late join.
   if(progress===null||p<progress||p-progress>.075||p===1||!(dt>0))progress=p;
   else progress=mix(progress,p,1-Math.exp(-dt*11));
   if(p-progress<.00005)progress=p;
   work(dig,progress);
  },
  dispose(){
   rig.removeFromParent();rig.traverse(o=>o.geometry?.dispose());
   rams.dispose();stream.dispose();rams.material.dispose();paint.dispose();
  }
 };
}
