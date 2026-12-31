import {collapseSections,setStructuralCuts,restoreCuts,shedSections,stopSections} from './structure_fracture.js';
import {CurvedImpacts,meshSources} from './curved_impact.js';
import catalog from './frontier_sites.json' with { type: 'json' };
import {exposedCore} from './harbor_fracture.js';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const PI=Math.PI,HALF=PI/2,BLACK=0x172129,STEEL=0x72838a,TRIM=0x394751;
const GLASS=0x21435a,ICE=0xeff4ee,RED=0xcf342a,GOLD=0xffbc27,NAVY=0x123353;
const OLIVE=0x697051,ARMY=0x454d39,KHAKI=0xb9b295;

// One tile of fine aggregate, streaks and worn metal shared by both sites.
// Generate it once for this world. No new render passes or per-frame updates.
function facadeFinish(){
 const size=256,pixels=new Uint8Array(size*size*4);
 let state=4893;
 const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 for(let i=0;i<size;i++){
  const streak=random()**5;
  for(let j=0;j<size;j++){
   const k=(j*size+i)*4;
   const wash=.5+.5*Math.cos(j*2*Math.PI/size);
   const shade=254-17*random()-streak*(8+22*wash)-24*random()**11;
   pixels[k]=shade;pixels[k+1]=shade;pixels[k+2]=shade-2;pixels[k+3]=255;
  }
 }
 const tile=new THREE.DataTexture(pixels,size,size);
 tile.name='Verwitterte Fassade';
 tile.wrapS=tile.wrapT=THREE.RepeatWrapping;
 tile.generateMipmaps=true;tile.magFilter=THREE.LinearFilter;
 tile.minFilter=THREE.LinearMipmapLinearFilter;tile.needsUpdate=true;
 return tile;
}

function finishBuilding(mesh,tile){
 const geo=mesh.geometry,{position,normal,color}=geo.attributes;
 const uv=new Float32Array(position.count*2);
 for(let i=0;i<position.count;i++){
  const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
  const nx=Math.abs(normal.getX(i)),ny=normal.getY(i),nz=Math.abs(normal.getZ(i));
  const horizontal=Math.abs(ny)>Math.max(nx,nz);
  uv[2*i]=(horizontal||nx<nz?x:z)*.33;
  uv[2*i+1]=(horizontal?z:y)*.33;
  // Ground grime and shaded undersides. Baked into the source colours so
  // damage and repair continue to affect the original contiguous ranges.
  const shade=(.65+.35*Math.min(1,Math.max(0,y)*1.75))*(1+.21*Math.min(0,ny));
  color.setXYZ(i,color.getX(i)*shade,color.getY(i)*shade,color.getZ(i)*shade);
 }
 geo.setAttribute('uv',new THREE.BufferAttribute(uv,2));
 mesh.material.map=tile;mesh.material.roughness=.66;
}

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
 let seed=671;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const pavement=(left,top,width,depth)=>{
  rect(left,top,width,depth,'#57595a');
  for(let i=left;i<left+width;i+=4)for(let j=top;j<top+depth;j+=4){
   const n=Math.floor(126+rand()*19);
   rect(i+.03,j+.03,Math.min(4,left+width-i)-.06,Math.min(4,top+depth-j)-.06,
        'rgb('+n+','+(n+1)+','+(n-2)+')');
   rect(i+.04,j+.035,Math.min(4,left+width-i)-.08,.055,'#b4b1a2');
  }
 };
 function hatch(x,z,w,d){
  ctx.save();ctx.beginPath();ctx.rect(x,z,w,d);ctx.clip();
  ctx.lineWidth=.11;ctx.strokeStyle=yellow;
  ctx.beginPath();ctx.rect(x,z,w,d);
  for(let k=x-d;k<x+w;k+=.85){ctx.moveTo(k,z+d);ctx.lineTo(k+d,z);}
  ctx.stroke();ctx.restore();
 }
 function rubber(x,z,length,width){
  for(let i=0;i<14;i++){
   const t=rand(),r=(rand()-.5)*width;
   rect(x+length*t*.46,z+r,length*(.25+.29*rand()),.025+.075*rand(),'rgba(27,24,20,.13)');
  }
 }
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
   rubber(k-18*s,-136+s*1.35,-31*s,1.12);
   rubber(-35,-117+s*.94,18,.59);
  }
  for(let j=-64;j<=39;j+=8)rect(j,-136.15,4.2,.3,white);
  rect(-.09,-135,.18,29,yellow);
  for(const s of [-1,1]){
   rect(3.0*s,-127,-2.92*s,.12,yellow);
   for(let j=0;j<5;j++)rect(s*(.19+j*.56),-126.7,.32,.1,yellow);
  }
  rect(-34,-117.09,34,.18,yellow);
  // Sealed workshop floor and the towing guide inside the hangar.
  rect(-50,-125.4,16,16.8,'rgba(39,53,60,.49)');
  for(const s of [-1,1]){
   rect(-49.3,-117+s*7.7,14.8,.09,white);
   rubber(-46,-117+s*1.04,12,.46);
  }
  rect(-46,-117.065,12,.13,yellow);
  for(const i of [-46,-44,-42])rect(i,-117.62,.12,1.24,yellow);
  for(let i=-31;i<-13;i+=6)rect(i,-120.7,.1,7.4,white);
  for(const [x,z,r,c] of [[12,-117,6.6,yellow],[12,-117,6.42,'#48565d'],[12,-117,5.7,white],[12,-117,5.5,'#48565d']]){
   ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,z,r,0,PI*2);ctx.fill();
  }
  text(12,-116.75,'H',8,white);
  rect(21,-116,10,.12,white);rect(21,-110,10,.12,white);
  for(let i=21;i<=31;i+=2.5)rect(i,-115.99,.1,6,white);
  hatch(-33.8,-125.05,3,2.1);hatch(-33.8,-111.1,3,2.1);
  rect(-31,-126.5,4.7,1.32,'#963e31');text(-28.65,-125.83,'APRON',.85,white);
  for(const z of [-129,-106.5])for(let i=-49;i<32;i+=2)rect(i,z,1.16,.104,white);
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
  hatch(48.5,118.34,3,1.34);hatch(58.5,125.9,1.45,10.8);
  for(const zz of [120.1,123.85])for(const side of [-.9,.9])rubber(35,zz+side,24,.55);
  for(const z of [128.3,134.5]){
   for(const side of [-1,1])rect(60.72,z+side*2.39,3.1,.11,yellow);
   rubber(58.8,z-1,5,.65);rubber(58.8,z+1,5,.65);
  }
 }
 const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),data=pixels.data;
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

