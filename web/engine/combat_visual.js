import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {poseHand} from './avatar_hands.js';

// Original display props. Bake trim, highlights and inset panels into vertex
// colours during load. Hands and inventory previews reuse the same meshes.
function parts(){
 const pieces=[];
 function add(geo,color,p,rx=0,ry=0,rz=0){
  if(geo.index)geo=geo.toNonIndexed();
  geo.deleteAttribute('uv');
  geo.rotateX(rx);geo.rotateY(ry);geo.rotateZ(rz);geo.translate(...p);
  const c=new THREE.Color(color),n=geo.attributes.position.count,data=new Float32Array(3*n);
  for(let i=0;i<n;i++)c.toArray(data,i*3);
  geo.setAttribute('color',new THREE.BufferAttribute(data,3));pieces.push(geo);
 }
 function box(p,size,c,r=.003,rx=0,ry=0,rz=0){
  add(r?new RoundedBoxGeometry(...size,1,r):new THREE.BoxGeometry(...size),c,p,rx,ry,rz);
 }
 function barrel(p,r,l,c,r2=r,sides=24){
  add(new THREE.CylinderGeometry(r,r2,l,sides),c,p,-Math.PI/2);
 }
 function oval(p,size,c,rx=0){
  add(new THREE.SphereGeometry(1,14,9).scale(...size),c,p,rx);
 }
 function bake(parent,metalness=.1,roughness=.65){
  if(!pieces.length)return;
  const geometry=mergeGeometries(pieces);
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,metalness,roughness}));
  mesh.frustumCulled=false;mesh.raycast=()=>{};parent.add(mesh);
 }
 return {box,barrel,oval,bake};
}

const steel=0x465059,black=0x192129,rubber=0x22252a,edge=0x899097,amber=0xf5a836;
export function buildCombatProp(id){
 const group=new THREE.Group(),hard=parts(),soft=parts();
 const {box,barrel}=hard;
 if(id==='shotgun'){
  group.name='Mistral • shotgun';
  group.userData.front=[0,.042,-.78];
  group.userData.grips={right:[.028,-.056,.019],left:[-.008,-.049,-.297]};
  // A warm stained stock, wrapped fore-end and graphite housings.
  soft.box([0,-.044,.207],[.058,.107,.18],0x754533,.024,-.065);
  soft.box([0,-.028,.105],[.054,.065,.132],0x87523b,.018,.25);
  soft.box([0,-.05,.299],[.061,.12,.028],rubber,.01,-.065);
  soft.box([0,-.05,.283],[.06,.112,.006],0xb18a63,.002,-.065);
  soft.box([0,-.055,.019],[.047,.138,.059],0x673c32,.012,-.32);
  for(const s of [-1,1]){
   soft.box([s*.029,-.032,.209],[.002,.027,.123],0x935e40,0,-.065);
   soft.box([s*.0293,-.055,.20],[.002,.003,.149],0x623728,0,-.065);
   soft.box([s*.0293,-.066,.214],[.002,.002,.122],0x663527,0,-.065);
  }
  box([0,.015,-.054],[.064,.095,.229],steel,.012);
  box([0,.058,-.05],[.049,.021,.22],black,.006);
  box([0,-.039,-.049],[.019,.009,.071],black,.002);
  box([0,-.023,-.082],[.02,.04,.01],black,.004,-.3);
  for(const s of [-1,1]){
   box([s*.032,.029,-.081],[.004,.036,.105],black,.002);
   box([s*.035,.03,-.065],[.004,.025,.063],edge,.002);
   box([s*.033,-.006,-.007],[.003,.004,.099],0xcba977,0);
   for(const z of [-.143,.031])hard.oval([s*.032,.006,z],[.003,.006,.006],edge);
  }
  barrel([0,.042,-.464],.022,.608,steel);
  barrel([0,-.004,-.406],.017,.49,black);
  barrel([0,.042,-.754],.025,.045,black);
  barrel([0,.042,-.777],.018,.002,0x040608);
  barrel([0,-.004,-.643],.02,.029,steel);
  box([0,.065,-.457],[.013,.009,.587],black,.002);
  box([0,.073,-.726],[.006,.007,.031],amber,.001);
  box([0,.019,-.602],[.038,.077,.022],black,.008);
  soft.box([0,-.004,-.305],[.073,.067,.216],0x805038,.018);
  for(let k=0;k<12;k++)soft.box([0,-.008,-.222-.015*k],[.077,.065,.008],0x553327,.004);
 }else if(id==='launcher'){
  group.name='Kestrel • launcher';
  group.userData.front=[0,.051,-.728];
  group.userData.grips={right:[.029,-.081,-.025],left:[-.012,-.062,-.281]};
  const olive=0x59644b,pale=0x798568;
  barrel([0,.051,-.21],.081,.899,olive);
  barrel([0,.051,-.655],.092,.119,pale,.081);
  barrel([0,.051,-.705],.098,.041,black);
  barrel([0,.051,-.726],.081,.004,0x090d11);
  barrel([0,.051,.23],.101,.049,rubber,.113);
  barrel([0,.051,.18],.082,.041,amber);
  for(const z of [.129,-.158,-.398,-.573])barrel([0,.051,z],.086,.034,black);
  for(const z of [-.439,-.48])barrel([0,.051,z],.082,.015,amber);
  for(const s of [-1,1]){
   box([s*.082,.046,-.016],[.012,.067,.197],steel,.005);
   box([s*.089,.045,-.038],[.003,.042,.118],black,0);
   for(let i=0;i<5;i++)box([s*.091,.047,-.077+.017*i],[.002,.023,.005],i===0?amber:edge,0,.24);
   for(const z of [-.105,.073])hard.oval([s*.089,.052,z],[.004,.006,.006],edge);
   box([s*.078,.045,-.296],[.012,.056,.195],pale,.004);
   for(let i=0;i<6;i++)box([s*.085,.042,-.36+.023*i],[.004,.033,.011],black,.002,-.24);
  }
  box([0,-.026,-.074],[.078,.047,.171],black,.008);
  soft.box([0,-.095,-.024],[.054,.131,.06],rubber,.012,-.21);
  soft.box([0,-.019,-.286],[.105,.067,.172],rubber,.02);
  soft.box([0,-.02,.128],[.087,.053,.155],rubber,.014);
  box([-.045,.126,-.142],[.072,.048,.193],black,.009);
  barrel([-.055,.163,-.137],.033,.207,steel);
  for(const z of [-.214,-.036])barrel([-.055,.163,z],.038,.038,rubber);
  barrel([-.055,.163,-.016],.028,.004,0x20647c);
  barrel([-.055,.163,-.053],.039,.008,amber);
 }else throw Error('Unknown combat display prop');
 hard.bake(group,.48,.41);soft.bake(group,.05,.79);return group;
}

