import {loadVerifiedModel} from './model_texture_loader.js';
import {CurvedImpacts} from './curved_impact.js';
import {collapseSections,setStructuralCuts,restoreCuts,shedSections,stopSections} from './structure_fracture.js';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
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

// Each park uses at most nine instanced material batches, regardless of the
// number of slats or flowers. The same authoritative boxes drive collisions.
export class PublicParks {
 constructor(root,snowCover){
  this.root=root;this.key='';this.cube=new THREE.BoxGeometry(1,1,1);this.canopy=new THREE.ConeGeometry(1,1,20,1,true);this.pole=new THREE.CylinderGeometry(.5,.5,1,12);
  this.impacts=new CurvedImpacts();this.fractures={};this.materials={};this.batches=new Map();this.fixtures=new Map();
  for(const [name,color,metalness] of [
   ['rubble',0xffffff,0],['lawn',0x71924e,0],['path',0xb7a58b,0],['wood',0x976438,0],
   ['metal',0x303a38,.35],['stone',0xaaa18b,0],['soil',0x67523d,0],
   ['foliage',0x497e32,0],['flower',0xf3bd59,0],['sign',0x375c43,0],['canvas',0xf6e9cf,0],['blue',0x247f9e,0],['coral',0xe8a04a,0],['bay',0x727674,0],['mark',0xeac364,0]
  ]){
   const mat=new THREE.MeshStandardMaterial({color,roughness:.89,metalness});
   if(!['flower','sign'].includes(name))snowSurface(mat,snowCover,name==='foliage'?'leaf':undefined);
   this.materials[name]=mat;
  }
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
  if(key===this.key)return;
  this.key=key;
  this.impacts.clear();restoreCuts(this.root);stopSections(this.root,'beach-east:bar');
  for(const mesh of this.signs){mesh.material.map?.dispose();mesh.material.dispose();mesh.geometry.dispose();}
  this.root.traverse(o=>{if(o.isInstancedMesh)o.dispose();if(o.userData.footballMaterial)o.material.dispose();});
  this.footballGroup=null;
  this.batches.clear();this.fixtures.clear();this.debris=null;
  this.lines=null;this.signs=[];this.root.clear();
  if(!rows.some(row=>row.kind==='beach')){
   for(const asset of this.beachModels.values())asset.ready.then(releaseBeach);
   this.beachModels.clear();
  }
  const pending=[];
  for(const row of rows){
   for(const part of row.colliders)if(part.id){
    const hp=this.damage?this.damage[part.id]??100:part.hp??100;
    this.fixtures.set(part.id,{part,hp,labels:[]});
   }
   const group=new THREE.Group();group.name=row.label;this.root.add(group);
   if(row.modelKey==='football-field'){
    this.footballGroup={group,row,installed:false};
    // Keep an actual visible signed pitch site even before the original
    // file finishes downloading. The foundation is below the model's turf.
    this.build(group,{...row,colliders:[]});
    const [x,y,z,yaw]=row.sign||[row.position[0],0,row.bounds[0][2]+row.bounds[1][2],0];
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=128;
    const c=canvas.getContext('2d');c.fillStyle='#206741';c.fillRect(0,0,512,128);c.strokeStyle='#e7e9dd';c.lineWidth=7;c.strokeRect(6,6,500,116);
    c.fillStyle='#fff';c.font='bold 54px sans-serif';c.textAlign='center';c.textBaseline='middle';c.fillText('FUSSBALLPLATZ',256,65,476);
    const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(3.2,.8),new THREE.MeshStandardMaterial({map,side:THREE.DoubleSide,roughness:.8}));
    sign.position.set(x,1.8,z);sign.rotation.y=yaw;group.add(sign);this.signs.push(sign);
    for(const a of [-1.25,1.25]){const pole=new THREE.Mesh(this.cube,this.materials.metal);pole.scale.set(.09,1.8,.09);pole.position.set(x+a*Math.cos(yaw),.9,z-a*Math.sin(yaw));group.add(pole);}

   }else if(row.kind==='beach'&&typeof window!=='undefined'){
    for(const type of Object.keys(beachFiles)){
     const parts=row.colliders.filter(part=>part.type===type);
     if(parts.length)pending.push(this.beach(group,type,parts));
    }
    this.build(group,{...row,colliders:row.colliders.filter(part=>!beachFiles[part.type])});
    const bar=row.colliders.find(p=>p.type==='beach-bar');
    if(bar)this.barSign(group,bar);
   }else this.build(group,row);
  }
  this.scatter();
  if(this.barFracture)this.applyBarCuts();
  this.applyImpacts();
  this.beachReady=Promise.all(pending);
 }
 updateFootballRange(player,radius,force=false){
  const entry=this.footballGroup;
  if(!entry||typeof window==='undefined')return;
  const [b,s]=entry.row.bounds;
  const distance=Math.hypot(Math.max(b[0]-player.x,0,player.x-b[0]-s[0]),Math.max(b[2]-player.z,0,player.z-b[2]-s[2]));
  entry.group.visible=distance<radius;
  if(entry.installed||entry.loading||(entry.retryAt||0)>performance.now()||(!force&&distance>Math.min(radius+20,100)))return;
  entry.loading=true;entry.error=null;
  this.footballAsset??=(async()=>{
   const base='/assets/polyhaven/residential/';
   const response=await fetch(base+'manifest.json',{cache:'no-store'});
   if(!response.ok)throw Error('Football manifest '+response.status);
   const manifest=await response.json(),record=manifest.files?.find(f=>f.file==='football-field-png.glb'&&f.sha256===entry.row.modelHash);
   if(!record)throw Error('Football model identity mismatch');
   return (await loadVerifiedModel(base,record,[],{reliable:true})).scene;
  })();
  this.footballAsset.then(template=>{
   if(this.footballGroup!==entry||entry.group.parent!==this.root)return;
   const model=template.clone(true);model.position.set(...entry.row.position);
   const parts=new Map(entry.row.colliders.map(p=>[p.node,p]));
   model.traverse(o=>{
    if(!o.isMesh)return;
    o.receiveShadow=true;o.castShadow=o.name!=='pitch';
    const part=parts.get(o.name);
    if(!part)return;
    o.material=o.material.clone();o.userData.footballMaterial=true;o.userData.baseTint=o.material.color.clone();
    this.label(o,part);
   });
   entry.group.add(model);entry.installed=true;entry.loading=false;
  }).catch(error=>{
   console.warn('Football field could not load',error);
   // Do not issue another download from every render frame.
   entry.loading=false;entry.error=String(error.message||error);entry.failures=(entry.failures||0)+1;entry.retryAt=performance.now()+Math.min(60000,3000*2**Math.min(entry.failures-1,5));this.footballAsset=null;
  });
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
   }).catch(error=>console.warn('Optional beach model',type,error));
  }
  // Render the lightweight fixtures immediately, even on offline or older
  // installations. A late response can only replace its own current batch.
  if(!asset.model){
   const start=group.children.length;
   this.build(group,{paths:[],colliders:parts});
   const temporary=group.children.slice(start);
   await asset.ready;
   if(group.parent!==this.root||!asset.model)return;
   if(type==='beach-bar')restoreCuts(this.root);
   for(const mesh of temporary){this.batches.delete(mesh);group.remove(mesh);mesh.dispose();}
  }
  const mesh=beachBatch(type,asset.model,parts);
  this.batch(mesh,parts);group.add(mesh);
  this.applyImpacts();
  if(type==='beach-bar'&&this.barFracture)this.applyBarCuts();
 }
 build(group,row){
  let fixture=null;
  const items=new Map(),add=(mat,x,y,z,w,h,d)=>{if(!items.has(mat))items.set(mat,[]);items.get(mat).push([x,y,z,w,h,d,fixture]);};
  const surface=(bounds,mat,y)=>{
   const [[x,,z],[w,,d]]=bounds;add(mat,x+w/2,y,z+d/2,w,.025,d);
  };
  if(row.kind==='park')surface(row.bounds,'lawn',row.modelKey==='football-field'?.012:.025);
  const shades=new Map(),posts=[];
  if(row.kind==='transit-stop'&&row.platform){
   const {position,board,yaw}=row.platform;
   const slab=(mat,p,w,d,y)=>{
    const mesh=new THREE.Mesh(this.cube,this.materials[mat]);
    mesh.position.set(p[0],y,p[2]);mesh.scale.set(w,.024,d);mesh.rotation.y=yaw;
    mesh.receiveShadow=true;group.add(mesh);
   };
   slab('bay',position,2.7,6.5,.024);
   slab('path',board,1.35,5.7,.030);
   // One unobtrusive painted boarding line beside the waiting area.
   slab('mark',[board[0]-.7*Math.cos(yaw),0,board[2]+.7*Math.sin(yaw)],.075,5.6,.049);
  }
  // The beach reserves sand around the counter, without paving over it.
  if(row.kind!=='beach')for(const path of row.paths)surface(path,'path',.047);
  for(const part of row.colliders){
   fixture=part;
   const [[bx,by,bz],[w,h,d]]=part.bounds,x=bx+w/2,z=bz+d/2;
   if(part.type==='volley-net'){
    this.lines=courtLines(part);this.lines.userData.fit(this.terrain);
    group.add(this.lines);this.signs.push(this.lines);
    // Single instanced batches for the dark cords, white tapes and bindings.
    for(let i=1;i<56;i++)add('sign',bx+w*i/56,by+h/2,z,.007,h,.007);
    for(let i=1;i<10;i++)add('sign',x,by+h*i/10,z,w,.007,.007);
    for(const dy of [.027,h-.035])add('canvas',x,by+dy,z,w,.07,.031);
    for(const side of [-1,1]){
     const px=x+side*(w*.5-.15);
     add('canvas',px,by+h/2,z,.046,h,.038);
     for(let i=0;i<6;i++)add(i%2?'canvas':'coral',px,by+h+.05+i*.1,z,.028,.1,.028);
    }
   }else if(part.type==='volley-post'){
    add('metal',x,by+h/2,z,w*.68,h,d*.68);
    add('blue',x,by+.61,z,w+.04,1.22,d+.04);
    for(const dy of [.12,.22,1.12,h])add('canvas',x,by+dy,z,w+.05,.045,d+.05);
   }else if(part.type==='beach-bar'){
    const cx=x-.22;
    add('wood',x,by+.5,z,w,1,d);
    add('sign',x,by+1.04,z,w+.04,.08,d);
    add('wood',cx-.73,by+.9,z,.16,1.8,d);
    for(const dx of [-.75,.62])for(const dz of [-1.3,1.3])
     add('wood',cx+dx,by+1.25,z+dz,.14,2.5,.14);
    for(let i=0;i<6;i++)add('wood',cx-.06,by+2.21+i*.192,z,2.54-i*.38,.22,3.5-i*.45);
   }else if(part.type==='sofa'){
    // Front is aligned with the server's chair_pose convention (world X).
    const back=x-part.side*(w/2-.055);
    for(const zz of [z-d*.36,z+d*.36]){
     add('metal',x,by+.40,zz,w*.88,.06,.10);
     for(const xx of [x-w*.32,x+w*.32])add('metal',xx,by+.22,zz,.07,.44,.09);
     add('metal',back,by+.48,zz,.066,.92,.07);
    }
    // The .66 m anchor is the hip joint. Leave room for the thighs and
    // round off the leading edge where the knees drop towards the path.
    for(let i=0;i<5;i++){
     const front=part.side===1?i:4-i;
     add('wood',bx+(i+.5)*w/5,by+(front===4?.447:.485),z,w/5-.013,.075,d);
    }
    for(let i=0;i<4;i++)add('wood',back,by+.60+i*.096,z,.08,.066,d);
   }else if(part.type==='bed'){
    // Match the GLB deck (0.615 m) and the rising head cushion during
    // streaming, so the hips and heels never sink through the fallback.
    for(const xx of [x-w*.37,x+w*.37])for(const zz of [z-d*.36,z+d*.36])
     add('metal',xx,by+.23,zz,.07,.50,.07);
    add('wood',x,by+.477,z,w,.09,d);
    add('canvas',x,by+.57,z,w-.08,.09,d-.08);
    for(let i=0;i<4;i++)add('blue',x-.15+i*.36,by+.615,z,.095,.012,d-.12);
    for(let i=0;i<4;i++){
     const rise=.04+i*.047;
     add('canvas',x-part.side*(.415+i*.177),by+.61+rise*.5,z,.177,rise,d-.08);
    }
   }else if(part.type==='umbrella'){
    posts.push(['metal',[x,by+1.075,z,.067,1.69,.067,part]],['stone',[x,by+.115,z,.44,.23,.44,part]]);
    const key=part.color?'coral':'blue';if(!shades.has(key))shades.set(key,[]);
    shades.get(key).push([x,by+2.145,z,1.0,.47,1.0,part]);
   }else if(part.type==='planter'){
    add('stone',x,by+.16,z,w,.32,d);
    add('soil',x,by+.327,z,w-.12,.015,d-.12);
    for(let i=0;i<8;i++){
     const px=bx+w*(i+.55)/8,pz=z+Math.sin(i*2.7)*d*.23;
     add('foliage',px,by+.38,pz,.19,.14,.21);
     add('flower',px,by+.455,pz,.095,.075,.095);
    }
   }else if(part.type==='sign'){
    add('metal',x,by+.62,z,.07,1.24,.07);
    add('sign',x,by+1.25,z,w,.50,d);
    if(typeof document!=='undefined'){
     const canvas=document.createElement('canvas');canvas.width=512;canvas.height=192;
     const c=canvas.getContext('2d');c.fillStyle='#375c43';c.fillRect(0,0,512,192);
     c.strokeStyle='#d5e0bb';c.lineWidth=7;c.strokeRect(12,12,488,168);
     c.fillStyle='#f8f2d9';c.font='bold 54px sans-serif';c.textAlign='center';c.textBaseline='middle';
     if(row.platform?.destination){
      c.fillText(row.label,256,66,454);
      c.fillStyle='#ffe2a6';c.font='bold 43px sans-serif';
      c.fillText('→ '+row.platform.destination,256,132,454);
     }else c.fillText(row.label,256,96,460);
     const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
     const mat=new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide});
     const mesh=new THREE.Mesh(new THREE.PlaneGeometry(d,.50),mat);
     mesh.rotation.y=-row.side*Math.PI/2;mesh.position.set(x-row.side*(w/2+.002),by+1.25,z);
     group.add(mesh);this.signs.push(mesh);this.label(mesh,part);
     if(row.platform?.destination){
      const other=mesh.clone();other.rotation.y+=Math.PI;other.position.x=x+row.side*(w/2+.002);
      group.add(other);this.label(other,part);
     }
    }
   }
  }
  const matrix=new THREE.Matrix4(),q=new THREE.Quaternion(),pos=new THREE.Vector3(),scale=new THREE.Vector3();
  for(const [name,boxes,geometry] of [...Array.from(items,([m,b])=>[m,b,this.cube]),...Array.from(shades,([m,b])=>[m,b,this.canopy]),...['metal','stone'].map(m=>[m,posts.filter(p=>p[0]===m).map(p=>p[1]),this.pole]).filter(([,p])=>p.length)]){
   const mesh=new THREE.InstancedMesh(geometry,this.materials[name],boxes.length);
   for(let i=0;i<boxes.length;i++){
    const [x,y,z,w,h,d]=boxes[i];matrix.compose(pos.set(x,y,z),q,scale.set(w,h,d));mesh.setMatrixAt(i,matrix);
   }
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.receiveShadow=true;
   mesh.castShadow=!['lawn','path'].includes(name);
   this.batch(mesh,boxes.map(box=>box[6]));
   group.add(mesh);
  }
 }
}
