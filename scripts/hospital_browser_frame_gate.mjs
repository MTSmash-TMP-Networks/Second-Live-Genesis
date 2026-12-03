// Test-only pacing for the expensive game callback. Browser/UI animation
// frames must remain native so loading overlays and prepareWorld can paint.
// This self-contained function is appended to the real game's module scope
// before its asynchronous bootstrap registers frame with the renderer.
export function installHospitalFrameGate(frame){
 const nativeRAF=window.requestAnimationFrame.bind(window);let held=false;
 Object.defineProperty(window,'__slCiHoldFrame',{value:async()=>{
  held=true;
  await new Promise(resolve=>nativeRAF(()=>nativeRAF(resolve)));
 }});
 Object.defineProperty(window,'__slCiResumeFrame',{value:()=>{held=false;}});
 return function hospitalGameFrame(...args){
  if(!held)return frame.apply(this,args);
 };
}
