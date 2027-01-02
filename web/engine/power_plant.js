import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {ModelBank} from './park_models.js';
import {prepareImportedWorldModel} from './model_texture_loader.js';
import {noiseField,roadPaint,snowSurface,streetMaterial,streetReflection} from './street_finish.js';

const PI=Math.PI, pavement=.078;
const ink=0x20323b,steel=0x63747b,trim=0xa9b8bb,ivory=0xe5e5dd,teal=0x006877,amber=0xeb9d36;

// Identical materials on the pinned originals share one draw per building.
// Unpack the quantized positions before baking the node transforms. Applying
// metres directly to a normalized integer attribute would clip it to [-1,1].
function joinedGeometry(sources){
 const parts=sources.map(({geometry:g,matrixWorld})=>{
  const part=new THREE.BufferGeometry();
  part.setIndex(g.index);
  for(const [name,a] of Object.entries(g.attributes)){
   const values=new THREE.BufferAttribute(new Float32Array(a.count*a.itemSize),a.itemSize);
   for(let i=0;i<a.count;i++)for(let j=0;j<a.itemSize;j++)values.setComponent(i,j,a.getComponent(i,j));
   part.setAttribute(name,values);
  }
  return part.applyMatrix4(matrixWorld);
 });
 return mergeGeometries(parts);
}

function original(group,sources,own){
 const batches=new Map();
 for(const mesh of sources){
  if(group.name==='factory-hall'&&!/^(shell|back_doors)_/.test(mesh.name))continue;
  if(!batches.has(mesh.material))batches.set(mesh.material,[]);
  batches.get(mesh.material).push(mesh);
 }
 if(!batches.size)throw Error('Fehlende Außenhülle: '+group.name);
 for(const [material,parts] of batches){
  const first=parts[0],single=parts.length===1;
  const mesh=new THREE.Mesh(single?first.geometry:own(joinedGeometry(parts)),material);
  mesh.name=group.name+' / '+material.name;
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.matrixAutoUpdate=false;
  if(single)mesh.matrix.copy(first.matrixWorld);
  mesh.matrixWorldNeedsUpdate=true;
  group.add(mesh);
 }
}

// A fixed tint and contact darkening per surface. Batch the cladding,
// mullions, doors, roof flashings and concrete bands at construction time.
function details(parent,material,own){
 const parts=[];
 function add(g,x,y,z,tint){
  const p=g.attributes.position,c=new THREE.Color(tint),colors=new Float32Array(3*p.count);
  g.translate(x,y,z);
  for(let i=0;i<p.count;i++){
   const k=.74+.26*Math.min(1,Math.max(0,p.getY(i)));
   colors[3*i]=c.r*k;colors[3*i+1]=c.g*k;colors[3*i+2]=c.b*k;
  }
  g.setAttribute('color',new THREE.BufferAttribute(colors,3));parts.push(g);
 }
 function box(x,y,z,w,h,d,c,rotation=0){
  add(new THREE.BoxGeometry(w,h,d).rotateY(rotation),x,y,z,c);
 }
 function finish(cast=true){
  const mesh=new THREE.Mesh(own(mergeGeometries(parts)),material);
  mesh.castShadow=cast;mesh.receiveShadow=true;parent.add(mesh);
 }
 return {add,box,finish};
}

