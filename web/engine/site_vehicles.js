import {CurvedImpacts,meshSources} from './curved_impact.js';
// Fixed machines on the original building parcel. The server owns their
// surveyed parking positions and task clock. Only moving assemblies need
// separate draws. Local -Z is the cab end and Y=0 is the support plane.
import * as THREE from 'three';
import {tintStructure} from './structure_damage.js';
import {vehicleBatch} from './vehicle_batch.js';

const {PI,sin,cos,hypot}=Math,H=PI/2,flat=[0,0,0],axle=[0,0,H];
const black=0x1d2125,slate=0x34404b,steel=0x89949c,bright=0xd6e0e0,
 yellow=0xf5ab16,orange=0xfd6917,glass=0x25445a,cream=0xfff9e6,red=0xcd3529;
const block=new THREE.BoxGeometry(),cylinder=new THREE.CylinderGeometry(1,1,1,16),
 tire=new THREE.LatheGeometry([[.25,-.145],[.38,-.16],[.456,-.13],[.456,.13],[.38,.16],[.25,.145]]
  .map(p=>new THREE.Vector2(...p)),24);
const phase=(f,start,end)=>THREE.MathUtils.smoothstep(f,start,end);
function group(parent,name,x=0,y=0,z=0){
 const node=new THREE.Group();node.name=name;node.position.set(x,y,z);parent.add(node);return node;
}
function builder(material){
 const {part,finish}=vehicleBatch();
 const box=(g,c,x,y,z,w,h,d,r=flat,shape=block)=>part(g,material,shape,c,[x,y,z],[w,h,d],r);
 const rod=(g,c,x,y,z,r,h,rot)=>box(g,c,x,y,z,r,h,r,rot,cylinder);
 return {box,rod,finish};
}

function chassis(root,{box,rod},crane){
 const color=crane?yellow:orange,L=crane?4:3.65,front=-L+.96;
 box(root,black,0,.652,0,1.58,.44,2*L-.12);
 box(root,slate,0,1.077,0,2.25,.18,2*L-.06);
 box(root,color,0,1.49,front,2.34,.69,1.84);
 box(root,glass,0,2.3,front,2.286,.99,1.80);
 box(root,color,0,2.858,front,2.336,.146,1.88);
 box(root,black,0,1.806,front,2.35,.067,1.87);
 box(root,color,0,2.32,front+.871,2.31,.963,.107);
 box(root,black,0,1.24,-L+.04,1.65,.685,.08);
 box(root,slate,0,.589,-L+.187,2.41,.481,.376);
 for(let i=0;i<5;i++)box(root,i===4?bright:slate,0,.968+i*.135,-L,1.501,.059,.02);
 for(const side of [-1,1]){
  const x=side*1.14;
  for(const z of [-.835,.41])box(root,color,x,2.31,front+z,.086,.989,.109);
  box(root,bright,x,2.706,front-.22,.031,.042,1.027);
  box(root,black,x,2.244,front-.691,.167,.414,.157);
  box(root,black,x,1.688,front+.279,.089,.057,.266);
  box(root,black,side*.859,2.967,front,.248,.078,.256);
  rod(root,orange,side*.859,3.073,front,.104,.161);
  box(root,bright,side*.92,.618,-L+.006,.451,.212,.025);
  box(root,orange,side*.92,.799,-L+.006,.411,.061,.025);
  box(root,color,x,1.08,1.054,.116,.153,2*L-2.25);
  box(root,slate,side*.857,.648,-.58,.637,.59,1.976);
  for(const z of [-1.04,-.118]){
   box(root,steel,side*1.182,.663,z,.027,.497,.88);
   box(root,black,side*1.20,.756,z,.011,.061,.214);
  }
  for(const z of [-L+1.528,1.268,2.441]){
   rod(root,black,side*.963,.456,z,.446,.379,axle);
   box(root,black,side*1.01,.456,z,1,1,1,axle,tire);
   rod(root,bright,side*1.154,.456,z,.257,.056,axle);
   rod(root,slate,side*1.192,.456,z,.117,.048,axle);
   for(let j=0;j<6;j++)rod(root,black,side*1.18,.456+.187*sin(j*PI/3),z+.187*cos(j*PI/3),.038,.017,axle);
   box(root,black,side*1.01,.982,z,.409,.092,1.151);
  }
  box(root,black,side*.99,.554,2.983,.427,.72,.041);
  box(root,red,side*.927,.866,L-.017,.384,.172,.07);
  box(root,bright,side*.927,.904,L+.018,.301,.045,.009);
 }
 box(root,slate,0,.58,L-.146,2.341,.225,.282);
 for(let i=-5;i<=5;i++)box(root,i%2?red:cream,i*.19,.58,L+.002,.174,.19,.014,[0,0,.28]);
}

