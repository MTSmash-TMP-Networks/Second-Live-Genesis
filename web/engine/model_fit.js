// Fit physical building faces, not decorative roofs, plinths or canopies.
import * as THREE from 'three';
const normalMatrix=new THREE.Matrix3(),ray=new THREE.Raycaster();
function visibleMeshes(root){
 const meshes=[];
 root.updateWorldMatrix(true,true);
 root.traverseVisible(o=>{if(o.isMesh&&o.geometry)meshes.push(o);});
 return meshes;
}
function surface(meshes,start,direction,far,axis,sign){
 ray.set(start,direction);ray.near=0;ray.far=far;
 return ray.intersectObjects(meshes,false).find(h=>{
  if(!h.face)return false;
  const n=h.face.normal.clone().applyMatrix3(normalMatrix.getNormalMatrix(h.object.matrixWorld)).normalize();
  return n[axis]*sign>.62;
 })?.point||null;
}
function mode(values,tolerance){
 if(!values.length)return null;
 let best=[];
 for(const a of values){
  const group=values.filter(b=>Math.abs(a-b)<=tolerance);
  if(group.length>best.length)best=group;
 }
 if(best.length<Math.min(3,values.length))return null;
 best.sort((a,b)=>a-b);return best[Math.floor(best.length/2)];
}
export function visibleModelBounds(root){
 const meshes=visibleMeshes(root),outer=new THREE.Box3(),scratch=new THREE.Box3();
 // expandByObject recursively includes hidden children of an otherwise
 // visible mesh. Measure only the geometry of each eligible mesh.
 for(const mesh of meshes){
  let own;
  if(mesh.boundingBox!==undefined){
   if(mesh.boundingBox===null)mesh.computeBoundingBox();
   own=mesh.boundingBox;
  }else{
   if(mesh.geometry.boundingBox===null)mesh.geometry.computeBoundingBox();
   own=mesh.geometry.boundingBox;
  }
  if(own&&!own.isEmpty())outer.union(scratch.copy(own).applyMatrix4(mesh.matrixWorld));
 }
 return outer;
}
export function measureBuildingEnvelope(root){
 const meshes=visibleMeshes(root),outer=visibleModelBounds(root);
 if(outer.isEmpty())throw Error('Empty building model');
 const size=outer.getSize(new THREE.Vector3()),center=outer.getCenter(new THREE.Vector3()),box=outer.clone();
 for(const axis of ['x','z']){
  const across=axis==='x'?'z':'x',extent=size[axis];
  for(const sign of [-1,1]){
   const hits=[];
   for(const u of [-.38,-.24,-.12,0,.12,.24,.38])for(const v of [.13,.21,.31,.39]){
    const p=center.clone();p[axis]=(sign>0?outer.max[axis]:outer.min[axis])+sign*.1*extent;
    p[across]+=u*size[across];p.y=outer.min.y+size.y*v;
    const d=new THREE.Vector3();d[axis]=-sign;
    const hit=surface(meshes,p,d,extent*1.3,axis,sign);
    // Rays through a shop window must not mistake the far interior wall
    // for this facade. Keep only the exterior band on the expected side.
    if(hit&&sign*((sign>0?outer.max[axis]:outer.min[axis])-hit[axis])<=extent*.28)hits.push(hit[axis]);
   }
   const edge=mode(hits,Math.max(.025,extent*.018));
   if(edge!==null)box[sign>0?'max':'min'][axis]=edge;
  }
  if(box.max[axis]-box.min[axis]<extent*.55){box.min[axis]=outer.min[axis];box.max[axis]=outer.max[axis];}
 }
 const floor=measureFloor(root,box,size.y*.24);
 return {box,floor:floor??outer.min.y,outer};
}
// Low downward rays never pick up the roof, and a single protruding doorstep
// cannot determine the height of the whole building.
export function measureFloor(root,box,ceiling){
 const meshes=visibleMeshes(root),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3()),hits=[];
 const tolerance=Math.max(.02,Math.min(.08,ceiling*.10));
 let sample=0;
 for(const u of [-.28,-.12,0,.12,.28])for(const v of [-.28,0,.28]){
  const p=new THREE.Vector3(center.x+u*size.x,box.min.y+ceiling,center.z+v*size.z);
  ray.set(p,new THREE.Vector3(0,-1,0));ray.near=0;ray.far=ceiling+Math.max(.2,size.y*.12);
  for(const h of ray.intersectObjects(meshes,false)){
   if(!h.face)continue;
   const n=h.face.normal.clone().applyMatrix3(normalMatrix.getNormalMatrix(h.object.matrixWorld)).normalize();
   if(n.y>.62)hits.push({y:h.point.y,sample});
  }
  sample++;
 }
 // A tall model can have another storey above its ground floor within the
 // probe range. Use the lowest broadly supported surface, not the first
 // surface encountered by each downward ray. A single prop or step cannot win.
 hits.sort((a,b)=>a.y-b.y);
 for(let i=0;i<hits.length;i++){
  const group=[];const seen=new Set();
  for(let j=i;j<hits.length&&hits[j].y<=hits[i].y+2*tolerance;j++){
   if(seen.has(hits[j].sample))continue;
   seen.add(hits[j].sample);group.push(hits[j].y);
  }
  if(seen.size>=Math.ceil(sample*.53))return group[Math.floor(group.length/2)];
 }
 return null;
}
export function supportTop(root,x,z,top=3.5,bottom=0){
 const meshes=visibleMeshes(root),p=surface(meshes,new THREE.Vector3(x,top,z),new THREE.Vector3(0,-1,0),top-bottom,'y',1);
 return p?.y??null;
}
// The old truck may be oriented the opposite way to its physical envelope.
// Inspect the actual cab height rather than guessing from the filename.
export function alignFlatbed(model){
 model.updateWorldMatrix(true,true);
 const score=sign=>{
  let hits=[];
  for(const z of [1.65,2.1,2.65])for(const x of [-.55,0,.55]){
   const y=supportTop(model,x,z*sign);if(y!==null)hits.push(y);
  }
  return mode(hits,.13);
 };
 let rear=score(1),front=score(-1);
 if(rear!==null&&front!==null&&rear>front+.45){
  model.rotation.y+=Math.PI;model.updateWorldMatrix(true,true);[front,rear]=[rear,front];
 }
 // A covered goods truck or tractor unit cannot carry a wreck.
 if(rear===null||front===null||rear<.35||rear>1.45||front<rear+.45)
  throw Error('Keine freie, zur Ladeanimation passende Pritsche');
 const ys=[];
 for(const z of [-1.0,0,.65,1.3,1.95,2.9])for(const x of [-.65,0,.65]){
  const h=supportTop(model,x,z);if(h!==null&&Math.abs(h-rear)<.20)ys.push(h);
 }
 if(ys.length<15)throw Error('Ladefläche zu klein oder blockiert');
 const y=mode(ys,.16)??rear;
 model.scale.y*=.86/y;model.updateWorldMatrix(true,true);
 return {height:.86,reversed:model.rotation.y!==0};
}

export function fitBuildingShell(aligned,size,center,floorY,measurement=null){
 const measured=measurement||measureBuildingEnvelope(aligned);
 const dimensions=measured.box.getSize(new THREE.Vector3()),c=measured.box.getCenter(new THREE.Vector3());
 const height=measured.outer.max.y-measured.floor;
 if(![dimensions.x,dimensions.z,height].every(v=>Number.isFinite(v)&&v>.05))throw Error('Invalid building envelope');
 const root=new THREE.Group(),shift=new THREE.Group();
 shift.add(aligned);shift.position.set(-c.x,-measured.floor,-c.z);root.add(shift);
 root.scale.set(size[0]/dimensions.x,(size[1]-floorY)/height,size[2]/dimensions.z);
 root.position.set(center[0],floorY,center[2]);root.updateWorldMatrix(true,true);
 root.userData.buildingFit={source:[dimensions.x,height,dimensions.z],target:[...size],floor:floorY,scale:root.scale.toArray()};
 return root;
}
