import {sameCollisionCell} from './world_collision_math.js';

// The 200 ms replay covers at most 6 m of forward travel at 30 m/s.
// Keep additional space for the vehicle body, turning and suspension.
// The worker also rejects any sweep leaving this exact 3D window.
export function predictionRegion(position){
 return Math.floor(position[0]/8)+':'+Math.floor((position[1]+2)/4)+':'+Math.floor(position[2]/8);
}
function localCollisionScene(rows,position){
 const p=rows.spatial;
 if(!p||p.version!==1||p.cellSize!==8||p.count!==rows.length||!p.cells||
    !Array.isArray(position)||position.length!==3||!position.every(Number.isFinite))return null;
 const x=Math.floor(position[0]/8)*8,z=Math.floor(position[2]/8)*8,y=Math.floor((position[1]+2)/4)*4;
 const x0=x-12,x1=x+20,z0=z-12,z1=z+20,y0=y-8,y1=y+8;
 const seen=new Set(),local=[];
 // Flatten only intersecting pieces. Transferring one buffer avoids
 // structured-cloning thousands of arrays when passing the hospital.
 // A leaf consists of six box values, vertex count, then (for prisms)
 // three axis indices and the polygon pairs. Preserve double precision.
 let data=new Float64Array(512),at=0;
 function project(row){
  if(!row||row.collisionInactive||(row.hp??100)<=0||row.fallenFence)return;
  const b=row.bounds?.[0],s=row.bounds?.[1];
  if(b&&(b[1]>y1||b[1]+s[1]<y0||b[0]>x1||b[0]+s[0]<x0||b[2]>z1||b[2]+s[2]<z0))return;
  if(Array.isArray(row.pieces)){for(const piece of row.pieces)project(piece);return;}
  // Match PredictionObstacles.flatten before the packed format drops flags.
  if(row.vehicleSurface===true)return;
  if(!b){
   if(row.cell&&row.dims)local.push({cell:row.cell,dims:row.dims});
   else if(row.pose)local.push({pose:{extent:row.pose.extent,p:row.pose.p}});
   return;
  }
  const n=row.poly?.length||0,required=at+7+(n?3+2*n:0);
  if(required>data.length){
   const next=new Float64Array(Math.max(required,data.length*2));next.set(data);data=next;
  }
  data.set(b,at);data.set(s,at+3);data[at+6]=n;at+=7;
  if(n){
   data.set(row.axes,at);at+=3;
   for(const point of row.poly){data[at++]=point[0];data[at++]=point[1];}
  }
 }
 for(let cx=Math.floor(x0/8);cx<=Math.floor(x1/8);cx++)for(let cz=Math.floor(z0/8);cz<=Math.floor(z1/8);cz++){
  for(const i of p.cells[cx+':'+cz]||[]){
   if(seen.has(i))continue;
   seen.add(i);project(rows[i]);
  }
 }
 return {rows:local,packed:data.subarray(0,at),coverage:[x0,z0,x1,z1,y0,y1]};
}

// The render loop never awaits a physics request. One outstanding request,
// two checked poses, no unbounded per-frame queue.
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
    if(data.generation===this.generation){this.previous=this.result;this.result=data;}
   };
   this.worker.onerror=()=>this.fail('Physics-Worker nicht verfügbar');
   this.worker.onmessageerror=()=>this.fail('Ungültige Physics-Worker Antwort');
  }catch(e){this.fail(String(e?.message||e));}
 }
 invalidate(){this.generation++;this.result=null;this.previous=null;}
 fail(message){this.close();this.error=String(message||'Physics-Worker Fehler');}
 close(){this.worker?.terminate();this.worker=null;this.ready=false;this.pending=null;this.invalidate();}
 send(msg,transfer=[]){if(!this.worker)return;try{this.worker.postMessage(msg,transfer);}catch(e){this.fail(e?.message||e);}}
 geometry(rows,position){
  const p=rows.spatial,previous=this.localRows;
  // Rebuilding the worker invalidates both checked poses for at least one
  // frame. Keep them if the entire local window is unchanged. In-place
  // changes (tree fall or regrowth) deliberately take the full path.
  if(previous&&previous!==rows&&p?.version===1&&p.cellSize===8&&p.count===rows.length&&
     p.cells&&position&&predictionRegion(position)===this.localRegion){
   const ix=Math.floor(position[0]/8),iz=Math.floor(position[2]/8);
   let same=true;
   for(let x=ix-2;x<=ix+2&&same;x++)for(let z=iz-2;z<=iz+2;z++){
    if(!sameCollisionCell(previous,rows,x+':'+z)){same=false;break;}
   }
   if(same){this.localRows=rows;this.geometrySource=p;return;}
  }
  const local=localCollisionScene(rows,position),region=local?predictionRegion(position):null;
  // Only moving the window of the same validated scene keeps checked poses.
  // A refresh in the same window can mean a mutable tree slot changed, even
  // when the index still has the same identity. Retire pending replies too.
  const recentered=local&&previous===rows&&p===this.geometrySource&&region!==this.localRegion;
  if(!recentered)this.invalidate();
  this.localRows=local?rows:null;
  this.localRegion=region;
  this.geometrySource=local?p:null;
  // Only the compact local rows cross postMessage. The original full-scene
  // path remains available when the authoritative spatial packet is absent.
  if(local)this.send({type:'geometry',...local},[local.packed.buffer]);
  else this.send({type:'geometry',rows:rows.slice(),spatial:p?{version:p.version,count:p.count,cellSize:p.cellSize,cells:p.cells}:null});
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
  const dt=now-this.frameAt;this.frameAt=now;
  if(dt>=4&&dt<=35)this.period=this.period?this.period+.12*(dt-this.period):dt;
  const r=this.result,p=this.previous;
  if(!r||r.vehicle!==vehicle||r.generation!==this.generation||now<r.now||now-r.now>90)return null;
  if(!this.period||!p?.pose||!r.pose||p.vehicle!==vehicle||p.blocked||r.blocked||r.now<=p.now||now-p.now>90)return r;
  // At road speed one late worker reply used to repeat a frame, then
  // double the distance on the next one. Reserve up to one display period
  // between checked samples. Never project beyond the newest swept pose.
  const a=p.pose,b=r.pose;
  const reserve=Math.min(1,Math.max(0,(Math.abs(a.speed)-8)/4));
  if(!reserve)return r;
  const t=(now-this.period*(1+reserve)-p.now)/(r.now-p.now);
  if(t>=1-1e-6)return r;
  if(t<=1e-6)return p;
  const yaw=Math.atan2(Math.sin(b.yaw-a.yaw),Math.cos(b.yaw-a.yaw));
  return {...r,blocked:false,pose:{...b,position:a.position.map((v,i)=>v+(b.position[i]-v)*t),
   yaw:a.yaw+yaw*t,speed:a.speed+(b.speed-a.speed)*t,
   pitch:(a.pitch||0)+((b.pitch||0)-(a.pitch||0))*t,roll:(a.roll||0)+((b.roll||0)-(a.roll||0))*t}};
 }
}