function mixerBody(root,b){
 const {box,rod}=b;
 const drum=group(root,'mixer-drum',0,2.286,.715);
 drum.rotation.x=H-.16;
 // Rotate about the inclined cylinder axis, including its stiffening rings.
 const shell=new THREE.LatheGeometry([[.17,-2.262],[.82,-2.004],[1.022,-1.62],[1.077,-1.36],
  [1.077,.38],[.484,1.837],[.484,2.136],[.418,2.136],[.418,1.88]].map(p=>new THREE.Vector2(...p)),32);
 box(drum,cream,0,0,0,1,1,1,flat,shell);
 // Twist a narrow surface strip around the barrel. Follow the taper
 // and keep the three stripes in the same draw as the rotating shell.
 const radius=y=>1.077-Math.max(0,y-.38)*.593/1.457;
 const profile=Array.from({length:34},(_,i)=>{
  const y=-1.228+i*.074;
  return new THREE.Vector2(radius(y)+.011,y);
 });
 const stripe=new THREE.LatheGeometry(profile,6,-.274,.548);
 const v=new THREE.Vector3(),axis=new THREE.Vector3(0,1,0);
 for(const attr of [stripe.attributes.position,stripe.attributes.normal]){
  for(let i=0;i<attr.count;i++){
   v.fromBufferAttribute(attr,i).applyAxisAngle(axis,(profile[i%profile.length].y+1.228)*1.17);
   attr.setXYZ(i,v.x,v.y,v.z);
  }
 }
 for(let i=0;i<3;i++)box(drum,orange,0,0,0,1,1,1,[0,i*PI*2/3,0],stripe);
 for(const y of [-1.228,.218,1.236]){
  const band=new THREE.LatheGeometry([-.044,.044].map(t=>new THREE.Vector2(radius(y+t)+.021,t)),32);
  box(drum,steel,0,y,0,1,1,1,flat,band);
 }
 rod(drum,steel,0,2.043,0,.493,.088);
 box(root,steel,0,1.744,-1.414,1.109,1.154,.39);
 for(const side of [-1,1]){
  box(root,orange,side*.754,1.618,2.509,.171,1.098,.494,[-.164,0,0]);
  box(root,slate,side*.61,2.41,3.158,.085,2.505,.094);
  box(root,orange,side*.754,2.172,2.583,.277,.319,.404);
 }
 for(let i=0;i<8;i++)box(root,steel,-.885,1.305+i*.295,3.192,.612,.059,.092);
 box(root,slate,-1.168,2.399,3.158,.079,2.478,.094);
 box(root,steel,0,3.157,3.049,.628,.766,.559);
 box(root,orange,0,3.515,3.049,1.211,.361,.933);
 box(root,black,0,3.697,3.049,1.049,.016,.819);
 // Open chute above the grout skip, pointed away from the work path.
 const chute=group(root,'mixer-chute',0,2.023,2.919);
 chute.rotation.y=.35;
 box(chute,slate,0,-.565,1.392,.482,.065,3.002,[.387,0,0]);
 for(const s of [-1,1])box(chute,steel,s*.244,-.49,1.392,.044,.194,3.003,[.387,0,0]);
 box(root,slate,.9,.279,5.6,1.583,.558,1.59);
 box(root,orange,.9,.57,5.6,1.619,.081,1.624);
 box(root,0x737371,.9,.618,5.6,1.481,.04,1.492);
 const pour=group(chute,'concrete-stream');
 box(pour,0x8e8b81,0,-.459,1.402,.328,.085,3.002,[.387,0,0]);
 rod(pour,0x89857e,0,-1.206,2.793,.135,.365);
 // Derive rotation from the stage clock so missing workers pause the
 // drum in place, and the next pour starts without a backwards jump.
 return (f,running)=>{
  drum.rotation.y=f*10*PI;
  pour.visible=running&&f>.12&&f<.83;
 };
}

