// Measurements and a bounded entrance repair for the pinned original hospital.
// Every collision cell below intersects an original triangle. The enclosed
// volume is measured separately from the canopy, paving and helipad envelope.
import * as THREE from 'three';
import {applyNativeAperture,visibleModelBounds,constructionFrameColliders} from './model_fit.js';

const round=n=>Math.round(n*100000)/100000;
const vec=v=>v.toArray().map(round);
const packed=b=>[vec(b.min),vec(b.getSize(new THREE.Vector3()))];
function unique(values,tolerance=.005){
 const result=[];
 for(const v of values.sort((a,b)=>a-b))if(!result.length||v-result.at(-1)>tolerance)result.push(v);
 return result;
}
function vertices(mesh){
 const p=mesh.geometry?.attributes.position,out=[],v=new THREE.Vector3();
 if(!p)throw Error('Missing original hospital geometry: '+mesh.name);
 for(let i=0;i<p.count;i++)out.push(v.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld).toArray());
 return out;
}
function requireMesh(root,name){
 const mesh=root.getObjectByName(name);
 if(!mesh?.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh)throw Error('Unexpected original hospital node: '+name);
 return mesh;
}

// Profile apertures are in the fitted model's parent frame. Keep that contract
// even if the runtime has already attached the model to the station group.
export function prepareHospitalShell(root,profile){
 if(!profile?.apertures?.length)return [];
 if(root.userData.hospitalShellPrepared)return [];
 root.updateWorldMatrix(true,true);
 const parent=root.parent?.matrixWorld,geometries=[];
 for(const aperture of profile.apertures){
  if(aperture.node!=='entrances_7')throw Error('Unapproved hospital entrance repair');
  let spec=aperture;
  if(parent){
   const box=new THREE.Box3(new THREE.Vector3(...aperture.min),new THREE.Vector3(...aperture.max)).applyMatrix4(parent);
   spec={node:aperture.node,min:box.min.toArray(),max:box.max.toArray()};
  }
  const cut=applyNativeAperture(root,spec);
  if(!cut.length)throw Error('Original hospital entrance aperture was not cut');
  geometries.push(...cut);
 }
 root.userData.hospitalShellPrepared=true;
 return geometries;
}

