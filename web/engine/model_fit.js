// Fit physical building faces, not decorative roofs, plinths or canopies.
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {prepareNoodleShop} from './noodle_shop.js';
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
 const kit=root.userData.modernVillageKit,modern=modernSpec(root,kit);
 if(modern){
  const sourceFloor=root.getObjectByName(modern.floor);
  if(!sourceFloor)throw Error('Prepared modern floor missing');
  const level=visibleModelBounds(sourceFloor).max.y;
  if(!Number.isFinite(level)||level<outer.min.y||level>outer.min.y+.85)throw Error('Invalid prepared floor');
  if(kit==='tokyo-convenience-store-kit'){
   const walls=visibleModelBounds(root.getObjectByName('CVS_Walls'));
   box.min.x=walls.min.x;box.max.x=walls.max.x;box.min.z=walls.min.z;box.max.z=walls.max.z;
  }
  return {box,floor:level,outer};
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
// Support Blender exports and modular kits without moving frames or walls.
export function nativeDoorName(name,roller=false){
 const n=String(name||'').replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase().replace(/\.\d{3}$/,'');
 if(roller)return /^(?:roller[_ -]?door|garage[_ -]?door|roll[_ -]?up[_ -]?door)(?:[_ -]?(?:l|r|left|right|\d+))?$/i.test(n);
 if(/(?:frame|jamb|trim|handle|knob|hinge|threshold|lintel|track|rail|sensor|sign|wall|garage|cabinet|interior|room|closet|window|balcony|roof)/.test(n))return false;
 if(/^(?:(?:front|entrance|glass|main)[_ -]?)?door(?:[_ -]?(?:l|r|left|right|\d+))?$/i.test(n))return true;
 const words=n.split(/[^a-z0-9]+/).filter(Boolean);
 return words.includes('door')&&words.some(w=>['front','entry','entrance','main','exterior','external','leaf','panel','slide','sliding','automatic','left','right','l','r','glass'].includes(w));
}
export function nativeDoorLeaves(root,{axis='z',side=1,roller=false,names=null,elevated=false,surveyed=false}={}){
 root.updateWorldMatrix(true,true);
 const bounds=visibleModelBounds(root),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3()),across=axis==='x'?'z':'x',out=[];
 root.traverseVisible(o=>{
  if(!(names?names.includes(String(o.name).toLowerCase().replace(/\.\d{3}$/,'')):nativeDoorName(o.name,roller))||out.some(v=>{for(let p=o.parent;p;p=p.parent)if(p===v.node)return true;return false;}))return;
  const b=visibleModelBounds(o);if(b.isEmpty())return;
  const s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
  if(s.y<.85||s.y>(roller?6:3.8)||s[across]<.32||s[across]>(roller?8:4.8)||s[axis]>Math.max(roller?.65:.45,s[across]*(roller?.40:.32)))return;
  if(!(surveyed&&names)){
   if(side*(c[axis]-center[axis])<size[axis]*(roller?.08:.06))return;
   if(elevated?b.min.y<bounds.min.y+1.6:b.min.y>bounds.min.y+Math.max(.8,size.y*.18))return;
  }
  out.push({node:o,box:b});
 });
 return out;
}
// Exact original nodes are reparented to transform-only pivots. No new
// geometry or materials are introduced. Roll-up leaves compress towards
// their original top edge instead of cutting the walls of the whole garage.
export function mountNativeDoors(root,{axis='x',side=1,kind='house',motion=1,names=null,elevated=false,surveyed=false}={}){
 const roller=kind==='workshop',leaves=nativeDoorLeaves(root,{axis,side,roller,names,elevated,surveyed}),across=axis==='x'?'z':'x',acrossSign=axis==='x'?-side:side,doors=[];
 leaves.sort((a,b)=>acrossSign*(a.box.getCenter(new THREE.Vector3())[across]-b.box.getCenter(new THREE.Vector3())[across]));
 for(const [i,leaf] of leaves.entries()){
  const b=leaf.box,s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3()),pivot=new THREE.Group();
  pivot.name='Native door transform '+leaf.node.name;
  if(roller)c.y=b.max.y;
  else if(kind==='house'){
   // The asset's own hinge origin is authoritative when it is on a
   // plausible edge of the leaf. Do not rotate its frame or the building.
   const hinge=leaf.node.getWorldPosition(new THREE.Vector3());
   c[across]=Math.abs(hinge[across]-c[across])>=s[across]*.25&&Math.abs(hinge[across]-c[across])<=s[across]*.75?hinge[across]:acrossSign>0?b.min[across]:b.max[across];
   if(Math.abs(hinge[axis]-c[axis])<.25)c[axis]=hinge[axis];
  }
  root.add(pivot);pivot.position.copy(root.worldToLocal(c.clone()));pivot.updateWorldMatrix(true,false);pivot.attach(leaf.node);
  const closed=pivot.position.clone(),open=closed.clone();
  if(kind==='shop'){
   const direction=acrossSign*(leaves.length===1?motion:(i<leaves.length/2?-1:1)*motion);
   const target=c.clone();target[across]+=direction*(s[across]+.10);open.copy(root.worldToLocal(target));
  }
  doors.push({pivot,leaf:leaf.node,closed,open,kind,angle:motion*Math.PI/2,originalScale:pivot.scale.clone()});
 }
 return doors;
}
// Hospital modules use explicitly authored door names, independent of the
// exterior building's facade detection. Both the browser and build-time
// collision generator use this exact metric door pose.
export function hospitalModuleDoorRig(root,names){
 root.updateWorldMatrix(true,true);
 const leaves=names.map(name=>{
  const node=root.getObjectByName(name);if(!node)throw Error('Missing hospital door '+name);
  const b=visibleModelBounds(node),size=b.getSize(new THREE.Vector3()),center=b.getCenter(new THREE.Vector3());
  if(b.isEmpty()||size.y<.85||size.y>3.4)throw Error('Invalid hospital door '+name);
  const axis=size.x<size.z?'x':'z',across=axis==='x'?'z':'x';
  if(size[axis]>.45||size[across]<.25||size[across]>2.5)throw Error('Invalid hospital door leaf '+name);
  return {node,size,center,axis,across};
 });
 return leaves.map(({node,size,center,axis,across},i)=>{
  const pivot=new THREE.Group();pivot.name='Hospital door pivot '+node.name;
  const peers=leaves.filter((v,j)=>j!==i&&v.axis===axis&&Math.abs(v.center[axis]-center[axis])<.25&&Math.abs(v.center[across]-center[across])<2.8);
  // These originals are hinged leaves. Sliding a 0.885m leaf sideways in
  // the 2.10m entrance module buries it in the side wall. Use the authored
  // hinge origin and swing into the clear approach, preserving the complete
  // leaf and its materials in every intermediate and final pose.
  const hinge=node.getWorldPosition(new THREE.Vector3());
  const sign=peers.length?(center[across]<peers[0].center[across]?-1:1):Math.sign(hinge[across]-center[across]);
  if(Math.abs(hinge[across]-center[across])<size[across]*.35||Math.abs(hinge[across]-center[across])>size[across]*.70)throw Error('Hospital door hinge is not on its authored edge: '+node.name);
  const side=Math.sign(center[axis])||1;
  const approach=names.every(name=>name.startsWith('end_door_'))?1:-1;
  root.add(pivot);pivot.position.copy(root.worldToLocal(hinge));pivot.updateWorldMatrix(true,false);pivot.attach(node);
  // The exterior entrance opens beneath its canopy. Room leaves open into
  // their clear centre aisles, leaving the shared corridor/reception clear.
  return {pivot,leaf:node,closed:pivot.position.clone(),kind:'hospital',angle:approach*(axis==='x'?-1:1)*side*sign*Math.PI*75/180};
 });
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
// Measure a real passable corridor through the moved original door. Never
// report a gap under a roof/porch, an adjacent window, or a gap beside a
// recessed facade as an entrance. The source remains visually untouched.
export function nativeEntranceProfile(root,width,depth,floor,kind='house',doorOptions={}){
 const leaves=nativeDoorLeaves(root,{axis:'z',side:1,...doorOptions});
 const failed={usable:false,enabled:false,x:0,z:depth/2,width:0,height:floor,floor};
 if(!leaves.length)return failed;
 const b=new THREE.Box3();for(const d of leaves)b.union(d.box);
 const s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
 if(s.x<.66||b.max.y-floor<1.60)return failed;
 // Probe two possible open directions on independent clones; the selected
 // direction is persisted and reused by the renderer.
 const ray=new THREE.Raycaster(),options=[];
 for(const motion of [1,-1]){
  const trial=root.clone(true),doors=mountNativeDoors(trial,{axis:'z',side:1,kind,motion,...doorOptions});
  if(!doors.length)continue;
  poseNativeDoors(doors,true);
  const meshes=visibleMeshes(trial),materials=new Map();
  for(const mesh of meshes)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])if(m&&!materials.has(m)){materials.set(m,m.side);m.side=THREE.DoubleSide;}
  const front=Math.max(depth/2,b.max.z),minZ=b.min.z-.72;
  const good=[];
  try{
   for(let x=b.min.x+.035;x<=b.max.x-.035+1e-6;x+=.04){
    let clear=true;
    for(const y of [.22,.80,1.52]){
     ray.set(new THREE.Vector3(x,floor+y,front+.40),new THREE.Vector3(0,0,-1));ray.near=0;ray.far=front+.40-minZ;
     if(ray.intersectObjects(meshes,false).some(h=>h.face)){clear=false;break;}
    }
    if(clear)good.push(x);
   }
  }finally{for(const [m,v] of materials)m.side=v;}
  const runs=[];let start=null,last=null;
  for(const x of good){if(last===null||x-last>.061){if(start!==null)runs.push([start,last]);start=x;}last=x;}
  if(start!==null)runs.push([start,last]);
  for(const [a,z] of runs){
   const w=z-a+.04;
   if(w>=.58)options.push({usable:true,enabled:true,x:(a+z)/2,z:c.z,width:Math.min(w,width*.94),height:Math.min(b.max.y,floor+2.35),floor,motion});
  }
 }
 options.sort((a,b)=>b.width-a.width);
 return options[0]||failed;
}


