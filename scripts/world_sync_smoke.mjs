import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const candidates=[new URL('../web/world-sync.js',import.meta.url),new URL('./world-sync.js',import.meta.url)];
const source=candidates.find(path=>existsSync(path));
assert.ok(source,'world-sync.js source available');
const {WorldSyncDecoder,WORLD_SYNC_SPARSE_FIELDS,restoreWorldGeometry}=await import('data:text/javascript;base64,'+Buffer.from(readFileSync(source,'utf8')).toString('base64'));

if(process.argv.includes('--fixtures')){
 const frames=JSON.parse(readFileSync(0,'utf8')),decoder=new WorldSyncDecoder();
 for(const {packet,expected} of frames){
  const snapshot=decoder.apply(packet);
  assert.deepEqual(decoder.state,expected);
  assert.equal(decoder.sequence,packet.seq);
  for(const [key,value] of Object.entries(snapshot))assert.deepEqual(value,expected[key]);
  for(const key of Object.keys(expected)){
   if(!WORLD_SYNC_SPARSE_FIELDS.has(key))assert.deepEqual(snapshot[key],expected[key]);
   else if(packet.full||decoder.changedKeys.has(key)||(key==='villageRoads'&&Object.hasOwn(snapshot,'scenery'))||(key==='terrainVisual'&&Object.hasOwn(snapshot,'terrain')))assert.deepEqual(snapshot[key],expected[key]);
   else assert.equal(Object.hasOwn(snapshot,key),false,'unchanged cached components do not rebuild');
  }
 }
 console.log(`World sync Python/JS interoperability: ${frames.length} snapshots reconstructed exactly`);
}else{
 {
  const decoder=new WorldSyncDecoder(),view={revision:1,sceneEpoch:3};
  const initial=decoder.apply({worldSync:1,seq:1,base:0,full:{...view,
   scenery:[{id:'home',kind:'house',roomDoors:{A:{open:false}}},{id:'tree',kind:'tree',hp:100}],
   sceneCollision:{epoch:3,buildings:[{id:'A',hp:100}]}}});
  const door=decoder.apply({worldSync:1,seq:2,base:1,delta:{set:{revision:2,sceneEpoch:4},
   objects:{sceneCollision:{set:{epoch:4}}},lists:{scenery:{key:'id',patch:[
    ['home',{objects:{roomDoors:{objects:{A:{set:{open:true}}}}}}]
   ]}}}},view);
  assert.ok(door.geometryUpdate.scenery&&!door.scenery);
  restoreWorldGeometry({...view,scenery:initial.scenery,collisionPacket:initial.sceneCollision},door);
  assert.deepEqual(door.scenery,decoder.state.scenery);assert.deepEqual(door.doorUpdates,['home']);
  assert.equal(door.scenery[1],initial.scenery[1]);assert.equal(initial.scenery[0].roomDoors.A.open,false);
 }
 {
  const decoder=new WorldSyncDecoder(),rows=Array.from({length:256},(_,id)=>({id,hp:100}));
  const full=decoder.apply({worldSync:1,seq:1,base:0,full:{rows,npcs:[{slot:-1,motionTrail:[[1,0,0,0,0,0],[2,0,0,0,0,0]]}]}});
  const update=patch=>decoder.apply({worldSync:1,seq:decoder.sequence+1,base:decoder.sequence,delta:{lists:{rows:{key:'id',patch}}}});
  const changed=update([[220,{set:{hp:0}}]]);
  const restored=update([[220,{set:{hp:100}}]]);
  assert.equal(full.rows[220].hp,100);assert.equal(changed.rows[220].hp,0);assert.equal(restored.rows[220].hp,100);
  assert.equal(restored.rows[43],full.rows[43]);
  for(const patch of [[[220,{set:{id:5}}]],[[999,{}]],[[1,{}],[1,{}]]]){
   assert.throws(()=>update(patch),error=>error.resync);
  }
  for(const change of [{trail:[-1,[]]},{trail:[0,[[1,2]]]},{trail:[3,[]]},{trail:[0,[]],set:{motionTrail:[]}}]){
   assert.throws(()=>decoder.apply({worldSync:1,seq:4,base:3,delta:{lists:{npcs:{key:'slot',patch:[[-1,change]]}}}}),error=>error.resync);
   assert.equal(decoder.sequence,3);
  }
 }
 {
  const client=new WorldSyncDecoder(),view={revision:1,sceneEpoch:2};
  const initial=client.apply({worldSync:1,seq:1,base:0,full:{...view,
   scenery:[{id:'oak',kind:'tree',hp:100},{id:'house',hp:100}],villageRoads:[],
   sceneCollision:{epoch:2,treeSlots:1,buildings:[{id:'leaf',hp:100}]},hospital:{open:false}}});
  const hit=client.apply({worldSync:1,seq:2,base:1,delta:{set:{revision:2},
   lists:{scenery:{key:'id',patch:[['oak',{set:{hp:0,fallYaw:0,clearStump:true}}]]}}}},view);
  assert.deepEqual(hit.treeUpdates,[{id:'oak',kind:'tree',hp:0,fallYaw:0,clearStump:true}]);
  assert.equal(hit.scenery,undefined);
  assert.equal(initial.scenery[0].hp,100);
  const current={revision:2,sceneEpoch:2,collisionPacket:initial.sceneCollision,hospital:initial.hospital};
  const door=client.apply({worldSync:1,seq:3,base:2,delta:{set:{revision:3,sceneEpoch:3},objects:{
   hospital:{set:{open:true}},sceneCollision:{set:{epoch:3},
    lists:{buildings:{key:'id',patch:[['leaf',{set:{hp:0,collisionInactive:true}}]]}}}}}},current);
  assert.ok(door.geometryUpdate&&!door.sceneCollision&&!door.hospital);
  assert.throws(()=>restoreWorldGeometry({...current,revision:1},door),error=>error.resync);
  restoreWorldGeometry(current,door);
  assert.deepEqual(door.sceneCollision,client.state.sceneCollision);
  assert.deepEqual(door.hospital,client.state.hospital);
  assert.equal(initial.sceneCollision.buildings[0].hp,100);
  assert.equal(initial.hospital.open,false);
  const recovered=client.apply({worldSync:1,seq:4,base:3,delta:{}},current);
  assert.deepEqual(recovered.sceneCollision,door.sceneCollision);
  assert.equal(recovered.scenery[0].hp,0);
  const mixed=client.apply({worldSync:1,seq:5,base:4,delta:{set:{revision:4},
   lists:{scenery:{key:'id',patch:[['oak',{set:{hp:100}}],['house',{set:{hp:50}}]]}}}},
   {revision:3,sceneEpoch:3});
  assert.equal(mixed.treeUpdates,undefined);
  assert.deepEqual(mixed.scenery,client.state.scenery);
  assert.deepEqual(mixed.villageRoads,[]);
 }
 const decoder=new WorldSyncDecoder();
 assert.throws(()=>decoder.apply({worldSync:1,seq:1,base:0,delta:{}}),error=>error.resync===true);
 const full={worldSync:1,seq:1,base:0,full:{revision:1,scenery:[{id:'house',hp:100}],villageRoads:[{id:'street'}],terrain:{seed:1},terrainVisual:{color:'grass'},npcs:[{slot:1,hp:100,weapon:'rifle'}],notice:'joined',corrected:true}};
 const initial=decoder.apply(full);
 assert.deepEqual(initial,full.full);
 full.full.npcs[0].hp=0;
 assert.equal(decoder.state.npcs[0].hp,100,'decoder baseline is detached from incoming message');
 const next=decoder.apply({worldSync:1,seq:2,base:1,delta:{set:{notice:'',corrected:false},lists:{npcs:{key:'slot',patch:[[1,{set:{hp:80,weapon:null}}]],set:[{slot:2,hp:100}],order:[2,1]}}}});
 assert.deepEqual(next.npcs,[{slot:2,hp:100},{slot:1,hp:80,weapon:null}]);
 assert.equal(next.notice,'');assert.equal(next.corrected,false);assert.equal(Object.hasOwn(next,'scenery'),false);
 assert.equal(decoder.state.scenery[0].hp,100);assert.equal(initial.npcs[0].hp,100,'copy-on-write leaves past snapshots stable');
 assert.equal(decoder.apply({worldSync:1,seq:1,base:0,full:{npcs:[]}}),null,'late full snapshot cannot roll state back');
 const before=JSON.stringify(decoder.state);
 for(const delta of [
  {objects:{absent:{set:{hp:1}}}},
  {lists:{npcs:{key:'slot',patch:[[99,{set:{hp:1}}]]}}},
  {lists:{npcs:{key:'slot',order:[1,1]}}},
  {lists:{npcs:{key:'slot',patch:[[1,{set:{slot:9}}]]}}},
  {set:{revision:2},remove:['revision']},
  {set:{position:[Infinity,0,0]}},
 ]){
  assert.throws(()=>decoder.apply({worldSync:1,seq:3,base:2,delta}),error=>error.resync===true);
  assert.equal(decoder.sequence,2);assert.equal(JSON.stringify(decoder.state),before,'invalid patch is atomic');
 }
 assert.throws(()=>decoder.apply({worldSync:1,seq:4,base:3,delta:{}}),error=>error.resync===true);
 const resynced=decoder.apply({worldSync:1,seq:5,base:0,full:{revision:2,npcs:[],scenery:[],notice:'',corrected:false}});
 assert.deepEqual(resynced.npcs,[]);assert.ok(Object.hasOwn(resynced,'scenery'));
 decoder.reset();assert.equal(decoder.sequence,0);assert.equal(decoder.state,null);
 const poison=JSON.parse('{"worldSync":1,"seq":1,"base":0,"full":{"__proto__":{"polluted":true},"safe":1}}');
 decoder.apply(poison);assert.equal({}.polluted,undefined);assert.equal(decoder.state.__proto__.polluted,true);
 decoder.apply(JSON.parse('{"worldSync":1,"seq":2,"base":1,"delta":{"objects":{"__proto__":{"set":{"polluted":false}}}}}'));
 assert.equal({}.polluted,undefined);assert.equal(decoder.state.__proto__.polluted,false);
 const grouped=new WorldSyncDecoder();grouped.apply(full);
 const damaged=grouped.apply({worldSync:1,seq:2,base:1,delta:{set:{revision:2},lists:{scenery:{key:'id',patch:[['house',{set:{hp:70}}]]}}}});
 assert.deepEqual(damaged.villageRoads,[{id:'street'}],'building damage retains cached road companion');
 assert.equal(grouped.changedKeys.has('villageRoads'),false,'cached companion was not resent');
 const terrain=grouped.apply({worldSync:1,seq:3,base:2,delta:{objects:{terrain:{set:{seed:2}}}}});
 assert.deepEqual(terrain.terrainVisual,{color:'grass'},'terrain update retains cached visual companion');
 console.log('World sync decoder: exact state, recovery, ordering, atomic validation and sparse scene delivery passed');
}