// Build-only, sparse-surface voxelization. The exterior shell is wider than
// construction-frame assets; it receives its own bounded grid, with exactly
// the same Three.js triangle/cell intersection rule and grouped piece format.
function shellColliders(root){
 const envelope=visibleModelBounds(root),step=[.20,.12,.20],origin=envelope.min.toArray();
 const size=envelope.getSize(new THREE.Vector3()).toArray(),dims=size.map((v,i)=>Math.ceil(v/step[i]));
 if(size.some(v=>!Number.isFinite(v)||v<=0||v>60))throw Error('Invalid original hospital envelope');
 const [nx,ny,nz]=dims,n=nx*ny*nz;
 if(n>16000000)throw Error('Hospital shell collision grid budget exceeded');
 const cells=new Uint8Array(n),idx=(x,y,z)=>x+nx*(z+nz*y);
 const coord=(axis,i)=>origin[axis]+i*step[axis];
 const limit=(v,axis)=>Math.max(0,Math.min(dims[axis]-1,Math.floor((v-origin[axis])/step[axis])));
 const triangle=new THREE.Triangle(),triBox=new THREE.Box3(),cellBox=new THREE.Box3();
 const points=[triangle.a,triangle.b,triangle.c],vertex=new THREE.Vector3();let triangles=0;
 root.traverseVisible(mesh=>{
  const pos=mesh.geometry?.attributes.position;if(!mesh.isMesh||!pos)return;
  if(mesh.isSkinnedMesh||mesh.isInstancedMesh)throw Error('Unsupported original hospital shell mesh');
  const index=mesh.geometry.index,count=index?.count??pos.count,world=new Float32Array(pos.count*3);
  for(let i=0;i<pos.count;i++)vertex.fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld).toArray(world,i*3);
  for(let i=0;i+2<count;i+=3){
   for(let k=0;k<3;k++)points[k].fromArray(world,(index?index.getX(i+k):i+k)*3);
   triBox.setFromPoints(points);triangles++;
   const lo=triBox.min.toArray().map((v,j)=>limit(v-.00001,j)),hi=triBox.max.toArray().map((v,j)=>limit(v+.00001,j));
   for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++)for(let x=lo[0];x<=hi[0];x++){
    const k=idx(x,y,z);if(cells[k])continue;
    cellBox.min.set(coord(0,x),coord(1,y),coord(2,z));cellBox.max.set(coord(0,x+1),coord(1,y+1),coord(2,z+1));
    if(cellBox.intersectsTriangle(triangle))cells[k]=1;
   }
  }
 });
 if(!triangles||triangles>180000)throw Error('Invalid hospital shell triangle budget');
 const tile=24,groups=[];
 for(let tz=0;tz<nz;tz+=tile)for(let tx=0;tx<nx;tx+=tile){
  const maxX=Math.min(nx,tx+tile),maxZ=Math.min(nz,tz+tile),pieces=[];
  for(let y=0;y<ny;y++)for(let z=tz;z<maxZ;z++)for(let x=tx;x<maxX;x++){
   if(!cells[idx(x,y,z)])continue;
   let xe=x+1,ze=z+1,ye=y+1;
   while(xe<maxX&&cells[idx(xe,y,z)])xe++;
   while(ze<maxZ){let full=true;for(let xx=x;xx<xe;xx++)if(!cells[idx(xx,y,ze)]){full=false;break;}if(!full)break;ze++;}
   while(ye<ny){let full=true;for(let zz=z;zz<ze&&full;zz++)for(let xx=x;xx<xe;xx++)if(!cells[idx(xx,ye,zz)]){full=false;break;}if(!full)break;ye++;}
   for(let yy=y;yy<ye;yy++)for(let zz=z;zz<ze;zz++)for(let xx=x;xx<xe;xx++)cells[idx(xx,yy,zz)]=0;
   pieces.push({bounds:[[coord(0,x),coord(1,y),coord(2,z)].map(round),[(xe-x)*step[0],(ye-y)*step[1],(ze-z)*step[2]].map(round)]});
  }
  if(!pieces.length)continue;
  const lo=[0,1,2].map(i=>Math.min(...pieces.map(p=>p.bounds[0][i]))),hi=[0,1,2].map(i=>Math.max(...pieces.map(p=>p.bounds[0][i]+p.bounds[1][i])));
  groups.push({bounds:[lo,hi.map((v,i)=>round(v-lo[i]))],pieces});
 }
 const pieces=groups.reduce((n,g)=>n+g.pieces.length,0);
 if(!pieces||pieces>12000||groups.length>144)throw Error('Hospital shell grouped collision budget exceeded: '+groups.length+'/'+pieces);
 return groups;
}

