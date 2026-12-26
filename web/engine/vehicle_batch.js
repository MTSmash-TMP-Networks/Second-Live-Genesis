// Merge rigid vehicle parts by material and parent. Movable assemblies
// (wheels, steering etc.) each retain their own origin for animation.
// UV rectangles are in pixels on a 1024 x 512 livery sheet.
import * as THREE from 'three';

export function vehicleBatch(){
 const batches=new Map(),q=new THREE.Quaternion(),e=new THREE.Euler(),t=new THREE.Matrix4(),n=new THREE.Matrix3();
 const v=new THREE.Vector3(),p=new THREE.Vector3(),s=new THREE.Vector3(),color=new THREE.Color();
 function part(group,material,shape,tint,position,size,rotation=[0,0,0],uv=null){
  let map=batches.get(group);
  if(!map)batches.set(group,map=new Map());
  let batch=map.get(material);
  if(!batch)map.set(material,batch={positions:[],normals:[],colors:[],uvs:[],indices:[]});
  const {positions,normals,colors,uvs,indices}=batch,offset=positions.length/3,attr=shape.attributes;
  t.compose(p.set(...position),q.setFromEuler(e.set(...rotation)),s.set(...size));n.getNormalMatrix(t);
  color.setHex(tint);
  for(let i=0;i<attr.position.count;i++){
   v.fromBufferAttribute(attr.position,i).applyMatrix4(t);positions.push(v.x,v.y,v.z);
   v.fromBufferAttribute(attr.normal,i).applyMatrix3(n).normalize();normals.push(v.x,v.y,v.z);
   colors.push(color.r,color.g,color.b);
   if(uv)uvs.push((uv[0]+uv[2]*attr.uv.getX(i))/1024,1-(uv[1]+uv[3]*(1-attr.uv.getY(i)))/512);
  }
  if(shape.index)for(const i of shape.index.array)indices.push(offset+i);
  else for(let i=0;i<attr.position.count;i++)indices.push(offset+i);
 }
 function finish(){
  for(const [group,items] of batches)for(const [material,b] of items){
   const g=new THREE.BufferGeometry();
   for(const [key,data] of [['position',b.positions],['normal',b.normals],['color',b.colors],['uv',b.uvs]]){
    if(data.length)g.setAttribute(key,new THREE.Float32BufferAttribute(data,key==='uv'?2:3));
   }
   g.setIndex(b.indices);g.computeBoundingSphere();g.computeBoundingBox();
   const mesh=new THREE.Mesh(g,material);mesh.name=material.name;
   mesh.userData.vehicleOwnedGeometry=true;mesh.receiveShadow=!material.transparent;
   group.add(mesh);
  }
 }
 return {part,finish};
}
