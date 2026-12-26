// Presentation only. The server owns the exit, glide and landing.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {avatarBoneOffset,posePropPalm,roomRig} from './avatar_room_pose.js';

const X=new THREE.Vector3(1,0,0),Z=new THREE.Vector3(0,0,1),kits=new WeakMap();
const navy=0x172331,slate=0x36475b,orange=0xff5212,gold=0xffaf26,cream=0xfff0ce;
const cells=9,steps=6,stations=[0,.035,.09,.16,.25,.35,.47,.59,.70,.79,.87,.94,1];
const grip=(sign)=>new THREE.Vector3(sign*.302,1.655,-.207);

// Span follows an arch. Each bay has an airfoil section, inflated fabric
// between its ribs, a recessed leading-edge intake and a tapered tail.
function section(u,t,top=false,bulge=0){
 const curve=u*u,fullness=Math.sqrt(1-t)*(.46+.54*Math.sin(Math.PI*(.11+.77*t)));
 const y=-.92*curve+.16*t+.085*Math.sin(Math.PI*t);
 const fabric=(top ? .495 : -.095)+(top ? .092 : -.073)*bulge;
 return new THREE.Vector3(3.13*u,y+fullness*fabric,(t-.5)*(2.49-.56*curve)+.225*curve);
}
function wingGeometry(){
 const positions=[],colors=[],indices=[],color=new THREE.Color();
 const vertex=(v,c)=>{
  positions.push(v.x,v.y,v.z);color.setHex(c);colors.push(color.r,color.g,color.b);
 };
 const quad=(a,b,c,d,shade)=>{
  const n=positions.length/3;
  for(const p of [a,b,c,d])vertex(p,shade);
  indices.push(n,n+1,n+2,n,n+2,n+3);
 };
 for(let i=0;i<cells;i++){
  const band=Math.abs(i-4),main=[orange,orange,gold,navy,orange][band];
  const u=j=>2*(i+j/steps)/cells-1;
  for(let j=0;j<steps;j++){
   const a=u(j),b=u(j+1),f=Math.sin(Math.PI*j/steps),g=Math.sin(Math.PI*(j+1)/steps);
   const p=(t,top)=>section(a,t,top,f),q=(t,top)=>section(b,t,top,g);
   for(let k=1;k<stations.length;k++){
    const t=stations[k-1],s=stations[k];
    const stripe=k===10-band||k===9-band;
    const c=k===1||k===stations.length-1?navy:stripe?cream:main;
    quad(p(t,true),p(s,true),q(s,true),q(t,true),c);
    quad(p(t,false),q(t,false),q(s,false),p(s,false),c);
   }
   quad(p(.09,false),p(.09,true),q(.09,true),q(.09,false),0x111823);
  }
  for(const side of i===0?[0,steps]:[steps]){
   const x=u(side),edge=Math.abs(x)>.999,limit=edge?stations.length:3;
   for(let k=1;k<limit;k++){
    const t=stations[k-1],s=stations[k];
    quad(section(x,t),section(x,s),section(x,s,true),section(x,t,true),edge?navy:cream);
   }
  }
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.setIndex(indices);
 geo.computeVertexNormals();return geo;
}

function packGeometry(){
 const parts=[];
 function add(shape,c,pos,q){
  const g=shape.index?shape.toNonIndexed():shape;
  if(q)g.applyQuaternion(q);
  g.translate(pos.x,pos.y,pos.z);
  const color=new THREE.Color(c),v=new Float32Array(g.attributes.position.count*3);
  for(let i=0;i<v.length;i+=3)color.toArray(v,i);
  g.setAttribute('color',new THREE.BufferAttribute(v,3));parts.push(g);
 }
 function pad(c,w,h,d,x,y,z){
  add(new RoundedBoxGeometry(w,h,d,1,.028),c,new THREE.Vector3(x,y,z));
 }
 function web(c,w,d,...points){
  for(let i=1;i<points.length;i++){
   const a=new THREE.Vector3(...points[i-1]),b=new THREE.Vector3(...points[i]),axis=b.clone().sub(a);
   add(new THREE.BoxGeometry(w,d,axis.length()+.01),c,a.lerp(b,.5),new THREE.Quaternion().setFromUnitVectors(Z,axis.normalize()));
  }
 }
 pad(navy,.386,.541,.205,0,1.255,.148);
 pad(slate,.324,.323,.078,0,1.325,.251);
 pad(orange,.326,.105,.072,0,1.079,.246);
 pad(navy,.43,.075,.295,0,.988,0);
 pad(slate,.385,.046,.039,0,1.271,-.155);
 pad(gold,.076,.059,.046,0,1.271,-.175);
 for(const sign of [-1,1]){
  const x=sign*.14;
  web(navy,.056,.028,[x,1.037,.237],[x,1.49,.18],[x,1.53,-.075],[x,1.26,-.168],[x,.96,-.124]);
  web(orange,.028,.019,[x,1.033,.277],[x,1.46,.292]);
  web(navy,.035,.022,[x,1.42,.09],[sign*.298,1.90,-.021]);
  web(navy,.029,.022,[x,1.36,-.113],[sign*.298,1.90,-.021]);
  web(gold,.013,.012,[sign*.298,1.90,-.021],grip(sign).toArray());
  pad(gold,.136,.029,.034,...grip(sign).toArray());
  pad(cream,.054,.045,.045,sign*.298,1.90,-.021);
 }
 return mergeGeometries(parts);
}

function create(root){
 const group=new THREE.Group();group.name='Parachute';root.add(group);
 const make=(name,geo)=>{
  const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.82}));
  mesh.name=name;mesh.castShadow=mesh.receiveShadow=true;group.add(mesh);return mesh;
 };
 const wing=make('Ram-air canopy',wingGeometry()),pack=make('Parachute harness',packGeometry());
 const branches=[];
 for(const sign of [-1,1])for(const chord of [.16,.70,.94]){
  const start=new THREE.Vector3(sign*.298,1.90,-.021);
  const anchors=[1,3,5,7,9].map(n=>section(sign*n/cells,chord));
  for(const points of [anchors.slice(0,2),anchors.slice(2)])branches.push({start,points,color:chord===.94?gold:navy});
 }
 const colors=[],v=new THREE.Vector3(),fork=new THREE.Vector3(),anchor=new THREE.Vector3();
 for(const b of branches){
  const color=new THREE.Color(b.color);
  for(let i=0;i<2*(1+b.points.length);i++)colors.push(color.r,color.g,color.b);
 }
 const geo=new THREE.BufferGeometry();
 const pos=new THREE.BufferAttribute(new Float32Array(colors.length),3).setUsage(THREE.DynamicDrawUsage);
 geo.setAttribute('position',pos);geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
 geo.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,3.8,0),4.4);
 const lines=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({vertexColors:true}));
 lines.name='Parachute suspension';group.add(lines);
 for(const m of group.children){m.userData.ownedGeometry=true;m.raycast=()=>{};}
 return {group,pack,wing,updateLines(scale){
  wing.updateMatrix();
  let i=0;
  const put=p=>pos.setXYZ(i++,p.x,p.y,p.z);
  for(const b of branches){
   anchor.copy(b.start).multiplyScalar(scale).add(pack.position);
   fork.set(0,0,0);
   for(const p of b.points)fork.add(p);
   fork.multiplyScalar(1/b.points.length).applyMatrix4(wing.matrix).lerp(anchor,.54);
   put(anchor);put(fork);
   for(const p of b.points){put(fork);put(v.copy(p).applyMatrix4(wing.matrix));}
  }
  pos.needsUpdate=true;
 }};
}

