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
