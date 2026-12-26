// Exercise the real game scheduling/input functions with a deterministic clock.
// No server, renderer, sleeps or second copy of the input implementation.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const candidates=[new URL('../web/game.js',import.meta.url),new URL('./game.js',import.meta.url)];
const path=candidates.find(file=>existsSync(file));
assert.ok(path,'game.js available in checkout or flattened Docker build');
const source=readFileSync(path,'utf8');
const between=(start,end)=>{
 const first=source.indexOf(start),last=source.indexOf(end,first+start.length);
 assert.ok(first>=0&&last>first,'actual game function section: '+start);
 return source.slice(first,last);
};
const functions=[
 between('function freeDriveInput(){','async function freeVehicleAction('),
 between('function freePoll(){','async function freeEdit('),
 between('function freeControlInterval(','const framePacer='),
].join('\n');
const build=new Function('environment',`
 const {performance,document,canPlay,keys,touchMove,freeState,freeRequest,freeView,
        applyFreeSnapshot,player,location,$}=environment;
 const lobbyTransition=false,studioOpen=false,equipped=null;
 const FREE_LAYOUT={pollMilliseconds:250,leaseSeconds:20};
 ${functions}
 return {freeDriveInput,freeDriveCommand,freeControlPoll,freePoll,
         freeControlInterval,freeSnapshotInterval};
`);
const flush=async()=>{for(let i=0;i<6;i++)await Promise.resolve();};
function fixture({stallUpdates=false,stallInputs=false}={}){
 const clock={now:0},flags={focused:true,playing:true,hidden:false},sent=[],prediction=[],waiting=[],controls=[];
 const state={vehicle:'car-1',vehicleRole:'driver',lease:'test-lease',life:1,revision:1,
  driveSeq:0,driveAck:0,lastOK:0,pending:null,editing:false};
 const environment={
  performance:{now:()=>clock.now},document:{get hidden(){return flags.hidden;},hasFocus:()=>flags.focused},
  canPlay:()=>flags.playing,keys:new Set(['KeyW']),touchMove:[0,0],freeState:state,
  player:{x:0,y:0,z:0,yaw:0,stance:'walk'},
  freeView:{traffic:{setDriveInput:(vehicle,command,time)=>prediction.push({vehicle,command,time})}},
  freeRequest:data=>{
   sent.push({at:clock.now,...structuredClone(data)});
   const result={driveAck:data.driveSeq??0};
   if(stallUpdates&&data.action==='observe')return new Promise(resolve=>waiting.push(()=>resolve(result)));
   if(stallInputs&&data.action==='drive_input')return new Promise(resolve=>controls.push(()=>resolve(result)));
   return Promise.resolve(result);
  },
  applyFreeSnapshot:(target,result)=>{target.driveAck=Math.max(target.driveAck,result.driveAck);target.lastOK=clock.now;},
  location:{reload(){assert.fail('unexpected session recovery in successful input fixture');}},
  $(){assert.fail('unexpected network error in successful input fixture');},
 };
 const game=build(environment);
 return {clock,flags,state,sent,prediction,keys:environment.keys,touch:environment.touchMove,game,
  async step(time){clock.now=time;game.freePoll();await flush();},
  async resolveSnapshots(){for(const resolve of waiting.splice(0))resolve();await flush();},
  async resolveInputs(){for(const resolve of controls.splice(0))resolve();await flush();},
 };
}

