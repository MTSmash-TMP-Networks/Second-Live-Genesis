import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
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

// Each park uses at most nine immutable instanced batches, regardless of the
// number of slats or flowers. The same authoritative boxes drive collisions.
export class PublicParks {
 constructor(root,snowCover){
  this.root=root;this.key='';this.cube=new THREE.BoxGeometry(1,1,1);this.canopy=new THREE.ConeGeometry(1,1,20,1,false);
  this.materials={};
  for(const [name,color,metalness] of [
   ['lawn',0x71924e,0],['path',0xb7a58b,0],['wood',0x976438,0],
   ['metal',0x303a38,.35],['stone',0xaaa18b,0],['soil',0x67523d,0],
   ['foliage',0x497e32,0],['flower',0xf3bd59,0],['sign',0x375c43,0],['canvas',0xf6e9cf,0],['blue',0x247f9e,0],['coral',0xe8a04a,0],['bay',0x727674,0],['mark',0xeac364,0]
  ]){
   const mat=new THREE.MeshStandardMaterial({color,roughness:.89,metalness});
   if(!['flower','sign'].includes(name))snowSurface(mat,snowCover,name==='foliage'?'leaf':undefined);
   this.materials[name]=mat;
  }
  this.signs=[];this.snowCover=snowCover;this.beachModels=new Map();this.beachReady=Promise.resolve();
 }
 setTerrain(doc){this.terrain=doc;this.lines?.userData.fit(doc);}
 set(rows){
  const key=JSON.stringify(rows);
  if(key===this.key)return;
  this.key=key;
  for(const mesh of this.signs){mesh.material.map?.dispose();mesh.material.dispose();mesh.geometry.dispose();}
  this.root.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
  this.lines=null;this.signs=[];this.root.clear();
  if(!rows.some(row=>row.kind==='beach')){
   for(const asset of this.beachModels.values())asset.ready.then(releaseBeach);
   this.beachModels.clear();
  }
  const pending=[];
  for(const row of rows){
   const group=new THREE.Group();group.name=row.label;this.root.add(group);
   if(row.kind==='beach'&&typeof window!=='undefined'){
    for(const type of Object.keys(beachFiles)){
     const parts=row.colliders.filter(part=>part.type===type);
     if(parts.length)pending.push(this.beach(group,type,parts));
    }
    this.build(group,{...row,colliders:row.colliders.filter(part=>!beachFiles[part.type])});
    const bar=row.colliders.find(p=>p.type==='beach-bar');
    if(bar)this.barSign(group,bar);
   }else this.build(group,row);
  }
  this.beachReady=Promise.all(pending);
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
  group.add(sign);this.signs.push(sign);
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
   for(const mesh of temporary){group.remove(mesh);mesh.dispose();}
  }
  group.add(beachBatch(type,asset.model,parts));
 }
 build(group,row){
  const items=new Map(),add=(mat,x,y,z,w,h,d)=>{if(!items.has(mat))items.set(mat,[]);items.get(mat).push([x,y,z,w,h,d]);};
  const surface=(bounds,mat,y)=>{
   const [[x,,z],[w,,d]]=bounds;add(mat,x+w/2,y,z+d/2,w,.025,d);
  };
  if(row.kind==='park')surface(row.bounds,'lawn',.025);
  const shades=new Map();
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
    add('metal',x,by+1.05,z,.075,2.1,.075);
    add('stone',x,by+.095,z,.38,.19,.38);
    const key=part.color?'coral':'blue';if(!shades.has(key))shades.set(key,[]);
    shades.get(key).push([x,by+2.18,z,1.10,.40,1.10]);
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
     group.add(mesh);this.signs.push(mesh);
     if(row.platform?.destination){
      const other=mesh.clone();other.rotation.y+=Math.PI;other.position.x=x+row.side*(w/2+.002);
      group.add(other);
     }
    }
   }
  }
  const matrix=new THREE.Matrix4(),q=new THREE.Quaternion(),pos=new THREE.Vector3(),scale=new THREE.Vector3();
  for(const [name,boxes,geometry] of [...Array.from(items,([m,b])=>[m,b,this.cube]),...Array.from(shades,([m,b])=>[m,b,this.canopy])]){
   const mesh=new THREE.InstancedMesh(geometry,this.materials[name],boxes.length);
   for(let i=0;i<boxes.length;i++){
    const [x,y,z,w,h,d]=boxes[i];matrix.compose(pos.set(x,y,z),q,scale.set(w,h,d));mesh.setMatrixAt(i,matrix);
   }
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.receiveShadow=true;
   mesh.castShadow=!['lawn','path'].includes(name);
   group.add(mesh);
  }
 }
}
