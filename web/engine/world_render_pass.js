// The pinned Three renderer builds its camera draw list before
// shadowMap.render(). Restore off-camera actors ONLY for that depth pass:
// a character outside the viewing frustum may still cast a visible shadow.
// The main camera skips the whole actor subtree, even on shadow frames.
// No extra render or change to shadow resolution, cadence or light.
export function withOffscreenShadowCasters(renderer,scene,hidden,render){
 const map=renderer.shadowMap,original=map?.render;
 if(!hidden.length||typeof original!=='function')return render();
 map.render=function(...args){
  if(args[1]!==scene)return original.apply(this,args);
  for(const root of hidden)root.visible=true;
  try{return original.apply(this,args);}
  finally{for(const root of hidden)root.visible=false;}
 };
 try{return render();}
 finally{map.render=original;}
}

// Three updates matrixWorld recursively even beneath invisible branches.
// Fully preloaded buildings/interiors now have many resident offscreen
// meshes. During a render they cannot contribute to camera OR shadow lists.
// Skip the hidden subtrees of explicitly opted-in, independent world banks;
// do not touch actors, skeletons, light targets, physics or external queries.
// Mark a skipped root dirty so its entire hierarchy is correct on reveal.
const deferHiddenMatrix=function(){this.matrixWorldNeedsUpdate=true;};
export function withHiddenWorldMatrices(parents,render){
 const deferred=[];
 for(const parent of parents||[])for(const root of parent?.children||[]){
  if(root.visible||!root.children?.length)continue;
  const own=Object.hasOwn(root,'updateMatrixWorld'),original=root.updateMatrixWorld;
  root.updateMatrixWorld=deferHiddenMatrix;deferred.push({root,own,original});
 }
 try{return render(deferred.length);}
 finally{for(const {root,own,original} of deferred){
  if(own)root.updateMatrixWorld=original;else delete root.updateMatrixWorld;
 }}
}
