// Pure simulation math: no Three.js scene or WebGL objects.
import layout from './free_world_layout.json';
import {villagePrismOverlap} from './world_collision_math.js';
const WIDTH=1.95,LENGTH=4.8,HALF_W=WIDTH/2,HALF_L=LENGTH/2;
export const excavatorRow=r=>r?.kind==='excavator'&&r.assetModel==='construction-excavator';
export const serviceRow=r=>r?.id==='tow-service'||r?.id==='ambulance';
export const vehicleSize=r=>r?.collisionShape?.size||(excavatorRow(r)||serviceRow(r)?[r.width??(r.id==='ambulance'?2.25:2.5),r.height??2.65,r.length??(r.id==='ambulance'?4.8:6.6)]:[WIDTH,1.65,LENGTH]);
export const vehicleBase=r=>r?.collisionShape?.base??(excavatorRow(r)?-.07:.12);

function vehicleFootprint(row){
 const [w,,l]=vehicleSize(row),hull=row.collisionShape?.hull||[[-w/2,-l/2],[w/2,-l/2],[w/2,l/2],[-w/2,l/2]];
 const a=Math.cos(row.yaw),b=Math.sin(row.yaw),p=row.position;
 return hull.map(([x,z])=>[p[0]+x*a+z*b,p[2]-x*b+z*a]);
}
function convexOverlap(a,b){
 // Exact SAT projections without allocating four arrays for each edge.
 for(const poly of [a,b])for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],x=q[1]-p[1],z=p[0]-q[0],length=Math.hypot(x,z);
  if(length<1e-8)continue;
  let amin=Infinity,amax=-Infinity,bmin=Infinity,bmax=-Infinity;
  for(const p of a){const v=(p[0]*x+p[1]*z)/length;amin=Math.min(amin,v);amax=Math.max(amax,v);}
  for(const p of b){const v=(p[0]*x+p[1]*z)/length;bmin=Math.min(bmin,v);bmax=Math.max(bmax,v);}
  if(Math.min(amax-bmin,bmax-amin)<=1e-8)return false;
 }
 return true;
}
export const COLLISION_AXES=[[1,0,0],[0,1,0],[0,0,1]];
const WALKER_HULL=[[-.25,-.25],[.25,-.25],[.25,.25],[-.25,.25]];
const satDot3=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const satCross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const vehicleTilted=c=>!!c.bodyPhysics&&(Math.abs(c.pitch||0)>.001||Math.abs(c.roll||0)>.001);
export function collisionFrame(c){
 const [w,h,l]=vehicleSize(c),a=Math.cos(c.yaw),b=Math.sin(c.yaw),cp=Math.cos(c.pitch||0),sp=Math.sin(c.pitch||0),cr=Math.cos(c.roll||0),sr=Math.sin(c.roll||0);
 // Identical YXZ orientation and convex hull extrusion to free_traffic.py.
 const axes=[[a*cr+b*sp*sr,cp*sr,-b*cr+a*sp*sr],[-a*sr+b*sp*cr,cp*cr,b*sr+a*sp*cr],[b*cp,-sp,a*cp]];
 return {p:c.position,axes,hull:c.collisionShape?.hull||[[-w/2,-l/2],[w/2,-l/2],[w/2,l/2],[-w/2,l/2]],base:vehicleBase(c),height:h};
}
export function collisionSpan(f,n){
 const nx=satDot3(n,f.axes[0]),ny=satDot3(n,f.axes[1]),nz=satDot3(n,f.axes[2]),offset=satDot3(f.p,n);
 let lo=Infinity,hi=-Infinity;
 for(const [x,z] of f.hull){const v=nx*x+nz*z;lo=Math.min(lo,v);hi=Math.max(hi,v);}
 const u=ny*f.base,v=ny*(f.base+f.height);
 return [offset+lo+Math.min(u,v),offset+hi+Math.max(u,v)];
}
function collisionEdges(f){
 const [x,y,z]=f.axes,edges=[y],hull=f.hull;
 for(let i=0;i<hull.length;i++){
  const a=hull[i],b=hull[(i+1)%hull.length],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
  if(length<1e-8)continue;
  const e=x.map((v,j)=>(dx*v+dz*z[j])/length);
  if(!edges.some(v=>Math.abs(satDot3(v,e))>1-1e-9))edges.push(e);
 }
 return edges;
}
export function collisionOverlap(a,b){
 const separated=n=>{
  const length=Math.sqrt(satDot3(n,n));if(length<1e-8)return false;
  const A=collisionSpan(a,n),B=collisionSpan(b,n);
  return Math.min(A[1]-B[0],B[1]-A[0])<=1e-8*length;
 };
 if(COLLISION_AXES.some(separated))return false;
 const ae=collisionEdges(a),be=collisionEdges(b);
 for(const edges of [ae,be])if(separated(edges[0])||edges.slice(1).some(e=>separated(satCross3(edges[0],e))))return false;
 return !ae.some(u=>be.some(v=>separated(satCross3(u,v))));
}
export function vehicleBlocked(rows,x,y,z,height=1.6){
 for(const c of rows||[]){
  if(c.towed||!c.position)continue;
  const [w,h,l]=vehicleSize(c),base=c.position[1]+vehicleBase(c),dx=x-c.position[0],dz=z-c.position[2];
  if(vehicleTilted(c)){
   // Conservative rejection first; do not flatten a pitched/rolled car.
   const reach=Math.hypot(w,h,l)+Math.abs(vehicleBase(c))+.36;
   if(Math.abs(dx)>reach||Math.abs(dz)>reach||y+height<c.position[1]-reach||y>c.position[1]+reach)continue;
   if(collisionOverlap(collisionFrame(c),{p:[x,y+.015,z],axes:COLLISION_AXES,hull:WALKER_HULL,base:0,height:height-.015}))return true;
   continue;
  }
  if(y+height<=base||y+.015>=base+h||Math.abs(dx)>Math.hypot(w,l)/2+.36||Math.abs(dz)>Math.hypot(w,l)/2+.36)continue;
  // Same body rectangle and original footprint as the host.
  if(convexOverlap(vehicleFootprint(c),[[x-.25,z-.25],[x+.25,z-.25],[x+.25,z+.25],[x-.25,z+.25]]))return true;
 }
 return false;
}

