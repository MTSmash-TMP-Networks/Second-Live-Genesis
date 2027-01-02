// Lossless decoder for world_sync.py. State belongs to one connection/lease.
// Reconstructed values are immutable application data, as with HTTP snapshots.
export const WORLD_SYNC_VERSION=1;
export const WORLD_SYNC_SPARSE_FIELDS=new Set([
 'terrain','terrainVisual','groundBlasts','sceneCollision','streetObjects','serviceStation',
 'hospital','impacts','scenery','villageRoads','townGrowth','annexes','residentialParking','blocks',
]);
const own=(value,key)=>Object.hasOwn(value,key);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const identity=value=>typeof value==='string'||Number.isSafeInteger(value);
const put=(target,key,value)=>{
 if(key==='__proto__')Object.defineProperty(target,key,{value,writable:true,enumerable:true,configurable:true});
 else target[key]=value;
};
function invalid(message){const error=Error('World sync: '+message);error.resync=true;error.code='WORLD_SYNC_RESYNC';throw error;}
function copy(value,depth=0){
 if(depth>64)invalid('state nesting exceeds limit');
 if(value===null||typeof value==='string'||typeof value==='boolean')return value;
 if(typeof value==='number'){if(!Number.isFinite(value))invalid('non-finite state value');return value;}
 if(Array.isArray(value))return value.map(item=>copy(item,depth+1));
 if(!object(value))invalid('invalid state value');
 const result={};for(const [key,item] of Object.entries(value))put(result,key,copy(item,depth+1));return result;
}
function keysOnly(value,allowed){
 if(!object(value)||Object.keys(value).some(key=>!allowed.includes(key)))invalid('invalid patch shape');
}
function indexed(rows,key,positions=false){
 if(!Array.isArray(rows))invalid('list target is absent');
 const result=new Map();
 for(const row of rows){
  if(!object(row)||!own(row,key)||!identity(row[key])||result.has(row[key]))invalid('invalid entity identity');
  result.set(row[key],positions?result.size:row);
 }
 return result;
}
// A geometry-only patch keeps every entity ID and slot. The decoder and
// the rendering thread each own immutable baselines, possibly of different
// ages. Share only the position map, never mutable rows across those lists.
const stableSlots=new WeakMap();
function listPatch(before,patch,depth){
 keysOnly(patch,['key','set','patch','remove','order']);
 if(patch.key!=='id'&&patch.key!=='slot')invalid('invalid entity key');
 const sparse=Array.isArray(before)&&before.length>=128&&patch.key==='id'&&own(patch,'patch')&&
  !own(patch,'order')&&!own(patch,'set')&&!own(patch,'remove');
 const rows=sparse?stableSlots.get(before)||indexed(before,patch.key,true):indexed(before,patch.key);
 const touched=new Set(),updated=sparse?before.slice():null;
 const touch=id=>{if(!identity(id)||touched.has(id))invalid('duplicate entity operation');touched.add(id);};
 if(own(patch,'remove')){
  if(!Array.isArray(patch.remove))invalid('invalid entity removals');
  for(const id of patch.remove){touch(id);if(!rows.delete(id))invalid('missing removed entity');}
 }
 if(own(patch,'patch')){
  if(!Array.isArray(patch.patch))invalid('invalid entity updates');
  for(const pair of patch.patch){
   if(!Array.isArray(pair)||pair.length!==2)invalid('invalid entity update');
   const [id,delta]=pair;touch(id);if(!rows.has(id))invalid('missing updated entity');
   const target=rows.get(id),row=objectPatch(sparse?before[target]:target,delta,depth+1);
   if(row[patch.key]!==id)invalid('entity identity changed');
   if(sparse)updated[target]=row;else rows.set(id,row);
  }
  if(sparse){stableSlots.set(updated,rows);return updated;}
 }
 if(own(patch,'set')){
  if(!Array.isArray(patch.set))invalid('invalid entity additions');
  for(const row of patch.set){
   if(!object(row)||!own(row,patch.key))invalid('missing added entity identity');
   const id=row[patch.key];touch(id);if(rows.has(id))invalid('existing added entity');rows.set(id,copy(row,depth+1));
  }
 }
 if(!own(patch,'order'))return [...rows.values()];
 if(!Array.isArray(patch.order)||patch.order.length!==rows.size)invalid('invalid entity order');
 const seen=new Set(),result=[];
 for(const id of patch.order){
  if(!identity(id)||seen.has(id)||!rows.has(id))invalid('invalid entity order');
  seen.add(id);result.push(rows.get(id));
 }
 return result;
}
function objectPatch(before,patch,depth=0){
 if(depth>64)invalid('patch nesting exceeds limit');
 if(!object(before))invalid('object target is absent');
 keysOnly(patch,['set','remove','objects','lists','trail']);
 const result={...before},touched=new Set();
 const touch=key=>{if(typeof key!=='string'||touched.has(key))invalid('duplicate field operation');touched.add(key);};
 if(own(patch,'trail')){
  touch('motionTrail');
  if(!Array.isArray(patch.trail)||patch.trail.length!==2)invalid('invalid motion update');
  const [drop,added]=patch.trail,old=before.motionTrail;
  if(!Array.isArray(old)||old.length>32||!Number.isInteger(drop)||drop<0||drop>old.length-2||
     !Array.isArray(added)||old.length-drop+added.length>32)invalid('invalid motion window');
  const next=old.slice(drop).concat(added);
  if(!next.every(row=>Array.isArray(row)&&row.length===6&&row.every(Number.isFinite)))invalid('invalid motion sample');
  result.motionTrail=old.slice(drop).concat(copy(added,depth+1));
 }
 if(own(patch,'remove')){
  if(!Array.isArray(patch.remove))invalid('invalid field removals');
  for(const key of patch.remove){touch(key);if(!own(result,key))invalid('missing removed field');delete result[key];}
 }
 if(own(patch,'set')){
  if(!object(patch.set))invalid('invalid field replacements');
  for(const [key,value] of Object.entries(patch.set)){touch(key);put(result,key,copy(value,depth+1));}
 }
 if(own(patch,'objects')){
  if(!object(patch.objects))invalid('invalid nested objects');
  for(const [key,value] of Object.entries(patch.objects)){
   touch(key);if(!own(result,key))invalid('missing nested object');put(result,key,objectPatch(result[key],value,depth+1));
  }
 }
 if(own(patch,'lists')){
  if(!object(patch.lists))invalid('invalid nested lists');
  for(const [key,value] of Object.entries(patch.lists)){
   touch(key);if(!own(result,key))invalid('missing nested list');put(result,key,listPatch(result[key],value,depth+1));
  }
 }
 return result;
}

