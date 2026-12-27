// Adapt only the licensed Tevy noodle-shop v1. The source GLB and its
// material/texture identity remain untouched on disk. All geometry is
// prepared once per model bank, not once per building or frame.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

export const NOODLE_SOURCE='https://tevy.dev/models/noodle-shop/v1/lod0.glb';
export function noodleShopSource(record){
 return record?.source===NOODLE_SOURCE&&record.provider==='Tevy'&&record.license==='CC0-1.0';
}

// Meshopt uses duplicated/quantized vertices at UV seams. Weld in metric
// coordinates for component identification only; never modify the UVs.
function components(mesh){
 mesh.updateWorldMatrix(true,false);
 const g=mesh.geometry,p=g.attributes.position;
 if(!p)throw Error('Noodle shop has unexpected source topology');
 const index=g.index||{count:p.count,getX:i=>i};
 const points=[],parents=[],keys=new Map();
 function find(i){while(i!==parents[i]){parents[i]=parents[parents[i]];i=parents[i];}return i;}
 function union(i,j){parents[find(j)]=find(i);}
 for(let i=0;i<p.count;i++){
  const point=new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);
  points.push(point);parents.push(i);
  const key=point.toArray().map(v=>Math.round(v*10000)).join(',');
  if(keys.has(key))union(i,keys.get(key));else keys.set(key,i);
 }
 for(let i=0;i<index.count;i+=3){union(index.getX(i),index.getX(i+1));union(index.getX(i),index.getX(i+2));}
 const rows=new Map();
 for(let i=0;i<index.count;i+=3){
  const tri=[index.getX(i),index.getX(i+1),index.getX(i+2)],key=find(tri[0]);
  if(!rows.has(key))rows.set(key,{box:new THREE.Box3(),triangles:[]});
  const row=rows.get(key);row.triangles.push(i);
  for(const n of tri)row.box.expandByPoint(points[n]);
 }
 return [...rows.values()];
}
function removeLooseCables(mesh){
 const g=mesh.geometry;
 const wires=components(mesh).filter(({box})=>{
  const s=box.getSize(new THREE.Vector3()),c=box.getCenter(new THREE.Vector3());
  return s.x<.025&&s.y>.8&&s.y<1.2&&s.z>2.2&&s.z<2.6&&
   box.min.z>5.0&&box.min.y>4.2&&box.max.y<5.6&&
   (Math.abs(c.x+1.55)<.025||Math.abs(c.x+1.45)<.025);
 });
 if(wires.length!==2||wires.some(w=>w.triangles.length!==56)||g.groups.length>1)
  throw Error('Noodle shop: expected two original loose overhead cables');
 const remove=new Set(wires.flatMap(w=>w.triangles)),keep=[];
 for(let i=0;i<g.index.count;i+=3)if(!remove.has(i))keep.push(g.index.getX(i),g.index.getX(i+1),g.index.getX(i+2));
 // Compact the retained indexed vertices so the removed wires cannot
 // influence future bounding boxes. Preserve normals, UVs and vertex colors.
 const used=new Map(),vertices=[];
 const remapped=keep.map(i=>{if(!used.has(i)){used.set(i,vertices.length);vertices.push(i);}return used.get(i);});
 const next=new THREE.BufferGeometry();
 for(const [name,a] of Object.entries(g.attributes)){
  const source=a.isInterleavedBufferAttribute?a.data.array:a.array;
  const stride=a.isInterleavedBufferAttribute?a.data.stride:a.itemSize,offset=a.isInterleavedBufferAttribute?a.offset:0;
  const array=new source.constructor(vertices.length*a.itemSize);
  vertices.forEach((v,i)=>{for(let k=0;k<a.itemSize;k++)array[i*a.itemSize+k]=source[v*stride+offset+k];});
  next.setAttribute(name,new THREE.BufferAttribute(array,a.itemSize,a.normalized));
 }
 next.setIndex(remapped);
 if(g.groups.length)next.addGroup(0,remapped.length,g.groups[0].materialIndex);
 next.computeBoundingBox();next.computeBoundingSphere();
 next.userData={...g.userData,noodleCablesRemoved:remove.size};
 mesh.geometry=next;
}

