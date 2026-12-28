import * as THREE from 'three';
import {dust} from './collapse.js';
import {DebrisContacts} from './debris_physics.js';

// Houses, shops and service buildings are fitted GLBs with nested transforms,
// disparate scales and UV atlases. Sample their visible triangles once, in
// metres. No hierarchy cloning, texture downloads or rigid body per triangle.
const maxFaces=26000,maxMaps=7;
const active=new WeakMap(),masks=new WeakMap();
// Keep holes anchored to the original surface coordinates while the
// corresponding panels tip, fall, bounce and settle.
export function bindCollapseMask(model,name,patch){
 const entry={name,patch};
 masks.set(model,entry);
 return ()=>{if(masks.get(model)===entry)masks.delete(model);};
}
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
function* pieces(source,site){
 const {x,y,z,w,h,d}=site;
 const width=clamp(Math.round(w/3.6),2,4),depth=clamp(Math.round(d/3.6),2,4);
 const floors=clamp(Math.round(h/3.35),2,6);
 const tile=Math.max(2.4,w/width,d/depth,h/floors);
 const limit=tile*tile*2.15;
 const surfaces=[],batches=new Map(),parts=new Map();
 source.updateWorldMatrix(true,true);
 source.traverseVisible(mesh=>{
  const g=mesh.geometry;
  if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.userData.noImpact||!g?.attributes.position)return;
  if(!g.boundingBox)g.computeBoundingBox();
  const bounds=g.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
  const size=bounds.getSize(new THREE.Vector3());
  // Avoid sidewalk, foundation, exterior ground and small interior fittings.
  if(bounds.max.y<=y+.15||Math.max(size.x,size.y,size.z)<.35)return;
  const count=g.index?.count??g.attributes.position.count;
  const surface=size.x*size.z+size.y*(size.x+size.z);
  surfaces.push({mesh,count,surface,matrix:mesh.matrixWorld.clone()});
 });
 // Large structural panels take priority even for a very detailed model.
 surfaces.sort((a,b)=>b.surface-a.surface);
 let faces=0;
 const vec=new THREE.Vector3(),mat=new THREE.Matrix4();
 const length=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
 const mid=(a,b)=>a.map((v,k)=>(v+b[k])*.5);
 function emit(a,b,c,level,batch,color){
  if(faces>=maxFaces)return;
  // Split long roof spans and full-height wall quads. UVs follow the same
  // cut so the source texture remains continuous until the bays separate.
  if(level<6){
   const ab=length(a,b),bc=length(b,c),ca=length(c,a);
   if(Math.max(ab,bc,ca)>limit){
    if(ca>=ab&&ca>=bc)[a,b,c]=[c,a,b];
    else if(bc>=ab)[a,b,c]=[b,c,a];
    const m=mid(a,b);
    emit(a,m,c,level+1,batch,color);emit(m,b,c,level+1,batch,color);return;
   }
  }
  const X=(a[0]+b[0]+c[0])/3,Y=(a[1]+b[1]+c[1])/3,Z=(a[2]+b[2]+c[2])/3;
  if(Y<y+.055||Math.abs(X-x)>w*.5+1.6||Math.abs(Z-z)>d*.5+1.6)return;
  const i=clamp(Math.floor(width*((X-x)/w+.5)),0,width-1);
  const j=clamp(Math.floor(floors*(Y-y)/h),0,floors-1);
  const k=clamp(Math.floor(depth*((Z-z)/d+.5)),0,depth-1);
  const id=i+width*(k+depth*j);
  let body=parts.get(id);
  if(!body){
   body={slot:parts.size,centre:new THREE.Vector3(),n:0,matrix:new THREE.Matrix4()};
   parts.set(id,body);
  }
  body.centre.x+=X;body.centre.y+=Y;body.centre.z+=Z;body.n++;
  for(const p of [a,b,c]){
   batch.pos.push(p[0],p[1],p[2]);batch.uv.push(p[3],p[4]);
   batch.ink.push(color.r*p[5],color.g*p[6],color.b*p[7]);
   batch.slots.push(body.slot);
  }
  faces++;
 }
 const tint=new THREE.Color(),instance=new THREE.Color();
 let remaining=1024;
 for(const {mesh,count,matrix} of surfaces){
  if(faces>=maxFaces)break;
  const g=mesh.geometry,{position,uv,color}=g.attributes;
  const groups=Array.isArray(mesh.material)?g.groups:[{start:0,count}];
  const end=Math.min(count,g.drawRange.start+g.drawRange.count);
  for(let n=0;n<(mesh.isInstancedMesh?mesh.count:1)&&faces<maxFaces;n++){
   if(mesh.isInstancedMesh){
    mesh.getMatrixAt(n,mat);mat.premultiply(matrix);
    if(mesh.instanceColor)mesh.getColorAt(n,instance);
   }else mat.copy(matrix);
   const cache=[];
   function vertex(index){
    const i=g.index?g.index.getX(index):index;
    if(cache[i])return cache[i];
    vec.fromBufferAttribute(position,i).applyMatrix4(mat);
    return cache[i]=[vec.x,vec.y,vec.z,uv?.getX(i)??0,uv?.getY(i)??0,
                     color?.getX(i)??1,color?.getY(i)??1,color?.getZ(i)??1];
   }
   for(const group of groups){
    const m=Array.isArray(mesh.material)?mesh.material[group.materialIndex]:mesh.material;
    if(!m?.visible||m.opacity<.25)continue;
    tint.set(m.color??0xffffff).multiplyScalar(.78);
    if(mesh.instanceColor)tint.multiply(instance);
    let map=uv?m.map:null;
    if(!batches.has(map)&&batches.size>=maxMaps)map=null;
    let batch=batches.get(map);
    if(!batch){batch={map,pos:[],uv:[],ink:[],slots:[]};batches.set(map,batch);}
    const last=Math.min(end,group.start+group.count);
    for(let i=Math.max(g.drawRange.start,group.start);i+2<last&&faces<maxFaces;i+=3){
     const old=faces;
     emit(vertex(i),vertex(i+1),vertex(i+2),0,batch,tint);
     remaining-=Math.max(1,faces-old);
     if(remaining<=0){yield surfaces;remaining=1024;}
    }
   }
  }
 }
 return {bodies:[...parts.values()],batches:[...batches.values()].filter(b=>b.pos.length)};
}

