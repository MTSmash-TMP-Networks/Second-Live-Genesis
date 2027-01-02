import {ModelBank,parkBedModel,installPark,shelterInfo} from './park_models.js';
import {CurvedImpacts} from './curved_impact.js';
import {collapseSections,setStructuralCuts,restoreCuts,shedSections,stopSections} from './structure_fracture.js';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {prepareImportedWorldModel} from './model_texture_loader.js';
import {terrainHeight} from './world_collision_math.js';
import {courtLines} from './beach_volley.js';
import {snowSurface} from './street_finish.js';

const beachFiles={
 'beach-bar':'tiki-bar.glb?v=bae1973c678a',
 bed:'lounger.glb?v=38c3f339f1e7',
 umbrella:'umbrella.glb?v=a6e0fb69f0b3'
};

// Tint alternating canvas panels, leaving the wooden shaft and base untouched.
// The colour of each parasol still comes from its server-side fixture.
function beachCanvas(material){
 material.onBeforeCompile=shader=>{
  const varying='varying vec3 beachLocal;\n';
  shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>',
   '#include <begin_vertex>\nbeachLocal=position;');
  shader.fragmentShader=varying+shader.fragmentShader.replace('#include <color_fragment>',`
   #ifdef USE_COLOR
    vec2 p=beachLocal.xz;
    float seam=p.x*p.y*(p.x*p.x-p.y*p.y);
    float aa=max(.00001,fwidth(seam));
    float fabric=step(1.75,beachLocal.y)*smoothstep(.002,.005,dot(p,p));
    diffuseColor.rgb*=mix(vec3(1.),vColor.rgb,fabric*smoothstep(-aa,aa,seam));
   #endif
  `);
 };
}

function beachBatch(type,model,parts){
 const mesh=new THREE.InstancedMesh(model.geometry,model.material,parts.length);
 mesh.name=type==='beach-bar'?type:type==='bed'?'beach-lounger':'beach-umbrella';
 const matrix=new THREE.Matrix4(),color=new THREE.Color();
 parts.forEach(({bounds:[[x,y,z],[w,h,d]],side,color:tint},i)=>{
  // Beach GLBs are authored in metres, with Y=0 at the measured sand level.
  // The head end faces -X. Keep the centre and heading of the bed pose.
  const dir=side===-1?-1:1;
  if(type==='beach-bar'){
   // The server anchors the counter. The GLB origin is 22 cm behind it.
   matrix.makeRotationY(Math.PI/2);
   mesh.setMatrixAt(i,matrix.setPosition(x+w/2-.22,y,z+d/2));
   return;
  }
  if(type==='bed')matrix.makeScale(dir*w/2.15,h/.84,dir*d/.86);
  else{
   matrix.makeScale(1,h/2.38,1);
   mesh.setColorAt(i,color.setHex(tint?0xff6845:0x26accb));
  }
  mesh.setMatrixAt(i,matrix.setPosition(x+w/2,y,z+d/2));
 });
 mesh.computeBoundingSphere();mesh.receiveShadow=mesh.castShadow=true;
 return mesh;
}

function releaseBeach(model){
 if(!model)return;
 model.geometry.dispose();
 model.material.map?.dispose();
 model.material.map?.image?.close?.();
 model.material.dispose();
}

// Share the bus bay, waiting area and boarding stripe with vegetation clearance.
export function transitSlabs({position,board,yaw,shelter}){
 const slab=(mat,[x,,z],w,d,y)=>({kind:'transit-stop',mat,x,y,z,w,d,yaw});
 return [
  slab('bay',position,2.7,6.5,.024),
  slab('path',shelter?[(board[0]+shelter[0])/2,0,(board[2]+shelter[2])/2]:board,shelter?1.86+Math.hypot(board[0]-shelter[0],board[2]-shelter[2]):1.35,5.7,.030),
  slab('mark',[board[0]-.7*Math.cos(yaw),0,board[2]+.7*Math.sin(yaw)],.075,5.6,.049)
 ];
}

