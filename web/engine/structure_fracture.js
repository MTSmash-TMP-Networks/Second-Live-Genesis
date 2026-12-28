import * as THREE from 'three';
import {carve,cutMesh,cutRoundPart} from './harbor_fracture.js';
import {collapseSettlement} from './settlement_collapse.js';
import {DebrisContacts} from './debris_physics.js';

// Keep prediction identical to the authoritative disjoint pieces. Vehicle
// surfaces are intentionally continuous at a building's apron.
export function splitSolids(rows,records,keyFor){
 if(!records||!Object.keys(records).length)return rows;
 return rows.flatMap(p=>{
  const cuts=!p.vehicleSurface&&records[keyFor(p)]?.cuts;
  if(!cuts?.length)return [p];
  if(p.roundTower)return cutRoundPart(p,cuts);
  if(p.pieces){
   const pieces=p.pieces.flatMap(v=>carve(v.bounds,cuts).map(bounds=>({...v,bounds})));
   return pieces.length?[{...p,pieces}]:[];
  }
  return carve(p.bounds,cuts).map((bounds,i)=>({...p,bounds,id:i?p.id+':piece:'+i:p.id}));
 });
}

const applied=new WeakMap();
export function restoreCuts(root){
 const prev=applied.get(root);
 if(!prev)return;
 for(const f of prev.undo)f();
 applied.delete(root);
}
function localBoxes(cuts,transform){
 const inv=transform.clone().invert(),box=new THREE.Box3();
 return cuts.map(c=>{
  box.min.fromArray(c);box.max.fromArray(c,3).add(box.min);box.applyMatrix4(inv);
  return [...box.min.toArray(),...box.max.sub(box.min).toArray()];
 });
}

// The outside station walls are closed boxes. Mix chipped aggregate and
// bent steel ends into the same instanced repair patch as their cut faces.
function spall(pieces,lo,size,cuts,budget){
 const pose=new THREE.Object3D();
 for(const cut of cuts)for(let k=0;k<3;k++){
  const sign=Math.abs(lo[k]-cut[k]-cut[k+3])<1e-5?-1:Math.abs(lo[k]+size[k]-cut[k])<1e-5?1:0;
  if(!sign)continue;
  const face=sign<0?lo[k]:lo[k]+size[k],u=(k+1)%3,v=(k+2)%3;
  const a=Math.max(lo[u],cut[u]),b=Math.min(lo[u]+size[u],cut[u]+cut[u+3]);
  const c=Math.max(lo[v],cut[v]),d=Math.min(lo[v]+size[v],cut[v]+cut[v+3]);
  if(b-a<.08||d-c<.08)continue;
  const n=Math.ceil(Math.max(b-a,d-c)/.14);
  for(let i=0;i<n&&budget.left>0;i++,budget.left--){
   const f=(i+.5)/n,wave=Math.sin(face*286+(a+c)*37+i*51.31);
   const rod=i%11===7,r=.124+.069*wave;
   pose.position.setComponent(k,face+sign*(rod?.095:.012));
   pose.position.setComponent(u,a+(b-a)*(b-a>d-c?f:.5));
   pose.position.setComponent(v,c+(d-c)*(b-a>d-c?.5:f));
   pose.scale.setComponent(k,rod?.49:r);
   pose.scale.setComponent(u,rod?.019:b-a>d-c?.16:b-a+.04);
   pose.scale.setComponent(v,rod?.019:b-a>d-c?d-c+.04:.16);
   pose.rotation.set(.21*wave,.19*Math.cos(i),-.17*wave);pose.updateMatrix();
   pieces.push([pose.matrix.clone(),new THREE.Color(rod?0x603e2a:i%2?0x4d4641:0x736658)]);
  }
 }
}

