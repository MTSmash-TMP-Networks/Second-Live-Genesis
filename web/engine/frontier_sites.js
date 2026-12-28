import {collapseSections,setStructuralCuts,restoreCuts,shedSections,stopSections} from './structure_fracture.js';
import {CurvedImpacts,meshSources} from './curved_impact.js';
import catalog from './frontier_sites.json' with { type: 'json' };
import {exposedCore} from './harbor_fracture.js';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const PI=Math.PI,HALF=PI/2,BLACK=0x172129,STEEL=0x72838a,TRIM=0x394751;
const GLASS=0x21435a,ICE=0xeff4ee,RED=0xcf342a,GOLD=0xffbc27,NAVY=0x123353;
const OLIVE=0x697051,ARMY=0x454d39,KHAKI=0xb9b295;

// All fixed details of a building set / airframe share one vertex-colour draw.
// Parts are built in local metres. Only the spinning assemblies get a pivot.
function batch(){
 const parts=[];let vertices=0;
 function paint(g,c,x=0,y=0,z=0){
  if(g.index)g=g.toNonIndexed();
  g.deleteAttribute('uv');
  const color=new THREE.Color(c),colors=new Float32Array(g.attributes.position.count*3);
  for(let i=0;i<colors.length;i+=3)color.toArray(colors,i);
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));
  vertices+=g.attributes.position.count;
  parts.push(g.translate(x,y,z));
 }
 function box(x,y,z,w,h,d,c,rx=0,ry=0,rz=0){
  paint(new THREE.BoxGeometry(w,h,d).rotateX(rx).rotateY(ry).rotateZ(rz),c,x,y,z);
 }
 function strut(p,q,r,c,end=r,n=8){
  const a=new THREE.Vector3(...p),b=new THREE.Vector3(...q),v=b.clone().sub(a);
  const g=new THREE.CylinderGeometry(end,r,v.length(),n);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize()));
  paint(g,c,...a.lerp(b,.5).toArray());
 }
 function mesh(name,emissive=false){
  const geom=mergeGeometries(parts);
  for(const g of parts)g.dispose();
  const mat=emissive?new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false})
    :new THREE.MeshStandardMaterial({vertexColors:true,roughness:.71,metalness:.09});
  const m=new THREE.Mesh(geom,mat);m.name=name;m.castShadow=!emissive;m.receiveShadow=!emissive;
  return m;
 }
 return {box,strut,paint,mesh,get count(){return vertices;}};
}