// Folded galvanised ribs. Only the exposed three faces rise off the sheet;
// there are no hidden boxes behind the corrugation or separate materials.
function hangarRibs(b,width,height,count,x,y,z,rotation=0){
 const pos=[],pitch=width/count;
 for(let i=0;i<count;i++){
  const center=(i+.5)*pitch-width/2;
  for(const [a,da,c,dc] of [[-.052,0,-.026,.041],[-.026,.041,.026,.041],[.026,.041,.052,0]]){
   pos.push(center+a,0,da,center+c,0,dc,center+a,height,da,
            center+c,0,dc,center+c,height,dc,center+a,height,da);
  }
 }
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
 g.computeVertexNormals();b.paint(g.rotateY(rotation),0xb9c5cb,x,y,z);
}

function hangarRoof(b,lamps,x,y,z,w,d){
 // The shallow ridge runs along the open bay. Keep the lower chords
 // above the existing door head and the eaves inside the original drip line.
 const span=d/2-.025,rise=.77,angle=Math.atan2(rise,span),slope=Math.hypot(span,rise);
 const ridge=y+.11+rise;
 const gable=new THREE.Shape([[-8.48,0],[8.48,0],[8.48,.094],[0,rise+.091],[-8.48,.094]]
  .map(([u,v])=>new THREE.Vector2(u,v)));
 for(const side of [-1,1]){
  const end=x+side*7.99;
  b.paint(new THREE.ExtrudeGeometry(gable,{depth:.15,bevelEnabled:false}).translate(0,0,-.075).rotateY(HALF),0xc9d2d3,end,y,z);
  for(const sign of [-1,1]){
   b.box(x+side*(w/2-.065),ridge-rise/2,z+sign*span/2,.13,.23,slope,NAVY,sign*angle);
   b.box(x+side*(w/2-.017),ridge-rise/2+.065,z+sign*span/2,.034,.064,slope,ICE,sign*angle);
  }
  b.box(x,ridge-rise/2,z+side*span/2,w-.14,.155,slope,0x697f8c,side*angle);
  for(let i=-11;i<=11;i++)
   b.box(x+i*.72,ridge-rise/2+.093,z+side*span/2,.041,.047,slope,0x90a3aa,side*angle);
  b.box(x,y+.045,z+side*(span-.082),w-.2,.21,.18,TRIM);
 }
 b.box(x,ridge+.11,z,w-.08,.093,.34,0x98aab0);
 // Steel portal frames with a zigzag web, suspended strips and longitudinal purlins.
 for(let i=-2;i<=2;i++){
  const station=x+i*3.86;
  b.box(station,y-.15,z,.14,.15,16.58,TRIM);
  for(let j=-5;j<5;j++){
   const a=j*1.63,c=(j+1)*1.63;
   const ya=j%2===0?y-.15:ridge-.085-Math.abs(a)*rise/span;
   const yc=j%2===0?ridge-.085-Math.abs(c)*rise/span:y-.15;
   b.box(station,(ya+yc)/2,z+(a+c)/2,.087,.085,Math.hypot(c-a,yc-ya),STEEL,-Math.atan2(yc-ya,c-a));
  }
  for(const s of [-1,1]){
   b.box(station,y-.26,z+s*4.12,.24,.086,3.54,TRIM);
   lamps.box(station,y-.315,z+s*4.12,.177,.034,3.4,0xfff1d0);
  }
 }
 for(const i of [-2,-1,0,1,2])b.box(x,ridge-.135-3*Math.abs(i)*rise/span,z+i*3,16,.12,.105,STEEL);
}