// Only two pinned source models have a fixed surface across the original
// movable leaf. The diagnostic rays found body_dark immediately behind
// the timber door, and the noodle shop's integrated curtain in the opening.
// Derive the aperture from the real door, never from a generic facade.
export function nativeApertureRepair(root,key,source){
 const expected=key==='house-a'||key==='house-b'?['https://tevy.dev/models/timber-frame-house/v1/lod0.glb','body_dark',.14,.10]:
  key==='shop-b'?['https://tevy.dev/models/noodle-shop/v1/lod0.glb','noodle_shop',.14,.34]:null;
 // The noodle GLB has multiple scene roots, not a named wrapper node.
 // Bind this narrowly scoped correction to the pinned model source instead.
 if(!expected||source!==expected[0])return null;
 const target=root.getObjectByName(expected[1]);
 if(!target||!target.isMesh)return null;
 const leaves=nativeDoorLeaves(root,{axis:'z',side:1});
 if(leaves.length!==1)return null;
 const b=leaves[0].box,s=b.getSize(new THREE.Vector3());
 if(s.x<.66||s.x>1.8||s.y<1.6||s.y>3)return null;
 return {node:expected[1],min:[b.min.x+.018,b.min.y-.006,b.min.z-expected[2]],
         max:[b.max.x-.018,b.max.y-.018,b.max.z+expected[3]]};
}

// Subtract just the bounded door aperture from the offending ORIGINAL mesh.
// Triangle fragments outside the aperture retain interpolated UVs, normals,
// vertex colours and their original material. Never hide the whole mesh or
// alter neighbouring windows/walls. Do not mutate a shared GLB geometry.
export function applyNativeAperture(root,spec){
 if(!spec)return [];
 root.updateWorldMatrix(true,true);
 const mesh=root.getObjectByName(spec.node);
 if(!mesh?.isMesh||!mesh.geometry||mesh.isSkinnedMesh||mesh.isInstancedMesh)return [];
 const g=mesh.geometry,attrs=Object.entries(g.attributes);
 if(!g.attributes.position||attrs.some(([,a])=>a.itemSize>4)||Object.keys(g.morphAttributes||{}).length)return [];
 const index=g.index,count=index?index.count:g.attributes.position.count;
 const coord=new THREE.Vector3(),world=new THREE.Vector3(),lo=spec.min,hi=spec.max;
 const offsets=[];let stride=0;
 for(const [name,a] of attrs){offsets.push({name,a,start:stride});stride+=a.itemSize;}
 const read=i=>{
  const data=[];
  for(const {a} of offsets)for(let k=0;k<a.itemSize;k++)data.push(k===0?a.getX(i):k===1?a.getY(i):k===2?a.getZ(i):a.getW(i));
  const pos=g.attributes.position;coord.set(pos.getX(i),pos.getY(i),pos.getZ(i));
  world.copy(coord).applyMatrix4(mesh.matrixWorld);
  return {data,p:world.toArray(),index:i};
 };
 const lerp=(a,b,t)=>({data:a.data.map((v,k)=>v+(b.data[k]-v)*t),p:a.p.map((v,k)=>v+(b.p[k]-v)*t)});
 const planes=[];
 for(let axis=0;axis<3;axis++){planes.push(v=>v.p[axis]-lo[axis],v=>hi[axis]-v.p[axis]);}
 function split(poly,distance){
  const inside=[],outside=[];
  for(let i=0;i<poly.length;i++){
   const a=poly[i],b=poly[(i+1)%poly.length],da=distance(a),db=distance(b),ai=da>=-1e-8,bi=db>=-1e-8;
   (ai?inside:outside).push(a);
   if(ai!==bi){const q=lerp(a,b,Math.max(0,Math.min(1,da/(da-db))));inside.push(q);outside.push(q);}
  }
  return [inside,outside];
 }
 const output=offsets.map(()=>[]),groups=[],indices=spec.keepIndexed?[]:null,originalIndices=indices?new Map():null;let vertices=0,affected=0,uniqueVertices=0;
 function emit(poly,materialIndex){
  if(poly.length<3)return;
  for(let j=1;j<poly.length-1;j++){
   const tri=[poly[0],poly[j],poly[j+1]];
   const a=tri[0].p,b=tri[1].p,c=tri[2].p;
   const ab=b.map((v,i)=>v-a[i]),ac=c.map((v,i)=>v-a[i]);
   if(Math.hypot(ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0])<1e-10)continue;
   for(const v of tri){
    if(indices&&v.index!==undefined&&originalIndices.has(v.index)){indices.push(originalIndices.get(v.index));continue;}
    if(indices){indices.push(uniqueVertices);if(v.index!==undefined)originalIndices.set(v.index,uniqueVertices);uniqueVertices++;}
    offsets.forEach(({a,start},i)=>{for(let k=0;k<a.itemSize;k++)output[i].push(v.data[start+k]);});
   }
   const last=groups.at(-1);
   if(last&&last.materialIndex===materialIndex)last.count+=3;else groups.push({start:vertices,count:3,materialIndex});
   vertices+=3;
  }
 }
 for(let i=0;i+2<count;i+=3){
  const materialIndex=g.groups.find(v=>i>=v.start&&i<v.start+v.count)?.materialIndex||0;
  const tri=[0,1,2].map(j=>read(index?index.getX(i+j):i+j));
  if(lo.some((v,axis)=>tri.every(q=>q.p[axis]<v-1e-8))||hi.some((v,axis)=>tri.every(q=>q.p[axis]>v+1e-8))){
   emit(tri,materialIndex);continue;
  }
  let remaining=tri,kept=[];
  for(const plane of planes){
   const [inside,outside]=split(remaining,plane);
   if(outside.length>=3)kept.push(outside);
   remaining=inside;
   if(remaining.length<3)break;
  }
  // An intersection at a single edge or vertex is not a cut.
  if(remaining.length<3){emit(tri,materialIndex);continue;}
  affected++;
  for(const poly of kept)emit(poly,materialIndex);
 }
 if(!affected)return [];
 const next=new THREE.BufferGeometry();
 for(const [{name,a},i] of offsets.map((v,i)=>[v,i]))next.setAttribute(name,new THREE.Float32BufferAttribute(output[i],a.itemSize));
 if(indices)next.setIndex(indices);
 if(g.groups.length)for(const v of groups)next.addGroup(v.start,v.count,v.materialIndex);
 next.computeBoundingBox();next.computeBoundingSphere();
 next.userData={...g.userData,nativeAperture:true,affectedTriangles:affected};
 mesh.geometry=next;
 return [next];
}

const modernSources={
 'house-suburban-a-kit':{door:'HouseEntry_Door',moving:/^HouseEntry_(?:Door$|Handle(?:Mount_\d+)?$|Lock_\d+$|SlitPane$|SlitTrim$)/,hinge:1,floor:'S1_FloorBlock_1',repair:['HouseEntry_Frame','HouseShell_Front','HouseShell_Main','S1_OpeningFrames'],depth:[.32,.14]},
 'house-tokyo-box-b-kit':{door:'BoxB_EntryDoor_Leaf',moving:/^BoxB_EntryDoor_(?:Leaf|Handle)$/,hinge:-1,floor:'S1_FloorBlock_1',repair:['BoxB_EntryDoor_Frame','BoxH_RecessWalls','S1_Wall_NotchBack','S1_OpeningFrames','BoxB_Siding_Front_1F','BoxH_WallSkin_Front','BoxB_BaseFlashing'],depth:[.38,.95]},
 'tokyo-convenience-store-kit':{door:'CVS_DoorLeaves',floor:'CVS_FloorSlab',repair:['CVS_KickWall','CVS_StorefrontFrame','CVS_StorefrontGlass','CVS_Walls','CVS_BaseCourse'],depth:[.28,.22]}
};
// The re-export has a separate finished wood layer above the structural
// slab. Use the finished height as the terrain anchor and keep the slab
// for the full room footprint. Its entrance already clears the facade.
const packedBoxB={door:'HouseEntry_Door',moving:/^HouseEntry_(?:Door|Pull)$/,hinge:-1,
 floor:'S1_FloorWood',repair:[],depth:[.38,.95]};
const packedHouseA={door:'HouseEntry_Door',moving:/^HouseEntry_(?:Door|Pull)$/,hinge:1,
 floor:'S1_FloorWood',repair:[],depth:[.32,.14]};
