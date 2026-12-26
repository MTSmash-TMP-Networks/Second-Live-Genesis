// An original municipal pumper. All measurements are in metres, nose at -Z.
// Bake the fittings into indexed, vertex-coloured batches. Only wheels,
// steering, roof monitor, lamps and a pair of spray buffers move at runtime.
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

const red=0xe5221a,scarlet=0xff3624,dark=0x20272b,black=0x101419,steel=0x9ea9b1,
      chrome=0xd6dfe4,white=0xf6f6ed,yellow=0xf7fb36,amber=0xff9a22,slate=0x37434d;
const pi=Math.PI,half=pi/2,nullRot=[0,0,0];
const cube=new THREE.BoxGeometry(),round=new RoundedBoxGeometry(1,1,1,1,.075);
const rod=new THREE.CylinderGeometry(1,1,1,12),disk=new THREE.CylinderGeometry(1,1,1,32);
const rim=new THREE.TorusGeometry(1,.082,6,36),panel=new THREE.PlaneGeometry();
const tyre=new THREE.LatheGeometry([
 [.27,-.157],[.39,-.17],[.461,-.154],[.495,-.122],[.5,-.116],[.5,.116],[.495,.122],[.461,.154],[.39,.17],[.27,.157]
].map(([r,y])=>new THREE.Vector2(r,y)),36);

// A single small atlas supplies the printed livery and repeated shutter slats.
// It is generated locally, so the truck also works offline on a fresh install.
function markings(){
 if(typeof document==='undefined')return null;
 const canvas=document.createElement('canvas'),c=canvas.getContext('2d');
 if(!c?.fillText||!c.createLinearGradient)return null;
 canvas.width=1024;canvas.height=512;
 c.fillStyle='#ed2119';c.fillRect(0,0,1024,512);
 function print(word,x,y,w,font,color='#fff'){
  c.font='900 '+font+'px Arial,sans-serif';c.textAlign='center';c.fillStyle=color;
  c.fillText(word,x,y,w);
 }
 print('FEUERWEHR',512,107,980,122);
 print('112',227,235,405,126,'#fbff37');
 c.fillStyle='#ffe9db';c.fillRect(516,134,504,116);
 print('SL  FW 112',768,226,468,94,'#1c2028');
 for(let i=0;i<16;i++){
  const y=256+i*16,g=c.createLinearGradient(0,y,0,y+16);
  for(const [t,h] of [[0,'#61676e'],[.12,'#b0b3b7'],[.23,'#f5f6f7'],[.38,'#d9dcde'],[.94,'#babfc5'],[1,'#858d93']])g.addColorStop(t,h);
  c.fillStyle=g;c.fillRect(0,y,512,16);
 }
 c.save();c.beginPath();c.rect(512,256,512,256);c.clip();c.fillStyle='#f6fd31';
 for(let i=-3;i<6;i++){
  const y=282+i*96;
  c.beginPath();c.moveTo(512,y);c.lineTo(768,y-147);c.lineTo(1024,y);c.lineTo(1024,y+48);
  c.lineTo(768,y-99);c.lineTo(512,y+48);c.fill();
 }
 c.restore();
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
 return texture;
}

function builder(){
 const batches=new Map(),q=new THREE.Quaternion(),e=new THREE.Euler(),t=new THREE.Matrix4(),n=new THREE.Matrix3();
 const v=new THREE.Vector3(),p=new THREE.Vector3(),s=new THREE.Vector3(),color=new THREE.Color();
 function part(group,material,shape,tint,position,size,rotation=[0,0,0],uv=null){
  let map=batches.get(group);
  if(!map)batches.set(group,map=new Map());
  let batch=map.get(material);
  if(!batch)map.set(material,batch={positions:[],normals:[],colors:[],uvs:[],indices:[]});
  const {positions,normals,colors,uvs,indices}=batch,offset=positions.length/3,attr=shape.attributes;
  t.compose(p.set(...position),q.setFromEuler(e.set(...rotation)),s.set(...size));n.getNormalMatrix(t);
  color.setHex(tint);
  for(let i=0;i<attr.position.count;i++){
   v.fromBufferAttribute(attr.position,i).applyMatrix4(t);positions.push(v.x,v.y,v.z);
   v.fromBufferAttribute(attr.normal,i).applyMatrix3(n).normalize();normals.push(v.x,v.y,v.z);
   colors.push(color.r,color.g,color.b);
   if(uv)uvs.push((uv[0]+uv[2]*attr.uv.getX(i))/1024,1-(uv[1]+uv[3]*(1-attr.uv.getY(i)))/512);
  }
  if(shape.index)for(const i of shape.index.array)indices.push(offset+i);
  else for(let i=0;i<attr.position.count;i++)indices.push(offset+i);
 }
 function finish(){
  for(const [group,items] of batches)for(const [material,b] of items){
   const g=new THREE.BufferGeometry();
   for(const [key,data] of [['position',b.positions],['normal',b.normals],['color',b.colors],['uv',b.uvs]]){
    if(data.length)g.setAttribute(key,new THREE.Float32BufferAttribute(data,key==='uv'?2:3));
   }
   g.setIndex(b.indices);g.computeBoundingSphere();g.computeBoundingBox();
   const mesh=new THREE.Mesh(g,material);mesh.name=material.name;
   mesh.userData.vehicleOwnedGeometry=true;mesh.receiveShadow=!material.transparent;
   group.add(mesh);
  }
 }
 return {part,finish};
}