// Keep intact instances in their original batch. Intersected cubes become
// exact, closed remnants with newly exposed sides in one additional draw.
function splitInstances(mesh,cuts,skip,undo){
 const local=localBoxes(cuts,mesh.matrixWorld);
 const original=mesh.instanceMatrix,rows=[],pieces=[],color=new THREE.Color(),budget={left:140};
 const mat=new THREE.Matrix4(),unit=new THREE.Box3(new THREE.Vector3(-.5,-.5,-.5),new THREE.Vector3(.5,.5,.5));
 for(let i=skip;i<mesh.count;i++){
  mesh.getMatrixAt(i,mat);
  const a=unit.clone().applyMatrix4(mat),p=a.min.toArray(),size=a.max.sub(a.min).toArray();
  if(p[1]+size[1]<.11)continue; // keep floors and sills
  const source=[p,size],kept=carve(source,local);
  if(kept[0]===source)continue;
  rows.push(i,original.array[i*16+13]);
  original.array[i*16+13]=-1000;
  if(mesh.instanceColor)mesh.getColorAt(i,color);
  if(mesh.geometry.type!=='BoxGeometry')continue;
  for(const [lo,s] of kept){
   if(s.some(v=>v<.001))continue;
   pieces.push([new THREE.Matrix4().makeScale(...s).setPosition(...lo.map((x,j)=>x+s[j]/2)),color.clone()]);
   if(skip&&budget.left>0&&size[0]*size[1]*size[2]>.6)spall(pieces,lo,s,local,budget);
  }
 }
 if(!rows.length)return;
 original.needsUpdate=true;
 let patch;
 if(pieces.length){
  patch=new THREE.InstancedMesh(mesh.geometry,mesh.material,pieces.length);
  patch.name='Wandreste';
  pieces.forEach(([m,t],i)=>{patch.setMatrixAt(i,m);patch.setColorAt(i,t);});
  patch.receiveShadow=mesh.receiveShadow;patch.castShadow=mesh.castShadow;mesh.add(patch);
 }
 undo.push(()=>{
  for(let i=0;i<rows.length;i+=2)original.array[rows[i]*16+13]=rows[i+1];
  original.needsUpdate=true;
  if(patch){patch.removeFromParent();patch.dispose();}
 });
}

// Native GLB clones can share geometry with their original asset. Give the
// damaged mesh its own index, without copying unaffected vertex attributes.
function splitSurface(mesh,cuts,undo,spans){
 const source=mesh.geometry;
 if(!source?.attributes?.position)return;
 const instance=mesh.isInstancedMesh;
 const pose=new THREE.Matrix4(),transform=mesh.matrixWorld.clone();
 if(instance){mesh.getMatrixAt(0,pose);transform.multiply(pose);}
 const local=spans?null:localBoxes(cuts,transform);
 if(local){
  if(!source.boundingBox)source.computeBoundingBox();
  const {min,max}=source.boundingBox;
  if(!local.some(([x,y,z,w,h,d])=>max.x>=x&&min.x<=x+w&&max.y>=y&&min.y<=y+h&&max.z>=z&&min.z<=z+d))return;
 }
 const g=new THREE.BufferGeometry(),n=source.attributes.position.count;
 for(const [name,attr] of Object.entries(source.attributes))g.setAttribute(name,attr);
 if(source.index)g.setIndex(source.index.clone());
 else{
  const Id=n>65535?Uint32Array:Uint16Array;
  g.setIndex(new THREE.BufferAttribute(Id.from({length:n},(_,i)=>i),1));
 }
 for(const group of source.groups)g.addGroup(group.start,group.count,group.materialIndex);
 const target=new THREE.Mesh(g,mesh.material),reverse=[];
 if(!spans&&!instance&&mesh.material?.name==='Site masonry')target.name='shell';
 target.castShadow=mesh.castShadow;target.receiveShadow=mesh.receiveShadow;
 if(spans){
  for(const {start,end,boxes,roundSite} of spans)if(start<end)cutMesh(target,boxes,target,reverse,start,end,roundSite);
 }else cutMesh(target,local,target,reverse);
 if(!reverse.length){g.dispose();return;}
 mesh.geometry=g;
 const patches=new THREE.Group();
 patches.name='Bruchflächen';
 if(instance){patches.matrix.copy(pose);patches.matrixAutoUpdate=false;}
 if(target.children.length)patches.add(...target.children.slice());
 mesh.add(patches);
 undo.push(()=>{
  for(const f of reverse)f();
  patches.removeFromParent();mesh.geometry=source;g.dispose();
 });
}