function hardstand(group,w,d,parts,cover,own){
 const road=own(streetMaterial());
 snowSurface(road,cover,'street');
 // Bake soft contact shadows and break the repeat of the shared road
 // tile. No second ground plane underneath each building.
 const slab=own(new THREE.PlaneGeometry(w,d,58,52).rotateX(-PI/2));
 const {uv,position}=slab.attributes,shade=new Float32Array(position.count*3);
 for(let i=0;i<uv.count;i++){
  const x=position.getX(i),z=position.getZ(i);
  uv.setXY(i,x/6+.19*Math.sin(z*.39),z/6+.17*Math.sin(x*.27));
  let distance=9;
  for(const [name,cx,,cz,width,,depth] of parts){
   const dx=Math.abs(x+group.position.x-cx),dz=Math.abs(z+group.position.z-cz);
   const edge=name==='dome'||name==='cooling-tower'?Math.hypot(dx,dz)-width/2:Math.max(dx-width/2,dz-depth/2);
   distance=Math.min(distance,edge);
  }
  const value=.96-.51*Math.exp(-Math.max(0,distance)*.88)+.06*Math.sin(.51*x+.84*z);
  shade.fill(value,3*i,3*i+3);
 }
 slab.setAttribute('color',new THREE.BufferAttribute(shade,3));road.vertexColors=true;
 const yard=new THREE.Mesh(slab,road);
 yard.receiveShadow=true;group.add(yard);
 const paint=own(roadPaint());paint.vertexColors=true;
 paint.polygonOffset=true;paint.polygonOffsetFactor=-1;paint.polygonOffsetUnits=-1;
 snowSurface(paint,cover);
 const batch=details(group,paint,own);
 const stripe=(x,z,w,d,c=ivory,yaw=0)=>batch.add(new THREE.PlaneGeometry(w,d).rotateX(-PI/2).rotateY(yaw),x,.008,z,c);
 // Leave an uninterrupted eight-metre approach and a turning area.
 for(const x of [4,12])stripe(x,36,.12,28,amber);
 for(let z=25;z<=49;z+=4)stripe(8,z,.12,1.9);
 for(const x of [6,10]){
  const dir=x===10?1:-1;
  stripe(x,44,.16,2.4);
  for(const side of [-1,1])stripe(x+side*.3,44-dir*.8,.16,1.05,ivory,dir*side*.62);
 }
 for(const [start,count] of [[-12.6,3],[-1.4,2],[16,12]]){
  for(let i=0;i<=count;i++)stripe(start+i*2.7,47,.1,5.1);
  stripe(start+1.35*count,49.5,count*2.7,.1);
 }
 for(let i=0;i<10;i++)stripe(-3,34.8+i*.96,2.7,.43);
 stripe(38,33,31,.12,amber);
 for(let i=0;i<17;i++)stripe(24+i*1.75,31,.14,4,amber,-.54);
 batch.finish(false);
}

function containment(group,diameter,height,mat,cover,own){
 const r=diameter*.5,h=height-r;
 const n=256,field=noiseField(n,[[5,.8],[18,.4],[85,.23]],781);
 const pixels=new Uint8Array(4*n*n);
 for(let i=0;i<n*n;i++){
  const x=i%n,y=i>>8;
  const joint=(x%64===0||y%64===0)?34:0;
  const stain=Math.max(0,field[x]+field[x+2560])*(44+42*Math.sin(y*PI/n));
  const value=Math.min(255,230+field[i]*49-joint-stain);
  pixels.set([value,value,value-4,255],i*4);
 }
 const concrete=own(new THREE.DataTexture(pixels,n,n));
 concrete.wrapS=concrete.wrapT=THREE.RepeatWrapping;
 concrete.minFilter=THREE.LinearMipmapLinearFilter;concrete.magFilter=THREE.LinearFilter;
 concrete.generateMipmaps=true;concrete.needsUpdate=true;
 const shell=own(mat.clone());shell.map=concrete;snowSurface(shell,cover);
 const skin=details(group,shell,own);
 for(const [g,y] of [[new THREE.CylinderGeometry(r-.12,r-.12,h,80,5,true),h/2],
                     [new THREE.SphereGeometry(r-.12,80,20,0,2*PI,0,PI/2),h]]){
  const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*6,uv.getY(i)*1.5);
  skin.add(g,0,y,0,0xcccac2);
 }
 skin.finish();
 const b=details(group,mat,own);
 for(const [y,t,color] of [[.42,.84,steel],[1,.26,trim],[h-1.42,.46,teal],[h-.99,.17,ivory],[h-.74,.18,amber],[h,.44,steel]]){
  b.add(new THREE.CylinderGeometry(r,r,t,80),0,y,0,color);
 }
 for(let i=0;i<24;i++){
  const a=i*PI/12;
  b.box((r-.12)*Math.sin(a),6.57,(r-.12)*Math.cos(a),.28,12,.21,0xb6b4ae,a);
 }
 b.finish();
}