export function createFireEngine(lod=0,environment=null){
 const root=new THREE.Group(),detail=new THREE.Group(),steering=new THREE.Group(),monitor=new THREE.Group();
 root.name='Feuerwehr · HLF 20';detail.name='Pump fittings';steering.name='Steering';monitor.name='Dachwerfer';
 root.add(detail,monitor);detail.add(steering);detail.visible=lod===0;
 const owned=root.userData.ownedMaterials=new Set(),textures=root.userData.ownedTextures=new Set();
 const material=(name,settings={})=>{
  const m=new THREE.MeshStandardMaterial({name,vertexColors:true,roughness:.48,metalness:.1,
    envMap:environment,envMapIntensity:.66,...settings});
  owned.add(m);return m;
 };
 const body=material('Pump body paint',{metalness:.24,roughness:.32});
 const fittings=material('Anodised alloy',{roughness:.4,metalness:.48});
 const glass=material('Cab window glass',{roughness:.14,transparent:true,opacity:.32,depthWrite:false,side:THREE.FrontSide});
 const head=material('Headlight'),rear=material('Tail light'),blink=material('Indicator lamp');
 const strobes=[0,1].map(i=>material('Blau light '+i,{emissive:0x016aff,toneMapped:false,roughness:.23}));
 const atlas=markings(),print=atlas&&material('Body markings',{map:atlas,roughness:.51});
 if(atlas)textures.add(atlas);
 const {part,finish}=builder();
 const box=(tint,pos,size,rot,shape=cube,mat=body,group=root)=>part(group,mat,shape,tint,pos,size,rot);
 const add=(tint,pos,size,rot,shape=cube,group=detail)=>part(group,fittings,shape,tint,pos,size,rot);
 const decal=(pos,w,h,angle,uv)=>{if(print)part(root,print,panel,0xffffff,pos,[w,h,1],[0,angle,0],uv);};
 const script=[2,2,1020,124],phone=[8,130,440,120],plate=[520,138,496,108],slats=[4,258,504,252],chevrons=[518,260,500,248];
 // Chassis and the high crew cab, hollow above the belt line. The front
 // glass and pillars slope backwards together. The driver looks out over
 // the real dashboard, with the shared instrument cluster behind the rim.
 box(black,[0,.64,0],[1.64,.52,6.83]);
 box(slate,[0,1.054,-2.092],[2.28,.071,2.74]);
 box(red,[0,1.34,-3.374],[2.30,.61,.206],nullRot,round);
 for(const side of [-1,1]){
  box(red,[side*1.097,1.34,-2.082],[.105,.61,2.749],nullRot,round);
  add(dark,[side*1.041,1.40,-2.082],[.058,.48,2.534]);
  add(steel,[side*.991,1.532,-2.32],[.062,.056,.321],nullRot,round);
 }
 box(red,[0,2.10,-.756],[2.28,1.14,.11]);
 box(scarlet,[0,2.688,-2.012],[2.33,.16,2.618],nullRot,round);
 box(dark,[0,2.607,-2.013],[2.28,.046,2.583]);
 box(0x507889,[0,2.117,-3.381],[2.12,1.07,.028],[.157,0,0],cube,glass);
 box(dark,[0,1.622,-3.427],[2.20,.059,.13]);
 box(black,[0,1.61,-3.204],[2.15,.22,.46],nullRot,round);
 box(slate,[0,1.731,-3.19],[2.15,.055,.47],nullRot,round);
 add(black,[.10,1.68,-2.942],[.48,.253,.18],nullRot,round);
 add(0x33536c,[.10,1.68,-2.845],[.40,.204,.014]);
 for(let i=0;i<5;i++)add(i===0?red:steel,[-.055+.08*i,1.541,-2.87],[.044,.03,.044]);
 steering.position.set(-.6,1.85,-2.867);steering.rotation.x=-.57;
 add(black,[0,0,0],[.197,.197,.20],nullRot,rim,steering);
 add(dark,[0,0,0],[.163,.098,.061],nullRot,round,steering);
 add(black,[0,0,-.013],[.365,.044,.028],nullRot,cube,steering);
 add(steel,[0,-.117,-.005],[.048,.13,.02],nullRot,cube,steering);
 add(black,[-.6,1.754,-3],[.071,.299,.071],[1,0,0],rod);
 for(const side of [-1,1]){
  const x=side*1.12;
  box(dark,[x,2.118,-3.35],[.127,1.067,.133],[.157,0,0]);
  box(red,[x,2.118,-3.394],[.106,1.065,.086],[.157,0,0]);
  box(dark,[x,2.123,-1.993],[.088,1.062,.132]);
  box(red,[x,2.123,-.986],[.11,1.06,.53]);
  box(0x587888,[side*1.151,2.125,-2.273],[.016,.969,1.98],nullRot,cube,glass);
  box(black,[x,1.637,-2.306],[.098,.072,2.18]);
  add(black,[x,2.554,-2.304],[.092,.075,2.082]);
  for(const z of [-3.02,-1.99,-1.25])add(dark,[side*1.153,1.355,z],[.01,.57,.018]);
  add(dark,[side*1.18,1.531,-2.21],[.045,.06,.215],nullRot,round);
  add(steel,[side*1.20,1.54,-2.21],[.012,.025,.17]);
  // Mirrors and windscreen wipers.
  for(const y of [1.84,2.47])add(black,[side*1.205,y,-3.245],[.237,.036,.035]);
  add(black,[side*1.30,2.15,-3.24],[.14,.553,.134],nullRot,round);
  add(steel,[side*1.30,2.16,-3.17],[.115,.46,.017]);
  add(black,[side*.546,1.708,-3.474],[.819,.023,.02],[0,0,.065]);
  add(black,[side*.56,1.671,-3.488],[.52,.019,.019],[0,0,.205]);
  for(const seatZ of [-2.167,-1.29]){
   add(black,[side*.60,1.233,seatZ],[.352,.288,.381]);
   add(slate,[side*.60,1.46,seatZ],[.487,.177,.498],nullRot,round);
   add(dark,[side*.60,1.793,seatZ+.202],[.492,.698,.143],[.122,0,0],round);
   add(black,[side*.60,2.21,seatZ+.256],[.286,.22,.117],nullRot,round);
  }
  // Bodywork below the cab stops at the wheel wells.
  box(red,[side*.967,.761,-2.982],[.37,.64,.83]);
  box(red,[side*.967,.758,-1.033],[.37,.62,.637]);
  for(let i=0;i<3;i++)add(steel,[side*1.123,.43+i*.204,-2.928-i*.03],[.183,.041,.577]);
  box(yellow,[side*1.158,1.178,-2.08],[.015,.084,2.575]);
  box(white,[side*1.158,1.255,-2.08],[.015,.032,2.575]);
  decal([side*1.165,1.398,-2.58],.773,.164,side*half,script);
  decal([side*1.185,2.281,-.995],.457,.197,side*half,phone);
 }
 // Faceted front bumper, cooling grille, wrapped lamp bezels and reflective strips.
 box(white,[0,.569,-3.279],[2.355,.518,.568],nullRot,round);
 box(red,[0,.946,-3.264],[2.264,.406,.451]);
 box(black,[0,1.023,-3.478],[1.523,.503,.083],nullRot,round);
 box(dark,[0,.524,-3.516],[1.425,.243,.104],nullRot,round);
 for(let i=0;i<5;i++)add(i===4?chrome:slate,[0,.853+.084*i,-3.525],[1.434+i*.014,.031,.017]);
 add(steel,[0,1.042,-3.555],[.15,.15,.033],[0,0,pi/4]);
 add(red,[0,1.042,-3.574],[.085,.085,.011],[0,0,pi/4]);
 decal([0,1.442,-3.48],1.759,.263,pi,script);
 decal([0,.549,-3.574],.501,.113,pi,plate);
 for(const side of [-1,1]){
  box(yellow,[side*.944,1.101,-3.483],[.324,.16,.033]);
  box(dark,[side*.936,.708,-3.517],[.409,.42,.089],nullRot,round);
  box(chrome,[side*.936,.717,-3.553],[.352,.294,.039],nullRot,round);
  box(0xfff6df,[side*.922,.719,-3.57],[.28,.142,.019],nullRot,cube,head);
  box(amber,[side*.936,.847,-3.57],[.321,.05,.019],nullRot,cube,blink);
  box(black,[side*.714,2.797,-2.87],[.704,.066,.365],nullRot,round);
  box(0x064bbf,[side*.714,2.895,-2.87],[.658,.15,.337],nullRot,round,strobes[+(side>0)]);
  box(0x075bc9,[side*.471,1.048,-3.544],[.172,.073,.035],nullRot,cube,strobes[+(side>0)]);
 }
 add(steel,[0,2.79,-2.86],[.805,.055,.285]);
 // Equipment lockers and deeply ribbed roll-up shutters, reflective contours.
 box(red,[0,1.963,1.408],[2.436,1.774,4.082],nullRot,round);
 box(black,[0,2.858,1.406],[2.375,.054,3.988]);
 box(white,[0,.436,3.198],[2.362,.22,.636],nullRot,round);
 box(red,[0,.813,.256],[2.39,.645,1.752]);
 box(red,[0,.816,3.011],[2.39,.645,.836]);
 for(const side of [-1,1]){
  const x=side*1.223;
  for(const [z,len] of [[.265,1.562],[1.895,1.51],[3.005,.512]]){
   box(dark,[x,1.825,z],[.025,1.416,len]);
   box(steel,[side*1.235,1.829,z],[.009,1.329,len-.091]);
   decal([side*1.241,1.829,z],len-.087,1.313,side*half,slats);
   add(black,[side*1.248,1.263,z],[.02,.067,.265]);
   add(chrome,[side*1.26,1.263,z],[.01,.029,.198]);
  }
  for(const y of [1.097,2.763])box(yellow,[x,y,1.408],[.021,.048,3.945]);
  box(yellow,[x,1.923,3.35],[.021,1.666,.043]);
  box(yellow,[x,1.923,-.51],[.021,1.666,.043]);
  decal([side*1.233,2.647,.726],1.937,.193,side*half,script);
  decal([side*1.233,2.647,2.935],.614,.185,side*half,phone);
  box(white,[side*1.217,.559,.254],[.05,.154,1.76]);
  for(const z of [-.407,.881,2.82])add(amber,[side*1.243,.577,z],[.024,.053,.141]);
  add(slate,[side*.546,.675,.312],[.959,.531,1.364],nullRot,round);
  box(0x045edf,[side*1.021,2.929,3.17],[.289,.115,.274],nullRot,round,strobes[+(side<0)]);
  for(const z of [-2,1.96]){
   box(black,[side*.838,.595,z],[.10,.949,1.134]);
   for(let i=-3;i<=3;i++){
    const a=pi*i/7;
    box(slate,[side*1.129,.494+.546*Math.cos(a),z+.546*Math.sin(a)],[.224,.105,.264],[a,0,0]);
   }
   add(black,[side*.998,.358,z+.58],[.404,.281,.05]);
  }
 }
 // Rear pump access, safety chevrons, hose couplings and access ladder.
 box(black,[0,1.891,3.44],[1.772,1.501,.044]);
 box(steel,[0,1.897,3.468],[1.676,1.401,.023]);
 decal([0,1.907,3.489],1.671,1.393,0,slats);
 box(black,[0,1.244,3.495],[.617,.067,.049]);
 decal([0,2.733,3.451],1.63,.18,0,script);
 decal([0,.874,3.445],1.71,.478,0,chevrons);
 decal([0,.441,3.521],.521,.114,0,plate);
 for(const side of [-1,1]){
  decal([side*1.017,1.98,3.455],.211,1.34,0,chevrons);
  box(dark,[side*1.023,.861,3.43],[.34,.472,.093]);
  box(0xe31614,[side*1.023,.828,3.487],[.264,.213,.047],nullRot,cube,rear);
  box(amber,[side*1.023,1.016,3.487],[.264,.088,.047],nullRot,cube,blink);
  add(chrome,[side*.423,.534,3.499],[.089,.135,.089],[half,0,0],rod);
  add(dark,[side*.423,.534,3.565],[.061,.012,.061],[half,0,0],rod);
  for(const x of [.714,.987])add(steel,[side*x,2.918,1.48],[.085,3.489,.085],[half,0,0],rod);
  for(const z of [.23,2.936])add(dark,[side*.85,2.932,z],[.568,.185,.092]);
 }
 for(const x of [.51,.822])add(chrome,[x,1.895,3.54],[.035,2.226,.035]);
 for(let i=0;i<9;i++)add(steel,[.667,.877+i*.256,3.54],[.316,.035,.044]);
 for(const x of [-.279,.279])add(chrome,[x,2.999,1.621],[.064,.124,3.574]);
 for(let i=0;i<13;i++)add(steel,[0,2.999,.048+i*.266],[.51,.045,.054]);
 for(const x of [-.543,.543])for(const z of [.31,2.96])add(amber,[x,2.959,z],[.056,.065,.249]);
 // Bearing, rotating barrel and coupling. Native coordinates match the
 // server's starting point so rays and spray reach the same target.
 monitor.position.set(0,2.95,-.62);
 add(dark,[0,2.825,-.62],[.174,.2,.174],nullRot,rod,root);
 add(red,[0,0,-.201],[.09,.612,.09],[half,0,0],rod,monitor);
 add(chrome,[0,0,-.399],[.103,.1,.103],[half,0,0],rod,monitor);
 add(black,[0,0,-.553],[.067,.152,.067],[half,0,0],rod,monitor);
 const wheels=[];
 for(const z of [-2,1.96])for(const side of [-1,1]){
  const node=new THREE.Group();node.name='Wheel '+wheels.length;node.position.set(side,.5,z);root.add(node);
  const local=(tint,p,size,rotation=nullRot,shape=cube)=>add(tint,p,size,rotation,shape,node);
  local(0x1b1c20,[0,0,0],[1,1,1],[0,0,half],tyre);
  local(chrome,[side*.029,0,0],[.306,.297,.306],[0,0,half],disk);
  local(slate,[side*.17,0,0],[.258,.032,.258],[0,0,half],disk);
  local(steel,[side*.187,0,0],[.223,.022,.223],[0,0,half],disk);
  local(dark,[side*.198,0,0],[.109,.068,.109],[0,0,half],rod);
  for(let i=0;i<8;i++){
   const a=pi*i/4,y=Math.sin(a),z=Math.cos(a);
   local(dark,[side*.204,.178*y,.178*z],[.037,.023,.037],[0,0,half],rod);
   local(chrome,[side*.233,.079*y,.079*z],[.015,.021,.015],[0,0,half],rod);
  }
  wheels.push({node,front:z<0,slot:wheels.length,base:node.quaternion.clone(),axis:new THREE.Vector3(1,0,0),parentUp:new THREE.Vector3(0,1,0)});
 }
 finish();
 const driver={hip:[-.6,1.576,-2.17],position:[-.6,1.086,-2.17],scale:1,eye:[-.6,2.242,-2.36],
  cabinRoof:2.584,roof:3.061,minHip:1.55,wheel:steering.position.toArray(),wheelRadius:.197};
 const nativeLights={head:new Set([head]),rear:new Set([rear]),blink:new Set([blink])};
 return {fireEngine:true,root,detail,driver,steering,monitor,wheels,wheelRadius:.5,nativeLights,strobes};
}

