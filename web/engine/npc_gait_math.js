// Shared gait clock. The worker and synchronous fallback use exactly the
// same idle, walk and run blending and native animation clips.
export const npcStride=2.7; // metres per complete running cycle
function applyWeights(r){
 const weight=r.walkWeight<.001?0:r.walkWeight>.999?1:r.walkWeight;
 const run=r.runWeight<.001?0:r.runWeight>.999?1:Math.min(weight,r.runWeight);
 r.actions.idle.setEffectiveWeight(1-weight);
 r.actions.walk.setEffectiveWeight(weight-run).setEffectiveTimeScale(weight===run?0:r.walkRate);
 r.actions.run?.setEffectiveWeight(run).setEffectiveTimeScale(run?r.runRate:0);
}
export function advanceVillageGait(r,dt,moving,playback,sprintSpeed=0){
 const running=moving&&sprintSpeed>0,run=r.actions.run;
 const delta=Math.max(0,Math.min(dt,.25)),t=1-Math.exp(-delta*(running?16:9));
 // walkWeight measures all locomotion. A sprint replaces that share of
 // the walk, so all three actions still sum to one during a sudden stop.
 r.walkWeight=(r.walkWeight||0)+((moving?1:0)-(r.walkWeight||0))*t;
 if(running&&run){
  const duration=run.getClip().duration;
  if(!(r.runWeight>.001))run.time=(r.actions.walk.time/r.actions.walk.getClip().duration+.09)%1*duration;
  r.runRate=Math.max(.56,Math.min(1.4,sprintSpeed*duration/npcStride));
 }
 r.runWeight=(r.runWeight||0)+((running&&run?1:0)-(r.runWeight||0))*t;
 const target=running&&!run?1.9:Math.max(.80,Math.min(1.5,Number.isFinite(playback)?playback:1));
 r.walkRate=(r.walkRate||1)+(target-(r.walkRate||1))*(1-Math.exp(-delta*4));
 applyWeights(r);
 r.mixer.update(delta);r.time+=delta;
 // Hit and limp overlays follow the walk clock in both animation paths.
 // Keep it aligned with the running foot while the walk is fully muted.
 if(r.runWeight>.999)r.actions.walk.time=(run.time/run.getClip().duration+.91)%1*r.actions.walk.getClip().duration;
}
export function gaitClock(r){
 return {time:r.time||0,mixerTime:r.mixer.time||0,idleTime:r.actions.idle.time||0,walkTime:r.actions.walk.time||0,weight:r.walkWeight||0,rate:r.walkRate||1,
  runTime:r.actions.run?.time||0,runWeight:r.runWeight||0,runRate:r.runRate||1};
}
export function applyGaitClock(r,state){
 r.time=state.time;r.mixer.time=state.mixerTime;r.walkWeight=state.weight;r.walkRate=state.rate;
 r.actions.idle.time=state.idleTime;r.actions.walk.time=state.walkTime;
 r.runWeight=state.runWeight||0;r.runRate=state.runRate||1;
 if(r.actions.run)r.actions.run.time=state.runTime||0;
 applyWeights(r);
}