// Faceted octagonal courses, specified by their face-to-centre distance.
// The outward cant of the cab glass reflects a lighter sky at its lower edge.
function towerCourse(b,x,y,z,lower,upper,h,finish,glass=false){
 const scale=1/Math.cos(PI/8);
 const g=new THREE.CylinderGeometry(upper*scale,lower*scale,h,8,1,false,PI/8).toNonIndexed();
 g.computeVertexNormals();b.paint(g,finish,x,y+h/2,z);
 if(glass){
  const pale=new THREE.Color(0x87b8c5),deep=new THREE.Color(finish);
  const {color,position}=g.attributes;
  for(let i=0;i<48;i++){
   const tint=position.getY(i)>y+h/2?deep:pale;
   tint.clone().multiplyScalar(.82+.16*Math.cos(Math.floor(i/6)*1.9)).toArray(color.array,3*i);
  }
 }
}

function airportCab(b,lamps,x,y,z,w,h){
 const edge=w/2-.015,rail=edge-.11;
 towerCourse(b,x,y,z,2.38,edge,.4,NAVY);
 towerCourse(b,x,y+.4,z,edge,edge,.13,ICE);
 towerCourse(b,x,y+.53,z,2.14,2.25,.78,0xd3dbda);
 towerCourse(b,x,y+1.31,z,2.25,2.33,.18,RED);
 towerCourse(b,x,y+1.49,z,2.38,2.38,.13,BLACK);
 towerCourse(b,x,y+1.62,z,2.31,2.77,1.8,0x16344a,true);
 towerCourse(b,x,y+3.42,z,edge,edge,.15,NAVY);
 towerCourse(b,x,y+3.57,z,edge,edge,.16,RED);
 towerCourse(b,x,y+3.73,z,edge,edge-.16,h-3.73,ICE);
 const offset=(angle,r)=>[x+Math.sin(angle)*r,z+Math.cos(angle)*r];
 for(let i=0;i<8;i++){
  const angle=i*PI/4,corner=angle+PI/8;
  // Both the glazing bars and handrail posts follow the facet corners.
  for(const a of [angle,corner]){
   const k=a===angle?1:1/Math.cos(PI/8),r=a===angle?.041:.076;
   const [u,v]=offset(a,2.32*k),[p,q]=offset(a,2.78*k);
   b.strut([u,y+1.6,v],[p,y+3.43,q],r,BLACK,r,4);
   const [px,pz]=offset(a,rail*k);
   b.box(px,y+1.04,pz,.042,1.04,.042,STEEL);
  }
  const [u,v]=offset(angle,rail);
  for(const level of [1.01,1.56])b.box(u,y+level,v,2*rail*Math.tan(PI/8)+.035,.044,.045,STEEL,0,angle);
  const [px,pz]=offset(angle,edge-.12);
  b.box(px,y+3.395,pz,.48,.052,.19,TRIM,0,angle);
  lamps.box(px,y+3.362,pz,.36,.025,.11,0xffe6ae,0,angle);
 }
 // Antenna pedestals, receiver whips and obstruction beacon retain the
 // original mast height so the rendered skyline stays clear for aircraft.
 towerCourse(b,x,y+h,z,.66,.54,.27,STEEL);
 b.strut([x,y+h+.27,z],[x,13.83,z],.085,ICE,.049);
 b.strut([x,13.34,z],[x,13.64,z],.074,RED,.06);
 lamps.strut([x,13.82,z],[x,13.99,z],.102,RED);
 for(const s of [-1,1]){
  b.box(x+1.39*s,y+h+.1,z-.72,.37,.22,.35,TRIM);
  b.strut([x+1.39*s,y+h+.21,z-.72],[x+1.39*s,13.3+.21*s,z-.72],.033,STEEL,.013,6);
 }
}