const sat=x=>Math.max(0,Math.min(1,x));
function ease(x){x=sat(x);return x*x*(3-2*x);}
export function meleePhase(kind,age){
 const kick=kind==='kick',duration=kick?.72:.38;
 if((!kick&&kind!=='punch')||!Number.isFinite(age)||age<0||age>=duration)return null;
 const t=age/duration,peak=kick?.43:.37;
 const lift=ease(t/(kick?.24:.17))*(1-ease((t-.59)/.41));
 const strike=ease((t-(kick?.24:.13))/(kick?.19:.24))*(1-ease((t-peak)/(kick?.28:.34)));
 return {lift,strike,kick,t};
}

export function createMeleeView(hands={}){
 const group=new THREE.Group();group.name='Melee view';group.visible=false;
 const fists=[-1,1].map(sign=>{
  const side=sign<0?'left':'right',fist=new THREE.Group(),glove=parts();
  if(hands[side]){
   // Pose all five finger chains before applying wrist motion.
   const skin=poseHand(hands[side],side,[0,0,0],[0,0,-1],{normal:[-sign,.04,0],curl:[1.34,1.51,.94]});
   skin.scale.setScalar(1.05);fist.add(skin);
  }else{
   glove.oval([0,0,-.055],[.05,.057,.073],0x333943);
   glove.oval([-sign*.037,.014,-.055],[.022,.034,.044],0x242a34);
   for(let j=0;j<4;j++)glove.oval([sign*.008,.038-j*.024,-.111],[.031,.016,.024],0x444a50);
  }
  glove.barrel([0,0,.021],.039,.056,0x242930,.046);
  glove.barrel([0,0,.04],.048,.008,0x697077);glove.bake(fist);
  const arm=new THREE.Group(),jacket=parts();
  jacket.barrel([0,0,.5],.045,1,0x373f4a,.074,16);
  // Soft, slightly oblique fabric folds above the cuff.
  for(const z of [.14,.27,.54,.79]){
   const radius=.046+.03*z;
   jacket.oval([0,0,z],[radius+.002,radius+.004,.058],0x383e48,sign*.36);
  }
  jacket.bake(arm);group.add(fist,arm);
  return {fist,arm,sign};
 });
 const boot=new THREE.Group(),shoe=parts(),shin=new THREE.Group(),pants=parts();
 shoe.box([0,-.042,-.05],[.119,.053,.291],0x161b22,.022);
 shoe.box([0,-.004,-.051],[.113,.088,.273],0x393e45,.04);
 shoe.box([0,.045,.008],[.114,.14,.135],0x303640,.03);
 for(let i=0;i<5;i++)shoe.box([0,.038+.01*i,-.102+.014*i],[.075,.008,.007],0x9c9b93,0,0,.10*(i%2?1:-1));
 shoe.bake(boot);pants.barrel([0,0,.5],.071,1,0x313844,.101);pants.barrel([0,0,.14],.081,.107,0x232b34);pants.bake(shin);
 group.add(boot,shin);return {group,fists,boot,shin};
}
const forward=new THREE.Vector3(0,0,1),reach=new THREE.Vector3();
function sleeve(mesh,start,x,y,z){
 reach.set(x,y,z).sub(start);mesh.position.copy(start);
 mesh.scale.z=reach.length();mesh.quaternion.setFromUnitVectors(forward,reach.normalize());
}
export function stepMeleeView(rig,kind,age,first,right=true){
 const pose=meleePhase(kind,age);
 rig.group.visible=!!(first&&pose);if(!rig.group.visible)return;
 const {lift,strike,kick}=pose;
 for(const {fist,arm,sign} of rig.fists){
  const extend=!kick&&sign===(right?1:-1)?strike:0;
  fist.position.set(sign*(.245-.042*lift-.117*extend),-.41+.303*lift+.028*extend,-.346-.047*lift-.235*extend);
  fist.rotation.set(.43+.15*extend,sign*(.34+.23*extend),sign*(.08+1.16*extend));
  sleeve(arm,fist.position,sign*.314,-.34,-.057);
 }
 rig.boot.visible=rig.shin.visible=kick;
 if(kick){
  rig.boot.position.set(.126-.096*strike,-.94+.49*lift+.285*strike,-.36-.21*lift-.34*strike);
  rig.boot.rotation.set(.75+.82*strike,-.08,-.14);
  sleeve(rig.shin,rig.boot.position,.164,-.61,-.23);
 }
}