function craneBody(root,b){
 const {box,rod}=b;
 for(const z of [-2.35,2.8]){
  box(root,black,0,1.191,z,4.758,.225,.36);
  for(const s of [-1,1]){
   const x=s*2.347;
   box(root,yellow,x,1.076,z,.332,1.014,.343);
   for(let i=0;i<3;i++)box(root,black,x,.802+i*.264,z,.344,.119,.356,[0,0,.24]);
   rod(root,bright,x,.406,z,.10,.576);
   box(root,black,x,.069,z,.505,.138,.52);
  }
 }
 rod(root,black,0,1.304,1.1,.881,.28);
 const turret=group(root,'crane-turret',0,1.454,1.1);
 box(turret,yellow,0,.173,-.188,2.184,.362,2.976);
 for(let i=0;i<4;i++)box(turret,i===3?yellow:slate,0,.468+i*.231,-1.153,2.158,.211,.912);
 box(turret,black,.819,1.144,.269,.892,1.608,1.443);
 box(turret,glass,.819,1.342,.359,.913,1.138,1.336);
 box(turret,yellow,.819,1.968,.359,.953,.098,1.397);
 box(turret,yellow,.819,.617,.313,.937,.392,1.44);
 for(const z of [-.266,.923])box(turret,slate,.819,1.34,z,.928,1.167,.073);
 rod(turret,steel,0,.831,0,.237,1.232,axle);
 const boom=group(turret,'boom',0,.831,0);
 const sections=[];
 for(let i=0;i<5;i++){
  const w=.686-i*.092;
  const section=group(boom,'telescope-'+i);
  box(section,i%2?steel:yellow,0,0,2.934,w,w,5.868);
  box(section,black,0,0,5.77,w+.037,w+.037,.208);
  sections.push(section);
 }
 const limit=sections.at(-1);
 rod(limit,black,0,0,5.868,.276,.478,axle);
 rod(limit,steel,0,0,5.868,.166,.514,axle);
 const cable=group(turret,'hoist-cable');
 for(const s of [-1,1])rod(cable,black,s*.104,-.5,0,.017,1);
 const hook=group(turret,'hoist-block');
 box(hook,yellow,0,0,0,.421,.319,.318);
 for(const s of [-1,1])box(hook,black,s*.095,0,0,.082,.326,.321,[0,0,.347]);
 const load=group(hook,'steel-bundle');
 for(const s of [-1,1])rod(load,black,s*.473,-.587,0,.024,1.495,[0,0,s*.69]);
 // Pallet of shuttering rails at the pickup point. The suspended load
 // is a separate bundle and leaves the hook during the handover.
 for(const s of [-1,1])box(root,0x885738,.5+s*.91,.085,5.45,.161,.165,1.179);
 for(let i=0;i<4;i++){
  box(root,steel,.5,.224,5.013+i*.287,2.704,.126,.221);
  box(load,slate,0,-1.234,-.265+i*.177,2.524,.219,.149);
  box(load,bright,0,-1.12,-.265+i*.177,2.541,.037,.155);
 }
 for(const s of [-1,1])box(load,orange,.91*s,-1.223,0,.119,.31,.769);
 const pickup=hypot(.5,4.35),home=Math.atan2(.5,4.35);
 return f=>{
  // The winch lifts above the frame before slewing. Match the upper
  // pulley analytically to the cable so no line detaches while extending.
  const turn=phase(f,.32,.49)-phase(f,.73,.92);
  const reach=pickup+(hypot(5.95,9.6)-pickup)*turn;
  const lift=phase(f,.09,.316)-phase(f,.93,1);
  const hookY=1.663+lift*22.2-(phase(f,.514,.609)-phase(f,.656,.719))*.69;
  // Clear the south frame edge at z=24.97 even at full extension.
  const rise=24.56;
  const len=hypot(reach,rise);
  turret.rotation.y=home+(Math.atan2(5.95,9.6)-home)*turn;
  boom.rotation.x=-Math.atan2(rise,reach);
  for(let i=1;i<5;i++)sections[i].position.z=(len-5.868)*i/4;
  cable.position.set(0,.831+rise,reach);cable.scale.y=1.454+.831+rise-hookY;
  hook.position.set(0,hookY-1.454,reach);
  load.visible=f>=.072&&f<.647;
 };
}