// Driving controls and full snapshots are independent. Scenery replies never
// carry a duplicate input, advance its sequence, or renew the control lease.
{
 const f=fixture();
 for(let time=0;time<2000;time+=5)await f.step(time);
 const snapshots=f.sent.filter(row=>row.action==='observe'),inputs=f.sent.filter(row=>row.action==='drive_input');
 assert.equal(snapshots.length,20,'held driving uses ten read-only snapshots per second');
 assert.equal(inputs.length,10,'independent held input is refreshed every 200ms');
 assert.deepEqual(snapshots.map(row=>row.at),Array.from({length:20},(_,i)=>i*100));
 assert.deepEqual(inputs.map(row=>row.at),Array.from({length:10},(_,i)=>i*200));
 assert.ok(snapshots.every(row=>!Object.hasOwn(row,'drive')&&!Object.hasOwn(row,'driveSeq')&&!Object.hasOwn(row,'position')),'observing cannot overwrite a driving command or player position');
 assert.ok(inputs.every((row,i)=>row.drive[0]===1&&row.drive[1]===0&&row.driveSeq===i+1));
 assert.equal(f.prediction.filter(row=>Number.isSafeInteger(row.command.driveSeq)).length,10,'only dispatched commands advance local prediction sequence');
}

// An analog stick changes more often than supported rendering. Coalesce to
// fresh commands, without exceeding the server's 40-message/s sustained budget.
{
 const f=fixture();f.keys.clear();
 for(let time=0;time<1000;time+=5){
  f.touch[0]=Math.sin(time/130)*.8;f.touch[1]=.7;
  await f.step(time);
 }
 const updates=f.sent.filter(row=>row.action==='observe'),inputs=f.sent.filter(row=>row.action==='drive_input');
 assert.equal(updates.length,10);
 assert.equal(inputs.length,20,'changed analog input is coalesced to at most 20 Hz');
 assert.equal(f.sent.length,30,'combined snapshot/input traffic remains within 30 messages per second');
 for(const [index,row] of inputs.entries()){
  assert.equal(row.driveSeq,index+1,'drive sequence stays monotonic on the control lane');
  assert.equal(row.drive[1],Math.sin(row.at/130)*.8,'dispatch uses the newest analog position');
  assert.equal(row.drive[0],.7);
 }
}

// Braking and throttle release bypass the 50ms analog window, including a
// release while still steering and applying the brake after already coasting.
for(const edge of ['brake','release','release-turning','brake-coasting','blur','hidden']){
 const f=fixture();
 if(edge==='release-turning')f.keys.add('KeyD');
 if(edge==='brake-coasting')f.keys.clear();
 await f.step(0);
 if(edge==='brake'||edge==='brake-coasting')f.keys.add('Space');
 else if(edge==='release'||edge==='release-turning')f.keys.delete('KeyW');
 else if(edge==='hidden')f.flags.hidden=true;
 else f.flags.focused=false;
 await f.step(10);
 const stop=f.sent.at(-1);
 assert.equal(stop.action,'drive_input',edge+' bypasses the snapshot wait');
 assert.equal(stop.at,10,edge+' is immediate inside 50 ms');
 assert.ok(stop.handbrake||stop.drive[0]===0,edge+' sends a stop command');
 await f.step(11);
 assert.equal(f.sent.length,3,edge+' is sent once at the edge');
}

// A delayed world response never blocks steering, braking or unchanged-input
// renewals. It also must not cause parallel full-world requests to accumulate.
{
 const f=fixture({stallUpdates:true});await f.step(0);
 const pending=f.state.pending;assert.ok(pending);
 f.keys.add('KeyD');await f.step(50);
 assert.equal(f.sent.at(-1).action,'drive_input');
 assert.equal(f.state.pending,pending,'input does not replace the outstanding snapshot');
 assert.equal(f.state.controlPending,null,'small response completes independently');
 await f.step(249);assert.equal(f.sent.length,3);
 await f.step(250);assert.equal(f.sent.length,4);assert.equal(f.sent.at(-1).action,'drive_input');
 await f.step(449);assert.equal(f.sent.length,4);
 await f.step(450);assert.equal(f.sent.length,5);
 assert.equal(f.sent.filter(row=>row.action==='observe').length,1,'no parallel full-snapshot buildup');
 assert.deepEqual(f.sent.filter(row=>row.action==='drive_input').map(row=>row.at),[0,50,250,450]);
 await f.resolveSnapshots();assert.equal(f.state.pending,null);
}