// Elliptical sections [longitudinal z, centre y, half width, half height].
// Cut the cabin glass and the livery into the shell so the colours wrap
// around curved surfaces without overlapping decal planes.
function shell(b,stations,finish){
 const steps=24,pos=[],colors=[],faces=[];
 for(const [i,[z,y,r,h]] of stations.entries()){
  for(let j=0;j<steps;j++){
   const a=j*2*PI/steps;
   pos.push(Math.cos(a)*r,y+h*Math.sin(a),z);
   if(i===stations.length-1)continue;
   const u=i*steps+j,v=i*steps+(j+1)%steps;
   faces.push(u,v,u+steps,v,v+steps,u+steps);
   const c=new THREE.Color(finish(i,j,Math.sin(a+PI/steps)));
   for(let k=0;k<6;k++)colors.push(c.r,c.g,c.b);
  }
 }
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
 g.setIndex(faces);g.computeVertexNormals();
 const outer=g.toNonIndexed();
 b.paint(outer,ICE);
 outer.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
}
function fin(b,outline,c,thickness=.11){
 const shape=new THREE.Shape(outline.map(([z,y])=>new THREE.Vector2(-z,y)));
 const g=new THREE.ExtrudeGeometry(shape,{depth:thickness,bevelEnabled:false});
 b.paint(g.translate(0,0,-thickness/2).rotateY(HALF),c);
}
function wing(b,y,z,span,chord){
 // A tapered section with a rounded leading edge and a sharp trailing edge.
 const curve=[[.53,0],[.19,.041],[-.21,.067],[-.44,.044],[-.5,0],[-.42,-.036],[.08,-.027]];
 const g=new THREE.ExtrudeGeometry(new THREE.Shape(curve.map(([a,h])=>new THREE.Vector2(-a*chord,h*chord))),{depth:span,bevelEnabled:false});
 g.translate(0,0,-span/2).rotateY(HALF);
 const p=g.attributes.position;
 for(let i=0;i<p.count;i++){
  const t=Math.abs(p.getX(i))*2/span;
  p.setZ(i,p.getZ(i)*(1-.28*t*t)+.18*t*t);
  p.setY(i,p.getY(i)+.026*Math.abs(p.getX(i)));
 }
 g.computeVertexNormals();b.paint(g,ICE,0,y,z);
}
function plane(root){
 const b=batch(),prop=batch();
 shell(b,[[-3.14,1.14,0,0],[-3.06,1.14,.42,.36],[-2.8,1.15,.52,.45],[-1.55,1.17,.54,.48],
  [-1.43,1.18,.55,.49],[-.86,1.32,.63,.66],[-.78,1.32,.65,.66],[-.02,1.32,.65,.65],
  [.075,1.32,.65,.65],[.74,1.32,.56,.52],[1.1,1.31,.45,.39],[2.98,1.34,.14,.15],[3.58,1.38,0,0]],
  (i,j,s)=>i<2?RED:i===4&&s>.22?GLASS:(i===6||i===8)&&s>.04&&s<.93?GLASS:
   s<-.48?NAVY:s<-.24?RED:ICE);
 wing(b,2.01,-.56,10.6,1.64);
 wing(b,1.32,2.94,3.54,.99);
 fin(b,[[2.15,1.38],[3.0,2.5],[3.49,2.5],[3.55,1.34]],RED);
 fin(b,[[3,2.5],[3.08,2.63],[3.48,2.63],[3.49,2.5]],NAVY);
 for(const side of [-1,1]){
  const x=side*1.03;
  b.box(side*5.26,2.16,-.37,.082,.11,1.05,side>0?0x2aae6b:RED);
  b.strut([side*.42,.94,.06],[side*3.47,2.064,-.68],.04,ICE);
  b.strut([side*.3,.85,.23],[x,.22,.46],.065,STEEL);
  b.strut([side*.38,1.55,-1.47],[side*.48,1.96,-.84],.033,ICE);
  b.box(side*.656,1.29,-.13,.037,.046,.16,STEEL);
  // Aileron hinge seams and cowling exhausts.
  b.box(side*3.94,2.127,.067,2.36,.017,.024,STEEL,0,0,.026*side);
  b.strut([side*.415,.87,-2.62],[side*.49,.61,-2.44],.052,TRIM);
  b.box(side*.145,1.14,-3.11,.16,.08,.026,BLACK);
  b.strut([side*.44,1.24,-2.62],[side*.57,1.24,-2.65],.055,TRIM);
  prop.box(0,side*.44,0,.117,.75,.057,BLACK,0,.24);
  prop.box(0,side*.849,0,.117,.07,.057,GOLD,0,.24);
 }
 for(const [x,z,r] of [[-1.03,.46,.22],[1.03,.46,.22],[0,-2.22,.184]]){
  if(x===0)b.strut([0,.78,-2.13],[0,r,z],.05,STEEL);
  b.strut([x-.087,r,z],[x+.087,r,z],r,BLACK,r,18);
  b.strut([x-.091,r,z],[x+.091,r,z],r*.56,STEEL,r*.56,14);
  b.strut([x-.096,r,z],[x+.096,r,z],r*.23,ICE);
 }
 b.strut([0,1.14,-3.03],[0,1.14,-3.41],.174,RED,.02,16);
 const rotor=prop.mesh('Propeller');rotor.position.set(0,1.14,-3.19);
 root.add(b.mesh('Sportflugzeug'),rotor);
 return angle=>{rotor.rotation.z=angle*3.8+.41;};
}

function helicopter(root){
 const b=batch(),main=batch(),tail=batch();
 shell(b,[[-2.52,1.27,0,0],[-2.45,1.26,.4,.32],[-2.18,1.34,.72,.69],[-1.44,1.44,.92,.966],
  [-1.31,1.44,.934,.966],[-.49,1.43,.95,.97],[-.35,1.43,.95,.97],[.57,1.42,.95,.93],
  [.69,1.42,.95,.92],[1.49,1.44,.86,.87],[2.05,1.51,.64,.71],[2.65,1.61,.39,.39],
  [5.06,1.81,.246,.246],[5.35,1.84,.22,.22],[7.38,2,.122,.14],[7.53,2,0,0]],
  (i,j,s)=>i<=2&&s>-.41&&s<.985?GLASS:[4,6,8].includes(i)&&s>-.06&&s<.88?GLASS:
   i===12?ICE:i>=11?RED:s<-.79?NAVY:s<-.49?ICE:RED);
 fin(b,[[6.55,1.79],[7.11,2.91],[7.55,3.05],[7.45,1.01],[7.13,1.01]],RED);
 b.box(0,1.9,5.98,2.2,.085,.38,ICE);
 b.strut([0,2.2,.25],[0,3.14,.25],.104,STEEL);
 b.strut([0,2.72,.25],[0,2.91,.25],.245,BLACK);
 b.strut([0,1.8,-2.13],[0,2.29,-1.47],.044,RED);
 b.strut([0,1.06,-2.48],[0,1.82,-2.13],.036,RED);
 for(const s of [-1,1]){
  const x=.88*s;
  b.strut([x,.061,-1.76],[x,.061,1.74],.061,BLACK);
  b.strut([x,.061,-1.76],[x,.205,-2.13],.062,BLACK);
  for(const z of [-1.05,.95]){
   b.strut([x,.07,z],[s*.55,1.01,z-.14],.053,TRIM);
   b.box(s*.947,1.38,z+.23,.04,.05,.22,ICE);
  }
  b.strut([s*.36,2.34,-.59],[s*.36,2.38,1.54],.31,RED,.36,16);
  b.strut([s*.36,2.37,1.54],[s*.36,2.37,1.98],.22,STEEL,.165);
  b.strut([s*.36,2.37,1.98],[s*.36,2.37,1.99],.13,BLACK);
  for(let j=0;j<4;j++)b.box(s*.681,2.42,.25+j*.135,.031,.18,.059,TRIM,-.32);
  b.box(s*.936,.991,-.21,.04,.055,2.08,ICE);
  b.strut([s*.94,.98,.71],[s*.94,.98,1.08],.04,STEEL);
  tail.box(0,s*.419,0,.052,.77,.111,BLACK);tail.box(0,s*.77,0,.056,.113,.113,ICE);
 }
 b.strut([-.27,2.17,7.07],[.22,2.17,7.07],.105,STEEL);
 for(let i=0;i<3;i++){
  const a=i*2*PI/3,dx=Math.sin(a),dz=Math.cos(a);
  main.box(dx*2.52,0,dz*2.52,.244,.056,5.04,TRIM,0,a);
  main.box(dx*5.12,0,dz*5.12,.244,.058,.16,GOLD,0,a);
  main.strut([0,-.18,0],[dx*.73,0,dz*.73],.039,STEEL);
 }
 main.strut([0,-.06,0],[0,.105,0],.195,STEEL);
 const rotor=main.mesh('Hauptrotor'),rear=tail.mesh('Heckrotor');
 rotor.position.set(0,3.14,.25);rear.position.set(-.263,2.17,7.07);
 root.add(b.mesh('Helikopter'),rotor,rear);
 return angle=>{rotor.rotation.y=angle+.73;rear.rotation.x=angle*4+.81;};
}