// The original hall has a completely open gable. Close it in the same
// footprint as the solid server shell. Interior machinery stays occluded.
function shutters(group,mat,own){
 const b=details(group,mat,own);
 b.box(0,5,19.65,23.98,10.05,.42,trim);
 for(let i=-38;i<=38;i++)b.box(i*.305,5,19.87,.038,9.98,.034,0x82949c);
 b.box(0,8.48,19.94,23.92,1.72,.1,ink);
 b.box(0,7.44,20,24,.21,.23,teal);
 for(let i=-7;i<=7;i++)b.box(i*1.56,8.5,20,1.49,1.49,.08,0x405e6b);
 // Carry the model's cut-off overhead spans through to the gable.
 for(const x of [-8.7,-6.5,-4.3,4.3,6.5,8.7]){
  const span=new THREE.CylinderGeometry(.021,.021,4.58,6).rotateX(PI/2-.16);
  b.add(span,x,10.94,22.26,ink);
  b.box(x,10.58,20.05,.29,.43,.3,steel);
 }
 for(const x of [-7.6,0,7.6]){
  b.box(x,3.15,19.96,6.52,6.3,.16,ink);
  for(let i=0;i<24;i++)b.box(x,.18+i*.245,20.05,6.03,.22,.07,steel);
  for(const side of [-1,1]){
   b.box(x+3.16*side,3.1,20.1,.19,6.2,.26,trim);
   for(let k=0;k<8;k++)b.box(x+3.16*side,.11+k*.21,20.24,.2,.208,.04,k%2?ink:amber);
  }
  b.box(x,6.32,20.1,6.7,.54,.42,teal);
  b.box(x,6.58,20.18,6.94,.09,.34,steel);
 }
 b.finish();
}

function reception(group,mat,own){
 const b=details(group,mat,own);
 const glass=own(new THREE.MeshStandardMaterial({vertexColors:true,metalness:.46,roughness:.095,
      envMap:streetReflection(),envMapIntensity:1.75}));
 const windows=details(group,glass,own);
 b.box(0,3.28,0,13.43,6.56,8.28,0xb7bbb7);
 b.box(0,.27,0,13.77,.54,8.64,steel);
 for(const y of [2.78,5.88]){
  windows.box(0,y-1.06,0,13.53,1.98,8.41,0x415f70);
  for(const side of [-1,1]){
   // Glass transoms and partially lowered blinds.
   b.box(0,y-.48,4.221*side,13.5,.052,.026,ink);
   b.box(6.78*side,y-.48,0,.026,.052,8.4,ink);
   for(const bay of [-4,-3,3]){
    for(let i=0;i<(bay===3?10:4);i++)b.box(bay*1.35+.675,y-.57-.081*i,4.213*side,1.29,.047,.012,0x637886);
   }
  }
  b.box(0,y+.045,0,13.89,.16,8.8,ivory);
  b.box(0,y-2.12,0,13.74,.13,8.65,trim);
  for(const side of [-1,1]){
   for(let i=-5;i<=5;i++)b.box(i*1.35,y-1,4.23*side,.068,2.09,.12,ink);
   for(let i=-3;i<=3;i++)b.box(6.78*side,y-1,1.35*i,.12,2.09,.068,ink);
  }
 }
 for(const side of [-1,1]){
  b.box(side*6.79,3.36,0,.29,6.66,.62,ivory);
  b.box(side*6.8,3.34,0,.34,.96,8.63,teal);
  for(const edge of [-1,1])b.box(side*6.76,3.3,edge*4.22,.33,6.53,.32,ivory);
  b.box(0,3.34,4.29*side,13.56,.96,.16,teal);
 }
 b.box(0,6.37,0,13.74,.77,8.63,ivory);
 for(let i=-4;i<=4;i++)b.box(i*1.5,6.37,4.32,.014,.77,.013,trim);
 b.box(0,6.82,0,14,.18,9,steel);
 b.box(0,6.96,0,13.85,.08,8.75,trim);
 b.box(0,1.39,4.3,2.87,2.78,.19,ink);
 for(const side of [-1,1]){
  windows.box(side*.667,1.39,4.402,1.25,2.54,.035,0x203d49);
  b.box(side*.123,1.27,4.45,.042,.65,.054,trim);
  b.box(side*.664,1.47,4.425,1.25,.065,.016,ivory);
 }
 b.box(0,2.79,4.32,4.24,.12,.35,trim);
 b.finish();windows.finish();
 if(typeof document==='undefined')return;
 const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=96;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='#006877';ctx.fillRect(0,0,1024,96);
 ctx.lineWidth=7;ctx.strokeStyle='#ffbb46';
 for(let i=0;i<3;i++){
  ctx.beginPath();ctx.ellipse(62,48,41,15,i*PI/3,0,2*PI);ctx.stroke();
 }
 ctx.fillStyle='#fff';ctx.font='bold 59px sans-serif';ctx.textBaseline='middle';
 ctx.fillText('KERNKRAFTWERK   KÜSTE',133,51,868);
 const map=own(new THREE.CanvasTexture(canvas));map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
 const sign=new THREE.Mesh(own(new THREE.PlaneGeometry(9.8,.91)),own(new THREE.MeshStandardMaterial({
  map,emissiveMap:map,emissive:0x666666,roughness:.54
 })));
 sign.position.set(0,3.34,4.39);group.add(sign);
}

