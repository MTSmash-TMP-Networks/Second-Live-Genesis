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
function fixture({stallUpdates=false}={}){
 const clock={now:0},flags={focused:true,playing:true,hidden:false},sent=[],prediction=[],waiting=[];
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
   return stallUpdates&&data.action==='update'?new Promise(resolve=>waiting.push(()=>resolve(result))):Promise.resolve(result);
  },
  applyFreeSnapshot:(target,result)=>{target.driveAck=Math.max(target.driveAck,result.driveAck);target.lastOK=clock.now;},
  location:{reload(){assert.fail('unexpected session recovery in successful input fixture');}},
  $(){assert.fail('unexpected network error in successful input fixture');},
 };
 const game=build(environment);
 return {clock,flags,state,sent,prediction,keys:environment.keys,touch:environment.touchMove,game,
  async step(time){clock.now=time;game.freePoll();await flush();},
  async resolveSnapshots(){for(const resolve of waiting.splice(0))resolve();await flush();},
 };
}

// A snapshot already carries the held controls: no duplicate input heartbeat.
{
 const f=fixture();
 for(let time=0;time<2000;time+=5)await f.step(time);
 assert.equal(f.sent.filter(row=>row.action==='update').length,20,'held driving uses ten snapshots per second');
 assert.equal(f.sent.filter(row=>row.action==='drive_input').length,0,'snapshots renew the identical held input themselves');
 assert.deepEqual(f.sent.map(row=>row.at),Array.from({length:20},(_,i)=>i*100));
 assert.ok(f.sent.every(row=>row.drive[0]===1&&row.drive[1]===0));
 assert.equal(f.prediction.length,20,'each dispatched command also reaches local prediction');
}

// An analog stick changes more often than supported rendering. Coalesce to
// fresh commands, without exceeding the server's 40-message/s sustained budget.
{
 const f=fixture();f.keys.clear();
 for(let time=0;time<1000;time+=5){
  f.touch[0]=Math.sin(time/130)*.8;f.touch[1]=.7;
  await f.step(time);
 }
 const updates=f.sent.filter(row=>row.action==='update'),inputs=f.sent.filter(row=>row.action==='drive_input');
 assert.equal(updates.length,10);
 assert.ok(inputs.length>0&&inputs.length<=20,'changed analog input is coalesced to at most 20 Hz');
 assert.ok(f.sent.length<=30,'combined snapshot/input traffic remains within 30 messages per second');
 for(const [index,row] of f.sent.entries()){
  assert.equal(row.driveSeq,index+1,'drive sequence stays monotonic across both lanes');
  assert.equal(row.drive[1],Math.sin(row.at/130)*.8,'dispatch uses the newest analog position');
  assert.equal(row.drive[0],.7);
 }
}

// Braking and releasing movement are safety edges: they bypass the 50 ms
// analog coalescing window, but holding the resulting stop does not spam it.
for(const edge of ['brake','release','blur']){
 const f=fixture();await f.step(0);
 if(edge==='brake')f.keys.add('Space');
 else if(edge==='release')f.keys.delete('KeyW');
 else f.flags.focused=false;
 await f.step(10);
 const stop=f.sent.at(-1);
 assert.equal(stop.action,'drive_input',edge+' bypasses the snapshot wait');
 assert.equal(stop.at,10,edge+' is immediate inside 50 ms');
 assert.ok(stop.handbrake||stop.drive.every(value=>value===0),edge+' sends a stop command');
 await f.step(11);
 assert.equal(f.sent.length,2,edge+' is sent once at the edge');
}

// A delayed snapshot never blocks the small control lane; unchanged controls
// receive a 500 ms keepalive while that snapshot remains outstanding.
{
 const f=fixture({stallUpdates:true});await f.step(0);
 const pending=f.state.pending;assert.ok(pending);
 f.keys.add('KeyD');await f.step(50);
 assert.equal(f.sent.at(-1).action,'drive_input');
 assert.equal(f.state.pending,pending,'input does not replace the outstanding snapshot');
 assert.equal(f.state.controlPending,null,'small response completes independently');
 await f.step(549);assert.equal(f.sent.length,2);
 await f.step(550);assert.equal(f.sent.length,3);assert.equal(f.sent.at(-1).action,'drive_input');
 await f.step(1049);assert.equal(f.sent.length,3);
 await f.step(1050);assert.equal(f.sent.length,4);
 assert.equal(f.sent.filter(row=>row.action==='update').length,1,'no parallel full-snapshot buildup');
 assert.deepEqual(f.sent.slice(1).map(row=>row.at),[50,550,1050]);
 assert.ok(f.sent.slice(1).every(row=>row.drive[0]===1&&row.drive[1]===1));
 await f.resolveSnapshots();assert.equal(f.state.pending,null);
}

console.log('World input scheduling: 10 Hz held snapshots, bounded analog changes, immediate stop edges and independent 500 ms keepalives passed');
