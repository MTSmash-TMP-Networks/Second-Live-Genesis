import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const modulePath=existsSync(new URL('../web/engine/vehicle_prediction.js',import.meta.url))?new URL('../web/engine/vehicle_prediction.js',import.meta.url):new URL('./vehicle_prediction.js',import.meta.url);
const {predictionDriveStep,predictionSuspensionStep,LocalVehiclePrediction,PredictionSurfaces}=await import(modulePath);
function near(a,b,path=''){
 if(typeof a==='number'&&typeof b==='number')assert.ok(Math.abs(a-b)<2e-8,`${path}: ${a} != ${b}`);
 else if(Array.isArray(a)){assert.equal(a.length,b.length,path);a.forEach((v,i)=>near(v,b[i],path+'['+i+']'));}
 else if(a&&typeof a==='object'){for(const k of Object.keys(a))near(a[k],b[k],path+'.'+k);}
 else assert.equal(a,b,path);
}
if(process.argv.includes('--craters')){
 const [doc,samples]=JSON.parse(readFileSync(0,'utf8'));
 const {terrainHeight}=await import(new URL('./world_collision_math.js',modulePath));
 const env={terrain:(x,z)=>terrainHeight(doc,x,z),surfaces:new PredictionSurfaces(doc)};
 // Prediction uses narrower collision sweeps (.20 m vs .28 m on the host).
 // Suspension integration should nevertheless agree within millimetres.
 const tolerance={position:.006,speed:1e-8,pitch:.005,roll:.005,wheelTravel:.008};
 for(const [seed,expected] of samples){
  const p=new LocalVehiclePrediction();p.push(seed,1000);
  const pose=p.frame(1050,env);assert.ok(!p.blocked);
  for(const [key,limit] of Object.entries(tolerance)){
   const actual=[pose[key]].flat(),host=[expected[key]].flat();
   assert.equal(actual.length,host.length);
   assert.ok(actual.every((v,i)=>Math.abs(v-host[i])<limit),key+' diverged while crossing crater at '+seed.time);
  }
 }
 console.log('Crater replay passed',samples.length,'driver packets');
}
const fixture=process.argv.includes('--parity')?JSON.parse(readFileSync(0,'utf8')):null;
if(fixture){
 for(const row of fixture.drive){const c=structuredClone(row.state);const result=predictionDriveStep(c,...row.args,row.profile,row.handling,row.options);near(result,row.result,row.name+'.drive');near(row.expected,c,row.name+'.state');}
 for(const row of fixture.body){const c=structuredClone(row.state),[sx,sz,wave]=row.terrain;const height=(x,z)=>sx*x+sz*z+wave*Math.sin(x*.7)*Math.cos(z*.4);const result=predictionSuspensionStep(c,height,...row.args,row.handling);near(result,row.result,row.name+'.suspension');}
 console.log('Vehicle solver parity:',fixture.drive.length,'drivetrain cases and',fixture.body.length,'suspension cases');
}
const profile=fixture?.profile||[25,6,1,6500,850,2.65],handling=fixture?.handling||{mass:1560,comHeight:.49,frequency:2.1,damping:.73,compression:.12,droop:.15,drive:'rear',frontWeight:.52,wheelbase:2.65,steeringLock:34,tractionLoss:.82,tractionBias:.53,brakeBias:.63,brakeDeceleration:10.4};
const state={id:'car-1',assetModel:'grand-tourer',position:[0,.085,0],yaw:0,speed:0,steer:0,hp:100,spawnSeq:0,impactSeq:0};
{
 const surfaces=new PredictionSurfaces({drivePaving:[[-3,-4,6,8]],policeStation:{apron:[[-25,0,75],[21.2,.06,20]]}});
 assert.equal(surfaces.at(-9,80),'yard');
 assert.equal(surfaces.at(-9,90),'yard');
 assert.equal(surfaces.at(-9,96),'grass');
 assert.deepEqual(surfaces.pavingBounds,[-3,-4,3,4]);
 assert.equal(surfaces.at(0,0),'yard');
 assert.equal(surfaces.at(4,0),'grass');
 const car=structuredClone(state);
 for(let i=0;i<35;i++){
  const [pose,body]=predictionSuspensionStep(car,()=>0,car.position,0,0,0,.05,0,0,0,handling,surfaces);
  Object.assign(car,body,{position:pose});
 }
 assert.ok(Math.abs(car.position[1]-.12)<.002,'Wheels rest on the hospital asphalt instead of hitting its collision voxel');
}
const seed=(s=state,t=10,ack=0)=>({version:1,vehicleId:'car-1',time:t,ack,input:[0,0],handbrake:false,profile,handling,state:structuredClone(s)});
const env={terrain:()=>0,water:()=>0,surfaces:new PredictionSurfaces({roads:[{width:7,points:[[0,-50],[0,50]]}]})};
const predictor=new LocalVehiclePrediction();predictor.push(seed(),1000);predictor.setInput('car-1',{drive:[1,0],handbrake:false,driveSeq:1},1000);
const first=predictor.frame(1017,env);assert.ok(first.speed>0&&first.position[2]<0,'input moves the local car within one rendered frame');
const bounded=predictor.frame(1200,env);assert.equal(predictor.replaySteps,4);predictor.frame(1201,env);assert.equal(predictor.replaySteps,0,'reuse completed fixed prediction steps');predictor.push(seed(),1250);near(predictor.frame(5000,env).position,bounded.position,'stale network and duplicate seeds stop prediction at 200ms');assert.equal(predictor.predictedMs,200);
const fast=new LocalVehiclePrediction(),slow=new LocalVehiclePrediction();for(const p of [fast,slow]){p.push(seed(),1000);p.setInput('car-1',{drive:[1,.8],handbrake:false},1000);}
for(let i=1;i<=12;i++)fast.frame(1000+i*100/12,env);for(let i=1;i<=3;i++)slow.frame(1000+i*100/3,env);near(fast.render.position,slow.render.position,'render rate independent');near(fast.render.yaw,slow.render.yaw);
const moving={...state,speed:18},guard=new LocalVehiclePrediction();guard.push(seed(moving),1000);guard.setInput('car-1',{drive:[1,0]},1000);
const stopped=guard.frame(1200,{...env,blocked:r=>r.position[2]<-.48});assert.ok(stopped.position[2]>=-.48);assert.equal(stopped.speed,0);assert.ok(guard.blocked,'guarded swept contact stops prediction');
// A server crash is adopted immediately, without smoothing across its contact.
const crashed={...state,position:[0,.085,-.5],impactSeq:1};guard.push(seed(crashed,10.1,1),1200);near(guard.frame(1200,env).position,crashed.position);assert.equal(guard.frame(1200,env).speed,0);
const previous=guard.packet;guard.push(seed(state,9.9),1210);assert.equal(guard.packet,previous,'older seeds cannot rewind');
// Delayed authoritative packets may still acknowledge the earlier turn while
// the player's release is already live. Reconciliation must keep that release.
for(const delay of [100,150,250]){
 const p=new LocalVehiclePrediction(),moving={...state,speed:8,steer:.6};
 p.push(seed(moving,10,40),1000);p.setInput('car-1',{drive:[1,1],driveSeq:41},1000);
 p.frame(1040,env);p.setInput('car-1',{drive:[1,0],driveSeq:42},1050);
 for(let t=1050;t<1100+delay;t+=1000/60){const pose=p.frame(t,env);assert.ok(pose.position.every(Number.isFinite));assert.ok(p.predictedMs<=200);}
 const late={...moving,position:[0,.085,-.7],yaw:-.06,steer:.65};
 const received=1100+delay;p.push({...seed(late,10.1,41),input:[1,1]},received);
 p.frame(received+20,env);
 near(p.state.steer,.65-.020*5.2,'unacknowledged turn release survives '+delay+'ms delay');
 const confirmed={...late,position:[0,.085,-1.4],steer:.3};
 p.push({...seed(confirmed,10.2,42),input:[1,0]},received+100);p.frame(received+120,env);
 near(p.state.steer,.3-.020*5.2,'acknowledged turn release survives '+delay+'ms delay');
 p.setInput('car-1',{drive:[0,0],handbrake:true,driveSeq:43},received+125);
 const braked=p.frame(received+160,env);assert.ok(braked.speed<confirmed.speed,'brake wins over late acceleration');
}

