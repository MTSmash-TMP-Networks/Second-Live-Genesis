import assert from 'node:assert/strict';
import * as THREE from 'three';
import {LocalVehiclePrediction,PredictionSurfaces} from './vehicle_prediction.js';
import {PredictionObstacles,predictionCollisionGuard} from './vehicle_collision.js';
import {terrainHeight,terrainWater} from './world_collision_math.js';
import {VehiclePhysicsRuntime} from './vehicle_physics_worker.js';
import {VehiclePhysicsClient} from './vehicle_physics_client.js';
import {buildNpcGaitPlan,serializeNpcGaitPlan,NpcGaitClient} from './npc_gait_client.js';
import {buildNpcPoseRig,captureNpcPoseRig,applyNpcPoseResult} from './npc_pose_rig.js';
import {resetRoomAvatarPose,applyRoomAvatarPose,applyVillageNpcReaction,applyVillageActivity,applyVillageDefeatPose,solveAvatarPropPose} from './avatar_room_pose.js';
import {compressedModelVariant,loadVerifiedModel} from './model_texture_loader.js';
import {NpcGaitRuntime} from './npc_gait_worker.js';
import {advanceVillageGait,gaitClock} from './npc_gait_math.js';

// Compare the actual worker runtime against the original synchronous path.
const terrain={version:1,half:150,step:2,heights:Array(151*151).fill(0),lakes:[],roads:[{width:7,points:[[0,-50],[0,50]]}]};
const handling={mass:1560,comHeight:.49,frequency:2.1,damping:.73,compression:.12,droop:.15,drive:'rear',frontWeight:.52,wheelbase:2.65,steeringLock:34,tractionLoss:.82,tractionBias:.53,brakeBias:.63,brakeDeceleration:10.4};
const state={id:'car-1',assetModel:'grand-tourer',position:[0,.085,0],yaw:0,speed:18,steer:0,hp:100,spawnSeq:0,impactSeq:0};
const seed={version:1,vehicleId:state.id,time:10,ack:0,input:[1,0],handbrake:false,profile:[25,6,1,6500,850,2.65],handling,state};
const wall={id:'wall',hp:100,bounds:[[-5,0,-2.85],[10,4,.1]]};
const cars=[{...state,id:'car-2',position:[0,.085,-5.1],speed:0},{...state,id:'car-3',position:[5,.085,-8],speed:0}];
const runtime=new VehiclePhysicsRuntime(),direct=new LocalVehiclePrediction();
runtime.receive({type:'geometry',rows:[wall]});
runtime.receive({type:'environment',terrain,roads:[],parking:null,courts:[]});
runtime.receive({type:'snapshot',packet:seed,received:1000,rows:cars});
direct.push(seed,1000);
const surfaces=new PredictionSurfaces(terrain),guard=predictionCollisionGuard(new PredictionObstacles([wall]),cars,state.id);
const context={terrain:(x,z)=>terrainHeight(terrain,x,z),water:(x,z)=>terrainWater(terrain,x,z),surfaces,blocked:guard};
const control={drive:[1,0],handbrake:false,driveSeq:1};
runtime.receive({type:'input',vehicle:state.id,payload:control,now:1000});direct.setInput(state.id,control,1000);
let hit=false;
for(let now=1000;now<=1220;now+=10){
 const result=runtime.receive({type:'frame',id:now,generation:2,vehicle:state.id,now});
 assert.deepEqual(result.pose,direct.frame(now,context));
 assert.equal(result.blocked,direct.blocked);hit||=result.blocked;
}
assert.ok(hit,'exact swept contact is preserved in the worker');
assert.equal(runtime.builds,1);
runtime.receive({type:'geometry',rows:[]});
assert.equal(runtime.builds,2);