function modernSpec(root,id){
 if((id==='house-suburban-a-kit'||id==='house-tokyo-box-b-kit')&&root.getObjectByName('HouseEntry_Pull')&&root.getObjectByName('S1_FloorWood')){
  if(id==='house-suburban-a-kit')return packedHouseA;
  if(id==='house-tokyo-box-b-kit')return packedBoxB;
 }
 return modernSources[id];
}
export function modernVillageSource(record){
 const id=record?.asset_id;
 return Object.hasOwn(modernSources,id)&&record.source==='https://3d.freegameui.net/en/models/'+id?id:null;
}
function groupOriginalNodes(root,nodes,name,anchor){
 const group=new THREE.Group();group.name=name;
 root.add(group);group.position.copy(root.worldToLocal(anchor.clone()));group.updateWorldMatrix(true,false);
 for(const node of nodes){if(!node?.parent)throw Error('Missing movable source part: '+name);group.attach(node);}
 root.updateWorldMatrix(true,true);
 return group;
}
function splitOriginalDoorMesh(root,name,mid){
 const left=root.getObjectByName(name);
 if(!left?.isMesh)throw Error('Missing original sliding door mesh: '+name);
 const box=visibleModelBounds(left);
 if(!(box.min.x<mid-.2&&box.max.x>mid+.2))throw Error('Sliding door does not span the center');
 const right=left.clone(false);right.name=name+'_RightPart';left.parent.add(right);
 root.updateWorldMatrix(true,true);
 const lo=box.min.clone().addScalar(-.02),hi=box.max.clone().addScalar(.02);
 const leftCut=applyNativeAperture(root,{node:left.name,min:[mid,lo.y,lo.z],max:hi.toArray()});
 const rightCut=applyNativeAperture(root,{node:right.name,min:lo.toArray(),max:[mid,hi.y,hi.z]});
 if(!leftCut.length||!rightCut.length)throw Error('Cannot split original sliding door');
 for(const part of [left,right])if(part.geometry.attributes.position.count<3)throw Error('Empty original sliding door half');
 return [left,right];
}
// The newer Box B GLB packs its glass by facade and finish. Keep the 14
// existing window IDs. Each original pane contains 12 indexed triangles;
// the front picture window has three panes, and six windows have a second
// sliding pane in a separate local frame. Preserve all UVs and materials.
function preparePackedBoxB(raw){
 const requireMesh=name=>{
  const node=raw.getObjectByName(name);
  if(!node?.isMesh)throw Error('Missing Box B part: '+name);
  return node;
 };
 for(const [facade,panes,groups] of [
  ['Back','Glass',[[1,1],[2,1],[3,1],[4,1]]],
  ['Front','Frost',[[1,1],[2,1]]],['Front','Glass',[[3,3],[4,1]]],
  ['Left','Glass',[[1,1],[3,1],[4,1]]],['Left','Frost',[[2,1]]],
  ['Right','Glass',[[1,1],[2,1]]]
 ]){
  const source=requireMesh('HouseWindows'+facade+'Panes'+panes);
  const vertices=groups.reduce((sum,[,count])=>sum+count*36,0);
  if(source.geometry.index?.count!==vertices)throw Error('Unexpected Box B glazing: '+source.name);
  const geo=source.geometry.toNonIndexed();
  let start=0;
  for(const [slot,count] of groups){
   const id=facade[0]+slot,end=start+count*36;
   const part=new THREE.BufferGeometry();
   for(const [key,a] of Object.entries(geo.attributes)){
    const size=a.itemSize;
    part.setAttribute(key,new THREE.BufferAttribute(a.array.slice(start*size,end*size),size,a.normalized));
   }
   const node=source.clone(false);node.name='BoxB_Win_'+id+'_Glass';node.geometry=part;
   if(['B1','B3','F2','L1','L3','R2'].includes(id)){
    const inner=requireMesh('HouseWindow_'+id+'_InnerPane');
    if(inner.material!==source.material||inner.geometry.index?.count!==36)throw Error('Unexpected Box B window '+id);
    const half=inner.geometry.toNonIndexed().applyMatrix4(source.matrixWorld.clone().invert().multiply(inner.matrixWorld));
    node.geometry=mergeGeometries([part,half]);
    if(!node.geometry)throw Error('Incompatible Box B panes: '+id);
    inner.removeFromParent();
   }
   source.parent.add(node);
   start=end;
  }
  source.removeFromParent();
 }
 requireMesh('HousePorch').attach(requireMesh('HousePorchNosing'));
 for(const [name,alias] of Object.entries({
  S1_FloorBlock:'S1_FloorBlock_1',S2_FloorSlab:'S2_FloorSlab_1',
  S1_WallRecessSide:'S1_Wall_NotchSide',S1_WallRecessBack:'S1_Wall_NotchBack',
  S1_DomaTile:'S1_Doma',S1_DomaSkirting:'S1_DomaBaseboard',HousePorch:'BoxB_EntryPorch'
 }))requireMesh(name).name=alias;
}
// New Suburban A export packs each facade's stationary outer panes into a
// single indexed mesh. Restore the original 20 independently addressable
// glazing IDs from the actual 12-triangle panes and keep the sliding panes.
function preparePackedHouseA(raw){
 const requireMesh=name=>{
  const node=raw.getObjectByName(name);
  if(!node?.isMesh)throw Error('Missing Suburban A part: '+name);
  return node;
 };
 for(const [facade,finish,slots] of [
  ['Back','Frost',[2]],['Back','Glass',[1,3,4]],
  ['Front','Glass',[1,2,3]],['Left','Glass',[1]],
  ['Right','Frost',[1]],['Right','Glass',[2]]
 ]){
  const source=requireMesh('HouseWindows'+facade+'Panes'+finish);
  if(source.geometry.index?.count!==slots.length*36||Array.isArray(source.material))throw Error('Unexpected Suburban A glazing: '+source.name);
  const geo=source.geometry.toNonIndexed(),axis=['Left','Right'].includes(facade)?'z':'x';
  for(const [i,slot] of slots.entries()){
   const inner=requireMesh('HouseWindow_'+facade[0]+slot+'_InnerPane');
   if(inner.geometry.index?.count!==36)throw Error('Unexpected sliding pane: '+inner.name);
   const part=new THREE.BufferGeometry();
   for(const [key,a] of Object.entries(geo.attributes)){
    const size=a.itemSize;
    part.setAttribute(key,new THREE.BufferAttribute(a.array.slice(i*36*size,(i+1)*36*size),size,a.normalized));
   }
   const outer=source.clone(false);outer.geometry=part;source.parent.add(outer);
   raw.updateWorldMatrix(true,true);
   const a=visibleModelBounds(outer),b=visibleModelBounds(inner);
   if(Math.abs(a.min.y-b.min.y)>.025||Math.abs(a.max.y-b.max.y)>.025||
      Math.min(Math.abs(a.min[axis]-b.max[axis]),Math.abs(a.max[axis]-b.min[axis]))>.06)
    throw Error('Unexpected Suburban A pane position: '+facade+slot);
   const left=a.getCenter(new THREE.Vector3())[axis]<b.getCenter(new THREE.Vector3())[axis];
   const base='HouseWindow_'+facade+'_'+slot+'_Pane_';
   outer.name=base+(left?'L':'R');inner.name=base+(left?'R':'L');
  }
  geo.dispose();source.removeFromParent();
 }
 requireMesh('HousePorch').attach(requireMesh('HousePorchNosing'));
 for(const [name,alias] of Object.entries({S1_FloorBlock:'S1_FloorBlock_1',S2_FloorSlab:'S2_FloorSlab_1',
  S1_DomaTile:'S1_Doma',S1_DomaSkirting:'S1_DomaBaseboard',HousePorch:'HouseEntry_Porch'}))requireMesh(name).name=alias;
}
// New convenience-store export has actual separate sliding assemblies,
// walls and modular empty shelving. Preserve the standard CVS building,
// its real checkout, enclosing cooler and doors, and leave the established
// placement of stocked retail models to the existing profile generator.
function preparePackedShop(raw){
 const requireMesh=name=>{
  const node=raw.getObjectByName(name);
  if(!node?.isMesh)throw Error('Missing re-exported convenience store part: '+name);
  return node;
 };
 const floor=requireMesh('CVS_Floor'),left=requireMesh('CVS_LeafL'),right=requireMesh('CVS_LeafR');
 const other=raw.children.filter(n=>/^(?:CVT|CVE|CTE)_/.test(n.name));
 for(const n of other)n.removeFromParent();
 let foreign=false;raw.traverse(o=>{if(/^(?:CVT|CVE|CTE)_/.test(o.name))foreign=true;});
 if(foreign)throw Error('Foreign convenience store variant still present');
 const lb=visibleModelBounds(left),rb=visibleModelBounds(right),box=lb.clone().union(rb),sz=box.getSize(new THREE.Vector3());
 if(sz.x<.75||sz.x>2.2||sz.y<1.8||sz.y>2.6||sz.z>.16||Math.abs(lb.max.x-rb.min.x)>.04||
    !left.getObjectByName('CVS_LeafLGlass')||!right.getObjectByName('CVS_LeafRGlass'))
  throw Error('Unexpected re-exported convenience store sliding doors');
 const center=box.getCenter(new THREE.Vector3());
 groupOriginalNodes(raw,[left],'Front_Door_Left',center);
 groupOriginalNodes(raw,[right],'Front_Door_Right',center);
 floor.name='CVS_FloorSlab';
 groupOriginalNodes(raw,['CVS_FrontWall','CVS_LeftWall','CVS_RearWall','CVS_RightWall'].map(requireMesh),'CVS_Walls',new THREE.Vector3());
 const cooler=raw.children.filter(n=>/^CVS_Cooler/.test(n.name));
 for(const name of ['CVS_CoolerRear','CVS_CoolerCheeks','CVS_CoolerLoadDoor'])requireMesh(name);
 groupOriginalNodes(raw,cooler,'CVS_WalkInCooler',new THREE.Vector3());
 const counter=['CVS_CounterBoards','CVS_CounterCore','CVS_CounterEnds','CVS_CounterKick','CVS_CounterKickEnds','CVS_CounterPanels','CVS_CounterTop'].map(requireMesh);
 groupOriginalNodes(raw,counter,'NativeCheckout',visibleModelBounds(counter[0]).getCenter(new THREE.Vector3()));
 const empty=raw.children.filter(n=>/^CVS_(?:R\d+_)?(?:Gondola_|Fridge_|Case_|Magazine_|Wall_|Rack_|End_)/.test(n.name)||
  /^CVS_(?:CaseCheek[LR]|CasePane[LR]|CentreCase|RunEnds|WallShelfEnd)$/.test(n.name));
 if(!empty.length)throw Error('Missing modular convenience store fixtures');
 for(const node of empty)node.removeFromParent();
}
export function prepareModernVillageKit(raw,record){
 prepareNoodleShop(raw,record);
 const id=modernVillageSource(record);if(!id||raw.userData.modernVillageKit===id)return raw;
 const spec=modernSpec(raw,id),shop=id==='tokyo-convenience-store-kit';
 raw.updateWorldMatrix(true,true);
 if(spec===packedBoxB)preparePackedBoxB(raw);
 if(spec===packedHouseA)preparePackedHouseA(raw);
 if(shop&&raw.getObjectByName('CVS_Floor')&&raw.getObjectByName('CVS_LeafL')){
  preparePackedShop(raw);
  raw.userData.modernVillageKit=id;raw.userData.modernApertures=[];
  raw.updateWorldMatrix(true,true);
  return raw;
 }
 if(shop){
  // The downloaded scene contains both the standard CVS store and compact CVT
  // store. Only the standard building belongs on the market parcel.
  const second=raw.children.filter(n=>/^CVT_/.test(n.name));
  if(!second.length||!raw.getObjectByName('CVS_FloorSlab'))throw Error('Unexpected convenience store variant layout');
  for(const node of second)raw.remove(node);
  let foreign=false;raw.traverse(o=>{if(/^CVT_/.test(o.name))foreign=true;});
  if(foreign)throw Error('Second convenience store still present');
  // Replace only the named, independently authored old fixture meshes.
  // Keep the actual walk-in cooler, walls, register and building lights.
  // Replace its old visible door assembly with the stocked Tevy fridge.
  for(const name of ['CVS_Gondolas','CVS_OpenCase','CVS_OpenCaseLight','CVS_FridgeDoorFrames','CVS_FridgeDoorGlass','CVS_FridgeDoorLights']){
   const node=raw.getObjectByName(name);
   if(!node?.isMesh)throw Error('Unexpected original retail fixture layout: '+name);
   node.removeFromParent();
  }
 }
 const leaf=raw.getObjectByName(spec.door),floor=raw.getObjectByName(spec.floor);
 if(!leaf?.isMesh||!floor?.isMesh)throw Error('Original entrance/floor missing: '+id);
 const b=visibleModelBounds(leaf),size=b.getSize(new THREE.Vector3()),center=b.getCenter(new THREE.Vector3());
 // HouseEntry_Door includes the raised outer panel (up to 166 mm overall).
 const maxDepth=spec.door==='HouseEntry_Door'?.167:.16;
 if(size.x<.75||size.x>2.2||size.y<1.8||size.y>2.6||size.z>maxDepth)throw Error('Unexpected modern original door envelope: '+id);
 if(shop){
  const frames=splitOriginalDoorMesh(raw,'CVS_DoorLeaves',center.x);
  const glass=splitOriginalDoorMesh(raw,'CVS_DoorGlass',center.x);
  for(const j of [0,1])groupOriginalNodes(raw,[frames[j],glass[j]],j?'Front_Door_Right':'Front_Door_Left',center);
  const counter=['CVS_CounterBody','CVS_CounterPlinth','CVS_CounterTop'].map(n=>raw.getObjectByName(n));
  groupOriginalNodes(raw,counter,'NativeCheckout',visibleModelBounds(counter[0]).getCenter(new THREE.Vector3()));
 }else{
  const parts=[];raw.traverse(o=>{if(o.isMesh&&spec.moving.test(o.name))parts.push(o);});
  if(!parts.includes(leaf)||parts.length<2)throw Error('Incomplete original house door parts');
  if(spec===packedHouseA||spec===packedBoxB)center.copy(leaf.getWorldPosition(new THREE.Vector3()));
  else center.x=spec.hinge>0?b.max.x:b.min.x;
  const roots=parts.filter(node=>{for(let p=node.parent;p;p=p.parent)if(parts.includes(p))return false;return true;});
  groupOriginalNodes(raw,roots,'FrontDoor',center);
 }
 // Only repair actual triangles inside the measured leaf opening in the
 // explicitly identified stationary facade meshes. No replacement facade.
 const min=[b.min.x+.022,b.min.y+.025,b.min.z-spec.depth[0]];
 const max=[b.max.x-.022,b.max.y-.028,b.max.z+spec.depth[1]];
 const repaired=[];
 for(const node of spec.repair){
  if(!raw.getObjectByName(node)?.isMesh)continue;
  const result=applyNativeAperture(raw,{node,min,max});
  if(result.length)repaired.push({node,triangles:result[0].userData.affectedTriangles});
 }
 raw.userData.modernVillageKit=id;raw.userData.modernApertures=repaired;
 raw.updateWorldMatrix(true,true);
 return raw;
}
export function nativeCheckoutProfile(root,index,hash,floor){
 const counter=root.getObjectByName('NativeCheckout');
 if(!counter)throw Error('Original convenience store checkout missing');
 const b=visibleModelBounds(counter),size=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
 if(![size.x,size.y,size.z].every(v=>Number.isFinite(v)&&v>.05&&v<=8)||Math.abs(b.min.y-floor)>.20)throw Error('Invalid original checkout dimensions');
 return {index,type:'checkout',nativeNode:'NativeCheckout',hash,center:[c.x,b.min.y,c.z],size:size.toArray(),yaw:0,
  staffTarget:[b.max.x+.34,b.min.y,c.z],registerTarget:[c.x,b.min.y,c.z]};
}