// Free the original entrance beside the vending machine, keeping all six
// stools and their original mesh data/material channels. The .35 m shift
// leaves the last stool on the existing counter, not against the back wall.
function prepareInterior(mesh){
 const g=mesh.geometry,rows=components(mesh),stools=rows.filter(({box:b})=>{
  const c=b.getCenter(new THREE.Vector3()),d=b.getSize(new THREE.Vector3());
  return c.x>.4&&c.x<.7&&d.x<.41&&d.z<.41&&b.min.y>=-.025&&b.max.y<.73&&b.max.z<4.05;
 });
 if(stools.length!==18||stools.reduce((n,r)=>n+r.triangles.length,0)!==432)
  throw Error('Noodle shop: unexpected original stool components');
 const next=g.clone(),position=next.attributes.position,vertices=new Set();
 for(const r of stools)for(const i of r.triangles)for(let k=0;k<3;k++)vertices.add(g.index.getX(i+k));
 const inverse=mesh.matrixWorld.clone().invert();
 const shift=new THREE.Vector3(0,0,-.35).applyMatrix4(inverse).sub(new THREE.Vector3().applyMatrix4(inverse));
 const p=new THREE.Vector3();
 for(const i of vertices){p.fromBufferAttribute(position,i).add(shift);position.setXYZ(i,p.x,p.y,p.z);}
 // The source uses its emissive sign material on every interior surface.
 // Retain full emission on the original facade and vending sign, but
 // split the room into a physically lit material with the same textures.
 const inside=new Set(rows.filter(({box:b})=>b.min.z<4.24&&b.max.z<4.87).flatMap(r=>r.triangles));
 const external=[],room=[];
 for(let i=0;i<g.index.count;i+=3)(inside.has(i)?room:external).push(g.index.getX(i),g.index.getX(i+1),g.index.getX(i+2));
 if(!room.length||!external.length||Array.isArray(mesh.material))throw Error('Noodle shop: invalid original material split');
 next.setIndex([...external,...room]);next.clearGroups();
 next.addGroup(0,external.length,0);next.addGroup(external.length,room.length,1);
 next.computeBoundingBox();next.computeBoundingSphere();
 const interior=mesh.material.clone();interior.name='Noodle interior / original textures';
 interior.color.setScalar(.85);interior.emissiveIntensity=.20;
 mesh.geometry=next;mesh.material=[mesh.material,interior];
}