function airport(root,site,updates){
 const b=batch(),lamps=batch(),sock=batch(),signs=[],ranges=[];
 pavement(root,site,true);
 for(const [name,x,y,z,w,h,d] of site.parts){
  const block=c=>b.box(x,y+h/2,z,w,h,d,c);
  switch(name){
   case 'hangar-wall':{
    const side=z<-117?-1:1;
    b.box(x,.13,z,w,.26,d+.036,0x899096);
    b.box(x,.69,z,w,.86,d+.024,NAVY);
    b.box(x,1.235,z,w,.23,d+.043,RED);
    b.box(x,2.55,z,w,2.4,d,0xdbe1df);
    hangarRibs(b,w,2.38,44,x,1.36,z+side*d/2,side>0?0:PI);
    // Recessed clerestory running through all four structural bays.
    b.box(x,4.35,z,w,1.2,.085,0x466678);
    b.box(x,5.375,z,w,.85,d,0xdbe1df);
    hangarRibs(b,w,.81,44,x,4.965,z+side*d/2,side>0?0:PI);
    for(const level of [3.77,4.94,5.73])b.box(x,level,z,w,.095,d+.12,NAVY);
    for(let i=-6;i<=6;i++){
     if(i%3)b.box(x+i*1.29,4.35,z,.064,1.17,d,TRIM);
     else{
      b.box(x+i*1.29,2.91,z,.16,5.77,d+.17,STEEL);
      b.box(x+i*1.29,2.91,z-side*.185,.28,5.77,.057,TRIM);
      b.box(x+i*1.29,.34,z-side*.208,.31,.66,.077,GOLD);
     }
    }
    for(const s of [-1,1])b.strut([x+s*7.61,.14,z+side*.21],[x+s*7.61,5.79,z+side*.21],.073,TRIM,.073,6);
    break;
   }
   case 'hangar-back':
    b.box(x,1.88,z,w,3.76,d,0xc0cbce);
    b.box(x,4.35,z,.1,1.18,d,0x466678);
    b.box(x,5.37,z,w,.86,d,0xc0cbce);
    b.box(x,.59,z,w+.055,1.18,d,NAVY);
    b.box(x,1.26,z,w+.06,.16,d,RED);
    hangarRibs(b,d,2.4,46,x-w/2,1.35,z,-HALF);
    for(let i=-3;i<=3;i++)b.box(x,2.89,z+i*2.7,w+.13,5.78,.145,TRIM);
    for(let i=-3;i<3;i++)b.box(x,4.35,z+1.35+i*2.7,.16,1.17,.064,STEEL);
    for(const level of [3.77,4.94])b.box(x,level,z,w+.12,.091,d,TRIM);
    b.box(x+.162,1.22,z-6.55,.09,2.44,1.37,NAVY);
    b.box(x+.219,1.86,z-6.55,.025,.69,.97,GLASS);
    b.box(x+.232,1.02,z-6.16,.045,.07,.29,STEEL);
    b.box(x+.214,1.04,z-5.57,.14,.7,.21,RED);
    signs.push(['VORFELD   09  /  27',x+.25,2.72,z,5.8,.72,HALF]);
    break;
   case 'hangar-header':
    block(NAVY);
    signs.push(['HANGAR   01',x+w/2+.035,y+.47,z,6.1,.74,HALF]);
    for(const s of [-1,1]){
     b.box(x,2.45,z+s*8.15,.42,4.9,.46,TRIM);
     b.box(x+.22,2.43,z+s*8.15,.057,4.86,.34,ICE);
     b.box(x+.26,.95,z+s*8.15,.064,1.9,.38,BLACK);
     for(let j=0;j<4;j++)b.box(x+.298,.26+j*.45,z+s*8.15,.02,.22,.38,GOLD);
     b.box(x+.26,4.45,z+s*8.15,.1,.48,.29,BLACK);
     lamps.box(x+.32,4.45,z+s*8.15,.04,.32,.2,0xffbb4a);
     b.box(x+.16,5.34,z+s*5.82,.066,.72,5.28,RED);
     b.box(x+.207,5.34,z+s*5.82,.039,.061,5.28,ICE);
     lamps.box(x+.23,5.76,z+s*7.9,.09,.078,.26,RED);
    }
    b.box(x+.034,4.91,z,.41,.074,d,BLACK);
    break;
   case 'hangar-roof':
    hangarRoof(b,lamps,x,y,z,w,d);
    break;
   case 'hangar-crates':
    for(const s of [-1,1]){
     b.box(x+s*.75,.975,z,1.44,1.65,d-.06,0xb38a5e);
     for(const a of [-1,1]){
      b.box(x+s*.75+a*.46,.96,z,.079,1.68,d,TRIM);
      b.box(x+s*.75,.96,z+a*.84,1.47,1.68,.072,TRIM);
      b.box(x+s*.75+a*.56,.075,z,.18,.15,d,0x8c633e);
     }
     b.box(x+s*.75,1.1,z+d/2,.38,.28,.013,ICE);
    }
    break;
   case 'tower':{
    // Vertical stairwell glazing is recessed between the concrete piers.
    b.box(x,h/2,z,w-.19,h,d-.19,0xd7dedd);
    b.box(x,.19,z,w,.38,d,TRIM);
    for(const s of [-1,1]){
     b.box(x,1.62,z+s*2.13,w,2.5,.12,NAVY);
     b.box(x+2.13*s,1.62,z,.12,2.5,d,NAVY);
     b.box(x,5.37,z+s*2.12,1.56,4.96,.079,GLASS);
     b.box(x+2.12*s,5.37,z,.079,4.96,2.14,GLASS);
     for(const t of [-1,1]){
      b.box(x+t*1.51,5.38,z+s*2.14,1.38,5.05,.12,ICE);
      b.box(x+s*2.14,5.38,z+t*1.615,.12,5.05,1.12,ICE);
     }
     for(const level of [3.03,4.52,6.01,7.5]){
      b.box(x,level,z+s*2.16,1.65,.098,.067,TRIM);
      b.box(x+s*2.16,level,z,.067,.098,2.22,TRIM);
     }
    }
    b.box(x,3.02,z,w+.04,.25,d+.04,RED);
    b.box(x+2.215,1.22,z,.084,2.44,1.42,STEEL);
    b.box(x+2.274,1.78,z,.036,.89,1.03,GLASS);
    b.box(x+2.29,1.02,z+.47,.08,.066,.28,ICE);
    for(const s of [-1,1]){
     // Ground floor vents and stairwell mullions on the approach sides.
     b.box(x+s*2.185,5.37,z,.048,4.52,.07,TRIM);
     b.box(x,5.37,z+s*2.185,.07,4.52,.048,TRIM);
     b.box(x,1.1,z+s*2.2,2.38,.83,.048,BLACK);
     for(let i=0;i<6;i++)b.box(x,.78+i*.128,z+s*2.25,2.3,.063,.101,STEEL,s*.25);
    }
    b.box(x-2.2,1.35,z+.84,.13,1.23,.84,STEEL);
    b.box(x-2.273,1.4,z+.84,.04,1.03,.72,0xb4bdba);
    for(let i=0;i<3;i++)b.box(x-2.218,.42,z+.67+i*.17,.052,.77,.053,TRIM);
    signs.push(['FLUGLEITUNG',x,2.33,z+2.21,4.1,.66,0]);
    b.box(x,7.76,z,w+.03,.29,d+.03,RED);
    b.box(x,8.2,z,w+.05,.6,d+.05,NAVY);
    break;
   }
   case 'tower-deck':
    airportCab(b,lamps,x,y,z,w,h);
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

// Distances on a facade use its own horizontal axis and outward normal.
// Inlays need only the two visible triangles. Frames and projecting sills
// have depth and cast shadows, even when viewed along the street.
function baseFacade(b,x,z,angle){
 const u=Math.cos(angle),v=Math.sin(angle);
 const trim=(a,y,out,w,h,d,c)=>b.box(x+a*u+out*v,y,z-a*v+out*u,w,h,d,c,0,angle);
 const panel=(a,y,out,w,h,c)=>b.paint(new THREE.PlaneGeometry(w,h).rotateY(angle),c,x+a*u+out*v,y,z-a*v+out*u);
 function glazing(a,y,w,h,panes){
  panel(a,y,.009,w,h,0x18272a);
  panel(a,y+.08*h,.015,w-.12,h*.74,GLASS);
  panel(a,y+.34*h,.02,w-.12,h*.18,0x637b80);
  for(const s of [-1,1]){
   trim(a+s*(w/2-.035),y,.055,.07,h,.12,ARMY);
   trim(a,y+s*h/2,.08,w+.1,.085,.18,s===1?ARMY:0x9a9e8d);
  }
  for(let i=1;i<panes;i++)trim(a+w*(i/panes-.5),y,.045,.052,h,.068,0x303d38);
  trim(a,y+.23*h,.044,w,.048,.066,0x303d38);
 }
 return {trim,panel,glazing};
}

function barracksRoof(b,x,eave,z,w,d){
 const half=d/2,rise=1.22,angle=Math.atan2(rise,half),run=half+.31;
 const profile=new THREE.Shape();
 profile.moveTo(-half,0);profile.lineTo(0,rise);profile.lineTo(half,0);profile.closePath();
 const gable=new THREE.ExtrudeGeometry(profile,{depth:w,bevelEnabled:false});
 b.paint(gable.translate(0,0,-w/2).rotateY(HALF),OLIVE,x,eave,z);
 const ridge=eave+rise,length=run/Math.cos(angle);
 for(const s of [-1,1]){
  const y=ridge-run*Math.tan(angle)/2;
  b.box(x,y,z+s*run/2,w+.62,.14,length,0x475550,s*angle);
  for(let i=-8;i<=8;i++)b.box(x+i*.79,y+.078,z+s*run/2,.04,.055,length,0x66706a,s*angle);
  b.box(x,eave-.15,z+s*run,w+.71,.18,.15,0x303a37);
  for(const t of [-1,1]){
   b.box(x+t*(w/2+.31),y-.01,z+s*run/2,.1,.23,length+.05,ARMY,s*angle);
   b.box(x+t*(w/2-.18),eave/2,z+s*(half+.07),.1,eave,.13,TRIM);
  }
 }
 b.box(x,ridge+.05,z,w+.75,.12,.32,TRIM);
 b.box(x+3.1,ridge-.26,z-1.6,.64,1.05,.6,0x999282);
 b.box(x+3.1,ridge+.29,z-1.6,.76,.11,.73,TRIM);
}

function base(root,site,updates){
 const b=batch(),radar=batch(),signs=[],ranges=[];
 const concrete=0xa9a89a,stone=0x797d71,iron=0x2d3934,board='#26382e';
 pavement(root,site,false);
 for(const [name,x,y,z,w,h,d] of site.parts){
  const block=c=>b.box(x,y+h/2,z,w,h,d,c);
  switch(name){
   case 'fence':{
    const dx=w>d?w:0,dz=w>d?0:d,n=Math.ceil((dx+dz)/2.8);
    b.box(x,.21,z,w,.42,d,concrete);
    b.box(x,.425,z,w+.044,.07,d+.044,stone);
    // Galvanised posts and toe plates, with a pair of tension wires at
    // the crown. The end braces leave the full road opening unobstructed.
    for(let i=0;i<=n;i++){
     const px=x+dx*(i/n-.5),pz=z+dz*(i/n-.5);
     b.box(px,1.38,pz,.09,2.04,.09,iron);
     b.box(px,.54,pz,.15,.21,.15,ARMY);
     if(i===0||i===n)b.strut([px,2.09,pz],[px+(i?-1:1)*dx/n,.45,pz+(i?-1:1)*dz/n],.041,ARMY,.041,5);
    }
    // Double-sided ribbons keep the narrow welded bars light enough
    // for the full perimeter. All panels still fracture with their wall.
    const wire=[];
    for(let i=1;i<n*9;i++){
     if(i%9===0)continue;
     const px=x+dx*(i/(n*9)-.5),pz=z+dz*(i/(n*9)-.5);
     const a=px-(dx ? .011 : 0),c=pz-(dz ? .011 : 0),u=2*px-a,v=2*pz-c;
     const l=[a,.44,c],r=[u,.44,v],top=[u,2.08,v],end=[a,2.08,c];
     wire.push(...l,...r,...top,...l,...top,...end,...top,...r,...l,...end,...top,...l);
    }
    const bars=new THREE.BufferGeometry();
    bars.setAttribute('position',new THREE.Float32BufferAttribute(wire,3));bars.computeVertexNormals();b.paint(bars,ARMY);
    for(const level of [.58,1.35,2.06,2.24,2.36])b.box(x,level,z,dx||.042,level>2.1?.018:.043,dz||.042,iron);
    break;
   }
   case 'gate':
    block(ARMY);
    b.box(x,.42,z,w+.15,.84,d-.014,concrete);
    b.box(x,1.34,z,w+.04,1.01,d-.014,iron);
    for(let j=0;j<3;j++)b.box(x,.94+j*.35,z,w+.065,.16,d+.014,GOLD);
    for(const s of [-1,1]){
     b.box(x+s*.34,2.48,z,.11,.73,.32,BLACK);
     for(const j of [-1,1])b.strut([x+s*.39,2.48+j*.154,z],[x+s*.425,2.48+j*.154,z],.106,j<0?0x5be5a0:0x682f29,.106,10);
     b.box(x+s*.39,2.856,z,.26,.047,.37,iron);
    }
    break;
   case 'gate-top':
    block(ARMY);
    b.box(x,y+h+.035,z,.92,.13,d+.94,iron);
    b.box(x,y+.046,z,.74,.089,d+.2,stone);
    signs.push(['MILITÄRBASIS',x-.306,y+h/2,z,6.35,.72,-HALF,board],
     ['AUSFAHRT',x+.306,y+h/2,z,4.52,.68,HALF,board]);
    for(const s of [-1,1]){
     b.box(x-.295,y+.46,z+s*3.68,.09,.75,.66,iron);
     for(let i=0;i<3;i++)b.box(x-.349,y+.65-i*.19,z+s*3.68,.02,.19,.54,[BLACK,RED,GOLD][i]);
     b.box(x-.389,y+.18,z+s*2.15,.046,.078,.78,ICE);
    }
    break;
   case 'sign-post':block(STEEL);break;
   case 'direction':
    block(ICE);
    signs.push(['MILITÄRBASIS  →',x,y+h/2,z+d/2+.006,w-.088,h-.09,0,'#303a28']);
    signs.push(['←  MILITÄRBASIS',x,y+h/2,z-d/2-.006,w-.088,h-.09,PI,'#303a28']);
    break;
   case 'guard':{
    block(KHAKI);
    b.box(x,.29,z,w+.08,.58,d+.08,stone);
    b.box(x,1.28,z,w+.14,.14,d+.14,ARMY);
    b.box(x,2.91,z,w+.85,.15,d+.85,iron);
    b.box(x,3.06,z,w+.95,.18,d+.95,OLIVE);
    for(const s of [-1,1]){
     baseFacade(b,x+s*w/2,z,s*HALF).glazing(0,2.08,3.48,1.21,4);
     for(const t of [-1,1])b.box(x+s*w/2,1.55,z+t*d/2,.14,2.85,.14,ARMY);
    }
    baseFacade(b,x,z-d/2,PI).glazing(0,2.08,3.48,1.21,4);
    const front=baseFacade(b,x,z+d/2,0);
    front.glazing(-.66,2.08,2.15,1.21,2);
    front.trim(-.66,1.36,.18,2.34,.1,.42,iron);
    front.trim(1.15,1.32,.04,1.16,2.48,.1,iron);
    front.panel(1.15,1.28,.102,1,2.32,OLIVE);
    front.panel(1.15,1.94,.118,.79,.96,GLASS);
    front.trim(.83,1.14,.16,.18,.039,.096,STEEL);
    signs.push(['WACHE',x-w/2-.025,.93,z,2.15,.42,-HALF,board]);
    b.strut([x+.99,h,z-.95],[x+.99,h+1.79,z-.95],.031,STEEL,.013);
    b.box(x+.99,h+.087,z-.95,.28,.21,.28,iron);
    break;
   }
   case 'barracks':
    block(0xb7b49b);
    b.box(x,.36,z,w+.078,.72,d+.078,stone);
    b.box(x,.82,z,w+.085,.23,d+.085,OLIVE);
    barracksRoof(b,x,y+h,z,w,d);
    for(const s of [-1,1]){
     const wall=baseFacade(b,x,z+s*d/2,s>0?0:PI),end=baseFacade(b,x+s*w/2,z,s*HALF);
     for(const i of [-2,-1,1,2])wall.glazing(i*2.39,1.85,1.65,1.35,2);
     for(const t of [-1,1]){
      end.glazing(t*1.76,1.85,1.65,1.35,2);
      end.trim(t*(d/2-.09),1.94,.015,.19,2.48,.086,OLIVE);
     }
     end.panel(0,3.67,.022,1.15,.43,iron);
     for(let i=0;i<4;i++)end.trim(0,3.53+i*.092,.045,1.11,.042,.074,stone);
     if(s<0){wall.glazing(0,1.85,1.65,1.35,2);continue;}
     wall.trim(0,1.36,.044,1.63,2.56,.12,iron);
     wall.panel(0,1.29,.116,1.43,2.34,ARMY);
     for(const t of [-1,1]){
      wall.panel(t*.355,1.85,.132,.52,1.02,GLASS);
      wall.panel(t*.355,.52,.132,.54,.5,iron);
      b.strut([x+t*.94,2.18,z+d/2],[x+t*.94,2.7,z+d/2+.88],.038,TRIM,.038,5);
     }
     wall.trim(0,1.24,.146,.039,2.31,.048,iron);
     wall.trim(.14,1.13,.185,.16,.05,.083,STEEL);
     for(const t of [-1,1]){
      wall.trim(t*1.34,2.17,.08,.23,.36,.15,iron);
      wall.panel(t*1.34,2.16,.16,.16,.21,0xf6e3af);
      wall.trim(t*1.34,2.36,.1,.32,.052,.21,ARMY);
     }
     wall.trim(-1.22,1.44,.084,.19,.3,.12,iron);
     wall.panel(-1.22,1.51,.15,.13,.06,0x7ec5b2);
     wall.trim(0,2.73,.55,2.36,.135,1.21,ARMY);
     wall.trim(0,2.64,.57,1.02,.051,.14,ICE);
     wall.trim(-3.48,2.85,.028,3.91,.54,.078,iron);
     signs.push([x<55?'KOMPANIE  01':'KOMPANIE  02',x-3.48,2.85,z+d/2+.077,3.78,.44,0,board]);
    }
    break;
   case 'watch':
    for(const s of [-1,1])for(const t of [-1,1]){
     b.box(x+s*1.63,.3,z+t*1.63,.61,.6,.61,concrete);
     b.box(x+s*1.63,3.04,z+t*1.63,.21,5.16,.21,ARMY);
     for(const y of [1.81,4.31]){
      const a=s*Math.atan2(2.5,3.26);
      b.box(x,y,z+t*1.63,4.11,.105,.1,OLIVE,0,0,a);
      b.box(x+t*1.63,y,z,.1,.105,4.11,OLIVE,a);
     }
    }
    b.box(x,5.68,z,w,.31,d,iron);
    b.box(x,5.86,z,w+.06,.095,d+.06,stone);
    b.box(x,6.88,z,2.79,2.09,2.79,OLIVE);
    for(let i=0;i<4;i++){
     const a=i*HALF,u=Math.sin(a),v=Math.cos(a);
     const deck=baseFacade(b,x+u*1.87,z+v*1.87,a);
     deck.trim(0,3.06,-.24,3.37,.15,.18,iron);
     for(const y of [6.32,6.81])deck.trim(0,y,0,3.8,.044,.044,STEEL);
     for(const t of [-1.87,0])deck.trim(t,6.28,0,.056,1.05,.056,TRIM);
     baseFacade(b,x+u*1.395,z+v*1.395,a).glazing(0,7.28,2.71,1.12,3);
    }
    b.box(x,7.99,z,w+.16,.17,d+.16,iron);
    b.box(x,8.12,z,w+.26,.12,d+.26,OLIVE);
    for(let i=0;i<17;i++)b.box(x,.31+i*.322,z-1.8,.74,.053,.072,STEEL);
    for(const s of [-1,1])b.box(x+.36*s,2.8,z-1.8,.068,5.61,.12,TRIM);
    b.strut([x+.86,8.17,z],[x+.86,9.42,z],.05,STEEL,.03);
    b.strut([x+.86,9.42,z],[x+.86,9.55,z],.077,RED);
    b.box(x-1.62,8.34,z,.3,.38,.14,TRIM);
    b.box(x-1.71,8.5,z,.33,.31,.52,iron,0,0,.22);
    b.box(x-1.88,8.46,z,.035,.23,.42,ICE,0,0,.22);
    break;
   case 'garage':{
    block(OLIVE);
    b.box(x,.39,z,w+.05,.78,d+.05,stone);
    b.box(x,5.08,z,w+.21,.32,d+.21,iron);
    b.box(x,5.26,z,w+.51,.15,d+.51,TRIM);
    for(let j=-5;j<=5;j++)b.box(x,5.36,z+j*1.22,w+.45,.062,.059,STEEL);
    const front=baseFacade(b,x-w/2,z,-HALF);
    for(const s of [-1,1]){
     const a=3.09*s;
     front.trim(a,2.15,.036,5.64,4.22,.11,iron);
     front.panel(a,2.15,.11,5.31,4.01,0x89928d);
     for(let i=1;i<=9;i++)front.panel(a,.15+i*.4,.116,5.3,.03,TRIM);
     for(let j=-2;j<=2;j++){
      front.panel(a+j,2.75,.125,.86,.31,BLACK);
      front.panel(a+j,2.75,.133,.74,.23,GLASS);
     }
     for(const t of [-1,1]){
      front.trim(a+2.75*t,2.15,.156,.17,4.23,.19,iron);
      for(let j=0;j<4;j++)front.panel(a+2.75*t,.37+j*.42,.26,.17,.19,GOLD);
     }
     front.trim(a,4.28,.25,5.78,.13,.61,ARMY);
     front.trim(a,4.19,.39,1.33,.07,.14,ICE);
     signs.push([s<0?'TOR  01':'TOR  02',x-w/2-.04,4.65,z+a,2.61,.44,-HALF,board]);
     const side=baseFacade(b,x,z+s*d/2,s>0?0:PI);
     for(let j=-4;j<=4;j++)side.trim(j,1.79,.037,.081,3.43,.1,ARMY);
     side.glazing(0,4.07,7.71,1.02,8);
    }
    b.box(x,5.54,z,.95,.4,4.48,stone);
    b.box(x,5.79,z,1.23,.15,4.61,TRIM);
    break;
   }
   case 'stores':{
    const paint=x>50?0x53604a:0x94513a,rib=x>50?0x66745d:0xac6348;
    block(paint);
    for(const s of [-1,1]){
     b.box(x,h/2+s*(h/2-.084),z,w+.14,.14,d+.1,iron);
     for(let j=-9;j<=9;j++)b.box(x+s*w/2,h/2,z+j*.3,.1,h-.27,.13,rib);
     const end=baseFacade(b,x,z+s*d/2,s>0?0:PI);
     end.panel(0,h/2,.016,.046,h-.16,iron);
     for(const t of [-1,1]){
      end.trim(t*(w/2-.06),h/2,.008,.144,h,.16,iron);
      for(const j of [.27,.88])end.trim(t*j,h/2,.058,.045,h-.27,.056,STEEL);
      end.trim(t*.48,1.05,.102,.41,.063,.071,concrete);
      end.panel(t*.57,1.92,.025,.42,.18,t>0?KHAKI:GOLD);
     }
    }
    break;
   }
   case 'flag':
    b.strut([x,y,z],[x,y+h,z],.069,STEEL,.045);
    b.strut([x,h-.02,z],[x,h+.07,z],.071,KHAKI);
    for(let i=0;i<3;i++){
     const flag=new THREE.BoxGeometry(2,.39,.027,14),p=flag.attributes.position;
     for(let j=0;j<p.count;j++){
      const t=p.getX(j)+1;
      p.setY(j,p.getY(j)-t*.088);
      p.setZ(j,p.getZ(j)+.081*t*Math.sin(5.2*t));
     }
     flag.computeVertexNormals();
     b.paint(flag,[BLACK,RED,GOLD][i],x+1.04,h-.25-i*.39,z);
    }
    break;
   case 'radar':
    catalog.base.roundProfiles.radar.forEach(([a,r,t,s,n],i)=>b.strut([x,a,z],[x,t,z],r,[OLIVE,TRIM,STEEL][i],s,n));
    for(let i=-6;i<=6;i++){
     const r=i*.52,h=2.16-r*r*.095;
     radar.box(r,0,r*r*.065,.536,h,.12,KHAKI,0,-r*.13);
     radar.box(r,0,r*r*.065-.08,.055,h,.06,ARMY);
    }
    for(const s of [-1,1]){
     radar.strut([s*2.8,0,.54],[0,0,2.09],.056,STEEL);
     radar.strut([s*2.8,0,.41],[0,0,-.52],.076,iron);
     radar.strut([s*1.72,.69,.08],[0,-.6,-.4],.046,ARMY);
    }
    radar.box(0,0,-.36,1.07,1.18,.66,ARMY);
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
 let tile;
 for(const mesh of root.children)if(mesh.name==='Flugplatz'||mesh.name==='Militärbasis'){
  finishBuilding(mesh,tile??=facadeFinish());
 }
 root.userData.setDamage=(damage={},fractures={})=>{for(const update of updates)update(damage,fractures);};
 root.userData.clearDamage=()=>{for(const update of updates)update.dispose();};
 root.userData.animate=seconds=>{for(const update of animations)update(seconds);};
 return root;
}