export function createAircraft(kind){
 const root=new THREE.Group();
 const spin=kind==='plane'?plane(root):helicopter(root);
 let last=null,angle=0;
 root.userData.animate=(seconds,power)=>{
  if(last!==null)angle=(angle+THREE.MathUtils.clamp(seconds-last,0,.1)*28*(power||0))%(PI*10);
  spin(angle);last=seconds;
 };
 spin(0);
 return root;
}

// Paint runway, taxi lines and concrete joints once. One texture per site,
// without external assets or per-frame canvas uploads.
function pavement(root,site,airport){
 const [[x,,z],[w,,d]]=site.bounds,scale=airport?14:20;
 const canvas=document.createElement('canvas');
 canvas.width=w*scale;canvas.height=d*scale;
 const ctx=canvas.getContext('2d');
 const rect=(x,z,w,d,c)=>{ctx.fillStyle=c;ctx.fillRect(x,z,w,d);};
 const text=(x,z,t,size,c,angle=0)=>{
  ctx.save();ctx.translate(x,z);ctx.rotate(angle);ctx.fillStyle=c;ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.font='bold '+size+'px Arial, sans-serif';ctx.fillText(t,0,0);ctx.restore();
 };
 ctx.scale(scale,scale);ctx.translate(-x,-z);
 const white='#edece0',yellow='#f5b431';
 const pavement=(left,top,width,depth)=>{
  rect(left,top,width,depth,'#848889');
  for(let i=left+.4;i<left+width;i+=4)rect(i,top,.061,depth,'#565e62');
  for(let j=top+.6;j<top+depth;j+=4)rect(left,j,width,.061,'#565e62');
 };
 if(airport){
  pavement(-51,-129,84,23);
  rect(-78,-142,134,12,'#484e53');
  rect(-3.55,-132,7.1,14,'#555c60');
  for(const s of [-1,1]){
   const k=s===1?56:-78;
   for(let j=0;j<8;j++)rect(k-s*1,-140.82+j*1.31,-s*4,.94,white);
   text(k-8.5*s,-136,s===1?'27':'09',4.2,white,-HALF*s);
   rect(-78,-136+s*5.59,134,.145,white);
   rect(3.09*s,-130,.13,23,yellow);
   for(let j=0;j<6;j++)rect(k-22*s+j*.08,-136+s*(1.15+j*.195),-13*s,.114,'#353a3f');
  }
  for(let j=-64;j<=39;j+=8)rect(j,-136.15,4.2,.3,white);
  rect(-.09,-135,.18,29,yellow);
  for(const s of [-1,1]){
   rect(3.0*s,-127,-2.92*s,.12,yellow);
   for(let j=0;j<5;j++)rect(s*(.19+j*.56),-126.7,.32,.1,yellow);
  }
  rect(-34,-117.09,34,.18,yellow);
  for(let i=-31;i<-13;i+=6)rect(i,-120.7,.1,7.4,white);
  for(const [x,z,r,c] of [[12,-117,6.6,yellow],[12,-117,6.42,'#48565d'],[12,-117,5.7,white],[12,-117,5.5,'#48565d']]){
   ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,z,r,0,PI*2);ctx.fill();
  }
  text(12,-116.75,'H',8,white);
  rect(21,-116,10,.12,white);rect(21,-110,10,.12,white);
  for(let i=21;i<=31;i+=2.5)rect(i,-115.99,.1,6,white);
 }else{
  pavement(34,107,38,36);
  // The actual road mesh now continues under the portal to x=42.
  // Align the control lane and stop line to the saved entrance.
  const gate=site.parts.find(p=>p[0]==='gate-top')[3];
  rect(34,118.25,27,7.5,'#545a5d');
  if(gate!==122)rect(36,121.8,7.5,gate-118,'#545a5d');
  for(const z of [118.46,125.44])rect(43,z,17.4,.1,white);
  for(let j=44;j<59;j+=4)rect(j,121.95,2.1,.1,yellow);
  for(let j=0;j<12;j++)rect(60.2,125.5+j,.26,.56,yellow);
  text(45.4,123.74,'HALT',1.14,white,HALF);
  rect(47.7,122.11,.19,3.31,white);
 }
 const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),data=pixels.data;
 let seed=671;
 for(let i=0;i<data.length;i+=4){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const noise=(seed>>>27)-16;
  for(let k=0;k<3;k++)data[i+k]+=noise;
 }
 ctx.putImageData(pixels,0,0);
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 const m=new THREE.Mesh(new THREE.PlaneGeometry(w,d).rotateX(-HALF),
  new THREE.MeshStandardMaterial({map,alphaTest:.42,roughness:.92}));
 m.name=airport?'Startbahn 09 / 27':'Kasernenhof';m.position.set(x+w/2,airport?.016:.078,z+d/2);
 m.receiveShadow=true;root.add(m);
}

