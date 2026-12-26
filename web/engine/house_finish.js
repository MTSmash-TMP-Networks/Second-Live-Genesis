import * as THREE from 'three';

// Both residential kits have a recessed concrete vestibule (doma). The
// street plot is level with the main floor, so the unmodified step down
// puts the entire vestibule below the terrain. Fit the original textured
// pieces while the house is still in canonical coordinates (+Z out).
export function fitHouseEntrance(fitted,floor){
 const find=name=>fitted.getObjectByName(name);
 const slab=find('S1_Doma'),porch=find('HouseEntry_Porch')||find('BoxB_EntryPorch');
 if(!slab||!porch)return;
 fitted.updateWorldMatrix(true,true);
 const bounds=node=>new THREE.Box3().setFromObject(node);
 const entry=bounds(slab),landing=bounds(porch),inset=porch.name==='BoxB_EntryPorch';
 if(entry.isEmpty()||landing.isEmpty()||entry.max.y>=floor-.01)return;
 function move(node,dy,scaleZ=1){
  // Keep the rear seam against the wooden floor fixed while closing the
  // narrow strip between the concrete and the front step. Never edit
  // geometry buffers shared by another instance of this house.
  const delta=new THREE.Matrix4().makeScale(1,1,scaleZ).setPosition(0,dy,entry.min.z*(1-scaleZ));
  const parent=node.parent.matrixWorld;
  node.applyMatrix4(parent.clone().invert().multiply(delta).multiply(parent));
  node.updateWorldMatrix(false,true);
 }
 const rise=floor-.003-entry.max.y;
 move(slab,rise,Math.max(1,(landing.min.z+.018-entry.min.z)/(entry.max.z-entry.min.z)));
 const trim=find('S1_DomaBaseboard');
 if(trim)move(trim,rise);
 // B's porch is recessed inside the walkable footprint. A's is outside.
 move(porch,floor*(inset?.95:.5)-landing.max.y);
 const step=find(inset?'BoxB_EntryStep':'HouseEntry_Step'),sill=find('HouseEntry_Threshold');
 if(step)move(step,floor*(inset?.5:.25)-bounds(step).max.y);
 if(sill)move(sill,floor+.002-bounds(sill).max.y);
}
