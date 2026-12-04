import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const candidates=[new URL('../web/world-sync.js',import.meta.url),new URL('./world-sync.js',import.meta.url)];
const source=candidates.find(path=>existsSync(path));
assert.ok(source,'world-sync.js source available');
const {WorldSyncDecoder,WORLD_SYNC_SPARSE_FIELDS}=await import('data:text/javascript;base64,'+Buffer.from(readFileSync(source,'utf8')).toString('base64'));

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