// Extract walkable geometry from the installed original house models.
// Profile coordinates are the same fitted, metre-scale coordinates as
// the door and checkout profiles. The upper slab keeps its actual hole.
function horizontalTriangles(root,pattern){
 const out=[];
 root.updateWorldMatrix(true,true);
 root.traverseVisible(o=>{
  if(!o.isMesh||!pattern.test(o.name))return;
  const p=o.geometry.getAttribute('position'),index=o.geometry.index;
  if(!p)return;
  for(let i=0;i<(index?.count??p.count)-2;i+=3){
   const a=[0,1,2].map(j=>new THREE.Vector3().fromBufferAttribute(p,index?index.getX(i+j):i+j).applyMatrix4(o.matrixWorld));
   if(Math.max(...a.map(v=>v.y))-Math.min(...a.map(v=>v.y))>.006)continue;
   const area=(a[1].x-a[0].x)*(a[2].z-a[0].z)-(a[1].z-a[0].z)*(a[2].x-a[0].x);
   if(Math.abs(area)<1e-6)continue;
   if(area<0)[a[1],a[2]]=[a[2],a[1]];
   out.push({y:a.reduce((n,v)=>n+v.y,0)/3,points:a.map(v=>[v.x,v.z])});
  }
 });
 return out;
}
// Stable independent pane IDs from pinned source meshes, not facade cells.
export function nativeWindowProfile(root,id){
 const pattern=id==='house-suburban-a-kit'?/^HouseWindow_(Back|Front|Left|Right)_\d+_Pane_[LR]$/:id==='house-tokyo-box-b-kit'?/^BoxB_Win_([BFLR])\d+_Glass$/:null;
 if(!pattern)return [];
 const rows=[];
 root.updateWorldMatrix(true,true);
 root.traverseVisible(o=>{
  const match=pattern.exec(o.name);if(!o.isMesh||!match)return;
  const b=visibleModelBounds(o),size=b.getSize(new THREE.Vector3()),center=b.getCenter(new THREE.Vector3());
  const face={Back:-2,Front:2,Left:-1,Right:1,B:-2,F:2,L:-1,R:1}[match[1]];
  const axis=Math.abs(face)===1?'x':'z',across=axis==='x'?'z':'x';
  if(size[axis]>.15||size[across]<.12||size.y<.15||center[axis]*face<=0)throw Error('Invalid original window '+o.name);
  const half=Math.max(.009,size[axis]/2);b.min[axis]=center[axis]-half;b.max[axis]=center[axis]+half;
  rows.push({node:o.name,face,bounds:[b.min.toArray(),b.getSize(new THREE.Vector3()).toArray()]});
 });
 rows.sort((a,b)=>a.node<b.node?-1:a.node>b.node?1:0);
 if(rows.length!==(id==='house-suburban-a-kit'?20:14)||new Set(rows.map(r=>r.node)).size!==rows.length)throw Error('Missing separately authored house glazing: '+id+' '+rows.length);
 return rows.map((r,i)=>({...r,index:576+i}));
}
// Rooms are extracted from the actual floor triangles and the authored
// partition spans. Close doorway spans only for room identification; do
// not change the original door or movement geometry.
// Use the original solid wall sections and the actual open interior door
// geometry. An entire door frame AABB would seal a real doorway.
export function nativeInteriorObstacles(root,id){
 const house=['house-suburban-a-kit','house-tokyo-box-b-kit'].includes(id);
 const market=id==='tokyo-convenience-store-kit';
 if(!house&&!market)return [];
 root.updateWorldMatrix(true,true);
 const result=[];
 const add=(name,lo,hi,hinge=null)=>{
  const size=hi.map((v,i)=>v-lo[i]);
  if(size.some(v=>!Number.isFinite(v)||v<.012))return;
  result.push({node:name,bounds:[lo,size],...(hinge?{hinge}:{})});
 };
 root.traverseVisible(o=>{
  const name=o.name;
  if(market){
   if(!['CVS_Partition','CVS_WalkInCooler'].includes(name))return;
   const box=visibleModelBounds(o);add(name,box.min.toArray(),box.max.toArray());return;
  }
  if(!o.isMesh)return;
  if(/^P[12]_W\d+_D\d+_Leaf$/.test(name)){
   // The handle is a child. Measure both as one moving obstacle, leaving
   // the original frame and hinge barrels in the static building batch.
   const box=visibleModelBounds(o),hinge=o.getWorldPosition(new THREE.Vector3());
   add(name,box.min.toArray(),box.max.toArray(),[hinge.x,hinge.z]);return;
  }
  if(/^P[12]_W\d+_(?:End|S\d+)_Wall$/.test(name)||/^P[12]_W\d+_D\d+_Lever$/.test(name)){
   const box=visibleModelBounds(o);add(name,box.min.toArray(),box.max.toArray());return;
  }
  if(!/^P[12]_W\d+_D\d+_Wall$/.test(name))return;
  const stop=root.getObjectByName(name.replace(/_Wall$/,'_Stop'));
  if(!stop?.isMesh)throw Error('Missing original interior door stop '+name);
  const wall=visibleModelBounds(o),opening=visibleModelBounds(stop);
  const lo=wall.min.toArray(),hi=wall.max.toArray(),size=wall.getSize(new THREE.Vector3());
  const axis=size.x<size.z?2:0;
  const a=opening.min.getComponent(axis),b=opening.max.getComponent(axis),top=opening.max.y;
  if(b-a<.53||a<lo[axis]-.025||b>hi[axis]+.025||top-lo[1]<1.65)throw Error('Invalid original interior doorway '+name);
  const left=hi.slice(),right=lo.slice(),header=lo.slice();
  left[axis]=a;right[axis]=b;header[1]=top;
  add(name+':left',lo,left);add(name+':right',right,hi);add(name+':header',header,hi);
 });
 result.sort((a,b)=>a.node<b.node?-1:a.node>b.node?1:0);
 if(house&&result.length<20||market&&result.length!==2)throw Error('Incomplete interior obstacles '+id);
 return result;
}
export function nativeRoomProfile(root,id,walk){
 if(!walk||!['house-suburban-a-kit','house-tokyo-box-b-kit'].includes(id))return [];
 const result=[],step=.12,round=n=>Math.round(n*100000)/100000;
 const insideTri=(x,z,[a,b,c])=>[[a,b],[b,c],[c,a]].every(([p,q])=>(q[0]-p[0])*(z-p[1])-(q[1]-p[1])*(x-p[0])>=-1e-6);
 for(const storey of [1,2]){
  const floor=storey===1?walk.base:walk.upper;
  const pattern=storey===1?/^S1_FloorBlock_1$/:/^S2_FloorSlab_1$/;
  const triangles=horizontalTriangles(root,pattern).filter(t=>Math.abs(t.y-floor)<.02).map(t=>t.points);
  if(!triangles.length)throw Error('Missing original room floor '+id+' '+storey);
  const pts=triangles.flat(),minX=Math.min(...pts.map(p=>p[0]))+.15,maxX=Math.max(...pts.map(p=>p[0]))-.15;
  const minZ=Math.min(...pts.map(p=>p[1]))+.15,maxZ=Math.max(...pts.map(p=>p[1]))-.15;
  const nx=Math.floor((maxX-minX)/step),nz=Math.floor((maxZ-minZ)/step),walls=[],mounts=[],doors=[];
  const wallPattern=new RegExp('^P'+storey+'_W\\d+_(?:D\\d+|End|S\\d+)_Wall$');
  root.traverseVisible(o=>{
   if(!o.isMesh||!wallPattern.test(o.name))return;
   const box=visibleModelBounds(o),sz=box.getSize(new THREE.Vector3()),axis=sz.x<sz.z?0:2,across=2-axis;
   if(sz.y<1.6||sz.getComponent(axis)>.35||sz.getComponent(across)<.015)return;
   const w={min:box.min.toArray(),max:box.max.toArray(),axis};
   walls.push(w);
   if(/_D\d+_Wall$/.test(o.name))doors.push(w);else if(sz.getComponent(across)>.22)mounts.push(w);
  });
  if(!walls.length)throw Error('Missing original room partitions '+id+' '+storey);
  // Box B has a recessed exterior entry; exclude its open-air notch.
  const notchSide=storey===1&&id==='house-tokyo-box-b-kit'?root.getObjectByName('S1_Wall_NotchSide'):null;
  const notchBack=notchSide?root.getObjectByName('S1_Wall_NotchBack'):null;
  const notch=notchBack?[visibleModelBounds(notchSide).max.x,visibleModelBounds(notchBack).max.z]:null;
  const point=(i,j)=>[minX+(i+.5)*step,minZ+(j+.5)*step];
  const key=(i,j)=>i+j*nx;
  const cells=new Set(),occupied=(x,z)=>walls.some(w=>x>w.min[0]-.055&&x<w.max[0]+.055&&z>w.min[2]-.055&&z<w.max[2]+.055);
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
   const [x,z]=point(i,j);
   if(notch&&x>notch[0]&&z>notch[1])continue;
   if(!occupied(x,z)&&triangles.some(t=>insideTri(x,z,t)))cells.add(key(i,j));
  }
  const unseen=new Set(cells);let count=0;
  while(unseen.size){
   const first=unseen.values().next().value,component=new Set([first]),queue=[first];unseen.delete(first);
   for(let q=0;q<queue.length;q++){
    const n=queue[q],i=n%nx,j=Math.floor(n/nx);
    for(const [a,b] of [[i-1,j],[i+1,j],[i,j-1],[i,j+1]]){
     if(a<0||b<0||a>=nx||b>=nz)continue;
     const k=key(a,b);if(!unseen.has(k))continue;
     unseen.delete(k);component.add(k);queue.push(k);
    }
   }
   if(component.size*step*step<.45)continue;
   const contains=(x,z)=>{const i=Math.floor((x-minX)/step),j=Math.floor((z-minZ)/step);return i>=0&&j>=0&&i<nx&&j<nz&&component.has(key(i,j));};
   const coords=queue.map(n=>point(n%nx,Math.floor(n/nx))),mean=[0,1].map(i=>coords.reduce((s,p)=>s+p[i],0)/coords.length);
   const clear=(x,z)=>Math.min(x-minX,maxX-x,z-minZ,maxZ-z,...walls.map(w=>Math.hypot(Math.max(w.min[0]-x,0,x-w.max[0]),Math.max(w.min[2]-z,0,z-w.max[2]))));
   let candidates=coords;
   if(storey===1){
    const under=coords.filter(([x,z])=>walk.triangles.some(t=>insideTri(x,z,t)));
    if(under.length)candidates=under;
   }
   const score=([x,z])=>clear(x,z)-.13*Math.hypot(x-mean[0],z-mean[1]);
   candidates.sort((a,b)=>score(b)-score(a));
   const center=candidates[0],mount=[];
   // A switch goes on a solid original partition, facing its own room.
   for(const w of mounts){
    const axis=w.axis,across=2-axis;
    for(const sign of [-1,1])for(let t=w.min[across]+.11;t<w.max[across]-.09;t+=.16){
     const p=[0,floor+1.16,0],normal=[0,0,0];normal[axis]=sign;
     p[axis]=(sign>0?w.max[axis]:w.min[axis])+sign*.028;p[across]=t;
     if(![.17,.23,.30].some(d=>contains(p[0]+normal[0]*d,p[2]+normal[2]*d)))continue;
     const nearDoor=doors.length?Math.min(...doors.map(d=>Math.hypot(Math.max(d.min[0]-p[0],0,p[0]-d.max[0]),Math.max(d.min[2]-p[2],0,p[2]-d.max[2])))):0;
     mount.push({p,normal,score:nearDoor+.15*Math.hypot(p[0]-mean[0],p[2]-mean[1])});
    }
   }
   // The open-plan room may have only an exterior wall. Place the switch
   // against the inner floor perimeter, never outside the original house.
   if(!mount.length){
    for(const [axis,edge,sign] of [[0,minX,1],[0,maxX,-1],[2,minZ,1],[2,maxZ,-1]]){
     const across=2-axis,lo=across===0?minX:minZ,hi=across===0?maxX:maxZ;
     for(let t=lo+.25;t<hi-.25;t+=.16){
      const p=[0,floor+1.16,0],normal=[0,0,0];normal[axis]=sign;p[axis]=edge+sign*.055;p[across]=t;
      if(contains(p[0]+normal[0]*.2,p[2]+normal[2]*.2))mount.push({p,normal,score:10+Math.hypot(p[0]-mean[0],p[2]-mean[1])});
     }
    }
   }
   if(!mount.length)throw Error('No accessible light switch mount '+id+' '+storey);
   mount.sort((a,b)=>a.score-b.score);const best=mount[0];
   const ceiling=storey===1?walk.bottom:Math.max(...walls.map(w=>w.max[1]));
   if(ceiling-floor<1.9||ceiling-floor>3.1)throw Error('Invalid original room ceiling '+id);
   // Compress the walkable room cells into rectangular runs. These are
   // used to select the observer's room without adding a pathfinding grid
   // or a separate light source for every mesh.
   const zones=[],active=new Map();
   for(let j=0;j<nz;j++){
    const current=new Set();
    for(let i=0;i<nx;){
     if(!component.has(key(i,j))){i++;continue;}
     const a=i;while(i<nx&&component.has(key(i,j)))i++;
     const k=a+':'+i;current.add(k);
     if(active.has(k))active.get(k)[3]=minZ+(j+1)*step;
     else{const rect=[minX+a*step,minZ+j*step,minX+i*step,minZ+(j+1)*step];zones.push(rect);active.set(k,rect);}
    }
    for(const k of active.keys())if(!current.has(k))active.delete(k);
   }
   const radius=Math.min(5.5,Math.max(3,Math.max(...coords.map(p=>Math.hypot(p[0]-center[0],p[1]-center[1])))+1.6));
   result.push({index:result.length,storey,floor:round(floor),lamp:[center[0],ceiling-.08,center[1]].map(round),
    switch:best.p.map(round),normal:best.normal,radius:round(radius),zones:zones.map(r=>r.map(round))});
   count++;
  }
  if(count<2)throw Error('Original room layout not separated '+id+' '+storey+' '+count);
 }
 if(result.length>24)throw Error('Unexpected room count '+id);
 return result;
}
export function nativeInteriorProfile(root,id,floor){
 if(!['house-suburban-a-kit','house-tokyo-box-b-kit'].includes(id))return null;
 const tread=horizontalTriangles(root,/^S1_StairTread(?:_\d+)?$/i).sort((a,b)=>a.y-b.y);
 const slab=horizontalTriangles(root,/^S2_FloorSlab(?:_\d+)?$/i);
 if(!tread.length||!slab.length)throw Error(id+' missing original stair or upper floor triangles');
 const upper=Math.max(...slab.map(t=>t.y)),bottom=Math.min(...slab.map(t=>t.y));
 const round=n=>Math.round(n*100000)/100000;
 const triangles=slab.filter(t=>upper-t.y<.008).map(t=>t.points.map(p=>p.map(round))).filter(([a,b,c])=>
  (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])>1e-8);
 if(!triangles.length||triangles.length>512||upper-floor<2||upper-floor>4||upper-bottom<.08||upper-bottom>.65)
  throw Error(id+' unexpected upper floor geometry');
 const levels=[];
 for(const t of tread){
  const last=levels.at(-1);
  if(last&&t.y-last.y<=.075){last.y=t.y;last.triangles.push(t);}
  else levels.push({y:t.y,triangles:[t]});
 }
 const steps=levels.filter(l=>l.y>floor+.025&&l.y<upper-.025).map(l=>{
  const points=l.triangles.filter(t=>l.y-t.y<.008).flatMap(t=>t.points);
  return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),
   Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1])),l.y].map(round);
 });
 if(steps.length<8||steps.length>32)throw Error(id+' invalid stair tread count '+steps.length);
 const center=(q,j)=>(q[j]+q[j+2])/2;
 const first=steps[0],last=steps.at(-1),axis=Math.abs(center(last,0)-center(first,0))>Math.abs(center(last,1)-center(first,1))?0:1;
 const sign=Math.sign(center(last,axis)-center(first,axis)),lateral=1-axis;
 for(let i=0;i<steps.length;i++){
  const q=steps[i],rise=q[4]-(i?steps[i-1][4]:floor),width=q[lateral+2]-q[lateral],depth=q[axis+2]-q[axis];
  if(rise<.035||rise>.301||width<.55||width>2.2||depth<.045||depth>.55||
     i&&((center(q,axis)-center(steps[i-1],axis))*sign<=.035||Math.abs(center(q,lateral)-center(steps[i-1],lateral))>.08))
   throw Error(id+' invalid straight stair tread '+JSON.stringify(q)+' rise '+rise);
 }
 if(upper-last[4]>.301)throw Error(id+' staircase does not reach upper floor');
 // Join only tiny bevel gaps along the flight, not the stairwell itself.
 for(let i=1;i<steps.length;i++){
  const a=steps[i-1],b=steps[i],j=axis+(sign>0?2:0),k=axis+(sign>0?0:2);
  if(Math.abs(a[j]-b[k])>.10)throw Error(id+' stair tread gap');
  a[j]=b[k]=round((a[j]+b[k])/2);
 }
 return {steps,axis,base:round(floor),upper:round(upper),bottom:round(bottom),triangles};
}

