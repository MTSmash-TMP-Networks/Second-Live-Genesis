import * as THREE from 'three';

// Three updates the complete bone texture whenever Skeleton.update() runs,
// even if an unchanged pose (e.g. the intervening display frame of the
// animation worker) produces identical Float32 GPU data. Run the exact
// native matrix calculation, but only invalidate the texture when its
// actual bytes differ. World/root motion, IK and inverse edits retain
// precisely the original calculation; never share live actor skeletons.
const observed=new WeakSet();
export const npcPaletteCounters={updates:0,unchanged:0,bytesAvoided:0};

export function retainUnchangedNpcPalette(skeleton){
 if(!skeleton||observed.has(skeleton)||skeleton.update!==THREE.Skeleton.prototype.update)return;
 observed.add(skeleton);
 const original=skeleton.update;
 let previous=null,view=null,texture=null,buffer=null;
 skeleton.update=function(){
  const target=this.boneTexture;
  if(!target){npcPaletteCounters.updates++;original.call(this);return;}
  // The pinned Three implementation reads boneTexture only at the end,
  // to set needsUpdate. Suppress that unconditional upload flag, not its
  // matrix math. The texture is restored before returning to the renderer.
  this.boneTexture=null;
  try{original.call(this);}
  finally{this.boneTexture=target;}
  const values=this.boneMatrices;
  let changed=buffer!==values||texture!==target;
  if(changed){
   buffer=values;texture=target;
   view=new Uint32Array(values.buffer,values.byteOffset,values.byteLength/4);
   previous=new Uint32Array(view.length);
  }else{
   // Exact GPU bytes, including signed zero and NaN bit patterns. No
   // epsilon, pose-throttling, approximation or lower precision.
   for(let i=0;i<view.length;i++)if(view[i]!==previous[i]){changed=true;break;}
  }
  if(changed){
   previous.set(view);target.needsUpdate=true;npcPaletteCounters.updates++;
  }else{
   npcPaletteCounters.unchanged++;npcPaletteCounters.bytesAvoided+=values.byteLength;
  }
 };
}