// Exercise the actual transferable worker packet. Include an oblique native
// wall, a thin slab, a destroyed neighbor and an unreachable upper storey.
{
 const prism={bounds:[[-1,0,-.08],[2,2,.16]],axes:[0,1,2],poly:[[-1,0],[1,0],[-1,2]]};
 const rows=[{bounds:prism.bounds,pieces:[prism]},wall,{...wall,collisionInactive:true},
  {bounds:[[-2,13,-2],[4,.3,4]]},{bounds:[[-1,-1,7],[2,.08,1]]}];
 rows.spatial={version:1,cellSize:8,count:rows.length,cells:{'0:0':[0,2,3,4],'-1:-1':[0,1,2,3],'0:-1':[0,1]}};
 const full=new PredictionObstacles(rows),worker=new VehiclePhysicsRuntime();
 const connection=new VehiclePhysicsClient(()=>({postMessage(msg,transfer){
  const copy=structuredClone(msg,{transfer});assert.equal(msg.packed.buffer.byteLength,0);
  worker.receive(copy);
 },terminate(){}}));
 connection.geometry(rows,[0,.085,0]);
 assert.equal(worker.obstacles.leafCount,3,'A floor outside the height window must not cross the thread boundary');
 for(const x of [-.85,-.35,.35,.85])for(const y of [.05,.6,1.1,1.7])for(const z of [-2.8,0,3]){
  const probe={...state,position:[x,y,z],collisionShape:{base:0,size:[.1,.1,.1]}};
  assert.equal(worker.obstacles.blocked(probe),full.blocked(probe),'packed box and prism parity');
 }
 assert.ok(worker.obstacles.blocked({...state,position:[0,15,0]}),'guard outside supplied floors');
 assert.ok(worker.obstacles.blocked({...state,position:[24,.085,0]}),'guard outside supplied grid');
 connection.geometry(rows,[0,13,0]);
 assert.ok(worker.obstacles.blocked({...state,position:[0,13,0]}),'recentered geometry retains upper floor contact');
 assert.ok(!worker.obstacles.blocked({...state,position:[0,14,0]}));
 connection.close();
}

// No backlog or late-result resurrection across geometry/vehicle changes.
const sent=[],fake={postMessage:m=>sent.push(m),terminate(){}};
const client=new VehiclePhysicsClient(()=>fake);fake.onmessage({data:{type:'ready'}});
client.input(state.id,control,1000);client.input(state.id,control,1001);
assert.equal(sent.filter(m=>m.type==='input').length,1);
client.frame(1000,state.id);client.frame(1010,state.id);
assert.equal(sent.filter(m=>m.type==='frame').length,1);
let request=sent.at(-1);
client.geometry([wall]);
fake.onmessage({data:{...request,pose:state,blocked:false}});
assert.equal(client.frame(1020,state.id),null,'obsolete collision epoch cannot publish a pose');
request=sent.at(-1);
fake.onmessage({data:{...request,pose:state,blocked:false}});
assert.deepEqual(client.frame(1030,state.id).pose,state);
client.input(state.id,{drive:[0,1]},1031);
assert.deepEqual(client.frame(1032,state.id).pose,state,'steering edge keeps the last continuous pose');
client.close();

// Real Three.js mixer with original transform clips and independent actor
// clocks. Idle and walk may have different channels; the bind pose is kept.
function gaitFixture(){
 const model=new THREE.Group(),joint=new THREE.Bone(),arm=new THREE.Bone();
 joint.name='joint';arm.name='arm';joint.position.set(1,2,3);arm.rotation.x=.25;model.add(joint,arm);
 const q=a=>new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),a).toArray();
 const idle=new THREE.AnimationClip('idle',1,[
  new THREE.VectorKeyframeTrack('joint.position',[0,.5,1],[1,2,3,1,2.2,3,1,2,3]),
  new THREE.QuaternionKeyframeTrack('arm.quaternion',[0,1],[...q(0),...q(.4)])]);
 const walk=new THREE.AnimationClip('walk',1,[
  new THREE.VectorKeyframeTrack('joint.position',[0,.5,1],[1,2,3,1,2.5,3,1,2,3]),
  new THREE.QuaternionKeyframeTrack('joint.quaternion',[0,.5,1],[...q(-.2),...q(.2),...q(-.2)])]);
 const plan=buildNpcGaitPlan(model,idle,walk);assert.ok(plan,'native transform clip bindings');
 const mixer=new THREE.AnimationMixer(model),actions={idle:mixer.clipAction(idle).play(),walk:mixer.clipAction(walk).play()};
 actions.idle.setEffectiveWeight(1);actions.walk.setEffectiveWeight(0).setEffectiveTimeScale(0);
 mixer.update(0);return {model,plan,rig:{mixer,actions,time:0,walkWeight:0,walkRate:1}};
}
const a=gaitFixture(),b=gaitFixture(),gait=new NpcGaitRuntime();
gait.register('model',serializeNpcGaitPlan(a.plan));
for(let frame=0;frame<100;frame++)for(const [i,actor] of [a,b].entries()){
 const dt=frame%4===0?.025:.033,moving=(frame+i*11)%37<23,playback=i?1.27:.9;
 const result=gait.sample({index:i,key:'model',state:gaitClock(actor.rig),dt,moving,playback});
 advanceVillageGait(actor.rig,dt,moving,playback);
 const expected=actor.plan.channels.flatMap(c=>c.node[c.property].toArray());
 assert.ok(expected.every((v,n)=>Math.abs(v-result.pose[n])<2e-5),'worker native clip transforms equal the original mixer: '+JSON.stringify({frame,i,expected,actual:[...result.pose],direct:gaitClock(actor.rig),worker:result.state}));
 assert.ok(Math.abs(gaitClock(actor.rig).walkTime-result.state.walkTime)<1e-8);
}
console.log('Parallel client: identical vehicle sweeps, bounded worker messaging, stale result rejection, independent exact native NPC gait passed.');


