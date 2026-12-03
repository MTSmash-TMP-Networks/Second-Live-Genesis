// Measurements and a bounded entrance repair for the pinned original hospital.
// Every collision cell below intersects an original triangle. The enclosed
// volume is measured separately from the canopy, paving and helipad envelope.
import * as THREE from 'three';
import {applyNativeAperture,visibleModelBounds} from './model_fit.js';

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

// The provider's staircase is a standalone preview: a flat ground plane
// spans its whole footprint, including underneath both flights. Repeating
// that plane upstairs would cap the preceding flight at head height. Open
// only that measured plane inside the shaft; the original front approach,
// landings, step surfaces, rails and perimeter walls remain in place.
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
 const width=Math.max(Math.abs(first.box.min.x),Math.abs(first.box.max.x));
 const aperture={node:'stair_shell_1',min:[-width,floor.y-.006,floor.box.min.z+.05],max:[width,floor.y+.006,first.box.max.z]};
 const result=applyNativeAperture(root,aperture);
 if(!result.length)throw Error('Original staircase shaft opening was not cut');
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
