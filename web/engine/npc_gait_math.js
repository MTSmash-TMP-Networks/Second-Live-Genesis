// Shared gait clock. The worker and synchronous fallback use exactly the
// same idle/walk blending and native animation clips.
export function advanceVillageGait(r,dt,moving,playback){
 const delta=Math.max(0,Math.min(dt,.25)),t=1-Math.exp(-delta*9);
 r.walkWeight=(r.walkWeight||0)+((moving?1:0)-(r.walkWeight||0))*t;
 const target=Math.max(.80,Math.min(1.5,Number.isFinite(playback)?playback:1));
 r.walkRate=(r.walkRate||1)+(target-(r.walkRate||1))*(1-Math.exp(-delta*4));
 const weight=r.walkWeight<.001?0:r.walkWeight>.999?1:r.walkWeight;
 r.actions.idle.setEffectiveWeight(1-weight);
 r.actions.walk.setEffectiveWeight(weight).setEffectiveTimeScale(weight===0?0:r.walkRate);
 r.mixer.update(delta);r.time+=delta;
}
export function gaitClock(r){
 return {time:r.time||0,mixerTime:r.mixer.time||0,idleTime:r.actions.idle.time||0,walkTime:r.actions.walk.time||0,weight:r.walkWeight||0,rate:r.walkRate||1};
}
export function applyGaitClock(r,state){
 r.time=state.time;r.mixer.time=state.mixerTime;r.walkWeight=state.weight;r.walkRate=state.rate;
 const weight=state.weight<.001?0:state.weight>.999?1:state.weight;
 r.actions.idle.time=state.idleTime;r.actions.walk.time=state.walkTime;
 r.actions.idle.setEffectiveWeight(1-weight);
 r.actions.walk.setEffectiveWeight(weight).setEffectiveTimeScale(weight===0?0:state.rate);
}