// Compare the real interaction/weapon IK against a stripped worker rig.
// Include rotated/scaled ancestors, fingers, mixed animation channels,
// repeated overlay restoration and the final defeat pose.
function complexFixture(){
 const parent=new THREE.Group(),root=new THREE.Group(),pivot=new THREE.Group(),model=new THREE.Group();
 parent.position.set(13,2,-7);parent.rotation.y=.27;parent.scale.setScalar(1.13);
 root.position.set(1,.2,4);root.rotation.set(.03,-.9,.05);root.scale.setScalar(.91);
 parent.add(root);root.add(pivot);pivot.rotation.y=Math.PI;pivot.add(model);
 const bone=(p,name,pos)=>{const b=new THREE.Bone();b.name=name;b.position.set(...pos);p.add(b);return b;};
 const hips=bone(model,'Hips',[0,.91,0]),spine=bone(hips,'Spine',[0,.16,0]),spine1=bone(spine,'Spine1',[0,.15,0]),spine2=bone(spine1,'Spine2',[0,.13,0]),head=bone(spine2,'Head',[0,.23,0]);
 for(const [side,sign] of [['Left',-1],['Right',1]]){
  const upper=bone(spine2,side+'Arm',[sign*.19,.07,0]),lower=bone(upper,side+'ForeArm',[sign*.28,-.04,0]),hand=bone(lower,side+'Hand',[sign*.25,0,0]);
  for(const [i,finger] of ['Thumb','Index','Middle','Ring','Pinky'].entries()){
   const f1=bone(hand,side+'Hand'+finger+'1',[sign*.055,0,(i-2)*.012]),f2=bone(f1,side+'Hand'+finger+'2',[sign*.028,0,0]);
   bone(f2,side+'Hand'+finger+'3',[sign*.023,0,0]);
  }
  const leg=bone(hips,side+'UpLeg',[sign*.09,-.04,0]),knee=bone(leg,side+'Leg',[0,-.43,0]),foot=bone(knee,side+'Foot',[0,-.42,0]);
  bone(foot,side+'ToeBase',[0,-.03,-.12]);
 }
 const q=angle=>new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),angle).toArray();
 const idle=new THREE.AnimationClip('idle',1,[new THREE.VectorKeyframeTrack('Hips.position',[0,.5,1],[0,.91,0,0,.92,0,0,.91,0]),new THREE.QuaternionKeyframeTrack('Spine.quaternion',[0,1],[...q(0),...q(.04)])]);
 const walk=new THREE.AnimationClip('walk',1,[new THREE.QuaternionKeyframeTrack('LeftUpLeg.quaternion',[0,.5,1],[...q(-.25),...q(.25),...q(-.25)]),new THREE.QuaternionKeyframeTrack('RightUpLeg.quaternion',[0,.5,1],[...q(.25),...q(-.25),...q(.25)])]);
 const plan=buildNpcGaitPlan(model,idle,walk);assert.ok(plan);
 const mixer=new THREE.AnimationMixer(model),actions={idle:mixer.clipAction(idle).play(),walk:mixer.clipAction(walk).play()};
 actions.idle.setEffectiveWeight(1);actions.walk.setEffectiveWeight(0).setEffectiveTimeScale(0);mixer.update(0);
 const r={model,pivot,mixer,actions,time:0,height:1.75,look:{model:{file:'test-rig.glb'}},gaitPlan:plan};
 root.userData={villageNpc:true,height:1,realistic:r};
 const rig=buildNpcPoseRig(root,plan);assert.ok(rig);
 return {root,plan,r,rig};
}
const poseActor=complexFixture(),poseWorker=new NpcGaitRuntime();
poseWorker.register('complex',serializeNpcGaitPlan(poseActor.plan,poseActor.rig));
for(const [i,overlay] of [
 {doActivity:true,activity:'repair',moving:false},
 {doActivity:true,activity:'talk',moving:false},
 {reaction:{age:.19,zone:'body',legs:['left-leg'],moving:true},moving:true},
 {seat:{kind:'sit',hip:.65},lookYaw:.28,moving:false},
 {weapon:'rifle',grips:{right:[0,0,0],left:[.012,.045,-.32]},moving:true},
 {weapon:'pistol',grips:{right:[0,0,0],left:null},moving:false},
 {defeat:{kneel:.73,reach:.38},moving:false}
].entries()){
 const {root,plan,r,rig}=poseActor,dt=.033;
 // Capture the base beneath the previous overlay without changing the
 // currently visible pose. A new complete result replaces it atomically.
 const params={...overlay,dt};
 const poseJob=captureNpcPoseRig(root,rig,params);
 const result=poseWorker.sample({index:i,key:'complex',state:gaitClock(r),dt,moving:params.moving,playback:1.1,poseJob});
 resetRoomAvatarPose(root);advanceVillageGait(r,dt,params.moving,1.1);
 if(params.defeat)applyVillageDefeatPose(root,params.defeat);
 else{
  if(params.seat||params.weapon)applyRoomAvatarPose(root,params.seat,params.seat?null:params.weapon,params.lookYaw||0);
  applyVillageNpcReaction(root,params.reaction||{});
  if(params.doActivity)applyVillageActivity(root,params.activity,params.moving,dt);
  if(params.weapon){
   const holder=new THREE.Object3D();root.add(holder);
   solveAvatarPropPose(root,{holder,grips:{right:new THREE.Vector3(...params.grips.right),left:params.grips.left?new THREE.Vector3(...params.grips.left):null}},params.weapon);
   assert.ok(holder.position.distanceTo(new THREE.Vector3(...result.overlay.prop.position))<2e-5,'worker grip translation matches original');
   assert.ok(holder.quaternion.angleTo(new THREE.Quaternion(...result.overlay.prop.quaternion))<2e-5,'worker grip rotation matches original');
   holder.removeFromParent();
  }
 }
 const expected=rig.nodes.map(n=>[...n.position.toArray(),...n.quaternion.toArray()]);
 resetRoomAvatarPose(root);
 let offset=0;for(const channel of plan.channels){channel.node[channel.property].fromArray(result.pose,offset);offset+=channel.size;}
 applyNpcPoseResult(root,rig,result.overlay);
 for(let j=0;j<rig.nodes.length;j++){
  const n=rig.nodes[j],p=expected[j];
  assert.ok(n.position.distanceTo(new THREE.Vector3(...p.slice(0,3)))<2e-5,'worker interaction position '+i+'/'+j);
  const angle=n.quaternion.clone().normalize().angleTo(new THREE.Quaternion(...p.slice(3)).normalize());
  assert.ok(angle<2e-5,'worker interaction rotation '+i+'/'+j+' '+n.name+' angle '+angle+' expected '+JSON.stringify(p.slice(3))+' actual '+JSON.stringify(n.quaternion.toArray()));
 }
 assert.ok(result.overlay.changed.length>0,'complex pose is not silently discarded');
}
console.log('Exact NPC repair, conversation, hit/limp, seat, weapon palm/finger IK and defeat overlays passed.');

