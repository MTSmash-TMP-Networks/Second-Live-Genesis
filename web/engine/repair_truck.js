// Municipal two-axle carrier. Metres in truck space, nose -Z, ground -.085.
// Only the wheel hubs, steering, lamps and rear implement need live transforms.
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {vehicleBatch} from './vehicle_batch.js';
import {createRepairBackhoe} from './repair_backhoe.js';

const orange=0xff690d,ochre=0xc34108,light=0xff851f,dark=0x20262d,black=0x101419,
 steel=0x9eaab0,chrome=0xe0e7e9,slate=0x445360,amber=0xffa514,white=0xf5f2e7;
const pi=Math.PI,half=pi/2,flat=[0,0,0],axle=[0,0,half];
const cube=new THREE.BoxGeometry(),round=new RoundedBoxGeometry(1,1,1,1,.08),
 panel=new THREE.PlaneGeometry(),rod=new THREE.CylinderGeometry(1,1,1,12),
 drum=new THREE.CylinderGeometry(1,1,1,28),rim=new THREE.TorusGeometry(1,.08,6,24),
 tyre=new THREE.LatheGeometry([
  [.20,-.13],[.33,-.148],[.40,-.131],[.43,-.10],[.43,.10],[.40,.131],[.33,.148],[.20,.13]
 ].map(([x,y])=>new THREE.Vector2(x,y)),28);

function livery(){
 if(typeof document==='undefined')return null;
 const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
 if(!c?.fillText||!c.beginPath)return null;
 canvas.width=1024;canvas.height=512;
 c.fillStyle='#192732';c.fillRect(0,0,1024,512);c.textAlign='center';
 c.fillStyle='#faf9ed';c.font='900 113px Arial,sans-serif';c.fillText('STRASSENDIENST',512,106,970);
 c.fillRect(0,128,1024,384);
 c.fillStyle='#192732';c.font='bold 90px Arial,sans-serif';c.fillText('SL  RD 12',253,225,467);
 c.fillStyle='#ff7522';c.fillRect(512,128,512,128);
 c.fillStyle='#192732';c.font='900 82px Arial,sans-serif';c.fillText('WERKSTATT',767,221,475);
 c.save();c.beginPath();c.rect(0,256,1024,256);c.clip();c.fillStyle='#ed251f';
 for(let i=-1;i<7;i++){
  const y=256+i*132;
  c.beginPath();c.moveTo(0,y);c.lineTo(512,y-320);c.lineTo(1024,y);
  c.lineTo(1024,y+66);c.lineTo(512,y-254);c.lineTo(0,y+66);c.fill();
 }
 c.restore();
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
 return texture;
}