// Fixed, tiling linear-colour samples, shared across every park. Grain runs
// along the slat. The other tiles use the same aggregate at two scales.
function parkTile(kind){
 const n=kind==='gravel'?128:256,data=new Uint8Array(4*n*n);
 let seed=814;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>24)/256;
 for(let y=0;y<n;y++){
  const bend=.8*Math.sin(y*Math.PI/128)+.41*Math.sin(y*Math.PI/32);
  for(let x=0;x<n;x++){
   const k=4*(x+y*n),dust=random(),u=x+bend;
   let value;
   if(kind==='timber'){
    const band=Math.sin(u*Math.PI/8+1.6*Math.sin(u*Math.PI/32));
    value=218+17*band+11*Math.sin(7*Math.PI*u/16+band)+32*(dust-.5)-(Math.abs(band)>.95?31:0);
   }else if(kind==='paving'){
    const row=y>>4,col=((x+(row%2)*32)&255)>>6;
    value=205+9*Math.sin(row*31+col*72)+36*(dust-.5);
    if(!(y%16)||!((x+(row%2)*32)%64))value*=.52;
   }else value=210+(dust-.5)*87-(dust<.06?42:0);
   data[k]=data[k+1]=data[k+2]=Math.min(255,value);data[k+3]=255;
  }
 }
 const map=new THREE.DataTexture(data,n,n);
 map.wrapS=map.wrapT=THREE.RepeatWrapping;
 map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;
 map.needsUpdate=true;
 return map;
}

// One extruded section per material. The bevel stays visible from either
// side and on the ends without any transparent strips or extra meshes.
function railSection(corner){
 const shape=new THREE.Shape(),a=.5-corner;
 shape.moveTo(-a,-.5);
 for(const [x,y] of [[a,-.5],[.5,-a],[.5,a],[a,.5],[-a,.5],[-.5,a],[-.5,-a]])shape.lineTo(x,y);
 shape.closePath();
 const g=new THREE.ExtrudeGeometry(shape,{depth:1,bevelEnabled:false}).translate(0,0,-.5);
 const {position:p,uv,normal}=g.attributes;
 for(let i=0;i<p.count;i++){
  const x=p.getX(i),y=p.getY(i);
  if(normal.getZ(i))uv.setXY(i,x,y);
  else uv.setXY(i,x*.16+y*.14,p.getZ(i)*3);
 }
 return g;
}

// Each flower and its leaves use a shared low-poly rosette. Tint the roots
// and curl the leaf tips away from the stem for depth in close-up views.
function rosette(petals){
 const p=[],tints=[],index=[],count=petals?7:13;
 function vertex(a,r,h,c){
  p.push(r*Math.cos(a),h,r*Math.sin(a));tints.push(...c);
  return tints.length/3-1;
 }
 const warm=[1,.47,.03],gold=[.95,.28,.01],green=[.14,.28,.05];
 const center=petals?vertex(0,0,.26,warm):0;
 for(let i=0;i<count;i++){
  const a=i*Math.PI*2/count,f=.85+.15*Math.sin(i*2.7);
  if(petals){
   const da=Math.PI/count;
   const left=vertex(a-da,.125,.15,gold),right=vertex(a+da,.125,.15,gold);
   const v=vertex(a-.30,.37,.09,[1,.85,.58]),w=vertex(a+.30,.37,.09,[1,.85,.58]);
   const tip=vertex(a,.5,.28*f,[1,1,1]);
   index.push(center,right,left,left,right,v,v,right,w,v,w,tip);
  }else{
   const base=vertex(a,.014,-.47,green),height=i%2?.24:-.03;
   const shade=[.22,.47,.09],fresh=[.50,.79,.19];
   const left=vertex(a-.36,.28*f,height,shade),right=vertex(a+.36,.28*f,height,shade);
   const ridge=vertex(a,.32*f,height+.1,fresh);
   const tip=vertex(a,.51*f,height-.17+.18*Math.cos(2.4*i),shade);
   index.push(base,left,ridge,base,ridge,right,left,tip,ridge,ridge,tip,right);
   if(i<3){
    const t=i*Math.PI*2/3,b=t+Math.PI*2/3;
    const k=vertex(t,.013,-.42,green);
    vertex(t,.013,.473,green);vertex(b,.013,.473,green);vertex(b,.013,-.42,green);
    index.push(k,k+1,k+2,k,k+2,k+3);
   }
  }
 }
 const g=new THREE.BufferGeometry();g.setIndex(index);
 g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
 g.setAttribute('color',new THREE.Float32BufferAttribute(tints,3));g.computeVertexNormals();
 return g;
}