export function collapseSettlement(row,source,plot){
 if(!source?.visible||!source.parent)return null;
 let scene=source;
 while(scene.parent){scene=scene.parent;if(!scene.visible)return null;}
 if((active.get(scene)||0)>=2)return null;
 const [[a,y,b],[w,h,d]]=row.bounds,x=a+w*.5,z=b+d*.5;
 const site={x,y,z,w,h,d};
 // Stage the largest GLBs in bounded slices. Their existing draw buffers
 // remain visible in the dust until the fractured batches take over.
 let work=pieces(source,site),progress=work.next(),holding=null,bodies;
 if(progress.done&&!progress.value.bodies.length)return null;
 active.set(scene,(active.get(scene)||0)+1);
 let seed=931;
 for(const c of row.id)seed=Math.imul(seed,31)+c.charCodeAt(0);
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)/16777216;
 const root=new THREE.Group(),contacts=new DebrisContacts();
 root.name='Structural fall '+row.id;
 // Expose the ruin's distance cull, but cancel its fitted scale and origin.
 plot.updateMatrix();root.matrix.copy(plot.matrix).invert();root.matrixAutoUpdate=false;
 plot.add(root);
 const cloud=dust(site,[x,y+1,z-d*.39],rand);
 cloud.mesh.position.y=y;root.add(cloud.mesh);
 const parts=[],mask=masks.get(source);
 function mount(result){
  bodies=result.bodies;
  const {batches}=result;
  for(const body of bodies){
   const c=body.centre.multiplyScalar(1/body.n);
   body.delay=.08+.21*rand()+.025*(c.y-y)+.012*Math.hypot(c.x-x,c.z-z);
   body.axis=new THREE.Vector3(rand()-.5,(rand()-.5)*.24,rand()-.5).normalize();
   body.spin=(.52+rand()*.84)*(rand()<.5?1:-1);
   body.vx=(x-c.x)*.1+rand()*1.7-.85;
   body.vz=(z-c.z)*.1+rand()*1.7-.85;
   body.radius=clamp(.24+.05*Math.sqrt(body.n),.26,.84);
   body.land=Math.sqrt(2*Math.max(.01,c.y-y-body.radius)/9.81);
  }
  for(const batch of batches){
   const g=new THREE.BufferGeometry();
   const poses=new THREE.Float32BufferAttribute(batch.pos,3).setUsage(THREE.DynamicDrawUsage);
   g.setAttribute('position',poses);
   g.setAttribute('uv',new THREE.Float32BufferAttribute(batch.uv,2));
   g.setAttribute('color',new THREE.Float32BufferAttribute(batch.ink,3));
   const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({vertexColors:true,
     map:batch.map||null,side:THREE.DoubleSide,roughness:.93,flatShading:true}));
   if(mask){
    g.setAttribute('priorPosition',new THREE.Float32BufferAttribute(batch.pos,3));
    mesh.material.defines={...mesh.material.defines,SETTLEMENT_FALL:1};
    mesh.material.onBeforeCompile=shader=>{
     mask.patch(shader);shader.vertexShader='attribute vec3 priorPosition;\n'+shader.vertexShader;
    };
    mesh.material.customProgramCacheKey=()=> 'structural-fall-'+mask.name;
   }
   mesh.name='Falling cladding';mesh.frustumCulled=false;mesh.userData.noImpact=true;
   const local=new Float32Array(batch.pos);
   for(let j=0;j<local.length;j+=3){
    const c=bodies[batch.slots[j/3]].centre;
    local[j]-=c.x;local[j+1]-=c.y;local[j+2]-=c.z;
   }
   parts.push({mesh,local,poses,slots:new Uint8Array(batch.slots)});
   root.add(mesh);
  }
  holding?.removeFromParent();holding=null;progress=null;work=null;
 }
 if(progress.done)mount(progress.value);
 else{
  // Mesh copies borrow the original GPU objects, including cut masks.
  // Never clone or release the source materials here.
  holding=new THREE.Group();
  holding.name='Settling shell';root.add(holding);
  for(const {mesh,matrix} of progress.value){
   if(mesh.isInstancedMesh)continue;
   const panel=new THREE.Mesh(mesh.geometry,mesh.material);
   panel.userData.noImpact=true;
   panel.matrixAutoUpdate=false;panel.matrix.copy(matrix);holding.add(panel);
  }
 }
 const point=new THREE.Vector3(),rot=new THREE.Quaternion(),scale=new THREE.Vector3();
 let age=0,done=false;
 function step(dt){
  age+=dt;
  if(!root.parent||age>=cloud.duration)return false;
  cloud.setAge(age);
  if(work){
   if(!dt)return true;
   const start=performance.now();
   do{progress=work.next();}while(!progress.done&&performance.now()-start<3);
   if(!progress.done)return true;
   mount(progress.value);
  }
  contacts.begin(dt);
  for(const body of bodies){
   const c=body.centre,t=Math.max(0,age-body.delay),flight=Math.min(body.land,t);
   const rest=Math.max(0,t-body.land),hop=Math.min(.33,rest);
   const settle=clamp((rest-.33)/.55,0,1);
   const drift=flight+hop*.35;
   point.set(c.x+body.vx*drift,c.y-4.905*flight*flight+4.905*hop*(.33-hop)-.3*settle,c.z+body.vz*drift);
   rot.setFromAxisAngle(body.axis,body.spin*drift);
   scale.setScalar(1-.999*settle);
   body.matrix.compose(point,rot,scale);
   if(t>0&&settle<1)contacts.add(body.slot,body.matrix,body.radius*scale.x);
  }
  contacts.solve(scene);
  for(const {mesh,local,poses,slots} of parts){
   if(!mesh.visible)continue;
   if(age>1.8+Math.sqrt(2*h/9.81)){mesh.visible=false;continue;}
   for(let j=0;j<local.length;j+=3)point.fromArray(local,j).applyMatrix4(bodies[slots[j/3]].matrix).toArray(poses.array,j);
   poses.needsUpdate=true;
  }
  return true;
 }
 function dispose(){
  if(done)return;
  done=true;active.set(scene,active.get(scene)-1);
  holding?.removeFromParent();holding=null;progress=null;work=null;contacts.clear();
  root.removeFromParent();cloud.dispose();
  for(const mesh of root.children){mesh.geometry.dispose();mesh.material.dispose();}
 }
 return {step,dispose};
}