// One continuous jet + one point-sprite pass for shearing droplets and spray
// rebounding at the impact point. No allocations or new lights per frame.
const sections=32,sides=6,drops=225,front=new THREE.Vector3(0,0,-1);
function waterRig(root){
 const flow=new THREE.Group();flow.name='Löschstrahl';root.add(flow);
 const geometry=new THREE.BufferGeometry(),indices=[];
 const position=new THREE.BufferAttribute(new Float32Array((sections+1)*sides*3),3).setUsage(THREE.DynamicDrawUsage);
 geometry.setAttribute('position',position);
 for(let i=0;i<sections;i++)for(let j=0;j<sides;j++){
  const a=i*sides+j,b=i*sides+(j+1)%sides;
  indices.push(a,b,b+sides,a,b+sides,a+sides);
 }
 geometry.setIndex(indices);
 const shader=opacity=>new THREE.MeshBasicMaterial({transparent:true,opacity,depthWrite:false,color:0xbbecff,toneMapped:false,side:THREE.DoubleSide});
 const jet=new THREE.Mesh(geometry,shader(.63));
 const pixels=new Uint8Array(32*32*4);
 for(let y=0;y<32;y++)for(let x=0;x<32;x++){
  const r=Math.hypot(x-15.5,y-15.5)/15.5;
  pixels.set([219,242,255,255*Math.max(0,1-r*r)**2],(y*32+x)*4);
 }
 const map=new THREE.DataTexture(pixels,32,32);map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
 root.userData.ownedTextures.add(map);
 const mist=new THREE.BufferGeometry();
 mist.setAttribute('position',new THREE.BufferAttribute(new Float32Array(drops*3),3).setUsage(THREE.DynamicDrawUsage));
 const spray=new THREE.Points(mist,new THREE.PointsMaterial({map,size:.34,transparent:true,opacity:.59,depthWrite:false,toneMapped:false}));
 for(const mesh of [jet,spray]){
  mesh.name='Water spray';mesh.frustumCulled=false;mesh.userData.vehicleOwnedGeometry=true;
  // A jet does not expand the chassis bounds used to prepare crash dents.
  mesh.geometry.boundingBox=new THREE.Box3().setFromArray([0,2.95,-.62]);
  root.userData.ownedMaterials.add(mesh.material);flow.add(mesh);
 }
 return {flow,jet,spray,position,target:new THREE.Vector3(),forward:new THREE.Vector3(),
  up:new THREE.Vector3(),u:new THREE.Vector3(),v:new THREE.Vector3(),matrix:new THREE.Matrix4()};
}
export function updateFireEngine(model,row,time){
 const on=(row.hp??100)>0&&row.fireRemaining==null&&!row.towed&&row.condition!=='exploded';
 const phase=Math.floor(time*12)%8;
 for(let i=0;i<2;i++)model.strobes[i].emissiveIntensity=on&&row.blueLight&&(phase===i*4||phase===i*4+2)?3.9:.028;
 const aim=row.waterTarget;
 if(!on||!Array.isArray(aim)||aim.length!==3||!aim.every(Number.isFinite)){
  if(model.water)model.water.flow.visible=false;
  model.monitor.quaternion.identity();return;
 }
 const {root,monitor}=model;
 const {flow,spray,position,target,forward,up,u,v,matrix}=model.water??=waterRig(root);
 const origin=monitor.position;
 root.updateWorldMatrix(true,false);
 target.fromArray(aim).applyMatrix4(matrix.copy(root.matrixWorld).invert()).sub(origin);
 const distance=target.length();
 flow.visible=distance>.7&&distance<150;
 if(!flow.visible)return;
 up.set(0,1,0).transformDirection(matrix);
 // A ballistic curve in world up, even on a slope. Bias short throws
 // higher so water clears the equipment carried on the roof.
 const lift=Math.min(9,Math.max(4.5,79/distance,distance*distance*.009));
 forward.copy(target).addScaledVector(up,lift).normalize();
 monitor.quaternion.setFromUnitVectors(front,forward);
 u.crossVectors(target,up);if(u.lengthSq()<1e-5)u.set(1,0,0);else u.normalize();
 v.crossVectors(u,forward).normalize();
 const start=.60/Math.max(.7,forward.dot(target)+lift*forward.dot(up));
 for(let i=0;i<=sections;i++){
  const t=start+(1-start)*i/sections,y=lift*t*(1-t),r=.037+t*.035+.011*Math.sin(time*34-i*.74);
  for(let j=0;j<sides;j++){
   const a=j*2*pi/sides,w=r*Math.cos(a),h=r*Math.sin(a);
   position.setXYZ(i*sides+j,origin.x+target.x*t+up.x*y+u.x*w+v.x*h,
    origin.y+target.y*t+up.y*y+u.y*w+v.y*h,origin.z+target.z*t+up.z*y+u.z*w+v.z*h);
  }
 }
 position.needsUpdate=true;
 for(let i=0;i<drops;i++){
  const impact=i>=drops*.62,f=(time*(impact?2.54:25/Math.max(6,distance))+i*.618034)%1;
  const t=impact?1:start+f*(1-start),a=i*2.3999,scatter=(.5+.5*Math.sin(i*127));
  const y=impact?f*(1-f)*(1.3+scatter*2.1):lift*t*(1-t)-scatter*f*f*.32;
  const r=impact?f*(.65+scatter*.86):.046+scatter*f*.23;
  const w=Math.cos(a)*r,h=Math.sin(a)*r;
  spray.geometry.attributes.position.setXYZ(i,origin.x+target.x*t+up.x*y+u.x*w+v.x*h,
   origin.y+target.y*t+up.y*y+u.y*w+v.y*h,origin.z+target.z*t+up.z*y+u.z*w+v.z*h);
 }
 spray.geometry.attributes.position.needsUpdate=true;
}