// Offline only: voxelize real triangle surfaces, not the whole shell.
// Fine vertical cells support shallow floor edges; compact horizontally
// into small tiles. No extra visual geometry is ever allocated in-browser.
// Measure the actual lower cabin entrance and both physical door states at build time.
// Prepare only the measured entrance of the pinned site cabin, preserving
// every surrounding original mesh, material and UV. Probe after moving the
// actual leaf; if a fixed skin crosses the doorway, cut just that aperture.
function constructionCabinEntrance(root,elevated=false){
 root.updateWorldMatrix(true,true);
 const outer=visibleModelBounds(root),size=outer.getSize(new THREE.Vector3()),center=outer.getCenter(new THREE.Vector3());
 const candidates=[],norm=n=>String(n||'').toLowerCase().replace(/\.\d{3}$/,'');
 root.traverseVisible(node=>{
  const name=norm(node.name);
  // Upper entry may use a different exporter spelling. Select only a
  // complete exterior door node, not toilet doors, trim or a mesh primitive.
  if(elevated){if(!/door/.test(name)||/toilet|mesh|handle|frame|hinge|knob|trim|lower/.test(name))return;}
  else if(name!=='door_lower')return;
  const b=visibleModelBounds(node),s=b.getSize(new THREE.Vector3());
  if(!b.isEmpty())console.log('Cabin door candidate:',node.name,b.min.toArray(),s.toArray());
  if(b.isEmpty()||(elevated?b.min.y<outer.min.y+1.6:b.min.y>outer.min.y+Math.max(.8,size.y*.18))||s.y<1.6||s.y>3.1)return;
  const axis=s.x<s.z?'x':'z',across=axis==='x'?'z':'x';
  if(s[across]<.66||s[across]>2.5||s[axis]>.45)return;
  const side=b.getCenter(new THREE.Vector3())[axis]>=center[axis]?1:-1;
  if(Math.abs(b.getCenter(new THREE.Vector3())[axis]-center[axis])<size[axis]*.06)return;
  candidates.push({name,axis,side,b,priority:(elevated?/upper|upstairs|top|high/:/lower|ground|entry|entrance/).test(name)?1:0});
 });
 candidates.sort((a,b)=>b.priority-a.priority||a.b.min.y-b.b.min.y);
 const ray=new THREE.Raycaster(),opts=[];
 for(const candidate of candidates){
  const {name,axis,side,b}=candidate,across=axis==='x'?'z':'x',names=[name],s=b.getSize(new THREE.Vector3());
  const floor=b.min.y,front=side>0?b.max[axis]:b.min[axis];
  // Use the leaf itself as reference, not the outer bounds of stairs,
  // railings, roof overhangs or a second stacked cabin.
  const scan=trial=>{
   const meshes=visibleMeshes(trial),materials=new Map(),good=[],blockers=new Set();
   for(const mesh of meshes)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])if(m&&!materials.has(m)){materials.set(m,m.side);m.side=THREE.DoubleSide;}
   try{
    for(let u=b.min[across]+.055;u<=b.max[across]-.055+1e-6;u+=.035){
     let clear=true;
     for(const y of [.22,.80,1.52]){
      const p=new THREE.Vector3(),d=new THREE.Vector3();
      const outside=elevated?.30:.65;
      p[axis]=front+side*outside;p[across]=u;p.y=floor+y;d[axis]=-side;
      ray.set(p,d);ray.near=0;ray.far=outside+s[axis]+.72;
      const hit=ray.intersectObjects(meshes,false).find(h=>h.face);
      if(hit){clear=false;blockers.add(hit.object.name);}
     }
     if(clear)good.push(u);
    }
   }finally{for(const [m,v] of materials)m.side=v;}
   let width=0,run=0,last=null;
   for(const u of good){run=last!==null&&u-last<.054?run+.035:.035;width=Math.max(width,run);last=u;}
   return {width,blockers:[...blockers]};
  };
  const makeRepairs=()=>{
   const lo=b.min.toArray(),hi=b.max.toArray(),ai=axis==='x'?0:2,ui=axis==='x'?2:0;
   // Narrow bounded cut only within the original door perimeter and the
   // nearby wall skin, never a distant interior wall or the cabin floor.
   lo[ui]+=.018;hi[ui]-=.018;lo[1]+=.008;hi[1]-=.018;
   if(side>0){lo[ai]-=.38;hi[ai]+=.075;}else{lo[ai]-=.075;hi[ai]+=.38;}
   const cut=new THREE.Box3(new THREE.Vector3(...lo),new THREE.Vector3(...hi)),specs=[];
   root.traverseVisible(mesh=>{
    if(!mesh.isMesh||!mesh.geometry||!mesh.name||root.getObjectByName(mesh.name)!==mesh)return;
    for(let p=mesh;p&&p!==root;p=p.parent)if(names.includes(norm(p.name)))return;
    if(/door|handle|hinge|floor|stair|step|rail|roof|window/i.test(mesh.name))return;
    if(visibleModelBounds(mesh).intersectsBox(cut))specs.push({node:mesh.name,min:lo.slice(),max:hi.slice()});
   });
   return specs.slice(0,12);
  };
  const boundedRepairs=makeRepairs();
  const wallOnly=boundedRepairs.filter(r=>r.node==='cabins_8');
  for(const repairs of [[],wallOnly,boundedRepairs]){
   if(!repairs.length&&opts.some(o=>o.name===name))continue;
   for(const motion of [1,-1]){
    const trial=root.clone(true);
    for(const spec of repairs)applyNativeAperture(trial,spec);
    const doors=mountNativeDoors(trial,{axis,side,motion,names,kind:'house',elevated});if(!doors.length)continue;
    poseNativeDoors(doors,true);
    const result=scan(trial);
    console.log('Cabin entrance probe:',name,axis,side,motion,'cut',repairs.map(r=>r.node),'width',result.width,'blockers',result.blockers);
    if(result.width>=.58)opts.push({name,names,axis,side,motion,width:result.width,repairs,elevated,priority:candidate.priority});
   }
   if(opts.some(o=>o.name===name))break;
  }
 }
 opts.sort((a,b)=>b.priority-a.priority||a.repairs.length-b.repairs.length||b.width-a.width);
 const best=opts[0];if(!best)return null;
 const leaves=nativeDoorLeaves(root,best);
 const bounds=leaves.map(({box})=>[box.min.toArray(),box.getSize(new THREE.Vector3()).toArray()]);
 if(!bounds.length)return null;
 return {...best,bounds};
}

