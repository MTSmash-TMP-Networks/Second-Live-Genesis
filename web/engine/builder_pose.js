// The server chooses a task. Only the local, budgeted avatar pose changes here.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {roomRig,point,avatarBoneOffset,lowerWithPlantedFeet,posePropPalm} from './avatar_room_pose.js';

const X=new THREE.Vector3(1,0,0),Y=new THREE.Vector3(0,1,0);
const periods={chop:1.55,hammer:.78,plant:1.8,pave:1.14,haul:1.1,shovel:1.72};
const kits=new WeakMap();

// Bake the pieces into one draw call per visible accessory. Character disposal
// releases both root-local tools and accessories attached to imported bones.
function accessory(name){
 const pieces=[];
 function add(shape,color,x,y,z,rx=0,rz=0){
  const g=shape.index?shape.toNonIndexed():shape;
  g.rotateX(rx);g.rotateZ(rz);g.translate(x,y,z);
  const c=new THREE.Color(color),colors=new Float32Array(g.attributes.position.count*3);
  for(let i=0;i<colors.length;i+=3)c.toArray(colors,i);
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));pieces.push(g);
 }
 const box=(c,x,y,z,w,h,d,rx=0)=>add(new THREE.BoxGeometry(w,h,d),c,x,y,z,rx);
 const cylinder=(c,x,y,z,r,h,rz=0)=>add(new THREE.CylinderGeometry(r,r,h,12),c,x,y,z,0,rz);
 const wood=0xb0783e,steel=0x5c6773,edge=0xc3cdd1,rubber=0x282e36,amber=0xfaa820;
 switch(name){
  case 'helmet':
   add(new THREE.SphereGeometry(1,20,8,0,2*Math.PI,0,Math.PI/2).scale(.126,.106,.145),amber,0,.006,0);
   add(new THREE.CylinderGeometry(.13,.135,.024,20).scale(1,1,1.14),amber,0,0,0);
   add(new THREE.CylinderGeometry(.106,.108,.012,20).scale(1,1,1.12),amber,0,-.007,-.075);
   add(new THREE.CylinderGeometry(.132,.133,.008,20).scale(1,1,1.14),0xfff1b6,0,.005,0);
   box(amber,0,.108,0,.03,.016,.112);
   break;
  case 'haul':
   for(const [y,z] of [[0,.066],[0,-.066],[.11,0]]){
    const length=1.19+z;
    cylinder(0x68412a,0,y,z,.067,length,Math.PI/2);
    for(const sign of [-1,1]){
     cylinder(0xdeb27b,sign*length/2,y,z,.059,.004,Math.PI/2);
     cylinder(wood,sign*(length/2+.002),y,z,.028,.002,Math.PI/2);
    }
   }
   for(const sign of [-1,1])box(rubber,.395*sign,.056,0,.028,.257,.274);
   break;
  case 'pave': // Manually raised road tamper, with a two-handed T-grip.
   cylinder(steel,0,-.375,0,.022,.75);
   cylinder(amber,0,0,0,.02,.56,Math.PI/2);
   for(const sign of [-1,1])cylinder(rubber,sign*.173,0,0,.026,.148,Math.PI/2);
   box(steel,0,-.76,0,.28,.05,.22);
   box(amber,0,-.71,0,.12,.065,.09);
   break;
  case 'shovel':
   cylinder(rubber,0,0,0,.019,.168,Math.PI/2);
   for(const sign of [-1,1])cylinder(amber,sign*.038,-.062,0,.013,.149,sign*.54);
   cylinder(wood,0,-.515,0,.018,.8);
   cylinder(rubber,0,-.33,0,.022,.23);
   cylinder(steel,0,-.91,0,.024,.18);
   box(steel,0,-1.052,0,.214,.276,.014,-.15);
   for(const sign of [-1,1])box(steel,sign*.104,-1.039,.02,.012,.248,.041,-.15);
   box(edge,0,-1.19,.021,.214,.024,.015,-.15);
   break;
  case 'plant':
   cylinder(wood,0,-.127,0,.017,.408);
   cylinder(steel,0,-.29,0,.021,.09);
   box(steel,0,-.388,0,.094,.145,.019,-.14);
   box(edge,0,-.455,.01,.095,.025,.02,-.14);
   break;
  case 'hammer':
   cylinder(wood,0,.091,0,.017,.34);
   cylinder(rubber,0,-.006,0,.021,.14);
   box(steel,0,.247,0,.052,.059,.172);
   box(edge,0,.247,-.087,.058,.063,.018);
   break;
  case 'chop':
   cylinder(wood,0,.216,0,.021,.845);
   cylinder(rubber,0,-.118,0,.024,.17);
   box(steel,0,.574,0,.064,.109,.131);
   add(new THREE.CylinderGeometry(1,.57,.142,4).scale(.044,1,.122),steel,0,.574,-.116,-Math.PI/2);
   box(edge,0,.574,-.184,.011,.233,.015);
   break;
 }
 const geo=mergeGeometries(pieces);
 const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.65}));
 mesh.name='builder-'+name;mesh.userData.ownedGeometry=true;
 mesh.castShadow=mesh.receiveShadow=true;mesh.raycast=()=>{};
 return mesh;
}