function placards(root,labels){
 const canvas=document.createElement('canvas');canvas.width=768;canvas.height=labels.length*96;
 const ctx=canvas.getContext('2d'),panels=[];
 labels.forEach(([text,x,y,z,w,h,angle,bg='#11304b'],i)=>{
  ctx.fillStyle=bg;ctx.fillRect(0,i*96,768,96);
  ctx.fillStyle='#fffcf4';ctx.font='bold 73px Arial, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(text,384,i*96+51,722);
  const g=new THREE.PlaneGeometry(w,h),uv=g.attributes.uv;
  for(let j=0;j<4;j++)uv.setY(j,1-(i+.98-.96*uv.getY(j))/labels.length);
  panels.push(g.rotateY(angle).translate(x,y,z));
 });
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 const board=new THREE.Mesh(mergeGeometries(panels),new THREE.MeshBasicMaterial({map,toneMapped:false}));
 root.add(board);
 for(const p of panels)p.dispose();
 return board;
}

// Keep the site's original batches. Each structure owns a contiguous range
// in the building, label and lamp buffers. Only a collapse changes topology.
function damageLayer(mesh){
 const geo=mesh.geometry,color=geo.attributes.color;
 let paint,indices;
 return (start,end,hp,previous)=>{
  if(start===end)return;
  if(color&&hp>0){
   paint??=color.array.slice();
   for(let i=start;i<end;i++){
    const soot=1-(1-hp/100)*(.66+.31*Math.sin(i*.17)**2);
    for(let j=0;j<3;j++)color.array[3*i+j]=paint[3*i+j]*soot;
   }
   color.needsUpdate=true;
  }
  if(hp>0&&previous>0)return;
  if(!geo.index){
   const Index=geo.attributes.position.count>=65535?Uint32Array:Uint16Array;
   geo.setIndex(new THREE.BufferAttribute(Index.from({length:geo.attributes.position.count},(_,i)=>i),1));
  }
  const index=geo.index;
  indices??=index.array.slice();
  if(hp>0)index.array.set(indices.subarray(start,end),start);
  else index.array.fill(0,start,end);
  index.needsUpdate=true;
 };
}

export function siteKey(id){
 if(id.startsWith('airport:hangar-')&&!id.startsWith('airport:hangar-crates:'))return 'airport:hangar-back:0';
 if(id.startsWith('airport:tower'))return 'airport:tower:6';
 return id;
}