let sharedParkDetails;
function parkDetails(){
 if(sharedParkDetails)return sharedParkDetails;
 const pole=new THREE.CylinderGeometry(.5,.5,1,10);
 return sharedParkDetails={
  geometry:{wood:railSection(.075),metal:pole,stone:railSection(.04),foliage:rosette(false),
            flower:rosette(true),cord:new THREE.CylinderGeometry(.5,.5,1,5),padding:pole},
  timber:parkTile('timber'),gravel:parkTile('gravel'),paving:parkTile('paving')
 };
}

function parkBoard(row,x,y,z,d){
 const canvas=document.createElement('canvas');canvas.width=640;canvas.height=288;
 const c=canvas.getContext('2d'),bus=row.kind==='transit-stop',destination=row.platform?.destination;
 const disc=(u,v,r,color)=>{
  c.fillStyle=color;c.beginPath();c.arc(u,v,r,0,Math.PI*2);c.fill();
 };
 c.fillStyle=bus?'#f6f7ee':'#164a3e';c.fillRect(0,0,640,288);
 c.strokeStyle=bus?'#293942':'#c8d8bf';c.lineWidth=5;c.strokeRect(8,8,624,272);
 c.textAlign='center';c.textBaseline='middle';
 if(bus){
  disc(101,103,63,'#17703f');disc(101,103,53,'#ffde34');
  c.font='bold 86px sans-serif';c.fillStyle='#17703f';c.fillText('H',101,103);
  c.fillStyle='#172c3c';c.font='bold 67px sans-serif';c.fillText(row.label,389,103,407);
  c.fillRect(14,190,612,84);
  c.fillStyle='#fff';c.font='bold 46px sans-serif';c.fillText(destination?'→ '+destination:'Bushaltestelle',320,232,535);
 }else{
  c.fillStyle='#d9e3bc';c.fillRect(313,74,14,39);
  for(const [u,v] of [[298,70],[341,70],[320,53]])disc(u,v,23,'#d9e3bc');
  c.fillStyle='#fcf8df';c.font='bold 70px sans-serif';c.fillText(row.label,320,186,550);
 }
 for(const u of [25,615])for(const v of [25,263]){
  disc(u,v,6,'#293337');disc(u-1,v-1,4,'#afbabe');
 }
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
 const mat=new THREE.MeshBasicMaterial({map});
 const mesh=new THREE.Mesh(new THREE.PlaneGeometry(d-.032,.474),mat);
 mesh.rotation.y=-row.side*Math.PI/2;mesh.position.set(x-row.side*.044,y+1.25,z);
 return mesh;
}