export function clearParachute(root){
 const kit=kits.get(root);if(!kit)return;
 kit.group.removeFromParent();
 for(const m of kit.group.children){m.geometry.dispose();m.material.dispose();}
 kits.delete(root);
}

// Call after resetting the previous pose and sampling the idle animation.
export function applyParachute(root,state,now=performance.now()){
 let kit=kits.get(root);
 if(!kit){kit=create(root);kits.set(root,kit);}
 const age=Math.max(0,Number(state.age)||0);
 if(kit.sample!==age){kit.sample=age;kit.at=now;}
 const t=age+Math.max(0,Math.min(.13,(now-kit.at)*.001));
 const open=THREE.MathUtils.smoothstep(t,.06,.64),rise=THREE.MathUtils.smoothstep(t,0,.39);
 const u=root.userData,rig=roomRig(root),scale=u.realistic?.height/1.77||u.height||1;
 kit.pack.scale.setScalar(scale);
 if(rig)kit.pack.position.set(0,-.061,.079).multiplyScalar(scale);
 const bank=THREE.MathUtils.clamp(state.turn||0,-1,1)*open;
 const wing=kit.wing,sway=Math.sin(t*1.41);
 wing.position.set(.085*sway+.27*bank,2.60+2.42*rise+.036*Math.sin(t*2.7),.28*(1-open)-.055);
 wing.scale.set(.105+.895*open,.27+.73*open,.18+.82*open);
 wing.rotation.set(.04*Math.sin(t*1.82),0,.022*sway-.143*bank);
 kit.updateLines(scale);
 avatarBoneOffset(root,rig?.Spine1,X,.085);
 for(const [i,side] of ['Left','Right'].entries()){
  const sign=i===0?-1:1;
  avatarBoneOffset(root,rig?.[side+'UpLeg']||u.legs?.[i],X,.85+.092*sign*sway);
  avatarBoneOffset(root,rig?.[side+'Leg']||u.knees?.[i],X,-1.05-.068*sign*sway);
  posePropPalm(root,rig,side,grip(sign).multiplyScalar(scale).add(kit.pack.position),
   new THREE.Vector3(-sign*.26,.56,-1).normalize(),new THREE.Vector3(0,.82,.57).normalize(),1);
 }
}
