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
const fixture=process.argv.includes('--parity')?JSON.parse(readFileSync(0,'utf8')):null;
if(fixture){
 for(const row of fixture.drive){const c=structuredClone(row.state);const result=predictionDriveStep(c,...row.args,row.profile,row.handling,row.options);near(result,row.result,row.name+'.drive');near(row.expected,c,row.name+'.state');}
 for(const row of fixture.body){const c=structuredClone(row.state),[sx,sz,wave]=row.terrain;const height=(x,z)=>sx*x+sz*z+wave*Math.sin(x*.7)*Math.cos(z*.4);const result=predictionSuspensionStep(c,height,...row.args,row.handling);near(result,row.result,row.name+'.suspension');}
 console.log('Vehicle solver parity:',fixture.drive.length,'drivetrain cases and',fixture.body.length,'suspension cases');
}
const profile=fixture?.profile||[25,6,1,6500,850,2.65],handling=fixture?.handling||{mass:1560,comHeight:.49,frequency:2.1,damping:.73,compression:.12,droop:.15,drive:'rear',frontWeight:.52,wheelbase:2.65,steeringLock:34,tractionLoss:.82,tractionBias:.53,brakeBias:.63,brakeDeceleration:10.4};
const state={id:'car-1',assetModel:'grand-tourer',position:[0,.085,0],yaw:0,speed:0,steer:0,hp:100,spawnSeq:0,impactSeq:0};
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
const atlas=new PredictionSurfaces({roads:[{width:6,points:[[0,0],[0,30]]}],paths:[[[10,0],[10,30]]]},[{kind:'walk',x:4,z:10,w:2,d:20}]);assert.equal(atlas.at(0,10),'asphalt');assert.equal(atlas.at(3.4,10),'paving');assert.equal(atlas.at(10,10),'dirt');assert.equal(atlas.at(20,10),'grass');
console.log('Vehicle prediction: immediate input, bounded outage, FPS independence, collision stop, delayed input release, authoritative impact and lifetime resets passed');