export function measureHospitalShell(root){
 if(root.parent)throw Error('Measure the hospital before attaching its station parent');
 root.updateWorldMatrix(true,true);
 const glass=requireMesh(root,'entrances_7'),canopy=requireMesh(root,'entrances_8'),roof=requireMesh(root,'building_4');
 const canopyBox=visibleModelBounds(canopy),roofBox=visibleModelBounds(roof),envelope=visibleModelBounds(root);
 const paneVertices=vertices(glass).filter(p=>p[0]>=canopyBox.min.x&&p[0]<=canopyBox.max.x);
 const xs=unique(paneVertices.map(p=>p[0])),ys=unique(paneVertices.map(p=>p[1])),zs=unique(paneVertices.map(p=>p[2]));
 // The authored public entrance contains four equal bays below a transom.
 // Open only the two central bays. Retain the side panes and upper glazing.
 if(xs.length!==5||ys.length!==3||zs.length!==1)throw Error('Original hospital public entrance seams changed');
 const door={min:[xs[1],ys[0],zs[0]-.035],max:[xs[3],ys[1],zs[0]+.035]};
 const width=door.max[0]-door.min[0],height=door.max[1]-door.min[1];
 if(width<2.1||width>3.5||height<2.1||height>3.1)throw Error('Original hospital public entrance is not human scale');
 const apertures=[{node:'entrances_7',min:[door.min[0]+.002,door.min[1]-.02,door.min[2]],max:[door.max[0]-.002,door.max[1]-.002,door.max[2]]}];
 const entrance={center:[round((door.min[0]+door.max[0])/2),round(door.min[1]),round(zs[0])],min:door.min.map(round),max:door.max.map(round)};

 const facade=[];for(const name of ['building_1','building_2','building_7','building_8','building_9'])facade.push(requireMesh(root,name));
 const materials=new Map();for(const mesh of facade)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])if(m&&!materials.has(m)){materials.set(m,m.side);m.side=THREE.DoubleSide;}
 const ray=new THREE.Raycaster(),center=roofBox.getCenter(new THREE.Vector3()),extent=roofBox.getSize(new THREE.Vector3());
 const floor=envelope.min.y,roofY=roofBox.min.y,inner=new THREE.Box3();
 try{
  for(const axis of [0,2])for(const sign of [-1,1]){
   const hits=[],across=2-axis;
   for(const u of [-.22,0,.22])for(const t of [.06,.26,.46,.66,.86]){
    const start=center.clone();start.y=floor+(roofY-floor)*t;start.setComponent(across,center.getComponent(across)+u*extent.getComponent(across));
    const direction=new THREE.Vector3();direction.setComponent(axis,sign);ray.set(start,direction);ray.far=60;
    const hit=ray.intersectObjects(facade,false)[0];if(hit)hits.push(hit.point.getComponent(axis));
   }
   if(hits.length!==15)throw Error('Original hospital facade measurement incomplete');
   (sign<0?inner.min:inner.max).setComponent(axis,(sign<0?Math.max(...hits):Math.min(...hits)));
  }
 }finally{for(const [m,side] of materials)m.side=side;}
 // The inserted ground slab occupies the 12cm gap beneath the lifted source
 // shell; occupied room air starts at the measured floor, never underground.
 inner.min.y=Math.max(0,floor-.12);inner.max.y=roofY;
 if(inner.isEmpty()||inner.max.x-inner.min.x<25||inner.max.z-inner.min.z<15)throw Error('Invalid enclosed hospital volume');
 const profile={format:'second-live-hospital-shell-v1',envelope:packed(envelope),interiorBounds:packed(inner),floor:round(floor),roof:round(roofY),entrance,apertures};
 prepareHospitalShell(root,profile);
 profile.colliders=shellColliders(root);
 return profile;
}