function siteDamage(root,kind,parts,ranges,meshes,animated){
 const layers=meshes.map(damageLayer);
 const states=parts.map(([name],i)=>({id:kind+':'+name+':'+i,hp:100,detail:animated[name]}));
 // One bounded instanced draw per affected site, shared by every wreck.
 // Deterministic rubble also lines up after a reconnect or a repair.
 const debris=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({roughness:.96}),parts.length*20);
 debris.name=kind+' rubble';debris.visible=false;debris.count=0;debris.receiveShadow=true;debris.castShadow=true;
 root.add(debris);
 function scatter(){
  const transform=new THREE.Object3D(),color=new THREE.Color();
  debris.count=0;
  for(const [i,[name,x,,z,w,h,d]] of parts.entries()){
   if(states[i].hp>0)continue;
   let seed=(i+1)*7879;
   const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
   const large=w*d>10,n=large?20:Math.min(18,Math.ceil(4+Math.max(w,d)*.46));
   const metal=/gate|fence|radar|sign|flag|windsock/.test(name);
   const scale=large?.94:metal?.32:.53;
   for(let j=0;j<n;j++){
    const beam=j%4===0,rise=scale*(beam?.11:.13+rand()*.31);
    transform.scale.set(scale*(beam?1.6+rand()*1.7:.3+rand()*.87),rise,scale*(beam?.18:.34+rand()*.48));
    transform.position.set(x+(rand()-.5)*Math.max(1.3,w),.068+rise*.36,z+(rand()-.5)*Math.max(1.3,d));
    transform.rotation.set(rand()*.54,(w>d?0:HALF)+(rand()-.5)*(beam?1.2:PI),rand()*.2-.1);
    transform.updateMatrix();
    debris.setMatrixAt(debris.count,transform.matrix);
    color.setHex(beam?TRIM:metal?STEEL:0x938776).multiplyScalar(.22+.68*rand());
    debris.setColorAt(debris.count++,color);
   }
  }
  debris.visible=debris.count>0;
  if(debris.visible){
   debris.instanceMatrix.needsUpdate=true;debris.instanceColor.needsUpdate=true;
   debris.computeBoundingSphere();
  }
 }
 const volumes=new Map(),profiles=new Map(),clears=[],impacts=new CurvedImpacts();
 for(const [i,[name,x,y,z,w,h,d]] of parts.entries()){
  const key=siteKey(states[i].id);
  if(!volumes.has(key))volumes.set(key,[]);
  volumes.get(key).push([x-w/2,y,z-d/2,w,h,d]);
  const bands=catalog[kind]?.roundProfiles?.[name];
  if(bands)profiles.set(key,{x,z,roundBands:bands});
 }
 const clear=()=>{
  restoreCuts(meshes[0]);
  for(const f of clears)f();
  clears.length=0;
 };
 let previous=null;
 const update=(damage,fractures)=>{
  const cuts=[],spans=new Map(meshes.map(m=>[m,[]]));
  let changed=false,recut=false;
  for(const [key,boxes] of volumes){
   const hp=damage[key]??100,record=hp?fractures[key]:null;
   const before=previous?.[key],a=before?.cuts||[],b=record?.cuts||[];
   if(previous&&root.visible&&b.length>a.length)shedSections(root,key,b.slice(a.length),record.point,false,profiles.get(key));
   if(previous&&hp===0&&states.find(s=>s.id===key)?.hp>0){
    let fallen=false;
    if(/:(hangar-back|tower|barracks|garage|watch|guard|radar):/.test(key)){
     const batches=[];
     for(let i=0;i<states.length;i++)if(siteKey(states[i].id)===key){
      for(const [j,mesh] of meshes.entries())batches.push({mesh,start:ranges[i-1]?.[j]??0,end:ranges[i][j]});
     }
     const lo=[0,1,2].map(j=>Math.min(...boxes.map(v=>v[j])));
     const size=lo.map((a,j)=>Math.max(...boxes.map(v=>v[j]+v[j+3]))-a);
     fallen=collapseSections(root,key,[lo,size],batches);
    }
    if(!fallen)shedSections(root,key,boxes,before?.point);
   }
   if(hp===100)stopSections(root,key);
   if(a.length!==b.length||a.length&&JSON.stringify(a)!==JSON.stringify(b))recut=true;
   cuts.push(...b);
  }
  if(cuts.length&&states.some(s=>(s.hp===0)!==(damage[s.id]===0)))recut=true;
  previous=fractures;
  if(recut)clear();
  for(let i=0;i<states.length;i++){
   const s=states[i],hp=damage[s.id]??100;
   const boxes=fractures[siteKey(s.id)]?.cuts;
   if(recut&&hp&&boxes?.length)for(const [j,mesh] of meshes.entries()){
    // The label atlas contains four indexed vertices per six indices.
    const ratio=j===1?4/6:1;
    spans.get(mesh).push({start:(ranges[i-1]?.[j]??0)*ratio,end:ranges[i][j]*ratio,boxes,roundSite:profiles.get(siteKey(s.id))});
   }
   if(hp===s.hp)continue;
   for(let j=0;j<layers.length;j++)layers[j](ranges[i-1]?.[j]??0,ranges[i][j],hp,s.hp);
   if(s.detail)s.detail.visible=hp>0;
   if((hp>0)!==(s.hp>0))changed=true;
   s.hp=hp;
  }
  if(recut&&cuts.length){
   setStructuralCuts(meshes[0],{cuts},{meshes,spans});
   for(const [key,boxes] of volumes){
    const c=fractures[key]?.cuts;
    if(!c?.length||damage[key]===0)continue;
    const lo=[0,1,2].map(j=>Math.min(...boxes.map(v=>v[j])));
    const [w,h,d]=lo.map((a,j)=>Math.max(...boxes.map(v=>v[j]+v[j+3]))-a);
    const x=lo[0]+w/2,z=lo[2]+d/2;
    const site=profiles.get(key)||{w,h,d,x,z,parts:boxes.map(([u,y,v,a,b,c])=>[u-x,y,v-z,a,b,c])};
    clears.push(exposedCore({site,key,group:root},c));
   }
  }
  for(let i=0;i<states.length;i++){
   const s=states[i],key=siteKey(s.id),record=fractures[key];
   if(key!==s.id||!s.hp||!record?.point||record.cuts?.length){impacts.delete(s.id);continue;}
   const sources=[];
   if(s.detail)sources.push(...meshSources(s.detail));
   const start=ranges[i-1]?.[0]??0,end=ranges[i][0];
   if(end>start)sources.push({mesh:meshes[0],first:start,last:end,start,end});
   impacts.set(s.id,root,sources,record,s.hp,profiles.has(key)?.21:.13);
  }
  if(changed)scatter();
 };
 update.dispose=()=>{impacts.clear();clear();for(const key of volumes.keys())stopSections(root,key);};
 return update;
}