// Add detail to the existing counter and preparation area, not another
// room or furniture layer. Vertex colors allow a single static draw call,
// sharing one geometry across all instances; no lights or per-frame work.
function diningDetails(root){
 const geometries=[],dummy=new THREE.Object3D();
 function add(g,pos,scale,color,ry=0){
  dummy.position.set(...pos);dummy.scale.set(...scale);dummy.rotation.set(0,ry,0);dummy.updateMatrix();
  const geo=g.index?g.toNonIndexed():g;
  if(geo!==g)g.dispose();
  geo.applyMatrix4(dummy.matrix);
  const c=new THREE.Color(color),colors=new Float32Array(geo.attributes.position.count*3);
  for(let i=0;i<colors.length;i+=3){colors[i]=c.r;colors[i+1]=c.g;colors[i+2]=c.b;}
  geo.setAttribute('color',new THREE.BufferAttribute(colors,3));geometries.push(geo);
 }
 const box=(p,s,c,yaw=0)=>add(new THREE.BoxGeometry(1,1,1),p,s,c,yaw);
 const cyl=(p,s,c,top=1,bottom=1)=>add(new THREE.CylinderGeometry(top/2,bottom/2,1,12),p,s,c);
 const ball=(p,s,c)=>add(new THREE.SphereGeometry(.5,10,6),p,s,c);
 // The source counter top is y=1.05; its clear customer strip is x=.02..25.
 const bowl=(x,y,z,filled)=>{
  const profile=[[0,0],[.042,0],[.050,.013],[.102,.067],[.105,.075],[.096,.075],[.092,.064],[.045,.019],[0,.019]];
  add(new THREE.LatheGeometry(profile.map(p=>new THREE.Vector2(...p)),16),[x,y,z],[1,1,1],0xe8dfce);
  if(filled){
   cyl([x,y+.056,z],[.174,.012,.174],0xc98b38);
   for(let i=0;i<5;i++){
    const a=i*1.65;
    ball([x+.042*Math.cos(a),y+.066,z+.042*Math.sin(a)],[.064,.018,.032],i%2?0xf6d979:0xe9b657);
   }
   ball([x-.040,y+.069,z-.012],[.060,.020,.043],0xfff0d7);
   ball([x-.040,y+.079,z-.012],[.026,.012,.025],0xe4a52e);
   for(let i=0;i<4;i++)box([x+.032+i*.010,y+.071,z+.024],[.018,.012,.009],0x508044,i*.5);
  }
 };
 for(const [i,originalZ] of [3.70,2.98,2.26,1.54,.82,.10].entries()){
  const z=originalZ-.35;
  bowl(.13,1.05,z,i%3!==2);
  box([.13,1.055,z+.153],[.145,.009,.045],0xb94a35);
  for(const x of [.095,.115])box([x,1.065,z+.185],[.009,.009,.24],0x9c6a37);
  cyl([.14,1.096,z-.19],[.068,.092,.068],0xddd8bb,.94,.76);
 }
 // Kitchen worktop and shelf contents follow their original positions.
 box([-1.68,.928,2.10],[.42,.043,.48],0xb99163);
 for(let i=0;i<4;i++)box([-1.71+i*.055,.958,2.10],[.044,.018,.13],0x619353);
 for(const z of [.32,.58]){bowl(-1.72,.90,z,false);bowl(-1.72,.922,z,false);}
 for(const z of [-.42,-.19,.04]){
  cyl([-1.98,1.43,z],[.12,.19,.12],0x916b42,.94,1);
  cyl([-1.98,1.535,z],[.125,.025,.125],0x262b2c);
 }
 for(let i=0;i<4;i++){
  cyl([-1.99,1.71,-.47+i*.26],[.14,.20,.14],i%2?0x9f4333:0x9d804c);
  cyl([-1.99,1.82,-.47+i*.26],[.146,.025,.146],0xe4d8b8);
 }
 // Compact register and visible payment display on the existing counter.
 box([-.13,1.102,3.88],[.22,.10,.25],0x292f32);
 box([-.13,1.195,3.88],[.045,.105,.19],0x344d58);
 box([-.103,1.195,3.88],[.008,.062,.145],0x8dbfad);
 // Two discreet ceiling luminaires. They use the existing pooled shop
 // lighting; the geometry itself does not create any extra light source.
 for(const z of [.35,2.75]){
  box([.92,2.245,z],[.32,.08,1.02],0x62584f);
  box([.92,2.194,z],[.275,.028,.96],0xffedc5);
 }
 const geometry=mergeGeometries(geometries,false);
 for(const g of geometries)g.dispose();
 if(!geometry)throw Error('Noodle shop detail batch failed');
 geometry.computeBoundingBox();geometry.computeBoundingSphere();
 const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.79}));
 mesh.name='NoodleShopDiningDetails';mesh.userData.noodleShopDetail=true;mesh.receiveShadow=true;mesh.castShadow=false;
 root.add(mesh);
}

