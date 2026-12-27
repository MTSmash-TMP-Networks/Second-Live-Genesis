import * as THREE from 'three';
import catalog from './weapon_pack.json';
import standard from './weapon_pack_standard.json';

// Shared fictional game tuning. The original source is purely render art.
export const EXTRA_WEAPONS=Object.freeze(catalog);
// Visual replacement only: established server IDs, gameplay and saved
// inventories remain unchanged. The launcher has no counterpart in the pack.
export const STANDARD_WEAPON_MODELS=Object.freeze(standard);
export const PACK_WEAPONS=Object.freeze({...catalog,...standard});
export const isAutomaticWeapon=id=>id==='m16'||['compact','automatic'].includes(EXTRA_WEAPONS[id]?.family);
export const isOneHandedWeapon=id=>id==='pistol'||EXTRA_WEAPONS[id]?.family==='pistol';
export const weaponSoundVariant=id=>EXTRA_WEAPONS[id]?.sound??['pistol','rifle','m16','shotgun','launcher'].indexOf(id);

// Fit one isolated source asset to the established camera/hand frame, with
// a uniformly scaled silhouette. The exported assets already face -Z.
export function fitPackWeapon(scene,id,reference){
 const spec=PACK_WEAPONS[id];if(!spec)throw Error('Unknown extra weapon');
 const root=new THREE.Group(),visual=new THREE.Group();
 visual.add(scene);root.add(visual);root.updateMatrixWorld(true);
 let meshCount=0;scene.traverse(o=>{if(o.isMesh)meshCount++;});
 const box=new THREE.Box3().setFromObject(root,true),size=box.getSize(new THREE.Vector3());
 if(meshCount!==1||box.isEmpty()||!size.toArray().every(Number.isFinite)||size.z<=0||size.x>size.z*.9||size.y>size.z*1.35)throw Error('Invalid original display mesh');
 const refBox=new THREE.Box3().setFromObject(reference,true),scale=spec.displayLength/size.z;
 const center=refBox.getCenter(new THREE.Vector3());
 visual.scale.setScalar(scale);visual.position.copy(center).addScaledVector(box.getCenter(new THREE.Vector3()),-scale);
 root.updateMatrixWorld(true);
 const b=new THREE.Box3().setFromObject(root,true),s=b.getSize(new THREE.Vector3()),verts=[];
 root.traverse(o=>{if(!o.isMesh)return;const a=o.geometry?.attributes.position;if(!a)return;
  for(let i=0;i<a.count;i++){verts.push(new THREE.Vector3().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld));}
 });
 const sample=verts.filter(p=>p.z<b.min.z+s.z*.03);
 const front=sample.reduce((v,p)=>v.add(p),new THREE.Vector3()).multiplyScalar(1/Math.max(1,sample.length));front.z=b.min.z;
 // Render anchors are sampled from the actual source silhouette. The one
 // hand and two hand pose solvers consume them without extra per-frame work.
 const contact=(along,under)=>{
  const z=b.min.z+s.z*along,band=verts.filter(p=>Math.abs(p.z-z)<s.z*.10);
  if(!band.length)throw Error('Missing visual hand anchor');
  const xs=band.map(p=>p.x).sort((a,b)=>a-b),ys=band.map(p=>p.y).sort((a,b)=>a-b);
  return [xs[Math.floor((xs.length-1)*(under?.50:.78))]+(under?0:.009),
          ys[Math.floor((ys.length-1)*(under?.12:.22))]-(under?.012:0),z];
 };
 root.userData.front=front.toArray();
 root.userData.grips={right:contact(spec.family==='pistol'?.79:spec.family==='compact'?.65:.71,false),
                      left:isOneHandedWeapon(id)?null:contact(spec.family==='compact'?.32:.38,true)};
 root.visible=false;root.name=spec.name;
 return root;
}