// Precompute only at asset build. Four independent states preserve the
// actual stair treads, landing, railings and both moving original leaves.
// At runtime only ONE tile set is active and transmitted to clients.
// The site-cabins original has separate steel tread noses (cabins_9).
// The visible step spacing is 25 cm; the triangulated nose can be only
// 4 cm deep. Surface voxelization alone leaves unsupported gaps. Measure
// the actual nose elevations, full width and pitch and make a continuous
// contact tread between consecutive noses. The original stair and rails
// stay rendered and retain their triangle-derived obstruction volumes.
export function constructionCabinWalkProfile(root,upper){
 const triangles=horizontalTriangles(root,/^cabins_9$/i),round=v=>Math.round(v*100000)/100000;
 const floor=upper.bounds[0][0][1],levels=new Map();
 for(const t of triangles){
  const k=Math.round(t.y*1000),old=levels.get(k)||{y:t.y,points:[]};
  old.points.push(...t.points);old.y=Math.max(old.y,t.y);levels.set(k,old);
 }
 const boxes=[...levels.values()].map(l=>({y:l.y,x0:Math.min(...l.points.map(p=>p[0])),x1:Math.max(...l.points.map(p=>p[0])),z0:Math.min(...l.points.map(p=>p[1])),z1:Math.max(...l.points.map(p=>p[1]))}));
 const noses=[];
 for(const p of boxes.sort((a,b)=>a.y-b.y)){
  if(p.y<.09||p.y>floor-.08||p.x1-p.x0<.008||p.x1-p.x0>.10||p.z1-p.z0<.65||p.z1-p.z0>1.3)continue;
  const previous=noses.find(n=>Math.abs(n.x0-p.x0)<.045&&Math.abs(n.y-p.y)<.055&&Math.abs(n.z0-p.z0)<.08);
  if(previous){previous.y=Math.max(previous.y,p.y);previous.x0=Math.min(previous.x0,p.x0);previous.x1=Math.max(previous.x1,p.x1);previous.z0=Math.min(previous.z0,p.z0);previous.z1=Math.max(previous.z1,p.z1);}
  else noses.push({...p});
 }
 noses.sort((a,b)=>a.y-b.y);
 const deck=boxes.filter(p=>Math.abs(p.y-floor)<.018&&p.x1-p.x0>.7&&p.z1-p.z0>.6).sort((a,b)=>(b.x1-b.x0)*(b.z1-b.z0)-(a.x1-a.x0)*(a.z1-a.z0))[0];
 if(noses.length<10||noses.length>20||!deck)throw Error('Missing original cabin stair noses or landing: '+JSON.stringify({noses,deck,boxes:boxes.filter(b=>b.y>0&&b.y<floor+.05)}));
 const pieces=[];
 for(let i=0;i<noses.length;i++){
  const p=noses[i],next=noses[i+1]||deck,prior=noses[i-1];
  const pitch=next.x0-p.x0,rise=p.y-(prior?.y||0);
  if(pitch<.14||pitch>.36||rise<.12||rise>.27||Math.abs(next.y-p.y)>.30||
     prior&&(Math.abs(prior.z0-p.z0)>.09||Math.abs(prior.z1-p.z1)>.09))
   throw Error('Invalid original cabin stair spacing: '+JSON.stringify({p,next,rise,pitch}));
  // Close the measured horizontal gap, not the vertical rise. Exact
  // top of each tread, no ramp, no extra visual geometry.
  pieces.push({bounds:[[p.x0,p.y-.03,p.z0].map(round),[pitch,.03,p.z1-p.z0].map(round)],cabinTread:true,cabinWalk:true});
 }
 pieces.push({bounds:[[deck.x0,deck.y-.03,deck.z0].map(round),[deck.x1-deck.x0,.03,deck.z1-deck.z0].map(round)],cabinTread:true,cabinWalk:true});
 const lo=[0,1,2].map(i=>Math.min(...pieces.map(p=>p.bounds[0][i]))),hi=[0,1,2].map(i=>Math.max(...pieces.map(p=>p.bounds[0][i]+p.bounds[1][i])));
 const group={bounds:[lo,hi.map((v,i)=>round(v-lo[i]))],pieces};
 console.log('Original cabin measured continuous stair treads:',JSON.stringify(pieces.map(p=>p.bounds)));
 return group;
}