// The source includes deliberately blank sign art. Place two lightweight
// original lettering panels over only the blank areas of its existing
// exterior sign and menu board. A small shared pixel atlas needs no DOM,
// network request, webfont, runtime canvas or per-frame texture upload.
function shopSigns(root){
 const w=512,h=256,data=new Uint8Array(w*h*4);
 const glyphs={
  R:['11110','10001','10001','11110','10100','10010','10001'],
  A:['01110','10001','10001','11111','10001','10001','10001'],
  M:['10001','11011','10101','10101','10001','10001','10001'],
  E:['11111','10000','10000','11110','10000','10000','11111'],
  N:['10001','11001','10101','10011','10001','10001','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'],
  H:['10001','10001','10001','11111','10001','10001','10001'],
  O:['01110','10001','10001','10001','10001','10001','01110'],
  Y:['10001','10001','01010','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'],
  I:['11111','00100','00100','00100','00100','00100','11111'],
  V:['10001','10001','10001','10001','10001','01010','00100'],
  G:['01110','10001','10000','10111','10001','10001','01110']
 };
 function rect(x,y,d,b,color){
  for(let j=y;j<y+b;j++)for(let i=x;i<x+d;i++){
   const k=((h-1-j)*w+i)*4;data[k]=color[0];data[k+1]=color[1];data[k+2]=color[2];data[k+3]=255;
  }
 }
 function label(value,x,y,scale,color){
  for(const [i,ch] of [...value].entries())for(const [j,row] of glyphs[ch].entries())for(let k=0;k<5;k++)if(row[k]==='1')rect(x+(i*6+k)*scale,y+j*scale,scale,scale,color);
 }
 rect(0,0,w,128,[155,22,25]);label('RAMEN',111,29,10,[255,246,225]);
 rect(0,128,w,128,[236,221,188]);rect(0,128,w,58,[103,39,34]);label('RAMEN',198,143,4,[255,247,224]);
 label('SHOYU',32,207,4,[71,44,35]);label('MISO',208,207,4,[71,44,35]);label('VEGGIE',342,207,4,[71,44,35]);
 const texture=new THREE.DataTexture(data,w,h,THREE.RGBAFormat);
 texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;
 function panel(x,y,z,width,height,v){
  const g=new THREE.PlaneGeometry(width,height),uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setY(i,v+.006+uv.getY(i)*.488);
  return g.translate(x,y,z);
 }
 const panels=[panel(.30,3.24,5.226,2.8,.24,.5),panel(-.40,2.00,-1.482,1.68,.42,0)];
 const geometry=mergeGeometries(panels,false);panels.forEach(g=>g.dispose());
 const material=new THREE.MeshStandardMaterial({map:texture,emissiveMap:texture,emissive:0xffffff,emissiveIntensity:.24,roughness:.88});
 const mesh=new THREE.Mesh(geometry,material);mesh.name='NoodleShopLettering';mesh.userData.noodleShopDetail=true;mesh.receiveShadow=true;
 root.add(mesh);
}

export function prepareNoodleShop(root,record){
 if(!noodleShopSource(record)||root.userData.noodleShopPrepared)return root;
 const shell=root.getObjectByName('noodle_shop'),interior=root.getObjectByName('noodle_lit');
 if(!shell?.isMesh||!interior?.isMesh)throw Error('Noodle shop: missing original shell/interior');
 removeLooseCables(shell);
 prepareInterior(interior);
 diningDetails(root);
 shopSigns(root);
 root.userData.noodleShopPrepared=true;root.updateWorldMatrix(true,true);
 return root;
}