export function setStructuralCuts(root,record,{meshes,skip,spans}={}){
 const cuts=record?.cuts;
 if(!cuts?.length){restoreCuts(root);return;}
 const signature=JSON.stringify(cuts);
 if(applied.get(root)?.signature===signature)return;
 restoreCuts(root);
 root.updateWorldMatrix(true,true);
 if(!meshes){meshes=[];root.traverse(o=>{if(o.isMesh)meshes.push(o);});}
 const undo=[];
 for(const mesh of meshes){
  if(mesh.isInstancedMesh&&mesh.name!=='beach-bar')splitInstances(mesh,cuts,skip?.get(mesh)||0,undo);
  else splitSurface(mesh,cuts,undo,spans?.get(mesh));
 }
 applied.set(root,{signature,undo});
}

// Bounded, short-lived, physical wall sections. The exact source volumes
// (not the whole parcel) determine which panels fall at a new opening.
const live=new WeakMap();
function sceneOf(root){
 while(root?.parent)root=root.parent;
 return root?.isScene?root:null;
}
export function stopSections(root,key){
 const scene=sceneOf(root),items=live.get(scene);
 if(items?.has(key)){
  const {mesh,fall,contacts}=items.get(key);
  if(fall)fall.dispose();
  else{
   contacts.clear();mesh.removeFromParent();mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();
  }
  items.delete(key);
 }
}
// Copy instance poses and index ranges, not whole vertex buffers. The
// asynchronous collapse can then finish after the real station is hidden
// and its parking apron is already back on screen.
export function collapseSections(root,key,bounds,batches){
 const scene=sceneOf(root);
 if(!scene)return false;
 stopSections(root,key);
 if(!live.has(scene))live.set(scene,new Map());
 const items=live.get(scene);
 if(items.size>=3)return false;
 const snapshot=new THREE.Group(),holder=new THREE.Group(),owned=[];
 root.updateWorldMatrix(true,true);
 for(const {mesh,start=0,end} of batches){
  let copy;
  if(mesh.isInstancedMesh){
   if(mesh.count<=start)continue;
   // The real batch can immediately be restored or reused after capture.
   // Preserve the damaged topology for the delayed surface sampler.
   let geometry=mesh.geometry;
   if(mesh.name==='beach-bar'&&geometry.index){
    const indexed=new THREE.BufferGeometry();
    for(const [name,attr] of Object.entries(geometry.attributes))indexed.setAttribute(name,attr);
    indexed.setIndex(geometry.index.clone());owned.push(indexed);geometry=indexed;
   }
   copy=new THREE.InstancedMesh(geometry,mesh.material,mesh.count-start);
   copy.instanceMatrix.array.set(mesh.instanceMatrix.array.subarray(start*16,mesh.count*16));
   if(mesh.instanceColor)copy.instanceColor=new THREE.InstancedBufferAttribute(mesh.instanceColor.array.slice(start*3,mesh.count*3),3);
   owned.push(copy);
  }else{
   const source=mesh.geometry,last=end??source.index?.count??source.attributes.position.count;
   if(last<=start)continue;
   const g=new THREE.BufferGeometry();
   for(const [name,attr] of Object.entries(source.attributes))g.setAttribute(name,attr);
   if(Array.isArray(mesh.material))for(const group of source.groups)g.addGroup(group.start,group.count,group.materialIndex);
   if(source.index)g.setIndex(new THREE.BufferAttribute(source.index.array.slice(start,last),1));
   else g.setDrawRange(start,last-start);
   copy=new THREE.Mesh(g,mesh.material);owned.push(g);
  }
  copy.matrix.copy(mesh.matrixWorld);copy.matrixAutoUpdate=false;snapshot.add(copy);
 }
 scene.add(snapshot,holder);
 const fall=collapseSettlement({id:key,bounds},snapshot,holder);
 snapshot.removeFromParent();
 const dispose=()=>{
  fall?.dispose();holder.removeFromParent();
  for(const temp of owned)temp.dispose();
 };
 if(!fall){dispose();return false;}
 items.set(key,{fall:{step:fall.step,dispose}});
 return true;
}
export function shedSections(root,key,boxes,point,wood=false,roundSite=null){
 const scene=sceneOf(root);
 if(!scene||!boxes.length)return;
 stopSections(root,key);
 if(!live.has(scene))live.set(scene,new Map());
 const items=live.get(scene);
 if(items.size>=3)return;
 let seed=217;
 for(const ch of key)seed=Math.imul(seed,31)+ch.charCodeAt(0);
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
 const rows=[],o=new THREE.Object3D();
 for(const [x,y,z,w,h,d] of boxes){
  const count=Math.max(3,Math.min(30,Math.ceil(w*h*d*1.35)));
  for(let i=0;i<count&&rows.length<72;i++){
   const size=.16+rand()**1.5*1.2;
   const thin=Math.min(.13+rand()*.16,size*.58);
   const p=new THREE.Vector3(x+w*rand(),y+h*(.12+rand()*.88),z+d*rand());
   if(roundSite&&!roundSite.roundBands.some(([lo,r,hi,s,n])=>{
    if(p.y<lo||p.y>hi)return false;
    const dx=p.x-roundSite.x,dz=p.z-roundSite.z,angle=Math.atan2(dx,dz),step=2*Math.PI/n;
    const radius=(r+(s-r)*(p.y-lo)/(hi-lo))*Math.cos(step/2)/Math.cos(angle-(Math.floor(angle/step)+.5)*step);
    return Math.hypot(dx,dz)<=radius;
   }))continue;
   const radial=point?Math.atan2(p.z-point[2],p.x-point[0]):rand()*Math.PI*2;
   const speed=.45+rand()*2.2,r=thin*.66;
   o.position.copy(p);o.rotation.set(0,rand()*.1,0);
   o.scale.set(Math.min(w,size),Math.min(h,wood?.14:size*.63),Math.min(d,thin));
   if(d>w)o.scale.set(Math.min(w,thin),o.scale.y,Math.min(d,size));
   o.updateMatrix();
   rows.push({matrix:o.matrix.clone(),radius:r,velocity:new THREE.Vector3(Math.cos(radial)*speed,rand()*1.5,Math.sin(radial)*speed),
    spin:new THREE.Vector3(rand()-.5,rand()-.5,rand()-.5).normalize(),rotation:new THREE.Quaternion(),
    scale:o.scale.clone(),delay:rand()*.22,ink:wood?0x85512a:i%4?0x92867c:0x454947});
  }
 }
 if(!rows.length)return;
 const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({roughness:.94}),rows.length);
 mesh.name='Gelöste Bauteile '+key;mesh.receiveShadow=true;mesh.frustumCulled=false;mesh.userData.noImpact=true;
 rows.forEach((s,i)=>{mesh.setMatrixAt(i,s.matrix);mesh.setColorAt(i,new THREE.Color(s.ink).multiplyScalar(.54+rand()*.69));});
 scene.add(mesh);items.set(key,{mesh,rows,age:0,contacts:new DebrisContacts()});
}