function kitFor(root,rig,scale,roadCrew){
 const old=kits.get(root);
 if(old&&old.head===rig.Head)return old;
 const helmet=accessory('helmet'),head=rig.Head;
 helmet.scale.setScalar(scale);
 helmet.position.copy(point(root,head)).addScaledVector(new THREE.Vector3(0,.15,-.037),scale);
 root.add(helmet);head.attach(helmet);
 const kit={helmet,head,tools:new Map(),tool:null,roadCrew};
 kits.set(root,kit);return kit;
}

export function builderAction(p,moving,allowed,distance){
 if(!allowed||distance>45||p.medicalState||p.dead||p.seat||p.weapon||p.vehicle)return null;
 if(p.maintenanceRole){
  if(moving||p.activity!=='repair')return null;
  if(p.rebuildPhase==='clear')return 'shovel';
  if(p.rebuildPhase==='foundation')return p.maintenanceRole==='lead'?'pave':'shovel';
  if(p.rebuildPhase==='frame'||p.rebuildPhase==='roof')return 'hammer';
  if(!p.roadRepair)return null;
  return p.maintenanceRole==='lead'?'shovel':'pave';
 }
 if(!p.builderRole)return null;
 return (p.activity==='haul'||!moving)&&Object.hasOwn(periods,p.activity)?p.activity:null;
}
export function stowBuilderTool(root){
 const kit=kits.get(root);
 if(kit?.tool){kit.tool.visible=false;kit.tool=null;}
 if(kit?.roadCrew)kit.helmet.visible=false;
}