function airport(root,site,updates){
 const b=batch(),lamps=batch(),sock=batch(),signs=[],ranges=[];
 pavement(root,site,true);
 for(const [name,x,y,z,w,h,d] of site.parts){
  const block=c=>b.box(x,y+h/2,z,w,h,d,c);
  switch(name){
   case 'hangar-wall':
    block(0xbdc8cb);
    for(let i=0;i<32;i++)b.box(x-w/2+.24+i*.5,2.98,z,.09,5.7,.265,0x9caab1);
    b.box(x,.45,z,w,.9,d+.08,NAVY);
    b.box(x,4.23,z,w,.38,d+.09,RED);
    break;
   case 'hangar-back':
    block(0xb7c4c6);
    for(let i=-3;i<=3;i++)b.box(x+.15,2.83,z+i*2.6,.15,5.65,.18,TRIM);
    for(let i=-3;i<3;i++){
     b.box(x+.135,4.14,z+1.3+i*2.6,.058,1.14,2.33,GLASS);
     b.box(x+.169,4.14,z+1.3+i*2.6,.05,1.14,.067,STEEL);
    }
    b.box(x+.161,1.22,z-6.55,.064,2.44,1.37,NAVY);
    b.box(x+.203,1.86,z-6.55,.027,.69,.97,GLASS);
    b.box(x+.214,1.02,z-6.16,.045,.07,.29,STEEL);
    b.box(x+.213,1.04,z-5.57,.14,.7,.21,RED);
    signs.push(['VORFELD   09  /  27',x+.25,2.72,z,5.8,.72,HALF]);
    break;
   case 'hangar-header':
    block(NAVY);
    signs.push(['HANGAR   01',x+w/2+.01,y+.46,z,6.4,.84,HALF]);
    for(const s of [-1,1]){
     b.box(x,2.5,z+s*8.15,.42,5,.46,TRIM);
     lamps.box(x+.217,4.4,z+s*8.15,.053,.29,.26,0xffd686);
     for(let j=0;j<4;j++)b.box(x+.215,.31+j*.45,z+s*8.15,.015,.22,.46,GOLD);
     b.box(x-.015,5.31,z+s*6,.45,.8,4.37,RED);
    }
    break;
   case 'hangar-roof':
    block(TRIM);
    for(let i=-3;i<=3;i++){
     b.box(x+i*2.52,y+.24,z,.135,.11,d,STEEL);
     b.box(x+i*2.52,y-.1,z,.155,.2,d,TRIM);
     lamps.box(x+i*2.52,y-.21,z,.09,.034,6,0xffedb5);
    }
    break;
   case 'hangar-crates':
    for(const s of [-1,1]){
     b.box(x+s*.75,.90,z,1.44,1.8,d,0xb18a5e);
     for(const a of [-1,1]){
      b.box(x+s*.75+a*.46,.91,z,.08,1.82,d+.035,TRIM);
      b.box(x+s*.75,.91,z+a*.84,1.47,1.82,.08,TRIM);
     }
    }
    break;
   case 'tower':
    block(ICE);
    b.box(x,1.71,z,w+.14,3.42,d+.14,NAVY);
    b.box(x+2.28,1.24,z,.08,2.48,1.36,STEEL);
    b.box(x+2.33,1.78,z,.031,.89,1.03,GLASS);
    for(let j=0;j<4;j++)b.box(x,4.08+j*1.15,z,w+.1,.42,d+.1,j===3?RED:NAVY);
    signs.push(['FLUGLEITUNG',x,2.61,z+2.28,4.22,.6,0]);
    break;
   case 'tower-deck':
    b.box(x,y+.22,z,w,.44,d,TRIM);
    b.box(x,y+1,z,4.96,1.22,4.96,ICE);
    b.box(x,y+2.52,z,5.5,1.91,5.5,GLASS);
    for(const s of [-1,1]){
     for(let j=-3;j<=3;j++){
      b.box(x+s*2.78,y+2.52,z+j*.915,.105,1.9,.082,BLACK);
      b.box(x+j*.915,y+2.52,z+s*2.78,.082,1.9,.105,BLACK);
      b.box(x+s*3.18,y+.95,z+j*1.06,.044,1.08,.044,STEEL);
      b.box(x+j*1.06,y+.95,z+s*3.18,.044,1.08,.044,STEEL);
     }
     b.box(x+s*3.18,y+1.49,z,.062,.062,6.4,STEEL);
     b.box(x,y+1.49,z+s*3.18,6.4,.062,.062,STEEL);
    }
    b.box(x,y+3.51,z,w,.22,d,NAVY);
    b.box(x,y+3.71,z,w+.06,.18,d+.06,RED);
    b.strut([x,y+h,z],[x,13.89,z],.05,STEEL);
    lamps.box(x,13.9,z,.14,.18,.14,RED);
    break;
   case 'windsock':
    block(STEEL);
    for(let i=0;i<6;i++)sock.strut([i*.425,-.054*i,0],[(i+1)*.425,-.054*(i+1),0],.37-i*.038,i%2?ICE:RED,.332-i*.038,14);
    break;
   case 'airport-sign':
    b.box(x,1.23,z,w,1.04,d,NAVY);
    for(const s of [-1,1])b.box(x+2*s,.4,z,.15,.8,.15,STEEL);
    signs.push(['FLUGPLATZ',x,1.23,z+.12,5,.8,0],['AUSFAHRT',x,1.23,z-.12,5,.8,PI]);
    break;
  }
  ranges.push([b.count,signs.length*6,lamps.count]);
 }
 for(const s of [-1,1]){
  for(let x=-78;x<57;x+=6)lamps.box(x,.052,-136+6.22*s,.16,.053,.16,0xffebae);
  for(let j=0;j<6;j++)lamps.box(s<0?-78.3:56.3,.05,-141+j*2,.13,.06,.21,0x55ffb0);
  for(let j=0;j<7;j++)lamps.box(3.68*s,.054,-128+j*3,.115,.06,.115,0x569bff);
 }
 for(let j=0;j<10;j++)lamps.box(12+6.74*Math.cos(j*.2*PI),.054,-117+6.74*Math.sin(j*.2*PI),.15,.061,.15,0x4af9be);
 const wind=sock.mesh('Windsack');wind.position.set(28,5.26,-121);
 const building=b.mesh('Flugplatz'),lights=lamps.mesh('Befeuerung',true);
 root.add(building,lights,wind);
 updates.push(siteDamage(root,'airport',site.parts,ranges,[building,placards(root,signs),lights],{windsock:wind}));
 return t=>{wind.rotation.y=.57+.31*Math.sin(t*.51);wind.rotation.z=.049*Math.sin(3*t);};
}