// Each park uses at most nine instanced material batches, regardless of the
// number of slats or flowers. The same authoritative boxes drive collisions.
export class PublicParks {
 constructor(root,snowCover){
  this.root=root;this.key='';this.cube=new THREE.BoxGeometry(1,1,1);
  this.impacts=new CurvedImpacts();this.fractures={};this.materials={};this.batches=new Map();this.fixtures=new Map();
  const {geometry,timber,gravel,paving}=parkDetails();this.geometry=geometry;
  for(const [name,color,metalness] of [
   ['rubble',0xffffff,0],['lawn',0x71924e,0],['path',0xb7a58b,0],['wood',0xb77841,0],
   ['metal',0xffffff,.38],['stone',0xaaa18b,0],['soil',0x67523d,0],
   ['foliage',0xffffff,0],['flower',0xffffff,0],['sign',0x324445,.24],['canvas',0xf6e9cf,0],['padding',0xffffff,0],['cord',0x202c2e,0],['bay',0x727674,0],['mark',0xeac364,0]
  ]){
   const mat=new THREE.MeshStandardMaterial({color,roughness:.89,metalness});
   if(name==='wood'){mat.map=timber;mat.roughness=.66;}
   if(name==='path')mat.map=paving;
   if(['bay','stone','soil'].includes(name))mat.map=gravel;
   if(name==='metal')mat.roughness=.54;
   if(name==='flower'||name==='foliage'){mat.vertexColors=true;mat.side=THREE.DoubleSide;}
   if(name!=='sign')snowSurface(mat,snowCover,name==='foliage'||name==='flower'?'leaf':undefined);
   this.materials[name]=mat;
  }
  this.parkModels=new ModelBank(snowCover);this.parkReady=Promise.resolve();
  this.signs=[];this.snowCover=snowCover;this.beachModels=new Map();this.beachReady=Promise.resolve();
 }
 setTerrain(doc){this.terrain=doc;this.lines?.userData.fit(doc);if(this.debris?.visible)this.scatter();}
 // Keep the original poses and alternating parasol colours. Compacting live
 // instances leaves neither degenerate transforms nor invisible ray hits.
 batch(mesh,parts){
  if(!parts.some(p=>p?.id))return;
  const batch={parts,poses:mesh.instanceMatrix.array.slice(),colors:mesh.instanceColor?.array.slice()};
  this.batches.set(mesh,batch);
  this.refresh(mesh,batch);
 }
 refresh(mesh,{parts,poses,colors}){
  const color=new THREE.Color();
  const batch=this.batches.get(mesh);batch.live=[];
  mesh.count=0;
  for(let i=0;i<parts.length;i++){
   const hp=this.fixtures.get(parts[i]?.id)?.hp??100;
   if(hp<=0)continue;
   const dest=mesh.count++;batch.live.push(parts[i]);
   mesh.instanceMatrix.array.set(poses.subarray(i*16,i*16+16),dest*16);
   if(colors)color.fromArray(colors,i*3);else color.setScalar(1);
   mesh.setColorAt(dest,color.multiplyScalar(.23+.0077*hp));
  }
  mesh.visible=mesh.count>0;
  mesh.instanceMatrix.needsUpdate=true;
  if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
 }
 label(mesh,part){
  const state=this.fixtures.get(part.id);
  if(!state)return;
  state.labels.push(mesh);
  mesh.visible=state.hp>0;mesh.material.color.copy(mesh.userData.baseTint||new THREE.Color(1,1,1)).multiplyScalar(.23+.0077*state.hp);
 }
 applyBarCuts(){
  const meshes=[];
  for(const [mesh,batch] of this.batches)if(batch.parts.some(p=>p?.type==='beach-bar'))meshes.push(mesh);
  const state=this.fixtures.get('beach-east:bar');
  if(state)meshes.push(...state.labels);
  setStructuralCuts(this.root,state?.hp?this.barFracture:null,{meshes});
 }
 applyImpacts(){
  for(const [id,state] of this.fixtures){
   if(!state.hp||!this.fractures[id]?.point){this.impacts.delete(id);continue;}
   const sources=[];
   for(const [mesh,batch] of this.batches){
    batch.live?.forEach((part,instance)=>{if(part?.id===id)sources.push({mesh,instance});});
   }
   this.impacts.set(id,this.root,sources,this.fractures[id],state.hp,state.part.type==='umbrella'?.13:.16);
  }
 }
 setDamage(damage={},fractures={}){
  const key='beach-east:bar',record=fractures[key],before=this.barFracture;
  const hp=damage[key]??100,prior=this.damage?.[key]??100;
  const count=before?.cuts?.length||0;
  if(this.damage&&record?.cuts?.length>count)shedSections(this.root,key,record.cuts.slice(count),record.point,true);
  else if(this.damage&&prior&&hp===0){
   const parts=Array.from(this.fixtures.values()).map(s=>s.part).filter(p=>p.type==='beach-bar'||p.type==='bar-frame');
   const bar=this.root.getObjectByName('beach-bar'),batches=[];
   if(bar)bar.traverseVisible(mesh=>{if(mesh.isMesh)batches.push({mesh});});
   const lo=[0,1,2].map(j=>Math.min(...parts.map(p=>p.bounds[0][j])));
   const size=lo.map((a,j)=>Math.max(...parts.map(p=>p.bounds[0][j]+p.bounds[1][j]))-a);
   if(!bar||!parts.length||!collapseSections(this.root,key,[lo,size],batches))
    shedSections(this.root,key,parts.map(p=>p.bounds.flat()),before?.point,true);
  }else if(hp===100)stopSections(this.root,key);
  const refreshBar=hp!==prior||JSON.stringify(record?.cuts)!==JSON.stringify(before?.cuts);
  if(refreshBar)restoreCuts(this.root);
  this.barFracture=record;
  this.damage=damage;this.fractures=fractures;
  let changed=null,scatter=false;
  for(const [id,state] of this.fixtures){
   const hp=damage[id]??100;
   if(state.hp===hp)continue;
   if((hp>0)!==(state.hp>0))scatter=true;
   state.hp=hp;
   (changed??=new Set()).add(id);
   for(const mesh of state.labels){
    mesh.visible=hp>0;mesh.material.color.copy(mesh.userData.baseTint||new THREE.Color(1,1,1)).multiplyScalar(.23+.0077*hp);
   }
  }
  if(changed)for(const [mesh,batch] of this.batches){
   if(batch.parts.some(part=>changed.has(part?.id)))this.refresh(mesh,batch);
  }
  if(refreshBar)this.applyBarCuts();
  if(scatter)this.scatter();
  this.applyImpacts();
 }
 scatter(){
  // One draw for all parks, stops and beach wreckage. Anchor every shard
  // to the sand slope, with a stable pattern after reconnects and repairs.
  let debris=this.debris;
  if(debris)debris.count=0;
  for(const {part,hp} of this.fixtures.values()){
   if(hp>0||part.type==='bar-frame')continue;
   if(!debris){
    this.debris=debris=new THREE.InstancedMesh(this.cube,this.materials.rubble,this.fixtures.size*14);
    debris.name='Park and beach debris';debris.count=0;debris.receiveShadow=true;
    this.root.add(debris);
   }
   let seed=1;
   for(const ch of part.id)seed=Math.imul(seed,31)+ch.charCodeAt(0);
   const rand=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
   const [[bx,by,bz],[w,,d]]=part.bounds,pose=new THREE.Object3D(),color=new THREE.Color();
   const bar=part.type==='beach-bar',net=part.type==='volley-net',stone=part.type==='planter';
   const canvas=part.type==='umbrella'||net,metal=part.type==='volley-post'||part.type==='sign';
   for(let i=0;i<(bar?14:7);i++){
    const x=bx+w*.5+(rand()-.5)*Math.max(bar?2:.85,w),z=bz+d*.5+(rand()-.5)*Math.max(.85,d);
    const y=this.terrain?terrainHeight(this.terrain,x,z):by-(net?1.25:0);
    const beam=!(i%3)&&!stone,thickness=beam?.048:stone?.13:.032;
    pose.scale.set(beam?.45+rand()*(bar?1.2:.49):.16+rand()*.19,thickness,beam?.071:.085+rand()*.15);
    pose.position.set(x,y+.045+thickness*.5+rand()*.028,z);
    pose.rotation.set(rand()*.36-.18,(w>d?0:Math.PI*.5)+rand()*1.8-.9,rand()*.16-.08);
    pose.updateMatrix();
    color.setHex(stone?0x9b9586:metal||i===0?0x464747:canvas&&!beam?(part.color?0xff6845:0x26accb):0x96663e);
    debris.setMatrixAt(debris.count,pose.matrix);
    debris.setColorAt(debris.count++,color.multiplyScalar(.25+rand()*.67));
   }
  }
  if(!debris)return;
  debris.visible=debris.count>0;
  if(debris.visible){
   debris.instanceMatrix.needsUpdate=true;debris.instanceColor.needsUpdate=true;
   debris.computeBoundingSphere();
  }
 }
 set(rows){
  const key=JSON.stringify(rows,(k,v)=>k==='hp'?undefined:v);
  if(key===this.key&&!this.parkError)return;
  this.key=key;
  this.impacts.clear();restoreCuts(this.root);stopSections(this.root,'beach-east:bar');
  // Front and back of a bus sign share their texture, material and plane.
  const signResources=new Set();
  for(const mesh of this.signs){
   signResources.add(mesh.material);signResources.add(mesh.geometry);
   if(mesh.material.map)signResources.add(mesh.material.map);
  }
  for(const resource of signResources)resource.dispose();
  this.root.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
  this.batches.clear();this.fixtures.clear();this.debris=null;
  this.lines=null;this.signs=[];this.root.clear();
  if(!rows.some(row=>row.kind==='beach')){
   for(const asset of this.beachModels.values())asset.ready.then(releaseBeach);
   this.beachModels.clear();
  }
  if(!rows.some(row=>row.kind==='park'||row.platform?.shelter)||this.parkError)this.parkModels.dispose();
  this.parkError=null;
  const pending=[],parks=[];
  for(const row of rows){
   for(const part of row.colliders)if(part.id){
    const hp=this.damage?this.damage[part.id]??100:part.hp??100;
    this.fixtures.set(part.id,{part,hp,labels:[]});
   }
   const group=new THREE.Group();group.name=row.label;this.root.add(group);
   if(row.kind==='beach'){
    if(typeof window!=='undefined')for(const type of Object.keys(beachFiles)){
     const parts=row.colliders.filter(part=>part.type===type);
     if(parts.length)pending.push(this.beach(group,type,parts));
    }
    this.build(group,{...row,colliders:row.colliders.filter(part=>!beachFiles[part.type])});
   }else{
    this.build(group,row);
    if((row.kind==='park'||row.platform?.shelter)&&typeof window!=='undefined')parks.push(installPark(this,group,row).catch(error=>{
     if(group.parent===this.root){this.parkError=error;console.warn('Parkmodell',row.id,error);}
    }));
   }
  }
  this.scatter();
  if(this.barFracture)this.applyBarCuts();
  this.applyImpacts();
  this.beachReady=Promise.all(pending);
  this.parkReady=Promise.all(parks);
 }
 barSign(group,bar){
  if(typeof document==='undefined')return;
  const [[x,y,z],[w,,d]]=bar.bounds;
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=128;
  const c=canvas.getContext('2d');
  c.fillStyle='#153e41';c.fillRect(0,0,768,128);
  c.strokeStyle='#e7b568';c.lineWidth=4;c.strokeRect(8,8,752,112);
  c.fillStyle='#ffd27e';c.beginPath();c.arc(81,66,34,Math.PI,0);c.fill();
  for(let i=0;i<3;i++)c.fillRect(42+i*6,71+i*9,78-i*12,4);
  c.font='bold 72px sans-serif';c.fillStyle='#fff3d4';c.textAlign='center';c.textBaseline='middle';
  c.fillText('S T R A N D B A R',429,67,570);
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
  const sign=new THREE.Mesh(new THREE.PlaneGeometry(2.22,.37),new THREE.MeshStandardMaterial({map,roughness:.92}));
  sign.rotation.y=Math.PI/2;sign.position.set(x+w+.2,y+2.035,z+d/2);
  group.add(sign);this.signs.push(sign);this.label(sign,bar);
 }
 async beach(group,type,parts){
  let asset=this.beachModels.get(type);
  if(!asset){
   asset={};this.beachModels.set(type,asset);
   asset.ready=new GLTFLoader().loadAsync('/assets/polyhaven/beach/'+beachFiles[type]).then(({scene})=>{
    const model=scene.children[0];
    if(!model?.isMesh||!model.material?.map)throw Error('Invalid beach model');
    if(type==='umbrella')beachCanvas(model.material);
    snowSurface(model.material,this.snowCover);
    asset.model=model;
    return model;
   }).catch(error=>console.warn('Strandmodell',type,error));
  }
  // Only install the original batch. The layout and its damage can change
  // during either the download or GPU preparation.
  const alive=()=>group.parent===this.root;
  if(!asset.model)await asset.ready;
  if(!alive()||!asset.model)return;
  const mesh=beachBatch(type,asset.model,parts);
  // Compile the instance-colour variant used by damage and parasol fabric.
  if(!mesh.instanceColor){mesh.setColorAt(0,new THREE.Color());mesh.instanceColor.array.fill(1);}
  await prepareImportedWorldModel(mesh,group,alive);
  if(!alive()){mesh.dispose();return;}
  if(type==='beach-bar')restoreCuts(this.root);
  this.batch(mesh,parts);group.add(mesh);
  if(type==='beach-bar')this.barSign(group,parts[0]);
  this.applyImpacts();
  if(type==='beach-bar'&&this.barFracture)this.applyBarCuts();
 }
 build(group,row){
  let fixture=null;
  const items=new Map(),add=(mat,x,y,z,w,h,d,roll=0,color=0xffffff,yaw=0)=>{
   if(!items.has(mat))items.set(mat,[]);
   items.get(mat).push([x,y,z,w,h,d,fixture,roll,color,yaw]);
  };
  const steel=0x536468,bolt=0xc4c9c1;
  const tube=(x,y,z,diameter,h,angle=0,color=steel)=>add('metal',x,y,z,diameter,h,diameter,angle,color);
  const surface=(bounds,mat,y)=>{
   const [[x,,z],[w,,d]]=bounds;
   if(mat!=='path'){add(mat,x+w/2,y,z+d/2,w,.025,d);return;}
   // Align the pavers to the narrow side of either path. Split long runs
   // inside the same batch so the tiles don't stretch across the park.
   const count=Math.max(1,Math.round(Math.max(w,d)/5.7));
   for(let i=0;i<count;i++){
    const t=(i+.5)/count;
    if(w>d)add(mat,x+w*t,y,z+d/2,d,.025,w/count,0,0xffffff,Math.PI/2);
    else add(mat,x+w/2,y,z+d*t,w,.025,d/count);
   }
  };
  if(row.kind==='park')surface(row.bounds,'lawn',.025);
  if(row.kind==='transit-stop'&&row.platform){
   for(const {mat,x,y,z,w,d,yaw} of transitSlabs(row.platform)){
    const mesh=new THREE.Mesh(this.cube,this.materials[mat]);
    mesh.position.set(x,y,z);mesh.scale.set(w,.024,d);mesh.rotation.y=yaw;
    mesh.receiveShadow=true;group.add(mesh);
   }
  }
  // The beach reserves sand around the counter, without paving over it.
  if(row.kind!=='beach')for(const path of row.paths)surface(path,'path',.047);
  for(const part of row.colliders){
   fixture=part;
   const [[bx,by,bz],[w,h,d]]=part.bounds,x=bx+w/2,z=bz+d/2;
   if(part.type==='volley-net'){
    this.lines=courtLines(part);this.lines.userData.fit(this.terrain);
    group.add(this.lines);this.signs.push(this.lines);
    // Round cords, canvas edge bindings and striped antennae.
    for(let i=1;i<56;i++)add('cord',bx+w*i/56,by+h/2,z,.007,h,.007);
    for(let i=1;i<10;i++)add('cord',x,by+h*i/10,z,.007,w,.007,Math.PI/2);
    for(const dy of [.033,h-.033])add('canvas',x,by+dy,z,w,.071,.023);
    for(const side of [-1,1]){
     const px=x+side*(w*.5-.15);
     add('canvas',px,by+h/2,z,.046,h,.028);
     for(let i=0;i<6;i++)add('padding',px,by+h+.05+i*.1,z,.021,.1,.021,0,i%2?0xf9f3dc:0xe2452a);
    }
   }else if(part.type==='volley-post'){
    tube(x,by+h/2,z,w*.68,h,0,0x89969d);
    add('padding',x,by+.61,z,w+.035,1.22,d+.035,0,0x14769d);
    for(const dy of [.12,.22,1.12])add('padding',x,by+dy,z,w+.045,.045,d+.045);
    for(const dy of [1.22,h-.02])tube(x,by+dy,z,w+.012,.044,0,bolt);
   }else if(part.type==='sofa'){
    if(part.model==='park-bench')continue;
    // Keep the five seat slats and dropped front edge below the hip joint.
    const side=part.side,back=x-side*(w/2-.096);
    for(let i=0;i<5;i++){
     const px=x+side*(i-2)*w/5;
     add('wood',px,by+(i===4?.458:.491),z,w/5-.012,.053,d,i===4?-side*.20:0,i===0?0xffffff:i%2?0xebe3d9:0xfdf6ed);
    }
    for(let i=0;i<4;i++)add('wood',back-side*.011*i,by+.595+i*.098,z,.05,.083,d,side*.112,i%2?0xf4eee1:0xffffff);
    for(const zz of [z-d*.409,z+d*.409]){
     // Tube frame, bolted feet and arm rails at either end of the seat.
     tube(x,by+.437,zz,.059,w-.025,Math.PI/2);
     for(const sign of [-1,1]){
      const foot=x+sign*.214;
      tube(foot,by+.23,zz,.055,.415);
      tube(foot,by+.053,zz,.115,.029);
     }
     tube(back-side*.046,by+.675,zz,.045,.489,side*.112);
     tube(x+side*.203,by+.595,zz,.041,.203);
     tube(x,by+.697,zz,.044,.46,Math.PI/2);
     add('wood',x,by+.72,zz,.077,.035,.462,0,0xf6e9d8,Math.PI/2);
     for(let i=0;i<4;i++)tube(back+side*(.026-.011*i),by+.595+i*.098,zz,.019,.004,Math.PI/2,bolt);
    }
   }else if(part.type==='planter'){
    // Recess the earth inside the rim and taper colour from roots to tips.
    add('stone',x,by+.157,z,w,.252,d);
    for(const side of [-1,1]){
     add('stone',x,by+.299,z+side*(d-.071)/2,w,.05,.071);
     add('stone',x+side*(w-.071)/2,by+.299,z,.071,.05,d-.142);
    }
    add('soil',x,by+.287,z,w-.126,.018,d-.126);
    if(parkBedModel(row))continue;
    const palette=[0xffbd34,0xffdc70,0xff743d,0xfffce5];
    for(let i=0;i<24;i++){
     const phase=i*2.39+z,scale=.865+.135*Math.cos(phase);
     const px=bx+.238+(w-.476)*Math.floor(i/3)/7+.014*Math.sin(phase);
     const pz=z+((i%3)-1)*.178+.017*Math.cos(phase);
     add('foliage',px,by+.335,pz,.436*scale,.17*scale,.385*scale,0,i%3?0x93bf80:0x84b462,phase);
     add('flower',px,by+.32+.083*scale,pz,.133*scale,.081,.133*scale,.44*Math.sin(phase),palette[(i+Math.floor(i/5))%4],phase);
    }
   }else if(part.type==='glass-bus-shelter'&&typeof document!=='undefined'){
    const display=shelterInfo(row,part);
    group.add(display);this.signs.push(display);this.label(display,part);
   }else if(part.type==='sign'){
    tube(x,by+.55,z,.074,1.1,0,0x657475);
    tube(x,by+.104,z,.115,.146);
    tube(x,by+.05,z,.194,.04,0,0x879594);
    tube(x,by+.98,z,.114,.096,0,0x879594);
    add('sign',x,by+1.25,z,.084,.5,d);
    if(typeof document!=='undefined'){
     const mesh=parkBoard(row,x,by,z,d);
     group.add(mesh);this.signs.push(mesh);this.label(mesh,part);
     if(row.kind==='transit-stop'){
      const other=mesh.clone();other.rotation.y+=Math.PI;other.position.x=x+row.side*.044;
      group.add(other);this.label(other,part);
     }
    }
   }
  }
  const pose=new THREE.Object3D(),color=new THREE.Color();
  for(const [name,boxes] of items){
   const mesh=new THREE.InstancedMesh(this.geometry[name]||this.cube,this.materials[name],boxes.length);
   for(let i=0;i<boxes.length;i++){
    const [x,y,z,w,h,d,,roll,tint,yaw]=boxes[i];
    pose.position.set(x,y,z);pose.scale.set(w,h,d);pose.rotation.set(0,yaw,roll);
    pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix);
    if(boxes[i][6])mesh.setColorAt(i,color.setHex(tint));
   }
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.receiveShadow=true;
   mesh.castShadow=!['lawn','path'].includes(name);
   this.batch(mesh,boxes.map(box=>box[6]));
   group.add(mesh);
  }
 }
}