// Recessed windows bound the room volume, but the solid facade at each floor
// can sit farther out. Measure that actual horizontal contour separately;
// growing the entire floor envelope would also cover the public threshold.
export function measureHospitalFloorSeals(root,profile,levels){
 if(root.parent||!profile?.interiorBounds||!levels?.length)throw Error('Missing original hospital floor survey');
 root.updateWorldMatrix(true,true);
 const meshes=['building_1','building_2','building_7','building_8','building_9','entrances_2','entrances_7'].map(name=>requireMesh(root,name));
 const [inside,size]=profile.interiorBounds,far=inside.map((v,i)=>round(v+size[i]));
 const triangles=[];
 for(const mesh of meshes){
  const p=mesh.geometry.attributes.position,index=mesh.geometry.index;
  for(let i=0;i<(index?.count??p.count);i+=3)triangles.push([0,1,2].map(j=>new THREE.Vector3().fromBufferAttribute(p,index?index.getX(i+j):i+j).applyMatrix4(mesh.matrixWorld)));
 }
 return levels.map(height=>{
  // The ground glass begins less than two micrometres above its rounded
  // profile height. Sample just above that plane, without crossing a sill.
  const y=height+.00002,segments=[];
  for(const triangle of triangles){
   const points=[];
   for(let j=0;j<3;j++){
    const a=triangle[j],b=triangle[(j+1)%3];
    if((a.y>y)===(b.y>y))continue;
    points.push(a.clone().lerp(b,(y-a.y)/(b.y-a.y)));
   }
   if(points.length===2)segments.push(points);
  }
  // The earlier bounded glass cut removes these triangles for the real
  // doors. Its measured original plane still defines the floor threshold.
  const entry=profile.entrance;
  if(y>=entry.min[1]&&y<=entry.max[1])segments.push([
   new THREE.Vector3(entry.min[0],y,entry.center[2]),new THREE.Vector3(entry.max[0],y,entry.center[2])
  ]);
  function edge(axis,sign,span){
   const at=sign<0?inside[axis]:far[axis],across=2-axis,candidates=[];
   for(const [a,b] of segments){
    const depth=round((a.getComponent(axis)+b.getComponent(axis))/2),distance=sign*(depth-at);
    if(Math.abs(a.getComponent(axis)-b.getComponent(axis))>.00001||distance<-.00001||distance>.35)continue;
    const start=round(Math.max(span[0],Math.min(a.getComponent(across),b.getComponent(across))));
    const end=round(Math.min(span[1],Math.max(a.getComponent(across),b.getComponent(across))));
    if(end-start>.00001)candidates.push({start,end,depth});
   }
   const breaks=unique([span[0],span[1],...candidates.flatMap(r=>[r.start,r.end])],.000001),parts=[];
   for(let i=1;i<breaks.length;i++){
    const start=breaks[i-1],end=breaks[i],mid=(start+end)/2;
    const hit=candidates.filter(r=>r.start<=mid&&r.end>=mid).sort((a,b)=>sign*(a.depth-b.depth))[0];
    parts.push({start,end,depth:hit?.depth});
   }
   for(let i=0;i<parts.length;i++)if(parts[i].depth===undefined){
    // The pinned GLB has a 0.4 mm join between one door trim and the
    // facade. Join only such sub-millimetre seams at the inward measured
    // face. A missing wall or a wider opening is never padded over.
    const neighbours=[parts[i-1]?.depth,parts[i+1]?.depth].filter(Number.isFinite);
    if(parts[i].end-parts[i].start>.001||!neighbours.length)throw Error('Original hospital floor facade is not closed');
    parts[i].depth=neighbours.sort((a,b)=>sign*(a-b))[0];
   }
   const merged=[];
   for(const part of parts){const previous=merged.at(-1);if(previous?.depth===part.depth)previous.end=part.end;else merged.push({...part});}
   return merged;
  }
  const west=edge(0,-1,[inside[2],far[2]]),east=edge(0,1,[inside[2],far[2]]);
  if(west.length!==1||east.length!==1)throw Error('Original hospital side facade contour changed');
  const left=west[0].depth,right=east[0].depth,rectangles=[];
  function add(side,rect){if(rect[1]-rect[0]>.00001&&rect[3]-rect[2]>.00001)rectangles.push({side,rect:rect.map(round)});}
  add('west',[left,inside[0],inside[2],far[2]]);
  add('east',[far[0],right,inside[2],far[2]]);
  // Front/back include the measured corners, disjoint from the side strips.
  for(const part of edge(2,-1,[left,right]))add('back',[part.start,part.end,part.depth,inside[2]]);
  for(const part of edge(2,1,[left,right]))add('front',[part.start,part.end,far[2],part.depth]);
  if(!rectangles.length)throw Error('Original hospital facade floor seals are missing');
  return {height:round(height),rectangles};
 });
}