// Fragments use the original machine pose in the surveyed parking bay.
// Build one extra batch only after a collapse, with no suspended boom,
// spinning drum or collision-sized wreck left in the builders' path.
function breakdown(parent,machine,material,crane){
 const pile=group(parent,machine.name+' debris');
 pile.position.copy(machine.position);pile.rotation.copy(machine.rotation);
 const b=builder(material);
 let seed=crane?187:401;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 for(let i=0;i<32;i++){
  const beam=i%4===0,c=i%5?i%3?slate:black:crane?0x9d6c18:0x9b4421;
  b.box(pile,c,(rand()-.5)*3,.04+rand()*.1,(rand()-.5)*8.3,
   beam?.17:.2+rand()*.66,.07+.08*rand(),beam?2.45:.25+rand()*.55,
   [rand()*.15-.07,rand()*1.7-.85,rand()*.48-.24]);
 }
 for(const s of [-1,1]){
  const z=(rand()-.5)*5;
  b.box(pile,black,1.35*s,.134,z,1,1,1,flat,tire);
  b.rod(pile,slate,1.35*s,.14,z,.252,.166);
 }
 b.finish();
 return pile;
}

export function createSiteVehicles(parent,equipment=[]){
 const material=new THREE.MeshStandardMaterial({name:'Construction fleet',roughness:.5,metalness:.18,vertexColors:true});
 const b=builder(material),animate=[],impacts=new CurvedImpacts();
 const root=group(parent,'Construction fleet');
 for(const row of equipment){
  if(row.kind!=='crane'&&row.kind!=='mixer')continue;
  const machine=group(root,row.kind,...row.position);
  machine.rotation.y=row.yaw;
  const crane=row.kind==='crane';
  chassis(machine,b,crane);
  animate.push({machine,crane,run:crane?craneBody(machine,b):mixerBody(machine,b),
   id:crane?'site-equipment:0':'site-equipment:3',hp:100});
 }
 b.finish();
 const update=(_time,visible=true,work={})=>{
  root.visible=visible;
  if(!visible)return;
  const incomplete=work?.stage<work?.total;
  const f=incomplete?THREE.MathUtils.clamp(work?.progress||0,0,1):0;
  for(const entry of animate)if(entry.hp)entry.run(f,incomplete&&work.active);
 };
 update(0);
 return {root,update,setDamage(damage={},fractures={}){
  for(const entry of animate){
   const hp=damage[entry.id]??100;
   if(hp===entry.hp){if(!hp)impacts.delete(entry.id);continue;}
   entry.hp=hp;
   entry.machine.visible=hp>0;
   tintStructure(entry.machine,hp||100);
   if(!hp)entry.pile??=breakdown(root,entry.machine,material,entry.crane);
   if(entry.pile)entry.pile.visible=!hp;
   impacts.set(entry.id,entry.machine,meshSources(entry.machine),fractures[entry.id],hp,.22,.6);
  }
 },dispose(){
  impacts.clear();root.removeFromParent();root.traverse(o=>o.geometry?.dispose());material.dispose();
 }};
}