export function createRepairTruck(environment=null){
 const root=new THREE.Group(),detail=new THREE.Group(),steering=new THREE.Group();
 root.name='Straßendienst · Werkstatt-Lkw';detail.name='Locker fittings';steering.name='Steering';
 root.add(detail);detail.add(steering);
 const owned=root.userData.ownedMaterials=new Set(),textures=root.userData.ownedTextures=new Set();
 const material=(name,settings={})=>{
  const m=new THREE.MeshStandardMaterial({name,vertexColors:true,metalness:.13,roughness:.48,
    envMap:environment,envMapIntensity:.65,...settings});
  owned.add(m);return m;
 };
 const paint=material('Cab and body paint',{metalness:.26,roughness:.33});
 const trim=material('Alloy and hardware',{metalness:.4,roughness:.42});
 const glass=material('Cab glass',{roughness:.16,transparent:true,opacity:.32,depthWrite:false});
 const head=material('Headlight'),rear=material('Tail light'),blink=material('Indicator light');
 const warning=material('Amber warning lamps',{emissive:0xff8708,emissiveIntensity:0,toneMapped:false});
 const texture=livery(),print=texture&&material('Fleet livery',{map:texture});
 if(texture)textures.add(texture);
 const {part,finish}=vehicleBatch();
 const box=(color,p,s,r=flat,shape=cube,mat=paint)=>part(root,mat,shape,color,p,s,r);
 const fitting=(color,p,s,r=flat,shape=cube,node=detail)=>part(node,trim,shape,color,p,s,r);
 const decal=(pos,w,h,yaw,uv)=>{if(print)part(root,print,panel,0xffffff,pos,[w,h,1],[0,yaw,0],uv);};
 const stripes=[4,260,1016,248],plate=[4,132,504,120],fleet=[516,132,504,120],logo=[4,4,1016,120];

 // The cab sits above the front axle. Leave the space above both seats
 // hollow for the actual two travelling crew avatars.
 box(black,[0,.46,0],[1.21,.38,5.25]);
 box(dark,[0,.848,-1.77],[1.97,.145,1.79]);
 box(orange,[0,1.17,-2.576],[2.012,.62,.22],flat,round);
 box(orange,[0,1.68,-.971],[2.02,1.61,.12],flat,round);
 box(light,[0,2.426,-1.749],[2.068,.17,1.731],flat,round);
 box(dark,[0,2.345,-1.747],[1.978,.043,1.679]);
 box(0x437281,[0,1.902,-2.59],[1.874,.96,.018],[.166,0,0],cube,glass);
 box(black,[0,1.433,-2.668],[1.981,.079,.084]);
 box(dark,[0,1.354,-2.45],[1.89,.257,.396],flat,round);
 fitting(slate,[0,1.485,-2.445],[1.825,.043,.392],flat,round);
 fitting(black,[.067,1.464,-2.229],[.415,.19,.065],flat,round);
 fitting(0x527786,[.067,1.47,-2.193],[.318,.134,.012]);
 steering.position.set(-.53,1.534,-2.101);steering.rotation.x=-.59;
 fitting(black,[0,0,0],[.19,.19,.19],flat,rim,steering);
 fitting(slate,[0,0,0],[.159,.11,.056],flat,round,steering);
 fitting(dark,[0,0,-.013],[.365,.044,.027],flat,cube,steering);
 fitting(steel,[0,-.124,-.01],[.047,.118,.026],flat,cube,steering);
 fitting(black,[-.53,1.41,-2.195],[.042,.292,.042],[1,0,0],rod);
 for(const side of [-1,1]){
  const x=side*.959;
  box(orange,[x,1.175,-1.79],[.108,.546,1.744],flat,round);
  box(dark,[x,1.905,-2.59],[.122,.971,.117],[.166,0,0]);
  box(orange,[x,1.905,-2.629],[.112,.969,.072],[.166,0,0]);
  box(0x507684,[side*.991,1.906,-1.869],[.016,.86,1.335],flat,cube,glass);
  box(orange,[x,1.906,-1.124],[.1,.974,.28]);
  box(black,[x,1.448,-1.819],[.113,.071,1.538]);
  fitting(black,[side*1.013,1.359,-1.338],[.041,.055,.206],flat,round);
  fitting(chrome,[side*1.038,1.364,-1.338],[.012,.028,.147]);
  for(const z of [-2.526,-1.144])fitting(ochre,[side*1.014,1.177,z],[.009,.489,.015]);
  decal([side*1.018,1.216,-1.867],.855,.202,side*half,fleet);
  box(white,[side*1.016,1.005,-1.787],[.009,.061,1.633]);
  // Mirrors and wipers, seat pedestals, high backs and head restraints.
  fitting(black,[side*1.02,2.206,-2.448],[.137,.038,.045]);
  fitting(dark,[side*1.046,1.992,-2.432],[.105,.409,.117],flat,round);
  fitting(chrome,[side*1.046,1.997,-2.371],[.089,.332,.012]);
  fitting(black,[side*.466,1.535,-2.682],[.756,.025,.02],[0,0,.048]);
  fitting(black,[side*.486,1.49,-2.695],[.494,.021,.023],[0,0,.158]);
  fitting(black,[side*.53,1.009,-1.52],[.392,.239,.36]);
  fitting(slate,[side*.53,1.136,-1.52],[.515,.16,.526],flat,round);
  fitting(dark,[side*.53,1.468,-1.285],[.507,.659,.141],[.105,0,0],round);
  fitting(slate,[side*.53,1.877,-1.228],[.28,.222,.122],flat,round);
  box(orange,[side*.896,.594,-2.34],[.263,.682,.427]);
  for(let i=0;i<3;i++)fitting(steel,[side*.989,.197+i*.212,-2.307-i*.019],[.185,.044,.417]);
 }
 // Two-tier front grille with a raised service badge, wrapped lamps and
 // a reflective warning skirt. Paired beacons share one emissive batch.
 box(dark,[0,.431,-2.543],[2.076,.466,.482],flat,round);
 box(orange,[0,.898,-2.565],[2.033,.638,.329],flat,round);
 box(black,[0,.836,-2.718],[1.275,.676,.103],flat,round);
 for(let i=0;i<6;i++)fitting(i===5?steel:slate,[0,.559+i*.105,-2.775],[1.181+i*.007,.04,.021]);
 fitting(steel,[0,.874,-2.784],[.158,.158,.028],[0,0,pi/4]);
 fitting(orange,[0,.874,-2.799],[.085,.085,.008],[0,0,pi/4]);
 decal([0,1.299,-2.693],1.276,.161,pi,logo);
 decal([0,.381,-2.793],.537,.127,pi,plate);
 for(const side of [-1,1]){
  const x=side*.831;
  box(dark,[x,.701,-2.727],[.393,.477,.107],flat,round);
  box(chrome,[x,.697,-2.781],[.338,.208,.028],flat,round);
  box(0xfffcde,[x,.703,-2.798],[.297,.113,.014],flat,cube,head);
  box(amber,[x,.858,-2.784],[.308,.061,.023],flat,cube,blink);
  decal([x,1.061,-2.736],.337,.193,pi,side>0?[10,260,275,248]:[756,260,251,248]);
  box(dark,[side*.773,2.529,-2.074],[.124,.062,.124],flat,drum);
  box(amber,[side*.773,2.644,-2.074],[.104,.167,.104],flat,drum,warning);
  fitting(light,[side*.773,2.732,-2.074],[.096,.018,.096],flat,drum);
 }

 // Drop-side gravel body, separate equipment lockers and a reinforced
 // platform. Rear corners remain clear for both stabilizers to extend.
 box(dark,[0,.819,.267],[1.914,.162,2.254]);
 box(ochre,[0,1.143,.354],[2.008,.498,2.217]);
 box(0x706456,[0,1.31,.351],[1.977,.189,2.182]);
 box(orange,[0,1.221,-.746],[2.09,.622,.058]);
 box(orange,[0,1.223,1.451],[2.09,.616,.059]);
 box(slate,[0,1.007,2.116],[1.431,.286,1.231]);
 box(dark,[0,.667,2.117],[1.344,.48,1.177]);
 box(dark,[0,.379,2.62],[2.069,.223,.275],flat,round);
 box(orange,[0,.648,2.648],[2.083,.326,.208]);
 decal([0,.644,2.759],1.139,.304,0,stripes);
 decal([0,.379,2.763],.535,.125,0,plate);
 // Irregular angular gravel surface. No per-stone objects or frame updates.
 const stone=new THREE.IcosahedronGeometry(1);
 for(let i=0;i<72;i++){
  const x=-.846+(i%8)*.238+.048*Math.sin(i*15),z=-.572+Math.floor(i/8)*.226+.062*Math.cos(i*13);
  fitting([0x8c8171,0x554f48,0x796f63,0x68665c][i%4],[x,1.398,z],[.163,.044+.043*Math.cos(i*28),.152],[0,i*1.73,0],stone);
 }
 for(const side of [-1,1]){
  const x=side*1.031;
  box(orange,[x,1.213,.35],[.093,.575,2.249]);
  box(light,[x,1.506,.35],[.108,.054,2.258]);
  box(ochre,[x,1.002,.35],[.112,.052,2.258]);
  box(white,[x,1.082,.35],[.11,.062,2.217]);
  for(const z of [-.717,-.379,1.067,1.422]){
   fitting(light,[side*1.078,1.22,z],[.034,.519,.058]);
   fitting(steel,[side*1.083,.984,z],[.032,.04,.154]);
  }
  decal([side*1.081,1.303,.35],1.338,.206,side*half,logo);
  for(const z of [-.55,1.239])decal([side*1.081,1.301,z],.253,.289,side*half,stripes);
  box(dark,[side*.792,.515,-.05],[.522,.577,1.497],flat,round);
  for(const z of [-.414,.31]){
   fitting(steel,[side*1.058,.506,z],[.042,.49,.674]);
   fitting(slate,[side*1.081,.57,z],[.018,.081,.179],flat,round);
   fitting(chrome,[side*1.093,.571,z],[.011,.036,.12]);
  }
  for(const z of [-.628,.604])fitting(amber,[side*1.052,.762,z],[.038,.052,.095]);
  box(black,[side*.815,.646,2.734],[.393,.259,.093],flat,round);
  box(0xa41f0b,[side*.815,.602,2.787],[.325,.111,.022],flat,cube,rear);
  box(amber,[side*.815,.721,2.785],[.329,.064,.023],flat,cube,blink);
  for(const z of [-1.59,1.43]){
   for(let i=-3;i<=3;i++){
    const a=pi*i/7;
    box(dark,[side*.923,.348+.504*Math.cos(a),z+.504*Math.sin(a)],[.337,.071,.241],[a,0,0]);
   }
   fitting(black,[side*.91,.292,z+.528],[.321,.355,.039]);
  }
 }
 const wheels=[];
 for(const z of [-1.59,1.43])for(const side of [-1,1]){
  const node=new THREE.Group();node.name='Wheel '+wheels.length;node.position.set(side*.90,.345,z);root.add(node);
  const local=(tint,pos,size,shape)=>fitting(tint,pos,size,axle,shape,node);
  local(0x1e2022,[0,0,0],[1,1,1],tyre);
  if(z>0)local(black,[-side*.293,0,0],[1,1,1],tyre);
  local(steel,[0,0,0],[.238,.289,.238],drum);
  local(slate,[side*.145,0,0],[.203,.025,.203],drum);
  local(chrome,[side*.159,0,0],[.172,.019,.172],drum);
  local(dark,[side*.175,0,0],[.083,.042,.083],rod);
  for(let i=0;i<8;i++){
   const a=pi*i/4,y=Math.sin(a),z=Math.cos(a);
   local(dark,[side*.17,.142*y,.142*z],[.027,.023,.027],rod);
   local(steel,[side*.19,.067*y,.067*z],[.012,.017,.012],rod);
  }
  wheels.push({node,front:z<0,slot:wheels.length,base:node.quaternion.clone(),axis:new THREE.Vector3(1,0,0),parentUp:new THREE.Vector3(0,1,0)});
 }
 finish();
 const driver={hip:[-.53,1.21,-1.52],position:[-.53,.72,-1.52],scale:1,eye:[-.53,1.99,-1.67],
  cabinRoof:2.31,roof:2.74,minHip:1.18,wheel:steering.position.toArray(),wheelRadius:.19};
 const nativeLights={head:new Set([head]),rear:new Set([rear]),blink:new Set([blink])};
 return {repairTruck:true,root,detail,driver,steering,wheels,wheelRadius:.43,nativeLights,warning,backhoe:createRepairBackhoe(root)};
}

export function updateRepairTruck(model,row,time,dt){
 const active=(row.hp??100)>0&&!row.towed&&row.fireRemaining==null&&row.condition!=='exploded'&&
  row.maintenancePhase&&row.maintenancePhase!=='idle'&&row.maintenancePhase!=='unavailable';
 const phase=Math.floor(time*12)%9;
 model.warning.emissiveIntensity=active&&(phase===0||phase===2)?3.9:0;
 model.backhoe.update(active?row.maintenanceDig||null:null,dt,model.detail.visible);
}