// The worker already owns the complete reconstructed baseline. When only
// tree health and fall times changed, avoid cloning the whole construction
// site and every house back onto the browser's rendering thread.
function changedTrees(before,after,changed){
 if(after.sceneEpoch!==before.sceneEpoch||!Number.isSafeInteger(after.sceneCollision?.treeSlots)||
    changed.has('sceneCollision')||changed.has('blocks')||changed.has('villageRoads')||
    !Array.isArray(before.scenery)||!Array.isArray(after.scenery)||before.scenery.length!==after.scenery.length)return null;
 const trees=[];
 for(let i=0;i<after.scenery.length;i++){
  const a=before.scenery[i],b=after.scenery[i];
  if(a===b)continue;
  if(a?.kind!=='tree'||b?.kind!=='tree'||a.id!==b.id||!Number.isFinite(b.hp))return null;
  for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
   if(a[key]!==b[key]&&!['hp','fallAt','fallAge','fallYaw','clearStump'].includes(key))return null;
  }
  trees.push(b);
 }
 return trees.length?trees:null;
}

// Only send the validated door/part delta across the worker boundary. Apply
// it against the renderer's matching baseline without modifying the old one.
export function restoreWorldGeometry(view,snapshot){
 const patch=snapshot.geometryUpdate;
 if(!patch)return;
 if(view?.revision!==patch.revision||view.collisionPacket?.epoch!==patch.sceneEpoch)invalid('geometry baseline changed');
 if(patch.sceneCollision)snapshot.sceneCollision=objectPatch(view.collisionPacket,patch.sceneCollision);
 if(patch.hospital)snapshot.hospital=objectPatch(view.hospital,patch.hospital);
 if(patch.scenery){
  snapshot.scenery=listPatch(view.scenery,patch.scenery,1);
  snapshot.doorUpdates=patch.scenery.patch.map(([id])=>id);
 }
 delete snapshot.geometryUpdate;
}

