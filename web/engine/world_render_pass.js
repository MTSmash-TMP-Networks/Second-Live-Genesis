// Three recurses even under invisible nodes. Only suspend explicitly
// selected, independent roots during renderer.render(). Keep a dirty bit so
// the whole hierarchy catches up on reveal, including manual-matrix parents.
const deferHiddenMatrix=function(){this.matrixWorldNeedsUpdate=true;};
function deferRoot(root,deferred){
 if(root.visible||!root.children?.length)return;
 const own=Object.hasOwn(root,'updateMatrixWorld'),original=root.updateMatrixWorld;
 root.updateMatrixWorld=deferHiddenMatrix;deferred.push({root,own,original});
}
function restoreRoots(deferred){
 for(const {root,own,original} of deferred){
  if(own)root.updateMatrixWorld=original;else delete root.updateMatrixWorld;
 }
}

// The pinned Three renderer builds its camera draw list before
// shadowMap.render(). Restore off-camera actors ONLY for that depth pass:
// a character outside the viewing frustum may still cast a visible shadow.
// The main camera skips the whole actor subtree, even on shadow frames.
// No extra render or change to shadow resolution, cadence or light.
export function withOffscreenShadowCasters(renderer,scene,hidden,render){
 const map=renderer.shadowMap,original=map?.render;
 if(!hidden.length||typeof original!=='function')return render();
 const deferred=[];
 // Only NPCs already culled by the camera, with no visible attached light.
 // Leave the normal update path intact on scheduled sun-shadow frames.
 if(scene.userData?.worldShadowPending===false)for(const root of hidden){
  if(root.worldActorCull&&root.parent===scene)deferRoot(root,deferred);
 }
 map.render=function(...args){
  if(args[1]!==scene)return original.apply(this,args);
  // A different light or a late invalidation can still request a shadow
  // after culling. Supply current matrices before the depth pass reads them.
  const lights=args[0];
  if(deferred.length&&(!Array.isArray(lights)||lights.some(l=>l.shadow?.autoUpdate!==false||l.shadow.needsUpdate))){
   for(const {root,original} of deferred)original.call(root,true);
  }
  for(const root of hidden)root.visible=true;
  try{return original.apply(this,args);}
  finally{for(const root of hidden)root.visible=false;}
 };
 try{return render();}
 finally{map.render=original;restoreRoots(deferred);}
}

// A vehicle can remain visible long after its occupants have been hidden.
// Keep the original rigs attached and resident. Exclude active seat fitting
// (which reads skinned vertices), boarding transfers and unrelated children.
export function hiddenCabinRigs(traffic){
 const rigs=[];
 const add=(parent,rig)=>{
  if(rig?.visible===false&&rig.parent===parent&&!rig.userData?.vehicleSeatPending)rigs.push(rig);
 };
 for(const a of traffic.cars.values()){
  if(!a.root.parent)continue;
  add(a.root,a.driver);add(a.root,a.passenger);add(a.root,a.escort);
  if(a.busRiders)for(const rider of a.busRiders)add(a.root,rider.root);
 }
 for(const v of [traffic.service,traffic.medical])if(v?.truck)add(v.truck,v.driver);
 return rigs;
}

// Accept world banks or an explicit selection of hidden cabin roots.
// Never suppress a whole traffic parent or a visible vehicle part.
export function withHiddenWorldMatrices(parents,render){
 const deferred=[];
 for(const parent of parents||[]){
  const roots=Array.isArray(parent)?parent:parent?.children;
  if(roots)for(const root of roots)deferRoot(root,deferred);
 }
 try{return render(deferred.length);}
 finally{restoreRoots(deferred);}
}