// The provider's staircase is a standalone preview: a flat ground plane
// spans its whole footprint, including underneath both flights. Repeating
// it upstairs caps the preceding flight and duplicates its upper landing.
// Remove only the horizontal preview triangles. The hospital ground fill
// supplies the first floor; every original landing, step, rail and wall stays.
export function prepareHospitalStairs(root,{continuation=true}={}){
 const variant=continuation?'continued':'terminal';
 if(root.userData.hospitalStairsPrepared===variant)return [];
 if(root.userData.hospitalStairsPrepared)throw Error('Prepare each hospital stair variant from its original geometry');
 root.updateWorldMatrix(true,true);
 const mesh=requireMesh(root,'stair_shell_1'),pos=mesh.geometry.attributes.position,index=mesh.geometry.index;
 const triangle=new THREE.Triangle(),points=[triangle.a,triangle.b,triangle.c],normal=new THREE.Vector3(),planes=new Map();
 for(let i=0;i<(index?.count??pos.count);i+=3){
  for(let k=0;k<3;k++)points[k].fromBufferAttribute(pos,index?index.getX(i+k):i+k).applyMatrix4(mesh.matrixWorld);
  const lo=Math.min(...points.map(p=>p.y)),hi=Math.max(...points.map(p=>p.y));
  if(hi-lo>.001||Math.abs(triangle.getNormal(normal).y)<.99)continue;
  const key=round(lo);let plane=planes.get(key);
  if(!plane){plane={y:lo,area:0,box:new THREE.Box3()};planes.set(key,plane);}
  plane.area+=triangle.getArea();for(const p of points)plane.box.expandByPoint(p);
 }
 const rows=[...planes.values()].sort((a,b)=>a.y-b.y),floor=rows.find(p=>p.area>20&&p.y<.01);
 const first=rows.find(p=>floor&&p.y>floor.y+.08&&p.y<floor.y+.22&&p.area>.8);
 if(!floor||!first)throw Error('Original staircase lower floor/tread geometry changed');
 const kept=[];let removed=0;
 for(let i=0;i<(index?.count??pos.count);i+=3){
  const ids=[0,1,2].map(k=>index?index.getX(i+k):i+k);
  for(let k=0;k<3;k++)points[k].fromBufferAttribute(pos,ids[k]).applyMatrix4(mesh.matrixWorld);
  if(points.every(p=>Math.abs(p.y-floor.y)<.001)&&triangle.getNormal(normal).y>.999){removed++;continue;}
  kept.push(...ids);
 }
 if(!removed)throw Error('Original staircase preview floor was not removed');
 const geometry=mesh.geometry.clone();geometry.setIndex(kept);geometry.clearGroups();geometry.computeBoundingBox();geometry.computeBoundingSphere();mesh.geometry=geometry;
 const aperture={node:'stair_shell_1',min:[floor.box.min.x,floor.y-.001,floor.box.min.z],max:[floor.box.max.x,floor.y+.001,floor.box.max.z]};
 const result=[{node:'stair_shell_1',removedTriangles:removed}];
 const apertures=[aperture];
 if(continuation){
  // The upper landing's transverse guard closes the next upward flight.
  // Cut its central span only when another original core continues above;
  // the terminal core keeps its complete authored guard. The original
  // posts and longitudinal handrails remain on both sides of the opening.
  const upper=rows.find(p=>p.y>3.5&&p.y<3.8&&p.area>5);
  const railTop=rows.filter(p=>p.y>4.5&&p.area>.02&&Math.abs(p.box.min.z-first.box.max.z)<.03).at(-1);
  if(!upper||!railTop)throw Error('Original staircase upper guard geometry changed');
  const rail={node:'stair_shell_1',min:[first.box.min.x+.08,upper.y+.04,first.box.max.z-.06],max:[first.box.max.x,railTop.y+.01,first.box.max.z+.06]};
  const cut=applyNativeAperture(root,rail);
  if(!cut.length)throw Error('Original staircase continuation guard was not opened');
  result.push(...cut);apertures.push(rail);
 }
 root.userData.hospitalStairsPrepared=variant;
 root.userData.hospitalStairApertures=apertures;
 return result;
}

