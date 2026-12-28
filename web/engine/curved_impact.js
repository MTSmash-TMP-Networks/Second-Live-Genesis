import * as THREE from 'three';
import {DecalGeometry} from 'three/addons/geometries/DecalGeometry.js';

// A shared texture, actual clipped triangles, never a camera-facing
// billboard. The same projector works on a cylinder, cone, imported curved
// surface or a rotating barrel. No pristine-world meshes are copied.
let material;
function finish(){
 if(material)return material;
 const n=64,data=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const u=(x+.5)/n*2-1,v=(y+.5)/n*2-1,a=Math.atan2(v,u),r=Math.hypot(u,v);
  const edge=.75+.09*Math.sin(a*7)+.055*Math.cos(a*13);
  const grain=.5+.5*Math.sin(x*11.37+y*18.93),rim=Math.abs(r-edge)<.06;
  const i=(y*n+x)*4;
  const c=r<edge*.44?19+grain*17:rim?123+grain*40:48+grain*38;
  data.set([c,c*.87,c*.72,r<edge?(r<edge*.82?235:180):rim?140:0],i);
 }
 const map=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);
 map.colorSpace=THREE.SRGBColorSpace;map.needsUpdate=true;
 map.magFilter=map.minFilter=THREE.LinearFilter;
 material=new THREE.MeshBasicMaterial({map,transparent:true,depthWrite:false,alphaTest:.04,
  polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3,side:THREE.DoubleSide});
 return material;
}
// Sources isolate a single fixture within each existing batch. AABB rejection
// precedes triangle transforms. Scan at most a fixed number of triangles
// even on a large supplied model. Only visible source vertices may contribute.
function inspect(source,point,near,best){
 const {mesh,instance,start=0,end=Infinity,first=0,last=Infinity}=source,g=mesh.geometry;
 const pos=g?.attributes.position;
 if(!pos||(mesh.userData.noImpact&&!source.allow))return;
 mesh.updateWorldMatrix(true,false);
 const matrix=mesh.matrixWorld.clone();
 if(instance!==undefined){
  const pose=new THREE.Matrix4();mesh.getMatrixAt(instance,pose);matrix.multiply(pose);
 }
 if(Math.abs(matrix.determinant())<1e-10)return;
 if(!g.boundingBox)g.computeBoundingBox();
 if(g.boundingBox.clone().applyMatrix4(matrix).distanceToPoint(point)>near)return;
 const i=g.index,count=Math.min(i?.count??pos.count,last);
 const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
 const tri=new THREE.Triangle(a,b,c),q=new THREE.Vector3(),normal=new THREE.Vector3();
 const inv=matrix.clone().invert(),local=point.clone().applyMatrix4(inv);
 const margin=new THREE.Vector3().setFromMatrixScale(inv).multiplyScalar(near*1.8);
 const low=local.clone().sub(margin),high=local.clone().add(margin),nearby=[];
 for(let k=first;k+2<count&&k-first<180000;k+=3){
  const ia=i?i.getX(k):k,ib=i?i.getX(k+1):k+1,ic=i?i.getX(k+2):k+2;
  if(ia<start||ia>=end||ia===ib||ib===ic||ic===ia)continue;
  a.fromBufferAttribute(pos,ia);b.fromBufferAttribute(pos,ib);c.fromBufferAttribute(pos,ic);
  if(Math.max(a.x,b.x,c.x)<low.x||Math.min(a.x,b.x,c.x)>high.x||
     Math.max(a.y,b.y,c.y)<low.y||Math.min(a.y,b.y,c.y)>high.y||
     Math.max(a.z,b.z,c.z)<low.z||Math.min(a.z,b.z,c.z)>high.z)continue;
  a.applyMatrix4(matrix);b.applyMatrix4(matrix);c.applyMatrix4(matrix);
  tri.closestPointToPoint(point,q);
  const distance=q.distanceToSquared(point);
  if(!Number.isFinite(distance)||distance>near*near)continue;
  tri.getNormal(normal);
  if(normal.lengthSq()<.5)continue;
  nearby.push([ia,ib,ic,normal.clone()]);
  if(distance<best.distance){
   best.distance=distance;best.hit=q.clone();best.normal=normal.clone();
   best.source=source;best.matrix=matrix;best.nearby=nearby;
  }
 }
}
export function meshSources(root){
 const out=[];
 const visit=(mesh,top=false)=>{
  if(!mesh||(!top&&!mesh.visible)||mesh.userData.noImpact)return;
  if(mesh.isMesh&&!mesh.isInstancedMesh)out.push({mesh});
  for(const child of mesh.children)visit(child);
 };
 visit(root,true);
 return out;
}
export function curvedImpact(parent,sources,record,hp,radius=.16,tolerance=.42){
 if(!record?.point||!hp||hp>=100||record.cuts?.length||!sources.length)return null;
 const point=new THREE.Vector3().fromArray(record.point);
 const best={distance:tolerance*tolerance};
 for(const source of sources)inspect(source,point,Math.max(tolerance,radius*1.5),best);
 if(!best.hit)return null;
 const {mesh}=best.source,g=mesh.geometry;
 // Clip only the local patch, rejecting back-facing and opposite-side
 // surfaces. In particular a narrow lamp pole must not get a square decal
 // on both sides of the metal.
 const ids=[];
 for(const [a,b,c,n] of best.nearby){
  if(n.dot(best.normal)<.05)continue;
  ids.push(a,b,c);
  if(ids.length>=30000)break;
 }
 if(!ids.length)return null;
 const subset=new THREE.BufferGeometry().setAttribute('position',g.attributes.position).setIndex(ids);
 if(g.attributes.normal)subset.setAttribute('normal',g.attributes.normal);
 const angle=new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),best.normal));
 const size=radius*(.75+(100-hp)*.008);
 const geometry=new DecalGeometry({geometry:subset,matrixWorld:best.matrix},best.hit,angle,new THREE.Vector3(size*2,size*2,size*.9));
 // subset shares attributes with the original geometry; dispose only its
 // own index. It was never rendered and owns no GPU attribute allocations.
 if(!geometry.attributes.position.count){geometry.dispose();return null;}
 // Keep the new surface attached to the struck part (mixer drum, wind sock,
 // or a normal mesh); instanced sources instead share the stable batch root.
 const anchor=best.source.instance===undefined?mesh:parent;
 anchor.updateWorldMatrix(true,false);
 geometry.applyMatrix4(anchor.matrixWorld.clone().invert());
 const scar=new THREE.Mesh(geometry,finish());
 scar.name='Oberflächentreffer';scar.userData.noImpact=true;scar.renderOrder=5;
 anchor.add(scar);
 return scar;
}

export class CurvedImpacts{
 constructor(){this.items=new Map();this.live=0;}
 set(key,parent,sources,record,hp,radius,tolerance){
  const stamp=record?.point&&hp>0&&hp<100&&!record.cuts?.length?
   JSON.stringify([record.point,hp,sources.map(s=>[s.mesh.uuid,s.instance,s.start,s.end,s.first,s.last])]):null;
  const old=this.items.get(key);
  if(old?.stamp===stamp)return;
  this.delete(key);
  if(!stamp||!sources.length)return;
  // At most a small number of localized patches per sector/batch. Old
  // surface scars expire visually, HP and actual structural cuts persist.
  if(this.live>=48){
   for(const old of this.items.values())if(old.scar){
    old.scar.removeFromParent();old.scar.geometry.dispose();old.scar=null;this.live--;break;
   }
  }
  const scar=curvedImpact(parent,sources,record,hp,radius,tolerance);
  this.items.set(key,{stamp,scar});if(scar)this.live++;
 }
 delete(key){
  const old=this.items.get(key);
  if(old?.scar){old.scar.removeFromParent();old.scar.geometry.dispose();this.live--;}
  this.items.delete(key);
 }
 clear(){for(const key of this.items.keys())this.delete(key);}
}