export function constructionCabinProfile(root){
 const lower=constructionCabinEntrance(root,false),upper=constructionCabinEntrance(root,true);
 if(!lower||!upper)return null;
 const walk=constructionCabinWalkProfile(root,upper),states=[];
 for(let mask=0;mask<4;mask++){
  const trial=root.clone(true),owned=[];
  try{
   for(const door of [lower,upper])for(const spec of door.repairs)owned.push(...applyNativeAperture(trial,spec));
   for(const [i,door] of [lower,upper].entries()){
    const leaves=mountNativeDoors(trial,{...door,kind:'house'});if(!leaves.length)return null;
    poseNativeDoors(leaves,!!(mask&(1<<i)));
   }
   trial.updateMatrixWorld(true);
   const [b,d]=upper.bounds[0],ai=upper.axis==='x'?0:2;
   const exterior=b[ai]+(upper.side>0?d[ai]:0);
   const groups=constructionFrameColliders(trial,[.05,.05,.05],{axis:ai,side:upper.side,exterior,landing:b[1],walk:walk.pieces,diagnostics:false});
   groups.push(walk);states.push(groups);
  }finally{for(const g of owned)g.dispose();}
 }
 return {...lower,upper,stairWalk:walk,closed:states[0],opened:states[1],upperOpened:states[2],bothOpened:states[3]};
}

export function constructionFrameColliders(root,step=[.225,.125,.225],cabin=null){
 root.updateWorldMatrix(true,true);
 const box=new THREE.Box3().setFromObject(root),size=box.getSize(new THREE.Vector3());
 if(box.isEmpty()||![size.x,size.y,size.z].every(v=>Number.isFinite(v)&&v>.1&&v<=35))throw Error('Invalid concrete frame dimensions');
 const origin=box.min.toArray(),dims=size.toArray().map((v,i)=>Math.ceil(v/step[i]));
 const [nx,ny,nz]=dims,tile=cabin?32:16,n=nx*ny*nz;
 if(n>4000000)throw Error('Concrete frame collision budget exceeded');
 const cells=new Uint8Array(n),idx=(x,y,z)=>x+nx*(z+nz*y);
 const treadCells=cabin?new Uint8Array(n):null;
 const stairCells=cabin?.walk?new Uint8Array(n):null;
 const triangle=new THREE.Triangle(),triBox=new THREE.Box3(),cellBox=new THREE.Box3(),points=[triangle.a,triangle.b,triangle.c];
 const coord=(axis,i)=>origin[axis]+i*step[axis];
 const limit=(v,axis)=>Math.max(0,Math.min(dims[axis]-1,Math.floor((v-origin[axis])/step[axis])));
 const matrix=new THREE.Matrix4(),instanceMatrix=new THREE.Matrix4(),vertex=new THREE.Vector3(),normal=new THREE.Vector3();
 let triangles=0;const walkSurfaceLevels=new Map();
 root.traverseVisible(mesh=>{
  const pos=mesh.geometry?.attributes?.position;
  if(!mesh.isMesh||!pos)return;
  const index=mesh.geometry.index,count=index?.count??pos.count;
  for(let instance=0;instance<(mesh.isInstancedMesh?mesh.count:1);instance++){
   matrix.copy(mesh.matrixWorld);
   if(mesh.isInstancedMesh){mesh.getMatrixAt(instance,instanceMatrix);matrix.multiply(instanceMatrix);}
   const verts=new Float32Array(pos.count*3);
   for(let i=0;i<pos.count;i++)vertex.fromBufferAttribute(pos,i).applyMatrix4(matrix).toArray(verts,i*3);
   for(let i=0;i+2<count;i+=3){
    for(let k=0;k<3;k++)points[k].fromArray(verts,(index?index.getX(i+k):i+k)*3);
    triBox.setFromPoints(points);triangles++;
    // A real horizontal or moderately inclined surface can be divided
    // into many small triangles, and a stair flight can turn a corner.
    // Classify the actual triangle normal, not its individual bounding
    // rectangle or its position relative to the upper door facade.
    // The thin contact surface remains distinct from vertical risers.
    const tread=!!cabin&&triBox.max.y>.035&&triBox.min.y<cabin.landing+.22&&Math.abs(triangle.getNormal(normal).y)>=.70;
    if(tread){
     const level=Math.round((triBox.min.y+triBox.max.y)*10)/20;
     const key=mesh.name+'@'+level;const old=walkSurfaceLevels.get(key);
     if(old)old.union(triBox);else walkSurfaceLevels.set(key,triBox.clone());
    }
    const stairSource=!!stairCells&&/^cabins_(4|9)$/i.test(mesh.name);
    const lo=triBox.min.toArray().map((v,j)=>limit(v-.00001,j)),hi=triBox.max.toArray().map((v,j)=>limit(v+.00001,j));
    for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)for(let x=lo[0];x<=hi[0];x++){
     const k=idx(x,y,z);if(!stairCells&&cells[k]&&(!tread||treadCells[k]))continue;
     cellBox.min.set(coord(0,x),coord(1,y),coord(2,z));cellBox.max.set(coord(0,x+1),coord(1,y+1),coord(2,z+1));
     if(cellBox.intersectsTriangle(triangle)){cells[k]=1;if(tread)treadCells[k]=1;if(stairCells)stairCells[k]|=stairSource?1:2;}
    }
   }
  }
 });
 if(!triangles)throw Error('No original frame triangles');
 if(cabin){
  let marked=0;
  for(let y=0;y<ny;y++)for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
   const k=idx(x,y,z);
   // No collision is discarded. A triangle-supported contact cell is
   // separated from its neighbours so the top of an actual tread can
   // be selected by the foot-support solver, even beside a riser.
   if(treadCells[k]){cells[k]=2;marked++;}
   if(stairCells?.[k]===1){
    const px=coord(0,x+.5),pz=coord(2,z+.5),bottom=coord(1,y),top=coord(1,y+1);
    // Replace only stair-source voxels within the measured walking
    // tread volume. Preserve rails, headroom, walls and door leaves.
    // The true contact plates are added separately for all door states.
    const onWalk=cabin.walk.some(({bounds:[b,s]})=>px>b[0]-.025&&px<b[0]+s[0]+.025&&pz>b[2]+.16&&pz<b[2]+s[2]-.16&&bottom<b[1]+s[1]+.20&&top>b[1]+s[1]-.40);
    if(onWalk)cells[k]=0;
   }
  }
  console.log('Original cabin fine collision:',dims,'walk-surface cells:',marked);
  if(!marked)throw Error('No physical walking surfaces on original cabin mesh');
  if(cabin.diagnostics){
   const round=v=>Math.round(v*1000)/1000;
   console.log('Original cabin walk surfaces:',JSON.stringify([...walkSurfaceLevels].map(([key,b])=>[key,b.min.toArray().map(round),b.max.toArray().map(round)]).slice(0,180)));
  }
 }
 const round=v=>Math.round(v*100000)/100000,groups=[];
 for(let tz=0;tz<nz;tz+=tile)for(let tx=0;tx<nx;tx+=tile){
  const maxX=Math.min(nx,tx+tile),maxZ=Math.min(nz,tz+tile),pieces=[];
  for(let y=0;y<ny;y++)for(let z=tz;z<maxZ;z++)for(let x=tx;x<maxX;x++){
   const type=cells[idx(x,y,z)];if(!type)continue;
   let xe=x+1,ze=z+1,ye=y+1;
   while(xe<maxX&&cells[idx(xe,y,z)]===type)xe++;
   while(ze<maxZ){let full=true;for(let xx=x;xx<xe;xx++)if(cells[idx(xx,y,ze)]!==type){full=false;break;}if(!full)break;ze++;}
   while(ye<ny&&(type!==2||ye-y<3)){let full=true;for(let zz=z;zz<ze&&full;zz++)for(let xx=x;xx<xe;xx++)if(cells[idx(xx,ye,zz)]!==type){full=false;break;}if(!full)break;ye++;}
   for(let yy=y;yy<ye;yy++)for(let zz=z;zz<ze;zz++)for(let xx=x;xx<xe;xx++)cells[idx(xx,yy,zz)]=0;
   pieces.push({bounds:[[coord(0,x),coord(1,y),coord(2,z)].map(round),[(xe-x)*step[0],(ye-y)*step[1],(ze-z)*step[2]].map(round)],...(type===2?{cabinTread:true}:{})});
  }
  if(!pieces.length)continue;
  const min=[0,1,2].map(i=>Math.min(...pieces.map(p=>p.bounds[0][i]))),max=[0,1,2].map(i=>Math.max(...pieces.map(p=>p.bounds[0][i]+p.bounds[1][i])));
  groups.push({bounds:[min,max.map((v,i)=>round(v-min[i]))],pieces});
 }
 const total=groups.reduce((n,g)=>n+g.pieces.length,0);
 if(!total||total>12000||groups.length>144)throw Error('Invalid grouped frame collision budget: '+total);
 return groups;
}

