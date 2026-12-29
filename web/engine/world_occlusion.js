import * as THREE from 'three';

// Only exact, uninterrupted, opaque, outward-facing facade rectangles are
// eligible. Collision boxes, glass, doors, wrecks and damaged walls are not.
export function facadeOccluders(part){
 const s=part.site;if(!s?.w||!s.d||!s.h||s.shop||s.parts||s.style==='tower'||s.role==='pizzeria')return [];
 const out=[];
 for(const [nx,nz] of [[0,1],[1,0],[0,-1],[-1,0]]){
  if(s.role==='hotel'&&nz===-1)continue; // actual opening in hotel front
  const w=(nz?s.w:s.d)/2-.18,h=s.h-.18,base=.07;
  if(w<=0||h<=base)continue;
  const point=(u,y)=>new THREE.Vector3(s.x+nx*s.w/2+nz*u,y,s.z+nz*s.d/2-nx*u);
  const corners=[point(-w,base),point(w,base),point(w,h),point(-w,h)];
  const center=point(0,(h+base)/2),normal=new THREE.Vector3(nx,0,nz);
  out.push({part,corners,center,normal,area:2*w*(h-base)});
 }
 return out;
}

// A perspective cone of four inward planes, capped by the actual wall.
// A whole conservative bounding box (or sphere) must be behind the cap
// AND inside all sides.
// Partial coverage never hides a mesh. No GPU queries, depth readbacks,
// static-world raycasts or player/collision state mutations.
export class WorldOcclusion{
 constructor(){
  this.eye=new THREE.Vector3();this.forward=new THREE.Vector3();this.a=new THREE.Vector3();this.b=new THREE.Vector3();
  this.centerRay=new THREE.Vector3();this.boxCenter=new THREE.Vector3();this.boxHalf=new THREE.Vector3();this.sphere=new THREE.Sphere();this.frustum=new THREE.Frustum();this.matrix=new THREE.Matrix4();
  this.volumes=Array.from({length:8},()=>({planes:Array.from({length:5},()=>new THREE.Plane()),group:null}));
  this.scored=[];this.hidden=[];this.groups=new Set();this.count=0;this.checked=0;
 }
 prepare(camera,walls){
  this.count=0;this.scored.length=0;this.groups.clear();
  if(!camera?.isPerspectiveCamera||!walls?.length)return;
  camera.updateMatrixWorld(true);camera.getWorldPosition(this.eye);camera.getWorldDirection(this.forward);
  this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const eye=this.eye;
  for(const w of walls){
   const p=w.part;
   if(p.hp!==100||p.masked||p.fracture?.cuts?.length||!p.group?.visible||p.group.parent?.visible===false)continue;
   this.a.subVectors(eye,w.center);const d2=this.a.lengthSq();
   if(d2>150*150||d2<4||this.a.dot(w.normal)<.45||this.forward.dot(this.a)>20)continue;
   this.scored.push(w);w.score=w.area/d2;
  }
  this.scored.sort((a,b)=>b.score-a.score);
  for(const w of this.scored){
   if(this.count===this.volumes.length)break;
   const v=this.volumes[this.count++];v.group=w.part.group;this.groups.add(v.group);
   v.planes[0].setFromNormalAndCoplanarPoint(this.a.copy(w.normal).negate(),w.center);
   this.centerRay.subVectors(w.center,eye);
   for(let i=0;i<4;i++){
    this.a.subVectors(w.corners[i],eye);this.b.subVectors(w.corners[(i+1)%4],eye);
    const n=v.planes[i+1].normal.crossVectors(this.a,this.b).normalize();
    if(n.dot(this.centerRay)<0)n.negate();
    v.planes[i+1].constant=-n.dot(eye);
   }
  }
 }
 covered(sphere,box=null){
  if(!this.count||!this.frustum.intersectsSphere(sphere))return false;
  if(box&&!box.isEmpty()){
   box.getCenter(this.boxCenter);box.getSize(this.boxHalf).multiplyScalar(.5);
   const c=this.boxCenter,h=this.boxHalf;
   for(let i=0;i<this.count;i++){
    let inside=true;
    for(const p of this.volumes[i].planes){
     const n=p.normal,r=Math.abs(n.x)*h.x+Math.abs(n.y)*h.y+Math.abs(n.z)*h.z;
     if(p.distanceToPoint(c)<=r+.12){inside=false;break;}
    }
    if(inside)return true;
   }
   return false;
  }
  const margin=sphere.radius+.12;
  for(let i=0;i<this.count;i++)if(this.volumes[i].planes.every(p=>p.distanceToPoint(sphere.center)>margin))return true;
  return false;
 }
 hide(mesh){
  if(!this.count||this.checked>=192||!mesh?.visible||(!mesh.boundingSphere&&!mesh.geometry?.boundingSphere))return;
  if(this.groups.has(mesh.parent))return; // preserve the wall supplying the depth
  // These static batches store world coordinates in geometry/instance
  // matrices and have identity scene parents. No per-mesh traversal.
  this.sphere.copy(mesh.boundingSphere||mesh.geometry.boundingSphere);
  // Never cull nearby objects or suppress big spheres straddling a wall.
  if(this.sphere.center.distanceTo(this.eye)-this.sphere.radius<35)return;
  this.checked++;
  if(this.covered(this.sphere,mesh.isInstancedMesh?mesh.boundingBox:mesh.geometry.boundingBox)){mesh.visible=false;this.hidden.push(mesh);}
 }
 apply(camera,walls,forest,staticMeshes){
  this.restore();this.checked=0;this.prepare(camera,walls);
  if(this.count){
   for(const mesh of staticMeshes||[])if(mesh.parent?.visible)this.hide(mesh);
   for(const tile of forest?.tiles.values()||[]){
    if(this.checked>=192)break;
    for(const mesh of tile.meshes)this.hide(mesh);
    this.hide(tile.impostor);
   }
  }
  return this.hidden.length;
 }
 restore(){for(const mesh of this.hidden)mesh.visible=true;this.hidden.length=0;}
}
