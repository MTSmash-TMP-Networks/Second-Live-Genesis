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

// Native building geometry is never replaced with an invented facade.
// All three axes use one scale when the build-generated physical profile
// provides it. The measured floor and envelope remain the shared anchors.
export function fitOriginalBuilding(aligned,scale,center,floorY,measurement=null){
 const m=measurement||measureBuildingEnvelope(aligned),d=m.box.getSize(new THREE.Vector3()),c=m.box.getCenter(new THREE.Vector3());
 const height=m.outer.max.y-m.floor;
 if(!Number.isFinite(scale)||scale<=0||![d.x,d.z,height].every(v=>Number.isFinite(v)&&v>.05))throw Error('Invalid original building profile');
 const root=new THREE.Group(),shift=new THREE.Group();
 shift.add(aligned);shift.position.set(-c.x,-m.floor,-c.z);root.add(shift);
 root.scale.setScalar(scale);root.position.set(center[0],floorY,center[2]);root.updateWorldMatrix(true,true);
 root.userData.buildingFit={source:[d.x,height,d.z],target:[d.x*scale,height*scale+floorY,d.z*scale],floor:floorY,scale:[scale,scale,scale]};
 return root;
}
// Only separately named, thin door leaves may be animated. Never remove a
// complete facade or a combined door/frame/wall mesh by name alone.
export function nativeDoorLeaves(root,{axis='z',side=1,roller=false}={}){
 root.updateWorldMatrix(true,true);
 const bounds=visibleModelBounds(root),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3()),across=axis==='x'?'z':'x',out=[];
 const pattern=roller?/^(?:roller[_ -]?door|garage[_ -]?door|roll[_ -]?up[_ -]?door)(?:[_ -]?(?:l|r|left|right|\d+))?$/i:/^(?:(?:front|entrance|glass|main)[_ -]?)?door(?:[_ -]?(?:l|r|left|right|\d+))?$/i;
 root.traverseVisible(o=>{
  if(!pattern.test(o.name||'')||out.some(v=>{for(let p=o.parent;p;p=p.parent)if(p===v.node)return true;return false;}))return;
  const b=visibleModelBounds(o);if(b.isEmpty())return;
  const s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
  if(s.y<.85||s.y>(roller?6:3.8)||s[across]<.32||s[across]>(roller?8:4.8)||s[axis]>Math.max(roller?.65:.45,s[across]*(roller?.40:.32)))return;
  if(side*(c[axis]-center[axis])<size[axis]*(roller?.08:.18))return;
  if(b.min.y>bounds.min.y+Math.max(.8,size.y*.18))return;
  out.push({node:o,box:b});
 });
 return out;
}
// Exact original nodes are reparented to transform-only pivots. No new
// geometry or materials are introduced. Roll-up leaves compress towards
// their original top edge instead of cutting the walls of the whole garage.
export function mountNativeDoors(root,{axis='x',side=1,kind='house'}={}){
 const roller=kind==='workshop',leaves=nativeDoorLeaves(root,{axis,side,roller}),across=axis==='x'?'z':'x',doors=[];
 for(const [i,leaf] of leaves.entries()){
  const b=leaf.box,s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3()),pivot=new THREE.Group();
  pivot.name='Native door transform '+leaf.node.name;
  if(roller)c.y=b.max.y;
  else if(kind==='house')c[across]=side>0?b.min[across]:b.max[across];
  root.add(pivot);pivot.position.copy(root.worldToLocal(c.clone()));pivot.updateWorldMatrix(true,false);pivot.attach(leaf.node);
  const closed=pivot.position.clone(),open=closed.clone();
  if(kind==='shop'){
   const direction=leaves.length===1?1:(i<leaves.length/2?-1:1);
   const target=c.clone();target[across]+=direction*s[across];open.copy(root.worldToLocal(target));
  }
  doors.push({pivot,leaf:leaf.node,closed,open,kind,angle:-Math.PI/2,originalScale:pivot.scale.clone()});
 }
 return doors;
}
export function poseNativeDoors(doors,open,t=1,destroyed=false){
 for(const d of doors||[]){
  d.pivot.visible=!destroyed;
  if(d.kind==='workshop')d.pivot.scale.y+=(d.originalScale.y*(open?.075:1)-d.pivot.scale.y)*t;
  else if(d.kind==='shop')d.pivot.position.lerp(open?d.open:d.closed,t);
  else d.pivot.rotation.y+=((open?d.angle:0)-d.pivot.rotation.y)*t;
 }
}
// A physically open entrance in a native GLB may remain open. No door is
// invented for an exterior-only model. Measurements are in the fitted
// canonical +Z entrance orientation used by the server.
export function nativeEntranceProfile(root,width,depth,floor){
 const leaves=nativeDoorLeaves(root,{axis:'z',side:1});
 if(leaves.length){
  const b=new THREE.Box3();for(const d of leaves)b.union(d.box);
  const s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
  if(s.x>=.72&&b.max.y-floor>=1.65)return {usable:true,enabled:true,x:c.x,z:c.z,width:Math.min(s.x,width*.85),height:b.max.y,floor};
 }
 const meshes=visibleMeshes(root),ray=new THREE.Raycaster(),step=.20,front=depth/2;
 let runs=[],start=null;
 for(let x=-width*.44;x<=width*.44+1e-6;x+=step){
  let clear=true;
  for(const h of [.30,1.10,1.64]){
   ray.set(new THREE.Vector3(x,floor+h,front+1.25),new THREE.Vector3(0,0,-1));ray.near=0;ray.far=2.65;
   if(ray.intersectObjects(meshes,false).some(hit=>hit.face)){clear=false;break;}
  }
  if(clear){if(start===null)start=x;}
  else if(start!==null){runs.push([start,x-step]);start=null;}
 }
 if(start!==null)runs.push([start,width*.44]);
 runs=runs.filter(([a,b])=>b-a>=.80).sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]));
 if(runs.length){const [a,b]=runs[0];return {usable:true,enabled:false,openOnly:true,x:(a+b)/2,z:front,width:b-a,height:floor+1.70,floor};}
 return {usable:false,enabled:false,x:0,z:front,width:0,height:floor,floor};
}