// Goals use metres relative to the avatar, facing -Z. Solve to the handle,
// never to the head of the tool. A short strike and a slower recovery keep
// the hands in contact during the entire stroke, including when hauling.
export function applyBuilderPose(root,activity,seconds,roadCrew=false){
 if(roadCrew&&!activity){stowBuilderTool(root);return;}
 const rig=roomRig(root);
 if(!rig?.Head||!rig.LeftHand||!rig.RightHand)return;
 const scale=(root.userData.realistic.height||1.77)/1.77,kit=kitFor(root,rig,scale,roadCrew);
 if(!activity){stowBuilderTool(root);return;}
 let tool=kit.tools.get(activity);
 if(!tool){
  tool=accessory(activity);tool.scale.setScalar(scale);
  kit.tools.set(activity,tool);root.add(tool);
 }
 if(kit.tool!==tool){stowBuilderTool(root);kit.tool=tool;tool.visible=kit.helmet.visible=true;}
 const t=(seconds/periods[activity])%1;
 const strike=THREE.MathUtils.smoothstep(t,.29,.51)*(1-THREE.MathUtils.smoothstep(t,.58,.98));
 const arc=Math.sin(2*Math.PI*t);
 let lean=0,drop=0,turn=0;
 const grip=(side,x,y,z,dx,dy,dz)=>{
  const hand=new THREE.Vector3(x,y,z).multiplyScalar(scale).applyQuaternion(tool.quaternion).add(tool.position);
  posePropPalm(root,rig,side,hand,new THREE.Vector3(dx,dy,dz).normalize(),new THREE.Vector3(0,-1,.1).normalize(),activity!=='haul');
 };
 switch(activity){
  case 'chop':
   lean=.08+.30*strike;turn=.29-.38*strike;drop=.052*strike;
   tool.position.set(.103*(1-strike),1.46-.31*strike,-.24-.178*strike);
   tool.rotation.set(-.23-1.42*strike,.14*(1-strike),-.19*(1-strike));
   break;
  case 'hammer':
   lean=.18+.17*strike;turn=.09-.13*strike;
   tool.position.set(.17,1.36-.21*strike,-.32-.125*strike);
   tool.rotation.set(-.18-1.39*strike,0,.06);
   break;
  case 'pave':
   drop=.062+.082*strike;lean=roadCrew ? .21+.18*strike : .28+.26*strike;
   tool.position.set(0,.785/scale+.276*(1-strike),-.384);
   break;
  case 'shovel': {
   // Lower the cutting edge, lift the load, then swing towards the patch.
   const tip=THREE.MathUtils.smoothstep(t,.59,.79)*(1-THREE.MathUtils.smoothstep(t,.82,1));
   drop=.16+.14*strike;lean=.28+.14*strike;turn=-.08+.22*tip;
   tool.position.set(.13-.096*tip,1.138-.125*strike,-.224-.081*strike);
   tool.rotation.set(.85-.265*strike+.24*tip,.145+.27*tip,-.22,'YXZ');
   break;
  }
  case 'plant':
   drop=.396+.068*strike;lean=.64+.29*strike;turn=.06*arc;
   tool.position.set(.146+.05*arc,.466/scale+.133*(1-strike),-.422-.059*strike);
   tool.rotation.set(.48*(1-strike),0,.05);
   break;
  case 'haul':
   lean=.045;
   tool.position.set(0,1.115+.014*arc,-.331);
   tool.rotation.set(0,.029*arc,.023*arc);
   break;
 }
 tool.position.multiplyScalar(scale);
 if(drop)lowerWithPlantedFeet(root,rig,drop*scale);
 const back=rig.Spine1||rig.Spine2;
 avatarBoneOffset(root,back,X,-lean);
 avatarBoneOffset(root,back,Y,turn);
 avatarBoneOffset(root,rig.Head,X,.44*lean-(activity==='plant'||activity==='pave'||activity==='shovel' ? .32 : .09));
 avatarBoneOffset(root,rig.Head,Y,-turn*.67);
 if(activity==='chop'){
  grip('Left',0,-.085,0,.52,-.22,-1);
  grip('Right',0,.089,0,-.56,-.1,-1);
 }else if(activity==='shovel'){
  grip('Left',0,-.307,0,.52,-.22,-1);
  grip('Right',0,0,0,-.16,-.5,-1);
 }else if(activity==='pave'||activity==='haul'){
  const load=activity==='haul';
  for(const sign of [-1,1])grip(sign<0?'Left':'Right',sign*(load ? .237 : .173),load?-.064:0,0,-sign*.16,load ? .24 : -.5,-1);
 }else{
  grip('Right',0,0,0,-.1,-.38,-1);
  if(activity==='plant')posePropPalm(root,rig,'Left',new THREE.Vector3(-.171,.568,-.32).multiplyScalar(scale),new THREE.Vector3(0,-1,-.5).normalize(),Y);
 }
}