// Articulate the authored named excavator parts around their actual GLB
// pivots. The wrappers use metric vehicle coordinates, independent of the
// source exporter scale. No replacement arm or bucket mesh is generated.
export function excavatorRig(root){
 root.updateWorldMatrix(true,true);
 const nodes=['boom','stick','bucket'].map(name=>{
  let found=null;root.traverse(o=>{if(o.name.toLowerCase()===name)found=o;});
  if(!found)throw Error('Missing original excavator joint '+name);
  return found;
 });
 const pivots=nodes.map(o=>root.worldToLocal(o.getWorldPosition(new THREE.Vector3())).toArray());
 const vertices=[],v=new THREE.Vector3();
 nodes[2].traverse(o=>{const a=o.geometry?.attributes.position;if(!a)return;
  for(let i=0;i<a.count;i++){v.fromBufferAttribute(a,i);o.localToWorld(v);root.worldToLocal(v);vertices.push(v.toArray());}
 });
 if(!vertices.length)throw Error('Missing original bucket geometry');
 const low=Math.min(...vertices.map(p=>p[1]));
 const tips=vertices.filter(p=>p[1]<low+.12).sort((a,b)=>a[2]-b[2]);
 const tip=tips[0].slice();tip[0]=(Math.min(...tips.map(p=>p[0]))+Math.max(...tips.map(p=>p[0])))/2;
 const joints=[];let parent=root;
 for(let i=0;i<3;i++){
  const joint=new THREE.Group();joint.name='Excavator joint '+i;
  root.add(joint);joint.position.fromArray(pivots[i]);joint.updateWorldMatrix(true,true);
  parent.attach(joint);joint.attach(nodes[i]);joints.push(joint);parent=joint;
 }
 const tooth=new THREE.Object3D();root.add(tooth);tooth.position.fromArray(tip);tooth.updateWorldMatrix(true,false);joints[2].attach(tooth);
 return {joints,tooth,profile:{pivots,tip}};
}
export function poseExcavator(rig,angles){
 for(let i=0;i<3;i++)rig.joints[i].rotation.x=angles[i]||0;
 rig.joints[0].updateWorldMatrix(true,true);
}

// The pinned Tevy LOD1 has two unanimated atlas meshes. Each contains
// 52 shoes on a 3.66 m straight run and 0.40 m pitch-radius sprockets.
// Keep the original triangles, normals and UVs. One rigid bone per shoe
// lets the GPU carry them around the loop in the existing two draw calls.
const SHOE_COUNT=52,HALF_RUN=1.83,PITCH_RADIUS=.40;
const TRACK_LOOP=4*HALF_RUN+2*Math.PI*PITCH_RADIUS,SHOE_STEP=TRACK_LOOP/SHOE_COUNT;
function poseTrack(track){
 for(let i=0;i<SHOE_COUNT;i++){
  const joint=track.bones[i],s=(i*SHOE_STEP+track.phase)%TRACK_LOOP;
  const lower=s>=TRACK_LOOP/2,run=lower?s-TRACK_LOOP/2:s,side=lower?-1:1;
  const arc=Math.max(0,run-2*HALF_RUN)/PITCH_RADIUS;
  const z=Math.min(HALF_RUN,run-HALF_RUN)+Math.sin(arc)*PITCH_RADIUS;
  joint.position.set(0,side*Math.cos(arc)*PITCH_RADIUS/track.unit,side*z/track.unit);
  joint.rotation.x=(lower?Math.PI:0)+arc;
 }
}
function shoeIndex(x,y,z){
 const a=HALF_RUN,r=PITCH_RADIUS;
 const s=z<-a?4*a+Math.PI*r+r*Math.atan2(-z-a,-y):
         z>a?2*a+r*Math.atan2(z-a,y):y>=0?z+a:3*a+Math.PI*r-z;
 return Math.round(s/SHOE_STEP)%SHOE_COUNT;
}
function bindCrawlerMesh(source,bones,slotForPart){
 const unit=source.scale.z,g=source.geometry,p=g.attributes.position,index=g.index;
 // Weld duplicate face corners by their exact signed 16-bit positions.
 // Use the centre of each disconnected part so edges rounding a tight
 // bend always remain on their own shoe. The three fields fit in 48 bits.
 const parents=new Uint32Array(p.count),corners=new Map();
 const find=i=>{while(parents[i]!==i)i=parents[i];return i;};
 for(let i=0;i<p.count;i++){
  const key=Math.round(p.getX(i)*32767)*4294967296+Math.round(p.getY(i)*32767)*65536+Math.round(p.getZ(i)*32767);
  parents[i]=corners.get(key)??i;corners.set(key,parents[i]);
 }
 for(let i=0;i<index.count;i+=3){
  const first=find(index.getX(i));
  parents[find(index.getX(i+1))]=first;
  parents[find(index.getX(i+2))]=first;
 }
 const parts=new Map(),ids=new Uint8Array(4*p.count),weights=new Uint8Array(4*p.count);
 for(let i=0;i<p.count;i++){
  const id=find(i);
  if(!parts.has(id))parts.set(id,{x:0,y:0,z:0,count:0});
  const part=parts.get(id);part.x+=p.getX(i);part.y+=p.getY(i);part.z+=p.getZ(i);part.count++;
 }
 for(const part of parts.values()){
  const scale=unit/part.count;
  part.slot=slotForPart(part.x*scale,part.y*scale,part.z*scale);
 }
 for(let i=0;i<p.count;i++){ids[4*i]=parts.get(find(i)).slot;weights[4*i]=255;}
 const geometry=g.clone();
 geometry.setAttribute('skinIndex',new THREE.Uint8BufferAttribute(ids,4));
 geometry.setAttribute('skinWeight',new THREE.Uint8BufferAttribute(weights,4,true));
 const mesh=new THREE.SkinnedMesh(geometry,source.material);
 mesh.name=source.name;mesh.position.copy(source.position);mesh.quaternion.copy(source.quaternion);mesh.scale.copy(source.scale);
 mesh.receiveShadow=source.receiveShadow;mesh.castShadow=source.castShadow;mesh.userData.vehicleOwnedGeometry=true;
 mesh.boundingBox=geometry.boundingBox.clone().expandByScalar(.012);
 mesh.boundingSphere=mesh.boundingBox.getBoundingSphere(new THREE.Sphere());
 source.parent.add(mesh);source.removeFromParent();
 mesh.add(...bones);
 mesh.updateWorldMatrix(true,true);
 mesh.bind(new THREE.Skeleton(bones));
 return mesh;
}
function crawlerSource(m){
 return m?.geometry?.index&&m.geometry.boundingBox&&m.geometry.attributes.position.normalized;
}
export function excavatorTracks(root){
 const meshes=['track_L_mesh','track_R_mesh'].map(name=>root.getObjectByName(name));
 if(!meshes.every(crawlerSource))return [];
 const tracks=meshes.map(source=>{
  const bones=Array.from({length:SHOE_COUNT},()=>new THREE.Bone());
  const track={bones,unit:source.scale.z,phase:0,wheels:[],
               scale:source.getWorldScale(new THREE.Vector3()).z/source.scale.z,
               x:root.worldToLocal(source.getWorldPosition(new THREE.Vector3())).x};
  poseTrack(track);
  track.mesh=bindCrawlerMesh(source,bones,shoeIndex);
  return track;
 });
 // The same LOD merges sprockets, idlers and their bolts into "body".
 // The stationary frame, tensioners and axle supports stay on bone zero.
 const body=root.getObjectByName('body');
 if(crawlerSource(body)){
  const bones=[new THREE.Bone()];
  for(const track of tracks)for(const z of [-HALF_RUN,HALF_RUN]){
   const wheel=new THREE.Bone();
   wheel.position.set(0,.46,z).sub(body.position).divide(body.scale);
   track.wheels.push(wheel);bones.push(wheel);
  }
  bindCrawlerMesh(body,bones,(x,y,z)=>{
   z+=body.position.z;
   if(Math.abs(x)<1.05||z>=-1.43&&z<1.75)return 0;
   return (x>0?1:3)+(z>0?1:0);
  });
 }
 return tracks;
}
export function advanceExcavatorTracks(tracks,distance,turn){
 for(const track of tracks){
  // A pivot turn advances the outside run and reverses the inside run.
  const travel=(distance+turn*track.x)/track.scale;
  if(Math.abs(travel)<1e-8)continue;
  track.phase=(track.phase+travel%TRACK_LOOP+TRACK_LOOP)%TRACK_LOOP;
  for(const wheel of track.wheels)wheel.rotation.x=(wheel.rotation.x+travel/PITCH_RADIUS)%(2*Math.PI);
  poseTrack(track);
 }
}