// The original interior only occupies the front 6.35 m of the 10 m
// external shell. Derive compact collision boxes from the actual source
// components after fitting, rather than filling the whole exterior.
export function noodleShopObstacles(root){
 const interior=root.getObjectByName('noodle_lit');
 if(!interior?.isMesh)throw Error('Noodle shop: missing original interior');
 const boxes=components(interior).map(p=>p.box);
 const dims=b=>b.getSize(new THREE.Vector3()),center=b=>b.getCenter(new THREE.Vector3());
 const room=boxes.find(b=>dims(b).x>4.1&&dims(b).z>6&&dims(b).y>2.1);
 if(!room)throw Error('Noodle shop: missing enclosed dining room');
 const floor=room.min.y,roof=room.max.y,back=room.min.z;
 // Verify the visible back wall at player height, including its middle
 // and both sides. A blind AABB could otherwise seal a real rear door.
 const ray=new THREE.Raycaster(),materials=Array.isArray(interior.material)?interior.material:[interior.material],sides=materials.map(m=>m.side);
 materials.forEach(m=>m.side=THREE.DoubleSide);
 try{
  for(const x of [room.min.x+.2,0,room.max.x-.2])for(const y of [floor+.25,floor+.85,floor+1.6]){
   ray.set(new THREE.Vector3(x,y,back+.20),new THREE.Vector3(0,0,-1));ray.near=0;ray.far=.24;
   if(!ray.intersectObject(interior,false).some(h=>Math.abs(h.point.z-back)<.035))
    throw Error('Noodle shop: rear partition is not a continuous wall');
  }
 }finally{materials.forEach((m,i)=>m.side=sides[i]);}
 const out=[],add=(node,box)=>out.push({node,bounds:[box.min.toArray(),dims(box).toArray()]});
 add('NoodleRearPartition',new THREE.Box3(new THREE.Vector3(room.min.x-.05,floor,back-.08),new THREE.Vector3(room.max.x+.05,roof,back+.04)));
 // The counter and its six stools are separate connected components.
 const counter=boxes.filter(b=>dims(b).z>4.6&&dims(b).z<5.1&&Math.abs(center(b).x)<.25&&b.max.y<floor+1.5);
 const kitchen=boxes.find(b=>dims(b).z>4.5&&dims(b).z<5.1&&center(b).x<-1.5&&b.min.y<floor+.05&&b.max.y<floor+1.2);
 if(counter.length!==3||!kitchen)throw Error('Noodle shop: original counter or kitchen missing');
 const combined=new THREE.Box3();for(const b of counter)combined.union(b);
 add('NoodleCounter',combined);add('NoodleKitchen',kitchen);
 const vending=components(root.getObjectByName('noodle_shop')).map(p=>p.box).find(b=>{
  const c=center(b),d=dims(b);return c.x>1.3&&c.x<1.8&&c.z>4.2&&c.z<4.65&&d.x>.55&&d.x<.8&&d.z>.45&&d.z<.65&&d.y>1.6&&d.y<1.9;
 });
 if(!vending)throw Error('Noodle shop: original entrance vending machine missing');
 add('NoodleVending',vending);
 const stools=boxes.filter(b=>center(b).x>.4&&center(b).x<.7&&dims(b).x>.30&&dims(b).x<.40&&dims(b).z>.30&&dims(b).z<.40&&b.min.y<floor+.05&&dims(b).y<.06).sort((a,b)=>a.min.z-b.min.z);
 if(stools.length!==6)throw Error('Noodle shop: six original stools required');
 stools.forEach((b,i)=>{
  const seat=boxes.find(q=>Math.abs(center(q).z-center(b).z)<.03&&Math.abs(center(q).x-center(b).x)<.03&&dims(q).x>.30&&q.min.y>floor+.5&&q.max.y<floor+.9);
  if(!seat)throw Error('Noodle shop: missing stool seat');
  add('NoodleStool'+i,b.clone().union(seat));
 });
 return out;
}

// Keep the pooled light at the two new ceiling diffusers, in the same
// canonical metric frame as the native collision profile.
export function noodleShopLights(root){
 const details=root.getObjectByName('NoodleShopDiningDetails');
 if(!details)throw Error('Noodle shop: missing dining detail geometry');
 return [.35,2.75].map(z=>details.localToWorld(new THREE.Vector3(.92,2.12,z)).toArray());
}