export class PredictionObstacles{
 constructor(rows=[],spatial=null){
  this.bins=new Map();this.leafCount=0;this.queryCount=0;this.exactCount=0;
  // Reuse the authoritative coarse grid when available. Flatten only the
  // nearby groups actually queried by the vehicle, not every hospital room
  // on every unrelated NPC door transition.
  this.rows=spatial?.version===1&&spatial.cellSize===8&&spatial.count===rows.length&&spatial.cells?rows:null;
  this.cells=this.rows?spatial.cells:null;this.rowLeaves=new Map();
  this.coverage=this.rows&&Array.isArray(spatial.coverage)&&spatial.coverage.length===4?spatial.coverage:null;
  if(this.rows)return;
  for(const row of rows){
   const leaves=[];this.flatten(row,leaves);
   for(const item of leaves){
    const [p,s]=item.bounds;
    for(let x=Math.floor(p[0]/8);x<=Math.floor((p[0]+s[0])/8);x++)
     for(let z=Math.floor(p[2]/8);z<=Math.floor((p[2]+s[2])/8);z++){
      const key=x+':'+z,items=this.bins.get(key)||[];items.push(item);this.bins.set(key,items);
     }
   }
  }
 }
 flatten(row,out){
  if(!row||row.collisionInactive||(row.hp??100)<=0||row.fallenFence)return;
  if(Array.isArray(row.pieces)){for(const part of row.pieces)this.flatten(part,out);return;}
  // The same hospital damage cell can contain both paving and a post.
  // Omit only the marked surface from vehicle queries, never its siblings.
  if(row.vehicleSurface===true)return;
  let bounds=row.bounds;
  if(!bounds&&row.cell&&row.dims)bounds=[row.cell.map(v=>v*layout.grid),row.dims.map(v=>v*layout.grid)];
  if(!bounds&&row.pose){const e=row.pose.extent,p=row.pose.p;bounds=[[p[0]-e/2,p[1],p[2]-e/2],[e,e,e]];}
  if(!bounds)return;
  out.push({...row,bounds});this.leafCount++;
 }
 cell(x,z){
  const key=x+':'+z;
  if(!this.cells)return this.bins.get(key)||[];
  let items=this.bins.get(key);if(items)return items;
  items=[];
  for(const i of this.cells[key]||[]){
   let leaves=this.rowLeaves.get(i);
   if(!leaves){leaves=[];this.flatten(this.rows[i],leaves);this.rowLeaves.set(i,leaves);}
   for(const part of leaves){
    const [p,s]=part.bounds;
    if(Math.floor(p[0]/8)<=x&&Math.floor((p[0]+s[0])/8)>=x&&Math.floor(p[2]/8)<=z&&Math.floor((p[2]+s[2])/8)>=z)items.push(part);
   }
  }
  this.bins.set(key,items);return items;
 }
 blocked(row){
  this.queryCount++;
  const frame=collisionFrame(row),span=COLLISION_AXES.map(n=>collisionSpan(frame,n)),min=span.map(s=>s[0]),size=span.map(s=>s[1]-s[0]);
  const edge=layout.half-.4;
  if(min[0]<-edge||min[0]+size[0]>layout.east-.4||min[2]<-edge||min[2]+size[2]>layout.south-.4)return true;
  // A partial local scene is conservative: never extrapolate a car through
  // an area whose exact obstacle rows have not yet been supplied.
  const c=this.coverage;
  if(c&&(min[0]<c[0]||min[2]<c[1]||min[0]+size[0]>c[2]||min[2]+size[2]>c[3]||
         c.length===6&&(min[1]<c[4]||min[1]+size[1]>c[5])))return true;
  const seen=new Set(),overlap=part=>{
   const [p,s]=part.bounds;
   if(!min.every((v,i)=>v<p[i]+s[i]-1e-8&&v+size[i]>p[i]+1e-8))return false;
   if(part.pieces)return part.pieces.some(overlap);
   const box={p:[p[0]+s[0]/2,p[1],p[2]+s[2]/2],axes:COLLISION_AXES,hull:[[-s[0]/2,-s[2]/2],[s[0]/2,-s[2]/2],[s[0]/2,s[2]/2],[-s[0]/2,s[2]/2]],base:0,height:s[1]};
   this.exactCount++;
   return collisionOverlap(frame,box)&&(!part.poly||villagePrismOverlap(min,size,part));
  };
  for(let x=Math.floor(min[0]/8);x<=Math.floor((min[0]+size[0])/8);x++)for(let z=Math.floor(min[2]/8);z<=Math.floor((min[2]+size[2])/8);z++)for(const item of this.cell(x,z)){
   if(seen.has(item))continue;seen.add(item);if(overlap(item))return true;
  }
  return false;
 }
}

// Freeze other vehicles' convex frames once per server snapshot, not per swept probe.
export function predictionCollisionGuard(obstacles,rows,own){
 const others=rows.filter(c=>c?.position&&c.id!==own&&!c.towed).map(c=>{const [w,,l]=vehicleSize(c);return {p:c.position,r:Math.hypot(w,l)/2,frame:collisionFrame(c)};});
 return row=>{
  if(obstacles.blocked(row))return true;
  const [w,,l]=vehicleSize(row),radius=Math.hypot(w,l)/2;
  let frame=null;
  for(const other of others){
   if(Math.hypot(row.position[0]-other.p[0],row.position[2]-other.p[2])>radius+other.r+.15)continue;
   if(collisionOverlap(frame??=collisionFrame(row),other.frame))return true;
  }
  return false;
 };
}