// A single, depth-tested wisp above the rim. Scroll a periodic noise tile
// on the GPU. No particle simulation, camera-facing clones or texture writes.
function mist(group,height,own){
 const n=128,field=noiseField(n,[[4,.96],[9,.53],[20,.24],[53,.1]],1995);
 const data=Uint8Array.from(field,v=>Math.min(255,Math.max(0,127+201*v)));
 const map=own(new THREE.DataTexture(data,n,n,THREE.RedFormat));
 map.wrapS=map.wrapT=THREE.RepeatWrapping;map.minFilter=map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
 const time={value:0},mat=own(new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,map}));
 mat.onBeforeCompile=shader=>{
  shader.uniforms.seconds=time;
  shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
   vec4 mvPosition=modelViewMatrix*vec4(0.,0.,0.,1.);
   mvPosition.xy+=position.xy;
   gl_Position=projectionMatrix*mvPosition;`);
  shader.fragmentShader='uniform float seconds;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
   vec2 st=vMapUv;
   float t=seconds*.02;
   float n=texture2D(map,st-vec2(t,t*2.)).r;
   float detail=texture2D(map,st*2.7-vec2(2.*t,5.*t)).r;
   float edge=abs(st.x-.45-st.y*.11+(n-.5)*.24);
   float cloud=(1.-smoothstep(.07,.24+st.y*.26,edge))*smoothstep(.0,.18,st.y)*(1.-smoothstep(.26,1.,st.y));
   diffuseColor.a*=cloud*(.22+.56*n+.29*detail);
   diffuseColor.rgb*=.89+.24*detail;`);
 };
 const plume=new THREE.Mesh(own(new THREE.PlaneGeometry(94,59)),mat);
 plume.position.y=height+24;plume.userData.noImpact=true;
 plume.onBeforeRender=(renderer,scene)=>{
  time.value=performance.now()*.001%50;
  if(scene.fog)mat.color.copy(scene.fog.color).multiplyScalar(1.58);
 };
 group.add(plume);
}

export class PowerPlantView {
 constructor(parent,snowCover){
  this.root=new THREE.Group();this.root.name='Kernkraftwerk Küste';
  this.snowCover=snowCover;this.ready=Promise.resolve();this.error=null;
  parent.add(this.root);
 }
 set(row){
  const key=row?JSON.stringify([row.bounds,row.parts]):null;
  if(this.key===key)return;
  this.clear();this.key=key;this.error=null;
  if(!row){this.ready=Promise.resolve();return;}
  const bank=this.bank=new ModelBank(this.snowCover);
  const alive=()=>this.bank===bank;
  this.ready=this.build(row,bank,alive).catch(error=>{if(alive())this.error=error;});
 }
 async build(row,bank,alive){
  const names=['cooling-tower','factory-hall','substation'];
  const originals=await Promise.all(names.map(name=>bank.load('power-'+name)));
  if(!alive())return;
  const own=r=>{this.resources.add(r);return r;};
  const [[bx,by,bz],[w,,d]]=row.bounds,site=new THREE.Group();
  site.position.set(bx+w/2,by+pavement,bz+d/2);
  hardstand(site,w,d,row.parts,this.snowCover,own);
  const finish=own(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.68,metalness:.11}));
  snowSurface(finish,this.snowCover);
  for(const [name,x,y,z,width,height] of row.parts){
   const part=new THREE.Group();part.name=name;
   part.position.set(x-site.position.x,y-by,z-site.position.z);site.add(part);
   if(name==='dome')containment(part,width,height,finish,this.snowCover,own);
   else if(name==='office')reception(part,finish,own);
   else {
    const model=new THREE.Group();model.name=name;part.add(model);
    original(model,originals[names.indexOf(name)],own);
    if(name==='factory-hall')shutters(part,finish,own);
    if(name==='cooling-tower'){model.scale.setScalar(width/83.9);mist(part,height,own);}
   }
  }
  await prepareImportedWorldModel(site,this.root,alive);
  if(alive())this.root.add(site);
 }
 clear(){
  this.bank?.dispose();this.bank=null;
  this.root.clear();
  if(this.resources)for(const resource of this.resources)resource.dispose();
  this.resources=new Set();
 }
 dispose(){this.clear();this.key=null;this.root.removeFromParent();}
}
