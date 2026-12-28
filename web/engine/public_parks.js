import * as THREE from 'three';
import {snowSurface} from './street_finish.js';

// Each park uses at most nine immutable instanced batches, regardless of the
// number of slats or flowers. The same authoritative boxes drive collisions.
export class PublicParks {
 constructor(root,snowCover){
  this.root=root;this.key='';this.cube=new THREE.BoxGeometry(1,1,1);
  this.materials={};
  for(const [name,color,metalness] of [
   ['lawn',0x71924e,0],['path',0xb7a58b,0],['wood',0x976438,0],
   ['metal',0x303a38,.35],['stone',0xaaa18b,0],['soil',0x67523d,0],
   ['foliage',0x497e32,0],['flower',0xf3bd59,0],['sign',0x375c43,0]
  ]){
   const mat=new THREE.MeshStandardMaterial({color,roughness:.89,metalness});
   if(!['flower','sign'].includes(name))snowSurface(mat,snowCover,name==='foliage'?'leaf':undefined);
   this.materials[name]=mat;
  }
  this.signs=[];
 }
 set(rows){
  const key=JSON.stringify(rows);
  if(key===this.key)return;
  this.key=key;
  for(const mesh of this.signs){mesh.material.map?.dispose();mesh.material.dispose();mesh.geometry.dispose();}
  this.root.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
  this.signs=[];this.root.clear();
  for(const row of rows)this.build(row);
 }
 build(row){
  const group=new THREE.Group();group.name=row.label;this.root.add(group);
  const items=new Map(),add=(mat,x,y,z,w,h,d)=>{if(!items.has(mat))items.set(mat,[]);items.get(mat).push([x,y,z,w,h,d]);};
  const surface=(bounds,mat,y)=>{
   const [[x,,z],[w,,d]]=bounds;add(mat,x+w/2,y,z+d/2,w,.025,d);
  };
  surface(row.bounds,'lawn',.025);
  for(const path of row.paths)surface(path,'path',.047);
  for(const part of row.colliders){
   const [[bx,by,bz],[w,h,d]]=part.bounds,x=bx+w/2,z=bz+d/2;
   if(part.type==='sofa'){
    // Front is aligned with the server's chair_pose convention (world X).
    const back=x-part.side*(w/2-.055);
    for(const zz of [z-d*.36,z+d*.36]){
     add('metal',x,by+.30,zz,w*.88,.06,.10);
     for(const xx of [x-w*.32,x+w*.32])add('metal',xx,by+.29,zz,.07,.58,.09);
     add('metal',back,by+.48,zz,.066,.92,.07);
    }
    for(let i=0;i<5;i++)add('wood',bx+(i+.5)*w/5,by+.605,z,w/5-.013,.075,d);
    for(let i=0;i<3;i++)add('wood',back,by+.72+i*.086,z,.08,.066,d);
   }else if(part.type==='planter'){
    add('stone',x,by+.16,z,w,.32,d);
    add('soil',x,by+.327,z,w-.12,.015,d-.12);
    for(let i=0;i<8;i++){
     const px=bx+w*(i+.55)/8,pz=z+Math.sin(i*2.7)*d*.23;
     add('foliage',px,by+.38,pz,.19,.14,.21);
     add('flower',px,by+.455,pz,.095,.075,.095);
    }
   }else if(part.type==='sign'){
    add('metal',x,by+.62,z,.07,1.24,.07);
    add('sign',x,by+1.25,z,w,.50,d);
    if(typeof document!=='undefined'){
     const canvas=document.createElement('canvas');canvas.width=512;canvas.height=192;
     const c=canvas.getContext('2d');c.fillStyle='#375c43';c.fillRect(0,0,512,192);
     c.strokeStyle='#d5e0bb';c.lineWidth=7;c.strokeRect(12,12,488,168);
     c.fillStyle='#f8f2d9';c.font='bold 54px sans-serif';c.textAlign='center';c.textBaseline='middle';
     c.fillText(row.label,256,96,460);
     const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
     const mat=new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide});
     const mesh=new THREE.Mesh(new THREE.PlaneGeometry(d,.50),mat);
     mesh.rotation.y=-row.side*Math.PI/2;mesh.position.set(x-row.side*(w/2+.002),by+1.25,z);
     group.add(mesh);this.signs.push(mesh);
    }
   }
  }
  const matrix=new THREE.Matrix4(),q=new THREE.Quaternion(),pos=new THREE.Vector3(),scale=new THREE.Vector3();
  for(const [name,boxes] of items){
   const mesh=new THREE.InstancedMesh(this.cube,this.materials[name],boxes.length);
   for(let i=0;i<boxes.length;i++){
    const [x,y,z,w,h,d]=boxes[i];matrix.compose(pos.set(x,y,z),q,scale.set(w,h,d));mesh.setMatrixAt(i,matrix);
   }
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.receiveShadow=true;
   mesh.castShadow=!['lawn','path'].includes(name);
   group.add(mesh);
  }
 }
}