// A pending input acknowledgement cannot stall local steering/brake response.
// Once the wire becomes free, dispatch only the newest controls, no backlog.
{
 const f=fixture({stallInputs:true});await f.step(0);
 const pending=f.state.controlPending;assert.ok(pending);
 f.keys.add('KeyD');await f.step(10);
 assert.equal(f.prediction.at(-1).time,10);
 assert.deepEqual(f.prediction.at(-1).command.drive,[1,1],'local steering immediately follows the key edge');
 f.keys.delete('KeyW');f.keys.add('Space');await f.step(20);
 assert.equal(f.prediction.at(-1).command.handbrake,true,'local brake immediately follows the key edge');
 assert.equal(f.state.controlPending,pending);
 assert.equal(f.sent.filter(row=>row.action==='drive_input').length,1,'no unbounded control queue');
 await f.resolveInputs();await f.step(25);
 const latest=f.sent.at(-1);assert.equal(latest.action,'drive_input');
 assert.deepEqual(latest.drive,[0,1]);assert.equal(latest.handbrake,true);
 assert.equal(latest.driveSeq,2,'coalesced local previews do not consume wire sequences');
 await f.resolveInputs();await f.step(30);
 assert.equal(f.sent.filter(row=>row.action==='drive_input').length,2,'stale steering-only command is never replayed');
}

// A tap that ends behind an in-flight turn is coalesced once. The horn
// never renews an old steering vector and cannot replay after a long stall.
for(const delay of [220,800]){
 const f=fixture({stallInputs:true});await f.step(0);
 f.state.hornInput={};f.state.hornTapUntil=355;await f.step(5);
 f.keys.add('KeyA');f.state.hornInput=null;await f.step(150);
 await f.resolveInputs();await f.step(delay);
 const last=f.sent.filter(row=>row.action==='drive_input').at(-1);
 assert.equal(last.horn,delay<355);assert.deepEqual(last.drive,[1,-1]);
 await f.resolveInputs();await f.step(delay+200);
 assert.equal(f.sent.filter(row=>row.action==='drive_input').at(-1).horn,false);
}

// Passengers never command the driver. A new vehicle/lifetime uses a fresh
// command even when the keys are identical; its globally monotonic sequence
// cannot be confused with an in-flight reply for the previous vehicle.
{
 const f=fixture();await f.step(0);
 f.state.vehicleRole='passenger';await f.step(200);
 assert.equal(f.sent.filter(row=>row.action==='drive_input').length,1);
 assert.equal(f.prediction.filter(row=>Number.isSafeInteger(row.command.driveSeq)).length,1);
 f.state.vehicle='car-2';f.state.life=2;f.state.vehicleRole='driver';await f.step(250);
 const last=f.sent.filter(row=>row.action==='drive_input').at(-1);
 assert.equal(last.vehicleId,'car-2');assert.equal(last.life,2);assert.equal(last.driveSeq,2);
}

console.log('World input scheduling: read-only 10 Hz snapshots, independent 200ms controls, bounded queues, immediate local input and safe release/ownership passed');

// Mid-air steering takes the regular update lane. No stale walk origin or
// aircraft throttle can move a pilot after leaving the seat.
{
 const f=fixture();
 Object.assign(f.state,{vehicle:null,vehicleRole:null,parachute:{age:.2,turn:0}});
 f.keys.add('KeyD');
 await f.step(0);await f.step(50);await f.step(100);
 assert.deepEqual(f.sent.map(m=>m.action),['update','update']);
 assert.deepEqual(f.sent[0].glide,[1,1]);
 assert.ok(f.sent.every(m=>!('position' in m||'drive' in m||'walkTrail' in m)));
 f.keys.clear();f.touch[0]=-.5;f.touch[1]=.7;
 await f.step(200);assert.deepEqual(f.sent.at(-1).glide,[.7,-.5]);
 f.flags.focused=false;
 await f.step(700);assert.deepEqual(f.sent.at(-1).glide,[0,0]);
}
console.log('Parachute keyboard and touch axes, 10 Hz updates and focus loss passed.');