// Rendered floors live on the authored horizontal triangles, not on the
// upper edge of a collision voxel. A 12cm collision cell must never become
// a 12cm raised floor, or shorten every 3.60m storey to 3.54m.
export function measureHospitalModuleFloor(root){
 root.updateWorldMatrix(true,true);
 const planes=[],triangle=new THREE.Triangle(),points=[triangle.a,triangle.b,triangle.c],normal=new THREE.Vector3();
 root.traverseVisible(mesh=>{
  if(!mesh.isMesh||!/(?:^|_)shell_1$/.test(mesh.name))return;
  const pos=mesh.geometry.attributes.position,index=mesh.geometry.index,rows=new Map();
  for(let i=0;i<(index?.count??pos.count);i+=3){
   for(let j=0;j<3;j++)points[j].fromBufferAttribute(pos,index?index.getX(i+j):i+j).applyMatrix4(mesh.matrixWorld);
   if(Math.max(...points.map(p=>p.y))-Math.min(...points.map(p=>p.y))>.001||triangle.getNormal(normal).y<.999)continue;
   const y=round(points[0].y);let row=rows.get(y);
   if(!row){row={y,area:0,box:new THREE.Box3(),nodes:[mesh.name]};rows.set(y,row);}
   row.area+=triangle.getArea();points.forEach(p=>row.box.expandByPoint(p));
  }
  planes.push(...rows.values());
 });
 const floor=planes.filter(p=>Math.abs(p.y)<.01&&p.area>3).sort((a,b)=>b.area-a.area)[0];
 if(!floor)return null; // The reception is furniture, without a floor plate.
 const size=floor.box.getSize(new THREE.Vector3());
 // The unused tee preview has a T-shaped floor, so it must retain the
 // triangle collider instead of publishing a rectangular support plate.
 if(Math.abs(floor.area-size.x*size.z)>.003*floor.area)return null;
 const result={height:floor.y,bounds:packed(floor.box),nodes:floor.nodes};
 const upper=planes.find(p=>p.nodes[0]==='stair_shell_1'&&p.y>3.5&&p.y<3.8&&p.area>5);
 if(upper)result.rise=round(upper.y-floor.y);
 return result;
}

function subtractRectangles(rectangles,cut){
 const [cx0,cx1,cz0,cz1]=cut,out=[];
 for(const [x0,x1,z0,z1] of rectangles){
  const ax=Math.max(x0,cx0),bx=Math.min(x1,cx1),az=Math.max(z0,cz0),bz=Math.min(z1,cz1);
  if(ax>=bx||az>=bz){out.push([x0,x1,z0,z1]);continue;}
  for(const r of [[x0,ax,z0,z1],[bx,x1,z0,z1],[ax,bx,z0,az],[ax,bx,bz,z1]])if(r[1]-r[0]>.00001&&r[3]-r[2]>.00001)out.push(r);
 }
 return out;
}