guard.push(null,1220);assert.equal(guard.frame(1230,env),null,'exit and death return to authoritative interpolation');
// A key event is causal: changing it at the current presentation time may
// change future acceleration, never the pose already reached at that instant.
for(const at of [17,40,60,117]){
 const p=new LocalVehiclePrediction();p.push(seed({...state,speed:8}),1000);
 p.setInput('car-1',{drive:[1,0],driveSeq:1},1000);
 const before=structuredClone(p.frame(1000+at,env));
 p.setInput('car-1',{drive:[0,1],handbrake:true,driveSeq:2},1000+at);
 const edge=p.frame(1000+at,env);
 near(edge.position,before.position,'key edge cannot rewrite earlier position at '+at+'ms');
 near(edge.yaw,before.yaw,'key edge cannot rewrite earlier heading at '+at+'ms');
 near(edge.speed,before.speed,'key edge cannot rewrite earlier speed at '+at+'ms');
 assert.ok(p.frame(1000+at+15,env).speed<before.speed,'braking applies after the edge');
}
// Input edges between fixed ticks give the same result with or without
// intermediate render frames. This covers the cached replay path as well.
{
 const a=new LocalVehiclePrediction(),b=new LocalVehiclePrediction();
 for(const p of [a,b]){p.push(seed({...state,speed:8}),1000);p.setInput('car-1',{drive:[1,.8],driveSeq:1},1000);}
 for(const t of [1010,1030,1050,1060])a.frame(t,env);
 for(const p of [a,b])p.setInput('car-1',{drive:[1,-.4],driveSeq:2},1060);
 for(const t of [1070,1090,1100,1120,1135])a.frame(t,env);
 for(const p of [a,b])p.setInput('car-1',{drive:[0,0],handbrake:true,driveSeq:3},1135);
 for(const t of [1140,1150,1170,1190,1200])a.frame(t,env);
 near(a.render.position,b.frame(1200,env).position,'causal input replay is render-rate independent');
 near(a.render.yaw,b.render.yaw);near(a.render.speed,b.render.speed);
}
// Once an input is acknowledged, the server's control state wins. In
// particular, sinking/coasting cannot be overridden by an old local throttle.
{
 const p=new LocalVehiclePrediction();p.push(seed({...state,speed:8}),1000);
 p.setInput('car-1',{drive:[1,0],driveSeq:1},1000);
 p.push({...seed({...state,speed:8},10.1,1),input:[0,0],handbrake:true},1100);
 assert.ok(p.frame(1120,env).speed<8,'acknowledged stale throttle cannot override authoritative braking');
 p.push(seed({...state,spawnSeq:1},10.2,0),1200);
 const respawned=p.frame(1250,env);
 assert.equal(respawned.speed,0,'old controls cannot leak into a respawned vehicle');
 assert.deepEqual(respawned.position.slice(0,1),[0]);
 assert.equal(respawned.position[2],0);
}
// Intermediate previews are never sent individually. An ACK for the newest
// coalesced command must retire all of them instead of reviving an old turn.
{
 const p=new LocalVehiclePrediction();p.push(seed({...state,speed:8}),1000);
 p.setInput('car-1',{drive:[1,0],driveSeq:1},1000);
 p.setInput('car-1',{drive:[1,1]},1010);
 p.setInput('car-1',{drive:[1,-1]},1020);
 p.setInput('car-1',{drive:[1,-1],driveSeq:2},1050);
 p.push({...seed({...state,speed:8},10.1,2),input:[1,-1]},1100);
 assert.equal(p.inputHistory.length,0,'coalesced ACK retires all superseded previews');
 assert.ok(p.frame(1120,env).steer<0,'old unsent turn cannot override acknowledged steering');
}
// An ACK can arrive between server ticks without changing the physical seed.
// Retire its speculative cached steps without extending the 200ms horizon.
{
 const p=new LocalVehiclePrediction(),moving={...state,speed:8};p.push(seed(moving),1000);
 p.setInput('car-1',{drive:[1,1],driveSeq:1},1000);p.frame(1100,env);
 p.push(seed(moving,10,1),1100);
 assert.equal(p.replay,null,'new ACK invalidates steps based on superseded input');
 assert.equal(p.received,1000,'input ACK does not renew physical seed time');
 assert.equal(p.frame(1100,env).steer,0,'authoritative neutral input wins after same-tick ACK');
 p.push({...seed(moving,10,0),input:[1,1]},1110);
 assert.equal(p.packet.ack,1,'late older ACK cannot revive a confirmed turn');
}
// A change of road conditions can arrive before another physics step.
{
 const p=new LocalVehiclePrediction(),moving={...state,speed:14};
 const driving={...seed(moving),input:[-1,0]};
 p.push(driving,1000);
 const dry=p.frame(1100,env).speed;
 const snow=profile.slice();snow[2]*=.48;
 p.push({...driving,profile:snow},1100);
 assert.equal(p.received,1000,'new grip cannot renew the prediction window');
 assert.equal(p.replay,null,'steps using old grip are discarded');
 assert.ok(p.frame(1100,env).speed>dry,'snow reduces braking on the same seed');
}
const atlas=new PredictionSurfaces({roads:[{width:6,points:[[0,0],[0,30]]}],paths:[[[10,0],[10,30]]]},[{kind:'walk',x:4,z:10,w:2,d:20}]);assert.equal(atlas.at(0,10),'asphalt');assert.equal(atlas.at(3.4,10),'paving');assert.equal(atlas.at(10,10),'dirt');assert.equal(atlas.at(20,10),'grass');
console.log('Vehicle prediction: causal input edges, bounded outage, FPS independence, collision stop, delayed release, authoritative controls and lifetime resets passed');
