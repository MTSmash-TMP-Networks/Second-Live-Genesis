// Keep the full exact collision scene in its existing owner. The prediction
// worker needs only a conservative neighbourhood around the confirmed car.
// Even at high speed the 200ms prediction horizon is covered by this grid;
// the worker refuses prediction outside the supplied coverage.
function localCollisionScene(rows,position){
 const p=rows.spatial;
 if(!p||p.version!==1||p.cellSize!==8||p.count!==rows.length||!p.cells||
    !Array.isArray(position)||!position.every(Number.isFinite))return null;
 const cx=Math.floor(position[0]/16)*2,cz=Math.floor(position[2]/16)*2;
 const x0=cx-3,x1=cx+4,z0=cz-3,z1=cz+4;
 const coverage=[x0*8,z0*8,(x1+1)*8,(z1+1)*8];
 const inside=b=>!b||b[0][0]+b[1][0]>=coverage[0]&&b[0][0]<=coverage[2]&&b[0][2]+b[1][2]>=coverage[1]&&b[0][2]<=coverage[3];
 const project=row=>{
  if(!row||row.collisionInactive||(row.hp??100)<=0||row.fallenFence||!inside(row.bounds))return null;
  if(Array.isArray(row.pieces)){
   const pieces=row.pieces.map(project).filter(Boolean);
   return pieces.length?{pieces}:null;
  }
  // These are the exact inputs used by PredictionObstacles and the prism
  // intersection routine. Do not copy render/repair metadata or textures.
  const out={};
  if(row.bounds)out.bounds=row.bounds;
  if(row.poly){out.poly=row.poly;out.axes=row.axes;}
  if(row.cell&&row.dims){out.cell=row.cell;out.dims=row.dims;}
  if(row.pose)out.pose={extent:row.pose.extent,p:row.pose.p};
  return out;
 };
 const local=[],cells={},mapping=new Map();
 for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){
  const key=x+':'+z,indices=[];
  for(const i of p.cells[key]||[]){
   if(!mapping.has(i)){
    const row=project(rows[i]);
    mapping.set(i,row?local.push(row)-1:-1);
   }
   const index=mapping.get(i);if(index>=0)indices.push(index);
  }
  if(indices.length)cells[key]=indices;
 }
 return {rows:local,spatial:{version:1,count:local.length,cellSize:8,cells,coverage}};
}

// The render loop never awaits a physics request. One outstanding request,
// latest usable result only, no unbounded per-frame queue.
export class VehiclePhysicsClient{
 constructor(create=()=>new Worker('/engine/vehicle-physics-worker.bundle.js',{type:'module',name:'Second Live physics'})){
  this.generation=0;this.sequence=0;this.pending=null;this.result=null;this.ready=false;this.error=null;this.started=performance.now();
  try{
   this.worker=create();
   this.worker.onmessage=({data})=>{
    if(data?.type==='ready'){this.ready=true;return;}
    if(data?.type==='error'){this.fail(data.message);return;}
    if(data?.type!=='frame'||data.id!==this.pending?.id)return;
    this.pending=null;
    this.stats=data;
    if(data.generation===this.generation)this.result=data;
   };
   this.worker.onerror=()=>this.fail('Physics-Worker nicht verfügbar');
   this.worker.onmessageerror=()=>this.fail('Ungültige Physics-Worker Antwort');
  }catch(e){this.fail(String(e?.message||e));}
 }
 invalidate(){this.generation++;this.result=null;}
 fail(message){this.close();this.error=String(message||'Physics-Worker Fehler');}
 close(){this.worker?.terminate();this.worker=null;this.ready=false;this.pending=null;this.result=null;}
 send(msg){if(!this.worker)return;try{this.worker.postMessage(msg);}catch(e){this.fail(e?.message||e);}}
 geometry(rows,position){
  const local=localCollisionScene(rows,position),p=rows.spatial;
  // Recentring the window of the same validated scene leaves the previous
  // swept pose valid. A different collision packet still retires all replies.
  if(!local||p!==this.geometrySource)this.invalidate();
  this.geometrySource=local?p:null;
  // Only the compact local rows cross postMessage. The original full-scene
  // path remains available when the authoritative spatial packet is absent.
  this.send({type:'geometry',...(local||{rows:rows.slice(),spatial:p?{version:p.version,count:p.count,cellSize:p.cellSize,cells:p.cells}:null})});
 }
 environment(terrain,roads,parking,courts){this.invalidate();this.send({type:'environment',terrain,roads,parking,courts});}
 snapshot(packet,received,rows){
  if(packet&&(!packet.state?.position?.every(Number.isFinite)||!Number.isFinite(packet.time)||packet.version!==1||packet.profile?.length!==6||!packet.handling))packet=null;
  const old=this.packet;
  if(old&&packet&&old.vehicleId===packet.vehicleId&&(packet.time<old.time||packet.time===old.time&&packet.ack<old.ack))return;
  if(!old&& !packet)return;
  const jump=old&&packet&&old.vehicleId===packet.vehicleId&&Math.hypot(...packet.state.position.map((v,i)=>v-old.state.position[i]))>12;
  if(!old||!packet||old.vehicleId!==packet.vehicleId||old.state?.spawnSeq!==packet.state?.spawnSeq||old.state?.impactSeq!==packet.state?.impactSeq||packet.time-old.time>.5||jump)this.invalidate();
  this.packet=packet;
  this.send({type:'snapshot',packet,received,rows});
 }
 input(vehicle,payload,now){
  // Identical render-frame input must not fill the worker message queue.
  const key=JSON.stringify([vehicle,payload?.drive,!!payload?.handbrake]),seq=payload?.driveSeq;
  const changed=key!==this.inputKey;
  if(!changed&&(!Number.isSafeInteger(seq)||seq===this.inputSeq))return;
  // A past pose remains valid during a steering edge. Discarding it for
  // one render would jump back to the delayed authoritative timeline.
  if(this.inputVehicle!==vehicle)this.invalidate();
  this.inputVehicle=vehicle;this.inputKey=key;this.inputSeq=seq;
  this.send({type:'input',vehicle,payload,now});
 }
 frame(now,vehicle){
  if(!this.worker)return null;
  if(!this.ready){if(now-this.started>4000)this.fail('Physics-Worker Startzeit überschritten');return null;}
  if(this.pending&&now-this.pending.at>1000){this.fail('Physics-Worker Antwort ausgeblieben');return null;}
  if(!this.pending){
   const id=++this.sequence;this.pending={id,at:now};
   this.send({type:'frame',id,generation:this.generation,vehicle,now});
  }
  const r=this.result;
  return r&&r.vehicle===vehicle&&r.generation===this.generation&&now-r.now>=0&&now-r.now<=90?r:null;
 }
}