export class WorldSyncDecoder{
 constructor(){this.reset();}
 reset(){this.sequence=0;this.state=null;this.changedKeys=new Set();}
 apply(envelope,view=null){
  if(!object(envelope)||envelope.worldSync!==WORLD_SYNC_VERSION||!Number.isSafeInteger(envelope.seq)||envelope.seq<1)invalid('unsupported envelope');
  // A delayed duplicate does not roll back a later authoritative snapshot.
  if(envelope.seq<=this.sequence)return null;
  const full=own(envelope,'full');
  if(full===own(envelope,'delta'))invalid('expected exactly one state payload');
  let state,changed;
  if(full){
   if(envelope.base!==0||!object(envelope.full))invalid('invalid full state');
   state=copy(envelope.full);changed=new Set(Object.keys(state));
  }else{
   if(!this.state||envelope.base!==this.sequence||envelope.seq!==this.sequence+1)invalid('baseline mismatch');
   state=objectPatch(this.state,envelope.delta);
   changed=new Set([
    ...Object.keys(envelope.delta.set||{}),...(envelope.delta.remove||[]),
    ...Object.keys(envelope.delta.objects||{}),...Object.keys(envelope.delta.lists||{}),
   ]);
  }
  // Publish only after the entire patch validated. A malformed message keeps
  // the previous baseline and acknowledgement intact for an explicit resync.
  const previous=this.state;
  const aligned=!full&&view&&view.revision===previous.revision&&view.sceneEpoch===previous.sceneEpoch;
  const trees=aligned&&changed.has('scenery')?changedTrees(previous,state,changed):null;
  this.state=state;this.sequence=envelope.seq;this.changedKeys=changed;
  const snapshot={...state};
  if(!full)for(const key of WORLD_SYNC_SPARSE_FIELDS)if(!changed.has(key))delete snapshot[key];
  if(aligned){
   // A moving door must not clone the construction site and every house
   // profile onto the main thread. Mixed edits use the complete snapshot.
   const scenery=envelope.delta.lists?.scenery;
   if(scenery?.key==='id'&&scenery.patch?.length&&Object.keys(scenery).length===2&&
      !changed.has('villageRoads')&&scenery.patch.every(([id,change])=>
       Object.keys(change).length===1&&change.objects&&Object.keys(change.objects).every(k=>k==='door'||k==='roomDoors')&&
       state.scenery.some(row=>row.id===id&&(row.kind==='house'||row.kind==='shop')))){
    snapshot.geometryUpdate={revision:view.revision,sceneEpoch:view.sceneEpoch,scenery};
    delete snapshot.scenery;
   }
   for(const key of ['sceneCollision','hospital']){
    const patch=envelope.delta.objects?.[key];
    if(!patch)continue;
    snapshot.geometryUpdate??={revision:view.revision,sceneEpoch:view.sceneEpoch};
    snapshot.geometryUpdate[key]=patch;
    delete snapshot[key];
   }
  }else if(view&&!full){
   // A previous reply may have been discarded after a faster shot ACK.
   // Resupply the worker's current baseline before sending local edits again.
   for(const key of WORLD_SYNC_SPARSE_FIELDS)if(key!=='terrain'&&key!=='terrainVisual'&&own(state,key))snapshot[key]=state[key];
  }
  // These renderer APIs consume a pair from one authoritative revision. Supply
  // the cached companion locally; it did not need to cross the network again.
  if(trees){delete snapshot.scenery;snapshot.treeUpdates=trees;}
  else if(own(snapshot,'scenery')&&own(state,'villageRoads'))snapshot.villageRoads=state.villageRoads;
  if(own(snapshot,'terrain')){
   if(own(state,'terrainVisual'))snapshot.terrainVisual=state.terrainVisual;
   if(own(state,'groundBlasts'))snapshot.groundBlasts=state.groundBlasts;
  }
  return snapshot;
 }
}