function base(root,site,updates){
 const b=batch(),radar=batch(),signs=[],ranges=[];
 pavement(root,site,false);
 for(const [name,x,y,z,w,h,d] of site.parts){
  const block=c=>b.box(x,y+h/2,z,w,h,d,c);
  switch(name){
   case 'fence':{
    const dx=w>d?w:0,dz=w>d?0:d,n=Math.ceil((dx+dz)/2.8);
    b.box(x,.21,z,w,.42,d,0x939287);
    for(let i=0;i<=n;i++){
     const px=x+dx*(i/n-.5),pz=z+dz*(i/n-.5);
     b.box(px,1.21,pz,.106,2.42,.106,ARMY);
     if(i!==n){
      const qx=px+dx/n,qz=pz+dz/n;
      b.strut([px,.34,pz],[qx,2.28,qz],.024,ARMY);
      b.strut([px,2.28,pz],[qx,.34,qz],.024,ARMY);
     }
    }
    for(const level of [.65,1.01,1.37,1.73,2.11,2.32])b.box(x,level,z,dx||.042,.037,dz||.042,TRIM);
    break;
   }
   case 'gate':block(ARMY);
    for(let j=0;j<4;j++)b.box(x-.006,.27+j*.51,z,w+.023,.21,d+.04,GOLD);
    break;
   case 'gate-top':
    block(ARMY);
    signs.push(['MILITÄRBASIS',x-.29,y+h/2,z,7.48,.8,-HALF,'#303a28']);
    signs.push(['AUSFAHRT',x+.29,y+h/2,z,5.25,.78,HALF,'#303a28']);
    for(const side of [-1,1])b.box(x-.04,y-.026,z+side*2.15,.42,.056,1.14,ICE);
    break;
   case 'sign-post':block(STEEL);break;
   case 'direction':
    block(ICE);
    signs.push(['MILITÄRBASIS  →',x,y+h/2,z+d/2+.006,w-.088,h-.09,0,'#303a28']);
    signs.push(['←  MILITÄRBASIS',x,y+h/2,z-d/2-.006,w-.088,h-.09,PI,'#303a28']);
    break;
   case 'guard':
    block(KHAKI);b.box(x,2.15,z,w+.06,1.16,d+.06,GLASS);
    for(const s of [-1,1])for(const a of [-1,1])b.box(x+s*2,2.1,z+a*2,.23,1.44,.23,ARMY);
    b.box(x,3.06,z,w+.56,.22,d+.56,ARMY);
    b.box(x,1.18,z+d/2+.065,1.1,2.36,.1,OLIVE);
    b.box(x,1.82,z+d/2+.121,.8,.78,.037,GLASS);
    signs.push(['WACHE',x-w/2-.022,1,z,3.08,.56,-HALF,'#303a28']);
    break;
   case 'barracks':
    block(OLIVE);b.box(x,.29,z,w+.1,.58,d+.1,ARMY);
    for(const s of [-1,1]){
     for(const i of [-2,-1,1,2]){
      b.box(x+i*2.39,1.86,z+s*d/2,1.62,1.37,.17,KHAKI);
      b.box(x+i*2.39,1.86,z+s*(d/2+.093),1.46,1.2,.032,GLASS);
      b.box(x+i*2.39,1.86,z+s*(d/2+.13),.04,1.21,.04,STEEL);
     }
     b.box(x,3.77,z+s*1.95,w+.68,.21,4.14,TRIM,s*.272);
    }
    // Close the gables under both roof slopes, including the gate view.
    b.paint(new THREE.CylinderGeometry(1,1,w,3).rotateY(HALF).scale(.76,1,4.18)
      .rotateZ(HALF),ARMY,x,3.54,z);
    for(const s of [-1,1])b.box(x+s*(w/2+.03),2.01,z,.068,.36,d,ARMY);
    b.box(x,1.24,z+d/2+.05,1.49,2.48,.13,ARMY);
    b.box(x,2.86,z+d/2+.49,2.2,.124,1.19,KHAKI);
    b.box(x+.54,1.1,z+d/2+.13,.15,.05,.06,STEEL);
    signs.push([x<55?'KOMPANIE  01':'KOMPANIE  02',x-3.1,2.92,z+d/2+.02,4.21,.57,0,'#303a28']);
    break;
   case 'watch':
    for(const s of [-1,1])for(const t of [-1,1]){
     b.box(x+s*1.63,2.88,z+t*1.63,.18,5.75,.18,ARMY);
     b.strut([x+s*1.63,.15,z+t*1.63],[x-s*1.63,5.6,z+t*1.63],.06,OLIVE);
     b.strut([x+s*1.63,.15,z+t*1.63],[x+s*1.63,5.6,z-t*1.63],.06,OLIVE);
    }
    b.box(x,5.72,z,w,.3,d,TRIM);b.box(x,6.29,z,w-.3,.98,d-.3,OLIVE);
    b.box(x,7.37,z,w-.34,1.17,d-.34,GLASS);b.box(x,8.06,z,w+.4,.28,d+.4,ARMY);
    for(let i=0;i<17;i++)b.box(x,.28+i*.322,z-1.6,.89,.053,.106,STEEL);
    for(const a of [-1,0,1])for(const s of [-1,1]){
     b.box(x+a*1.72,7.36,z+s*1.78,.09,1.18,.08,ARMY);
     b.box(x+s*1.78,7.36,z+a*1.72,.08,1.18,.09,ARMY);
    }
    for(const s of [-1,1])b.box(x+.42*s,2.8,z-1.6,.068,5.61,.12,STEEL);
    break;
   case 'garage':
    block(ARMY);
    b.box(x,5.19,z,w+.49,.28,d+.49,TRIM);
    for(const s of [-1,1]){
     b.box(x-w/2,2.09,z+3.09*s,.11,4.18,5.19,STEEL);
     for(let i=0;i<13;i++)b.box(x-w/2-.068,.24+i*.31,z+3.09*s,.034,.04,5.16,TRIM);
     signs.push([s<0?'TOR  01':'TOR  02',x-w/2-.07,4.63,z+3.09*s,3.57,.57,-HALF,'#303a28']);
    }
    break;
   case 'stores':
    block(x>50?ARMY:0x8e573d);
    for(let i=0;i<16;i++)b.box(x,1.27,z-2.85+i*.38,w+.08,2.38,.054,TRIM);
    b.box(x,1.26,z,.06,2.49,d+.026,BLACK);
    for(const s of [-1,1]){
     b.box(x+s*.65,1.26,z,.045,2.43,d+.07,STEEL);
     for(const t of [-1,1])b.box(x+s*.49,1.15,z+t*3.041,.41,.068,.065,STEEL);
    }
    break;
   case 'flag':
    block(STEEL);
    for(let i=0;i<3;i++)b.box(x+1.01,6.18-i*.39,z,2,.39,.036,[BLACK,RED,GOLD][i]);
    break;
   case 'radar':
    catalog.base.roundProfiles.radar.forEach(([a,r,t,s,n],i)=>b.strut([x,a,z],[x,t,z],r,[OLIVE,TRIM,STEEL][i],s,n));
    for(let i=-6;i<=6;i++){
     const r=i*.52,h=2.16-r*r*.095;
     radar.box(r,0,r*r*.065,.536,h,.12,KHAKI,0,-r*.13);
     radar.box(r,0,r*r*.065-.08,.055,h,.06,ARMY);
    }
    for(const s of [-1,1])radar.strut([s*2.8,0,.54],[0,0,2.09],.056,STEEL);
    radar.box(0,0,2.08,.38,.38,.32,ARMY);
    break;
  }
  ranges.push([b.count,signs.length*6]);
 }
 const dish=radar.mesh('Radar');dish.position.set(51,8.64,135);
 const building=b.mesh('Militärbasis');
 root.add(building,dish);
 updates.push(siteDamage(root,'base',site.parts,ranges,[building,placards(root,signs)],{radar:dish}));
 return t=>{dish.rotation.y=t*.54;};
}

export function createFrontierSites(sites){
 const root=new THREE.Group(),animations=[],updates=[];
 if(sites?.airport)animations.push(airport(root,sites.airport,updates));
 if(sites?.base)animations.push(base(root,sites.base,updates));
 root.userData.setDamage=(damage={},fractures={})=>{for(const update of updates)update(damage,fractures);};
 root.userData.clearDamage=()=>{for(const update of updates)update.dispose();};
 root.userData.animate=seconds=>{for(const update of animations)update(seconds);};
 return root;
}