// Keep the triangle-derived walls/objects, but give the thin original floor
// an exact contact plate. Otherwise voxel padding adds a phantom step at
// every room entrance. Filtering is performed on a temporary geometry copy;
// the original render mesh, UVs and materials stay untouched.
export function hospitalModuleColliders(root,step,floor,{include=null,exclude=[]}={}){
 root.updateWorldMatrix(true,true);
 const trial=root.clone(true),owned=[],selected=new Set(include||[]),omitted=new Set(exclude);
 const triangle=new THREE.Triangle(),points=[triangle.a,triangle.b,triangle.c],normal=new THREE.Vector3();
 let visible=0;
 trial.updateWorldMatrix(true,true);
 trial.traverse(mesh=>{
  if(!mesh.isMesh)return;
  let allowed=include===null;
  for(let node=mesh;node;node=node.parent){if(selected.has(node.name))allowed=true;if(omitted.has(node.name)){allowed=false;break;}}
  if(!allowed){mesh.visible=false;return;}
  if(floor?.nodes.includes(mesh.name)){
   const geometry=mesh.geometry.clone(),pos=geometry.attributes.position,index=geometry.index,keep=[];
   for(let i=0;i<(index?.count??pos.count);i+=3){
    const ids=[0,1,2].map(j=>index?index.getX(i+j):i+j);
    for(let j=0;j<3;j++)points[j].fromBufferAttribute(pos,ids[j]).applyMatrix4(mesh.matrixWorld);
    const ground=points.every(p=>Math.abs(p.y-floor.height)<.001)&&triangle.getNormal(normal).y>.999;
    if(!ground)keep.push(...ids);
   }
   geometry.setIndex(keep);geometry.clearGroups();mesh.geometry=geometry;owned.push(geometry);
   if(!keep.length){mesh.visible=false;return;}
  }
  if(mesh.visible)visible++;
 });
 let groups=[];
 try{
  if(visible){
   // Keep measured horizontal stair contacts separate from riser columns.
   // Merging two risers into one tall voxel piece can block a body's toes
   // between otherwise-clear route samples. This reuses the established
   // thin-tread contract; walls, rails and headroom remain ordinary solids.
   groups=constructionFrameColliders(trial,step,floor?.rise?{landing:floor.rise}:null);
   // The final voxel must stop at the actual source extent. In particular,
   // a 3.60002m wall must not become 3.72m tall and enter the real roof.
   const envelope=visibleModelBounds(trial),lo=vec(envelope.min),hi=vec(envelope.max);
   groups=groups.map(group=>{
    const pieces=group.pieces.map(({bounds:[b,s],...part})=>{
     const min=b.map((v,i)=>Math.max(v,lo[i])),max=b.map((v,i)=>Math.min(v+s[i],hi[i]));
     // Keep a clipped border sliver valid without moving the true outer
     // boundary. The sub-millimetre extension stays inside the same source.
     for(let i=0;i<3;i++)if(max[i]>min[i]&&max[i]-min[i]<.001)min[i]=Math.max(lo[i],max[i]-.001);
     return {...part,bounds:[min,max.map((v,i)=>round(v-min[i]))]};
    }).filter(p=>p.bounds[1].every(v=>v>.00001));
    if(!pieces.length)return null;
    const min=[0,1,2].map(i=>Math.min(...pieces.map(p=>p.bounds[0][i]))),max=[0,1,2].map(i=>Math.max(...pieces.map(p=>p.bounds[0][i]+p.bounds[1][i])));
    return {bounds:[min,max.map((v,i)=>round(v-min[i]))],pieces};
   }).filter(Boolean);
  }
 }finally{owned.forEach(g=>g.dispose());}
 const floorIncluded=floor&&floor.rendered!==false&&include===null&&!floor.nodes.some(n=>omitted.has(n));
 if(floorIncluded){
  const [b,s]=floor.bounds;
  let rectangles=[[b[0],b[0]+s[0],b[2],b[2]+s[2]]];
  for(const aperture of root.userData.hospitalStairApertures||[]){
   if(aperture.min[1]<=floor.height&&aperture.max[1]>=floor.height)rectangles=subtractRectangles(rectangles,[aperture.min[0],aperture.max[0],aperture.min[2],aperture.max[2]]);
  }
  const pieces=rectangles.map(([x0,x1,z0,z1])=>({bounds:[[x0,floor.height-.06,z0],[x1-x0,.06,z1-z0]].map(v=>v.map(round))}));
  if(pieces.length)groups.push({bounds:[[b[0],round(floor.height-.06),b[2]],[s[0],.06,s[2]]],pieces});
 }
 return groups;
}