// An interaction state edge never allows a queued old animation to undo
// the newly applied synchronous first pose.
{
 const actor=complexFixture(),messages=[],fake={postMessage:m=>messages.push(m),terminate(){}},client=new NpcGaitClient(()=>fake);
 fake.onmessage({data:{type:'ready'}});
 const params={key:'repair',doActivity:true,activity:'repair'};
 assert.equal(client.sample(actor.root,.033,false,params),false);
 assert.equal(client.sample(actor.root,.033,false,params),true);
 client.flush(performance.now());
 const request=messages.at(-1),worker=new NpcGaitRuntime(),registration=messages.find(m=>m.type==='register');
 worker.register(registration.key,registration.plan);
 const reply=worker.sample(request.jobs[0]);
 assert.equal(client.sample(actor.root,.033,false,{key:'hit',reaction:{age:.04,legs:[],moving:false}}),false);
 fake.onmessage({data:{type:'samples',id:request.id,samples:[reply],ms:1}});
 assert.equal(client.entries.get(actor.r).result,null,'late pose invalidated after hit');
 client.close();
}

// Runtime selection validates the original identity and falls back without
// touching collision metadata. No WebGL/GPU is required for this mock.
{
 const hash='a'.repeat(64),record={file:'house-a-png.glb',bytes:24,sha256:'b'.repeat(64),source_sha256:hash},variant={file:'house-a-ktx2.glb',fallback:record.file,bytes:24,sha256:hash};
 assert.equal(compressedModelVariant(record,[variant]),variant);
 assert.equal(compressedModelVariant(record,[{...variant,sha256:'c'.repeat(64)}]),null);
 const raw=new ArrayBuffer(24);new DataView(raw).setUint32(0,0x46546c67,true);
 const urls=[],fetcher=async url=>{urls.push(url);return {ok:true,arrayBuffer:async()=>raw};};
 const parse=async()=>({scene:new THREE.Group()});
 const compressed=await loadVerifiedModel('/assets/polyhaven/world-models/',record,[variant],{fetcher,loader:{parseAsync:parse},compressedLoader:{parseAsync:parse}});
 assert.equal(compressed.scene.userData.textureMode,'KTX2');
 assert.equal(urls.length,1);assert.match(urls[0],/house-a-ktx2/);
 urls.length=0;
 const fallback=await loadVerifiedModel('/assets/polyhaven/service-models/',record,[variant],{fetcher,loader:{parseAsync:parse},compressedLoader:{parseAsync:async()=>{throw Error('Unsupported texture');}}});
 assert.equal(fallback.scene.userData.textureMode,'PNG');
 assert.deepEqual(urls.map(url=>url.includes('-ktx2.glb')),[true,false]);
 // Downloads can finish concurrently. A queued file must not start a
 // second decode or inherit time already spent decoding the first one.
 let release,started;
 const hold=new Promise(resolve=>release=resolve),busy=new Promise(resolve=>started=resolve);
 const first=loadVerifiedModel('/assets/polyhaven/a/',record,[variant],{
  fetcher,loader:{parseAsync:parse},compressedLoader:{parseAsync:async()=>{started();await hold;return parse();}}
 });
 await busy;
 let parsed=false;
 const second=loadVerifiedModel('/assets/polyhaven/b/',record,[variant],{
  fetcher,loader:{parseAsync:parse},timeout:25,compressedLoader:{parseAsync:async()=>{parsed=true;return parse();}}
 });
 await new Promise(resolve=>setTimeout(resolve,50));
 assert.equal(parsed,false);
 release();
 for(const model of await Promise.all([first,second]))assert.equal(model.scene.userData.textureMode,'KTX2');
 // A worker response may be queued while a WebGL call blocks the UI.
 // The nominal timer runs first after the stall. It must leave the
 // already-finished response an opportunity to reach the application.
 const delayed=await loadVerifiedModel('/assets/polyhaven/stall/',record,[variant],{
  fetcher,loader:{parseAsync:parse},timeout:80,compressedLoader:{parseAsync:()=>new Promise(resolve=>{
   setTimeout(()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,110),0);
   setTimeout(()=>resolve(parse()),90);
  })}
 });
 assert.equal(delayed.scene.userData.textureMode,'KTX2');
 const hung=await loadVerifiedModel('/assets/polyhaven/c/',record,[variant],{
  fetcher,loader:{parseAsync:parse},timeout:25,compressedLoader:{parseAsync:()=>new Promise(()=>{})}
 });
 assert.equal(hung.scene.userData.textureMode,'PNG');
 const resumed=await loadVerifiedModel('/assets/polyhaven/d/',record,[variant],{
  fetcher,loader:{parseAsync:parse},compressedLoader:{parseAsync:parse}
 });
 assert.equal(resumed.scene.userData.textureMode,'KTX2');
}
console.log('World model compressed selection, original identity and PNG fallback passed.');