export function stepFractures(scene,dt){
 const items=live.get(scene);
 if(!items?.size||!(dt>0))return;
 const position=new THREE.Vector3(),turn=new THREE.Quaternion(),scale=new THREE.Vector3();
 for(const [id,item] of items){
  if(item.fall){
   if(!Number.isFinite(dt)||!item.fall.step(dt))stopSections(scene,id);
   continue;
  }
  const {mesh,rows,contacts}=item;
  item.age+=dt;
  if(item.age>=3.7){stopSections(scene,id);continue;}
  const t=Math.min(dt,.08);
  contacts.begin(t);
  for(let i=0;i<rows.length;i++){
   const body=rows[i],{matrix,rotation,velocity,radius}=body;
   if(item.age<body.delay)continue;
   position.setFromMatrixPosition(matrix).addScaledVector(velocity,t);
   velocity.y-=9.81*t;
   if(position.y<radius){
    position.y=radius;velocity.y=Math.abs(velocity.y)*.21;
    velocity.x*=.63;velocity.z*=.63;
   }
   rotation.multiply(turn.setFromAxisAngle(body.spin,t*Math.min(4,velocity.length())));
   scale.copy(body.scale).multiplyScalar(Math.min(1,(3.7-item.age)*2.5));
   matrix.compose(position,rotation,scale);
   contacts.addPosition(i,matrix,radius,1,velocity);
  }
  contacts.solve(scene);
  for(let i=0;i<rows.length;i++)mesh.setMatrixAt(i,rows[i].matrix);
  mesh.instanceMatrix.needsUpdate=true;
 }
}
